"""
Real account system: email + password signup/login backed by a SQLite
database. Per-user app-data (picks, badges, prediction ledger/bot picks,
wallet snapshot) is stored in Firebase Realtime Database as the source of
truth (see firebase_store.py), with the SQLite user_data table kept as a
local backup copy — written on every save, and read only if Firebase is
unreachable. This split so logging in on another browser restores the
same state, now via Firebase, while a local outage doesn't lose writes.

Security notes, since this matters and shouldn't be glossed over:
  - Passwords are never stored in plaintext. Each gets a random 16-byte
    salt and is hashed with PBKDF2-HMAC-SHA256 at 260,000 iterations
    (stdlib only, no new dependency, in the same ballpark as Django's
    current default).
  - Session tokens are cryptographically random (secrets.token_urlsafe)
    and only exist server-side in the sessions table — losing the DB file
    invalidates every session, which is the correct failure mode.
  - What this does NOT cover, because there's no email-sending or HTTPS
    infra in this project: email verification, "forgot password" recovery,
    login rate-limiting, or session expiry. This is real auth for a local/
    personal app, not production-hardened auth for a public service.
"""

import os
import re
import json
import sqlite3
import hashlib
import secrets
import logging
from datetime import datetime, timezone

from backend import firebase_store

log = logging.getLogger(__name__)

DB_PATH = os.path.join(os.path.dirname(__file__), 'cache', 'users.db')
PBKDF2_ITERATIONS = 260_000
EMAIL_RE = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')


def _conn():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with _conn() as conn:
        conn.execute('''
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        ''')
        conn.execute('''
            CREATE TABLE IF NOT EXISTS user_data (
                user_id INTEGER PRIMARY KEY REFERENCES users(id),
                data TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        ''')
        conn.execute('''
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id),
                created_at TEXT NOT NULL
            )
        ''')


def _hash_password(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, PBKDF2_ITERATIONS).hex()


def _now():
    return datetime.now(timezone.utc).isoformat()


class AuthError(Exception):
    """Raised for any client-facing auth failure — the message is safe to
    show the user directly."""
    pass


def validate_email(email: str):
    if not email or not EMAIL_RE.match(email):
        raise AuthError('Enter a valid email address.')


def validate_password(password: str):
    if not password or len(password) < 8:
        raise AuthError('Password must be at least 8 characters.')


def create_user(email: str, password: str, data: dict) -> tuple[int, str]:
    """Returns (user_id, session_token)."""
    email = email.strip().lower()
    validate_email(email)
    validate_password(password)

    salt = secrets.token_bytes(16)
    password_hash = _hash_password(password, salt)

    with _conn() as conn:
        existing = conn.execute('SELECT id FROM users WHERE email = ?', (email,)).fetchone()
        if existing:
            raise AuthError('An account with that email already exists.')

        cur = conn.execute(
            'INSERT INTO users (email, password_hash, salt, created_at) VALUES (?, ?, ?, ?)',
            (email, password_hash, salt.hex(), _now()),
        )
        user_id = cur.lastrowid
        conn.execute(
            'INSERT INTO user_data (user_id, data, updated_at) VALUES (?, ?, ?)',
            (user_id, json.dumps(data or {}), _now()),
        )
        token = secrets.token_urlsafe(32)
        conn.execute(
            'INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)',
            (token, user_id, _now()),
        )
        return user_id, token


def verify_login(email: str, password: str) -> tuple[int, str]:
    """Returns (user_id, session_token)."""
    email = email.strip().lower()
    with _conn() as conn:
        row = conn.execute('SELECT id, password_hash, salt FROM users WHERE email = ?', (email,)).fetchone()
        if not row:
            raise AuthError('Incorrect email or password.')
        salt = bytes.fromhex(row['salt'])
        if not secrets.compare_digest(_hash_password(password, salt), row['password_hash']):
            raise AuthError('Incorrect email or password.')

        token = secrets.token_urlsafe(32)
        conn.execute(
            'INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)',
            (token, row['id'], _now()),
        )
        return row['id'], token


def get_session_user(token: str):
    """Returns {id, email} or None."""
    if not token:
        return None
    with _conn() as conn:
        row = conn.execute('''
            SELECT users.id as id, users.email as email
            FROM sessions JOIN users ON sessions.user_id = users.id
            WHERE sessions.token = ?
        ''', (token,)).fetchone()
        return dict(row) if row else None


def delete_session(token: str):
    with _conn() as conn:
        conn.execute('DELETE FROM sessions WHERE token = ?', (token,))


def _get_user_data_backup(user_id: int) -> dict:
    with _conn() as conn:
        row = conn.execute('SELECT data FROM user_data WHERE user_id = ?', (user_id,)).fetchone()
        return json.loads(row['data']) if row else {}


def _save_user_data_backup(user_id: int, data: dict):
    with _conn() as conn:
        conn.execute('''
            INSERT INTO user_data (user_id, data, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
        ''', (user_id, json.dumps(data or {}), _now()))


def get_user_data(user_id: int) -> dict:
    """Firebase is the source of truth; the local SQLite copy is only a
    fallback for when Firebase is unreachable."""
    try:
        return firebase_store.get_user_data(user_id)
    except Exception as e:
        log.warning('Firebase read failed for user %s, falling back to local backup: %s', user_id, e)
        return _get_user_data_backup(user_id)


def save_user_data(user_id: int, data: dict):
    """Always write the local backup first (cheap, reliable), then push to
    Firebase. A Firebase outage must not lose the write or fail the
    request — it just means this save hasn't reached the source of truth
    yet and will be overwritten by the next successful sync."""
    _save_user_data_backup(user_id, data)
    try:
        firebase_store.save_user_data(user_id, data)
    except Exception as e:
        log.warning('Firebase write failed for user %s, kept in local backup only: %s', user_id, e)
