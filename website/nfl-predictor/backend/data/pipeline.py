"""
NFL data pipeline — downloads and caches historical data via nfl_data_py.
Run directly to refresh: python3 -m backend.data.pipeline
"""

import json
import os
import ssl
import sys
import certifi
import pandas as pd
import nfl_data_py as nfl

# Fix macOS Python SSL certificate issue
ssl._create_default_https_context = lambda: ssl.create_default_context(cafile=certifi.where())

CACHE_DIR = os.path.join(os.path.dirname(__file__), '..', 'cache')
os.makedirs(CACHE_DIR, exist_ok=True)

SEASONS = list(range(1999, 2027))  # 1999–2026


def cache_path(name):
    return os.path.join(CACHE_DIR, f'{name}.parquet')


def json_cache_path(name):
    return os.path.join(CACHE_DIR, f'{name}.json')


# Only the columns the API actually reads. The full nflverse files are up to
# 150 columns wide, and holding them in memory pushed the server past
# Render's 512 MB limit.
KEEP_COLS = {
    'weekly_player_stats': [
        'season', 'season_type', 'week', 'player_display_name', 'team', 'opponent_team', 'position',
        'passing_yards', 'passing_tds', 'passing_interceptions', 'carries', 'rushing_yards',
        'rushing_tds', 'receptions', 'targets', 'receiving_yards', 'receiving_tds',
        'def_sacks', 'def_interceptions', 'fantasy_points',
    ],
    'seasonal_rosters': [
        'season', 'week', 'player_id', 'player_name', 'position', 'team', 'jersey_number', 'college',
        'years_exp', 'draft_number', 'entry_year', 'age', 'status', 'headshot_url',
    ],
    'injuries': ['season', 'week', 'team', 'full_name', 'position', 'report_status'],
}


def prune_columns(name, df):
    if name not in KEEP_COLS:
        return df
    return df[[c for c in KEEP_COLS[name] if c in df.columns]].copy()


def load_or_fetch(name, fetch_fn, force=False):
    path = cache_path(name)
    if os.path.exists(path) and not force:
        print(f'  [cache] {name}')
        return pd.read_parquet(path)
    print(f'  [fetch] {name} ...', flush=True)
    df = prune_columns(name, fetch_fn())
    # Coerce mixed-type object columns to string so pyarrow can serialize them
    for col in df.select_dtypes(include='object').columns:
        df[col] = df[col].astype(str)
    df.to_parquet(path, index=False, engine='pyarrow')
    print(f'  [done]  {name} — {len(df):,} rows')
    return df


def fetch_schedules():
    # nfl_data_py's import_schedules() hard-codes http://www.habitatring.com/
    # games.csv, a community mirror that's gone 404 (confirmed independently
    # of this app — not a network/auth issue on our end). Fetching the same
    # data straight from nflverse's own GitHub release avoids depending on
    # that mirror at all; same schema, same real data, back to 1999.
    df = pd.read_parquet('https://github.com/nflverse/nflverse-data/releases/download/schedules/games.parquet')
    return df[df['season'].isin(SEASONS)].reset_index(drop=True)


def fetch_seasonal_rosters():
    # The API only ever serves the latest season's roster, and pulling all 28
    # seasons took ~45s of CPU on Render's free instance at every startup.
    frames = []
    for year in (SEASONS[-2], SEASONS[-1]):
        try:
            frames.append(nfl.import_seasonal_rosters([year]))
        except Exception as e:
            print(f'  [skip]  rosters {year} not published yet ({e})')
    return pd.concat(frames, ignore_index=True)


def fetch_weekly_rosters():
    # Weekly rosters are large; limit to recent seasons for speed
    recent = list(range(2015, 2026))
    return nfl.import_weekly_rosters(recent)


def fetch_snap_counts():
    recent = list(range(2012, 2026))
    return nfl.import_snap_counts(recent)


def fetch_pbp(seasons=None):
    # PBP is very large (~1GB+). Default to last 5 seasons.
    seasons = seasons or list(range(2020, 2026))
    return nfl.import_pbp_data(seasons, downcast=True)


def fetch_weekly_player_stats():
    # nfl_data_py's import_weekly_data() points at the legacy 'player_stats'
    # release, which stops at 2024 — the current season's real per-game box
    # scores live under the newer 'stats_player' release instead, updated
    # throughout the live season (nflverse/nflverse-data releases/stats_player).
    recent = list(range(2020, 2027))
    frames = []
    for year in recent:
        url = f'https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_{year}.parquet'
        try:
            frames.append(prune_columns('weekly_player_stats', pd.read_parquet(url, engine='auto')))
        except Exception as e:
            print(f'  [skip]  weekly player stats {year} not published yet ({e})')
    return pd.concat(frames, ignore_index=True)


