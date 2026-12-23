"""
Live model-input multipliers ("factor weights") for the trained GBM.

Applied only at prediction time — the model itself stays trained on real,
unscaled data. Scaling a feature after training pushes its value outside the
range the trees were calibrated on, which is what makes it act as an
amplify/dampen knob (a pure scale-and-retrain would be a no-op for
tree-based models, since axis-aligned splits are invariant to uniform
rescaling of a single feature).
"""

import os
import json

from backend.data.features import FEATURE_GROUPS, FACTOR_GROUPS

CACHE_DIR = os.path.join(os.path.dirname(__file__), '..', 'cache')
WEIGHTS_PATH = os.path.join(CACHE_DIR, 'model_weights.json')

MIN_MULT, MAX_MULT = 0.0, 3.0
# Derived from a real backtest (clean train/holdout split, no leakage) across
# a grid of weight presets on 1,166 real held-out games (2021-2026). Elo and
# Coaching/Situational contribute positively when nudged slightly above
# native scale; Recent Form and H2H do slightly better pulled back a touch;
# Position Strengths actively hurt accuracy at any non-zero weight — the
# single most consistent finding across every preset tested.
DEFAULT_WEIGHTS = {
    'elo': 1.1,
    'recent_form': 0.9,
    'h2h': 0.9,
    'coaching_situational': 1.1,
    'position_strengths': 0.0,
}


def get_weights():
    if not os.path.exists(WEIGHTS_PATH):
        return dict(DEFAULT_WEIGHTS)
    with open(WEIGHTS_PATH) as f:
        data = json.load(f)
    return {**DEFAULT_WEIGHTS, **data}


def set_weights(updates: dict):
    current = get_weights()
    for group, mult in updates.items():
        if group not in FACTOR_GROUPS:
            raise ValueError(f'Unknown factor group: {group}')
        current[group] = max(MIN_MULT, min(MAX_MULT, float(mult)))

    os.makedirs(CACHE_DIR, exist_ok=True)
    tmp_path = WEIGHTS_PATH + '.tmp'
    with open(tmp_path, 'w') as f:
        json.dump(current, f)
    os.replace(tmp_path, WEIGHTS_PATH)
    return current


def apply_weights(features: dict) -> dict:
    """Scale each feature by its factor group's multiplier before scoring."""
    weights = get_weights()
    scaled = dict(features)
    for key, val in features.items():
        group = FEATURE_GROUPS.get(key)
        if group and isinstance(val, (int, float)):
            scaled[key] = val * weights[group]
    return scaled
