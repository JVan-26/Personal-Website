"""
Team and player scoring engine.
Computes 0-100 scores per dimension from real stats.
LLM narration is handled separately in the API layer.
"""

import numpy as np
import pandas as pd
import os

CACHE_DIR = os.path.join(os.path.dirname(__file__), '..', 'cache')

_df_cache = {}


def _load(name):
    if name not in _df_cache:
        path = os.path.join(CACHE_DIR, f'{name}.parquet')
        if not os.path.exists(path):
            return None
        _df_cache[name] = pd.read_parquet(path)
    return _df_cache[name]


def _pct_rank(series, value):
    """Where does `value` sit in `series` as a 0-100 percentile."""
    if len(series) == 0:
        return 50
    return round(float((series <= value).mean() * 100))


# get_team_scores() is called once per team (e.g. 32x from /api/team-strengths
# with no team filter) — these league-wide percentile bases are the same for
# every one of those calls, so computing them once per (season) / once ever
# instead of on every single call turns an O(teams^2) endpoint back into
# O(teams). Safe to cache for the process lifetime: the underlying schedule/
# coach data only changes when the data pipeline re-runs, which requires a
# server restart to pick up anyway (see _load above and main.py's _cache).
_offense_defense_basis_cache = {}
_coach_win_pcts_cache = None


def _league_offense_defense_basis(schedules, season_reg, season):
    if season in _offense_defense_basis_cache:
        return _offense_defense_basis_cache[season]
    all_ppg, all_papg, all_pd = [], [], []
    for t in schedules['home_team'].unique():
        h = season_reg[season_reg['home_team'] == t]['home_score'].tolist()
        a = season_reg[season_reg['away_team'] == t]['away_score'].tolist()
        sc = h + a
        op = season_reg[season_reg['home_team'] == t]['away_score'].tolist() + \
             season_reg[season_reg['away_team'] == t]['home_score'].tolist()
        if sc:
            all_ppg.append(np.mean(sc))
            all_papg.append(np.mean(op))
            all_pd.append(np.mean(sc) - np.mean(op))
    result = (all_ppg, all_papg, all_pd)
    _offense_defense_basis_cache[season] = result
    return result


_reg_games_cache = None


def _reg_games(schedules):
    """Completed regular-season games only — identical for every call, so
    compute the filter+dropna once instead of on every get_team_scores() call."""
    global _reg_games_cache
    if _reg_games_cache is None:
        reg = schedules[schedules['game_type'] == 'REG'].copy()
        _reg_games_cache = reg.dropna(subset=['home_score', 'away_score'])
    return _reg_games_cache


def _league_coach_win_pcts(coach_records):
    global _coach_win_pcts_cache
    if _coach_win_pcts_cache is not None:
        return _coach_win_pcts_cache
    all_coach_pcts = []
    for c in coach_records['coach'].unique():
        ch = coach_records[coach_records['coach'] == c]
        cg = ch['games'].sum()
        cw = ch['wins'].sum()
        if cg >= 16:
            all_coach_pcts.append(cw / cg)
    _coach_win_pcts_cache = all_coach_pcts
    return all_coach_pcts


