"""
NFL Predictor — FastAPI backend.
Serves static frontend + REST API.

Run: venv/bin/uvicorn backend.main:app --port 3457 --reload
"""

import os
import json
import copy
import functools
import threading
import asyncio
import anyio
import time
import pandas as pd
from fastapi import FastAPI, HTTPException, Header, Body
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from typing import Optional

from backend import wallet
from backend import polls

app = FastAPI(title='NFL Predictor API', version='1.0')

app.add_middleware(
    CORSMiddleware,
    allow_origins=['http://localhost:3456', 'http://127.0.0.1:3456'],
    allow_methods=['GET', 'POST'],
    allow_headers=['*', 'x-api-key'],
)

CACHE_DIR = os.path.join(os.path.dirname(__file__), 'cache')
STATIC_DIR = os.path.join(os.path.dirname(__file__), '..')

_cache = {}


def _load(name):
    if name not in _cache:
        path = os.path.join(CACHE_DIR, f'{name}.parquet')
        if not os.path.exists(path):
            return None
        _cache[name] = pd.read_parquet(path)
    return _cache[name]


# ─── Per-refresh response memo ───────────────────────────────────────────────
# Several read-only endpoints (power rankings, team form, playoff DNA, ...)
# recompute the same answer from the same data on every call. That's 2-6s
# each on Render's free CPU, and a page load fires several at once (Gridiron
# Times alone asks for power rankings four times), so they piled up to 25s+.
# Their answers only change when the data refreshes, so remember them until
# then: _data_generation is bumped by every refresh that swaps data in.
_data_generation = 0
_memo = {}
_memo_locks = {}
_memo_locks_guard = threading.Lock()


def _bump_data_generation():
    global _data_generation
    _data_generation += 1


def _memo_until_refresh(fn):
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        key = (fn.__name__, args, tuple(sorted(kwargs.items())))
        gen = _data_generation
        hit = _memo.get(key)
        if hit and hit[0] == gen:
            return copy.deepcopy(hit[1])
        with _memo_locks_guard:
            lock = _memo_locks.setdefault(key, threading.Lock())
        # Concurrent identical requests wait for the first one's answer
        # instead of all computing it at once.
        with lock:
            hit = _memo.get(key)
            if hit and hit[0] == gen:
                return copy.deepcopy(hit[1])
            result = fn(*args, **kwargs)
            _memo[key] = (gen, result)
        return copy.deepcopy(result)
    return wrapper


# ─── Health ──────────────────────────────────────────────────────────────────

# async so it runs on the event loop instead of queuing behind busy worker
# threads — Render restarts the server if this doesn't answer within 5s.
@app.get('/api/health')
async def health():
    schedules = _load('schedules')
    models_trained = os.path.exists(os.path.join(os.path.dirname(__file__), 'models', 'win_model.pkl'))
    return {
        'status': 'ok',
        'data_loaded': schedules is not None,
        'seasons': f'1999–{schedules["season"].max()}' if schedules is not None else None,
        'game_count': len(schedules) if schedules is not None else 0,
        'models_trained': models_trained,
    }


# ─── Schedules & Games ───────────────────────────────────────────────────────

@app.get('/api/games')
def get_games(season: int = None, week: int = None, team: str = None):
    df = _load('schedules')
    if df is None:
        raise HTTPException(503, 'Data not loaded. Run the pipeline first.')

    if season:
        df = df[df['season'] == season]
    if week:
        df = df[df['week'] == week]
    if team:
        df = df[(df['home_team'] == team.upper()) | (df['away_team'] == team.upper())]

    cols = ['game_id', 'season', 'week', 'game_type', 'gameday', 'gametime',
            'home_team', 'away_team', 'home_score', 'away_score',
            'home_coach', 'away_coach', 'stadium', 'surface', 'roof',
            'temp', 'wind', 'location']
    cols = [c for c in cols if c in df.columns]

    # A single season is already small (~272 games) — only cap the
    # unfiltered/all-history case, so a season query never gets truncated
    # mid-season and silently drops early weeks.
    result = df[cols] if season else df[cols].tail(200)
    return result.fillna('').to_dict(orient='records')


@app.get('/api/games/{game_id}')
def get_game(game_id: str):
    df = _load('schedules')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')
    row = df[df['game_id'] == game_id]
    if row.empty:
        raise HTTPException(404, 'Game not found.')
    return row.iloc[0].fillna('').to_dict()


# ─── Rosters ─────────────────────────────────────────────────────────────────
ROSTER_COLS = ['player_name', 'position', 'team', 'jersey_number', 'college',
               'years_exp', 'draft_number', 'entry_year', 'age', 'status', 'headshot_url']


@app.get('/api/roster')
def get_roster(team: str = None, season: int = None, rookies_only: bool = False, name: str = None):
    df = _load('seasonal_rosters')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')
    df = df[df['season'] == (season or int(df['season'].max()))]
    if team:
        df = df[df['team'] == team.upper()]
    if rookies_only:
        df = df[df['entry_year'] == df['season']]
    if name:
        df = df[df['player_name'].str.lower() == name.lower()]
    df = df.sort_values('week').drop_duplicates('player_id', keep='last')
    df = df.sort_values('draft_number', na_position='last')
    cols = [c for c in ROSTER_COLS if c in df.columns]
    return df[cols].fillna('').to_dict(orient='records')


# ─── Standings ───────────────────────────────────────────────────────────────

@app.get('/api/standings')
def get_standings(season: int = None):
    df = _load('team_season_stats')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')

    if season:
        df = df[df['season'] == season]
    else:
        df = df[df['season'] == df['season'].max()]

    return df.sort_values('win_pct', ascending=False).fillna(0).to_dict(orient='records')


# ─── League-wide current state (power rankings, playoff DNA, strengths) ──────

def _current_league_teams():
    """Every real team's current Elo + most recent-season record, using the
    same live pipeline /predict runs on — not a separate, possibly-stale
    computation."""
    from backend.data.features import denormalize_team_abbr

    p = _get_matchup_pipeline()
    reg = p['reg']
    elo = p['elo']
    team_stats = _load('team_season_stats')
    max_season = int(p['schedules']['season'].max())

    teams = sorted(set(reg['home_team'].unique()) | set(reg['away_team'].unique()))
    # Only real current-era teams — drop relocated/retired abbreviations
    # (OAK, SD, STL) that only exist in older historical rows.
    recent_teams = set(reg[reg['season'] >= max_season - 1]['home_team']) | \
                   set(reg[reg['season'] >= max_season - 1]['away_team'])
    teams = [t for t in teams if t in recent_teams]

    rows = []
    for team in teams:
        team_games = reg[(reg['home_team'] == team) | (reg['away_team'] == team)]
        if team_games.empty:
            continue
        last_gid = team_games.iloc[-1]['game_id']
        team_elo = elo.get((team, last_gid), 1500)

        record = '0-0'
        pd_ = 0
        if team_stats is not None:
            ts = team_stats[(team_stats['team'] == team) & (team_stats['season'] == team_stats['season'].max())]
            if not ts.empty:
                row = ts.iloc[0]
                record = f"{int(row['wins'])}-{int(row['losses'])}" + (f"-{int(row['ties'])}" if row['ties'] else '')
                pd_ = float(row['point_diff'])

        rows.append({
            'team': denormalize_team_abbr(team),
            'elo': round(team_elo, 1),
            'record': record,
            'point_diff': pd_,
        })
    return rows


@app.get('/api/power-rankings')
@_memo_until_refresh
def get_power_rankings():
    teams = _current_league_teams()
    teams.sort(key=lambda t: -t['elo'])
    for i, t in enumerate(teams):
        t['rank'] = i + 1
    return teams


