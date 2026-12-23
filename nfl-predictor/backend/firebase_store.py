"""
Firebase Realtime Database REST client.

This is now the source of truth for per-user app data (picks, badges,
prediction ledger / bot picks) — replacing SQLite's user_data table, which
stays as a local backup copy only (see auth.py). Account credentials
(email/password hash, sessions) are NOT stored here and stay in SQLite —
this database is currently in Firebase's open "test mode" (no security
rules, confirmed by the user 2026-12-22), so anything written here is
publicly readable/writable by anyone with the URL.

If the project locks down its security rules later with a real auth
token or database secret, this is the one file that needs a credential
added — e.g. append `?auth=<token>` to every URL below.
"""

import httpx

FIREBASE_URL = 'https://nfl-predictor-1ec9f-default-rtdb.firebaseio.com'
TIMEOUT_SECONDS = 8


def get_user_data(user_id: int) -> dict:
    """Raises on failure — callers decide how to fall back."""
    resp = httpx.get(f'{FIREBASE_URL}/users/{user_id}.json', timeout=TIMEOUT_SECONDS)
    resp.raise_for_status()
    return resp.json() or {}


def save_user_data(user_id: int, data: dict):
    """Raises on failure — callers decide whether that's fatal."""
    resp = httpx.put(f'{FIREBASE_URL}/users/{user_id}.json', json=data or {}, timeout=TIMEOUT_SECONDS)
    resp.raise_for_status()