def get_team_scores(team: str, season: int = None) -> dict:
    """
    Returns 4 dimension scores (0-100) for a team.
    Offense, Defense, Coaching, Momentum.
    """
    from backend.data.features import normalize_team_abbr

    schedules = _load('schedules')
    team_stats = _load('team_season_stats')
    coach_records = _load('coach_records')

    team_out = team.upper()
    if schedules is None or team_stats is None:
        return _empty_team_scores(team_out)

    # schedules/team_stats/coach_records are raw nflverse data, which uses
    # 'LA'/'WAS' where this app (and its callers) use 'LAR'/'WSH' — without
    # this, every lookup for those two teams misses and silently falls back
    # to a flat 50/50/50/50.
    team = normalize_team_abbr(team_out)
    season = season or int(schedules['season'].max())

    # ── Offense ──────────────────────────────────────────────────────────────
    reg = _reg_games(schedules)
    season_reg = reg[reg['season'] == season]

    home_games = season_reg[season_reg['home_team'] == team]
    away_games = season_reg[season_reg['away_team'] == team]

    team_scores_list = list(home_games['home_score']) + list(away_games['away_score'])
    opp_scores_list  = list(home_games['away_score']) + list(away_games['home_score'])

    if not team_scores_list:
        # Fall back to most recent season with data
        recent = team_stats[team_stats['team'] == team].sort_values('season', ascending=False)
        if recent.empty:
            return _empty_team_scores(team_out)
        row = recent.iloc[0]
        team_scores_list = [row['ppg']] * int(row['games'])
        opp_scores_list  = [row['papg']] * int(row['games'])
        season = int(row['season'])
        # season_reg was computed against the original (possibly gameless,
        # e.g. a season that hasn't started) season — recompute it against
        # the season we actually fell back to, or every team's percentile
        # comparison below silently sees an empty pool and returns 50 flat.
        season_reg = reg[reg['season'] == season]

    ppg   = np.mean(team_scores_list)
    papg  = np.mean(opp_scores_list)

    # Compare against all teams this season
    all_ppg, all_papg, all_pd = _league_offense_defense_basis(schedules, season_reg, season)

    offense_score = _pct_rank(pd.Series(all_ppg), ppg)

    # ── Defense ──────────────────────────────────────────────────────────────
    # Lower points allowed = better defense = higher score
    defense_raw = 100 - _pct_rank(pd.Series(all_papg), papg)
    defense_score = max(0, min(100, defense_raw))

    # ── Coaching ─────────────────────────────────────────────────────────────
    if coach_records is not None:
        # Find current coach
        home_coach = schedules[
            (schedules['home_team'] == team) & (schedules['season'] == season)
        ]['home_coach'].dropna()
        away_coach = schedules[
            (schedules['away_team'] == team) & (schedules['season'] == season)
        ]['away_coach'].dropna()
        coach_name = home_coach.iloc[-1] if len(home_coach) else (
            away_coach.iloc[-1] if len(away_coach) else None
        )

        if coach_name:
            coach_hist = coach_records[coach_records['coach'] == coach_name]
            if not coach_hist.empty:
                career_games = coach_hist['games'].sum()
                career_wins  = coach_hist['wins'].sum()
                career_pct   = career_wins / career_games if career_games else 0.5

                all_coach_pcts = _league_coach_win_pcts(coach_records)

                coaching_score = _pct_rank(pd.Series(all_coach_pcts), career_pct)
            else:
                coaching_score = 50
        else:
            coaching_score = 50
    else:
        coaching_score = 50

    # ── Momentum (last 3 games) ───────────────────────────────────────────────
    all_team_games = []
    for _, row in reg[reg['season'] == season].sort_values('week').iterrows():
        if row['home_team'] == team:
            all_team_games.append({
                'week': row['week'],
                'scored': row['home_score'],
                'allowed': row['away_score'],
                'won': row['home_score'] > row['away_score'],
            })
        elif row['away_team'] == team:
            all_team_games.append({
                'week': row['week'],
                'scored': row['away_score'],
                'allowed': row['home_score'],
                'won': row['away_score'] > row['home_score'],
            })

    if len(all_team_games) >= 3:
        recent3 = all_team_games[-3:]
        mom_wins   = sum(1 for g in recent3 if g['won'])
        mom_pd     = np.mean([g['scored'] - g['allowed'] for g in recent3])
        # Score: wins (0-3) weighted 60%, avg point diff weighted 40%
        momentum_score = round(
            (mom_wins / 3) * 60 +
            min(max((mom_pd + 20) / 40, 0), 1) * 40
        )
    elif all_team_games:
        last = all_team_games[-1]
        momentum_score = 70 if last['won'] else 30
    else:
        momentum_score = 50

    ts = team_stats[(team_stats['team'] == team) & (team_stats['season'] == season)]
    wins   = int(ts['wins'].iloc[0])   if not ts.empty else 0
    losses = int(ts['losses'].iloc[0]) if not ts.empty else 0
    record = f'{wins}-{losses}'

    return {
        'team': team_out,
        'season': season,
        'record': record,
        'scores': {
            'offense':  offense_score,
            'defense':  defense_score,
            'coaching': coaching_score,
            'momentum': momentum_score,
        },
        'raw': {
            'ppg':   round(ppg, 1),
            'papg':  round(papg, 1),
            'games': len(team_scores_list),
        }
    }


def get_player_scores(player_id: str, position: str, stats: dict) -> dict:
    """
    Returns position-appropriate dimension scores for a player.
    stats: dict of raw stat values (from roster/weekly data)
    """
    position = (position or '').upper()

    if position == 'QB':
        dims = _qb_scores(stats)
    elif position in ('RB',):
        dims = _rb_scores(stats)
    elif position in ('WR', 'TE'):
        dims = _receiver_scores(stats)
    elif position in ('DE', 'DT', 'LB', 'CB', 'S', 'DB'):
        dims = _defense_scores(stats)
    else:
        dims = _generic_scores(stats)

    return {'player_id': player_id, 'position': position, 'scores': dims}


def _qb_scores(s):
    comp_pct = s.get('comp_pct', 62)
    td       = s.get('td', 0)
    interceptions = s.get('int', 0)
    games    = max(s.get('games', 1), 1)
    rating   = s.get('rating', 85)

    return {
        'production':  min(100, int(td / games * 25)),
        'accuracy':    min(100, int((comp_pct - 50) * 2)),
        'clutch':      min(100, int(rating * 0.6)),
        'durability':  min(100, int((games / 17) * 100)),
    }


def _rb_scores(s):
    yds   = s.get('yds', 0)
    td    = s.get('td', 0)
    games = max(s.get('games', 1), 1)
    ypc   = s.get('ypc', 4.0)

    return {
        'production':  min(100, int(yds / games / 1.2)),
        'consistency': min(100, int(ypc * 15)),
        'matchup':     s.get('matchup_score', 50),
        'health':      min(100, int((games / 17) * 100)),
    }


def _receiver_scores(s):
    yds     = s.get('yds', 0)
    td      = s.get('td', 0)
    rec     = s.get('rec', 0)
    targets = max(s.get('targets', 1), 1)
    games   = max(s.get('games', 1), 1)

    catch_rate = rec / targets
    return {
        'production':  min(100, int(yds / games / 1.0)),
        'consistency': min(100, int(catch_rate * 100)),
        'matchup':     s.get('matchup_score', 50),
        'health':      min(100, int((games / 17) * 100)),
    }


def _defense_scores(s):
    sacks   = s.get('sacks', 0)
    tackles = s.get('tackles', 0)
    ints    = s.get('ints', 0)
    ff      = s.get('ff', 0)
    games   = max(s.get('games', 1), 1)

    return {
        'impact':     min(100, int((sacks * 8 + ints * 10 + ff * 8) / games * 10)),
        'tackling':   min(100, int(tackles / games * 8)),
        'big_plays':  min(100, int((sacks + ints + ff) * 6)),
        'durability': min(100, int((games / 17) * 100)),
    }


def _generic_scores(s):
    return {'production': 50, 'consistency': 50, 'matchup': 50, 'health': 50}


def _empty_team_scores(team):
    return {
        'team': team,
        'season': None,
        'record': '0-0',
        'scores': {'offense': 50, 'defense': 50, 'coaching': 50, 'momentum': 50},
        'raw': {},
    }