@app.get('/api/elo-movers')
@_memo_until_refresh
def get_elo_movers(limit: int = 8):
    """Real Elo change from each team's second-most-recent completed game to
    their most-recent — i.e. how much their rating moved off their last
    result, using the same pre-game Elo snapshots every prediction is built
    from (not a separate/estimated number)."""
    from backend.data.features import denormalize_team_abbr

    p = _get_matchup_pipeline()
    reg = p['reg']
    elo = p['elo']
    max_season = int(p['schedules']['season'].max())
    recent_teams = set(reg[reg['season'] >= max_season - 1]['home_team']) | \
                   set(reg[reg['season'] >= max_season - 1]['away_team'])

    movers = []
    for team in sorted(recent_teams):
        team_games = reg[(reg['home_team'] == team) | (reg['away_team'] == team)]
        if len(team_games) < 2:
            continue
        last_gid = team_games.iloc[-1]['game_id']
        prev_gid = team_games.iloc[-2]['game_id']
        current_elo = elo.get((team, last_gid))
        previous_elo = elo.get((team, prev_gid))
        if current_elo is None or previous_elo is None:
            continue
        movers.append({
            'team': denormalize_team_abbr(team),
            'elo': round(current_elo, 1),
            'delta': round(current_elo - previous_elo, 1),
        })

    movers.sort(key=lambda m: -abs(m['delta']))
    return movers[:limit]


@app.get('/api/team-strengths')
@_memo_until_refresh
def get_team_strengths(team: str = None):
    from backend.data.scores import get_team_scores
    from backend.data.features import normalize_team_abbr, denormalize_team_abbr

    teams = [t['team'] for t in _current_league_teams()]
    if team:
        teams = [denormalize_team_abbr(normalize_team_abbr(team))]

    results = []
    for t in teams:
        s = get_team_scores(t)
        scores = s.get('scores', {})
        if not scores:
            continue
        strongest = max(scores, key=scores.get)
        weakest = min(scores, key=scores.get)
        results.append({
            'team': t,
            'scores': scores,
            'record': s.get('record', '0-0'),
            'strongest': strongest,
            'strongest_pct': scores[strongest],
            'weakest': weakest,
            'weakest_pct': scores[weakest],
        })
    return results


@app.get('/api/team-form')
@_memo_until_refresh
def get_team_form():
    """Real recent-form (last 4 games) vs season-to-date comparison per team
    — the signal for "who's rising/falling". Both numbers already exist in
    the same rolling-stats structure /predict runs on; this just surfaces
    them at the league level instead of for one matchup."""
    from backend.data.features import denormalize_team_abbr

    p = _get_matchup_pipeline()
    reg = p['reg']
    rolling = p['rolling']
    teams = [t['team'] for t in _current_league_teams()]

    results = []
    for t_out in teams:
        from backend.data.features import normalize_team_abbr
        team = normalize_team_abbr(t_out)
        # Each team's own latest snapshot, not a shared "current season" — a
        # team that hasn't played yet this season would otherwise be silently
        # dropped the moment any other team's game gets a real score. See the
        # matching note in _build_matchup_features.
        keys = [(s, w) for (tm, s, w) in rolling if tm == team]
        if not keys:
            continue
        snap = rolling.get((team, *max(keys)), {})
        roll_win = snap.get('win_pct', 0.5)
        season_win = snap.get('season_win_pct', 0.5)
        roll_pd = snap.get('point_diff', 0)
        season_pd = snap.get('season_pd', 0)
        delta = (roll_win - season_win) * 100
        trend = 'rising' if delta >= 8 else 'falling' if delta <= -8 else 'steady'
        results.append({
            'team': t_out,
            'roll_win_pct': round(roll_win * 100, 1),
            'season_win_pct': round(season_win * 100, 1),
            'roll_point_diff': round(roll_pd, 1),
            'season_point_diff': round(season_pd, 1),
            'delta_pts': round(delta, 1),
            'trend': trend,
        })
    results.sort(key=lambda r: -r['delta_pts'])
    return results


@app.get('/api/playoff-dna')
@_memo_until_refresh
def get_playoff_dna():
    """Rank teams by a composite of real signals that have historically
    preceded playoff runs: Elo, point differential, and close-game record."""
    p = _get_matchup_pipeline()
    reg = p['reg']
    max_season = int(p['schedules']['season'].max())

    teams = _current_league_teams()
    prior_season = reg[reg['season'] == max_season - 1]

    results = []
    for t in teams:
        from backend.data.features import normalize_team_abbr
        team_abbr = normalize_team_abbr(t['team'])
        team_games = prior_season[(prior_season['home_team'] == team_abbr) | (prior_season['away_team'] == team_abbr)]
        close_games = team_games[(team_games['home_score'] - team_games['away_score']).abs() <= 7]
        close_wins = 0
        for _, g in close_games.iterrows():
            is_home = g['home_team'] == team_abbr
            won = (g['home_score'] > g['away_score']) if is_home else (g['away_score'] > g['home_score'])
            if won:
                close_wins += 1
        close_pct = round(close_wins / len(close_games) * 100) if len(close_games) else None

        # Composite score: normalized Elo + point differential weight
        dna_score = (t['elo'] - 1500) / 4 + t['point_diff'] * 0.5 + (close_pct or 50) * 0.3
        results.append({
            **t,
            'close_game_record': f"{close_wins}-{len(close_games) - close_wins}" if len(close_games) else 'N/A',
            'close_game_pct': close_pct,
            'dna_score': round(dna_score, 1),
        })

    results.sort(key=lambda r: -r['dna_score'])
    for i, r in enumerate(results):
        r['rank'] = i + 1
    return results


# ─── Team history ─────────────────────────────────────────────────────────────

@app.get('/api/teams/{team}/history')
def get_team_history(team: str, seasons: int = 10):
    df = _load('team_season_stats')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')

    team = team.upper()
    tdf = df[df['team'] == team].sort_values('season', ascending=False).head(seasons)
    if tdf.empty:
        raise HTTPException(404, f'No data for team {team}')
    return tdf.fillna(0).to_dict(orient='records')


@app.get('/api/teams/{team}/h2h/{opponent}')
def get_h2h(team: str, opponent: str, limit: int = 10):
    df = _load('schedules')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')

    team, opponent = team.upper(), opponent.upper()
    mask = (
        ((df['home_team'] == team) & (df['away_team'] == opponent)) |
        ((df['home_team'] == opponent) & (df['away_team'] == team))
    )
    h2h = df[mask & (df['game_type'] == 'REG')].sort_values('gameday', ascending=False).head(limit)

    results = []
    for _, g in h2h.iterrows():
        is_home = g['home_team'] == team
        team_score = g['home_score'] if is_home else g['away_score']
        opp_score  = g['away_score'] if is_home else g['home_score']
        results.append({
            'game_id': g['game_id'],
            'season': int(g['season']),
            'week': int(g['week']),
            'gameday': g.get('gameday', ''),
            'team': team,
            'opponent': opponent,
            'team_score': int(team_score) if pd.notna(team_score) else None,
            'opp_score': int(opp_score) if pd.notna(opp_score) else None,
            'result': 'W' if team_score > opp_score else ('L' if team_score < opp_score else 'T'),
            'is_home': is_home,
        })

    wins = sum(1 for r in results if r['result'] == 'W')
    return {
        'team': team,
        'opponent': opponent,
        'record': f'{wins}-{len(results)-wins}',
        'games': results,
    }


# ─── Coaches ─────────────────────────────────────────────────────────────────

@app.get('/api/coaches')
@_memo_until_refresh
def get_coaches(season: int = None):
    df = _load('coach_records')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')

    if season:
        df = df[df['season'] == season]
    else:
        df = df[df['season'] == df['season'].max()]

    return df.sort_values('win_pct', ascending=False).fillna(0).to_dict(orient='records')


# ─── Venue conditions (historical, since future games have no observed weather) ─

