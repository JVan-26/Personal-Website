"""
Feature engineering — builds per-game feature vectors for model training/inference.

Features per game:
  - Rolling form (last 4 games): win%, point diff, ppg, papg
  - Season-to-date stats
  - Head-to-head history (last 10 meetings)
  - Home/away flag + rest days
  - Elo rating (computed rolling)
  - Coach strength: career win%, playoff appearances
  - Recent seasons weighted more (exponential decay)
"""

import numpy as np
import pandas as pd
import os

CACHE_DIR = os.path.join(os.path.dirname(__file__), '..', 'cache')
ELO_START = 1500
ELO_K = 20


def load_cache(name):
    path = os.path.join(CACHE_DIR, f'{name}.parquet')
    if not os.path.exists(path):
        raise FileNotFoundError(f'Cache missing: {path}. Run pipeline.py first.')
    return pd.read_parquet(path)


def build_training_set():
    """Build full feature matrix for all regular-season games 1999–2025."""
    schedules = load_cache('schedules')
    coach_records = load_cache('coach_records')

    reg = schedules[schedules['game_type'] == 'REG'].copy()
    reg = reg.dropna(subset=['home_score', 'away_score'])
    reg = reg.sort_values(['season', 'week']).reset_index(drop=True)

    coach_strength = _build_coach_strength(coach_records)
    elo_ratings = _compute_elo(reg)
    rolling = _build_rolling_stats(reg)
    h2h = _build_h2h(reg)
    week_ref = _build_week_percentile_ref(rolling)
    coach_pct_ref = _build_season_coach_pct_ref(coach_strength)

    rows = []
    for _, game in reg.iterrows():
        row = _game_features(game, elo_ratings, rolling, h2h, coach_strength, week_ref, coach_pct_ref)
        if row is not None:
            rows.append(row)

    df = pd.DataFrame(rows)
    print(f'Training set: {len(df):,} games, {df.shape[1]} features')
    return df


def _game_features(game, elo_ratings, rolling, h2h, coach_strength, week_ref, coach_pct_ref):
    home = game['home_team']
    away = game['away_team']
    season = game['season']
    week = int(game['week'])
    gid = game['game_id']

    # Need at least 4 games of history
    hroll = rolling.get((home, season, week))
    aroll = rolling.get((away, season, week))
    if hroll is None or aroll is None:
        return None

    helo = elo_ratings.get((home, gid), ELO_START)
    aelo = elo_ratings.get((away, gid), ELO_START)

    hh2h = h2h.get((home, away, gid), {})
    ah2h = h2h.get((away, home, gid), {})

    hcoach = coach_strength.get((game.get('home_coach', ''), season), {})
    acoach = coach_strength.get((game.get('away_coach', ''), season), {})

    home_win = 1 if game['home_score'] > game['away_score'] else 0
    spread = game['home_score'] - game['away_score']
    total = game['home_score'] + game['away_score']

    pos = _position_strength_features(
        hroll, aroll, hcoach, acoach,
        week_ref.get((season, week)), coach_pct_ref.get(season),
    )

    return {
        'game_id': gid,
        'season': season,
        'week': week,
        'home_team': home,
        'away_team': away,

        # Elo
        'home_elo': helo,
        'away_elo': aelo,
        'elo_diff': helo - aelo,

        # Rolling form (last 4 games)
        'home_roll_win_pct': hroll['win_pct'],
        'home_roll_point_diff': hroll['point_diff'],
        'home_roll_ppg': hroll['ppg'],
        'home_roll_papg': hroll['papg'],
        'away_roll_win_pct': aroll['win_pct'],
        'away_roll_point_diff': aroll['point_diff'],
        'away_roll_ppg': aroll['ppg'],
        'away_roll_papg': aroll['papg'],
        'roll_win_diff': hroll['win_pct'] - aroll['win_pct'],
        'roll_pd_diff': hroll['point_diff'] - aroll['point_diff'],

        # Season-to-date
        'home_season_win_pct': hroll['season_win_pct'],
        'away_season_win_pct': aroll['season_win_pct'],
        'home_season_pd': hroll['season_pd'],
        'away_season_pd': aroll['season_pd'],

        # Home advantage
        'is_home': 1,  # always from home team's perspective
        'rest_diff': hroll.get('rest_days', 7) - aroll.get('rest_days', 7),

        # Head-to-head
        'h2h_home_win_pct': hh2h.get('win_pct', 0.5),
        'h2h_meetings': hh2h.get('meetings', 0),
        'h2h_avg_spread': hh2h.get('avg_spread', 0),

        # Coach
        'home_coach_win_pct': hcoach.get('career_win_pct', 0.5),
        'away_coach_win_pct': acoach.get('career_win_pct', 0.5),
        'home_coach_playoff_rate': hcoach.get('playoff_rate', 0),
        'away_coach_playoff_rate': acoach.get('playoff_rate', 0),
        'coach_win_diff': hcoach.get('career_win_pct', 0.5) - acoach.get('career_win_pct', 0.5),

        # Position strengths (offense/defense/coaching/momentum, point-in-time)
        **pos,

        # Targets
        'home_win': home_win,
        'spread': spread,
        'total': total,
    }


