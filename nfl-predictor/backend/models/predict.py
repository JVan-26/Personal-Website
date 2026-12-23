"""
Model inference — predict outcomes for upcoming games.
"""

import os
import json
import pickle
import numpy as np
import pandas as pd
from backend.data.features import FEATURE_COLS

MODEL_DIR = os.path.dirname(__file__)

_models = {}
_nn_feature_importance = None


def _load(name):
    if name not in _models:
        path = os.path.join(MODEL_DIR, f'{name}.pkl')
        if not os.path.exists(path):
            return None
        with open(path, 'rb') as f:
            _models[name] = pickle.load(f)
    return _models[name]


def _load_nn_feature_importance():
    global _nn_feature_importance
    if _nn_feature_importance is None:
        path = os.path.join(MODEL_DIR, 'feature_importance_nn.json')
        if os.path.exists(path):
            with open(path) as f:
                _nn_feature_importance = json.load(f)
        else:
            _nn_feature_importance = {}
    return _nn_feature_importance


def predict_game(features: dict) -> dict:
    """
    features: dict with keys matching FEATURE_COLS
    Returns: { win_prob, predicted_spread, predicted_total, confidence, top_factors }
    """
    win_model   = _load('win_model')
    spread_model = _load('spread_model')
    total_model  = _load('total_model')

    if not win_model:
        return _mock_prediction(features)

    X = pd.DataFrame([{col: features.get(col, 0) for col in FEATURE_COLS}])

    win_prob = float(win_model.predict_proba(X)[0][1])
    pred_spread    = float(spread_model.predict(X)[0])
    pred_total     = float(total_model.predict(X)[0])

    # Top factors from feature importances × feature values
    importances = win_model.feature_importances_
    feat_vals   = X.iloc[0].values
    impact      = np.abs(importances * feat_vals)
    top_idx     = np.argsort(impact)[::-1][:5]
    top_factors = [
        {'feature': FEATURE_COLS[i], 'impact': float(impact[i])}
        for i in top_idx
    ]

    # Confidence: distance from 0.5
    confidence = abs(win_prob - 0.5) * 2  # 0→1 scale

    return {
        'home_win_prob': round(win_prob, 3),
        'away_win_prob': round(1 - win_prob, 3),
        'predicted_spread': round(pred_spread, 1),
        'predicted_total': round(pred_total, 1),
        'confidence': round(confidence, 3),
        'top_factors': top_factors,
    }


def predict_game_nn(features: dict) -> dict:
    """Same shape and same pre/post-processing as predict_game, but using
    the neural-net models (backend/models/train_nn.py) — a direct,
    comparable alternative rather than a replacement."""
    win_bundle = _load('win_model_nn')
    spread_bundle = _load('spread_model_nn')
    total_bundle = _load('total_model_nn')

    if not win_bundle:
        return _mock_prediction(features)

    X = pd.DataFrame([{col: features.get(col, 0) for col in FEATURE_COLS}])

    win_model, win_scaler = win_bundle['model'], win_bundle['scaler']
    spread_model, spread_scaler = spread_bundle['model'], spread_bundle['scaler']
    total_model, total_scaler = total_bundle['model'], total_bundle['scaler']

    win_prob = float(win_model.predict_proba(win_scaler.transform(X))[0][1])
    pred_spread = float(spread_model.predict(spread_scaler.transform(X))[0])
    pred_total = float(total_model.predict(total_scaler.transform(X))[0])

    # Same "importance × feature value" trick as predict_game, using a
    # precomputed permutation-importance vector in place of the tree
    # model's built-in feature_importances_ (MLPs don't have one).
    importance_map = _load_nn_feature_importance()
    importances = np.array([importance_map.get(c, 0) for c in FEATURE_COLS])
    feat_vals = X.iloc[0].values
    impact = np.abs(importances * feat_vals)
    top_idx = np.argsort(impact)[::-1][:5]
    top_factors = [
        {'feature': FEATURE_COLS[i], 'impact': float(impact[i])}
        for i in top_idx
    ]

    confidence = abs(win_prob - 0.5) * 2

    return {
        'home_win_prob': round(win_prob, 3),
        'away_win_prob': round(1 - win_prob, 3),
        'predicted_spread': round(pred_spread, 1),
        'predicted_total': round(pred_total, 1),
        'confidence': round(confidence, 3),
        'top_factors': top_factors,
    }


def _mock_prediction(features):
    """Fallback when models aren't trained yet — uses Elo only."""
    elo_diff = features.get('elo_diff', 0)
    win_prob = 1 / (1 + 10 ** (-elo_diff / 400))
    return {
        'home_win_prob': round(win_prob, 3),
        'away_win_prob': round(1 - win_prob, 3),
        'predicted_spread': round(elo_diff * 0.03, 1),
        'predicted_total': 44.5,
        'confidence': round(abs(win_prob - 0.5) * 2, 3),
        'top_factors': [{'feature': 'elo_diff', 'impact': abs(elo_diff)}],
        'source': 'elo_only',
    }