@app.get('/api/venue-conditions')
def get_venue_conditions(team: str, week: int = None):
    """Historical average temp/wind for a team's home venue around a given
    week of the season — future games have no observed weather (nflverse
    records what happened, not a forecast), so we use real past games at
    the same venue and time of year instead."""
    from backend.data.features import normalize_team_abbr, denormalize_team_abbr

    schedules = _load('schedules')
    if schedules is None:
        raise HTTPException(503, 'Data not loaded.')

    team_norm = normalize_team_abbr(team)
    team_out = denormalize_team_abbr(team_norm)
    all_home = schedules[schedules['home_team'] == team_norm]
    if all_home.empty:
        return {'team': team_out, 'venue_type': 'unknown', 'sample_size': 0}

    stadium = all_home.sort_values('season').iloc[-1]['stadium']
    roof = all_home.sort_values('season').iloc[-1]['roof']

    if roof != 'outdoors':
        return {'team': team_out, 'stadium': stadium, 'venue_type': roof, 'sample_size': 0}

    home_games = all_home[all_home['roof'] == 'outdoors']
    if week:
        home_games = home_games[(home_games['week'] >= week - 1) & (home_games['week'] <= week + 1)]
    home_games = home_games.dropna(subset=['temp', 'wind'])

    if home_games.empty:
        return {'team': team_out, 'stadium': stadium, 'venue_type': 'outdoors', 'sample_size': 0}

    return {
        'team': team_out,
        'stadium': stadium,
        'venue_type': 'outdoors',
        'avg_temp': round(home_games['temp'].mean(), 1),
        'avg_wind': round(home_games['wind'].mean(), 1),
        'sample_size': len(home_games),
    }


# ─── Game of the Week ────────────────────────────────────────────────────────

def _super_bowl_numeral(season: int) -> str:
    """Super Bowl I was played for the 1966 season (Jan 1967)."""
    n = season - 1965
    vals = [(1000,'M'),(900,'CM'),(500,'D'),(400,'CD'),(100,'C'),(90,'XC'),
             (50,'L'),(40,'XL'),(10,'X'),(9,'IX'),(5,'V'),(4,'IV'),(1,'I')]
    out = ''
    for val, sym in vals:
        while n >= val:
            out += sym
            n -= val
    return out


# Frontend-style abbr -> (conference, division), mirroring js/teams.js's DIVISIONS.
NFL_DIVISIONS = {
    'BUF': ('AFC', 'East'), 'MIA': ('AFC', 'East'), 'NE': ('AFC', 'East'), 'NYJ': ('AFC', 'East'),
    'BAL': ('AFC', 'North'), 'CIN': ('AFC', 'North'), 'CLE': ('AFC', 'North'), 'PIT': ('AFC', 'North'),
    'HOU': ('AFC', 'South'), 'IND': ('AFC', 'South'), 'JAX': ('AFC', 'South'), 'TEN': ('AFC', 'South'),
    'DEN': ('AFC', 'West'), 'KC': ('AFC', 'West'), 'LV': ('AFC', 'West'), 'LAC': ('AFC', 'West'),
    'DAL': ('NFC', 'East'), 'NYG': ('NFC', 'East'), 'PHI': ('NFC', 'East'), 'WSH': ('NFC', 'East'),
    'CHI': ('NFC', 'North'), 'DET': ('NFC', 'North'), 'GB': ('NFC', 'North'), 'MIN': ('NFC', 'North'),
    'ATL': ('NFC', 'South'), 'CAR': ('NFC', 'South'), 'NO': ('NFC', 'South'), 'TB': ('NFC', 'South'),
    'ARI': ('NFC', 'West'), 'LAR': ('NFC', 'West'), 'SF': ('NFC', 'West'), 'SEA': ('NFC', 'West'),
}

# Fixed, subjective 0-1 prestige weight per franchise (fanbase/brand size) —
# the one non-performance Game of the Week factor, same as a real broadcaster's flex.
GOTW_MARQUEE_WEIGHT = {
    'DAL': 1.00, 'KC': 0.95, 'PHI': 0.90, 'SF': 0.88, 'GB': 0.85, 'PIT': 0.85, 'NE': 0.80,
    'SEA': 0.75, 'BUF': 0.72, 'BAL': 0.70, 'DET': 0.68, 'CHI': 0.68, 'LV': 0.65, 'WSH': 0.60,
    'MIN': 0.58, 'DEN': 0.58, 'CIN': 0.56, 'LAR': 0.56, 'NYG': 0.54, 'NYJ': 0.54, 'MIA': 0.52,
    'HOU': 0.50, 'ATL': 0.46, 'CLE': 0.46, 'NO': 0.46, 'IND': 0.42, 'LAC': 0.40, 'TB': 0.40,
    'ARI': 0.36, 'TEN': 0.34, 'CAR': 0.32, 'JAX': 0.30,
}



# Same per-real-week caching story as the division race article — keyed by
# team too, since this one's per-user (favorite team), not a single global pick.
_TEAM_CHECKUP_ARTICLE_CACHE = {}


@app.get('/api/team-checkup/article')
async def get_team_checkup_article(team: str, team_name: str = None, week: int = 0, x_api_key: Optional[str] = Header(None)):
    if not x_api_key:
        raise HTTPException(401, 'No API key provided. Add your Anthropic key in Settings.')

    from backend.data.features import normalize_team_abbr, denormalize_team_abbr
    abbr = denormalize_team_abbr(normalize_team_abbr(team))

    cache_key = (week, abbr)
    if cache_key in _TEAM_CHECKUP_ARTICLE_CACHE:
        return _TEAM_CHECKUP_ARTICLE_CACHE[cache_key]

    teams = sorted(_current_league_teams(), key=lambda t: -t['elo'])
    entry = next((t for t in teams if t['team'] == abbr), None)
    if not entry:
        raise HTTPException(503, 'No real standings data available for this team.')
    rank = next((i + 1 for i, t in enumerate(teams) if t['team'] == abbr), None)

    from backend.data.scores import get_team_scores
    scores = get_team_scores(abbr)

    from backend.api.llm import analyze_team_checkup
    try:
        result = await analyze_team_checkup(team_name or abbr, {**entry, 'rank': rank}, scores, x_api_key)
    except Exception as e:
        raise HTTPException(500, f'Claude API error: {str(e)}')

    _TEAM_CHECKUP_ARTICLE_CACHE[cache_key] = result
    return result


_SUPER_BOWL_ARTICLE_CACHE = {}


@app.get('/api/super-bowl/article')
async def get_super_bowl_article(afc: str, nfc: str, winner: str, confidence: float = None, week: int = 0, x_api_key: Optional[str] = Header(None)):
    if not x_api_key:
        raise HTTPException(401, 'No API key provided. Add your Anthropic key in Settings.')

    cache_key = (week, afc, nfc)
    if cache_key in _SUPER_BOWL_ARTICLE_CACHE:
        return _SUPER_BOWL_ARTICLE_CACHE[cache_key]

    teams = _current_league_teams()
    afc_entry = next((t for t in teams if t['team'] == afc), None)
    nfc_entry = next((t for t in teams if t['team'] == nfc), None)
    if not afc_entry or not nfc_entry:
        raise HTTPException(503, 'No real standings data available for these teams.')

    from backend.data.scores import get_team_scores
    afc_scores = get_team_scores(afc)
    nfc_scores = get_team_scores(nfc)

    from backend.api.llm import analyze_super_bowl
    try:
        result = await analyze_super_bowl(afc, nfc, winner, confidence, afc_entry, nfc_entry, afc_scores, nfc_scores, x_api_key)
    except Exception as e:
        raise HTTPException(500, f'Claude API error: {str(e)}')

    _SUPER_BOWL_ARTICLE_CACHE[cache_key] = result
    return result


# User-set multipliers for each real GOTW factor (applied to that factor's
# 0-1 min-max-normalized value across this week's candidate games).
GOTW_WEIGHTS = {
    'elo_strength': 1.0, 'elo_closeness': 0.7, 'division_rivalry': 1.4,
    'bubble_proximity': 1.7, 'win_streak': 0.9, 'marquee': 0.1,
}
# Flat bonus added on top of the weighted score for an exact rematch of last
# season's Conference Championship or Super Bowl — only during weeks 1-3,
# when that rematch narrative is still fresh.
GOTW_REMATCH_BONUS = {'CON': 1.0, 'SB': 3.0}