def fetch_injuries():
    # Fetch season-by-season and skip any that aren't published yet (e.g. the
    # current season before nflverse has released it) instead of failing the
    # whole batch — this makes future pipeline runs pick up 2026 automatically
    # once it exists, with no code change needed.
    recent = list(range(2009, 2027))
    frames = []
    for year in recent:
        try:
            frames.append(nfl.import_injuries([year]))
        except Exception as e:
            print(f'  [skip]  injuries {year} not published yet ({e})')
    return pd.concat(frames, ignore_index=True)


def run(force=False, include_pbp=False):
    print('NFL Data Pipeline starting...')

    schedules = load_or_fetch('schedules', fetch_schedules, force)
    rosters   = load_or_fetch('seasonal_rosters', fetch_seasonal_rosters, force)

    if include_pbp:
        pbp = load_or_fetch('pbp', fetch_pbp, force)
    else:
        pbp = None
        print('  [skip]  pbp (pass include_pbp=True to download)')

    try:
        injuries = load_or_fetch('injuries', fetch_injuries, force)
    except Exception as e:
        print(f'  [warn]  injuries fetch failed: {e}')
        injuries = pd.DataFrame()

    try:
        weekly_player_stats = load_or_fetch('weekly_player_stats', fetch_weekly_player_stats, force)
    except Exception as e:
        print(f'  [warn]  weekly player stats fetch failed: {e}')
        weekly_player_stats = pd.DataFrame()

    print('\nBuilding team season stats...')
    team_stats = build_team_season_stats(schedules)
    team_stats.to_parquet(cache_path('team_season_stats'), index=False)
    print(f'  [done]  team_season_stats — {len(team_stats):,} rows')

    print('\nBuilding coach records...')
    coaches = build_coach_records(schedules)
    coaches.to_parquet(cache_path('coach_records'), index=False)
    print(f'  [done]  coach_records — {len(coaches):,} rows')

    print('\nPipeline complete.')
    return {
        'schedules': schedules,
        'rosters': rosters,
        'injuries': injuries,
        'weekly_player_stats': weekly_player_stats,
        'team_season_stats': team_stats,
        'coach_records': coaches,
    }


def build_team_season_stats(schedules):
    """Per-team per-season aggregates from schedule results."""
    rows = []
    reg = schedules[schedules['game_type'] == 'REG'].copy()
    reg = reg.dropna(subset=['home_score', 'away_score'])

    for (season, team), group in _team_games(reg):
        wins   = (group['team_score'] > group['opp_score']).sum()
        losses = (group['team_score'] < group['opp_score']).sum()
        ties   = (group['team_score'] == group['opp_score']).sum()
        games  = len(group)
        pf     = group['team_score'].sum()
        pa     = group['opp_score'].sum()
        rows.append({
            'season': season,
            'team': team,
            'games': games,
            'wins': wins,
            'losses': losses,
            'ties': ties,
            'win_pct': wins / games if games else 0,
            'points_for': pf,
            'points_against': pa,
            'point_diff': pf - pa,
            'ppg': pf / games if games else 0,
            'papg': pa / games if games else 0,
        })

    return pd.DataFrame(rows)


def build_coach_records(schedules):
    """Head coach win/loss records per season from schedule data."""
    coaches = {}
    reg = schedules[schedules['game_type'] == 'REG'].copy()
    reg = reg.dropna(subset=['home_score', 'away_score', 'home_coach', 'away_coach'])

    for _, row in reg.iterrows():
        season = row['season']
        for side in ('home', 'away'):
            opp = 'away' if side == 'home' else 'home'
            coach = row.get(f'{side}_coach')
            if not coach or pd.isna(coach):
                continue
            team = row.get(f'{side}_team')
            ts = row.get(f'{side}_score', 0)
            os_ = row.get(f'{opp}_score', 0)
            key = (coach, season)
            if key not in coaches:
                coaches[key] = {'coach': coach, 'season': season, 'team': team,
                                'wins': 0, 'losses': 0, 'ties': 0}
            if ts > os_:
                coaches[key]['wins'] += 1
            elif ts < os_:
                coaches[key]['losses'] += 1
            else:
                coaches[key]['ties'] += 1

    df = pd.DataFrame(coaches.values())
    if len(df):
        df['games'] = df['wins'] + df['losses'] + df['ties']
        df['win_pct'] = df['wins'] / df['games'].replace(0, 1)
    return df


def _team_games(reg):
    """Yield (season, team), DataFrame of that team's games with team_score/opp_score."""
    melted = []
    for _, row in reg.iterrows():
        melted.append({
            'season': row['season'], 'game_id': row['game_id'],
            'week': row['week'], 'team': row['home_team'],
            'team_score': row['home_score'], 'opp_score': row['away_score'],
            'is_home': True,
        })
        melted.append({
            'season': row['season'], 'game_id': row['game_id'],
            'week': row['week'], 'team': row['away_team'],
            'team_score': row['away_score'], 'opp_score': row['home_score'],
            'is_home': False,
        })
    df = pd.DataFrame(melted)
    return df.groupby(['season', 'team'])


if __name__ == '__main__':
    force = '--force' in sys.argv
    include_pbp = '--pbp' in sys.argv
    run(force=force, include_pbp=include_pbp)
