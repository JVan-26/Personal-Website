"""
Magazine polls — shared vote counts, same single-shared-state pattern as
wallet.py (no accounts; every vote on this machine adds to one real,
persisted tally). Not fake canned percentages — genuine aggregate results
from actual usage, they just start small.
"""

import os
import json

CACHE_DIR = os.path.join(os.path.dirname(__file__), 'cache')
POLLS_PATH = os.path.join(CACHE_DIR, 'polls.json')


def _load_all():
    if not os.path.exists(POLLS_PATH):
        return {}
    with open(POLLS_PATH) as f:
        return json.load(f)


def _save_all(data):
    os.makedirs(CACHE_DIR, exist_ok=True)
    tmp_path = POLLS_PATH + '.tmp'
    with open(tmp_path, 'w') as f:
        json.dump(data, f)
    os.replace(tmp_path, POLLS_PATH)


def get_results(poll_id: str, options: list):
    """options: the current valid option ids for this poll (so a poll's
    option set can change over time without carrying stale keys forever)."""
    data = _load_all()
    counts = data.get(poll_id, {})
    counts = {opt: counts.get(opt, 0) for opt in options}
    total = sum(counts.values())
    return {
        'poll_id': poll_id,
        'counts': counts,
        'total': total,
        'percentages': {opt: (round(c / total * 100) if total else 0) for opt, c in counts.items()},
    }


def vote(poll_id: str, option: str, valid_options: list):
    if option not in valid_options:
        raise ValueError(f'Unknown option: {option}')
    data = _load_all()
    counts = data.setdefault(poll_id, {})
    counts[option] = counts.get(option, 0) + 1
    _save_all(data)
    return get_results(poll_id, valid_options)