def _team_win_streak(schedules, season, team_norm):
    """Consecutive real wins immediately preceding the team's most recent
    completed game this season. 0 if their last game wasn't a win (or they
    haven't played yet)."""
    games = schedules[
        (schedules['season'] == season) & (schedules['game_type'] == 'REG') &
        ((schedules['home_team'] == team_norm) | (schedules['away_team'] == team_norm))
    ].dropna(subset=['home_score', 'away_score']).sort_values('week')
    streak = 0
    for _, g in games.iloc[::-1].iterrows():
        is_home = g['home_team'] == team_norm
        won = (g['home_score'] > g['away_score']) if is_home else (g['away_score'] > g['home_score'])
        if not won:
            break
        streak += 1
    return streak


def _conference_seeds(schedules, season, conference):
    """Real conference seed rank (1-16) by win differential, Elo tiebreak —
    an approximation of the true seeding rules, good enough for a
    playoff-bubble-stakes signal (not used for the actual bracket)."""
    from backend.data.features import normalize_team_abbr

    team_elo = {t['team']: t['elo'] for t in _current_league_teams()}
    conf_teams = [t for t, (c, _) in NFL_DIVISIONS.items() if c == conference]
    records = []
    for t in conf_teams:
        t_norm = normalize_team_abbr(t)
        games = schedules[
            (schedules['season'] == season) & (schedules['game_type'] == 'REG') &
            ((schedules['home_team'] == t_norm) | (schedules['away_team'] == t_norm))
        ].dropna(subset=['home_score', 'away_score'])
        wins = losses = 0
        for _, g in games.iterrows():
            if g['home_score'] == g['away_score']:
                continue
            is_home = g['home_team'] == t_norm
            won = (g['home_score'] > g['away_score']) if is_home else (g['away_score'] > g['home_score'])
            wins += 1 if won else 0
            losses += 0 if won else 1
        records.append((t, wins - losses, team_elo.get(t, 1500)))
    records.sort(key=lambda r: (-r[1], -r[2]))
    return {t: i + 1 for i, (t, _, _) in enumerate(records)}


def _bubble_score(seed):
    """Peaks at seed 7/8 — right at the real playoff cutoff line — and falls
    off toward the top seeds (safe) or the bottom (already out)."""
    return max(0.0, 1 - abs(seed - 7.5) / 7.5)


@app.get('/api/super-bowls')
@_memo_until_refresh
def get_super_bowls(count: int = 10):
    """Real Super Bowl results for the last `count` completed seasons."""
    from backend.data.features import denormalize_team_abbr

    schedules = _load('schedules')
    if schedules is None:
        raise HTTPException(503, 'Data not loaded.')

    sb_games = schedules[schedules['game_type'] == 'SB'].dropna(subset=['home_score', 'away_score'])
    sb_games = sb_games.sort_values('season', ascending=False).head(count)

    results = []
    for _, g in sb_games.iterrows():
        winner = g['home_team'] if g['home_score'] > g['away_score'] else g['away_team']
        loser = g['away_team'] if winner == g['home_team'] else g['home_team']
        win_score = int(max(g['home_score'], g['away_score']))
        lose_score = int(min(g['home_score'], g['away_score']))
        results.append({
            'season': int(g['season']),
            'numeral': _super_bowl_numeral(int(g['season'])),
            'winner': denormalize_team_abbr(winner),
            'loser': denormalize_team_abbr(loser),
            'score': f'{win_score}-{lose_score}',
            'margin': win_score - lose_score,
            'gameday': g.get('gameday', ''),
        })
    return results


@app.get('/api/gotw')
@_memo_until_refresh
def get_game_of_the_week(season: int, week: int):
    """Game of the Week: a weighted composite of real signals — combined Elo
    strength, Elo closeness, division rivalry, playoff-bubble proximity,
    active win streak, and franchise marquee value (GOTW_WEIGHTS) — plus a
    weeks-1-3-only flat bonus for an exact rematch of last season's
    Conference Championship or Super Bowl (GOTW_REMATCH_BONUS). Each
    continuous factor is min-max normalized to 0-1 across this week's real
    slate before its multiplier is applied, so the weights control relative
    influence cleanly regardless of the raw scale of each stat."""
    schedules = _load('schedules')
    if schedules is None:
        raise HTTPException(503, 'Data not loaded.')

    from backend.data.features import denormalize_team_abbr, normalize_team_abbr

    this_week = schedules[
        (schedules['season'] == season) & (schedules['week'] == week) &
        (schedules['game_type'] == 'REG')
    ]
    if this_week.empty:
        raise HTTPException(404, f'No games found for season {season} week {week}')

    team_lookup = {t['team']: t for t in _current_league_teams()}

    last_champ_games = schedules[
        (schedules['season'] == season - 1) & (schedules['game_type'].isin(['CON', 'SB']))
    ]

    def rematch_bonus(home_norm, away_norm):
        if week > 3:
            return 0.0
        pair = {home_norm, away_norm}
        matches = last_champ_games[
            last_champ_games.apply(lambda r: {r['home_team'], r['away_team']} == pair, axis=1)
        ]
        best = 0.0
        for _, pg in matches.iterrows():
            best = max(best, GOTW_REMATCH_BONUS.get(pg['game_type'], 0.0))
        return best

    seeds_cache = {}

    def bubble_for(team):
        conf = NFL_DIVISIONS.get(team, (None, None))[0]
        if conf is None:
            return 0.5
        if conf not in seeds_cache:
            seeds_cache[conf] = _conference_seeds(schedules, season, conf)
        return _bubble_score(seeds_cache[conf].get(team, 16))

    candidates = []
    for _, game in this_week.iterrows():
        home_norm, away_norm = game['home_team'], game['away_team']
        home = denormalize_team_abbr(home_norm)
        away = denormalize_team_abbr(away_norm)
        h = team_lookup.get(home, {'elo': 1500})
        a = team_lookup.get(away, {'elo': 1500})

        candidates.append({
            'home': home, 'away': away,
            'elo_strength': h['elo'] + a['elo'],
            'elo_gap': abs(h['elo'] - a['elo']),
            'division_rivalry': 1.0 if NFL_DIVISIONS.get(home) == NFL_DIVISIONS.get(away) else 0.0,
            'bubble': (bubble_for(home) + bubble_for(away)) / 2,
            'streak': max(_team_win_streak(schedules, season, home_norm), _team_win_streak(schedules, season, away_norm)),
            'marquee': (GOTW_MARQUEE_WEIGHT.get(home, 0.4) + GOTW_MARQUEE_WEIGHT.get(away, 0.4)) / 2,
            'bonus': rematch_bonus(home_norm, away_norm),
        })

    if not candidates:
        raise HTTPException(404, 'No games available to select from.')

    def normalize(key, invert=False):
        vals = [c[key] for c in candidates]
        lo, hi = min(vals), max(vals)
        span = hi - lo
        for c in candidates:
            n = 0.5 if span == 0 else (c[key] - lo) / span
            c[f'{key}_norm'] = (1 - n) if invert else n

    normalize('elo_strength')
    normalize('elo_gap', invert=True)
    normalize('streak')
    normalize('bubble')
    normalize('marquee')

    for c in candidates:
        c['score'] = (
            GOTW_WEIGHTS['elo_strength'] * c['elo_strength_norm'] +
            GOTW_WEIGHTS['elo_closeness'] * c['elo_gap_norm'] +
            GOTW_WEIGHTS['division_rivalry'] * c['division_rivalry'] +
            GOTW_WEIGHTS['bubble_proximity'] * c['bubble_norm'] +
            GOTW_WEIGHTS['win_streak'] * c['streak_norm'] +
            GOTW_WEIGHTS['marquee'] * c['marquee_norm'] +
            c['bonus']
        )

    best = max(candidates, key=lambda c: c['score'])

    reasons = []
    if best['bonus'] >= GOTW_REMATCH_BONUS['SB']:
        reasons.append('a Super Bowl rematch')
    elif best['bonus'] >= GOTW_REMATCH_BONUS['CON']:
        reasons.append('a Conference Championship rematch')
    if best['division_rivalry']:
        reasons.append('a division rivalry')
    if best['streak'] >= 3:
        reasons.append(f"a {best['streak']}-game real win streak")
    if best['bubble'] > 0.8:
        reasons.append('real playoff-bubble stakes for both teams')
    if not reasons:
        reasons.append('the strongest overall composite score on the board')

    return {
        'home_team': best['home'],
        'away_team': best['away'],
        'reason': 'Weighted GOTW pick — ' + ', '.join(reasons) + '.',
        'score': round(best['score'], 2),
    }