def _build_rolling_stats(reg, window=4):
    """Per-team rolling stats before each game (only games strictly before it)."""
    n = len(reg)
    home = pd.DataFrame({'team': reg['home_team'].values, 'season': reg['season'].values,
                         'week': reg['week'].astype(int).values,
                         'score': reg['home_score'].values, 'opp_score': reg['away_score'].values,
                         '_order': np.arange(n) * 2})
    away = pd.DataFrame({'team': reg['away_team'].values, 'season': reg['season'].values,
                         'week': reg['week'].astype(int).values,
                         'score': reg['away_score'].values, 'opp_score': reg['home_score'].values,
                         '_order': np.arange(n) * 2 + 1})
    df = (pd.concat([home, away]).sort_values('_order')
          .sort_values(['team', 'season', 'week'], kind='mergesort').reset_index(drop=True))
    df['score'] = df['score'].astype(float)
    df['opp_score'] = df['opp_score'].astype(float)
    df['_win'] = (df['score'] > df['opp_score']).astype(float)
    df['_pd'] = df['score'] - df['opp_score']

    # Grouped shift + rolling replaces re-filtering each team's whole history
    # for every game, which was quadratic and took over a minute on Render.
    cols = ['_win', '_pd', 'score', 'opp_score']
    prior = df.groupby('team', sort=False)[cols].shift(1)
    recent = (prior.groupby(df['team'], sort=False)
              .rolling(window, min_periods=1).mean()
              .reset_index(level=0, drop=True).sort_index())
    games_before = df.groupby('team', sort=False).cumcount()

    by_season = df.groupby(['team', 'season'], sort=False)
    season_n = by_season.cumcount()
    season_wins = by_season['_win'].cumsum() - df['_win']
    season_pd = by_season['_pd'].cumsum() - df['_pd']
    has_season = season_n > 0
    season_win_pct = np.where(has_season, season_wins / season_n.where(has_season, 1), 0.5)
    season_pd_avg = np.where(has_season, season_pd / season_n.where(has_season, 1), 0)

    keep = (games_before >= 2).values
    result = {}
    for team, season, week, wp, pdiff, ppg, papg, swp, spd in zip(
            df['team'].values[keep], df['season'].values[keep], df['week'].values[keep],
            recent['_win'].values[keep], recent['_pd'].values[keep],
            recent['score'].values[keep], recent['opp_score'].values[keep],
            season_win_pct[keep], season_pd_avg[keep]):
        result[(team, season, int(week))] = {
            'win_pct': wp,
            'point_diff': pdiff,
            'ppg': ppg,
            'papg': papg,
            'season_win_pct': swp,
            'season_pd': spd,
            'rest_days': 7,
        }
    return result


def _compute_elo(reg):
    """Compute pre-game Elo ratings for every team."""
    ratings = {}
    pre_game = {}

    def get_elo(team):
        return ratings.get(team, ELO_START)

    for _, game in reg.iterrows():
        home, away = game['home_team'], game['away_team']
        gid = game['game_id']
        he, ae = get_elo(home), get_elo(away)
        pre_game[(home, gid)] = he
        pre_game[(away, gid)] = ae

        # Update after game
        if pd.isna(game['home_score']) or pd.isna(game['away_score']):
            continue
        home_win = 1 if game['home_score'] > game['away_score'] else (0.5 if game['home_score'] == game['away_score'] else 0)
        expected = 1 / (1 + 10 ** ((ae - he) / 400))
        delta = ELO_K * (home_win - expected)
        ratings[home] = he + delta
        ratings[away] = ae - delta

    return pre_game


def _build_h2h(reg, lookback=10):
    """Head-to-head record for each matchup before each game."""
    result = {}
    history = {}

    for _, game in reg.iterrows():
        home, away = game['home_team'], game['away_team']
        gid = game['game_id']
        key_ha = (home, away)
        key_ah = (away, home)

        past = history.get(key_ha, []) + history.get(key_ah, [])
        past = sorted(past, key=lambda x: x['date'])[-lookback:]

        if past:
            hw = sum(1 for g in past if g['winner'] == home)
            result[(home, away, gid)] = {
                'win_pct': hw / len(past),
                'meetings': len(past),
                'avg_spread': np.mean([g['spread'] for g in past]),
            }
            result[(away, home, gid)] = {
                'win_pct': 1 - hw / len(past),
                'meetings': len(past),
                'avg_spread': -np.mean([g['spread'] for g in past]),
            }

        if pd.isna(game['home_score']) or pd.isna(game['away_score']):
            continue

        entry = {
            'date': game.get('gameday', ''),
            'winner': home if game['home_score'] > game['away_score'] else away,
            'spread': game['home_score'] - game['away_score'],
        }
        history.setdefault(key_ha, []).append(entry)

    return result


