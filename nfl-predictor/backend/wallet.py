"""
Draft Capital — virtual currency wallet.
Single global balance (no accounts), persisted to cache/wallet.json.
Earned via app activity — daily login, making picks, running simulations,
and correct picks once graded.
"""

import os
import json
import pandas as pd
from datetime import date, datetime, timezone

CACHE_DIR = os.path.join(os.path.dirname(__file__), 'cache')
WALLET_PATH = os.path.join(CACHE_DIR, 'wallet.json')

DAILY_BONUS = 15
PICK_BONUS = 5
SIM_BONUS = 10
CORRECT_PICK_BONUS = 20

_DEFAULT = {
    'balance': 0,
    'graded_game_ids': [],
    'pick_action_game_ids': [],
    'last_daily_bonus_date': None,
    'last_sim_bonus_date': None,
    'activity': [],
}

ACTIVITY_LOG_LIMIT = 30


def _log_activity(w, label, amount):
    w['activity'].insert(0, {
        'label': label,
        'amount': amount,
        'at': datetime.now(timezone.utc).isoformat(),
    })
    del w['activity'][ACTIVITY_LOG_LIMIT:]


def _load():
    if not os.path.exists(WALLET_PATH):
        return dict(_DEFAULT)
    with open(WALLET_PATH) as f:
        data = json.load(f)
    return {**_DEFAULT, **data}


def _save(w):
    os.makedirs(CACHE_DIR, exist_ok=True)
    tmp_path = WALLET_PATH + '.tmp'
    with open(tmp_path, 'w') as f:
        json.dump(w, f)
    os.replace(tmp_path, WALLET_PATH)


def get_state():
    w = _load()
    return {
        'balance': w['balance'],
        'activity': w.get('activity', [])[:10],
    }


def claim_daily_bonus():
    w = _load()
    today = date.today().isoformat()
    if w['last_daily_bonus_date'] == today:
        return {'awarded': 0, 'already_claimed': True, 'balance': w['balance']}
    w['balance'] += DAILY_BONUS
    w['last_daily_bonus_date'] = today
    _log_activity(w, 'Daily Bonus', DAILY_BONUS)
    _save(w)
    return {'awarded': DAILY_BONUS, 'already_claimed': False, 'balance': w['balance']}


def award_pick_bonus(game_id):
    w = _load()
    if game_id in w['pick_action_game_ids']:
        return {'awarded': 0, 'already_awarded': True, 'balance': w['balance']}
    w['balance'] += PICK_BONUS
    w['pick_action_game_ids'].append(game_id)
    _log_activity(w, 'Made a Pick', PICK_BONUS)
    _save(w)
    return {'awarded': PICK_BONUS, 'already_awarded': False, 'balance': w['balance']}


def claim_sim_bonus():
    w = _load()
    today = date.today().isoformat()
    if w['last_sim_bonus_date'] == today:
        return {'awarded': 0, 'already_claimed': True, 'balance': w['balance']}
    w['balance'] += SIM_BONUS
    w['last_sim_bonus_date'] = today
    _log_activity(w, 'Ran a Simulation', SIM_BONUS)
    _save(w)
    return {'awarded': SIM_BONUS, 'already_claimed': False, 'balance': w['balance']}


def grade_picks(picks, schedules_df):
    """picks: {game_id: {pick: TEAM_ABBR, ...}}. Grades against real completed
    games in schedules_df (final = both scores non-null), crediting each
    game_id at most once ever, regardless of win/loss."""
    w = _load()
    graded_now = 0
    newly_credited = 0

    for game_id, pick_info in picks.items():
        if game_id in w['graded_game_ids']:
            continue
        rows = schedules_df[schedules_df['game_id'] == game_id]
        if rows.empty:
            continue
        row = rows.iloc[0]
        home_score, away_score = row['home_score'], row['away_score']
        if pd.isna(home_score) or pd.isna(away_score):
            continue

        w['graded_game_ids'].append(game_id)
        graded_now += 1
        winner = row['home_team'] if home_score > away_score else row['away_team']
        if pick_info.get('pick') == winner:
            w['balance'] += CORRECT_PICK_BONUS
            newly_credited += CORRECT_PICK_BONUS
            _log_activity(w, 'Correct Pick', CORRECT_PICK_BONUS)

    if graded_now:
        _save(w)

    return {'newly_credited': newly_credited, 'graded_now': graded_now, 'balance': w['balance']}