# ─── Player Stats ────────────────────────────────────────────────────────────

PLAYER_STAT_CATEGORIES = {
    'passing_yards': ('Passing Yards', 'passing_yards'),
    'passing_tds': ('Passing TDs', 'passing_tds'),
    'rushing_yards': ('Rushing Yards', 'rushing_yards'),
    'rushing_tds': ('Rushing TDs', 'rushing_tds'),
    'receptions': ('Receptions', 'receptions'),
    'receiving_yards': ('Receiving Yards', 'receiving_yards'),
    'receiving_tds': ('Receiving TDs', 'receiving_tds'),
    'sacks': ('Sacks', 'def_sacks'),
    'interceptions': ('Interceptions (Def.)', 'def_interceptions'),
}

PLAYER_STAT_DETAIL_COLS = [
    'passing_yards', 'passing_tds', 'passing_interceptions', 'carries', 'rushing_yards',
    'rushing_tds', 'receptions', 'targets', 'receiving_yards', 'receiving_tds',
    'def_sacks', 'def_interceptions', 'fantasy_points',
]


@app.get('/api/player-stats/leaders')
def get_player_stat_leaders(season: int = None, week: int = None, limit: int = 10):
    """Real season-to-date (or single-week) statistical leaders, computed
    live from nflverse's per-game player box scores — not mock/estimated."""
    from backend.data.features import denormalize_team_abbr

    df = _load('weekly_player_stats')
    if df is None or df.empty:
        raise HTTPException(503, 'Player stats not loaded — run the data pipeline.')

    if season is None:
        season = int(df['season'].max())
    d = df[(df['season'] == season) & (df['season_type'] == 'REG')]
    if week is not None:
        d = d[d['week'] == week]
    if d.empty:
        raise HTTPException(404, f'No player stats for season {season}' + (f' week {week}' if week else ''))

    agg_cols = {col: (col, 'sum') for _, col in PLAYER_STAT_CATEGORIES.values()}
    grouped = d.groupby(['player_display_name', 'team', 'position'], as_index=False).agg(
        games=('week', 'nunique'), **agg_cols,
    )

    categories = {}
    for key, (label, col) in PLAYER_STAT_CATEGORIES.items():
        top = grouped[grouped[col] > 0].sort_values(col, ascending=False).head(limit)
        categories[key] = {
            'label': label,
            'leaders': [
                {
                    'player': row['player_display_name'],
                    'team': denormalize_team_abbr(row['team']),
                    'position': row['position'],
                    'value': round(float(row[col]), 1),
                    'games': int(row['games']),
                }
                for _, row in top.iterrows()
            ],
        }

    return {
        'season': season,
        'week': week,
        'weeks_played': sorted(int(w) for w in d['week'].unique().tolist()),
        'categories': categories,
    }


@app.get('/api/player-stats/player')
def get_player_weekly_stats(name: str, season: int = None):
    """Real week-by-week box score log for one player, plus season totals."""
    from backend.data.features import denormalize_team_abbr

    df = _load('weekly_player_stats')
    if df is None or df.empty:
        raise HTTPException(503, 'Player stats not loaded — run the data pipeline.')

    if season is None:
        season = int(df['season'].max())
    d = df[(df['season'] == season) & (df['season_type'] == 'REG')]

    matches = d[d['player_display_name'].str.lower() == name.lower()]
    if matches.empty:
        matches = d[d['player_display_name'].str.lower().str.contains(name.lower(), na=False, regex=False)]
    if matches.empty:
        raise HTTPException(404, f'No {season} stats found for player matching "{name}"')

    matches = matches.sort_values('week')
    weekly = []
    for _, row in matches.iterrows():
        weekly.append({
            'week': int(row['week']),
            'team': denormalize_team_abbr(row['team']),
            'opponent': denormalize_team_abbr(row['opponent_team']),
            **{c: round(float(row[c]), 1) if pd.notna(row[c]) else 0 for c in PLAYER_STAT_DETAIL_COLS},
        })
    totals = {c: round(float(matches[c].sum()), 1) for c in PLAYER_STAT_DETAIL_COLS}

    return {
        'player': matches.iloc[0]['player_display_name'],
        'position': matches.iloc[0]['position'],
        'season': season,
        'games': len(matches),
        'weekly': weekly,
        'totals': totals,
    }


# ─── Injuries ────────────────────────────────────────────────────────────────

@app.get('/api/injuries')
def get_injuries(season: int = None, week: int = None, team: str = None):
    from backend.data.features import normalize_team_abbr, denormalize_team_abbr

    df = _load('injuries')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')

    # Only rows with an actual game-status designation — most injury-report
    # rows are practice-status-only entries with no report_status yet.
    df = df[df['report_status'].isin(['Out', 'Doubtful', 'Questionable'])]
    if df.empty:
        return []

    if season:
        df = df[df['season'] == season]
    else:
        # Latest season that actually has graded statuses — self-corrects to
        # last season if the current one hasn't been published yet.
        df = df[df['season'] == df['season'].max()]

    if week:
        df = df[df['week'] == week]
    else:
        df = df[df['week'] == df['week'].max()]

    if team:
        df = df[df['team'] == normalize_team_abbr(team)]

    df = df.sort_values(['team', 'report_status'])
    return [
        {
            'team': denormalize_team_abbr(row['team']),
            'player': row['full_name'],
            'pos': row['position'],
            'status': row['report_status'],
        }
        for _, row in df.iterrows()
    ]


# ─── Team & Player Scores ────────────────────────────────────────────────────

@app.get('/api/teams/{team}/scores')
def get_team_scores(team: str, season: int = None):
    from backend.data.scores import get_team_scores as _get_scores
    return _get_scores(team.upper(), season)


@app.get('/api/teams/{team}/scores/compare/{opponent}')
def compare_teams(team: str, opponent: str, season: int = None):
    from backend.data.scores import get_team_scores as _get_scores
    return {
        'home': _get_scores(team.upper(), season),
        'away': _get_scores(opponent.upper(), season),
    }


# ─── Predictions ─────────────────────────────────────────────────────────────

# Elo/rolling-form/H2H/coach-strength over 7,000+ historical games takes ~45s
# to build. It only depends on the static parquet cache, which doesn't change
# during a server's lifetime, so we build it once and reuse it for every
# /predict and /analyze call after that.
#
# Built eagerly at startup (see the startup event below) rather than lazily
# on first request — a lazy build let every request in the initial burst of
# concurrent page-load hydration calls see the cache empty and race to build
# it independently, pegging the CPU and making the whole server unresponsive
# for the first minute after every restart. The lock below is a second line
# of defense in case anything ever calls this before startup completes.
_matchup_pipeline = None
_matchup_pipeline_lock = threading.Lock()


def _build_matchup_pipeline():
    from backend.data.features import (
        load_cache, _build_rolling_stats, _compute_elo, _build_h2h,
        _build_coach_strength, _build_week_percentile_ref,
        _build_season_coach_pct_ref,
    )

    schedules = load_cache('schedules')
    coach_records = load_cache('coach_records')

    reg = schedules[schedules['game_type'] == 'REG'].copy()
    reg = reg.dropna(subset=['home_score', 'away_score'])
    reg = reg.sort_values(['season', 'week']).reset_index(drop=True)

    rolling = _build_rolling_stats(reg)
    coach_strength = _build_coach_strength(coach_records)

    return {
        'schedules': schedules,
        'reg': reg,
        'elo': _compute_elo(reg),
        'rolling': rolling,
        'h2h_data': _build_h2h(reg),
        'coach_strength': coach_strength,
        'week_ref': _build_week_percentile_ref(rolling),
        'coach_pct_ref': _build_season_coach_pct_ref(coach_strength),
    }