def _build_coach_strength(coach_df):
    """Career win% and playoff rate per coach, computed up to each season."""
    if coach_df.empty:
        return {}

    result = {}
    coach_df = coach_df.sort_values('season')

    for coach, cdf in coach_df.groupby('coach'):
        cumulative_wins = 0
        cumulative_games = 0
        playoff_seasons = 0
        total_seasons = 0

        for _, row in cdf.iterrows():
            season = row['season']
            # Strength as of this season (using prior seasons only)
            result[(coach, season)] = {
                'career_win_pct': cumulative_wins / cumulative_games if cumulative_games else 0.5,
                'playoff_rate': playoff_seasons / total_seasons if total_seasons else 0,
                'seasons_coached': total_seasons,
            }
            cumulative_wins += row['wins']
            cumulative_games += row['games']
            total_seasons += 1

    return result


TEAM_ABBR_ALIASES = {'LAR': 'LA', 'WSH': 'WAS'}


def normalize_team_abbr(abbr):
    """nflverse's schedule data uses 'LA' (Rams) and 'WAS' (Washington);
    ESPN and this app's own team list use 'LAR'/'WSH'. Without this, lookups
    for those two teams silently miss all historical rows."""
    abbr = abbr.upper()
    return TEAM_ABBR_ALIASES.get(abbr, abbr)


_REVERSE_TEAM_ABBR_ALIASES = {v: k for k, v in TEAM_ABBR_ALIASES.items()}


def denormalize_team_abbr(abbr):
    """Inverse of normalize_team_abbr — nflverse's 'LA'/'WAS' back to this
    app's 'LAR'/'WSH', for data returned to the frontend."""
    abbr = abbr.upper()
    return _REVERSE_TEAM_ABBR_ALIASES.get(abbr, abbr)


def _pct_rank(series, value):
    """Where `value` sits in `series` as a 0-100 percentile."""
    if series is None or len(series) == 0:
        return 50
    return round(float((series <= value).mean()) * 100)


def _build_week_percentile_ref(rolling):
    """For every (season, week) snapshot, the league-wide distribution of
    rolling ppg/papg — lets us rank one team's offense/defense against every
    other team as of that same point in the season (no lookahead)."""
    by_week = {}
    for (team, season, week), stats in rolling.items():
        bucket = by_week.setdefault((season, week), {'ppg': [], 'papg': []})
        bucket['ppg'].append(stats['ppg'])
        bucket['papg'].append(stats['papg'])
    return {k: {'ppg': pd.Series(v['ppg']), 'papg': pd.Series(v['papg'])} for k, v in by_week.items()}


def _build_season_coach_pct_ref(coach_strength):
    """League-wide distribution of coach career win% for each season, used to
    rank one coach against their peers as of that season."""
    by_season = {}
    for (coach, season), stats in coach_strength.items():
        by_season.setdefault(season, []).append(stats['career_win_pct'])
    return {season: pd.Series(vals) for season, vals in by_season.items()}