def _get_matchup_pipeline():
    global _matchup_pipeline
    if _matchup_pipeline is not None:
        return _matchup_pipeline

    with _matchup_pipeline_lock:
        if _matchup_pipeline is None:  # re-check: another thread may have built it while we waited
            _matchup_pipeline = _build_matchup_pipeline()
    return _matchup_pipeline


@app.on_event('startup')
def _warm_matchup_pipeline():
    """Build the pipeline once, synchronously, before the server starts
    accepting requests — so the first page load after a restart is fast
    instead of triggering the concurrent-build stampede described above."""
    _get_matchup_pipeline()
    # Also load the trained models now: unpickling them on the first request
    # cost ~10s on Render's free CPU, with a whole page of predictions waiting.
    try:
        predict('KC', 'BUF')
        predict_nn('KC', 'BUF')
    except Exception as e:
        print(f'[startup] model warmup skipped: {e}')


@app.on_event('startup')
async def _limit_worker_threads():
    # Starlette runs every plain `def` endpoint in a shared thread pool (40 by
    # default). A page load fires dozens of requests at once, and 40 threads
    # each holding pandas work pushed Render's 512 MB instance over its limit.
    anyio.to_thread.current_default_thread_limiter().total_tokens = 8


# ─── Automatic schedule refresh ─────────────────────────────────────────────
# schedules.parquet is a point-in-time snapshot from nflverse — nothing kept
# it fresh before this, so a week that actually finished in real life stayed
# "in progress" here until someone manually re-fetched it and restarted the
# server. This loop does that automatically: re-fetch the real schedule,
# rebuild the stats derived from it, and hot-swap every in-process cache that
# holds schedule data, with no restart required.
SCHEDULE_REFRESH_INTERVAL_SECONDS = 3 * 60 * 60  # every 3 hours
REFRESH_TIMEOUT_SECONDS = 900  # hang guard, not a speed limit: Render's free CPU needs minutes to rebuild Elo

REFRESH_LOG_PATH = os.path.join(os.path.dirname(__file__), 'cache', 'refresh.log')


def _log_refresh(msg: str):
    """Durable log, not just stdout — stdout only survives as long as
    whatever redirected it (e.g. a nohup'd log file in /tmp) does, and found
    both refresh loops dead silent for 9 days with the evidence gone because
    /tmp had been cleared. This file lives in backend/cache like everything
    else this app persists, so a `tail` of it is always there to check."""
    line = f'{time.strftime("%Y-%m-%d %H:%M:%S")} {msg}'
    print(line)
    try:
        with open(REFRESH_LOG_PATH, 'a') as f:
            f.write(line + '\n')
    except Exception:
        pass  # logging failing is never worth crashing a refresh over


def _refresh_schedule_data():
    from backend.data.pipeline import load_or_fetch, fetch_schedules, build_team_season_stats, build_coach_records, cache_path

    schedules = load_or_fetch('schedules', fetch_schedules, force=True)
    team_stats = build_team_season_stats(schedules)
    team_stats.to_parquet(cache_path('team_season_stats'), index=False)
    coaches = build_coach_records(schedules)
    coaches.to_parquet(cache_path('coach_records'), index=False)

    # Hot-swap the data every endpoint actually reads from.
    _cache['schedules'] = schedules
    _cache['team_season_stats'] = team_stats
    _cache['coach_records'] = coaches

    # The matchup pipeline (Elo, rolling form, h2h) is derived from schedules.
    # Build the new one off to the side and swap it in, so predictions keep
    # using the old one meanwhile instead of all waiting on the rebuild —
    # which takes over a minute on Render's free CPU.
    global _matchup_pipeline
    _matchup_pipeline = _build_matchup_pipeline()
    _bump_data_generation()
    _prewarm_memo()


async def _schedule_refresh_loop():
    while True:
        try:
            # wait_for, not a bare await — a hung network fetch (nflverse's
            # endpoint stalling, no timeout of its own) would otherwise block
            # this one await forever, silently freezing every future refresh
            # since the loop never reaches its next iteration. This is what
            # actually happened: both loops ran once, then went dead for 9
            # days with nothing in the logs, because there was nothing to
            # time the hang out and let the loop try again.
            await asyncio.wait_for(asyncio.to_thread(_refresh_schedule_data), timeout=REFRESH_TIMEOUT_SECONDS)
            _log_refresh('[schedule-refresh] refreshed')
        except Exception as e:
            _log_refresh(f'[schedule-refresh] failed: {e}')
        await asyncio.sleep(SCHEDULE_REFRESH_INTERVAL_SECONDS)


@app.on_event('startup')
async def _start_schedule_refresh_loop():
    # Fire-and-forget: the first run happens almost immediately (catching up
    # any staleness from before this server started) and then every interval
    # after that. Runs in a thread so the fetch/rebuild never blocks requests.
    asyncio.create_task(_schedule_refresh_loop())


# Fill the per-refresh memo ahead of time so the first visitor after a
# restart or data refresh doesn't pay for computing these (the magazine pages
# took 10-25s that way). Called with the exact keyword arguments FastAPI
# passes for the frontend's requests, so the memo keys match.
def _prewarm_memo():
    calls = [
        (get_power_rankings, {}),
        (get_elo_movers, {'limit': 8}),
        (get_team_strengths, {'team': None}),
        (get_team_form, {}),
        (get_playoff_dna, {}),
        (get_coaches, {'season': None}),
        (get_super_bowls, {'count': 8}),
    ]
    # Game of the Week for the current week, worked out the same way the
    # frontend's determineCurrentWeek does (first regular-season week with an
    # unfinished game), so the dashboard's /gotw request is already answered.
    try:
        sched = _load('schedules')
        season = int(sched['season'].max())
        reg = sched[(sched['season'] == season) & (sched['game_type'] == 'REG') & sched['gameday'].notna()]
        unfinished = reg[reg['home_score'].isna() | reg['away_score'].isna()]
        week = int(unfinished['week'].min()) if len(unfinished) else int(reg['week'].max())
        calls.append((get_game_of_the_week, {'season': season, 'week': week}))
    except Exception as e:
        _log_refresh(f'[prewarm] current week lookup failed: {e}')
    for fn, kwargs in calls:
        try:
            fn(**kwargs)
        except Exception as e:
            _log_refresh(f'[prewarm] {fn.__name__} failed: {e}')


PREWARM_DELAY_SECONDS = 15  # let the first page load's own requests go first


@app.on_event('startup')
async def _start_prewarm():
    async def run():
        await asyncio.sleep(PREWARM_DELAY_SECONDS)
        await asyncio.to_thread(_prewarm_memo)
    asyncio.create_task(run())


# Same idea, separate loop: weekly_player_stats.parquet/seasonal_rosters.parquet
# had the exact same "nothing ever re-fetches this" problem — found stale by
# two months at one point. A much longer interval is fine here (box scores and
# rosters don't change inside a day the way "is this week over" does), but it
# still needs to be automatic, not something someone has to notice and ask for.
PLAYER_DATA_REFRESH_INTERVAL_SECONDS = 12 * 60 * 60  # every 12 hours


def _refresh_player_data():
    from backend.data.pipeline import load_or_fetch, fetch_weekly_player_stats, fetch_seasonal_rosters

    weekly_player_stats = load_or_fetch('weekly_player_stats', fetch_weekly_player_stats, force=True)
    seasonal_rosters = load_or_fetch('seasonal_rosters', fetch_seasonal_rosters, force=True)

    _cache['weekly_player_stats'] = weekly_player_stats
    _cache['seasonal_rosters'] = seasonal_rosters
    _bump_data_generation()
    _prewarm_memo()


PLAYER_DATA_REFRESH_TIMEOUT_SECONDS = 900  # pulls more data than the schedule refresh — same hang risk


PLAYER_DATA_FIRST_REFRESH_DELAY_SECONDS = 180


async def _player_data_refresh_loop():
    # Parsing the player-stats download takes ~30s of Render's free CPU, and
    # running it at boot starved the first page load's predictions. The
    # deployed copy is recent enough to serve until this first refresh.
    await asyncio.sleep(PLAYER_DATA_FIRST_REFRESH_DELAY_SECONDS)
    while True:
        try:
            await asyncio.wait_for(asyncio.to_thread(_refresh_player_data), timeout=PLAYER_DATA_REFRESH_TIMEOUT_SECONDS)
            _log_refresh('[player-data-refresh] refreshed')
        except Exception as e:
            _log_refresh(f'[player-data-refresh] failed: {e}')
        await asyncio.sleep(PLAYER_DATA_REFRESH_INTERVAL_SECONDS)


@app.on_event('startup')
async def _start_player_data_refresh_loop():
    asyncio.create_task(_player_data_refresh_loop())


def _build_matchup_features(home: str, away: str):
    """Shared feature-building logic for /predict and /analyze — includes
    Elo, rolling form, H2H, coach strength, and point-in-time position
    strengths (offense/defense/coaching/momentum)."""
    from backend.data.features import _position_strength_features, normalize_team_abbr

    p = _get_matchup_pipeline()
    reg = p['reg']
    elo = p['elo']
    rolling = p['rolling']
    h2h_data = p['h2h_data']
    coach_strength = p['coach_strength']
    week_ref = p['week_ref']
    coach_pct_ref = p['coach_pct_ref']
    # reg is already filtered to games with real scores, so its max season is
    # the latest one with actual completed data — schedules['season'].max()
    # instead would return the current season even before it's been played
    # (e.g. 2026 with zero completed games), silently defaulting every
    # rolling-form, coach-strength, and position-strength lookup below to
    # their fallback values (0.5 win%, 22 ppg, etc.) for every real team.
    max_season = int(reg['season'].max())

    # home/away stay as the caller's abbreviation for response labels;
    # historical lookups use nflverse's convention (LA/WAS vs LAR/WSH).
    home, away = normalize_team_abbr(home), normalize_team_abbr(away)

    home_games = reg[(reg['home_team'] == home) | (reg['away_team'] == home)]
    away_games = reg[(reg['home_team'] == away) | (reg['away_team'] == away)]
    last_home_gid = home_games.iloc[-1]['game_id'] if len(home_games) else None
    last_away_gid = away_games.iloc[-1]['game_id'] if len(away_games) else None

    home_elo = elo.get((home, last_home_gid), 1500) if last_home_gid else 1500
    away_elo = elo.get((away, last_away_gid), 1500) if last_away_gid else 1500

    # Each team's own most recent snapshot — NOT a shared "current season".
    # Once any real game anywhere has a score, max_season above jumps to that
    # season, but a team that hasn't played yet has no rolling/coach entry for
    # it at all; looking that up directly silently returns {} and every one
    # of that team's real form/coaching features quietly resets to bland
    # defaults (0.5 win%, 22 ppg) while its Elo stays real — exactly the kind
    # of mismatch that made the model's own top factor point one way and its
    # prediction go the other. Each team must fall back to its own latest
    # actual entry (e.g. last week of the prior season) instead.
    def _latest_rolling(team):
        keys = [(s, w) for (t, s, w) in rolling if t == team]
        return rolling.get((team, *max(keys)), {}) if keys else {}

    def _latest_coach(coach_name):
        seasons = [s for (c, s) in coach_strength if c == coach_name]
        return coach_strength.get((coach_name, max(seasons)), {}) if seasons else {}

    def _latest_week_ref(team):
        keys = [(s, w) for (t, s, w) in rolling if t == team]
        return week_ref.get(max(keys)) if keys else None

    def _latest_coach_ref(coach_name):
        seasons = [s for (c, s) in coach_strength if c == coach_name]
        return coach_pct_ref.get(max(seasons)) if seasons else None

    hroll = _latest_rolling(home)
    aroll = _latest_rolling(away)

    hh2h = {}
    for key, val in h2h_data.items():
        if key[0] == home and key[1] == away:
            hh2h = val

    home_coaches = reg[reg['home_team'] == home]['home_coach'].dropna()
    away_coaches = reg[reg['away_team'] == away]['away_coach'].dropna()
    hcoach_name = home_coaches.iloc[-1] if len(home_coaches) else ''
    acoach_name = away_coaches.iloc[-1] if len(away_coaches) else ''
    hcoach = _latest_coach(hcoach_name)
    acoach = _latest_coach(acoach_name)

    pos = _position_strength_features(
        hroll, aroll, hcoach, acoach,
        _latest_week_ref(home), _latest_coach_ref(hcoach_name),
        _latest_week_ref(away), _latest_coach_ref(acoach_name),
    )

    features = {
        'home_elo': home_elo,
        'away_elo': away_elo,
        'elo_diff': home_elo - away_elo,
        'home_roll_win_pct': hroll.get('win_pct', 0.5),
        'home_roll_point_diff': hroll.get('point_diff', 0),
        'home_roll_ppg': hroll.get('ppg', 22),
        'home_roll_papg': hroll.get('papg', 22),
        'away_roll_win_pct': aroll.get('win_pct', 0.5),
        'away_roll_point_diff': aroll.get('point_diff', 0),
        'away_roll_ppg': aroll.get('ppg', 22),
        'away_roll_papg': aroll.get('papg', 22),
        'roll_win_diff': hroll.get('win_pct', 0.5) - aroll.get('win_pct', 0.5),
        'roll_pd_diff': hroll.get('point_diff', 0) - aroll.get('point_diff', 0),
        'home_season_win_pct': hroll.get('season_win_pct', 0.5),
        'away_season_win_pct': aroll.get('season_win_pct', 0.5),
        'home_season_pd': hroll.get('season_pd', 0),
        'away_season_pd': aroll.get('season_pd', 0),
        'is_home': 1,
        'rest_diff': 0,
        'h2h_home_win_pct': hh2h.get('win_pct', 0.5),
        'h2h_meetings': hh2h.get('meetings', 0),
        'h2h_avg_spread': hh2h.get('avg_spread', 0),
        'home_coach_win_pct': hcoach.get('career_win_pct', 0.5),
        'away_coach_win_pct': acoach.get('career_win_pct', 0.5),
        'home_coach_playoff_rate': hcoach.get('playoff_rate', 0),
        'away_coach_playoff_rate': acoach.get('playoff_rate', 0),
        'coach_win_diff': hcoach.get('career_win_pct', 0.5) - acoach.get('career_win_pct', 0.5),
        **pos,
    }

    extra = {
        'home_elo': home_elo, 'away_elo': away_elo,
        'home_coach': hcoach_name, 'away_coach': acoach_name,
    }
    return features, extra


@app.get('/api/predict/{home_team}/{away_team}')
def predict(home_team: str, away_team: str, season: int = 2025, week: int = 1):
    from backend.models.predict import predict_game
    from backend.models import weights as model_weights

    home = home_team.upper()
    away = away_team.upper()

    try:
        features, extra = _build_matchup_features(home, away)
    except FileNotFoundError as e:
        raise HTTPException(503, str(e))

    result = predict_game(model_weights.apply_weights(features))
    result.update({
        'home_team': home,
        'away_team': away,
        'home_elo': round(extra['home_elo'], 1),
        'away_elo': round(extra['away_elo'], 1),
        'home_coach': extra['home_coach'],
        'away_coach': extra['away_coach'],
    })
    return result