def _position_strength_features(hroll, aroll, hcoach, acoach, wref_home, coach_pcts_home, wref_away=None, coach_pcts_away=None):
    """Point-in-time offense/defense/coaching/momentum percentile scores —
    same idea as the radar-chart scores in backend/data/scores.py, but safe
    to use in training since they only look at data available before the
    game (scores.py uses full-season stats, which would leak future results).

    wref_home/coach_pcts_home and wref_away/coach_pcts_away are separate
    because live predictions can pull each team's rolling/coach snapshot from
    a different (season, week) — e.g. one team has already played into the
    new season and the other hasn't — so each side must be ranked against the
    league distribution *as of its own snapshot*, not a shared one that may
    not exist yet for one of the two teams. Training passes the same
    reference for both, since a real historical game always has one shared
    (season, week) for both teams."""
    if wref_away is None:
        wref_away = wref_home
    if coach_pcts_away is None:
        coach_pcts_away = coach_pcts_home

    if wref_home:
        home_offense = _pct_rank(wref_home['ppg'], hroll.get('ppg', 22))
        home_defense = 100 - _pct_rank(wref_home['papg'], hroll.get('papg', 22))
    else:
        home_offense = home_defense = 50
    if wref_away:
        away_offense = _pct_rank(wref_away['ppg'], aroll.get('ppg', 22))
        away_defense = 100 - _pct_rank(wref_away['papg'], aroll.get('papg', 22))
    else:
        away_offense = away_defense = 50

    home_coaching = _pct_rank(coach_pcts_home, hcoach.get('career_win_pct', 0.5))
    away_coaching = _pct_rank(coach_pcts_away, acoach.get('career_win_pct', 0.5))

    # Momentum reuses the existing 4-game rolling window (win% + point diff)
    # rather than a separate last-3-games pipeline — same signal, one source of truth.
    home_momentum = round(hroll.get('win_pct', 0.5) * 60 + min(max((hroll.get('point_diff', 0) + 20) / 40, 0), 1) * 40)
    away_momentum = round(aroll.get('win_pct', 0.5) * 60 + min(max((aroll.get('point_diff', 0) + 20) / 40, 0), 1) * 40)

    return {
        'posstr_home_offense': home_offense, 'posstr_away_offense': away_offense,
        'posstr_offense_diff': home_offense - away_offense,
        'posstr_home_defense': home_defense, 'posstr_away_defense': away_defense,
        'posstr_defense_diff': home_defense - away_defense,
        'posstr_home_momentum': home_momentum, 'posstr_away_momentum': away_momentum,
        'posstr_momentum_diff': home_momentum - away_momentum,
        'posstr_home_coaching': home_coaching, 'posstr_away_coaching': away_coaching,
        'posstr_coaching_diff': home_coaching - away_coaching,
    }


FEATURE_COLS = [
    'elo_diff', 'roll_win_diff', 'roll_pd_diff',
    'home_roll_win_pct', 'home_roll_point_diff', 'home_roll_ppg', 'home_roll_papg',
    'away_roll_win_pct', 'away_roll_point_diff', 'away_roll_ppg', 'away_roll_papg',
    'home_season_win_pct', 'away_season_win_pct', 'home_season_pd', 'away_season_pd',
    'is_home', 'rest_diff',
    'h2h_home_win_pct', 'h2h_meetings', 'h2h_avg_spread',
    'home_coach_win_pct', 'away_coach_win_pct',
    'home_coach_playoff_rate', 'away_coach_playoff_rate', 'coach_win_diff',
    'posstr_home_offense', 'posstr_away_offense', 'posstr_offense_diff',
    'posstr_home_defense', 'posstr_away_defense', 'posstr_defense_diff',
    'posstr_home_momentum', 'posstr_away_momentum', 'posstr_momentum_diff',
    'posstr_home_coaching', 'posstr_away_coaching', 'posstr_coaching_diff',
]

FACTOR_GROUPS = ['elo', 'recent_form', 'h2h', 'coaching_situational', 'position_strengths']

FEATURE_GROUPS = {
    'elo_diff': 'elo',

    'roll_win_diff': 'recent_form', 'roll_pd_diff': 'recent_form',
    'home_roll_win_pct': 'recent_form', 'home_roll_point_diff': 'recent_form',
    'home_roll_ppg': 'recent_form', 'home_roll_papg': 'recent_form',
    'away_roll_win_pct': 'recent_form', 'away_roll_point_diff': 'recent_form',
    'away_roll_ppg': 'recent_form', 'away_roll_papg': 'recent_form',
    'home_season_win_pct': 'recent_form', 'away_season_win_pct': 'recent_form',
    'home_season_pd': 'recent_form', 'away_season_pd': 'recent_form',

    'h2h_home_win_pct': 'h2h', 'h2h_meetings': 'h2h', 'h2h_avg_spread': 'h2h',

    'is_home': 'coaching_situational', 'rest_diff': 'coaching_situational',
    'home_coach_win_pct': 'coaching_situational', 'away_coach_win_pct': 'coaching_situational',
    'home_coach_playoff_rate': 'coaching_situational', 'away_coach_playoff_rate': 'coaching_situational',
    'coach_win_diff': 'coaching_situational',

    'posstr_home_offense': 'position_strengths', 'posstr_away_offense': 'position_strengths',
    'posstr_offense_diff': 'position_strengths',
    'posstr_home_defense': 'position_strengths', 'posstr_away_defense': 'position_strengths',
    'posstr_defense_diff': 'position_strengths',
    'posstr_home_momentum': 'position_strengths', 'posstr_away_momentum': 'position_strengths',
    'posstr_momentum_diff': 'position_strengths',
    'posstr_home_coaching': 'position_strengths', 'posstr_away_coaching': 'position_strengths',
    'posstr_coaching_diff': 'position_strengths',
}