@app.get('/api/predict-nn/{home_team}/{away_team}')
def predict_nn(home_team: str, away_team: str, season: int = 2025, week: int = 1):
    """Same matchup, same real features, but run through the neural-net
    models instead of the GradientBoosting ones — for direct comparison,
    not as a replacement for /api/predict."""
    from backend.models.predict import predict_game_nn
    from backend.models import weights as model_weights

    home = home_team.upper()
    away = away_team.upper()

    try:
        features, extra = _build_matchup_features(home, away)
    except FileNotFoundError as e:
        raise HTTPException(503, str(e))

    result = predict_game_nn(model_weights.apply_weights(features))
    result.update({
        'home_team': home,
        'away_team': away,
        'home_elo': round(extra['home_elo'], 1),
        'away_elo': round(extra['away_elo'], 1),
        'home_coach': extra['home_coach'],
        'away_coach': extra['away_coach'],
    })
    return result


# ─── LLM Game Analysis ───────────────────────────────────────────────────────

@app.get('/api/analyze/{home_team}/{away_team}')
async def analyze_game(
    home_team: str,
    away_team: str,
    x_api_key: Optional[str] = Header(None),
):
    if not x_api_key:
        raise HTTPException(401, 'No API key provided. Add your Anthropic key in Settings.')

    from backend.api.llm import analyze_game as _analyze
    from backend.models.predict import predict_game
    from backend.models import weights as model_weights

    home = home_team.upper()
    away = away_team.upper()

    try:
        features, extra = _build_matchup_features(home, away)
    except FileNotFoundError as e:
        raise HTTPException(503, str(e))

    prediction = predict_game(model_weights.apply_weights(features))

    try:
        result = await _analyze(home, away, prediction, x_api_key)
    except Exception as e:
        raise HTTPException(500, f'Claude API error: {str(e)}')

    return result


@app.post('/api/complaint-response')
async def complaint_response(
    body: dict = Body(...),
    x_api_key: Optional[str] = Header(None),
):
    if not x_api_key:
        raise HTTPException(401, 'No API key provided. Add your Anthropic key in Settings.')

    complaint = (body or {}).get('complaint', '').strip()
    if not complaint:
        raise HTTPException(400, 'No complaint provided.')
    history = (body or {}).get('history', [])

    from backend.api.llm import get_complaint_responses

    try:
        return await get_complaint_responses(complaint, history, x_api_key)
    except Exception as e:
        raise HTTPException(500, f'Claude API error: {str(e)}')


# ─── Model Weights (factor multipliers) ─────────────────────────────────────

@app.get('/api/model/weights')
def get_model_weights():
    from backend.models import weights as model_weights
    return {
        'weights': model_weights.get_weights(),
        'defaults': model_weights.DEFAULT_WEIGHTS,
        'groups': model_weights.FACTOR_GROUPS,
        'min': model_weights.MIN_MULT,
        'max': model_weights.MAX_MULT,
    }


@app.post('/api/model/weights')
def update_model_weights(updates: dict = Body(...)):
    from backend.models import weights as model_weights
    try:
        return {'weights': model_weights.set_weights(updates)}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get('/api/model/cv-results')
def get_model_cv_results():
    """Real 5-fold time-series cross-validation results from the last actual
    training run (backend/models/train.py) — not estimated."""
    path = os.path.join(os.path.dirname(__file__), 'models', 'cv_results.json')
    if not os.path.exists(path):
        raise HTTPException(503, 'No CV results available — run backend.models.train first.')
    with open(path) as f:
        return json.load(f)


@app.get('/api/model/cv-results-nn')
def get_model_cv_results_nn():
    """Same real 5-fold CV, same training set, but for the neural-net models
    (backend/models/train_nn.py) — a direct, apples-to-apples comparison
    against the GradientBoosting models above."""
    path = os.path.join(os.path.dirname(__file__), 'models', 'cv_results_nn.json')
    if not os.path.exists(path):
        raise HTTPException(503, 'No NN CV results available — run backend.models.train_nn first.')
    with open(path) as f:
        return json.load(f)


# ─── Season simulation (Monte Carlo) ────────────────────────────────────────

@app.get('/api/simulate/season')
def simulate_season(season: int = 2025, iterations: int = 1000):
    from backend.models.predict import predict_game
    import random

    df = _load('schedules')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')

    # Get remaining games for this season
    remaining = df[
        (df['season'] == season) &
        (df['game_type'] == 'REG') &
        (df['home_score'].isna())
    ]

    if remaining.empty:
        return {'message': 'No remaining games found for this season', 'season': season}

    team_wins = {t: [0] * iterations for t in
                 pd.concat([df['home_team'], df['away_team']]).unique()}

    for i in range(iterations):
        wins = {}
        for _, game in remaining.iterrows():
            home, away = game['home_team'], game['away_team']
            result = predict_game({'elo_diff': 0, 'is_home': 1,
                                   **{k: 0 for k in ['roll_win_diff', 'roll_pd_diff',
                                       'home_roll_win_pct', 'home_roll_point_diff',
                                       'home_roll_ppg', 'home_roll_papg',
                                       'away_roll_win_pct', 'away_roll_point_diff',
                                       'away_roll_ppg', 'away_roll_papg',
                                       'home_season_win_pct', 'away_season_win_pct',
                                       'home_season_pd', 'away_season_pd',
                                       'rest_diff', 'h2h_home_win_pct',
                                       'h2h_meetings', 'h2h_avg_spread',
                                       'home_coach_win_pct', 'away_coach_win_pct',
                                       'home_coach_playoff_rate', 'away_coach_playoff_rate',
                                       'coach_win_diff']}})
            if random.random() < result['home_win_prob']:
                wins[home] = wins.get(home, 0) + 1
            else:
                wins[away] = wins.get(away, 0) + 1

        for team, w in wins.items():
            if team in team_wins:
                team_wins[team][i] = w

    return {
        'season': season,
        'iterations': iterations,
        'teams': [
            {
                'team': team,
                'avg_projected_wins': round(sum(wins) / iterations, 1),
                'playoff_odds': round(sum(1 for w in wins if w >= 9) / iterations, 3),
            }
            for team, wins in sorted(team_wins.items(), key=lambda x: -sum(x[1]))
            if sum(x[1]) > 0
        ]
    }


# ─── Magazine polls ──────────────────────────────────────────────────────────

@app.get('/api/polls/{poll_id}')
def get_poll(poll_id: str, options: str):
    valid_options = options.split(',')
    return polls.get_results(poll_id, valid_options)


@app.post('/api/polls/{poll_id}/vote')
def vote_poll(poll_id: str, body: dict = Body(...)):
    option = body.get('option')
    valid_options = body.get('options', [])
    try:
        return polls.vote(poll_id, option, valid_options)
    except ValueError as e:
        raise HTTPException(400, str(e))


# ─── Wallet (Draft Capital) ───────────────────────────────────────────────────

@app.get('/api/wallet')
def get_wallet():
    return wallet.get_state()


@app.post('/api/wallet/daily-bonus')
def wallet_daily_bonus():
    return wallet.claim_daily_bonus()


@app.post('/api/wallet/pick-bonus/{game_id}')
def wallet_pick_bonus(game_id: str):
    return wallet.award_pick_bonus(game_id)


@app.post('/api/wallet/sim-bonus')
def wallet_sim_bonus():
    return wallet.claim_sim_bonus()


@app.post('/api/wallet/grade-picks')
def wallet_grade_picks(picks: dict = Body(...)):
    df = _load('schedules')
    if df is None:
        raise HTTPException(503, 'Data not loaded.')
    return wallet.grade_picks(picks, df)


# ─── Static files (serve frontend) ──────────────────────────────────────────

# This deploy copy serves the frontend from the same FastAPI app/port
# (unlike local dev, which runs a separate python http.server on 3456) —
# one Render web service, no CORS to configure, no second process to run.
# Must be mounted last: StaticFiles with html=True catches every path that
# didn't match an /api/* route above, including '/'.
app.mount('/', StaticFiles(directory=STATIC_DIR, html=True), name='static')
