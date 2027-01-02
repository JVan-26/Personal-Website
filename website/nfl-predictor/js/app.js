/* ============================================================
   NFL Predictor — Main App Logic
   ============================================================ */

// === API ===
// Relative path: the backend serves this frontend itself on Render (same
// origin, same port), unlike local dev where it's a separate static server
// talking to the backend on a different port.
const API_BASE = '/api';

// === PREDICTION LEDGER ===
// Freezes each real game's model prediction the first time it's ever seen,
// so a completed game's "what did the model say" answer never drifts —
// without this, re-fetching /predict for an already-decided game asks the
// model again with TODAY's Elo/rolling stats, which can silently produce a
// different pick than what was actually shown before kickoff.
function loadPredictionLedger() {
  try { return JSON.parse(localStorage.getItem('nfl_prediction_ledger') || '{}'); } catch (e) { return {}; }
}
function savePredictionLedger() {
  localStorage.setItem('nfl_prediction_ledger', JSON.stringify(PREDICTION_LEDGER));
}
let PREDICTION_LEDGER = loadPredictionLedger();

function capturePredictionSnapshot(gameId, pred) {
  if (PREDICTION_LEDGER[gameId]) return; // already frozen — never overwrite
  PREDICTION_LEDGER[gameId] = { pick: pred.pick, confidence: pred.confidence, tier: pred.tier };
  savePredictionLedger();
}

// Week 1's real live picks, hand-recorded before this ledger existed (no
// snapshot mechanism was in place yet to capture them automatically).
// Merged in for any game id not already captured — never overwrites a
// snapshot the ledger captured itself.
const SEEDED_PREDICTIONS = {
  'sched-2026_01_NE_SEA': { pick: 'NE', confidence: 62, tier: 'Lean' },
  'sched-2026_01_SF_LA': { pick: 'SF', confidence: 66, tier: 'Lean' },
  'sched-2026_01_CHI_CAR': { pick: 'CHI', confidence: 88, tier: 'Lock' },
  'sched-2026_01_TB_CIN': { pick: 'TB', confidence: 68, tier: 'Lean' },
  'sched-2026_01_NO_DET': { pick: 'DET', confidence: 72, tier: 'Strong Pick' },
  'sched-2026_01_BUF_HOU': { pick: 'BUF', confidence: 73, tier: 'Strong Pick' },
  'sched-2026_01_BAL_IND': { pick: 'BAL', confidence: 57, tier: 'Lean' },
  'sched-2026_01_CLE_JAX': { pick: 'JAX', confidence: 75, tier: 'Strong Pick' },
  'sched-2026_01_ATL_PIT': { pick: 'ATL', confidence: 51, tier: 'Toss-Up' },
  'sched-2026_01_NYJ_TEN': { pick: 'NYJ', confidence: 72, tier: 'Strong Pick' },
  'sched-2026_01_ARI_LAC': { pick: 'LAC', confidence: 88, tier: 'Lock' },
  'sched-2026_01_MIA_LV': { pick: 'MIA', confidence: 56, tier: 'Lean' },
  'sched-2026_01_GB_MIN': { pick: 'GB', confidence: 54, tier: 'Toss-Up' },
  'sched-2026_01_WAS_PHI': { pick: 'PHI', confidence: 67, tier: 'Lean' },
  'sched-2026_01_DAL_NYG': { pick: 'DAL', confidence: 56, tier: 'Lean' },
  'sched-2026_01_DEN_KC': { pick: 'KC', confidence: 51, tier: 'Toss-Up' },
};
function seedPredictionLedgerIfNeeded() {
  let changed = false;
  Object.entries(SEEDED_PREDICTIONS).forEach(([gameId, snap]) => {
    if (!PREDICTION_LEDGER[gameId]) { PREDICTION_LEDGER[gameId] = snap; changed = true; }
  });
  if (changed) savePredictionLedger();
}

async function apiFetch(path, apiKey = null) {
  try {
    const headers = {};
    if (apiKey) headers['x-api-key'] = apiKey;
    const res = await fetch(API_BASE + path, { headers });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function apiPost(path, body = null, apiKey = null) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['x-api-key'] = apiKey;
    const res = await fetch(API_BASE + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

// === AUTH (Firebase Authentication + a per-user Realtime Database record) ===
// The browser signs in with Firebase Auth and reads/writes only its own
// users/<uid> record. Database rules (database.rules.json) enforce that on
// Firebase's side, so the Python backend holds no accounts at all and a
// server restart can't lose them.
firebase.initializeApp(FIREBASE_CONFIG);
const fbAuth = firebase.auth();
const fbDb = firebase.database();

// Only the app-state keys get synced to the account — nfl_api_key (the
// user's own Anthropic key) deliberately stays local-only. It's a secret,
// and syncing it would put a plaintext API key in the database.
const SYNCED_LOCAL_KEYS = [
  'nfl_fav_team', 'nfl_theme', 'nfl_page', 'nfl_banner_dismissed',
  'nfl_model_season_record', 'nfl_user_picks', 'nfl_sim_scenarios', 'nfl_sim_sliders',
  'nfl_badge_ledger', 'nfl_badge_spent', 'nfl_badge_forged', 'nfl_badge_bonus',
  'nfl_badge_seen', 'nfl_badge_curseSeen', 'nfl_user_name', 'nfl_flair_badge',
  'nfl_prediction_ledger',
];

function userRef(uid) { return fbDb.ref(`users/${uid}`); }

function snapshotLocalData() {
  const d = {};
  SYNCED_LOCAL_KEYS.forEach(k => {
    const v = localStorage.getItem(k);
    if (v !== null) d[k] = v;
  });
  return d;
}

function applyLocalData(data) {
  Object.entries(data || {}).forEach(([k, v]) => {
    if (SYNCED_LOCAL_KEYS.includes(k)) localStorage.setItem(k, v);
  });
}

const AUTH_ERROR_MESSAGES = {
  'auth/email-already-in-use': 'An account with that email already exists.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/weak-password': 'Password must be at least 8 characters.',
  'auth/invalid-credential': 'Incorrect email or password.',
  'auth/invalid-login-credentials': 'Incorrect email or password.',
  'auth/wrong-password': 'Incorrect email or password.',
  'auth/user-not-found': 'Incorrect email or password.',
  'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your connection.',
  'auth/operation-not-allowed': 'Email/password sign-in is not turned on for this Firebase project.',
  'auth/unauthorized-domain': 'This website address is not on the Firebase project\'s authorized domains list.',
  'PERMISSION_DENIED': 'Signed in, but the database refused access to your saved data.',
};

function authErrorMessage(e) {
  const code = e && (e.code || '').toString();
  if (AUTH_ERROR_MESSAGES[code]) return AUTH_ERROR_MESSAGES[code];
  if (e && /permission/i.test(e.message || '')) return AUTH_ERROR_MESSAGES.PERMISSION_DENIED;
  return escapeAttr((e && e.message) || 'Something went wrong. Try again.');
}

async function authSignup(email, password) {
  // Firebase's own minimum is 6; keep this app's existing 8-character rule.
  if (password.length < 8) throw { code: 'auth/weak-password' };
  const cred = await fbAuth.createUserWithEmailAndPassword(email, password);
  await userRef(cred.user.uid).set({ ...snapshotLocalData(), account_email: cred.user.email });
  return cred.user;
}

async function authLogin(email, password) {
  const cred = await fbAuth.signInWithEmailAndPassword(email, password);
  return cred.user;
}

// Pull the account's saved data into this browser so another device's
// changes win over whatever happens to be cached here already.
async function pullUserData(user) {
  const snap = await userRef(user.uid).get();
  applyLocalData(snap.val() || {});
  localStorage.setItem('nfl_auth_email', user.email);
}

async function pushUserData() {
  const user = fbAuth.currentUser;
  if (!user) return;
  // account_email lets the owner tell records apart in the Firebase console;
  // applyLocalData ignores it because it isn't a synced localStorage key.
  await userRef(user.uid).set({ ...snapshotLocalData(), account_email: user.email });
}

async function authLogout() {
  // Flush immediately rather than relying on the debounced sync timer — a
  // change made right before logout shouldn't get silently dropped.
  clearTimeout(_authSyncTimer);
  try { await pushUserData(); } catch (e) {}
  await fbAuth.signOut();
  const lastEmail = localStorage.getItem('nfl_auth_email');
  if (lastEmail) localStorage.setItem('nfl_last_login_email', lastEmail);
  localStorage.removeItem('nfl_auth_email');
  location.reload();
}

// Firebase restores a saved sign-in asynchronously on page load, so
// currentUser is null until its first auth-state report arrives.
function waitForAuthState() {
  return new Promise(resolve => {
    const unsub = fbAuth.onAuthStateChanged(user => { unsub(); resolve(user); });
  });
}

async function restoreSession() {
  const user = await waitForAuthState();
  if (!user) return null;
  try {
    await pullUserData(user);
  } catch (e) {
    return null;
  }
  return user.email;
}

function toggleChangePasswordForm() {
  const form = document.getElementById('change-pw-form');
  const open = form.style.display === 'none';
  form.style.display = open ? 'block' : 'none';
  document.getElementById('change-pw-toggle').textContent = open ? 'Cancel' : 'Change Password';
  document.getElementById('change-pw-msg').innerHTML = '';
  form.reset();
  if (open) document.getElementById('change-pw-current').focus();
}

async function submitChangePassword() {
  const current = document.getElementById('change-pw-current').value;
  const next = document.getElementById('change-pw-new').value;
  const confirm = document.getElementById('change-pw-confirm').value;
  const msg = document.getElementById('change-pw-msg');
  const btn = document.getElementById('change-pw-submit');
  const show = (cls, text) => { msg.innerHTML = `<div class="${cls}">${text}</div>`; };

  if (next.length < 8) return show('auth-error', 'New password must be at least 8 characters.');
  if (next !== confirm) return show('auth-error', "The new passwords don't match.");
  if (next === current) return show('auth-error', 'The new password is the same as the current one.');
  const user = fbAuth.currentUser;
  if (!user) return show('auth-error', 'You are not logged in. Reload the page and log in again.');

  btn.disabled = true;
  btn.textContent = 'Updating...';
  try {
    // Firebase only lets a password change through after a recent sign-in,
    // and asking for the current password also stops someone at an
    // unattended, logged-in browser from taking over the account.
    const cred = firebase.auth.EmailAuthProvider.credential(user.email, current);
    await user.reauthenticateWithCredential(cred);
    await user.updatePassword(next);
    document.getElementById('change-pw-form').reset();
    show('auth-info', 'Password updated. Use the new one next time you log in.');
  } catch (e) {
    const code = e && e.code;
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials') {
      show('auth-error', 'Current password is incorrect.');
    } else {
      show('auth-error', authErrorMessage(e));
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Update Password';
  }
}

let _authSyncTimer = null;
// Debounced: saveState()/saveBadgeState() fire constantly (every pick, every
// badge check) — syncing on every single call would hammer the database.
function scheduleAuthSync() {
  if (!fbAuth.currentUser) return;
  clearTimeout(_authSyncTimer);
  _authSyncTimer = setTimeout(() => { pushUserData().catch(() => {}); }, 2000);
}

// Someone who has logged in on this browser before almost always wants Log In,
// not Sign Up: typing an existing account into Sign Up just fails.
let authMode = localStorage.getItem('nfl_last_login_email') ? 'login' : 'signup'; // 'signup' | 'login'

function showAuthScreen() {
  const el = document.getElementById('auth-overlay');
  el.style.display = 'flex';
  renderAuthScreen();
}

function setAuthMode(mode) {
  authMode = mode;
  renderAuthScreen();
}

async function sendPasswordReset() {
  const email = document.getElementById('auth-email').value.trim();
  if (!email) { renderAuthScreen('Type your email above, then click "Forgot password?" again.'); return; }
  try {
    await fbAuth.sendPasswordResetEmail(email);
  } catch (e) {
    if (e && e.code !== 'auth/user-not-found') { renderAuthScreen(authErrorMessage(e), '', email); return; }
  }
  // Same message whether or not the account exists, so the form can't be
  // used to check which emails have accounts.
  renderAuthScreen('', `If an account exists for ${escapeAttr(email)}, a password reset link is on its way. Check your inbox and spam folder.`, email);
}

function renderAuthScreen(errorMsg = '', infoMsg = '', emailValue = '') {
  if (!emailValue && authMode === 'login') emailValue = localStorage.getItem('nfl_last_login_email') || '';
  const el = document.getElementById('auth-overlay');
  const isSignup = authMode === 'signup';
  el.innerHTML = `
    <div class="auth-box">
      <div class="auth-logo">🏈 NFL Predictor</div>
      <div class="auth-tabs">
        <button class="auth-tab ${isSignup ? 'active' : ''}" onclick="setAuthMode('signup')">Sign Up</button>
        <button class="auth-tab ${!isSignup ? 'active' : ''}" onclick="setAuthMode('login')">Log In</button>
      </div>
      <div class="auth-subtitle">${isSignup
        ? "Create an account to save your picks, badges, and progress to the cloud."
        : 'Welcome back — log in to restore your saved picks and badges.'}</div>
      <form id="auth-form" onsubmit="event.preventDefault(); handleAuthSubmit();">
        <input type="email" id="auth-email" class="auth-input" placeholder="Email" autocomplete="username" value="${escapeAttr(emailValue)}" required>
        <input type="password" id="auth-password" class="auth-input" placeholder="Password (min. 8 characters)" autocomplete="${isSignup ? 'new-password' : 'current-password'}" required>
        ${errorMsg ? `<div class="auth-error">${errorMsg}</div>` : ''}
        ${infoMsg ? `<div class="auth-info">${infoMsg}</div>` : ''}
        <button type="submit" class="auth-submit-btn" id="auth-submit-btn">${isSignup ? 'Create Account' : 'Log In'}</button>
      </form>
      ${!isSignup ? `<button type="button" class="auth-forgot-link" onclick="sendPasswordReset()">Forgot password?</button>` : ''}
      ${isSignup ? `<div class="auth-footnote">Your current picks, badges, and Draft Capital on this browser will become this account's saved data.</div>` : ''}
    </div>
  `;
  document.getElementById(emailValue ? 'auth-password' : 'auth-email').focus();
}

async function handleAuthSubmit() {
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const btn = document.getElementById('auth-submit-btn');
  btn.disabled = true;
  btn.textContent = authMode === 'signup' ? 'Creating account...' : 'Logging in...';

  try {
    if (authMode === 'signup') {
      const user = await authSignup(email, password);
      localStorage.setItem('nfl_auth_email', user.email);
    } else {
      const user = await authLogin(email, password);
      await pullUserData(user);
    }
  } catch (e) {
    if (authMode === 'signup' && e && e.code === 'auth/email-already-in-use') {
      authMode = 'login';
      renderAuthScreen('', 'That email already has an account, so this is the Log In tab. Enter your password to log in.', email);
      return;
    }
    renderAuthScreen(authErrorMessage(e), '', email);
    return;
  }
  localStorage.setItem('nfl_last_login_email', email);

  document.getElementById('auth-overlay').style.display = 'none';
  startApp();
}

// === LIVE GBM PREDICTIONS ===
// Cached per matchup so the same pair shown in multiple dashboard sections
// only triggers one request. Cleared whenever a model weight changes so the
// next fetch reflects the new multipliers.
let livePredictionCache = {};

function predictionTier(confidence) {
  if (confidence >= 82) return 'Lock';
  if (confidence >= 70) return 'Strong Pick';
  if (confidence >= 55) return 'Lean';
  return 'Toss-Up';
}

async function fetchLivePrediction(home, away) {
  const key = `${home}-${away}`;
  // Only cache successes. A failed request (e.g. the backend restarting
  // mid-page-load) shouldn't be remembered as "no prediction available"
  // forever — let the next call for this matchup retry against the network.
  if (!livePredictionCache[key]) {
    const promise = apiFetch(`/predict/${home}/${away}`).then(res => {
      if (!res || res.home_win_prob == null) return null;
      const pick = res.home_win_prob >= 0.5 ? home : away;
      const confidence = Math.round(Math.max(res.home_win_prob, res.away_win_prob) * 100);
      return {
        pick, confidence,
        tier: predictionTier(confidence),
        spread: res.predicted_spread,
        total: res.predicted_total,
        homeElo: res.home_elo,
        awayElo: res.away_elo,
        topFactors: res.top_factors || [],
      };
    }).catch(() => null);
    promise.then(result => { if (result === null) delete livePredictionCache[key]; });
    livePredictionCache[key] = promise;
  }
  return livePredictionCache[key];
}

async function hydrateLivePredictions(games) {
  // Real finals need this too — otherwise a game that's already over is left
  // showing the 50%/Toss-Up placeholder forever instead of what the live
  // model actually thinks of that matchup.
  const targets = games.filter(g => g.status === 'upcoming' || g.status === 'final');
  await Promise.all(targets.map(async g => {
    if (g.status === 'upcoming') {
      // Still to be played — always fetch the current live prediction, no
      // ledger involved. The whole point of an upcoming pick is that it
      // reflects the latest model view right up until kickoff; freezing it
      // early would stop it from updating as the rest of the week's games
      // (and the real data behind them) come in.
      const live = await fetchLivePrediction(g.home, g.away);
      if (live) Object.assign(g.prediction, live, { live: true });
      return;
    }

    // Final — use the frozen ledger snapshot (what the model actually said
    // before this game was decided) if one exists, so a completed game's
    // grade can't drift later just because Elo has since moved on.
    const frozen = PREDICTION_LEDGER[g.id];
    if (frozen) {
      Object.assign(g.prediction, frozen, { live: true });
    } else {
      const live = await fetchLivePrediction(g.home, g.away);
      if (live) {
        Object.assign(g.prediction, live, { live: true });
        capturePredictionSnapshot(g.id, live);
      }
    }
    // Real correctness, for real finals — this previously never got set for
    // real games at all (only the mock-game tick simulation set it), which
    // silently broke every real-game grading path that checks it.
    if (g.homeScore != null && g.awayScore != null && g.prediction.pick) {
      const winner = g.awayScore > g.homeScore ? g.away : g.home;
      g.prediction.correct = g.prediction.pick === winner;
    }
  }));
}

// One-time repair for pickLog entries graded before `week` was tracked at
// all — recomputeWeeklyPickCounts() can't bucket them without it, and
// nothing else in the ledger remembers which real week they belonged to.
// Cross-references each one's real home/away pair against the real
// schedule (cheap: one request per week, not per pick) rather than
// guessing from anything already in the ledger.
async function backfillPickLogWeeks() {
  const L = state.badges.ledger;
  const missing = L.pickLog.filter(p => p.week == null);
  if (!missing.length) return false;

  const weekOf = {};
  for (let w = 1; w <= LIVE_WEEK_NUM; w++) {
    const games = await apiFetch(`/games?season=${CURRENT_SEASON}&week=${w}`);
    (games || []).forEach(row => {
      const home = denormalizeTeamAbbr(row.home_team), away = denormalizeTeamAbbr(row.away_team);
      weekOf[`${away}|${home}`] = w;
    });
  }

  let any = false;
  missing.forEach(p => {
    const w = weekOf[`${p.away}|${p.home}`];
    if (w != null) { p.week = w; any = true; }
  });
  if (any) {
    recomputeWeeklyPickCounts(L);
    recomputeWeekOutcomes(L);
    recomputeUpsetWins(L);
    saveBadgeState();
    checkForNewBadges();
    checkForNewCurses();
  }
  return any;
}

// Real historical ESPN scoreboard for one past week — the live scoreboard
// fetch (fetchLiveWeek) only ever returns "now," so a pick recorded under
// an espn-<id> key from a past week (when that week's games were the ones
// live) has no other way to be re-identified once the app moves on and
// that id drops out of LIVE_GAMES.
async function fetchEspnWeek(week, season = CURRENT_SEASON, seasontype = 2) {
  try {
    const res = await fetch(`${ESPN_SCOREBOARD_URL}?week=${week}&seasontype=${seasontype}&dates=${season}`);
    if (!res.ok) return [];
    const data = await res.json();
    if (data.season?.type !== seasontype) return [];
    return (data.events || []).map(mapEspnEvent);
  } catch (e) {
    return [];
  }
}

// Catches picks whose game never got graded while its own week was still
// current — either because the backend's cached schedule was stale at the
// time (a real score that's since been filled in) or because the pick's id
// belongs to a past week's ESPN scoreboard, which LIVE_GAMES no longer
// holds once the app moves on. Re-derives each orphan's real result
// directly rather than depending on it ever passing through LIVE_GAMES
// again, then rebuilds weeklyPickCounts from the corrected pickLog.
async function catchUpOrphanedPicks() {
  const L = state.badges.ledger;
  const graded = new Set(L.gradedGameIds);
  const liveIds = new Set(LIVE_GAMES.map(g => g.id));
  const orphanIds = Object.keys(state.userPicks).filter(id => !graded.has(id) && !liveIds.has(id));
  if (!orphanIds.length) return false;

  let anyGraded = false;
  let espnWeekCache = null; // built lazily, once, only if an espn- orphan actually needs it

  for (const id of orphanIds) {
    let home, away, homeScore, awayScore, week;

    if (id.startsWith('sched-')) {
      const m = id.slice('sched-'.length).match(/^(\d+)_(\d+)_([A-Z]+)_([A-Z]+)$/);
      if (!m) continue;
      const [, season, wk] = m;
      const games = await apiFetch(`/games?season=${season}&week=${parseInt(wk, 10)}`);
      const row = (games || []).find(g => `sched-${g.game_id}` === id);
      if (!row || row.home_score === '' || row.away_score === '') continue; // genuinely still not final
      home = denormalizeTeamAbbr(row.home_team);
      away = denormalizeTeamAbbr(row.away_team);
      homeScore = parseInt(row.home_score, 10);
      awayScore = parseInt(row.away_score, 10);
      week = parseInt(wk, 10);
    } else if (id.startsWith('espn-')) {
      if (!espnWeekCache) {
        // Sweep every completed real week once — cheap relative to doing it
        // per-orphan, and covers however many past weeks have orphans.
        espnWeekCache = {};
        for (let w = 1; w < LIVE_WEEK_NUM; w++) {
          (await fetchEspnWeek(w)).forEach(g => { espnWeekCache[g.id] = { ...g, week: w }; });
        }
      }
      const g = espnWeekCache[id];
      if (!g || g.status !== 'final' || g.homeScore == null || g.awayScore == null) continue;
      home = g.home; away = g.away; homeScore = g.homeScore; awayScore = g.awayScore; week = g.week;
    } else {
      continue;
    }

    let pred = PREDICTION_LEDGER[id];
    if (!pred) {
      pred = await fetchLivePrediction(home, away);
      if (pred) capturePredictionSnapshot(id, pred);
    }
    if (!pred || !pred.pick) continue;

    const up = state.userPicks[id];
    const winner = awayScore > homeScore ? away : home;
    const userCorrect = up.pick === winner;
    const botCorrect = pred.pick === winner;

    L.gradedGameIds.push(id);
    L.totalPicks += 1;
    if (userCorrect) L.totalCorrect += 1;
    if (botCorrect) L.botCorrectTotal += 1;
    L.pickLog.push({ gameId: id, home, away, pick: up.pick, botPick: pred.pick, correct: userCorrect, doubleCounted: false, week });
    if (L.pickLog.length > 200) L.pickLog.shift();

    anyGraded = true;
  }

  if (anyGraded) {
    recomputeWeeklyPickCounts(L);
    recomputeWeekOutcomes(L);
    recomputeUpsetWins(L);
    saveBadgeState();
    checkForNewBadges();
    checkForNewCurses();
  }
  return anyGraded;
}

// === LIVE ESPN SCOREBOARD ===
// Real 2026-27 schedule/scores from ESPN's public (unofficial, undocumented)
// scoreboard endpoint. No key required. Populated at startup; empty until
// the real regular season starts (Sept 9, 2026) — that's correct, not a bug.
const ESPN_SCOREBOARD_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
let LIVE_GAMES = [];
let LIVE_WEEK_LABEL = null;
let LIVE_WEEK_NUM = 1; // numeric current week, parsed from LIVE_WEEK_LABEL — real /gotw lookups need this, not a hardcoded week
let IS_PRESEASON_SCHEDULE = false; // true when showing real Week 1 matchups pre-kickoff, not live ESPN data
let LIVE_GOTW = null;
let LIVE_GOTW_REASON = null;

// nflverse's schedule cache uses 'LA'/'WAS'; this app (and ESPN) use 'LAR'/'WSH'.
const FRONTEND_ABBR_ALIASES = { LA: 'LAR', WAS: 'WSH' };
function denormalizeTeamAbbr(abbr) {
  return FRONTEND_ABBR_ALIASES[abbr] || abbr;
}

function deriveSlot(dateObj) {
  const day = dateObj.getDay(); // 0=Sun, 1=Mon, 4=Thu (browser-local time)
  const hour = dateObj.getHours();
  if (day === 4) return 'Thursday Night Football';
  if (day === 1) return 'Monday Night Football';
  if (day === 0) {
    if (hour >= 19) return 'Sunday Night Football';
    if (hour >= 16) return 'Sunday Late';
    return 'Sunday Early';
  }
  return 'Other';
}

function mapEspnEvent(e) {
  const comp = e.competitions[0];
  const home = comp.competitors.find(c => c.homeAway === 'home');
  const away = comp.competitors.find(c => c.homeAway === 'away');
  const state_ = comp.status.type.state; // 'pre' | 'in' | 'post'
  const status = state_ === 'in' ? 'live' : state_ === 'post' ? 'final' : 'upcoming';
  const d = new Date(e.date);

  return {
    id: `espn-${e.id}`,
    live: true,
    away: away.team.abbreviation,
    home: home.team.abbreviation,
    awayScore: away.score != null ? parseInt(away.score, 10) : null,
    homeScore: home.score != null ? parseInt(home.score, 10) : null,
    awayRecord: away.records?.find(r => r.type === 'total')?.summary || '',
    homeRecord: home.records?.find(r => r.type === 'total')?.summary || '',
    status,
    liveQuarter: comp.status.period,
    liveTime: comp.status.displayClock,
    date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
    kickoffISO: e.date,
    network: comp.broadcasts?.[0]?.names?.[0] || '',
    slot: deriveSlot(d),
    // Real finals aren't graded against a pre-kickoff snapshot (this app
    // doesn't record one) — leave ungraded rather than fabricate a verdict.
    prediction: { pick: home.team.abbreviation, confidence: 50, tier: 'Toss-Up', correct: null },
  };
}

// Real official schedule (nflverse, via our own /api/games) — used as a
// fallback when ESPN doesn't have live regular-season data yet (before
// kickoff). No live score/clock since it's pure schedule data, but the
// matchups and predictions are real, unlike the mock slate.
function mapScheduleGame(row) {
  const home = denormalizeTeamAbbr(row.home_team);
  const away = denormalizeTeamAbbr(row.away_team);
  const d = row.gameday ? new Date(`${row.gameday}T12:00:00`) : new Date();
  const hasScore = row.home_score !== '' && row.away_score !== '';
  return {
    id: `sched-${row.game_id}`,
    live: true,
    away, home,
    awayScore: row.away_score !== '' ? parseInt(row.away_score, 10) : null,
    homeScore: row.home_score !== '' ? parseInt(row.home_score, 10) : null,
    awayRecord: '',
    homeRecord: '',
    // Real result if the schedule data has one — never fabricated, but also
    // never left stuck on "upcoming" once a real score actually exists.
    status: hasScore ? 'final' : 'upcoming',
    liveQuarter: null,
    liveTime: null,
    date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
    time: row.gametime || '',
    kickoffISO: row.gameday && row.gametime ? `${row.gameday}T${row.gametime}:00` : null,
    network: '',
    slot: deriveSlot(d),
    // Real finals aren't graded against a pre-kickoff snapshot (this app
    // doesn't record one) — leave ungraded rather than fabricate a verdict.
    prediction: { pick: home, confidence: 50, tier: 'Toss-Up', correct: null },
  };
}

// Picks the real week to show for picking — the first real week (in order)
// that isn't fully finished yet, rather than the latest week whose first
// game has already kicked off. The old kickoff-based rule only flipped to
// a new week once that week's own first game was already underway, which
// meant you could never actually pick that Thursday-nighter — the app
// hadn't shown you the week yet by the time it needed a pick. This flips
// the moment the *previous* week's last real game finishes instead.
async function determineCurrentWeek(season) {
  const rows = await apiFetch(`/games?season=${season}`);
  if (!rows || !rows.length) return null;
  const reg = rows.filter(r => r.game_type === 'REG' && r.gameday);
  if (!reg.length) return null;

  const byWeek = {};
  reg.forEach(r => { (byWeek[r.week] || (byWeek[r.week] = [])).push(r); });
  const weeks = Object.keys(byWeek).map(Number).sort((a, b) => a - b);

  for (const wk of weeks) {
    const allFinished = byWeek[wk].every(g => g.home_score !== '' && g.away_score !== '');
    if (!allFinished) return wk;
  }
  return weeks[weeks.length - 1]; // every real week played so far is done
}

// Real official schedule for one specific week (nflverse, via our own
// /api/games) — the fallback when ESPN doesn't have that week's data yet.
async function fetchScheduleWeek(season, week) {
  const rows = await apiFetch(`/games?season=${season}&week=${week}`);
  const reg = (rows || []).filter(r => r.game_type === 'REG' && r.gameday);
  return reg.map(mapScheduleGame);
}

// The free Render plan puts the backend to sleep after 15 idle minutes, and
// waking it takes up to about a minute. jahan.world's static page loads
// instantly regardless, so the first requests can fail while it wakes; keep
// retrying instead of treating one failure as "no current week" (which used
// to leave the whole visit on the MOCK_GAMES slate).
const LIVE_WEEK_RETRY_MS = 5000;
const LIVE_WEEK_MAX_ATTEMPTS = 60; // ~5+ minutes before giving up

function showServerWakingMessage() {
  const el = document.getElementById('page-dashboard');
  if (el && el.innerText.includes('Loading dashboard')) {
    el.innerHTML = `<div style="color:var(--text-muted);font-size:13px;padding:40px 0;text-align:center">Loading dashboard...<br><br>Waking up the prediction server. It sleeps when nobody has visited for a while, so this can take about a minute.</div>`;
  }
}

// True once loadLiveWeek has finished, whether or not it got real games.
let LIVE_WEEK_SETTLED = false;

// The games every view should show: the real week once it's loaded, nothing
// while it's still loading (views show a loading state instead), and the
// MOCK_GAMES slate only as a last resort if the real week never loaded.
function currentGames() {
  if (LIVE_GAMES.length) return LIVE_GAMES;
  return LIVE_WEEK_SETTLED ? MOCK_GAMES : [];
}

function currentWeekLabel() {
  if (LIVE_GAMES.length) return LIVE_WEEK_LABEL || 'This Week';
  return LIVE_WEEK_SETTLED ? MOCK_WEEK.label : 'Loading this week...';
}

async function loadLiveWeek() {
  try {
    await loadLiveWeekData();
  } finally {
    LIVE_WEEK_SETTLED = true;
  }
}

async function loadLiveWeekData() {
  let targetWeek = null;
  for (let attempt = 1; attempt <= LIVE_WEEK_MAX_ATTEMPTS; attempt++) {
    targetWeek = await determineCurrentWeek(CURRENT_SEASON);
    if (targetWeek != null) break;
    if (attempt === 1) showServerWakingMessage();
    await new Promise(r => setTimeout(r, LIVE_WEEK_RETRY_MS));
  }
  let games = [];
  let isPreseasonSchedule = false;

  if (targetWeek != null) {
    games = await fetchEspnWeek(targetWeek, CURRENT_SEASON);
    if (!games.length) {
      // ESPN doesn't have this week yet (too far ahead, or a transient API
      // issue) — real matchups and predictions still work off our own
      // schedule, just without live score/clock data.
      games = await fetchScheduleWeek(CURRENT_SEASON, targetWeek);
      isPreseasonSchedule = true;
    }
  }
  const weekLabel = targetWeek != null ? `Week ${targetWeek}` : null;

  // Hydrate real predictions BEFORE publishing to LIVE_GAMES — otherwise any
  // render that fires during the hydration window sees every game still
  // sitting on its 50%/Toss-Up placeholder from mapEspnEvent.
  await hydrateLivePredictions(games);
  LIVE_GAMES = games;
  LIVE_WEEK_LABEL = weekLabel;
  LIVE_WEEK_NUM = targetWeek || 1;
  IS_PRESEASON_SCHEDULE = isPreseasonSchedule;
}

// Game of the Week — computed server-side (playoff-rematch detection needs
// last season's full bracket, easier to reason about in pandas). Depends on
// LIVE_GAMES already being populated, so call after loadLiveWeek() resolves.
let LIVE_GOTW_FAILED = false;

async function loadLiveGotw() {
  if (!LIVE_GAMES.length) { LIVE_GOTW = null; LIVE_GOTW_REASON = null; return; }
  let res = null;
  for (let attempt = 1; attempt <= 3 && !res; attempt++) {
    res = await apiFetch(`/gotw?season=2026&week=${LIVE_WEEK_NUM}`);
    if (!res && attempt < 3) await new Promise(r => setTimeout(r, 5000));
  }
  if (!res) { LIVE_GOTW = null; LIVE_GOTW_REASON = null; LIVE_GOTW_FAILED = true; return; }
  const game = LIVE_GAMES.find(g =>
    (g.home === res.home_team && g.away === res.away_team) ||
    (g.home === res.away_team && g.away === res.home_team)
  );
  LIVE_GOTW = game || null;
  LIVE_GOTW_REASON = game ? res.reason : null;
  LIVE_GOTW_FAILED = !game;
}

// What the dashboard's Game of the Week card shows. Never the mock slate's
// game once real games are loaded: a placeholder while the server's pick is
// on its way, and the favorite team's real game if the pick can't be had.
function dashboardGotw() {
  if (LIVE_GOTW) return LIVE_GOTW;
  if (!LIVE_GAMES.length) return LIVE_WEEK_SETTLED ? MOCK_GAMES.find(g => g.id === GAME_OF_WEEK_ID) : null;
  if (!LIVE_GOTW_FAILED) return null;
  return LIVE_GAMES.find(g => g.home === state.favoriteTeam || g.away === state.favoriteTeam) || LIVE_GAMES[0];
}

// Real injury reports (most recent published week — currently Super Bowl LX,
// since 2026 season reports don't exist yet). Falls back to mock if the
// backend is unreachable.
let LIVE_INJURIES = null;

async function loadLiveInjuries() {
  const res = await apiFetch('/injuries');
  LIVE_INJURIES = res && res.length ? res : null;
}

function findGame(gameId) {
  return LIVE_GAMES.find(g => g.id === gameId) || MOCK_GAMES.find(g => g.id === gameId);
}

// === RADAR CHART ===
function renderRadarChart(scores, color, isAway = false) {
  const dims = Object.keys(scores);
  const vals = Object.values(scores);
  const n = dims.length;
  const cx = 110, cy = 110, r = 80;
  const levels = [20, 40, 60, 80, 100];

  function point(angle, pct) {
    const rad = (angle - 90) * Math.PI / 180;
    const dist = (pct / 100) * r;
    return { x: cx + dist * Math.cos(rad), y: cy + dist * Math.sin(rad) };
  }

  const angleStep = 360 / n;
  const angles = dims.map((_, i) => i * angleStep);

  // Grid polygons
  const gridLines = levels.map(lvl => {
    const pts = angles.map(a => point(a, lvl));
    return `<polygon class="radar-grid-line" points="${pts.map(p => `${p.x},${p.y}`).join(' ')}"/>`;
  }).join('');

  // Axis lines
  const axisLines = angles.map(a => {
    const outer = point(a, 100);
    return `<line class="radar-axis-line" x1="${cx}" y1="${cy}" x2="${outer.x}" y2="${outer.y}"/>`;
  }).join('');

  // Data polygon
  const dataPoints = angles.map((a, i) => point(a, vals[i]));
  const polyPoints = dataPoints.map(p => `${p.x},${p.y}`).join(' ');
  const fillClass = isAway ? 'radar-fill away' : 'radar-fill';

  // Dots
  const dots = dataPoints.map(p =>
    `<circle class="radar-dot${isAway ? ' away' : ''}" cx="${p.x}" cy="${p.y}" r="3" fill="${color}"/>`
  ).join('');

  // Labels
  const labels = angles.map((a, i) => {
    const labelPt = point(a, 118);
    const score   = point(a, 130);
    return `
      <text class="radar-label" x="${labelPt.x}" y="${labelPt.y}">${dims[i].toUpperCase()}</text>
    `;
  }).join('');

  return `
    <svg class="radar-svg" viewBox="0 0 220 220">
      ${gridLines}
      ${axisLines}
      <polygon class="${fillClass}" points="${polyPoints}" style="stroke:${color}"/>
      ${dots}
      ${labels}
    </svg>
  `;
}

function renderTeamScoreCard(data, teamAbbr) {
  if (!data) return '';
  const team = NFL_TEAMS[teamAbbr] || {};
  const color = team.primary || 'var(--accent)';
  const scores = data.scores;

  const radar = renderRadarChart(scores, color);

  const bars = Object.entries(scores).map(([dim, val]) => {
    const barColor = val >= 70 ? '#4ade80' : val >= 45 ? '#facc15' : '#f87171';
    return `
      <div class="radar-dim-row">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div class="radar-dim-label">${dim}</div>
          <div class="radar-dim-val" style="color:${barColor}">${val}</div>
        </div>
        <div class="radar-dim-bar-track">
          <div class="radar-dim-bar-fill" style="width:${val}%;background:${barColor}"></div>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="radar-wrap">
      ${radar}
      <div class="radar-dims">${bars}</div>
      <div style="font-size:11px;color:var(--text-muted)">${data.raw.ppg} PPG · ${data.raw.papg} PAPG · ${data.record}</div>
    </div>
  `;
}

async function renderTeamScoresCompare(homeAbbr, awayAbbr, container, opts = {}) {
  const [homeData, awayData] = await Promise.all([
    apiFetch(`/teams/${homeAbbr}/scores`),
    apiFetch(`/teams/${awayAbbr}/scores`),
  ]);

  const homeTeam = NFL_TEAMS[homeAbbr] || {};
  const awayTeam = NFL_TEAMS[awayAbbr] || {};

  if (!homeData || !awayData) {
    container.innerHTML = '<div style="color:var(--text-muted);font-size:12px">Score data unavailable</div>';
    return;
  }

  // Overlay both on one radar
  const homeColor = homeTeam.primary || 'var(--accent)';
  const awayColor = awayTeam.primary || '#888';
  const dims = Object.keys(homeData.scores);
  const homeVals = Object.values(homeData.scores);
  const awayVals = Object.values(awayData.scores);

  const n = dims.length;
  const cx = 110, cy = 110, r = 80;
  function point(angle, pct) {
    const rad = (angle - 90) * Math.PI / 180;
    const dist = (pct / 100) * r;
    return { x: cx + dist * Math.cos(rad), y: cy + dist * Math.sin(rad) };
  }
  const angleStep = 360 / n;
  const angles = dims.map((_, i) => i * angleStep);
  const levels = [20, 40, 60, 80, 100];

  const gridLines = levels.map(lvl => {
    const pts = angles.map(a => point(a, lvl));
    return `<polygon class="radar-grid-line" points="${pts.map(p=>`${p.x},${p.y}`).join(' ')}"/>`;
  }).join('');
  const axisLines = angles.map(a => {
    const outer = point(a, 100);
    return `<line class="radar-axis-line" x1="${cx}" y1="${cy}" x2="${outer.x}" y2="${outer.y}"/>`;
  }).join('');
  const labels = angles.map((a, i) => {
    const lp = point(a, 118);
    return `<text class="radar-label" x="${lp.x}" y="${lp.y}">${dims[i].toUpperCase()}</text>`;
  }).join('');

  const homePts = angles.map((a, i) => point(a, homeVals[i]));
  const awayPts = angles.map((a, i) => point(a, awayVals[i]));

  const svg = `
    <svg class="radar-svg" viewBox="0 0 220 220">
      ${gridLines}${axisLines}
      <polygon class="radar-fill away" points="${awayPts.map(p=>`${p.x},${p.y}`).join(' ')}" style="stroke:${awayColor}"/>
      <polygon class="radar-fill" points="${homePts.map(p=>`${p.x},${p.y}`).join(' ')}" style="stroke:${homeColor}"/>
      ${homePts.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="3" fill="${homeColor}"/>`).join('')}
      ${awayPts.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="3" fill="${awayColor}"/>`).join('')}
      ${labels}
    </svg>
  `;

  const legend = `
    <div class="radar-legend">
      <div class="radar-legend-item">
        <div class="radar-legend-dot" style="background:${homeColor}"></div>
        ${homeAbbr}
      </div>
      <div class="radar-legend-item">
        <div class="radar-legend-dot" style="background:${awayColor}"></div>
        ${awayAbbr}
      </div>
    </div>
  `;

  // Optional per-category winner callouts — off by default so every
  // existing caller (e.g. the Game Page) renders exactly as before.
  const winnersList = opts.showWinners ? `
    <div class="radar-winners">
      ${dims.map((dim, i) => {
        const homeLeads = homeVals[i] >= awayVals[i];
        const leaderAbbr = homeLeads ? homeAbbr : awayAbbr;
        const leaderColor = homeLeads ? homeColor : awayColor;
        return `
          <div class="radar-winner-row">
            <span class="radar-winner-dim">${dim.toUpperCase()}</span>
            <span class="radar-winner-team" style="color:${leaderColor}">${leaderAbbr}</span>
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  container.innerHTML = `<div class="radar-wrap">${svg}${legend}${winnersList}</div>`;
}

// === STATE ===
let state = {
  favoriteTeam: null,
  theme: 'dark',
  page: 'dashboard',
  sidebarCollapsed: false,
  currentGame: null,
  currentPlayer: null,
  standingsConf: 'AFC',
  playerPos: 'passing',
  playerTeamFilter: 'all',
  picksFilter: 'all',
  picksSorted: false,
  bannerDismissed: false,
  apiKey: '',
  userPicks: {},
  modelSeasonRecord: { gradedIds: [], correct: 0, total: 0, weekLabel: null, weekGames: [], lastWeek: null },
  backtestedAccuracy: null,
  userName: '',
  flairBadge: null,
  badges: { ledger: null, spent: [], forged: [] },
  forgeSelection: [],
  wallet: { balance: 0 },
  sim: {
    mode: 'current',
    sliderMods: {},
    selectedPreset: 'baseline',
    chaosMode: false,
    results: null,
    savedScenarios: [],
  },
};

// === INIT ===
function init() {
  showSplash(() => {
    restoreSession().then(email => {
      if (email) startApp(); else showAuthScreen();
    });
  });
}

let firstRenderReady = Promise.resolve();

function startApp() {
  loadState();
  applyTheme();
  applyTeamColors();
  // Always start on dashboard
  state.page = 'dashboard';

  seedPredictionLedgerIfNeeded();
    // Hold the first render (index.html's "Loading dashboard..." stays up)
    // until this week's real games arrive, so the placeholder MOCK_GAMES
    // slate is never shown as if it were real. It's only used if the backend
    // still hasn't answered after loadLiveWeek's retries (several minutes).
    const liveWeek = loadLiveWeek();
    firstRenderReady = liveWeek.catch(() => {});
    if (!state.favoriteTeam) {
      showTeamPicker();
    } else {
      firstRenderReady.then(renderAll);
    }
    bindEvents();
    firstRenderReady.then(buildTicker);
    initWallet();
    liveWeek.then(async () => {
      await loadLiveGotw();
      // Show the real Game of the Week right away; the pick bookkeeping
      // below can take a while (or fail) and used to hold this render back.
      if (state.page === 'dashboard') renderDashboard();
      try {
        gradeNewlyFinishedPicks();
        await backfillPickLogWeeks();
        await catchUpOrphanedPicks();
      } catch (e) {
        console.error('pick bookkeeping failed', e);
      }
      buildTicker();
      renderSidebar();
      if (state.page === 'dashboard') renderDashboard();
      if (state.page === 'picks') renderWeeklyPicks();
      if (state.page === 'beatbot') renderBeatBot();
      await loadRealLastWeekResults();
      if (state.page === 'dashboard') renderDashboard();
    });
    firstRenderReady.then(loadLiveInjuries).then(() => {
      if (state.page === 'dashboard') renderDashboard();
    });
    firstRenderReady.then(loadScheduleStrengthReport).then(() => {
      if (state.page === 'dashboard') renderDashboard();
    });
    firstRenderReady.then(loadTopRookies).then(() => {
      if (state.page === 'dashboard') renderDashboard();
    });
    firstRenderReady.then(loadRealStandings).then(() => {
      if (state.page === 'simulator') renderSimulator();
    });
}

function showSplash(cb) {
  const el = document.getElementById('splash-overlay');
  const bar = document.getElementById('splash-progress-bar');
  if (!el || !bar) { cb(); return; }

  let pct = 0;
  const interval = setInterval(() => {
    pct = Math.min(100, pct + (pct < 70 ? 3 : pct < 90 ? 1.5 : 0.8));
    bar.style.width = pct + '%';
    if (pct >= 100) {
      clearInterval(interval);
      setTimeout(() => {
        el.classList.add('hiding');
        el.addEventListener('animationend', () => {
          el.style.display = 'none';
          cb();
        }, { once: true });
      }, 200);
    }
  }, 30);
}

function buildTicker() {
  const inner = document.getElementById('ticker-inner');
  if (!inner) return;

  const source = currentGames();
  const items = source.map(g => {
    const away = g.away, home = g.home;
    let statusText = '', cls = '';
    if (g.status === 'live') {
      statusText = `Q${g.liveQuarter} ${g.liveTime}`;
      cls = 'ticker-live';
    } else if (g.status === 'final') {
      statusText = 'FINAL';
      cls = 'ticker-final';
    } else {
      statusText = g.time;
    }
    const scoreOrTime = g.status !== 'upcoming'
      ? `<span class="ticker-score">${g.awayScore}–${g.homeScore}</span>`
      : `<span class="ticker-status">${statusText}</span>`;
    return `
      <span class="ticker-item ${cls}">
        <span class="ticker-team">${away}</span>
        ${scoreOrTime}
        <span class="ticker-team">${home}</span>
        <span class="ticker-status">${g.status !== 'upcoming' ? statusText : ''}</span>
      </span>
      <span class="ticker-sep">◆</span>
    `;
  }).join('');

  // Duplicate for seamless loop
  inner.innerHTML = items + items;
}

function loadState() {
  state.favoriteTeam = localStorage.getItem('nfl_fav_team') || null;
  state.theme = localStorage.getItem('nfl_theme') || 'dark';
  state.page = localStorage.getItem('nfl_page') || 'dashboard';
  state.bannerDismissed = localStorage.getItem('nfl_banner_dismissed') === 'true';
  state.apiKey = localStorage.getItem('nfl_api_key') || '';
  const defaultModelRecord = { gradedIds: [], correct: 0, total: 0, weekLabel: null, weekGames: [], lastWeek: null };
  try { state.modelSeasonRecord = Object.assign({}, defaultModelRecord, JSON.parse(localStorage.getItem('nfl_model_season_record') || 'null')); }
  catch(e) { state.modelSeasonRecord = defaultModelRecord; }
  try { state.userPicks = JSON.parse(localStorage.getItem('nfl_user_picks') || '{}'); } catch(e) { state.userPicks = {}; }
  try { state.sim.savedScenarios = JSON.parse(localStorage.getItem('nfl_sim_scenarios') || '[]'); } catch(e) { state.sim.savedScenarios = []; }
  try { state.sim.sliderMods = JSON.parse(localStorage.getItem('nfl_sim_sliders') || '{}'); } catch(e) { state.sim.sliderMods = {}; }
  state.badges = loadBadgeState();
  backfillSeenBadgesIfNeeded();
  backfillCurseSeenIfNeeded();
  state.userName = localStorage.getItem('nfl_user_name') || '';
  state.flairBadge = localStorage.getItem('nfl_flair_badge') || null;

  // Validate stored team
  if (state.favoriteTeam && !NFL_TEAMS[state.favoriteTeam]) {
    state.favoriteTeam = null;
  }
}

function saveState() {
  if (state.favoriteTeam) localStorage.setItem('nfl_fav_team', state.favoriteTeam);
  localStorage.setItem('nfl_theme', state.theme);
  localStorage.setItem('nfl_page', state.page);
  if (state.bannerDismissed) localStorage.setItem('nfl_banner_dismissed', 'true');
  if (state.apiKey) localStorage.setItem('nfl_api_key', state.apiKey);
  localStorage.setItem('nfl_user_picks', JSON.stringify(state.userPicks));
  localStorage.setItem('nfl_sim_scenarios', JSON.stringify(state.sim.savedScenarios));
  localStorage.setItem('nfl_sim_sliders', JSON.stringify(state.sim.sliderMods));
  scheduleAuthSync();
}

// === WALLET (DRAFT CAPITAL) ===
// The backend is the source of truth for balance/unlocks — not localStorage.
async function refreshWallet() {
  const res = await apiFetch('/wallet');
  if (!res) return;
  state.wallet.balance = res.balance;
  state.wallet.activity = res.activity || [];
  renderWalletWidget();
}

// Odometer-style count animation for any number that updates in place.
function animateNumber(el, to, duration = 600) {
  if (!el) return;
  const from = parseInt(el.textContent, 10);
  const target = Math.round(to);
  if (!Number.isFinite(from) || from === target) { el.textContent = target; return; }
  const start = performance.now();
  function tick(now) {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(from + (target - from) * eased);
    if (p < 1) requestAnimationFrame(tick);
    else el.textContent = target;
  }
  requestAnimationFrame(tick);
}

function renderWalletWidget() {
  const el = document.getElementById('wallet-balance');
  if (el) animateNumber(el, state.wallet.balance);
  const activityEl = document.getElementById('capital-activity-card');
  if (activityEl) activityEl.outerHTML = `<div id="capital-activity-card">${renderDraftCapitalActivity()}</div>`;
}

async function initWallet() {
  // Wait until loadLiveWeek has reached the backend (it may be waking up).
  await firstRenderReady;
  await refreshWallet();
  const daily = await apiPost('/wallet/daily-bonus');
  if (daily) state.wallet.balance = daily.balance;
  const graded = await apiPost('/wallet/grade-picks', state.userPicks);
  if (graded) state.wallet.balance = graded.balance;
  renderWalletWidget();
  // Prices/free-issue badges on the dashboard's magazine strip depend on
  // wallet data that just arrived asynchronously — refresh it in place.
  if (state.page === 'dashboard') renderDashboard();
}

// === USER PICKS HELPERS ===
function getUserPick(gameId) { return state.userPicks[gameId] || null; }

function setUserPick(gameId, team, e) {
  if (e) e.stopPropagation();
  const game = findGame(gameId);
  if (!game || game.status !== 'upcoming') return;  // only allow picks before kickoff
  const existing = state.userPicks[gameId];
  // Toggle off if clicking same team
  if (existing && existing.pick === team) {
    delete state.userPicks[gameId];
    clearPickAgreement(gameId);
  } else {
    state.userPicks[gameId] = { pick: team, confidence: existing?.confidence || 3 };
    if (game.prediction && game.prediction.pick) {
      recordPickAgreement(gameId, team === game.prediction.pick);
    }
    apiPost('/wallet/pick-bonus/' + gameId).then(res => {
      if (res) { state.wallet.balance = res.balance; renderWalletWidget(); }
    });
  }
  saveState();
  // Re-render every copy of this card in-place (the same game can be rendered
  // on both Dashboard and Weekly Picks at once, since hidden pages stay in the DOM)
  document.querySelectorAll(`.game-card[data-game-id="${gameId}"]`).forEach(cardEl => {
    const newCard = document.createElement('div');
    newCard.innerHTML = renderGameCard(game);
    cardEl.replaceWith(newCard.firstElementChild);
  });
  updatePicksSummaryBar();
  updateSidebarRecord();
  updateSidebarProfile();
}

function setPickConfidence(gameId, val, e) {
  if (e) e.stopPropagation();
  if (!state.userPicks[gameId]) return;
  state.userPicks[gameId].confidence = val;
  saveState();
  // Update every copy in-place (same game can render on both Dashboard and Weekly Picks at once)
  document.querySelectorAll(`#pick-conf-${gameId}`).forEach(starsEl => {
    starsEl.innerHTML = renderConfidenceStars(gameId, val);
  });
}

function renderConfidenceStars(gameId, currentConf) {
  return [1,2,3,4,5].map(i =>
    `<button class="conf-star ${i <= currentConf ? 'conf-star-on' : ''}" onclick="event.stopPropagation();setPickConfidence('${gameId}',${i},event)" title="${i} star${i>1?'s':''}">${i <= currentConf ? '★' : '☆'}</button>`
  ).join('');
}

// Real model season record — every real completed 2026 game's prediction,
// graded exactly once (deduped by game id) and persisted, since LIVE_GAMES
// only ever holds one week at a time. Starts at 0-0 and stays there until
// real games actually finish; never fabricated.
function gradeModelSeasonRecord() {
  const rec = state.modelSeasonRecord;
  const graded = new Set(rec.gradedIds);
  const finals = LIVE_GAMES.filter(g => g.status === 'final' && g.prediction && g.prediction.correct != null && !graded.has(g.id));
  if (!finals.length) return;
  if (!rec.weekGames) rec.weekGames = [];
  if (rec.weekLabel === undefined) rec.weekLabel = null;
  finals.forEach(g => {
    rec.gradedIds.push(g.id);
    rec.total++;
    if (g.prediction.correct) rec.correct++;

    // Real per-week breakdown, for the dashboard's "Last Week" card — a new
    // week label means the previous week is now final, so bank it.
    const wk = LIVE_WEEK_LABEL || 'week';
    if (rec.weekLabel !== wk) {
      if (rec.weekLabel !== null && rec.weekGames.length) {
        rec.lastWeek = { label: rec.weekLabel, games: rec.weekGames };
      }
      rec.weekLabel = wk;
      rec.weekGames = [];
    }
    rec.weekGames.push({ home: g.home, away: g.away, pick: g.prediction.pick, tier: g.prediction.tier, correct: g.prediction.correct });
  });
  localStorage.setItem('nfl_model_season_record', JSON.stringify(rec));
}

// Real previous-week results, fetched directly from the schedule + live
// model rather than relying on gradeModelSeasonRecord()'s incidental
// in-session week-transition tracking — LIVE_GAMES only ever holds the
// CURRENT week, so a user who wasn't actively using the app at the exact
// moment the week rolled over would otherwise never see a "last week" card.
async function loadRealLastWeekResults() {
  const rec = state.modelSeasonRecord;
  if (LIVE_WEEK_NUM <= 1) { return; }
  const prevWeek = LIVE_WEEK_NUM - 1;

  const rows = await apiFetch(`/games?season=${CURRENT_SEASON}&week=${prevWeek}`);
  if (!rows || !rows.length) return;
  const finals = rows.map(mapScheduleGame).filter(g => g.status === 'final');
  if (!finals.length) return;

  const games = [];
  for (const g of finals) {
    // Prefer the frozen ledger snapshot (what the model actually said before
    // this game was decided) over asking the model again today, which can
    // give a different answer once more of the season has been played.
    let snap = PREDICTION_LEDGER[g.id];
    if (!snap) {
      const pred = await fetchLivePrediction(g.home, g.away);
      if (!pred) continue;
      snap = pred;
      capturePredictionSnapshot(g.id, pred);
    }
    const winner = g.awayScore > g.homeScore ? g.away : g.home;
    games.push({ home: g.home, away: g.away, pick: snap.pick, tier: snap.tier, correct: snap.pick === winner });
  }
  if (!games.length) return;

  rec.lastWeek = { label: `Week ${prevWeek}`, weekNum: prevWeek, games };
  localStorage.setItem('nfl_model_season_record', JSON.stringify(rec));
}

async function loadBacktestedAccuracy() {
  if (state.backtestedAccuracy != null) return state.backtestedAccuracy;
  const cv = await apiFetch('/model/cv-results');
  state.backtestedAccuracy = cv ? Math.round(cv.mean_win_accuracy * 1000) / 10 : null;
  return state.backtestedAccuracy;
}

function getUserRecord() {
  // Real games only — mixing in MOCK_GAMES' scripted results would silently
  // corrupt this real, persisted stat with fake wins/losses.
  const finals = LIVE_GAMES.filter(g => g.status === 'final');
  let w = 0, l = 0;
  finals.forEach(g => {
    const up = state.userPicks[g.id];
    if (!up) return;
    const winner = g.awayScore > g.homeScore ? g.away : g.home;
    if (up.pick === winner) w++; else l++;
  });
  return { w, l, str: w + l === 0 ? '—' : `${w}-${l}` };
}

function updatePicksSummaryBar() {
  const el = document.getElementById('picks-user-record');
  if (el) { const r = getUserRecord(); el.textContent = r.str; }
}

function updateSidebarRecord() {
  const el = document.getElementById('sidebar-user-record');
  if (el) { const r = getUserRecord(); el.textContent = `Your picks: ${r.str}`; }
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) btn.textContent = state.theme === 'dark' ? '☀️ Light' : '🌙 Dark';
}

function setTheme(name) {
  if (name === 'prestige' && !prestigeThemeUnlocked()) return;
  state.theme = name;
  saveState();
  applyTheme();
  if (state.page === 'settings') renderSettings();
}

function applyTeamColors() {
  if (!state.favoriteTeam) return;
  const team = NFL_TEAMS[state.favoriteTeam];
  if (!team) return;

  // Parse hex to rgb
  const rgb = hexToRgb(team.primary);
  if (rgb) {
    document.documentElement.style.setProperty('--team-primary', team.primary);
    document.documentElement.style.setProperty('--team-secondary', team.secondary);
    document.documentElement.style.setProperty('--team-primary-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);
  }
}

function hexToRgb(hex) {
  const r = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return r ? { r: parseInt(r[1], 16), g: parseInt(r[2], 16), b: parseInt(r[3], 16) } : null;
}

// === RENDER ALL ===
function renderAll() {
  renderSidebar();
  navigateTo(state.page, false);
}

// === NAVIGATION ===
function navigateTo(page, save = true) {
  state.page = page;
  if (save) saveState();

  // Update nav active state
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.page === page);
  });

  // Show correct page
  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  const target = document.getElementById(`page-${page}`);
  if (target) target.classList.add('active');

  // Render page content
  switch (page) {
    case 'dashboard': renderDashboard(); break;
    case 'picks': renderWeeklyPicks(); break;
    case 'season': renderSeasonOutlook(); break;
    case 'players': renderPlayerStats(); break;
    case 'settings': renderSettings(); break;
    case 'simulator': renderSimulator(); break;
    case 'mag-gridiron-times': renderMagazinePage('gridiron-times'); break;
    case 'mag-fourth-analytics': renderMagazinePage('fourth-analytics'); break;
    case 'mag-postseason-post': renderMagazinePage('postseason-post'); break;
    case 'mag-end-zone-entertainer': renderMagazinePage('end-zone-entertainer'); break;
    case 'mag-flag-on-the-league': renderMagazinePage('flag-on-the-league'); break;
    case 'playoff': renderPlayoffPicture(); break;
    case 'beatbot': renderBeatBot(); break;
    case 'superbowl': renderSuperBowlPage(); break;
  }
}

// === SIDEBAR ===
function renderSidebar() {
  const sidebar = document.getElementById('sidebar');

  // Team card
  const teamCard = document.getElementById('sidebar-team-card');
  if (state.favoriteTeam) {
    const team = NFL_TEAMS[state.favoriteTeam];
    const nextGame = getNextGame(state.favoriteTeam);
    let nextText = currentGames().length ? 'No upcoming game this week' : 'Loading this week...';
    let pickText = '';

    if (nextGame) {
      if (nextGame.status === 'live') {
        const score = `${nextGame.awayScore}-${nextGame.homeScore}`;
        const isHome = nextGame.home === state.favoriteTeam;
        nextText = `LIVE Q${nextGame.liveQuarter} ${nextGame.liveTime} | ${score}`;
      } else if (nextGame.status === 'upcoming') {
        const opp = nextGame.home === state.favoriteTeam ? nextGame.away : nextGame.home;
        const isHome = nextGame.home === state.favoriteTeam;
        nextText = `${isHome ? 'vs' : '@'} ${opp} | ${nextGame.date}`;
        pickText = `Pick: ${nextGame.prediction.pick} ${nextGame.prediction.confidence}%`;
      } else {
        const isHome = nextGame.home === state.favoriteTeam;
        const opp = isHome ? nextGame.away : nextGame.home;
        nextText = `Final: ${nextGame.awayScore}-${nextGame.homeScore} ${nextGame.prediction.correct ? '✔' : '✘'}`;
      }
    }

    teamCard.innerHTML = `
      <div class="team-watermark-glow" style="background:radial-gradient(circle, ${team.primary} 0%, transparent 70%)"></div>
      <div class="team-helmet-spin-wrap">
        <svg class="team-helmet-spin" viewBox="0 0 100 80" style="--helmet-primary:${team.primary};--helmet-secondary:${team.secondary || '#fff'}">
          <ellipse cx="42" cy="40" rx="34" ry="30" fill="var(--helmet-primary)" stroke="rgba(0,0,0,0.45)" stroke-width="2"/>
          <path d="M42 10 L46 70" stroke="var(--helmet-secondary)" stroke-width="4" fill="none"/>
          <path d="M72 26 Q94 40 72 56" stroke="#e8e8e8" stroke-width="4" fill="none" stroke-linecap="round"/>
          <path d="M74 30 L54 35" stroke="#e8e8e8" stroke-width="3.5" fill="none" stroke-linecap="round"/>
          <path d="M78 41 L52 42" stroke="#e8e8e8" stroke-width="3.5" fill="none" stroke-linecap="round"/>
          <path d="M74 52 L54 47" stroke="#e8e8e8" stroke-width="3.5" fill="none" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="team-card-inner">
        <div class="team-card-name">${team.name}</div>
        <div class="team-card-next">${nextText}</div>
        ${pickText ? `<div class="team-card-pick">${pickText}</div>` : ''}
      </div>
      <div class="team-abbr-collapsed">${team.abbr}</div>
    `;
    teamCard.style.display = 'block';
  } else {
    teamCard.style.display = 'none';
  }

  updateSidebarProfile();

  // Record — real, graded incrementally from actual completed games; starts
  // at 0-0 and only moves once real games finish.
  gradeModelSeasonRecord();
  const msr = state.modelSeasonRecord;
  document.getElementById('sidebar-record-2026').textContent = msr.total === 0 ? '0-0' : `${msr.correct}-${msr.total - msr.correct}`;
  const altEl = document.getElementById('sidebar-record-alltime');
  if (state.backtestedAccuracy == null) {
    altEl.textContent = 'Backtested: —';
    loadBacktestedAccuracy().then(acc => { if (acc != null) altEl.textContent = `Backtested: ${acc}%`; });
  } else {
    altEl.textContent = `Backtested: ${state.backtestedAccuracy}%`;
  }
  const userRecEl = document.getElementById('sidebar-user-record');
  if (userRecEl) { const r = getUserRecord(); userRecEl.textContent = `Your picks: ${r.str}`; }

  // Live scores
  renderSidebarScores();
}

function getNextGame(teamAbbr) {
  // Priority: live > upcoming > final. Prefer the real schedule once it's
  // loaded; only fall back to the mock slate before that (or off-season).
  const source = currentGames();
  const live = source.find(g => g.status === 'live' && (g.away === teamAbbr || g.home === teamAbbr));
  if (live) return live;
  const upcoming = source.find(g => g.status === 'upcoming' && (g.away === teamAbbr || g.home === teamAbbr));
  if (upcoming) return upcoming;
  return source.find(g => g.away === teamAbbr || g.home === teamAbbr);
}

function renderSidebarScores() {
  const container = document.getElementById('sidebar-scores-list');
  const source = currentGames();
  const liveGames = source.filter(g => g.status === 'live');

  if (!LIVE_GAMES.length && !LIVE_WEEK_SETTLED) {
    container.innerHTML = `<div style="padding:6px 14px;font-size:11px;color:var(--text-muted)">Loading games...</div>`;
    return;
  }
  if (liveGames.length === 0) {
    container.innerHTML = `<div style="padding:6px 14px;font-size:11px;color:var(--text-muted)">No games live</div>`;
    return;
  }

  // Sort: fav team first
  const sorted = [...liveGames].sort((a, b) => {
    const aFav = a.away === state.favoriteTeam || a.home === state.favoriteTeam;
    const bFav = b.away === state.favoriteTeam || b.home === state.favoriteTeam;
    return bFav - aFav;
  });

  container.innerHTML = sorted.map(g => {
    const isFav = g.away === state.favoriteTeam || g.home === state.favoriteTeam;
    return `
      <div class="sidebar-score-row ${isFav ? 'fav-game' : ''}" onclick="navigateToGame('${g.id}')">
        <span class="live-dot"></span>
        <span class="score-teams">${g.away} <span class="score-divider">–</span> ${g.home}</span>
        <span class="score-quarter">Q${g.liveQuarter} ${g.liveTime}</span>
        <span class="score-nums">${g.awayScore}-${g.homeScore}</span>
      </div>
    `;
  }).join('');
}

// === DASHBOARD ===
function renderDashboard() {
  const el = document.getElementById('page-dashboard');

  const gotw = dashboardGotw();
  const weekLabel = currentWeekLabel();

  el.innerHTML = `
    <div class="dash-header-bar">
      <div>
        <div class="dash-header-title">Dashboard</div>
        <div class="dash-header-sub">${weekLabel} · 2026 NFL Season</div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" onclick="toggleTheme()">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
    </div>
    ${renderLastWeekResults()}
    ${sectionHeader('📈 Your Season')}
    <div class="glance-row">
      ${renderNextBadgeProgress()}
      <div id="capital-activity-card">${renderDraftCapitalActivity()}</div>
    </div>
    ${sectionHeader('📰 NFL Publications')}
    ${renderMagazineStrip()}
    ${renderAppUpdatesFeed()}
    ${sectionHeader('🏆 Game of the Week')}
    ${gotw ? renderGOTW(gotw) : `<div class="card gotw-card"><div class="gotw-inner"><div class="gotw-label">⭐ Game of the Week</div><div style="padding:18px 0;color:var(--text-muted);font-size:13px;text-align:center">Picking this week's Game of the Week...</div></div></div>`}
    ${sectionHeader('🔭 This Week at a Glance')}
    <div class="glance-row">
      ${renderConfidenceBreakdown()}
      <div id="glance-elo-movers">${renderEloMoversCard(ELO_MOVERS_CACHE || [])}</div>
    </div>
    ${sectionHeader('🩺 Team Check Up')}
    <div id="team-checkup-card">${renderTeamCheckupWidget()}</div>
    ${sectionHeader('💡 High Confidence Picks')}
    ${renderHighConfidencePicks()}
    ${sectionHeader('📡 Upset Radar')}
    ${renderUpsetRadar()}
    ${sectionHeader('⚔️ Rivalry Week Spotlight')}
    ${renderRivalrySpotlight()}
    ${sectionHeader('🚀 Breakout Candidates')}
    ${renderBreakoutCondensed()}
    ${sectionHeader('🏥 Injury Watch')}
    ${renderInjuryWatch()}
  `;

  bindDashboardEvents(el);
  if (!state.bannerDismissed) showWelcomeToast();

  if (!ELO_MOVERS_CACHE) {
    loadEloMovers().then(movers => {
      const target = document.getElementById('glance-elo-movers');
      if (target) target.outerHTML = `<div id="glance-elo-movers">${renderEloMoversCard(movers)}</div>`;
      const glanceTarget = document.getElementById('league-glance-feed');
      if (glanceTarget) glanceTarget.outerHTML = `<div id="league-glance-feed">${renderLeagueGlance()}</div>`;
    });
  }
  if (!REAL_STANDINGS_CACHE) {
    loadRealStandings().then(() => {
      const target = document.getElementById('team-checkup-card');
      if (target) target.outerHTML = `<div id="team-checkup-card">${renderTeamCheckupWidget()}</div>`;
      // The article is a real Claude call (needs an API key, costs a beat
      // longer) — upgrade the widget in place once it's ready rather than
      // blocking the real standings from showing immediately.
      if (state.favoriteTeam) {
        loadTeamCheckupArticle(state.favoriteTeam).then(article => {
          if (!article) return;
          const target2 = document.getElementById('team-checkup-card');
          if (target2) target2.outerHTML = `<div id="team-checkup-card">${renderTeamCheckupWidget()}</div>`;
        });
      }
    });
  } else if (state.favoriteTeam && !TEAM_CHECKUP_ARTICLE_CACHE) {
    loadTeamCheckupArticle(state.favoriteTeam).then(article => {
      if (!article) return;
      const target = document.getElementById('team-checkup-card');
      if (target) target.outerHTML = `<div id="team-checkup-card">${renderTeamCheckupWidget()}</div>`;
    });
  }
}

function showBadgeUnlockToast(badge) {
  let stack = document.getElementById('badge-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'badge-toast-stack';
    document.body.appendChild(stack);
  }
  const metal = badgeMetalTier(badge.tier);
  const el = document.createElement('div');
  el.className = 'badge-vault-toast';
  el.innerHTML = `
    <div class="badge-vault-door">
      <div class="badge-vault-lock">🔒</div>
      <div class="badge-vault-medallion metal-${metal}">${badge.icon}</div>
    </div>
    <div class="badge-vault-text">
      <div class="badge-vault-label">Achievement Unlocked</div>
      <div class="badge-vault-name">${badge.name}</div>
    </div>
  `;
  stack.appendChild(el);
  requestAnimationFrame(() => el.classList.add('visible'));
  setTimeout(() => {
    el.classList.remove('visible');
    setTimeout(() => el.remove(), 400);
  }, 4200);
}

function showCurseToast(badge) {
  let stack = document.getElementById('badge-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'badge-toast-stack';
    document.body.appendChild(stack);
  }
  const el = document.createElement('div');
  el.className = 'curse-strike-toast';
  el.innerHTML = `
    <div class="curse-strike-icon">${badge.icon}</div>
    <div class="badge-vault-text">
      <div class="curse-strike-label">☠️ Curse Triggered</div>
      <div class="badge-vault-name">${badge.name}</div>
      <div class="curse-strike-desc">${badge.desc}</div>
    </div>
  `;
  stack.appendChild(el);
  requestAnimationFrame(() => el.classList.add('visible'));
  setTimeout(() => {
    el.classList.remove('visible');
    setTimeout(() => el.remove(), 400);
  }, 5200);
}

function showWelcomeToast() {
  if (document.getElementById('season-banner-toast')) return;
  const el = document.createElement('div');
  el.id = 'season-banner-toast';
  el.className = 'toast-banner';
  el.innerHTML = `
    <span class="toast-banner-text">🏈 Welcome to the 2026 NFL Season! Week 1 is underway.</span>
    <button class="toast-banner-close" onclick="dismissBannerToast()">×</button>
  `;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('visible'));
}

function dismissBannerToast() {
  state.bannerDismissed = true;
  saveState();
  const el = document.getElementById('season-banner-toast');
  if (el) {
    el.classList.remove('visible');
    setTimeout(() => el.remove(), 400);
  }
}

const MAGAZINES = [
  {
    id: 'gridiron-times',
    name: 'The Gridiron Times',
    editor: 'Rex Martley',
    tagline: 'The complete week, well told.',
    accent: '#C9A84C',
    icon: '📰',
    dashboardTeaser: "Rex Martley's real power rankings, marquee matchups, and week-in-review — updated from the live model, not a script.",
  },
  {
    id: 'fourth-analytics',
    name: 'Fourth & Analytics',
    editor: 'Max Webb',
    tagline: "You're wrong. Here's the data.",
    accent: '#4A90D9',
    icon: '📊',
    dashboardTeaser: "Max Webb runs the real coach records and real model accuracy against the market. The market is winning. Max has receipts either way.",
  },
  {
    id: 'postseason-post',
    name: 'The Postseason Post',
    editor: 'Carson Bell',
    tagline: 'What predicts January.',
    accent: '#7B68B5',
    icon: '🎬',
    dashboardTeaser: "Carson Bell ranks every team by real playoff-DNA signals — the regular-season patterns that have actually preceded deep runs.",
  },
  {
    id: 'end-zone-entertainer',
    name: 'The End Zone Entertainer',
    editor: 'James Beckett',
    tagline: 'Know before you go.',
    accent: '#E85D2F',
    icon: '🍖',
    dashboardTeaser: "James Beckett has the real forecast and stadium conditions for this week's marquee game, plus what to actually cook for it.",
  },
  {
    id: 'flag-on-the-league',
    name: 'Flag on the League',
    editor: 'Frank Holloway',
    tagline: 'Every team has a tell.',
    accent: '#2ECC71',
    icon: '🚩',
    dashboardTeaser: "Frank Holloway breaks down every team's real statistical strengths and weaknesses. Nobody's numbers are flattering to everyone.",
  },
];

function renderMagazineStrip() {
  const secretChannel = localStorage.getItem('nfl_secret_channel_unlocked') === 'true' ? `
    <div class="mag-card" style="--mag-accent: #888" onclick="dropClueNote('LA')">
      <div class="mag-channel-tag">CH. 6</div>
      <div class="mag-icon">📡</div>
      <div class="mag-name">???</div>
      <div class="mag-editor">Unknown</div>
      <div class="mag-tagline">This channel shouldn't exist.</div>
    </div>
  ` : '';
  return `
    <div class="mag-strip">
      ${MAGAZINES.map((m, i) => `
        <div class="mag-card" style="--mag-accent: ${m.accent}" onclick="navigateToMagazine('${m.id}')">
          <div class="mag-channel-tag">CH. ${i + 1}</div>
          <div class="mag-icon">${m.icon}</div>
          <div class="mag-name">${m.name}</div>
          <div class="mag-editor">by ${m.editor}</div>
          <div class="mag-tagline">${m.tagline}</div>
          <button class="mag-subscribe-btn" onclick="event.stopPropagation(); navigateToMagazine('${m.id}')">Read Free →</button>
        </div>
      `).join('')}
      ${secretChannel}
    </div>
  `;
}

// === APP UPDATES (replaces the old "Your Feed" — which just duplicated
// the magazine strip above it with no new information) ===
const APP_COMING_SOON = [
  { icon: '🔄', title: 'Weekly rotation everywhere', desc: "The End Zone Entertainer's recipes and games now rotate every real week — bringing that same rotation to the other four magazines next." },
  { icon: '🗝️', title: 'Secret Schedule redo', desc: "The Legendary Hidden Page's remaining pages are getting the same sleek/digital treatment as the rest of the app." },
  { icon: '🪙', title: 'Spend your Draft Capital', desc: 'Cosmetic profile flourishes and bonus magazine content unlocks — the two chosen ways to actually spend it, still to come.' },
];

function renderAppUpdatesFeed() {
  return `
    <div style="margin-top:8px">
      ${sectionHeader('🛠️ Coming Soon')}
      <div class="app-updates-grid">
        ${APP_COMING_SOON.map(u => `
          <div class="app-update-card">
            <div class="app-update-icon">${u.icon}</div>
            <div style="flex:1;min-width:0">
              <div class="app-update-title">${u.title}</div>
              <div class="app-update-desc">${u.desc}</div>
            </div>
          </div>
        `).join('')}
      </div>
      ${sectionHeader('🌐 The League at a Glance')}
      <div id="league-glance-feed">${renderLeagueGlance()}</div>
    </div>
  `;
}

// Real league-wide headlines — NOT one slot per editor. Each headline is
// its own real signal (biggest Elo mover, hardest schedule, real GOTW,
// static model stat), and only a couple of them get an editor's name woven
// in as an aside pointing to their magazine, the way a real news digest
// might reference a columnist's take — not every item needs one. Always
// non-empty: each headline prefers a live computed signal and falls back to
// an honest "still loading" line if that source isn't ready yet.
function renderLeagueGlance() {
  const items = [];

  const riser = (ELO_MOVERS_CACHE || []).filter(m => m.delta > 0).sort((a, b) => b.delta - a.delta)[0];
  items.push({
    headline: '⚡ Elo Shockwave',
    body: riser
      ? `${NFL_TEAMS[riser.team].name} posted the real biggest Elo jump of the week, gaining ${riser.delta} points off their last result.`
      : `Real Elo movement data is still loading for this week's slate.`,
  });

  const faller = (ELO_MOVERS_CACHE || []).filter(m => m.delta < 0).sort((a, b) => a.delta - b.delta)[0];
  items.push({
    headline: '📉 Sinking Fast',
    body: faller
      ? `${NFL_TEAMS[faller.team].name} took the real biggest Elo hit of anyone this week, dropping ${Math.abs(faller.delta)} points — and Frank Holloway, editor of "Flag on the League", has been flagging exactly this kind of real collapse in his weekly strength breakdowns. Check his magazine for his interview, with our star reporter, John Muller!`
      : `Real Elo movement data is still loading for this week's slate.`,
    mag: faller ? 'flag-on-the-league' : null,
  });

  const hardest = SCHEDULE_STRENGTH_REPORT && SCHEDULE_STRENGTH_REPORT.hardest;
  items.push({
    headline: '🥊 The Gauntlet',
    body: hardest
      ? `${NFL_TEAMS[hardest.team].name} are staring down the real toughest schedule of any team in the league this season — Carson Bell's Postseason Post has the full real playoff-DNA angle on whether they can survive it and make it to the playoffs. Max Webb has published a dissent — check "Fourth & Analytics" for more.`
      : `Real schedule-strength data is still being crunched across the league.`,
    mag: hardest ? 'fourth-analytics' : null,
  });

  items.push({
    headline: '🏈 This Week\'s Marquee',
    body: LIVE_GOTW
      ? `${LIVE_GOTW.away} @ ${LIVE_GOTW.home} headlines the real slate this week${LIVE_GOTW_REASON ? ` — ${LIVE_GOTW_REASON.toLowerCase().replace(/\.$/, '')}` : ''}.`
      : `The real Game of the Week hasn't been set yet — check back once the slate is live.`,
    gameId: LIVE_GOTW ? LIVE_GOTW.id : null,
  });

  items.push({
    headline: '📊 By the Numbers',
    body: `The real live model's backtested accuracy sits at ${REAL_STATS.modelAccuracy}%, against a ${REAL_STATS.vegasAccuracy}% Vegas-favorite baseline across ${REAL_STATS.vegasSampleSize.toLocaleString()} historical games.`,
  });

  return `
    <div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
      ${items.map(i => {
        const clickable = i.mag || i.gameId;
        const onclick = i.mag ? `navigateToMagazine('${i.mag}')` : i.gameId ? `navigateToGame('${i.gameId}')` : '';
        return `
          <div class="card league-glance-card${clickable ? ' league-glance-clickable' : ''}" style="padding:12px 16px${clickable ? ';cursor:pointer' : ''}" ${clickable ? `onclick="${onclick}"` : ''}>
            <div style="font-family:'Manrope',sans-serif;font-size:13px;font-weight:800;margin-bottom:4px">${i.headline}</div>
            <div style="font-size:13px;color:var(--text)">${i.body}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function navigateToMagazine(id) {
  const pageId = 'mag-' + id;
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  state.page = pageId;
  const el = document.getElementById('page-' + pageId);
  if (el) el.classList.add('active');
  renderMagazinePage(id);
}

// ── MAGAZINE CONTENT ─────────────────────────────────────────────────────────

// === MAGAZINE LIVE DATA ===
const MAG_LIVE_DATA = {};

// Real historical facts (not derivable from the live model — Super Bowl LX
// already happened) plus real backtested numbers, computed once against the
// actual dataset rather than invented:
//   - Model CV win accuracy: 60.5% (backend/models/train.py training run)
//   - Model spread MAE: 11.0 pts, total MAE: 11.2 pts (same training run)
//   - Vegas favorite win rate: 66.2% (2015-2025, 2,895 games w/ spread_line)
const REAL_STATS = {
  modelAccuracy: 60.5,
  spreadMAE: 11.0,
  totalMAE: 11.2,
  vegasAccuracy: 66.2,
  vegasSampleSize: 2895,
};

const SUPER_BOWL_LX = {
  winner: 'SEA', loser: 'NE', score: '29-13', date: 'Feb 8, 2026',
  winnerPath: 'Bye (1-seed) → beat SF 41-6 (Divisional) → beat LA 31-27 (NFC Championship)',
  loserPath: 'Beat LAC 16-3 (Wild Card) → beat HOU 28-16 (Divisional) → beat DEN 10-7 (AFC Championship)',
};

const TRIVIA_BANK = [
  { q: 'Which team has won the most Super Bowls?', a: 'The Pittsburgh Steelers and New England Patriots are tied at 6 each.' },
  { q: 'Who holds the NFL record for most career passing yards?', a: 'Tom Brady, with over 89,000 career passing yards.' },
  { q: 'What is the largest margin of victory in Super Bowl history?', a: 'San Francisco 49ers 55, Denver Broncos 10 — Super Bowl XXIV, a 45-point margin.' },
  { q: 'Which team went 0-16 in a full 16-game regular season?', a: 'The 2008 Detroit Lions.' },
  { q: 'Who is the only player to win Super Bowl MVP on both offense and defense... trick question?', a: "Nobody has — it's never happened. Most MVPs are QBs; only a handful of defensive players have ever won it at all." },
  { q: 'What is the fastest a player has ever run the 40-yard dash at the NFL Combine?', a: "4.22 seconds, run by Xavier Worthy in 2024." },
  { q: 'Which quarterback has thrown the most career touchdown passes?', a: 'Tom Brady, with 649.' },
  { q: 'How many teams make the playoffs each season under the current format?', a: '14 — seven from each conference.' },
];

async function fetchPollResults(pollId, options) {
  return apiFetch(`/polls/${pollId}?options=${options.join(',')}`);
}
async function voteInPoll(pollId, option, options) {
  return apiPost(`/polls/${pollId}/vote`, { option, options });
}

async function loadMagazineData(id) {
  if (MAG_LIVE_DATA[id]) return MAG_LIVE_DATA[id];
  let data;
  if (id === 'gridiron-times') data = await loadGridironTimesData();
  else if (id === 'fourth-analytics') data = await loadFourthAnalyticsData();
  else if (id === 'postseason-post') data = await loadPostseasonPostData();
  else if (id === 'end-zone-entertainer') data = await loadEndZoneEntertainerData();
  else if (id === 'flag-on-the-league') data = await loadFlagOnLeagueData();
  else data = {};
  MAG_LIVE_DATA[id] = data;
  return data;
}

// ── Gridiron Times (Rex) ──────────────────────────────────────────────────
async function loadGridironTimesData() {
  const [rankings, injuries] = await Promise.all([
    apiFetch('/power-rankings'),
    apiFetch('/injuries'),
  ]);
  return {
    rankings: rankings || [],
    injuries: (injuries || []).slice(0, 6),
  };
}

function rexRankingLine(t) {
  const pd = t.point_diff;
  const pdText = pd >= 0 ? `+${pd}` : `${pd}`;
  if (t.rank <= 3) return `${t.record}, ${pdText} point differential. One of the three best teams in the league right now by our numbers, and nothing on tape argues otherwise.`;
  if (pd > 50) return `${t.record}. A ${pdText} point differential this strong means they've outplayed their record — teams that dominant on paper tend to catch up to their true level eventually.`;
  if (pd < -20) return `${t.record}. The record is flattering them — a ${pdText} point differential this poor at their current Elo means some close results have gone their way.`;
  return `${t.record}, ${pdText} point differential. Solid, unremarkable, exactly where the numbers say they belong this week.`;
}

function slateReasoning(g) {
  const p = g.prediction;
  const eloDiff = Math.abs((p.homeElo || 1500) - (p.awayElo || 1500));
  if (p.tier === 'Lock' || p.tier === 'Strong Pick') return `The gap here is real — a ${Math.round(eloDiff)}-point Elo difference, and it shows across the board, not just in one factor.`;
  if (p.tier === 'Toss-Up') return `Closest call on the slate this week — a ${Math.round(eloDiff)}-point Elo gap is nothing. Could go either way and nobody should be shocked.`;
  return `Leans one way but not by much — a ${Math.round(eloDiff)}-point Elo edge, worth watching if the underdog gets an early break.`;
}

function buildFullSlateBreakdown() {
  const upcoming = LIVE_GAMES.filter(g => g.status === 'upcoming');
  if (!upcoming.length) return `<div class="gt-narrative" style="color:var(--text-muted)">No real slate loaded yet — check back once games are live.</div>`;
  return upcoming.map(g => {
    const pick = NFL_TEAMS[g.prediction.pick];
    return `
      <div class="gt-storyline">
        <span class="gt-storyline-icon">🏈</span>
        <div class="gt-storyline-text"><strong>${g.away} @ ${g.home}:</strong> Rex likes ${pick.name} (${g.prediction.confidence}%, ${g.prediction.tier}). ${slateReasoning(g)}</div>
      </div>
    `;
  }).join('');
}

function buildBoldPredictions() {
  const upcoming = LIVE_GAMES.filter(g => g.status === 'upcoming');
  if (!upcoming.length) return `<div class="gt-narrative" style="color:var(--text-muted)">No real slate loaded yet — check back once games are live.</div>`;
  const upsets = upcoming.filter(g => {
    const p = g.prediction;
    if (p.homeElo == null || p.awayElo == null) return false;
    return (p.pick === g.home && p.homeElo < p.awayElo) || (p.pick === g.away && p.awayElo < p.homeElo);
  });
  if (!upsets.length) return `<div class="gt-narrative" style="color:var(--text-muted)">No real upset signals on this week's slate — the model is siding with the Elo favorite straight down the board. No bold calls to make.</div>`;
  return upsets.map(g => {
    const pick = NFL_TEAMS[g.prediction.pick];
    const favoriteAbbr = g.prediction.pick === g.home ? g.away : g.home;
    const favorite = NFL_TEAMS[favoriteAbbr];
    return `
      <div class="gt-contrarian" style="margin-bottom:14px">
        <div class="gt-contrarian-team">${pick.name} over ${favorite.name}</div>
        <div class="gt-contrarian-desc">Real Elo says ${favorite.name} should win this one. The model disagrees anyway, at ${g.prediction.confidence}% — same logic behind the dashboard's Upset Alerts, applied here as Rex's bold call for the week.</div>
      </div>
    `;
  }).join('');
}

function buildGridironTimesContent(data) {
  const rankings = data.rankings;
  const gotwLine = LIVE_GOTW
    ? `This week's marquee matchup is ${LIVE_GOTW.away} at ${LIVE_GOTW.home}${LIVE_GOTW_REASON ? ' — ' + LIVE_GOTW_REASON.toLowerCase() : ''}.`
    : `The real slate for this week hasn't loaded yet — check back once games are live.`;

  const trivia = [...TRIVIA_BANK].sort(() => 0.5 - Math.random()).slice(0, 3);

  return `
    <div class="gt-section">
      <div class="gt-section-label">📰 The Week Ahead</div>
      <div class="gt-narrative">${gotwLine} The rankings below are pulled straight from the live model — same Elo ratings driving every prediction in this app, not a separate opinion.</div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🏆 Full Power Rankings</div>
      ${rankings.map(t => `
        <div class="gt-pr-row" style="margin-bottom:10px">
          <div class="gt-pr-rank ${t.rank===1?'gold':t.rank===2?'silver':t.rank===3?'bronze':''}" style="font-size:14px;min-width:32px">${t.rank}</div>
          <div style="flex:1">
            <div class="gt-pr-team">${NFL_TEAMS[t.team]?.name || t.team} <span style="color:var(--text-muted);font-weight:400;font-size:11px">(Elo ${t.elo})</span></div>
            <div class="gt-pr-take">${rexRankingLine(t)}</div>
          </div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🏥 Injury Report</div>
      ${data.injuries.length ? data.injuries.map(inj => `
        <div class="gt-storyline">
          <span class="injury-dot dot-${inj.status.toLowerCase()}"></span>
          <div class="gt-storyline-text"><strong>${inj.player}</strong> (${inj.pos}, ${NFL_TEAMS[inj.team]?.name || inj.team}) — ${inj.status}</div>
        </div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No graded injury designations for the current week yet.</div>`}
    </div>
    <div class="gt-section" id="gt-trivia-section">
      <div class="gt-section-label">🧠 Trivia Break</div>
      <div class="gt-narrative" style="margin-bottom:8px;color:var(--text-muted)">Three real questions. Click one to reveal the answer.</div>
      ${trivia.map((t, i) => `
        <div class="gt-trivia-card" style="margin-bottom:8px;padding:10px 14px;border:1px solid var(--border);border-radius:8px;cursor:pointer" onclick="revealTrivia(${i})">
          <div style="font-size:13px;font-weight:600">${t.q}</div>
          <div id="trivia-answer-${i}" style="display:none;font-size:12px;color:var(--text-muted);margin-top:6px">${t.a}</div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">📺 Full Slate Breakdown</div>
      ${buildFullSlateBreakdown()}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🎲 Bold Predictions</div>
      ${buildBoldPredictions()}
    </div>
  `;
}

function revealTrivia(i) {
  const el = document.getElementById(`trivia-answer-${i}`);
  if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none';
}

// ── Fourth & Analytics (Max) ──────────────────────────────────────────────
async function loadFourthAnalyticsData() {
  const [coaches, cvResults, weights] = await Promise.all([
    apiFetch('/coaches'),
    apiFetch('/model/cv-results'),
    apiFetch('/model/weights'),
  ]);
  let gotwPred = null;
  if (LIVE_GOTW) gotwPred = await apiFetch(`/predict/${LIVE_GOTW.home}/${LIVE_GOTW.away}`);

  const upcoming = LIVE_GAMES.filter(g => g.status === 'upcoming');
  const slateFactors = await Promise.all(upcoming.map(async g => {
    const pred = await apiFetch(`/predict/${g.home}/${g.away}`);
    return { away: g.away, home: g.home, topFactor: pred?.top_factors?.[0] || null };
  }));

  return { coaches: (coaches || []).slice(0, 8), gotwPred, cvResults, weights, slateFactors };
}

const MODEL_WEIGHT_EXPLAINERS = {
  elo: 'Overall team-strength rating, updated after every real result based on who won and how strong the opponent was.',
  recent_form: "How a team has actually played — last-4-games win rate and point differential, plus season-to-date.",
  h2h: 'Real head-to-head history between these two specific teams.',
  coaching_situational: "Coach career win rate, playoff experience, home-field edge, and rest days.",
  position_strengths: 'Real percentile-ranked offense, defense, coaching, and momentum scores relative to the rest of the league.',
};

function buildFourthAnalyticsContent(data) {
  const factorsHtml = data.gotwPred?.top_factors?.length ? data.gotwPred.top_factors.slice(0, 5).map(f => `
    <div class="gt-storyline">
      <span class="gt-storyline-icon">📈</span>
      <div class="gt-storyline-text"><strong>${f.feature.replace(/_/g, ' ')}</strong> — relative impact ${f.impact.toFixed(2)}</div>
    </div>
  `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No graded matchup loaded yet to break down.</div>`;

  return `
    <div class="gt-section">
      <div class="gt-section-label">📰 Model vs. Market</div>
      <div class="gt-narrative">This model's backtested win accuracy is <strong>${REAL_STATS.modelAccuracy}%</strong>. Just picking the Vegas favorite every time — no model required — hits <strong>${REAL_STATS.vegasAccuracy}%</strong> across ${REAL_STATS.vegasSampleSize.toLocaleString()} games from 2015-2025. Max is not going to pretend that comparison flatters us. The spread model's mean absolute error is ${REAL_STATS.spreadMAE} points; the total model's is ${REAL_STATS.totalMAE}. These numbers are recomputed from the actual trained model and the actual historical betting lines — not estimated.</div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🏆 Coach Records — Ranked by Career Win %</div>
      ${data.coaches.map(c => `
        <div class="gt-pr-row" style="margin-bottom:8px">
          <div class="gt-pr-rank" style="font-size:13px;min-width:52px">${(c.win_pct*100).toFixed(1)}%</div>
          <div style="flex:1">
            <div class="gt-pr-team">${c.coach} <span style="color:var(--text-muted);font-weight:400;font-size:11px">(${NFL_TEAMS[c.team]?.name || c.team})</span></div>
            <div class="gt-pr-take">${c.wins}-${c.losses}${c.ties ? '-' + c.ties : ''} this season, ${c.games} games.</div>
          </div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🔍 What's Actually Driving This Week's Marquee Prediction</div>
      ${LIVE_GOTW ? `<div class="gt-narrative" style="margin-bottom:8px">${LIVE_GOTW.away} @ ${LIVE_GOTW.home} — feature importances from the live model, ranked by relative weight:</div>` : ''}
      ${factorsHtml}
    </div>
    <div class="gt-section" id="beat-model-section">
      <div class="gt-section-label">🎯 Beat the Model</div>
      <div class="gt-narrative" style="margin-bottom:10px">Guess ${LIVE_GOTW ? LIVE_GOTW.home : 'the home team'}'s real win probability before you see it. Closer guesses score better.</div>
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">
        <input type="range" class="sim-slider" min="0" max="100" value="50" id="beat-model-slider"
          style="flex:1;--team-color:#4A90D9;--pct:50%"
          oninput="document.getElementById('beat-model-val').textContent=this.value+'%'; this.style.setProperty('--pct', this.value + '%')">
        <span id="beat-model-val" style="font-weight:700;min-width:44px">50%</span>
      </div>
      <button class="mag-subscribe-btn" style="--mag-accent:#4A90D9" onclick="revealBeatModel()">Reveal the model's number</button>
      <div id="beat-model-result" style="margin-top:10px;font-size:13px"></div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">📊 What's Driving Every Game This Week</div>
      ${data.slateFactors.length ? data.slateFactors.map(s => `
        <div class="gt-storyline">
          <span class="gt-storyline-icon">📈</span>
          <div class="gt-storyline-text"><strong>${s.away} @ ${s.home}:</strong> ${s.topFactor ? `top driver is ${s.topFactor.feature.replace(/_/g, ' ')} (impact ${s.topFactor.impact.toFixed(2)})` : 'no graded prediction available'}</div>
        </div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No real slate loaded yet.</div>`}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">📉 Model Accuracy — Real 5-Fold Cross-Validation</div>
      ${data.cvResults ? `
        <div class="gt-narrative" style="margin-bottom:10px">Mean win accuracy across 5 real time-series folds: <strong>${(data.cvResults.mean_win_accuracy*100).toFixed(1)}%</strong> (±${(data.cvResults.std_win_accuracy*100).toFixed(1)}). Each fold trains on earlier seasons and validates on a later, unseen stretch — this is the honest "how stable is this across different periods" view, not one cherry-picked number.</div>
        ${data.cvResults.folds.map(f => `
          <div class="gt-pr-row" style="margin-bottom:6px">
            <div class="gt-pr-rank" style="font-size:12px;min-width:90px">${f.validation_seasons}</div>
            <div style="flex:1">
              <div class="gt-pr-take">Win accuracy ${(f.win_accuracy*100).toFixed(1)}% · spread MAE ${f.spread_mae} pts · total MAE ${f.total_mae} pts</div>
            </div>
          </div>
        `).join('')}
      ` : `<div class="gt-narrative" style="color:var(--text-muted)">No CV results available — run the training script to generate them.</div>`}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">⚙️ How the Model Weights Actually Work</div>
      <div class="gt-narrative" style="margin-bottom:10px">Five factor groups feed every prediction. Each has a real multiplier, adjustable from Settings — the real trained default is different for each factor, not a flat 1.0x. Here's what each one actually measures, current value vs. default:</div>
      ${data.weights ? Object.entries(MODEL_WEIGHT_EXPLAINERS).map(([key, desc]) => {
        const cur = (data.weights.weights[key] ?? 1).toFixed(1);
        const def = data.weights.defaults ? data.weights.defaults[key].toFixed(1) : null;
        return `
        <div class="gt-storyline">
          <span class="gt-storyline-icon">⚙️</span>
          <div class="gt-storyline-text"><strong>${FACTOR_GROUP_LABELS[key] || key}</strong> (currently ${cur}x${def ? ` · real default ${def}x` : ''}) — ${desc}</div>
        </div>
      `;
      }).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No live weights loaded.</div>`}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🗣️ Max's Dissent</div>
      ${buildMaxDissent()}
    </div>
  `;
}

// Backs up the Dashboard's "The Gauntlet" headline, which promises "Max Webb
// has published a dissent" against Carson Bell's toughest-schedule framing.
// Grounded in the same real SCHEDULE_STRENGTH_REPORT.hardest team, arguing
// from what the model actually does with opponent strength (elo_diff is
// already a real, weighted factor group) rather than inventing new numbers.
function buildMaxDissent() {
  const hardest = SCHEDULE_STRENGTH_REPORT && SCHEDULE_STRENGTH_REPORT.hardest;
  if (!hardest) {
    return `<div class="gt-narrative" style="color:var(--text-muted)">Real schedule-strength data isn't loaded yet — check back once it's crunched.</div>`;
  }
  const team = NFL_TEAMS[hardest.team];
  return `
    <div class="gt-narrative">Carson's real number checks out — ${team.name} carry the highest average real opponent Elo (${hardest.avgOppElo}) of any team's slate this season, with a real record of ${hardest.record}. Where Max disagrees: this isn't some hidden factor the model is missing and needs to "survive." Opponent strength is already a real, weighted input to every single prediction this model makes — that's what elo_diff measures, fold after fold, game after game. That ${hardest.record} record isn't a team quietly underrated by a tough slate. It's the honest output of a model that already knew the slate was tough before a snap was played.</div>
  `;
}

function revealBeatModel() {
  const guess = parseInt(document.getElementById('beat-model-slider').value, 10);
  const data = MAG_LIVE_DATA['fourth-analytics'];
  const resultEl = document.getElementById('beat-model-result');
  if (!data?.gotwPred) { resultEl.textContent = 'No live prediction loaded for this matchup yet.'; return; }
  const real = Math.round(data.gotwPred.home_win_prob * 100);
  const diff = Math.abs(guess - real);
  const verdict = diff <= 3 ? 'Excellent — nearly exact.' : diff <= 8 ? 'Solid guess.' : diff <= 15 ? 'Not bad.' : 'Wide of the mark.';
  resultEl.innerHTML = `The model's real number: <strong>${real}%</strong>. Your guess: <strong>${guess}%</strong>. Off by ${diff} points. ${verdict}`;
}

// ── The Postseason Post (Carson) ──────────────────────────────────────────
async function loadPostseasonPostData() {
  const [dna, superBowls] = await Promise.all([
    apiFetch('/playoff-dna'),
    apiFetch('/super-bowls?count=8'),
  ]);
  return { dna: dna || [], superBowls: superBowls || [] };
}

function buildConferenceSection(dna, conference) {
  const teams = dna
    .filter(t => NFL_TEAMS[t.team]?.conference === conference)
    .sort((a, b) => b.dna_score - a.dna_score);
  return teams.map((t, i) => {
    const seed = i + 1;
    const inPlayoffs = seed <= 7;
    return `
      <div class="gt-pr-row" style="margin-bottom:8px;${inPlayoffs ? '' : 'opacity:0.7'}">
        <div class="gt-pr-rank ${seed===1?'gold':''}" style="font-size:13px;min-width:32px">${seed}</div>
        <div style="flex:1">
          <div class="gt-pr-team">${NFL_TEAMS[t.team]?.name || t.team} ${inPlayoffs ? '' : '<span style="color:var(--text-muted);font-weight:400;font-size:11px">(outside the cutoff)</span>'}</div>
          <div class="gt-pr-take">${t.record}, DNA score ${t.dna_score}</div>
        </div>
      </div>
    `;
  }).join('');
}

function buildPathToPlayoffs(dna) {
  if (!state.favoriteTeam) return `<div class="gt-narrative" style="color:var(--text-muted)">Set a favorite team in Settings to get a real breakdown of their playoff path.</div>`;
  const team = NFL_TEAMS[state.favoriteTeam];
  const conference = team?.conference;
  const confTeams = dna.filter(t => NFL_TEAMS[t.team]?.conference === conference).sort((a, b) => b.dna_score - a.dna_score);
  const idx = confTeams.findIndex(t => t.team === state.favoriteTeam);
  if (idx === -1) return `<div class="gt-narrative" style="color:var(--text-muted)">No real data for ${team?.name || state.favoriteTeam} yet.</div>`;
  const seed = idx + 1;
  const teamData = confTeams[idx];
  if (seed <= 7) {
    const cutoffTeam = confTeams[6];
    const cushion = teamData.dna_score - cutoffTeam.dna_score;
    return `<div class="gt-narrative">${team.name} are the real #${seed} seed in the ${conference} right now (DNA score ${teamData.dna_score}). They're in, with a ${cushion.toFixed(1)}-point real cushion over the #7 cutoff line (${NFL_TEAMS[cutoffTeam.team]?.name || cutoffTeam.team}).</div>`;
  }
  const cutoffTeam = confTeams[6];
  const gap = cutoffTeam.dna_score - teamData.dna_score;
  return `<div class="gt-narrative">${team.name} sit at real #${seed} in the ${conference} (DNA score ${teamData.dna_score}) — outside the playoff cutoff. They're ${gap.toFixed(1)} real DNA points behind ${NFL_TEAMS[cutoffTeam.team]?.name || cutoffTeam.team} at #7. Closing that gap means real improvement in point differential and close-game execution, not just better luck.</div>`;
}

function buildPostseasonPostContent(data) {
  const top12 = data.dna.slice(0, 12);
  const pollOptions = top12.slice(0, 8).map(t => t.team);

  return `
    <div class="gt-section">
      <div class="gt-section-label">📰 Super Bowl LX — What Actually Happened</div>
      <div class="gt-narrative">${NFL_TEAMS[SUPER_BOWL_LX.winner]?.name || SUPER_BOWL_LX.winner} beat ${NFL_TEAMS[SUPER_BOWL_LX.loser]?.name || SUPER_BOWL_LX.loser} ${SUPER_BOWL_LX.score} on ${SUPER_BOWL_LX.date}.</div>
      <div class="gt-storyline"><span class="gt-storyline-icon">🏆</span><div class="gt-storyline-text"><strong>${SUPER_BOWL_LX.winner}'s path:</strong> ${SUPER_BOWL_LX.winnerPath}</div></div>
      <div class="gt-storyline"><span class="gt-storyline-icon">🥈</span><div class="gt-storyline-text"><strong>${SUPER_BOWL_LX.loser}'s path:</strong> ${SUPER_BOWL_LX.loserPath}</div></div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🔭 Playoff DNA — Ranked Watchlist</div>
      <div class="gt-narrative" style="margin-bottom:10px;color:var(--text-muted)">Ranked by a composite of real Elo, point differential, and close-game record — the profile that has actually preceded playoff-caliber teams, not vibes.</div>
      ${top12.map(t => `
        <div class="gt-pr-row" style="margin-bottom:10px">
          <div class="gt-pr-rank" style="font-size:14px;min-width:32px">${t.rank}</div>
          <div style="flex:1">
            <div class="gt-pr-team">${NFL_TEAMS[t.team]?.name || t.team} <span style="color:var(--text-muted);font-weight:400;font-size:11px">(DNA score ${t.dna_score})</span></div>
            <div class="gt-pr-take">${t.record}, ${t.point_diff >= 0 ? '+' : ''}${t.point_diff} point differential, ${t.close_game_record} in one-score games${t.close_game_pct != null ? ` (${t.close_game_pct}%)` : ''}.</div>
          </div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section" id="playoff-poll-section">
      <div class="gt-section-label">🗳 Reader Playoff Picks</div>
      <div class="gt-narrative" style="margin-bottom:10px">Pick the team from the list above you think has the strongest real case for a deep playoff run this year.</div>
      <div id="playoff-poll-buttons" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        ${pollOptions.map(t => `<button class="filter-btn" onclick="voteInPlayoffPoll('${t}', ${JSON.stringify(pollOptions).replace(/"/g, '&quot;')})">${t}</button>`).join('')}
      </div>
      <div id="playoff-poll-results" style="font-size:12px;color:var(--text-muted)"></div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🏈 AFC — Full Conference</div>
      ${buildConferenceSection(data.dna, 'AFC')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🏈 NFC — Full Conference</div>
      ${buildConferenceSection(data.dna, 'NFC')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🛤 Your Team's Real Path to the Playoffs</div>
      ${buildPathToPlayoffs(data.dna)}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">📚 Super Bowl Archive</div>
      ${data.superBowls.length ? data.superBowls.map((sb, i) => `
        <div class="gt-storyline" style="--i:${i}">
          <span class="gt-storyline-icon" style="font-size:11px;font-weight:700;color:var(--text-muted);min-width:70px">SB ${sb.numeral}</span>
          <div class="gt-storyline-text"><strong>${NFL_TEAMS[sb.winner]?.name || sb.winner} ${sb.score.split('-')[0]}, ${NFL_TEAMS[sb.loser]?.name || sb.loser} ${sb.score.split('-')[1]}</strong> — ${sb.margin <= 3 ? 'decided in the final minutes, one of the closest finishes on record.' : sb.margin >= 20 ? 'a real blowout — one of the most lopsided results in recent memory.' : 'a real, competitive finish.'}</div>
        </div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No archive data loaded yet.</div>`}
    </div>
  `;
}

async function voteInPlayoffPoll(team, options) {
  const results = await voteInPoll('playoff-picks', team, options);
  renderPlayoffPollResults(results);
}

async function renderPlayoffPollResults(results) {
  const el = document.getElementById('playoff-poll-results');
  if (!el || !results) return;
  const sorted = Object.entries(results.percentages).sort((a, b) => b[1] - a[1]);
  el.innerHTML = `${results.total} vote${results.total===1?'':'s'} so far: ` +
    sorted.filter(([, pct]) => pct > 0).map(([team, pct]) => `${team} ${pct}%`).join(' · ');
}

// ── The End Zone Entertainer (James) ──────────────────────────────────────
async function loadEndZoneEntertainerData() {
  if (!LIVE_GOTW) return { venue: null };
  const venue = await apiFetch(`/venue-conditions?team=${LIVE_GOTW.home}&week=1`);
  return { venue };
}

function jamesRecommendation(venue) {
  if (!venue || venue.sample_size === 0) {
    if (venue?.venue_type && venue.venue_type !== 'outdoors') {
      return `${venue.stadium} is a ${venue.venue_type} — climate's not a variable here, so cook for the crowd, not the weather.`;
    }
    return `No real historical weather sample for this venue yet — playing it safe with something that works in any conditions.`;
  }
  if (venue.avg_temp < 45) return `${venue.stadium} has historically run cold this time of year (avg ${venue.avg_temp}°F, ${venue.avg_wind} mph wind). Lean on the chili and the pork shoulder below — both actually improve sitting out in the cold.`;
  if (venue.avg_temp > 75) return `${venue.stadium} runs warm early in the season (avg ${venue.avg_temp}°F). Lean on the tacos and the no-cook dip — nobody wants a heavy hot dish in that heat.`;
  return `${venue.stadium}'s conditions are genuinely mild this time of year (avg ${venue.avg_temp}°F, ${venue.avg_wind} mph wind) — good weather for the whole lineup below.`;
}

const JAMES_RECIPES = [
  {
    tag: 'No-Cook · Quick', name: '5-Minute Loaded Layer Dip', servings: '8-10', spice: 'Mild',
    ingredients: ['1 can (16oz) refried beans', '1 cup sour cream', '1 cup guacamole', '1 cup pico de gallo, well drained', '1.5 cups shredded Mexican-blend cheese', '1/4 cup sliced black olives', '2 green onions, sliced', 'Tortilla chips, for serving'],
    steps: ['Spread refried beans in an even layer across a wide serving dish.', 'Spread sour cream over the beans.', 'Layer guacamole, then the well-drained pico de gallo.', 'Top with shredded cheese, olives, and green onions.', 'Serve immediately with tortilla chips — drain the pico well or it waters down by halftime.'],
  },
  {
    tag: 'Classic', name: 'Stadium Beef Chili', servings: '8-10', spice: 'Medium-bold',
    ingredients: ['2 lbs ground beef', '1 lb spicy Italian sausage, casings removed', '1 large onion, diced', '4 cloves garlic, minced', '2 cans (15oz) kidney beans, drained', '2 cans (15oz) black beans, drained', '2 cans (14.5oz) fire-roasted diced tomatoes', '1 can (6oz) tomato paste', '2 cups beef broth', '3 tbsp chili powder', '1.5 tbsp cumin', '1 tsp smoked paprika', '1/2 tsp cayenne (optional)', 'Salt and pepper to taste'],
    steps: ['Brown beef and sausage in a large pot over medium-high heat; drain excess fat.', 'Add onion and garlic, cook until softened, about 5 minutes.', 'Stir in chili powder, cumin, and paprika; toast 1 minute until fragrant.', 'Add tomatoes, tomato paste, broth, and beans.', 'Simmer uncovered 1.5-2 hours, stirring occasionally, until thickened.', 'Season with salt, pepper, and cayenne to taste.', 'Serve with shredded cheddar, sour cream, diced onion, and cornbread.'],
  },
  {
    tag: 'Elevated', name: 'Dry-Rubbed Smoked Pork Shoulder', servings: '10-12', spice: 'Mild, smoky',
    ingredients: ['1 bone-in pork shoulder (7-8 lbs)', '1/4 cup brown sugar', '2 tbsp paprika', '1 tbsp kosher salt', '1 tbsp black pepper', '1 tbsp garlic powder', '1 tbsp onion powder', '1 tsp cayenne (optional)', 'Hickory or apple wood chips'],
    steps: ['Pat the pork shoulder dry. Mix the rub and coat the pork generously on all sides.', 'Wrap and refrigerate overnight (at least 8 hours).', 'Bring smoker to 225°F, adding wood chips per manufacturer instructions.', 'Smoke at 225°F, about 1-1.5 hours per pound, until internal temp hits 195-203°F.', 'Wrap in foil and rest at least 30 minutes before shredding.', 'Shred with two forks, discarding excess fat. Serve on buns with barbecue sauce on the side.'],
  },
  {
    tag: 'Vegetarian', name: 'Charred Corn & Black Bean Tacos', servings: '8 (~16 tacos)', spice: 'Adjustable, can run spicy',
    ingredients: ['4 cups corn kernels (fresh or thawed frozen)', '2 cans (15oz) black beans, drained and rinsed', '1 red onion, diced', '2 jalapeños, diced (seeds removed for less heat)', 'Juice of 3 limes', '1/2 cup chopped cilantro', '1 cup crumbled cotija cheese', '16 small corn tortillas', 'Lime crema: 1/2 cup sour cream + 1 tbsp lime juice + pinch salt'],
    steps: ['Heat a dry cast-iron skillet very hot. Char the corn in batches, tossing occasionally, 5-7 minutes.', 'In the same pan, warm the black beans with a pinch of cumin and salt, 3-4 minutes.', 'Combine charred corn, warmed beans, red onion, jalapeño, lime juice, and cilantro.', 'Warm tortillas on the skillet, about 30 seconds per side.', 'Fill tortillas with the corn-bean mixture, top with cotija and a drizzle of lime crema.'],
  },
  {
    tag: 'Spicy · Quick', name: 'Buffalo Chicken Dip', servings: '8-10', spice: 'Medium',
    ingredients: ['2 cups cooked, shredded chicken', '8oz cream cheese, softened', '1/2 cup ranch dressing', '1/2 cup buffalo sauce', '1 cup shredded cheddar', '2 green onions, sliced', 'Celery sticks and tortilla chips, for serving'],
    steps: ['Preheat oven to 350°F.', 'Mix cream cheese, ranch, and buffalo sauce until smooth.', 'Fold in shredded chicken and half the cheddar.', 'Spread into a baking dish, top with remaining cheddar.', 'Bake 20-25 minutes until bubbly. Top with green onions, serve hot.'],
  },
  {
    tag: 'Build-Your-Own', name: 'Loaded Nacho Bar', servings: '10-12', spice: 'Adjustable',
    ingredients: ['2 large bags tortilla chips', '3 cups shredded cheese blend', '1 lb seasoned ground beef or shredded chicken', '1 can refried beans, warmed', 'Diced tomatoes, jalapeños, black olives', 'Sour cream, guacamole, salsa', 'Pickled red onion'],
    steps: ['Spread chips across a large sheet pan in an even layer.', 'Scatter cheese and warmed protein evenly, then bake at 375°F for 8-10 minutes until melted.', 'Set out all remaining toppings in bowls so guests build their own plate.', 'Refill the base tray as it empties rather than making one giant pile — keeps every bite loaded.'],
  },
  {
    tag: 'Sweet & Savory', name: 'Honey Garlic Wings', servings: '8-10', spice: 'Mild',
    ingredients: ['4 lbs chicken wings, split', '1/3 cup honey', '1/4 cup soy sauce', '4 cloves garlic, minced', '1 tbsp rice vinegar', '1 tsp red pepper flakes (optional)', 'Sesame seeds and sliced scallion, to finish'],
    steps: ['Bake wings at 425°F on a wire rack, 40-45 minutes, flipping once, until crispy.', 'Meanwhile simmer honey, soy sauce, garlic, and vinegar until slightly thickened, 5 minutes.', 'Toss hot wings in the glaze right before serving.', 'Finish with sesame seeds and scallion.'],
  },
  {
    tag: 'Spicy · Appetizer', name: 'Bacon-Wrapped Jalapeño Poppers', servings: '8 (24 poppers)', spice: 'Bold',
    ingredients: ['12 jalapeños, halved and seeded', '8oz cream cheese, softened', '1 cup shredded cheddar', '12 strips bacon, halved', 'Toothpicks'],
    steps: ['Preheat oven to 400°F.', 'Mix cream cheese and cheddar; fill each jalapeño half.', 'Wrap each with a half-strip of bacon, secure with a toothpick.', 'Bake on a wire rack 20-25 minutes until bacon is crisp.'],
  },
  {
    tag: 'Dessert', name: 'Chocolate Chip Skillet Cookie', servings: '10-12', spice: 'None',
    ingredients: ['1 cup unsalted butter, softened', '3/4 cup brown sugar', '3/4 cup granulated sugar', '2 eggs', '2 tsp vanilla extract', '2.5 cups flour', '1 tsp baking soda', '1 tsp salt', '2 cups chocolate chips', 'Vanilla ice cream, for serving'],
    steps: ['Preheat oven to 350°F. Cream butter and sugars until fluffy.', 'Beat in eggs and vanilla.', 'Mix in flour, baking soda, and salt, then fold in chocolate chips.', 'Press into a large cast-iron skillet, bake 25-30 minutes until golden and just set in the center.', 'Serve warm straight from the skillet, topped with ice cream.'],
  },
];

// Deterministic weekly rotation: same real week always shows the same
// subset (reproducible, not random-per-load), but different weeks cycle
// through the full bank instead of showing the same handful forever.
function weeklyRotate(bank, count, weekNum) {
  const n = bank.length;
  if (n <= count) return bank;
  const start = ((Math.max(1, weekNum) - 1) * count) % n;
  const out = [];
  for (let i = 0; i < count; i++) out.push(bank[(start + i) % n]);
  return out;
}

const JAMES_PLAYLIST = {
  'Pregame Hype': [
    { title: 'Thunderstruck', artist: 'AC/DC' },
    { title: 'Eye of the Tiger', artist: 'Survivor' },
    { title: 'Welcome to the Jungle', artist: "Guns N' Roses" },
    { title: 'All I Do Is Win (Radio Edit)', artist: 'DJ Khaled' },
    { title: 'Piano Man', artist: 'Billy Joel' },
    { title: "Song 2", artist: 'Blur' },
    { title: 'Remember the Name', artist: 'Fort Minor' },
  ],
  'In-Game Sustain': [
    { title: 'Seven Nation Army', artist: 'The White Stripes' },
    { title: 'Uptown Funk', artist: 'Mark Ronson ft. Bruno Mars' },
    { title: "Can't Stop the Feeling!", artist: 'Justin Timberlake' },
    { title: 'Happy', artist: 'Pharrell Williams' },
    { title: 'We Will Rock You', artist: 'Queen' },
    { title: 'Shut Up and Dance', artist: 'Walk the Moon' },
    { title: "Mr. Blue Sky", artist: 'Electric Light Orchestra' },
  ],
  'Postgame Celebration': [
    { title: 'We Are the Champions', artist: 'Queen' },
    { title: 'Celebration', artist: 'Kool & the Gang' },
    { title: "Don't Stop Believin'", artist: 'Journey' },
    { title: 'Mr. Brightside', artist: 'The Killers' },
    { title: 'September', artist: 'Earth, Wind & Fire' },
    { title: "I Gotta Feeling", artist: 'The Black Eyed Peas' },
    { title: 'Party in the U.S.A.', artist: 'Miley Cyrus' },
  ],
};

const JAMES_GAMES = [
  { name: 'Territory Wars', type: 'Rivalry', desc: "Split the room down the middle with tape or a rug edge — one side per team's fans, decorated in their colors. Every real score AND every mini-game win below shifts the line: the winning side's territory physically grows, the losing side's shrinks and their decor gets covered by the winning color. Fans move seats as the line moves. Bragging rights only — no forfeit, the moving boundary is the whole game." },
  { name: 'Score Prediction Pool', type: 'Prediction', desc: 'Before kickoff, everyone writes down a predicted final score on a card. Closest guess when the game ends picks the next song on the playlist for the rest of the party.' },
  { name: 'Next Play Caller', type: 'Prediction', desc: "During any break in play, guests call run or pass before the next snap. Keep a running tally on a whiteboard — most correct calls by the final whistle wins the round." },
  { name: 'Team History Trivia', type: 'Trivia', desc: "A quick round on the two teams actually playing this week — head-to-head history, past meetings, notable players. Real questions, not generic ones, since it's built off the actual matchup." },
  { name: 'League-Wide Trivia', type: 'Trivia', desc: 'General real NFL trivia for a lull in the action — same real question bank Rex uses in Gridiron Times, repurposed as a live round instead of a click-to-reveal card.' },
  { name: 'The Halftime Draft', type: 'Rivalry', desc: 'At halftime, each side "drafts" one snack item off the table to claim exclusively for their side for the second half. Adds real stakes to who reaches the dip first.' },
  { name: 'Two-Minute Warning', type: 'Party', desc: "Whenever the broadcast hits a two-minute warning (or you just call one), everyone has to finish whatever's in their cup or on their plate before play resumes. Simple, keeps the room loud." },
  { name: 'Fumble Cup', type: 'Party', desc: "Every real turnover — fumble or interception — everyone not cheering for the team that just recovered/picked it off has to take a sip. Keeps the whole room locked in during a stretch of the game that usually gets ignored." },
  { name: 'Red Zone Roulette', type: 'Prediction', desc: "The instant either team crosses into the red zone, everyone secretly writes down TD or field goal. Reveal together when the drive ends — wrong guesses pick up the next round of snacks from the kitchen." },
  { name: 'Commercial Bingo', type: 'Party', desc: 'Hand out simple bingo cards beforehand with common commercial-break tropes (celebrity cameo, car ad, food ad, a sequel-movie trailer). First to a real line during any break in play wins the last slice of whatever\'s on the table.' },
  { name: 'MVP Draft', type: 'Prediction', desc: "Before kickoff, everyone secretly drafts one player from either team as their pick for game MVP. No repeats — snake draft order if there's a tie for a popular pick. Whoever called it right gets bragging rights and the first plate at halftime." },
  { name: 'The Silent Quarter', type: 'Party', desc: "Pick one quarter in advance where the room has to watch with the sound completely off and do their own live commentary instead. Funniest real call of the quarter, voted by the room, gets to pick the next playlist song." },
];

function colorFamily(hex) {
  // Hue-based, not brightness-based — team colors are often very dark (navy,
  // maroon, midnight green), and absolute-channel thresholds misclassify
  // those as neither color since every channel is low. Hue is invariant to
  // how dark/light the color is, so it handles navy and sky blue the same.
  if (!hex) return 'classic';
  const h = hex.replace('#', '');
  const r = parseInt(h.substring(0, 2), 16) / 255, g = parseInt(h.substring(2, 4), 16) / 255, b = parseInt(h.substring(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const lightness = (max + min) / 2;

  if (d < 0.08) return lightness < 0.25 ? 'black' : 'classic'; // grayscale / near-neutral

  let hue;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  hue = hue * 60;
  if (hue < 0) hue += 360;

  if (hue < 20 || hue >= 340) return 'red';
  if (hue < 50) return 'gold';
  if (hue < 195) return 'green'; // includes teal (Eagles midnight green, Dolphins aqua, etc.)
  if (hue < 235) return 'blue'; // includes navy regardless of darkness — real blues top out ~218°, purples start ~248°
  return 'purple';
}

const COLOR_MOCKTAIL = {
  red: { name: 'Red Zone Punch', mixer: 'cranberry juice + a splash of lemon-lime soda', garnish: 'skewered raspberries' },
  blue: { name: 'Blue Line Fizz', mixer: 'blue sports drink + sparkling water', garnish: 'a blueberry skewer' },
  green: { name: 'End Zone Limeade', mixer: 'limeade + a scoop of lime sherbet', garnish: 'a lime wheel' },
  gold: { name: 'Gold Rush Cooler', mixer: 'pineapple juice + ginger ale', garnish: 'a pineapple wedge' },
  purple: { name: 'Purple Reign Spritzer', mixer: 'grape juice + sparkling water', garnish: 'frozen grapes' },
  black: { name: 'Blackout Cola Float', mixer: 'cola + a scoop of vanilla ice cream', garnish: 'a straw' },
  classic: { name: 'Home Team Cooler', mixer: 'lemonade + a splash of grenadine', garnish: 'a cherry' },
};

function buildDecorSection() {
  if (!LIVE_GOTW) return `<div class="gt-narrative" style="color:var(--text-muted)">No real Game of the Week loaded yet.</div>`;
  const home = NFL_TEAMS[LIVE_GOTW.home], away = NFL_TEAMS[LIVE_GOTW.away];
  return `
    <div style="display:flex;gap:16px;margin-bottom:12px">
      <div style="flex:1;text-align:center">
        <div style="height:40px;border-radius:6px;background:${home.primary};border:2px solid ${home.secondary}"></div>
        <div style="font-size:11px;margin-top:4px;color:var(--text-muted)">${home.name}</div>
      </div>
      <div style="flex:1;text-align:center">
        <div style="height:40px;border-radius:6px;background:${away.primary};border:2px solid ${away.secondary}"></div>
        <div style="font-size:11px;margin-top:4px;color:var(--text-muted)">${away.name}</div>
      </div>
    </div>
    <div class="gt-storyline"><span class="gt-storyline-icon">🪑</span><div class="gt-storyline-text"><strong>Tablescape:</strong> split the food table down the middle — ${home.name} colors on one half, ${away.name} on the other. Matching plates/napkins per side. Centerpiece: a bowl of team-colored candy sorted by side as the dividing line.</div></div>
    <div class="gt-storyline"><span class="gt-storyline-icon">🪧</span><div class="gt-storyline-text"><strong>Signage:</strong> a simple cardstock banner with both team abbreviations strung above the table, plus a printed sign by the door with the real matchup and kickoff time.</div></div>
    <div class="gt-storyline"><span class="gt-storyline-icon">💡</span><div class="gt-storyline-text"><strong>Lighting:</strong> string lights in each team's color run along their side of the room, meeting in the middle at the Territory Wars line. Dim the main lights once the game starts.</div></div>
    <div class="gt-storyline"><span class="gt-storyline-icon">🚩</span><div class="gt-storyline-text"><strong>Rivalry-split layout:</strong> mark the dividing line with tape or a rug edge before guests arrive — this is the literal starting boundary for Territory Wars below. Add cushions and rugs in team colors. Also add waveable penants and other team gear. If you want, add snack holders. Whatever feels cosy.</div></div>
  `;
}

function buildPartySchedule(kickoffISO) {
  if (!kickoffISO) return null;
  const kickoff = new Date(kickoffISO);
  if (isNaN(kickoff.getTime())) return null;
  const fmt = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const before = (min) => fmt(new Date(kickoff.getTime() - min * 60000));
  const after = (min) => fmt(new Date(kickoff.getTime() + min * 60000));
  return [
    { time: before(180), label: 'Grocery run and final ingredient check.' },
    { time: before(150), label: 'Start the pork shoulder (longest lead time) or get the chili simmering.' },
    { time: before(90), label: "Decor goes up — tablescape, signage, lighting, and the Territory Wars dividing line." },
    { time: before(45), label: 'Finish the quick dishes — layer dip and taco prep.' },
    { time: before(15), label: 'Guests arrive. Drinks poured, dip out first.' },
    { time: fmt(kickoff), label: 'Kickoff. Main spread goes out.' },
    { time: after(35), label: 'End of Q1 — first Territory Wars check-in based on the score so far.' },
    { time: after(90), label: 'Halftime — trivia/prediction round, Halftime Draft, mid-party territory tally. Second territory check-in' },
    { time: after(135), label: 'End of Q3 — third territory check-in.' },
    { time: after(180), label: "Final whistle. Whichever team won: their side claims the room and the postgame celebration playlist phase kicks in. The other side gets first pick of dessert as their consolation — gracious-host move either way." },
  ];
}

function buildPackList(venue) {
  const items = [];
  if (venue?.sample_size > 0 && venue.avg_temp < 45) {
    items.push('Extra blankets by the couch — real average is under 45°F, mention layering up in the invite.');
  } else if (venue?.sample_size > 0 && venue.avg_temp > 75) {
    items.push('Extra ice and keep drinks cold up front — real average runs warm this week.');
    items.push('Fans/AC running before guests arrive.');
  } else {
    items.push('Nothing weather-extreme this week — standard setup is fine.');
  }
  items.push(
    'Phone charging station — a power strip and a couple of cables somewhere visible.',
    'Extra napkins, paper towels, and a visible trash/recycling bin, emptied at halftime.',
    'A few extra folding chairs beyond your usual seating.',
    'Basic first-aid — band-aids and pain relievers somewhere known.',
    'Playlist queued and tested on the speaker before the first guest arrives.'
  );
  return items;
}

function buildEndZoneEntertainerContent(data) {
  const v = data.venue;
  const conditionsLine = v
    ? (v.sample_size > 0
        ? `Historical average for ${v.stadium} around this week, based on ${v.sample_size} real past games: <strong>${v.avg_temp}°F</strong>, wind <strong>${v.avg_wind} mph</strong>.`
        : (v.venue_type !== 'outdoors' ? `${v.stadium} is a <strong>${v.venue_type}</strong> — weather isn't a factor.` : `No historical weather sample available for this venue yet.`))
    : `No real Game of the Week loaded yet — check back once the slate is live.`;

  const schedule = LIVE_GOTW ? buildPartySchedule(LIVE_GOTW.kickoffISO) : null;
  const packList = buildPackList(v);
  const weekNum = LIVE_WEEK_NUM || 1;
  const weeklyRecipes = weeklyRotate(JAMES_RECIPES, 3, weekNum);
  const weeklyGames = weeklyRotate(JAMES_GAMES, 4, weekNum);
  const weeklyPlaylist = {};
  Object.entries(JAMES_PLAYLIST).forEach(([phase, songs]) => { weeklyPlaylist[phase] = weeklyRotate(songs, 5, weekNum); });

  let drinksHtml = `<div class="gt-narrative" style="color:var(--text-muted)">No real Game of the Week loaded yet.</div>`;
  if (LIVE_GOTW) {
    const home = NFL_TEAMS[LIVE_GOTW.home], away = NFL_TEAMS[LIVE_GOTW.away];
    let homeFamily = colorFamily(home.primary);
    let awayFamily = colorFamily(away.primary);
    // Some team pairs share the same primary family (e.g. two navy teams) —
    // fall back to the away team's secondary color so the two drinks are
    // actually distinct instead of silently rendering identical.
    if (homeFamily === awayFamily) awayFamily = colorFamily(away.secondary);
    const homeDrink = COLOR_MOCKTAIL[homeFamily];
    const awayDrink = COLOR_MOCKTAIL[awayFamily];
    drinksHtml = `
      <div class="gt-storyline"><span class="gt-storyline-icon">🥤</span><div class="gt-storyline-text"><strong>${homeDrink.name}</strong> (${home.name}) — ${homeDrink.mixer}, garnished with ${homeDrink.garnish}. Non-alcoholic.</div></div>
      <div class="gt-storyline"><span class="gt-storyline-icon">🥤</span><div class="gt-storyline-text"><strong>${awayDrink.name}</strong> (${away.name}) — ${awayDrink.mixer}, garnished with ${awayDrink.garnish}. Non-alcoholic.</div></div>
    `;
  }

  const gameAnnouncement = LIVE_GOTW ? `
    <div class="gt-section">
      <div class="gt-section-label">🏈 This Week's Party Is For</div>
      <div style="font-family:'Manrope',sans-serif;font-size:26px;font-weight:800;line-height:1.2;margin-bottom:4px">${LIVE_GOTW.away} @ ${LIVE_GOTW.home}</div>
      <div class="gt-narrative" style="color:var(--text-muted);margin-bottom:12px">${LIVE_GOTW.date}, kickoff ${LIVE_GOTW.time}${LIVE_GOTW_REASON ? ` — ${LIVE_GOTW_REASON}` : ''}. Everything below — food, playlist, decor, schedule, games — is built around this real matchup.</div>
      ${LIVE_GOTW.kickoffISO ? `<div id="eoe-countdown" class="eoe-countdown" data-kickoff="${LIVE_GOTW.kickoffISO}"></div>` : ''}
    </div>
  ` : `
    <div class="gt-section">
      <div class="gt-section-label">🏈 This Week's Party Is For</div>
      <div class="gt-narrative" style="color:var(--text-muted)">No real Game of the Week loaded yet — check back once the slate is live.</div>
    </div>
  `;

  return `
    ${gameAnnouncement}
    <div class="gt-section">
      <div class="gt-section-label">🌦 This Week's Conditions</div>
      <div class="gt-narrative">${conditionsLine}</div>
      <div class="gt-narrative">${jamesRecommendation(v)}</div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🍖 This Week's Lineup</div>
      <div class="gt-narrative" style="color:var(--text-muted);margin-bottom:10px;font-size:12px">Rotates weekly from James's full recipe bank — a different set each week.</div>
      ${weeklyRecipes.map(r => `
        <div class="gt-recipe-card" style="margin-bottom:16px;padding:12px;border:1px solid var(--border);border-radius:8px">
          <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px">
            <div style="font-family:'Manrope',sans-serif;font-size:18px;font-weight:800">${r.name}</div>
            <span class="tier-tag tier-lean">${r.tag}</span>
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin:4px 0 8px">Serves ${r.servings} · Spice: ${r.spice}</div>
          <div style="font-size:12px;font-weight:700;margin-bottom:4px">Ingredients</div>
          <ul style="font-size:12px;line-height:1.7;padding-left:18px;margin:0 0 10px;color:var(--text)">
            ${r.ingredients.map(i => `<li>${i}</li>`).join('')}
          </ul>
          <div style="font-size:12px;font-weight:700;margin-bottom:4px">Steps</div>
          <ol style="font-size:12px;line-height:1.7;padding-left:18px;margin:0;color:var(--text)">
            ${r.steps.map(s => `<li style="margin-bottom:3px">${s}</li>`).join('')}
          </ol>
        </div>
      `).join('')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🎵 The Playlist</div>
      ${Object.entries(weeklyPlaylist).map(([phase, songs]) => `
        <div style="margin-bottom:10px">
          <div style="font-size:12px;font-weight:700;color:var(--accent);margin-bottom:4px">${phase}</div>
          ${songs.map(s => `<div class="gt-storyline" style="padding:2px 0"><span class="gt-storyline-icon">🎶</span><div class="gt-storyline-text">${s.title} — ${s.artist}</div></div>`).join('')}
        </div>
      `).join('')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🎨 Decor Guide</div>
      ${buildDecorSection()}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🕰 Party Schedule</div>
      ${schedule ? schedule.map(s => `
        <div class="gt-storyline"><span class="gt-storyline-icon" style="font-size:11px;font-weight:700;color:var(--text-muted);min-width:70px">${s.time}</span><div class="gt-storyline-text">${s.label}</div></div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No real kickoff time loaded yet — check back once the slate is live.</div>`}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🎮 This Week's Games &amp; Activities</div>
      <div class="gt-narrative" style="color:var(--text-muted);margin-bottom:10px;font-size:12px">Also rotates weekly from a larger bank — new games in the mix every week.</div>
      ${weeklyGames.map(g => `
        <div class="gt-contrarian" style="margin-bottom:12px">
          <div class="gt-contrarian-team">${g.name} <span style="color:var(--text-muted);font-weight:400;font-size:11px">(${g.type})</span></div>
          <div class="gt-contrarian-desc">${g.desc}</div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🥤 Drinks — Team Colors, Non-Alcoholic</div>
      ${drinksHtml}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🎒 Pack List &amp; Hosting Essentials</div>
      ${packList.map(i => `<div class="gt-storyline"><span class="gt-storyline-icon">✔️</span><div class="gt-storyline-text">${i}</div></div>`).join('')}
    </div>
    <div class="gt-section" id="recipe-poll-section">
      <div class="gt-section-label">🗳 What Do Readers Actually Want</div>
      <div class="gt-narrative" style="margin-bottom:10px">Vote for your go-to tailgate flavor profile — real results, updated live as people vote.</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        ${['Spicy', 'Smoky', 'Tangy', 'Classic'].map(opt => `<button class="filter-btn" onclick="voteInRecipePoll('${opt}')">${opt}</button>`).join('')}
      </div>
      <div id="recipe-poll-results" style="font-size:12px;color:var(--text-muted)"></div>
    </div>
  `;
}

async function voteInRecipePoll(option) {
  const options = ['Spicy', 'Smoky', 'Tangy', 'Classic'];
  const results = await voteInPoll('recipe-pref', option, options);
  renderRecipePollResults(results);
}

function renderRecipePollResults(results) {
  const el = document.getElementById('recipe-poll-results');
  if (!el || !results) return;
  const sorted = Object.entries(results.percentages).sort((a, b) => b[1] - a[1]);
  el.innerHTML = `${results.total} vote${results.total===1?'':'s'} so far: ` +
    sorted.map(([opt, pct]) => `${opt} ${pct}%`).join(' · ');
}

// ── Flag on the League (Frank) ────────────────────────────────────────────
async function loadFlagOnLeagueData() {
  const [strengths, form] = await Promise.all([
    apiFetch('/team-strengths'),
    apiFetch('/team-form'),
  ]);
  return { strengths: strengths || [], form: form || [] };
}

function findBiggestMismatch(strengths) {
  const upcoming = LIVE_GAMES.filter(g => g.status === 'upcoming');
  if (!upcoming.length) return null;
  const byTeam = {};
  strengths.forEach(s => { byTeam[s.team] = s.scores; });
  const dims = ['offense', 'defense', 'coaching', 'momentum'];
  let best = null;
  upcoming.forEach(g => {
    const h = byTeam[g.home], a = byTeam[g.away];
    if (!h || !a) return;
    dims.forEach(dim => {
      const gap = Math.abs(h[dim] - a[dim]);
      if (!best || gap > best.gap) {
        const strongerTeam = h[dim] > a[dim] ? g.home : g.away;
        const weakerTeam = strongerTeam === g.home ? g.away : g.home;
        best = { game: g, dim, gap, strongerTeam, weakerTeam, strongerVal: Math.max(h[dim], a[dim]), weakerVal: Math.min(h[dim], a[dim]) };
      }
    });
  });
  return best;
}

// Backs up the Dashboard's "Sinking Fast" headline, which promises "his
// interview, with our star reporter, John Muller" — real Elo delta plus
// this magazine's own real team-strengths data (strongest/weakest
// dimension, percentile-ranked), not invented quotes with invented numbers.
function buildJohnMullerInterview(strengths) {
  const faller = (ELO_MOVERS_CACHE || []).filter(m => m.delta < 0).sort((a, b) => a.delta - b.delta)[0];
  if (!faller) {
    return `<div class="gt-narrative" style="color:var(--text-muted)">No real Elo movement data loaded yet — check back once this week's slate is live.</div>`;
  }
  const team = NFL_TEAMS[faller.team];
  const s = strengths.find(x => x.team === faller.team);
  return `
    <div class="gt-storyline"><span class="gt-storyline-icon">🎙️</span><div class="gt-storyline-text"><strong>John Muller:</strong> ${team.name} just posted the real biggest Elo drop of any team this week — down ${Math.abs(faller.delta)} points. What's actually going on?</div></div>
    <div class="gt-storyline"><span class="gt-storyline-icon">🚩</span><div class="gt-storyline-text"><strong>Frank Holloway:</strong> ${s ? `Look at the real numbers — their ${s.weakest} sits at the ${s.weakest_pct}th percentile league-wide. That's not bad luck, that's a real, measurable hole, and it's showing up right on schedule.` : `The Elo doesn't lie — something real is breaking down here, and I'm not done pulling the numbers apart yet.`}</div></div>
    <div class="gt-storyline"><span class="gt-storyline-icon">🎙️</span><div class="gt-storyline-text"><strong>John Muller:</strong> Any real path back for them?</div></div>
    <div class="gt-storyline"><span class="gt-storyline-icon">🚩</span><div class="gt-storyline-text"><strong>Frank Holloway:</strong> ${s ? `Their real strength is still ${s.strongest} (${s.strongest_pct}th percentile) — if that carries them, they stop the bleeding. If it doesn't, this keeps going.` : `That's what the next few real weeks of data will tell us.`}</div></div>
    <div class="gt-storyline"><span class="gt-storyline-icon">🎙️</span><div class="gt-storyline-text"><strong>John Muller:</strong> Thank you for your time, Frank!</div></div>
  `;
}

function buildFlagOnLeagueContent(data) {
  const strengths = data.strengths;
  const dims = ['offense', 'defense', 'coaching', 'momentum'];
  const leagueExtremes = dims.map(dim => {
    const sorted = [...strengths].sort((a, b) => b.scores[dim] - a.scores[dim]);
    return { dim, best: sorted[0], worst: sorted[sorted.length - 1] };
  });

  const featured = LIVE_GOTW
    ? strengths.filter(s => s.team === LIVE_GOTW.home || s.team === LIVE_GOTW.away)
    : strengths.slice(0, 2);

  const quizTeam = strengths.find(s => !featured.some(f => f.team === s.team)) || strengths[0];

  return `
    <div class="gt-section">
      <div class="gt-section-label">🚩 This Week's Investigation</div>
      <div class="gt-narrative">Every team's real percentile rank on offense, defense, coaching, and momentum — computed from actual season data, not reputation. Nobody's numbers flatter them on all four.</div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🔬 Under the Microscope${LIVE_GOTW ? ` — ${LIVE_GOTW.away} @ ${LIVE_GOTW.home}` : ''}</div>
      ${featured.map(t => `
        <div class="gt-contrarian" style="margin-bottom:14px">
          <div class="gt-contrarian-team">${NFL_TEAMS[t.team]?.name || t.team} (${t.record})</div>
          <div class="gt-contrarian-desc">Strongest: <strong>${t.strongest}</strong> (${t.strongest_pct}th percentile). Weakest: <strong>${t.weakest}</strong> (${t.weakest_pct}th percentile). ${t.weakest_pct < 30 ? `That weakness is real, not noise — bottom-third of the league.` : t.weakest_pct < 60 ? `Not a glaring hole, but it's the clearest opening a good opponent will target.` : `Even their weakest dimension is above-average league-wide — there isn't an obvious exploit here.`}</div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">📊 League-Wide Extremes</div>
      ${leagueExtremes.map(e => `
        <div class="gt-storyline">
          <span class="gt-storyline-icon">🚩</span>
          <div class="gt-storyline-text"><strong>${e.dim}:</strong> best is ${NFL_TEAMS[e.best.team]?.name || e.best.team} (${e.best.scores[e.dim]}th percentile), worst is ${NFL_TEAMS[e.worst.team]?.name || e.worst.team} (${e.worst.scores[e.dim]}th percentile).</div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section" id="weakness-quiz-section">
      <div class="gt-section-label">🎯 Guess the Weakness</div>
      <div class="gt-narrative" style="margin-bottom:10px">${NFL_TEAMS[quizTeam.team]?.name || quizTeam.team} — record ${quizTeam.record}. Which of these is their weakest real dimension?</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        ${dims.map(d => `<button class="filter-btn" onclick="revealWeaknessQuiz('${d}', '${quizTeam.team}', ${quizTeam.scores[d]}, '${quizTeam.weakest}')">${d}</button>`).join('')}
      </div>
      <div id="weakness-quiz-result" style="font-size:13px"></div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">📋 Full League Breakdown</div>
      ${strengths.map(t => `
        <div class="gt-pr-row" style="margin-bottom:6px">
          <div style="flex:1">
            <div class="gt-pr-team">${NFL_TEAMS[t.team]?.name || t.team}</div>
            <div class="gt-pr-take">Strongest: ${t.strongest} (${t.strongest_pct}th) · Weakest: ${t.weakest} (${t.weakest_pct}th)</div>
          </div>
        </div>
      `).join('')}
    </div>
    <div class="gt-section" id="h2h-tool-section">
      <div class="gt-section-label">🔍 Head-to-Head Matchup Tool</div>
      <div class="gt-narrative" style="margin-bottom:10px">Pick any two real teams for a side-by-side breakdown.</div>
      <div style="display:flex;gap:10px;margin-bottom:12px;flex-wrap:wrap">
        <select id="h2h-team-a" onchange="renderH2HTool()" class="week-select">
          ${strengths.map(t => `<option value="${t.team}">${NFL_TEAMS[t.team]?.name || t.team}</option>`).join('')}
        </select>
        <select id="h2h-team-b" onchange="renderH2HTool()" class="week-select">
          ${strengths.map((t, i) => `<option value="${t.team}" ${i===1?'selected':''}>${NFL_TEAMS[t.team]?.name || t.team}</option>`).join('')}
        </select>
      </div>
      <div id="h2h-tool-result"></div>
    </div>
    <div class="gt-section">
      <div class="gt-section-label">⚔️ Biggest Mismatch of the Week</div>
      ${(() => {
        const mm = findBiggestMismatch(strengths);
        if (!mm) return `<div class="gt-narrative" style="color:var(--text-muted)">No real slate loaded yet.</div>`;
        return `<div class="gt-narrative"><strong>${mm.game.away} @ ${mm.game.home}:</strong> the largest real gap on the board — ${NFL_TEAMS[mm.strongerTeam]?.name || mm.strongerTeam}'s ${mm.dim} (${mm.strongerVal}th percentile) against ${NFL_TEAMS[mm.weakerTeam]?.name || mm.weakerTeam}'s ${mm.dim} (${mm.weakerVal}th percentile) — a ${mm.gap}-point real spread in one dimension.</div>`;
      })()}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">📈 Who's Rising, Who's Falling</div>
      <div class="gt-narrative" style="margin-bottom:10px;color:var(--text-muted)">Real last-4-games form compared to real season-to-date average.</div>
      ${data.form.filter(f => f.trend !== 'steady').slice(0, 10).map(f => `
        <div class="gt-storyline">
          <span class="gt-storyline-icon">${f.trend === 'rising' ? '📈' : '📉'}</span>
          <div class="gt-storyline-text"><strong>${NFL_TEAMS[f.team]?.name || f.team}</strong> — ${f.trend}: last-4 win rate ${f.roll_win_pct}% vs season average ${f.season_win_pct}%.</div>
        </div>
      `).join('') || `<div class="gt-narrative" style="color:var(--text-muted)">No teams showing a significant real swing this week — mostly steady form across the league.</div>`}
    </div>
    <div class="gt-section">
      <div class="gt-section-label">🎙️ The John Muller Interview</div>
      ${buildJohnMullerInterview(strengths)}
    </div>
  `;
}

function renderH2HTool() {
  const data = MAG_LIVE_DATA['flag-on-the-league'];
  if (!data) return;
  const teamA = document.getElementById('h2h-team-a').value;
  const teamB = document.getElementById('h2h-team-b').value;
  const a = data.strengths.find(s => s.team === teamA);
  const b = data.strengths.find(s => s.team === teamB);
  const el = document.getElementById('h2h-tool-result');
  if (!a || !b) { el.innerHTML = ''; return; }
  const dims = ['offense', 'defense', 'coaching', 'momentum'];
  el.innerHTML = dims.map(d => {
    const aWins = a.scores[d] > b.scores[d];
    return `<div class="gt-pr-row" style="margin-bottom:6px">
      <div style="flex:1;display:flex;justify-content:space-between;font-size:12px">
        <span style="font-weight:${aWins?'700':'400'}">${NFL_TEAMS[teamA]?.name || teamA}: ${a.scores[d]}</span>
        <span style="color:var(--text-muted)">${d}</span>
        <span style="font-weight:${!aWins?'700':'400'}">${NFL_TEAMS[teamB]?.name || teamB}: ${b.scores[d]}</span>
      </div>
    </div>`;
  }).join('');
}

function revealWeaknessQuiz(guessedDim, team, guessedScore, actualWeakest) {
  const el = document.getElementById('weakness-quiz-result');
  const correct = guessedDim === actualWeakest;
  el.innerHTML = correct
    ? `Correct — <strong>${guessedDim}</strong> really is ${NFL_TEAMS[team]?.name || team}'s weakest dimension (${guessedScore}th percentile).`
    : `Not quite — their actual weakest dimension is <strong>${actualWeakest}</strong>. ${guessedDim} sits at the ${guessedScore}th percentile, which isn't the low point.`;
}

// ── Dispatcher ─────────────────────────────────────────────────────────────
function renderMagSections(id, data, mag) {
  if (id === 'gridiron-times') return buildGridironTimesContent(data);
  if (id === 'fourth-analytics') return buildFourthAnalyticsContent(data);
  if (id === 'postseason-post') return buildPostseasonPostContent(data);
  if (id === 'end-zone-entertainer') return buildEndZoneEntertainerContent(data);
  if (id === 'flag-on-the-league') return buildFlagOnLeagueContent(data);
  return '';
}

const MAGAZINE_DIGITS = {
  'gridiron-times': '2', 'fourth-analytics': '7', 'postseason-post': '4',
  'end-zone-entertainer': '8', 'flag-on-the-league': '9',
};

function submitMagazineDigit(magId, value) {
  if ((value || '').trim() !== MAGAZINE_DIGITS[magId]) return;
  localStorage.setItem(`nfl_digit_confirmed_${magId}`, 'true');
  const allConfirmed = Object.keys(MAGAZINE_DIGITS).every(id => localStorage.getItem(`nfl_digit_confirmed_${id}`) === 'true');
  if (allConfirmed && localStorage.getItem('nfl_code_63821_revealed') !== 'true') {
    localStorage.setItem('nfl_code_63821_revealed', 'true');
    const banner = document.getElementById('mag-digit-banner');
    if (banner) banner.innerHTML = `<div class="code-reveal-banner">🔓 ${LEGENDARY_FINAL_CODE}</div>`;
  }
}

async function renderMagazinePage(id) {
  const mag = MAGAZINES.find(m => m.id === id);
  const el = document.getElementById('page-mag-' + id);
  if (!el || !mag) return;

  const alreadyRevealed = localStorage.getItem('nfl_code_63821_revealed') === 'true';
  const masthead = `
    <div class="gt-masthead ${id === 'flag-on-the-league' ? 'fotl-masthead' : ''}" style="color:${mag.accent}">
      ${id === 'flag-on-the-league' ? `<div class="manila-tab">CASE FILE</div>` : ''}
      <div class="gt-masthead-title" style="color:${mag.accent}">
        <span class="mag-icon-trigger" onclick="event.stopPropagation(); openInlineCodeField(this.parentElement, '?', v => submitMagazineDigit('${id}', v))">${mag.icon}</span>
        ${mag.name}
      </div>
      <div class="gt-masthead-sub">${mag.tagline} · Live edition</div>
      <div class="gt-masthead-meta">
        <span>Editor: ${mag.editor}</span>
      </div>
      <div id="mag-digit-banner">${alreadyRevealed ? `<div class="code-reveal-banner">🔓 ${LEGENDARY_FINAL_CODE}</div>` : ''}</div>
    </div>
  `;

  const backLink = `<div style="margin-bottom:12px"><a class="back-link" onclick="navigateTo('dashboard')" style="cursor:pointer">← Back to Dashboard</a></div>`;

  el.innerHTML = masthead + `
    <div class="gt-body">
      ${backLink}
      <div style="text-align:center;padding:40px;color:var(--text-muted)">Loading live issue...</div>
    </div>
  `;

  const data = await loadMagazineData(id);

  el.innerHTML = masthead + `
    <div class="gt-body">
      ${backLink}
      ${renderMagSections(id, data, mag)}
    </div>
  `;

  if (id === 'postseason-post') {
    const pollOptions = data.dna.slice(0, 12).slice(0, 8).map(t => t.team);
    fetchPollResults('playoff-picks', pollOptions).then(renderPlayoffPollResults);
  }
  if (id === 'end-zone-entertainer') {
    fetchPollResults('recipe-pref', ['Spicy', 'Smoky', 'Tangy', 'Classic']).then(renderRecipePollResults);
    startPartyCountdown();
  }
}

let partyCountdownTimer = null;
function startPartyCountdown() {
  clearInterval(partyCountdownTimer);
  const tick = () => {
    const el = document.getElementById('eoe-countdown');
    if (!el) { clearInterval(partyCountdownTimer); return; }
    const kickoff = new Date(el.dataset.kickoff).getTime();
    const diff = kickoff - Date.now();
    if (diff <= 0) { el.innerHTML = `<div class="eoe-countdown-live">🔴 KICKOFF — GAME ON</div>`; clearInterval(partyCountdownTimer); return; }
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    const units = [{ v: d, l: 'D' }, { v: h, l: 'H' }, { v: m, l: 'M' }, { v: s, l: 'S' }];
    el.innerHTML = units.map(u => `<div class="eoe-countdown-unit"><span>${String(u.v).padStart(2,'0')}</span><small>${u.l}</small></div>`).join('');
  };
  tick();
  partyCountdownTimer = setInterval(tick, 1000);
}

function renderLastWeekResults() {
  const lw = state.modelSeasonRecord.lastWeek;
  if (!lw || !lw.games.length) {
    return `
      <div class="card results-card" style="margin-bottom:8px;padding:14px 16px">
        <div style="font-size:13px;color:var(--text-muted)">No completed week yet — real model results will show up here once games finish.</div>
      </div>
    `;
  }
  const correct = lw.games.filter(g => g.correct);
  const misses = lw.games.filter(g => !g.correct);
  const gameLabel = (p) => `${NFL_TEAMS[p.pick]?.name || p.pick} over ${NFL_TEAMS[p.pick === p.home ? p.away : p.home]?.name || (p.pick === p.home ? p.away : p.home)}`;
  return `
    <div class="card results-card" style="margin-bottom:8px">
      <div>
        <div class="results-record stat-num">${correct.length}-${misses.length}</div>
        <div class="results-record-label">Last Week</div>
      </div>
      <div class="results-picks">
        ${correct.slice(0, 3).map(p => `
          <div class="result-pick">
            <span class="result-icon result-correct">✔</span>
            <span class="text-secondary" style="font-size:12px">${gameLabel(p)}</span>
            <span class="tier-tag ${tierClass(p.tier)}">${p.tier}</span>
          </div>
        `).join('') || `<div style="font-size:12px;color:var(--text-muted)">No correct picks last week.</div>`}
      </div>
      <div class="results-picks">
        ${misses.slice(0, 1).map(p => `
          <div class="result-pick">
            <span class="result-icon result-miss">✘</span>
            <span class="text-secondary" style="font-size:12px">${gameLabel(p)}</span>
            <span class="tier-tag ${tierClass(p.tier)}">${p.tier}</span>
          </div>
        `).join('')}
        <div style="font-size:11px;color:var(--text-muted);margin-top:6px">Real results from ${lw.label}</div>
      </div>
    </div>
  `;
}

function renderGOTW(game) {
  if (!game) return '';
  const awayTeam = NFL_TEAMS[game.away];
  const homeTeam = NFL_TEAMS[game.home];
  const labelBits = ['⭐ Game of the Week'];
  if (game.slot && game.slot !== 'Other') labelBits.push(game.slot);
  if (game.network) labelBits.push(game.network);
  const teaser = game.live ? LIVE_GOTW_REASON : game.llmTeaser;
  return `
    <div class="card gotw-card" onclick="navigateToGame('${game.id}')" style="background:linear-gradient(135deg, ${awayTeam.primary}33 0%, ${awayTeam.primary}33 46%, transparent 46%, transparent 54%, ${homeTeam.primary}33 54%, ${homeTeam.primary}33 100%)">
      <div class="gotw-inner">
        <div class="gotw-label">${labelBits.join(' · ')}</div>
        <div class="gotw-teams">
          <div class="gotw-team">
            <div class="gotw-team-abbr" style="color:${awayTeam.primary}">${game.away}</div>
            <div class="gotw-team-name">${awayTeam.name}</div>
            <div class="gotw-team-record">${[game.awayRecord, game.awayPPG != null ? game.awayPPG + ' PPG' : null].filter(Boolean).join(' · ')}</div>
          </div>
          <div class="gotw-vs-bug" onclick="event.stopPropagation(); dropClueNote('MAR')">VS</div>
          <div class="gotw-team home">
            <div class="gotw-team-abbr" style="color:${homeTeam.primary}">${game.home}</div>
            <div class="gotw-team-name">${homeTeam.name}</div>
            <div class="gotw-team-record">${[game.homeRecord, game.homePPG != null ? game.homePPG + ' PPG' : null].filter(Boolean).join(' · ')}</div>
            <div class="home-tag">HOME</div>
          </div>
        </div>
        ${game.prediction ? `<div class="gotw-predicted-tag">PREDICTED: ${game.prediction.pick} ${game.prediction.confidence}%</div>` : ''}
        ${teaser ? `<div class="gotw-teaser">"${teaser}"</div>` : ''}
        <div class="gotw-meta">
          <span>${game.date} · ${game.time}</span>
          <span class="gotw-cta">Full Analysis →</span>
        </div>
      </div>
    </div>
  `;
}

// === REAL SCHEDULE STRENGTH GUT-CHECK ===
// "Hot Take of the Week" — real average-opponent-Elo across each team's full
// real 2026 schedule, surfacing the hardest and easiest slates in the league.
let SCHEDULE_STRENGTH_REPORT = null;

async function loadScheduleStrengthReport() {
  if (SCHEDULE_STRENGTH_REPORT) return SCHEDULE_STRENGTH_REPORT;
  const standings = await apiFetch('/power-rankings');
  if (!standings || !standings.length) return null;
  const eloByTeam = {};
  standings.forEach(t => { eloByTeam[t.team] = t.elo; });

  const teams = Object.keys(NFL_TEAMS);
  const results = await Promise.all(teams.map(async abbr => {
    const nflverseAbbr = Object.keys(FRONTEND_ABBR_ALIASES).find(k => FRONTEND_ABBR_ALIASES[k] === abbr) || abbr;
    const games = await apiFetch(`/games?season=${CURRENT_SEASON}&team=${nflverseAbbr}`);
    if (!games || !games.length) return null;
    const opponentDetails = games.filter(g => g.game_type === 'REG').map(g => {
      const home = denormalizeTeamAbbr(g.home_team), away = denormalizeTeamAbbr(g.away_team);
      const opp = home === abbr ? away : home;
      return { team: opp, elo: eloByTeam[opp] };
    }).filter(o => o.elo != null);
    if (!opponentDetails.length) return null;
    const avgOppElo = opponentDetails.reduce((s, o) => s + o.elo, 0) / opponentDetails.length;
    return {
      team: abbr,
      avgOppElo: Math.round(avgOppElo * 10) / 10,
      opponentDetails,
      record: standings.find(t => t.team === abbr)?.record || '0-0',
    };
  }));

  const valid = results.filter(Boolean).sort((a, b) => b.avgOppElo - a.avgOppElo);
  if (!valid.length) return null;
  SCHEDULE_STRENGTH_REPORT = { hardest: valid[0], easiest: valid[valid.length - 1], all: valid };
  return SCHEDULE_STRENGTH_REPORT;
}

// Automated Hot Take: each week, finds the real game with the highest
// stakes rather than a hand-picked storyline. First choice is a real
// division matchup where BOTH teams currently have a losing record — the
// loser falls further behind real rivals they see twice a year, which is
// === DIVISION RACE (replaced the old single-game Hot Take) ===
// Real tightest division race in the league right now, from the backend's
// real standings. The headline + article are a real Claude call grounded
// in those same real numbers — never fabricated, and gracefully absent
// (falls back to the plain real standings) without an API key.
function teamLogoUrl(abbr) {
  return `https://a.espncdn.com/i/teamlogos/nfl/500/${abbr.toLowerCase()}.png`;
}

function possessive(name) {
  return name.endsWith('s') ? `${name}'` : `${name}'s`;
}

let TEAM_CHECKUP_ARTICLE_CACHE = null;
async function loadTeamCheckupArticle(team) {
  if (TEAM_CHECKUP_ARTICLE_CACHE) return TEAM_CHECKUP_ARTICLE_CACHE;
  if (!state.apiKey) return null;
  const teamName = NFL_TEAMS[team] ? NFL_TEAMS[team].name : team;
  const result = await apiFetch(`/team-checkup/article?team=${team}&team_name=${encodeURIComponent(teamName)}&week=${LIVE_WEEK_NUM}`, state.apiKey);
  if (result) TEAM_CHECKUP_ARTICLE_CACHE = result;
  return TEAM_CHECKUP_ARTICLE_CACHE;
}

// Same diagonal-seam trick as GOTW's 2-team split, generalized to N equal
// bands (one per real team in the division) — a thin transparent seam
// between each team's color block instead of one 46/54 split down the middle.
function buildDivisionRaceBackground(teams) {
  const n = teams.length;
  const gap = 1.2;
  const seg = 100 / n;
  const stops = [];
  teams.forEach((t, i) => {
    const color = (NFL_TEAMS[t.team] && NFL_TEAMS[t.team].primary) || '#888';
    const start = i * seg;
    const end = (i + 1) * seg - (i < n - 1 ? gap : 0);
    stops.push(`${color}33 ${start}%`, `${color}33 ${end}%`);
    if (i < n - 1) stops.push(`transparent ${end}%`, `transparent ${(i + 1) * seg}%`);
  });
  return `linear-gradient(135deg, ${stops.join(', ')})`;
}

// Real games-back of `record` from `leaderRecord` — same formula as the
// backend's _games_back, kept in sync so a leader's own crown/GB display
// never disagrees with how the backend actually picked the real cluster.
function gamesBack(leaderRecord, record) {
  const [lw, ll] = leaderRecord.split('-').map(Number);
  const [tw, tl] = record.split('-').map(Number);
  return ((lw - tw) + (tl - ll)) / 2;
}

function renderDivisionRaceTeamColumns(teams, opts = {}) {
  const { compact = false, showGB = false } = opts;
  const leaderRecord = teams[0]?.record;
  return `
    <div class="division-race-teams${compact ? ' division-race-teams-compact' : ''}">
      ${teams.map((t, i) => {
        const team = NFL_TEAMS[t.team];
        const gb = showGB ? gamesBack(leaderRecord, t.record) : null;
        const isFav = t.team === state.favoriteTeam;
        return `
          ${i > 0 ? '<div class="division-race-seam"></div>' : ''}
          <div class="division-race-team${isFav ? ' division-race-team-fav' : ''}">
            ${showGB && i === 0 ? '<div class="division-race-crown">👑</div>' : ''}
            <img class="division-race-logo" src="${teamLogoUrl(t.team)}" alt="${t.team}" onerror="this.style.display='none'">
            <div class="gotw-team-abbr" style="color:${isFav ? 'var(--accent)' : (team ? team.primary : 'inherit')}">${t.team}</div>
            ${compact ? '' : `<div class="gotw-team-name">${team ? team.name : t.team}</div>`}
            <div class="gotw-team-record">${t.record}</div>
            ${showGB && i > 0 ? `<div class="division-race-gb">${gb === 0 ? 'TIED' : `${gb} GB`}</div>` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderTeamCheckupWidget() {
  const fav = state.favoriteTeam;
  if (!fav || !NFL_TEAMS[fav]) {
    return `
      <div class="card division-race-card" style="cursor:default">
        <div class="gotw-label">🩺 Team Check Up</div>
        <div style="color:var(--text-muted);font-size:13px;margin:8px 0 12px">Pick a favorite team in Settings to see their real check up here.</div>
        <button class="filter-btn" onclick="navigateTo('settings')">Choose a Team →</button>
      </div>
    `;
  }
  const team = NFL_TEAMS[fav];
  const standings = REAL_STANDINGS_CACHE || [];
  const entry = standings.find(t => t.team === fav);
  if (!entry) {
    return `
      <div class="card division-race-card">
        <div class="gotw-label">🩺 ${possessive(team.name)} Check Up</div>
        <div style="color:var(--text-muted);font-size:13px">Loading real standings...</div>
      </div>
    `;
  }
  const rivals = standings.filter(t => t.team !== fav && NFL_TEAMS[t.team] &&
    NFL_TEAMS[t.team].conference === team.conference && NFL_TEAMS[t.team].division === team.division);
  const article = TEAM_CHECKUP_ARTICLE_CACHE;
  const firstLine = article ? article.article.split('\n').find(l => l.trim()) : null;

  return `
    <div class="card gotw-card division-race-card division-race-spicy team-checkup-card" onclick="navigateToTeamCheckup()">
      <div class="division-race-shimmer"></div>
      <div class="team-checkup-top" style="background:linear-gradient(135deg, ${team.primary}55, ${team.primary}15)">
        <div class="gotw-label">🩺 Team Check Up</div>
        <div class="division-race-headline">${article ? article.headline : `${possessive(team.name)} Check Up`}</div>
        <div class="team-checkup-hero">
          <img class="team-checkup-hero-logo" src="${teamLogoUrl(fav)}" alt="${fav}">
          <div>
            <div class="gotw-team-abbr" style="color:${team.primary}">${fav}</div>
            <div class="gotw-team-name">${team.name}</div>
            <div class="gotw-team-record">${entry.record} · Elo ${Math.round(entry.elo)}</div>
          </div>
        </div>
      </div>
      <div class="team-checkup-bottom">
        <div class="team-checkup-rivals-label">${team.conference} ${team.division} rivals</div>
        ${renderDivisionRaceTeamColumns(rivals, { compact: true })}
      </div>
      <div class="gotw-inner" style="padding-top:0">
        ${firstLine ? `<div class="gotw-teaser">"${firstLine.length > 130 ? firstLine.slice(0, 130) + '…' : firstLine}"</div>` : ''}
        <div class="gotw-meta">
          <span>${team.conference} ${team.division}</span>
          <span class="gotw-cta">Full Check Up →</span>
        </div>
      </div>
    </div>
  `;
}

function navigateToTeamCheckup() {
  state.page = 'teamcheckup';

  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  document.getElementById('page-teamcheckup').classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));

  renderTeamCheckupPage();
}

// Super Bowl has a real sidebar nav item (unlike Team Check Up), so this
// just remembers where the user came from for the back-link, then defers
// to the standard nav flow — no need to duplicate its active-state logic.
function navigateToSuperBowl(fromPage) {
  state.sbFromPage = fromPage || 'dashboard';
  navigateTo('superbowl');
}

// Real next N games for one team (from today's real schedule forward),
// each with a real live-model prediction — same model, same numbers as
// everywhere else in the app.
async function loadNextGames(teamAbbr, count = 3) {
  const nflverseAbbr = Object.keys(FRONTEND_ABBR_ALIASES).find(k => FRONTEND_ABBR_ALIASES[k] === teamAbbr) || teamAbbr;
  const games = await apiFetch(`/games?season=${CURRENT_SEASON}&team=${nflverseAbbr}`);
  if (!games) return [];
  const upcoming = games
    .filter(g => g.game_type === 'REG' && g.week >= LIVE_WEEK_NUM && (g.home_score === '' || g.away_score === ''))
    .sort((a, b) => a.week - b.week)
    .slice(0, count);
  return Promise.all(upcoming.map(async g => {
    const home = denormalizeTeamAbbr(g.home_team), away = denormalizeTeamAbbr(g.away_team);
    const pred = await apiFetch(`/predict/${home}/${away}`);
    return { home, away, week: g.week, gameday: g.gameday, pred };
  }));
}

// Real playoff status for one team — membership in the same bracket.seeds
// (1-7 per conference) the Playoff Picture page itself computes, not a
// separate guess. When out, uses the same real bubble-group logic as that
// page's Bubble Watch to say how close.
function computeTeamPlayoffStatus(team, bracket) {
  const conf = NFL_TEAMS[team].conference;
  const seedEntry = Object.values(bracket[conf].seeds).find(s => s && s.team === team);
  if (seedEntry) return { in: true, seed: seedEntry.seed };

  const bubble = computeBubbleGroup(conf, bracket.standings);
  const teamEntry = bracket.standings.find(t => t.team === team);
  const eloGap = bubble.lastIn && teamEntry ? Math.round(bubble.lastIn.elo - teamEntry.elo) : null;
  return {
    in: false,
    isFirstOut: !!(bubble.firstOut && bubble.firstOut.team === team),
    lastInTeam: bubble.lastIn ? bubble.lastIn.team : null,
    eloGap,
  };
}

async function renderTeamCheckupPage() {
  const el = document.getElementById('page-teamcheckup');
  const fav = state.favoriteTeam;
  if (!fav || !NFL_TEAMS[fav]) {
    el.innerHTML = `<div class="back-link" onclick="navigateTo('dashboard')">← Back to Dashboard</div><div style="padding:60px;text-align:center;color:var(--text-muted)">Pick a favorite team in Settings first.</div>`;
    return;
  }
  const team = NFL_TEAMS[fav];
  el.innerHTML = `<div class="back-link" onclick="navigateTo('dashboard')">← Back to Dashboard</div><div style="padding:60px;text-align:center;color:var(--text-muted)">Running the real check up...</div>`;

  const [injuries, nextGames, bracket] = await Promise.all([
    apiFetch(`/injuries?team=${fav}`),
    loadNextGames(fav, 3),
    computeRealPlayoffBracket(),
  ]);
  if (state.page !== 'teamcheckup') return;

  let article = TEAM_CHECKUP_ARTICLE_CACHE;
  if (!article && state.apiKey) article = await loadTeamCheckupArticle(fav);
  if (state.page !== 'teamcheckup') return;

  const entry = (bracket.standings || []).find(t => t.team === fav);
  const playoffStatus = computeTeamPlayoffStatus(fav, bracket);
  const headline = article ? article.headline : `${possessive(team.name)} Check Up`;

  const severityOrder = { Out: 0, Doubtful: 1, Questionable: 2 };
  const injuryRows = (injuries || []).sort((a, b) => severityOrder[a.status] - severityOrder[b.status]);

  function nextGameRow(g) {
    const teamIsHome = g.home === fav;
    const opp = teamIsHome ? g.away : g.home;
    const oppTeam = NFL_TEAMS[opp];
    const winProb = g.pred ? (teamIsHome ? g.pred.home_win_prob : g.pred.away_win_prob) : null;
    const favored = winProb != null && winProb >= 0.5;
    return `
      <div class="gt-storyline">
        <span class="gt-storyline-icon">${winProb == null ? '🏈' : (favored ? '✅' : '⚠️')}</span>
        <div class="gt-storyline-text"><strong>Week ${g.week} ${teamIsHome ? 'vs.' : '@'} ${oppTeam ? oppTeam.name : opp}:</strong> ${winProb == null ? 'no real prediction available yet' : `real model gives ${team.name} ${Math.round(winProb * 100)}% ${favored ? '(favored)' : '(underdogs)'}`}.</div>
      </div>
    `;
  }

  const playoffLine = playoffStatus.in
    ? `Real bracket right now has them in as the <strong>#${playoffStatus.seed} seed</strong> in the ${team.conference}.`
    : `Real bracket right now has them <strong>out</strong> of the ${team.conference} field${playoffStatus.isFirstOut ? ' — the real first team out' : ''}${playoffStatus.lastInTeam ? `, ${playoffStatus.eloGap != null ? `${playoffStatus.eloGap} Elo points` : 'a real gap'} behind the #7 seed (${playoffStatus.lastInTeam})` : ''}.`;

  el.innerHTML = `
    <div class="back-link" onclick="navigateTo('dashboard')">← Back to Dashboard</div>

    <div class="hot-take-hero hot-take-fire">
      <div class="hot-take-hero-label">🩺 Team Check Up</div>
      <div class="hot-take-hero-pick">${headline}</div>
      <div class="hot-take-hero-meta">${team.name} · real record ${entry ? entry.record : '—'} · ${team.conference} ${team.division}</div>
    </div>

    <div class="hot-take-body">
      <div class="card" style="padding:20px;margin-bottom:16px">
        <div class="hot-take-section-title">📊 Real Record</div>
        <div class="gt-storyline">
          <span class="gt-storyline-icon">🏈</span>
          <div class="gt-storyline-text"><strong>${team.name}:</strong> ${entry ? `real record ${entry.record}, Elo ${Math.round(entry.elo)}, point diff ${entry.point_diff > 0 ? '+' : ''}${entry.point_diff}` : 'no real standings data available'}.</div>
        </div>
      </div>

      <div class="card" style="padding:20px;margin-bottom:16px">
        <div class="hot-take-section-title">🏆 Real Playoff Outlook</div>
        <div class="gt-narrative">${playoffLine}</div>
      </div>

      <div class="card" style="padding:20px;margin-bottom:16px">
        <div class="hot-take-section-title">🔭 Next 3 Real Games</div>
        ${nextGames.length ? nextGames.map(nextGameRow).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No real upcoming games on the schedule right now.</div>`}
      </div>

      <div class="card" style="padding:20px;margin-bottom:16px">
        <div class="hot-take-section-title">🏥 Real Injury Report</div>
        ${injuryRows.length ? injuryRows.map(inj => `
          <div class="injury-row">
            <span class="injury-dot dot-${inj.status.toLowerCase()}"></span>
            <span class="injury-player">${inj.player}</span>
            <span class="injury-pos">${inj.pos}</span>
            <span class="injury-status status-${inj.status.toLowerCase()}">${inj.status}</span>
          </div>
        `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No real injury designations reported right now.</div>`}
      </div>

      <div class="card" style="padding:20px">
        <div class="hot-take-section-title">📰 ${article ? article.headline : 'The Article'}</div>
        ${article
          ? `<div class="hot-take-reasoning-full" style="white-space:pre-line">${article.article}</div>`
          : `<div class="gt-narrative" style="color:var(--text-muted)">${state.apiKey ? 'Generating a real article from these real stats...' : 'Add your Anthropic API key in Settings to generate a real article about how they\'re doing.'}</div>`}
      </div>
    </div>
  `;
}

function renderHighConfidencePicks() {
  const source = currentGames();
  const picks = [...source]
    .filter(g => g.status !== 'final')
    .sort((a, b) => b.prediction.confidence - a.prediction.confidence)
    .slice(0, 3);

  return `
    <div class="picks-grid" style="margin-bottom:8px">
      ${picks.map((g, i) => {
        const pick = NFL_TEAMS[g.prediction.pick];
        const opp = g.prediction.pick === g.away ? g.home : g.away;
        return `
          <div class="card pick-card ${tierBorderClass(g.prediction.tier)}" onclick="navigateToGame('${g.id}')">
            <div class="flag-tag flag-tag-lock">LOCK</div>
            <div class="pick-rank">#${i + 1} Highest Confidence</div>
            <div class="pick-matchup">${g.away} ${g.home === g.prediction.pick ? '@ ' + g.home : 'vs ' + g.home}</div>
            <div class="pick-team-name" style="color:${pick.primary}">${pick.name}</div>
            <div class="pick-confidence-row">
              <div class="confidence-bar-wrap" style="max-width:60px">
                <div class="confidence-bar" style="width:${g.prediction.confidence}%"></div>
              </div>
              <span class="confidence-pct">${g.prediction.confidence}%</span>
              <span class="tier-tag ${tierClass(g.prediction.tier)}">${g.prediction.tier}</span>
            </div>
            ${g.llmTeaser ? `<div class="game-teaser">"${g.llmTeaser}"</div>` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

// Deterministic per-blip angle (golden-angle spread, so blips fan out evenly
// instead of clumping) and radius from a hash of the game id, so a given
// game's blip stays in the same spot across re-renders instead of jumping.
function upsetBlipPosition(id, index) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  const angle = (index * 137.508) % 360;
  const radius = 22 + (Math.abs(hash) % 32); // 22-54% from center
  const rad = (angle * Math.PI) / 180;
  return { x: 50 + radius * Math.cos(rad), y: 50 + radius * Math.sin(rad) };
}

function renderUpsetRadar() {
  const live = LIVE_GAMES.length > 0;
  // Live: a real upset is the model picking the lower-Elo team to win —
  // an objective, data-driven definition. Mock: uses the hand-authored flag.
  const upsets = live
    ? LIVE_GAMES.filter(g => {
        const p = g.prediction;
        if (g.status === 'final' || p.homeElo == null || p.awayElo == null) return false;
        return (p.pick === g.home && p.homeElo < p.awayElo) ||
               (p.pick === g.away && p.awayElo < p.homeElo);
      })
    : currentGames().filter(g => g.upsetAlert);

  if (upsets.length === 0) {
    return `<div class="radar-widget radar-empty-state"><div class="radar-screen radar-screen-small"><div class="radar-rings"></div><div class="radar-sweep"></div></div><div class="radar-empty-text">📡 No upset signals detected this week.</div></div>`;
  }

  const blips = upsets.map((g, i) => {
    const upsetTeam = live ? g.prediction.pick : g.upsetTeam;
    const team = NFL_TEAMS[upsetTeam];
    const pos = upsetBlipPosition(g.id, i);
    return `<div class="radar-blip" style="left:${pos.x}%;top:${pos.y}%;--blip-color:${team.primary}" onclick="navigateToGame('${g.id}')" title="${upsetTeam} upset — ${g.prediction.confidence}%"><span class="radar-blip-dot"></span><span class="radar-blip-label">${upsetTeam}</span></div>`;
  }).join('');

  const rows = upsets.map(g => {
    const upsetTeam = live ? g.prediction.pick : g.upsetTeam;
    const upset = NFL_TEAMS[upsetTeam];
    const fav = upsetTeam === g.away ? NFL_TEAMS[g.home] : NFL_TEAMS[g.away];
    return `
      <div class="radar-contact-row" onclick="navigateToGame('${g.id}')">
        <span class="radar-contact-blip" style="background:${upset.primary}"></span>
        <span class="radar-contact-text">${upset.name} <span class="radar-contact-over">over</span> ${fav.name}</span>
        <span class="radar-contact-pct">${g.prediction.confidence}%</span>
      </div>
    `;
  }).join('');

  return `
    <div class="radar-widget">
      <div class="radar-screen">
        <div class="radar-rings"></div>
        <div class="radar-crosshair-v"></div>
        <div class="radar-crosshair-h"></div>
        <div class="radar-sweep"></div>
        ${blips}
      </div>
      <div class="radar-contacts">
        <div class="radar-contacts-label">📡 ${upsets.length} Contact${upsets.length > 1 ? 's' : ''} Detected</div>
        ${rows}
      </div>
    </div>
  `;
}

// === MODEL CONFIDENCE BREAKDOWN ===
function renderConfidenceBreakdown() {
  const games = currentGames();
  const counts = { 'Lock': 0, 'Strong Pick': 0, 'Lean': 0, 'Toss-Up': 0 };
  games.forEach(g => { if (g.prediction && g.prediction.tier in counts) counts[g.prediction.tier]++; });
  const total = games.length || 1;
  const tiers = [
    { key: 'Lock', label: 'LOCK', color: 'var(--tier-lock)' },
    { key: 'Strong Pick', label: 'STRONG', color: 'var(--tier-strong)' },
    { key: 'Lean', label: 'LEAN', color: 'var(--tier-lean)' },
    { key: 'Toss-Up', label: 'TOSS-UP', color: 'var(--tier-tossup)' },
  ];
  return `
    <div class="glance-card confidence-breakdown-card">
      <div class="gt-section-label" style="margin-bottom:10px">Model Confidence Breakdown</div>
      <div class="confidence-seg-bar">
        ${tiers.map(t => counts[t.key] ? `<div class="confidence-seg" style="width:${(counts[t.key] / total * 100)}%;background:${t.color}" title="${t.label}: ${counts[t.key]}"></div>` : '').join('')}
      </div>
      <div class="confidence-seg-legend">
        ${tiers.map(t => `<div class="confidence-seg-legend-item"><span class="confidence-seg-dot" style="background:${t.color}"></span>${t.label} <strong>${counts[t.key]}</strong></div>`).join('')}
      </div>
    </div>
  `;
}

// === ELO MOVERS ===
let ELO_MOVERS_CACHE = null;
async function loadEloMovers() {
  const res = await apiFetch('/elo-movers?limit=8');
  ELO_MOVERS_CACHE = res || [];
  return ELO_MOVERS_CACHE;
}

function renderEloMoversCard(movers) {
  const risers = movers.filter(m => m.delta > 0).slice(0, 4);
  const fallers = movers.filter(m => m.delta < 0).slice(0, 4);
  const row = (m, up) => {
    const team = NFL_TEAMS[m.team];
    return `
      <div class="elo-mover-row" style="--mover-color:${team ? team.primary : 'var(--accent)'}">
        <span class="elo-mover-arrow ${up ? 'up' : 'down'}">${up ? '↑' : '↓'}</span>
        <span class="elo-mover-team">${m.team}</span>
        <span class="elo-mover-delta ${up ? 'up' : 'down'}">${up ? '+' : ''}${m.delta}</span>
      </div>
    `;
  };
  return `
    <div class="glance-card elo-movers-card">
      <div class="gt-section-label" style="margin-bottom:10px">Elo Movers</div>
      <div class="elo-movers-cols">
        <div class="elo-movers-col">
          <div class="elo-movers-col-label rising">RISING</div>
          ${risers.length ? risers.map(m => row(m, true)).join('') : '<div class="elo-movers-empty">Loading real Elo data...</div>'}
        </div>
        <div class="elo-movers-col">
          <div class="elo-movers-col-label falling">FALLING</div>
          ${fallers.length ? fallers.map(m => row(m, false)).join('') : '<div class="elo-movers-empty">Loading real Elo data...</div>'}
        </div>
      </div>
    </div>
  `;
}

// === RIVALRY WEEK SPOTLIGHT ===
function renderRivalrySpotlight() {
  const games = currentGames();
  const rivalries = games.filter(g => isDivisionGame(g.home, g.away));
  if (!rivalries.length) {
    return `<div class="gt-narrative" style="color:var(--text-muted)">No real division games on this week's slate.</div>`;
  }
  return `<div class="rivalry-strip">${rivalries.map(renderRivalryCard).join('')}</div>`;
}

function renderRivalryCard(g) {
  const home = NFL_TEAMS[g.home], away = NFL_TEAMS[g.away];
  return `
    <div class="rivalry-card" onclick="navigateToGame('${g.id}')">
      <div class="rivalry-side rivalry-away" style="--side-color:${away.primary}">
        <div class="rivalry-team-abbr">${away.abbr}</div>
      </div>
      <div class="rivalry-side rivalry-home" style="--side-color:${home.primary}">
        <div class="rivalry-team-abbr">${home.abbr}</div>
      </div>
      <div class="rivalry-vs-badge"></div>
    </div>
  `;
}

// === NEXT BADGE PROGRESS ===
// Only badges with a single clean numeric ledger threshold get a progress
// readout — compound conditions (e.g. "beat the bot's win% for a season")
// don't reduce to one meaningful percentage, so they're left out rather than
// showing a misleading number.
const BADGE_PROGRESS = {
  'heating-up': { current: L => L.longestCorrectStreak, target: 3 },
  'hot-streak': { current: L => L.longestCorrectStreak, target: 5 },
  'the-gauntlet': { current: L => L.bestWeekCorrectCount, target: 8 },
  'safety-net': { current: L => L.longestCorrectStreak, target: 5 },
  'rebel-picker': { current: L => L.contrarianWins, target: 5 },
  'apex-predator': { current: L => L.contrarianWins, target: 15 },
  'underdog-hunter': { current: L => L.underdogCorrectTotal, target: 10 },
  'oracles-apprentice': { current: L => L.upsetWinsTotal, target: 4 },
  'homefield-believer': { current: L => L.homeCorrectTotal, target: 10 },
  'spotlight-season': { current: L => L.primetimeCorrectTotal, target: 5 },
  'rivalry-reader': { current: L => L.divisionCorrectTotal, target: 5 },
  'wildcard': { current: L => L.tossupCorrectTotal, target: 3 },
  'vegas-whisperer': { current: L => L.tossupCorrectTotal, target: 10 },
  'circus-game': { current: L => L.gotwCorrectTotal, target: 1 },
  'copycat': { current: L => L.botAgreeStreakBest, target: 10 },
  'the-upset-artist': { current: L => L.weeksBeatBot, target: 3 },
  'century-club': { current: L => L.totalPicks, target: 100 },
  'the-sweep': { current: L => L.perfectWeeks, target: 1 },
  'never-missed-a-snap': { current: L => L.weeklyPickCounts.slice(-2).reduce((s, w) => s + w.total, 0), target: 31 },
};

function getNextBadgeProgress() {
  const L = state.badges.ledger;
  let best = null;
  Object.entries(BADGE_PROGRESS).forEach(([id, def]) => {
    if (badgeOwned(id)) return;
    const current = Math.min(def.target, def.current(L) || 0);
    const pct = current / def.target;
    if (pct >= 1) return; // trigger should already own it next grade — don't show as "next"
    if (!best || pct > best.pct) best = { id, current, target: def.target, pct };
  });
  return best;
}

function renderNextBadgeProgress() {
  const next = getNextBadgeProgress();
  if (!next) {
    return `<div class="glance-card badge-progress-card"><div class="gt-section-label" style="margin-bottom:8px">Next Badge</div><div class="gt-narrative" style="color:var(--text-muted);font-size:12px">Every trackable badge is earned or nearly automatic from here — nice work.</div></div>`;
  }
  const badge = BADGE_BY_ID[next.id];
  const pct = Math.round(next.pct * 100);
  const remaining = next.target - next.current;
  return `
    <div class="glance-card badge-progress-card" onclick="navigateTo('beatbot')" style="cursor:pointer">
      <div class="gt-section-label" style="margin-bottom:8px">Next Badge</div>
      <div class="badge-progress-row">
        <div class="badge-progress-icon">${badge.icon}</div>
        <div style="flex:1;min-width:0">
          <div class="badge-progress-name">${badge.name}</div>
          <div class="badge-progress-bar-track"><div class="badge-progress-bar-fill" style="width:${pct}%"></div></div>
          <div class="badge-progress-remaining">${remaining} more to go (${next.current}/${next.target})</div>
        </div>
      </div>
    </div>
  `;
}

// === DRAFT CAPITAL ACTIVITY ===
function renderDraftCapitalActivity() {
  const activity = state.wallet.activity || [];
  return `
    <div class="glance-card capital-activity-card">
      <div class="gt-section-label" style="margin-bottom:8px">Draft Capital Activity</div>
      ${activity.length ? activity.slice(0, 5).map(a => `
        <div class="capital-activity-row">
          <span class="capital-activity-icon">🪙</span>
          <span class="capital-activity-label">${a.label}</span>
          <span class="capital-activity-amount">+${a.amount}</span>
        </div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted);font-size:12px">No activity yet — make a pick or run a simulation to start earning.</div>`}
    </div>
  `;
}

// === REAL STANDINGS (shared cache — Season Simulator baseline, etc.) ===
let REAL_STANDINGS_CACHE = null;

async function loadRealStandings() {
  if (REAL_STANDINGS_CACHE) return REAL_STANDINGS_CACHE;
  const standings = await apiFetch('/power-rankings');
  REAL_STANDINGS_CACHE = standings || [];
  return REAL_STANDINGS_CACHE;
}

// === REAL TOP ROOKIES ===
const OFFENSE_POS = new Set(['QB', 'RB', 'WR', 'TE', 'OL']);
const DEFENSE_POS = new Set(['DB', 'DL', 'LB']);
let TOP_ROOKIES = null;

async function loadTopRookies() {
  if (TOP_ROOKIES) return TOP_ROOKIES;
  const rookies = await apiFetch('/roster?rookies_only=true');
  if (!rookies || !rookies.length) return null;
  const withPick = rookies.filter(r => r.draft_number !== '' && r.draft_number != null);
  const byBucket = (set) => withPick.filter(r => set.has(r.position)).sort((a, b) => a.draft_number - b.draft_number)[0];
  TOP_ROOKIES = { offense: byBucket(OFFENSE_POS), defense: byBucket(DEFENSE_POS) };
  return TOP_ROOKIES;
}

function renderBreakoutCondensed() {
  const r = TOP_ROOKIES;
  if (!r || (!r.offense && !r.defense)) {
    return `<div class="gt-narrative" style="color:var(--text-muted);margin-bottom:8px">Loading real rookie data...</div>`;
  }
  const card = (player, label) => {
    if (!player) return '';
    const team = NFL_TEAMS[player.team];
    return `
      <div class="card breakout-card" onclick="navigateToPlayer('${player.player_name.replace(/'/g, "\\'")}')" style="cursor:pointer;--card-team-color:${team ? team.primary : 'var(--accent)'}">
        <div class="breakout-shine"></div>
        <div class="breakout-label">${label}</div>
        <div class="breakout-player-name" style="color:${team ? team.primary : 'inherit'}">${player.player_name}</div>
        <div class="breakout-meta">${player.position} · ${team ? team.name : player.team}</div>
        <div class="breakout-teaser">Real draft pick #${Math.round(player.draft_number)} · ${player.college}</div>
      </div>
    `;
  };
  return `
    <div class="breakout-grid" style="margin-bottom:8px">
      ${card(r.offense, 'Top Offensive Rookie (Real Draft Slot)')}
      ${card(r.defense, 'Top Defensive Rookie (Real Draft Slot)')}
    </div>
  `;
}

function renderInjuryWatch() {
  const isLive = !!LIVE_INJURIES;
  const injuries = LIVE_INJURIES || getMockInjuries();
  // Group by team, sort each team's injuries by severity
  const byTeam = {};
  injuries.forEach(inj => {
    if (!byTeam[inj.team]) byTeam[inj.team] = [];
    byTeam[inj.team].push(inj);
  });

  // Sort each team's list by severity
  const severityOrder = { 'Out': 0, 'Doubtful': 1, 'Questionable': 2 };
  Object.values(byTeam).forEach(list => list.sort((a,b) => severityOrder[a.status] - severityOrder[b.status]));

  const teams = Object.keys(byTeam).sort();
  const allGames = currentGames();

  return `
    ${isLive ? `<div style="font-size:11px;color:var(--text-muted);margin-bottom:6px">Real NFL injury reports — most recently published week (2026 reports begin once the season starts)</div>` : ''}
    <div class="injury-grid" style="margin-bottom:8px">
      ${teams.map(t => `
        <div class="card injury-team-group">
          <div class="injury-team-name" style="color:${NFL_TEAMS[t]?.primary || 'var(--text)'}">${NFL_TEAMS[t]?.name || t}</div>
          ${byTeam[t].map(inj => {
            const game = allGames.find(g => g.away === t || g.home === t);
            return `
              <div class="injury-row" onclick="${game ? `navigateToGame('${game.id}')` : ''}">
                <span class="injury-dot dot-${inj.status.toLowerCase()}"></span>
                <span class="injury-player">${inj.player}</span>
                <span class="injury-pos">${inj.pos}</span>
                <span class="injury-status status-${inj.status.toLowerCase()}">${inj.status}</span>
              </div>
            `;
          }).join('')}
        </div>
      `).join('')}
    </div>
  `;
}

function preseasonNoticeHtml() {
  // Live ESPN in-game data (clock, quarter) isn't available — we're always on
  // the real-schedule fallback — so only show a "before kickoff" notice while
  // the season genuinely hasn't started yet, not forever.
  if (!IS_PRESEASON_SCHEDULE) return '';
  if (new Date() >= new Date('2026-09-09')) return '';
  return `<div class="card" style="padding:12px 16px;margin-bottom:12px;font-size:12px;color:var(--text-muted);border-left:3px solid var(--accent)">
    It's currently preseason — the 2026 regular season kicks off Sept 9. Showing real Week 1 matchups and live model predictions ahead of kickoff.
  </div>`;
}

function groupGamesBySlot(games) {
  const order = ['Thursday Night Football', 'Sunday Early', 'Sunday Late', 'Sunday Night Football', 'Monday Night Football', 'Other'];
  const groups = {};
  games.forEach(g => {
    if (!groups[g.slot]) groups[g.slot] = [];
    groups[g.slot].push(g);
  });
  // Return in order
  const result = {};
  order.forEach(s => { if (groups[s]) result[s] = groups[s]; });
  return result;
}

// Real Elo + point differential, from the same cache the Simulator/bracket
// use — synchronous, no new network calls per card.
function realTeamStatLine(abbr) {
  const entry = (REAL_STANDINGS_CACHE || []).find(t => t.team === abbr);
  if (!entry) return '';
  return `<span class="game-team-elo">Elo ${Math.round(entry.elo)} · ${entry.point_diff > 0 ? '+' : ''}${entry.point_diff}</span>`;
}

function renderGameCard(game, showTeaser = true) {
  const awayTeam = NFL_TEAMS[game.away];
  const homeTeam = NFL_TEAMS[game.home];
  const isFav = game.away === state.favoriteTeam || game.home === state.favoriteTeam;
  const isPrimetime = ['Thursday Night Football', 'Sunday Night Football', 'Monday Night Football'].includes(game.slot);
  const primetimeBadge = isPrimetime ? `<span class="badge-primetime ${game.slot === 'Monday Night Football' ? 'badge-mnf' : ''}">${game.slot === 'Thursday Night Football' ? 'TNF' : game.slot === 'Sunday Night Football' ? 'SNF' : 'MNF'}</span>` : '';

  let statusEl = '';
  if (game.status === 'live') {
    statusEl = `<span class="badge-live"><span class="live-dot"></span>LIVE Q${game.liveQuarter} ${game.liveTime}</span>`;
  } else if (game.status === 'final' && game.prediction.correct != null) {
    const correct = game.prediction.correct;
    statusEl = `<span class="${correct ? 'badge-correct' : 'badge-wrong'}">${correct ? '✔' : '✘'}</span>`;
  } else if (game.status === 'final') {
    statusEl = `<span class="badge-final">FINAL</span>`;
  }

  const upsetBadge = game.upsetAlert ? `<span class="upset-badge">🚩 U ${game.upsetTeam}</span>` : '';

  const scoreEl = game.status !== 'upcoming'
    ? `<span class="game-score">${game.awayScore} <span class="game-score-divider">–</span> ${game.homeScore}</span>`
    : `<span class="game-vs">vs</span>`;

  const awayStreak = game.llmStreak?.[game.away];
  const homeStreak = game.llmStreak?.[game.home];

  const ringCirc = 2 * Math.PI * 26;
  const ringOffset = ringCirc - (ringCirc * (game.prediction.confidence || 0)) / 100;

  return `
    <div class="card game-card ${tierBorderClass(game.prediction.tier)} ${isFav ? 'fav-team' : ''} ${primetimeHighlightActive() && isPrimetime ? 'bb-primetime-glow' : ''}" data-game-id="${game.id}" onclick="if(!event.target.closest('.pick-row'))navigateToGame('${game.id}')">
      <div class="scouting-stamp-corner">SCOUTING REPORT</div>
      <div class="scouting-date-stamp">${game.date}</div>
      <div class="scouting-grade-stamp" title="Real model confidence: ${game.prediction.confidence}% (${game.prediction.tier})">
        <svg viewBox="0 0 60 60">
          <circle cx="30" cy="30" r="26" stroke-opacity="0.15" style="stroke:var(--accent)"/>
          <circle cx="30" cy="30" r="26" stroke-dasharray="${ringCirc}" stroke-dashoffset="${ringOffset}"/>
        </svg>
        <span>${game.prediction.confidence}%</span>
      </div>
      <div class="game-card-top">
        <span class="game-network">${game.network} · ${game.time}</span>
        <div class="game-badges">${primetimeBadge}${statusEl}${upsetBadge}
          <button class="watch-btn ${game.status === 'live' ? 'watch-btn-live' : ''}" onclick="event.stopPropagation(); watchGame('${game.network}', '${game.away}', '${game.home}', '${game.id}')" title="${game.status === 'live' ? 'Watch simulation' : 'Watch on ' + networkStreamer(game.network).name}">
            📺 ${game.status === 'live' ? 'WATCH LIVE' : 'Watch'}
          </button>
        </div>
      </div>
      <div class="game-card-teams">
        <div class="game-team-block">
          <span class="game-team-abbr" style="color:${awayTeam.primary}">${game.away}</span>
          <span class="game-team-name">${awayTeam.name}</span>
          <span class="game-team-record">${game.awayRecord}</span>
          ${game.awayPPG != null ? `<span class="game-team-ppg">${game.awayPPG} PPG</span>` : ''}
          ${realTeamStatLine(game.away)}
        </div>
        <div class="game-score-block">
          ${scoreEl}
          ${game.status === 'live' ? `<div class="game-quarter">Q${game.liveQuarter} ${game.liveTime}</div>` : ''}
        </div>
        <div class="game-team-block home">
          <span class="game-team-abbr" style="color:${homeTeam.primary}">${game.home}</span>
          <span class="game-team-name">${homeTeam.name}</span>
          <span class="game-team-record">${game.homeRecord}</span>
          ${game.homePPG != null ? `<span class="game-team-ppg">${game.homePPG} PPG</span>` : ''}
          ${realTeamStatLine(game.home)}
          <span class="home-tag">HOME</span>
        </div>
      </div>
      <div class="game-card-bottom">
        ${isGameConfused(game.id) ? `
        <div class="game-prediction">
          <span class="pick-label">Pick:</span>
          <span class="pick-team" style="color:var(--text-muted)">🌀 The bot has no idea anymore</span>
        </div>` : `
        <div class="game-prediction">
          <span class="pick-label">Pick:</span>
          <span class="pick-team" style="color:${NFL_TEAMS[game.prediction.pick].primary}">${game.prediction.pick}</span>
          ${renderConfGauge(game.prediction.confidence, NFL_TEAMS[game.prediction.pick].primary, (game.prediction.pick === game.away ? NFL_TEAMS[game.home] : NFL_TEAMS[game.away]).primary)}
          <span class="tier-tag ${tierClass(game.prediction.tier)} ${confidenceColorCodingActive() ? 'bb-color-coded' : ''}" ${confidenceColorCodingActive() ? `style="box-shadow:0 0 0 2px ${heatColor(game.prediction.confidence)};color:${heatColor(game.prediction.confidence)}"` : ''}>${transparencyInfo(game).showExactPct ? game.prediction.confidence + '%' : game.prediction.tier}</span>
          ${game.prediction.live ? `<span class="tier-tag" style="background:rgba(74,222,128,0.15);color:#4ade80" title="From the live GBM model">● LIVE</span>` : ''}
        </div>`}
        <div style="display:flex;flex-direction:column;gap:3px;align-items:flex-end">
          ${awayStreak ? `<span class="llm-streak"><span class="${awayStreak.trend === 'up' ? 'streak-up' : 'streak-down'}">${awayStreak.trend === 'up' ? '↑' : '↓'}</span>${awayStreak.label}</span>` : ''}
          ${homeStreak ? `<span class="llm-streak"><span class="${homeStreak.trend === 'up' ? 'streak-up' : 'streak-down'}">${homeStreak.trend === 'up' ? '↑' : '↓'}</span>${homeStreak.label}</span>` : ''}
        </div>
      </div>
      ${game.status === 'upcoming' && !isGameConfused(game.id) ? `<div class="game-storyline">${slateReasoning(game)}</div>` : ''}
      ${game.prediction.topFactors?.length && !isGameConfused(game.id) ? `
      <div class="game-factor-chips">
        ${game.prediction.topFactors.slice(0, 3).map(f => `<span class="factor-chip">${f.feature.replace(/_/g, ' ')}</span>`).join('')}
      </div>` : ''}
      ${renderBBGamePerksRow(game)}
      ${showTeaser && game.llmTeaser ? `<div class="game-teaser">"${game.llmTeaser}"</div>` : ''}
      ${renderPickRow(game)}
    </div>
  `;
}

function renderBBGamePerksRow(game) {
  const trans = transparencyInfo(game);
  const up = getUserPick(game.id);
  const chunks = [];

  if (up && confidenceGapActive() && !isGameConfused(game.id)) {
    const gap = up.pick === game.prediction.pick ? 0 : Math.abs(2 * game.prediction.confidence - 100);
    chunks.push(`<span class="bb-perk-chip" title="How far your pick diverges from the bot's confidence">📊 Gap: ${gap}pt${gap === 1 ? '' : 's'}</span>`);
  }
  if (tossupRadarActive() && game.prediction.tier === 'Toss-Up') {
    chunks.push(`<span class="bb-perk-chip" title="Flagged as a real toss-up by the model">🌀 Toss-up</span>`);
  }
  if (venueFlavorActive()) {
    const homeTeam = NFL_TEAMS[game.home];
    chunks.push(`<span class="bb-perk-chip" title="Real venue info">🏟️ ${homeTeam.dome ? 'Dome' : 'Outdoor'} · ${homeTeam.stadium}</span>`);
  }
  if (underdogFlavorActive() && up && up.pick !== game.prediction.pick && game.prediction.topFactors?.length) {
    const f = game.prediction.topFactors[0];
    chunks.push(`<span class="bb-perk-chip" title="Betting against the model's top factor">🎲 Fading ${f.feature.replace(/_/g, ' ')}</span>`);
  }
  if (trans.showFactor && game.prediction.topFactors?.length && !isGameConfused(game.id)) {
    const f = game.prediction.topFactors[0];
    chunks.push(`<span class="bb-perk-chip bb-perk-gold" title="Top predictive factor">🎯 ${f.feature.replace(/_/g, ' ')}</span>`);
  }
  if (trans.showSpreadTotal && game.prediction.spread != null && !isGameConfused(game.id)) {
    chunks.push(`<span class="bb-perk-chip bb-perk-gold" title="Model's predicted spread/total">📐 Spread ${game.prediction.spread > 0 ? '+' : ''}${game.prediction.spread} · O/U ${game.prediction.total}</span>`);
  }
  if (game.status === 'upcoming') {
    const capLeft = confuseBotWeeklyCapRemaining();
    if (!isGameConfused(game.id) && capLeft > 0) {
      chunks.push(`<button class="bb-perk-btn" onclick="event.stopPropagation();handleConfuseBotClick('${game.id}')">🌀 Confuse the Bot${capLeft === Infinity ? '' : ` (${capLeft} left)`}</button>`);
    }
    const scytheLeft = scytheWeeklyCapRemaining();
    if (!trans.showExactPct && !isScytheRevealed(game.id) && scytheLeft > 0) {
      chunks.push(`<button class="bb-perk-btn" onclick="event.stopPropagation();handleScytheClick('${game.id}')">☠️ Reveal Win% (${scytheLeft} left)</button>`);
    }
  }

  return chunks.length ? `<div class="bb-perks-row">${chunks.join('')}</div>` : '';
}

function reRenderCurrentGamesView() {
  if (state.page === 'picks') renderWeeklyPicks();
  else if (state.page === 'dashboard') renderDashboard();
}

function handleConfuseBotClick(gameId) {
  if (useConfuseBot(gameId)) reRenderCurrentGamesView();
}

function handleScytheClick(gameId) {
  if (useScythe(gameId)) reRenderCurrentGamesView();
}

const PICK_CHECK_SVG = `<svg class="pick-check-svg" viewBox="0 0 20 20"><rect x="2" y="2" width="16" height="16" rx="2" class="pick-check-box"/><path d="M5 10.5 L8.5 14 L15 6" class="pick-check-mark"/></svg>`;

function renderPickRow(game) {
  const up = getUserPick(game.id);
  const awayTeam = NFL_TEAMS[game.away];
  const homeTeam = NFL_TEAMS[game.home];

  if (game.status === 'final') {
    if (!up) return '';
    const winner = game.awayScore > game.homeScore ? game.away : game.home;
    const correct = up.pick === winner;
    const pickTeam = NFL_TEAMS[up.pick];
    return `
      <div class="pick-row pick-row-final" onclick="event.stopPropagation()">
        <span class="pick-row-label">Your pick:</span>
        <span class="pick-row-team" style="color:${pickTeam.primary}">${up.pick}</span>
        <span class="conf-display">${'★'.repeat(up.confidence)}${'☆'.repeat(5-up.confidence)}</span>
        <span class="${correct ? 'badge-correct' : 'badge-wrong'}" style="font-size:13px">${correct ? '✔ Correct' : '✘ Wrong'}</span>
      </div>`;
  }

  if (game.status === 'live') {
    if (!up) return `
      <div class="pick-row pick-row-locked" onclick="event.stopPropagation()">
        <span class="pick-row-label">Your pick:</span>
        <span class="pick-row-no-pick">🔒 Locked — game in progress</span>
      </div>`;
    const pickTeam = NFL_TEAMS[up.pick];
    return `
      <div class="pick-row pick-row-locked" onclick="event.stopPropagation()">
        <span class="pick-row-label">Your pick:</span>
        <span class="pick-row-team" style="color:${pickTeam.primary}">${up.pick}</span>
        <span class="conf-display">${'★'.repeat(up.confidence)}${'☆'.repeat(5-up.confidence)}</span>
        <span class="pick-locked-badge">🔒 Locked</span>
      </div>`;
  }

  if (up) {
    const pickTeam = NFL_TEAMS[up.pick];
    const otherAbbr = up.pick === game.away ? game.home : game.away;
    const otherTeam = NFL_TEAMS[otherAbbr];
    return `
      <div class="pick-row" onclick="event.stopPropagation()">
        <span class="pick-row-label">Your pick:</span>
        <button class="pick-btn pick-btn-active" style="--pick-color:${pickTeam.primary}" onclick="setUserPick('${game.id}','${up.pick}',event)">${PICK_CHECK_SVG}${up.pick}</button>
        <button class="pick-btn" style="--pick-color:${otherTeam.primary}" onclick="setUserPick('${game.id}','${otherAbbr}',event)">${PICK_CHECK_SVG}${otherAbbr}</button>
        <span id="pick-conf-${game.id}" class="conf-stars">${renderConfidenceStars(game.id, up.confidence)}</span>
      </div>`;
  }

  return `
    <div class="pick-row" onclick="event.stopPropagation()">
      <span class="pick-row-label">Your pick:</span>
      <button class="pick-btn" style="--pick-color:${awayTeam.primary}" onclick="setUserPick('${game.id}','${game.away}',event)">${PICK_CHECK_SVG}${game.away}</button>
      <button class="pick-btn" style="--pick-color:${homeTeam.primary}" onclick="setUserPick('${game.id}','${game.home}',event)">${PICK_CHECK_SVG}${game.home}</button>
    </div>`;
}

// === WEEKLY PICKS ===
function renderWeeklyPicks() {
  const el = document.getElementById('page-picks');

  const source = currentGames();
  const total = source.length;
  const finals = source.filter(g => g.status === 'final');
  // Real finals aren't graded — no pre-kickoff snapshot exists to grade against,
  // so a W-L record here would be fabricated. Mock games retain their scripted record.
  const correct = finals.filter(g => g.prediction.correct).length;
  const llmRecord = LIVE_GAMES.length ? 'Not graded' : `${correct}-${finals.length - correct}`;
  const weekLabel = currentWeekLabel();

  el.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title">Weekly Picks</div>
        <div class="page-subtitle">${weekLabel} · ${CURRENT_SEASON} Season</div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" onclick="toggleTheme()">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
    </div>

    ${preseasonNoticeHtml()}

    <div class="picks-scoreboard">
      <div class="picks-sb-col">
        <div class="picks-sb-label">LLM Record</div>
        <div class="picks-sb-record">${llmRecord}</div>
        <div class="picks-sb-sub">${finals.length} games decided</div>
      </div>
      <div class="picks-sb-vs">VS</div>
      <div class="picks-sb-col">
        <div class="picks-sb-label">Your Record</div>
        <div class="picks-sb-record you" id="picks-user-record">${getUserRecord().str}</div>
        <div class="picks-sb-sub">Week ${LIVE_WEEK_NUM}</div>
      </div>
      <div class="picks-sb-col" style="border-left:1px solid var(--border)">
        <div class="picks-sb-label">Games</div>
        <div class="picks-sb-record" style="font-size:28px">${total - finals.length}</div>
        <div class="picks-sb-sub">remaining</div>
      </div>
    </div>

    <div class="picks-controls">
      <select class="week-select">
        <option selected>Week 1 | Season Opener</option>
        <option disabled>Week 2 (upcoming)</option>
      </select>
      <button class="filter-btn ${state.picksFilter === 'all' ? 'active' : ''}" onclick="setPicksFilter('all')">All</button>
      <button class="filter-btn ${state.picksFilter === 'fav' ? 'active' : ''}" onclick="setPicksFilter('fav')">${state.favoriteTeam || 'Fav Team'}</button>
      <button class="filter-btn ${state.picksFilter === 'tnf' ? 'active' : ''}" onclick="setPicksFilter('tnf')">TNF</button>
      <button class="filter-btn ${state.picksFilter === 'snf' ? 'active' : ''}" onclick="setPicksFilter('snf')">SNF</button>
      <button class="filter-btn ${state.picksFilter === 'mnf' ? 'active' : ''}" onclick="setPicksFilter('mnf')">MNF</button>
      <button class="sort-btn ${state.picksSorted ? 'active' : ''}" onclick="togglePicksSort()">
        ${state.picksSorted ? '↓ Confidence' : 'Sort by Confidence'}
      </button>
    </div>

    ${renderWeeklyGamesFiltered()}
  `;

  animateGauges(el);
}

function setPicksFilter(f) {
  state.picksFilter = f;
  renderWeeklyPicks();
}
function togglePicksSort() {
  state.picksSorted = !state.picksSorted;
  renderWeeklyPicks();
}

function renderWeeklyGamesFiltered() {
  let games = [...currentGames()];

  // Filter
  if (state.picksFilter === 'fav' && state.favoriteTeam) {
    games = games.filter(g => g.away === state.favoriteTeam || g.home === state.favoriteTeam);
  } else if (state.picksFilter === 'tnf') {
    games = games.filter(g => g.slot === 'Thursday Night Football');
  } else if (state.picksFilter === 'snf') {
    games = games.filter(g => g.slot === 'Sunday Night Football');
  } else if (state.picksFilter === 'mnf') {
    games = games.filter(g => g.slot === 'Monday Night Football');
  }

  // Sort
  if (state.picksSorted) {
    games.sort((a, b) => b.prediction.confidence - a.prediction.confidence);
    return `<div style="display:flex;flex-direction:column;gap:8px">${games.map(g => renderGameCard(g)).join('')}</div>`;
  }

  // Group by slot
  const liveGames = games.filter(g => g.status === 'live');
  const rest = groupGamesBySlot(games.filter(g => g.status !== 'live'));
  let html = '';
  if (liveGames.length) {
    html += `<div class="day-group-header"><span class="live-dot"></span>LIVE NOW</div>`;
    html += `<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">${liveGames.map(g => renderGameCard(g)).join('')}</div>`;
  }
  Object.entries(rest).forEach(([slot, gs]) => {
    html += `<div class="day-group-header">${slot}</div>`;
    html += `<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">${gs.map(g => renderGameCard(g)).join('')}</div>`;
  });
  return html || '<div class="text-muted" style="padding:20px;text-align:center">No games match this filter.</div>';
}

// === GRIDIRON TIMES ===
// === GAME PAGE ===
function navigateToGame(gameId) {
  state.currentGame = gameId;
  state.page = 'game';

  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  document.getElementById('page-game').classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));

  renderGamePage(gameId);
}

async function renderLiveGamePage(game, el) {
  const awayTeam = NFL_TEAMS[game.away];
  const homeTeam = NFL_TEAMS[game.home];

  el.innerHTML = `<div class="back-link" onclick="goBack()">← Back</div>
    <div style="padding:60px;text-align:center;color:var(--text-muted)">Loading...</div>`;

  const livePred = await fetchLivePrediction(game.home, game.away);
  if (livePred) Object.assign(game.prediction, livePred, { live: true });

  // Pick/confidence stay sourced from fetchLivePrediction above — /api/analyze
  // computes "confidence" as distance from a 50/50 split (|prob-0.5|*200),
  // a different scale than the pick-probability convention used everywhere
  // else in this app. Overwriting with it here produced nonsense values like
  // "7%" for a legitimate 54%-favorite pick. Claude's text only supplies analysis prose.
  let liveAnalysis = null;
  if (state.apiKey) {
    liveAnalysis = await apiFetch(`/analyze/${game.home}/${game.away}`, state.apiKey).catch(() => null);
  }

  const pickTeam = NFL_TEAMS[game.prediction.pick] || homeTeam;
  const rgb = hexToRgb(pickTeam.primary);
  const tintBg = rgb ? `rgba(${rgb.r},${rgb.g},${rgb.b},0.08)` : 'var(--bg-card)';

  el.innerHTML = `
    <div class="back-link" onclick="goBack()">← Back</div>

    <div class="quick-pick-banner" style="background:${tintBg}">
      <div>
        <div class="quick-pick-team" style="color:${pickTeam.primary}">${pickTeam.name}</div>
        <div class="quick-pick-sub">${game.away} @ ${game.home} · ${game.date} · ${game.network || ''}</div>
      </div>
      <div class="quick-pick-right">
        <div style="text-align:center">
          <div class="confidence-bar-wrap" style="max-width:80px;height:6px"><div class="confidence-bar" style="width:${game.prediction.confidence}%"></div></div>
          <div class="confidence-pct" style="font-size:18px;margin-top:4px">${game.prediction.confidence}%</div>
        </div>
        <span class="tier-tag ${tierClass(game.prediction.tier)}" style="font-size:13px;padding:4px 10px">${game.prediction.tier}</span>
      </div>
    </div>

    ${sectionHeader('📊 Live Model Prediction')}
    <div class="card" style="padding:20px">
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">
        <span style="color:${awayTeam.primary};font-weight:700">${awayTeam.name}</span>
        <span style="font-size:20px;font-weight:800">${game.status !== 'upcoming' ? (game.awayScore ?? '—') : ''}</span>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0">
        <span style="color:${homeTeam.primary};font-weight:700">${homeTeam.name}</span>
        <span style="font-size:20px;font-weight:800">${game.status !== 'upcoming' ? (game.homeScore ?? '—') : ''}</span>
      </div>
      ${game.status === 'live' ? `<div style="color:var(--text-muted);font-size:12px;margin-top:8px"><span class="live-dot"></span> LIVE Q${game.liveQuarter} ${game.liveTime}</div>` : ''}

      ${liveAnalysis
        ? `<div class="llm-analysis" style="margin-top:16px">${parseMarkdown(liveAnalysis.analysis)}</div>`
        : `<div style="color:var(--text-muted);font-size:12px;margin-top:16px">Add your Anthropic API key in Settings for full written analysis of this game.</div>`
      }
    </div>
  `;
}

async function renderGamePage(gameId) {
  const game = findGame(gameId);
  if (!game) return;

  const el = document.getElementById('page-game');

  // Real (ESPN-sourced) games skip the hand-written mock analysis system
  // entirely — MOCK_LLM_ANALYSES/generateGenericAnalysis expect mock-only
  // fields (predictedScore, weather, homePPG) that real games don't have.
  if (game.live) {
    return renderLiveGamePage(game, el);
  }

  const awayTeam = NFL_TEAMS[game.away];
  const homeTeam = NFL_TEAMS[game.home];

  // Show loading state while fetching
  el.innerHTML = `<div class="back-link" onclick="goBack()">← Back to Weekly Picks</div>
    <div style="padding:60px;text-align:center;color:var(--text-muted)">Loading analysis...</div>`;

  // Live GBM numbers (pick/confidence/tier) — no API key required, always current
  const livePred = await fetchLivePrediction(game.home, game.away);
  if (livePred) Object.assign(game.prediction, livePred, { live: true });

  // Live LLM analysis text — only when a real Anthropic key is set; otherwise
  // falls back to pre-written mock analysis (the numbers above stay live either way)
  let liveData = null;
  if (state.apiKey) {
    liveData = await apiFetch(`/analyze/${game.home}/${game.away}`, state.apiKey).catch(() => null);
  }

  const llmData = getLLMAnalysis(gameId);

  // Pick/confidence stay sourced from fetchLivePrediction above — /api/analyze's
  // "confidence" is a differently-scaled metric (distance from 50/50), not the
  // pick-probability convention used everywhere else. Only take the analysis text.
  if (liveData) {
    llmData.analysis = liveData.analysis;
  }

  const pickTeam = NFL_TEAMS[game.prediction.pick] || homeTeam;
  const rgb = hexToRgb(pickTeam.primary);
  const tintBg = rgb ? `rgba(${rgb.r},${rgb.g},${rgb.b},0.08)` : 'var(--bg-card)';
  const otherTeam = game.prediction.pick === game.away ? homeTeam : awayTeam;

  // Related games
  const relatedHtml = (llmData.relatedGames || []).map(rId => {
    const rg = MOCK_GAMES.find(g => g.id === rId);
    if (!rg) return '';
    return `
      <div class="card" style="padding:12px 16px;cursor:pointer;display:flex;align-items:center;justify-content:space-between" onclick="navigateToGame('${rg.id}')">
        <span style="font-family:'Manrope',sans-serif;font-weight:700;font-size:15px">${rg.away} @ ${rg.home}</span>
        <span style="font-size:12px;color:var(--text-muted)">${rg.slot} · ${rg.network}</span>
        <span style="font-size:12px;color:var(--text-secondary)">→</span>
      </div>
    `;
  }).join('');

  el.innerHTML = `
    <div class="back-link" onclick="goBack()">← Back to Weekly Picks</div>

    <div class="quick-pick-banner" style="background:${tintBg}">
      <div>
        <div class="quick-pick-team" style="color:${pickTeam.primary}">${pickTeam.name}</div>
        <div class="quick-pick-sub">${game.away} @ ${game.home} · ${game.date} · ${game.network}</div>
      </div>
      <div class="quick-pick-right">
        <div style="text-align:center">
          <div class="confidence-bar-wrap" style="max-width:80px;height:6px"><div class="confidence-bar" style="width:${game.prediction.confidence}%"></div></div>
          <div class="confidence-pct" style="font-size:18px;margin-top:4px">${game.prediction.confidence}%</div>
        </div>
        <span class="tier-tag ${tierClass(game.prediction.tier)}" style="font-size:13px;padding:4px 10px">${game.prediction.tier}</span>
        ${game.status === 'final' ? `<span class="${game.prediction.correct ? 'badge-correct' : 'badge-wrong'}" style="font-size:20px">${game.prediction.correct ? '✔' : '✘'}</span>` : ''}
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 360px;gap:24px">
      <div>
        ${sectionHeader('📊 Full Analysis')}
        <div class="card" style="padding:20px">
          <div class="llm-analysis" id="llm-stream-content">
            <div style="color:var(--text-muted);font-size:13px">Loading analysis...</div>
          </div>
          <div class="contrarian-section" style="border-left-color:${otherTeam.primary};background:rgba(0,0,0,0.15)">
            <div class="contrarian-title">The case for ${otherTeam.name}</div>
            ${parseMarkdown(llmData.contrarian)}
          </div>
        </div>

        ${sectionHeader('🆚 Head-to-Head History')}
        <div class="card" style="overflow:hidden">
          <table class="h2h-table">
            <thead>
              <tr>
                <th>Year</th>
                <th>Winner</th>
                <th>Score</th>
                <th>Location</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              ${llmData.h2h.map(h => {
                const isPickWinner = h.winner === game.prediction.pick;
                return `
                  <tr ${isPickWinner ? 'class="winner-row"' : ''}>
                    <td>${h.year}</td>
                    <td class="${isPickWinner ? 'h2h-winner' : ''}" style="${isPickWinner ? `color:${pickTeam.primary}` : ''}">${NFL_TEAMS[h.winner]?.name || h.winner}</td>
                    <td>${h.score}</td>
                    <td>${h.location}</td>
                    <td class="h2h-note">${h.note}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>

        ${relatedHtml ? `${sectionHeader('🔗 Other Games to Watch')}${relatedHtml}` : ''}
      </div>

      <div>
        ${sectionHeader('⚔️ Key Matchups')}
        <div class="card" style="padding:16px">
          <div class="matchup-grid">
            ${llmData.keyMatchups.map(m => {
              const leftPct = Math.round(m.homeRating / (m.homeRating + m.awayRating) * 100);
              return `
                <div class="matchup-row">
                  <div class="matchup-player">
                    <span class="matchup-name">${m.homePlayer}</span>
                    <span class="matchup-pos">${m.homePos}</span>
                    <span class="matchup-stat">${m.homeStat}</span>
                  </div>
                  <div class="matchup-bars">
                    <div class="matchup-bar-row">
                      <div class="matchup-bar-left" style="width:${leftPct}%"></div>
                      <div class="matchup-bar-right" style="width:${100-leftPct}%"></div>
                    </div>
                    <div class="matchup-llm">${m.llm}</div>
                  </div>
                  <div class="matchup-player right">
                    <span class="matchup-name">${m.awayPlayer}</span>
                    <span class="matchup-pos">${m.awayPos}</span>
                    <span class="matchup-stat">${m.awayStat}</span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        ${sectionHeader('📡 Team Scores')}
        <div class="card team-scores-section" id="game-radar-container">
          <div style="color:var(--text-muted);font-size:12px;padding:20px;text-align:center">Loading scores...</div>
        </div>

        ${sectionHeader('🌤️ Weather')}
        <div class="card">
          ${renderWeatherWidget(game, llmData)}
        </div>
      </div>
    </div>
  `;

  // Stream the analysis
  const streamEl = document.getElementById('llm-stream-content');
  if (streamEl) {
    streamEl.innerHTML = '';
    streamText(llmData.analysis, (text) => {
      streamEl.innerHTML = parseMarkdown(text);
    }, null);
  }

  // Load radar chart
  const radarContainer = document.getElementById('game-radar-container');
  if (radarContainer) {
    renderTeamScoresCompare(game.home, game.away, radarContainer);
  }
}

function renderWeatherWidget(game, llmData) {
  const homeTeam = NFL_TEAMS[game.home];
  const w = llmData.weather || game.weather;

  if (homeTeam.dome) {
    return `
      <div class="weather-dome">
        <span>🏟️</span>
        <div>
          <div style="font-weight:600;font-size:13px">Indoors — ${homeTeam.stadium}</div>
          <div style="font-size:11px;color:var(--text-muted)">Climate controlled, no weather impact</div>
        </div>
      </div>
    `;
  }
  if (!w) return `<div class="weather-dome"><span>🌡️</span><span style="font-size:13px;color:var(--text-muted)">Weather data unavailable</span></div>`;

  const icon = w.conditions.toLowerCase().includes('sunny') || w.conditions.toLowerCase().includes('clear') ? '☀️'
    : w.conditions.toLowerCase().includes('rain') ? '🌧️'
    : w.conditions.toLowerCase().includes('snow') ? '❄️'
    : w.conditions.toLowerCase().includes('overcast') || w.conditions.toLowerCase().includes('cloudy') ? '⛅'
    : '🌤️';

  return `
    <div class="weather-widget">
      <span class="weather-icon">${icon}</span>
      <div>
        <div class="weather-temp">${w.temp}°F</div>
        <div class="weather-conditions">${w.conditions}</div>
        <div class="weather-wind">Wind: ${w.wind} mph · ${homeTeam.stadium}</div>
      </div>
    </div>
  `;
}

function goBack() {
  navigateTo('picks');
}

// === SEASON OUTLOOK ===
async function renderSeasonOutlook() {
  const el = document.getElementById('page-season');
  el.innerHTML = `<div class="page-header"><div><div class="page-title">Season Outlook</div><div class="page-subtitle">2026 NFL Season</div></div></div><div style="padding:60px;text-align:center;color:var(--text-muted)">Simulating the real bracket against the live model...</div>`;

  const bracket = await computeRealPlayoffBracket();
  if (state.page !== 'season') return;

  el.innerHTML = `
    <div class="dnr-curtain dnr-curtain-left"></div>
    <div class="dnr-curtain dnr-curtain-right"></div>
    <div class="page-header">
      <div>
        <div class="page-title">Season Outlook</div>
        <div class="page-subtitle">2026 NFL Season — real standings, real seeding, bracket simulated against the live model</div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" onclick="toggleTheme()">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
    </div>

    ${sectionHeader('🏆 Super Bowl LXI Prediction')}
    ${renderSuperBowlTeaser(bracket, 'season')}

    ${sectionHeader('🎯 Real Playoff Bracket')}
    ${renderPlayoffBracket(bracket)}

    ${sectionHeader('📊 Real Division Standings')}
    ${renderStandings(bracket.standings)}

    ${sectionHeader('🔥 Real Playoff Bubble Watch')}
    ${renderBubbleSection(bracket)}

    ${sectionHeader('🏅 Award Predictions')}
    ${renderAwards()}
  `;

  animateStandingsNumbers(el);
}

// Compact, text-only entry point to the full Super Bowl page — the full
// animated reveal now lives there exclusively, since duplicating its fixed
// element ids (sb-team-afc, etc.) on two simultaneously-mounted pages would
// make the two instances fight over which one an update actually targets.
function renderSuperBowlTeaser(bracket, fromPage) {
  const sb = bracket.superBowl;
  const afcTeam = NFL_TEAMS[sb.afc], nfcTeam = NFL_TEAMS[sb.nfc], winnerTeam = NFL_TEAMS[sb.winner];
  return `
    <div class="card gotw-card" style="cursor:pointer;padding:16px 20px" onclick="navigateToSuperBowl('${fromPage}')">
      <div class="gotw-label" onclick="event.stopPropagation(); dropClueNote('The ___, the Moon, the Earth')">🏆 Super Bowl LXI Prediction</div>
      <div style="display:flex;align-items:center;gap:16px;margin-top:8px">
        <div class="gotw-team-abbr" style="color:${afcTeam.primary}">${sb.afc}</div>
        <div style="color:var(--text-muted);font-size:13px">vs</div>
        <div class="gotw-team-abbr" style="color:${nfcTeam.primary}">${sb.nfc}</div>
      </div>
      <div class="gotw-meta" style="margin-top:10px">
        <span>Live model favors ${winnerTeam.city}${sb.confidence != null ? ` at ${sb.confidence}%` : ''}</span>
        <span class="gotw-cta">Full Breakdown →</span>
      </div>
    </div>
  `;
}

// 3D-tilt effect: the card subtly rotates toward the cursor as it moves over it.
function bindTiltEffect(elements) {
  elements.forEach(card => {
    card.addEventListener('mousemove', (e) => {
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform = `perspective(600px) rotateY(${px * 16}deg) rotateX(${-py * 16}deg)`;
    });
    card.addEventListener('mouseleave', () => { card.style.transform = ''; });
  });
}

// Odometer-style count-up for standings W/L/point-diff numbers on page load.
function animateStandingsNumbers(root) {
  root.querySelectorAll('.standings-table td:not(:first-child)').forEach(td => {
    const raw = td.textContent.trim();
    const num = parseFloat(raw.replace(/[+,]/g, ''));
    if (!Number.isFinite(num)) return;
    const sign = raw.startsWith('+') ? '+' : '';
    const start = performance.now();
    const duration = 700;
    function tick(now) {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = Math.round(num * eased);
      td.textContent = (sign && val >= 0 ? '+' : '') + val;
      if (p < 1) requestAnimationFrame(tick);
      else td.textContent = raw;
    }
    requestAnimationFrame(tick);
  });
}

function renderSuperBowlReveal(bracket) {
  const sb = bracket.superBowl;
  const afcTeam = NFL_TEAMS[sb.afc];
  const nfcTeam = NFL_TEAMS[sb.nfc];
  const afcEntry = (bracket.standings || []).find(t => t.team === sb.afc);
  const nfcEntry = (bracket.standings || []).find(t => t.team === sb.nfc);
  const winnerTeam = NFL_TEAMS[sb.winner];
  const loserTeam = sb.winner === sb.afc ? nfcTeam : afcTeam;

  // Scope the aurora backdrop to the REAL two teams in this matchup — not
  // the user's favorite team — so the glow actually means something here.
  const winRgb = hexToRgb(winnerTeam.primary) || { r: 255, g: 215, b: 0 };
  const loseRgb = hexToRgb(loserTeam.primary) || { r: 120, g: 180, b: 255 };
  const auroraVars = `--sb-win-rgb:${winRgb.r},${winRgb.g},${winRgb.b};--sb-lose-rgb:${loseRgb.r},${loseRgb.g},${loseRgb.b}`;

  return `
    <div class="super-bowl-reveal" id="sb-reveal" style="${auroraVars}" onclick="dropClueNote('The ___, the Moon, the Earth')">
      <canvas id="sb-confetti-canvas"></canvas>
      <div class="sb-backdrop"></div>
      <div class="sb-lxi-watermark">LXI</div>
      <div class="sb-content">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.12em;color:var(--text-muted);margin-bottom:24px">Super Bowl LXI Prediction</div>
        <div class="sb-teams-row">
          <div class="sb-team" id="sb-team-afc">
            <div class="sb-team-logo-ring${sb.winner === sb.afc ? ' winner' : ''}" style="--ring-color:${afcTeam.primary}">
              <img class="sb-team-logo" src="${teamLogoUrl(sb.afc)}" alt="${sb.afc}">
            </div>
            <div class="sb-team-abbr ${sb.winner === sb.afc ? 'winner' : ''}" style="${sb.winner === sb.afc ? '' : `color:${afcTeam.primary}`}">${sb.afc}</div>
            <div class="sb-team-label">AFC Champion</div>
          </div>
          <div class="sb-vs">VS</div>
          <div class="sb-team home-sb" id="sb-team-nfc">
            <div class="sb-team-logo-ring${sb.winner === sb.nfc ? ' winner' : ''}" style="--ring-color:${nfcTeam.primary}">
              <img class="sb-team-logo" src="${teamLogoUrl(sb.nfc)}" alt="${sb.nfc}">
            </div>
            <div class="sb-team-abbr ${sb.winner === sb.nfc ? 'winner' : ''}" style="${sb.winner === sb.nfc ? '' : `color:${nfcTeam.primary}`}">${sb.nfc}</div>
            <div class="sb-team-label">NFC Champion</div>
          </div>
        </div>
        <div class="sb-records-line">${afcEntry ? `${sb.afc} (${afcEntry.record})` : sb.afc} vs ${nfcEntry ? `${sb.nfc} (${nfcEntry.record})` : sb.nfc}</div>
        <div class="sb-reveal-text" id="sb-text"></div>
        <div class="sb-score" id="sb-score">Live model favors ${NFL_TEAMS[sb.winner].city}${sb.confidence != null ? ` at ${sb.confidence}% confidence` : ''}</div>
      </div>
      <button class="sb-replay-btn" onclick="event.stopPropagation(); runSuperBowlAnimation(REAL_PLAYOFF_BRACKET_CACHE)">↺ Replay</button>
    </div>

    <!-- Path modal -->
    <div id="path-modal-overlay" style="display:none" class="modal-overlay" onclick="closeSBPath(event)">
      <div class="modal-box" style="max-width:700px" onclick="event.stopPropagation()">
        <div class="modal-title" id="path-modal-title">Path to Super Bowl</div>
        <div class="modal-subtitle">Real bracket, round-by-round</div>
        <div class="path-timeline" id="path-modal-content"></div>
        <div class="modal-actions"><button class="btn-secondary" onclick="closeSBPath()">Close</button></div>
      </div>
    </div>
  `;
}

function runSuperBowlAnimation(bracket) {
  if (!bracket) return;
  const sb = bracket.superBowl;
  const afcEl = document.getElementById('sb-team-afc');
  const nfcEl = document.getElementById('sb-team-nfc');
  const textEl = document.getElementById('sb-text');
  const scoreEl = document.getElementById('sb-score');

  if (!afcEl) return;

  afcEl.classList.remove('visible');
  nfcEl.classList.remove('visible');
  if (textEl) textEl.textContent = '';
  if (scoreEl) scoreEl.classList.remove('visible');

  setTimeout(() => { afcEl.classList.add('visible'); }, 200);
  setTimeout(() => { nfcEl.classList.add('visible'); }, 500);

  const sentence = `Real seeding, real model, every round simulated game-by-game: ${NFL_TEAMS[sb.afc].name} out of the AFC, ${NFL_TEAMS[sb.nfc].name} out of the NFC, and the live model gives ${NFL_TEAMS[sb.winner].name} the edge in Super Bowl LXI.`;

  setTimeout(() => {
    if (textEl) {
      streamText(sentence, (t) => { textEl.textContent = t; }, () => {
        setTimeout(() => {
          if (scoreEl) scoreEl.classList.add('visible');
          const winTeam = NFL_TEAMS[sb.winner];
          startConfetti(winTeam.primary, winTeam.secondary, 'sb-confetti-canvas');
        }, 400);
      });
    }
  }, 1200);
}

let SUPER_BOWL_ARTICLE_CACHE = null;
async function loadSuperBowlArticle(bracket) {
  if (SUPER_BOWL_ARTICLE_CACHE) return SUPER_BOWL_ARTICLE_CACHE;
  if (!state.apiKey) return null;
  const sb = bracket.superBowl;
  const result = await apiFetch(`/super-bowl/article?afc=${sb.afc}&nfc=${sb.nfc}&winner=${sb.winner}&confidence=${sb.confidence ?? ''}&week=${LIVE_WEEK_NUM}`, state.apiKey);
  if (result) SUPER_BOWL_ARTICLE_CACHE = result;
  return SUPER_BOWL_ARTICLE_CACHE;
}

// Diagonal 2-team theatrical card showing each champion's full real
// round-by-round path — same source of truth as the bracket and the
// existing showSBPath modal, so the three can never disagree.
function renderSuperBowlPathCard(bracket) {
  const sb = bracket.superBowl;
  const afcSeed = Object.values(bracket.AFC.seeds).find(s => s.team === sb.afc);
  const nfcSeed = Object.values(bracket.NFC.seeds).find(s => s.team === sb.nfc);
  const afcPath = buildRealPath(sb.afc, bracket) || [];
  const nfcPath = buildRealPath(sb.nfc, bracket) || [];
  const roundIcon = { 'Wild Card': '🏈', 'Divisional': '⚔️', 'Conference Championship': '🔥' };

  function half(team, seed, path, confLabel) {
    const t = NFL_TEAMS[team];
    const isWinner = team === sb.winner;
    return `
      <div class="sb-path-half${isWinner ? ' sb-path-half-winner' : ''}" style="--half-color:${t.primary}" onclick="showSBPath('${team}')">
        ${isWinner ? '<div class="sb-path-winner-tag">🏆 Model Pick</div>' : ''}
        <div class="sb-path-conf-label">${confLabel}</div>
        <div class="sb-path-team-head">
          <div class="sb-path-seed" style="background:${t.primary}">${seed ? seed.seed : '?'}</div>
          <img class="sb-path-logo" src="${teamLogoUrl(team)}" alt="${team}">
          <div>
            <div class="gotw-team-abbr" style="color:${t.primary}">${team}</div>
            <div class="gotw-team-name">${t.name}</div>
          </div>
        </div>
        <div class="sb-path-rounds">
          ${path.map(step => `
            <div class="gt-storyline">
              <span class="gt-storyline-icon">${step.bye ? '🎟️' : (roundIcon[step.round] || '🏈')}</span>
              <div class="gt-storyline-text"><strong>${step.round}:</strong> ${step.bye ? 'First-round bye' : step.outcome}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  return `
    <div class="card gotw-card division-race-card division-race-spicy sb-path-card" style="background:${buildDivisionRaceBackground([{ team: sb.afc }, { team: sb.nfc }])}">
      <div class="division-race-shimmer"></div>
      <div class="sb-path-halves">
        ${half(sb.afc, afcSeed, afcPath, 'AFC')}
        <div class="sb-path-vs">VS</div>
        ${half(sb.nfc, nfcSeed, nfcPath, 'NFC')}
      </div>
    </div>
  `;
}

// Compares the real predicted matchup against the one remembered from the
// user's last visit (localStorage, since this needs to survive a reload —
// the in-memory bracket cache doesn't). Always re-persists the current
// matchup; only shows a toast when something actually changed.
function checkSuperBowlMatchupChange(bracket) {
  const sb = bracket.superBowl;
  let prev = null;
  try { prev = JSON.parse(localStorage.getItem('sbLastMatchup') || 'null'); } catch (e) { prev = null; }
  try { localStorage.setItem('sbLastMatchup', JSON.stringify({ afc: sb.afc, nfc: sb.nfc })); } catch (e) {}
  if (!prev) return;

  const afcChanged = prev.afc !== sb.afc;
  const nfcChanged = prev.nfc !== sb.nfc;
  if (!afcChanged && !nfcChanged) return;

  const parts = [];
  if (afcChanged) parts.push(`AFC pick is now ${sb.afc} (was ${prev.afc})`);
  if (nfcChanged) parts.push(`NFC pick is now ${sb.nfc} (was ${prev.nfc})`);
  showSuperBowlMatchupToast(parts.join(', '));
}

function showSuperBowlMatchupToast(message) {
  let stack = document.getElementById('badge-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'badge-toast-stack';
    document.body.appendChild(stack);
  }
  const el = document.createElement('div');
  el.className = 'sb-matchup-toast';
  el.innerHTML = `
    <div class="sb-matchup-toast-icon">🏆</div>
    <div class="badge-vault-text">
      <div class="badge-vault-label">Super Bowl Pick Changed</div>
      <div class="curse-strike-desc">${message}</div>
    </div>
  `;
  stack.appendChild(el);
  requestAnimationFrame(() => el.classList.add('visible'));
  setTimeout(() => {
    el.classList.remove('visible');
    setTimeout(() => el.remove(), 400);
  }, 5000);
}

async function renderSuperBowlPage() {
  const el = document.getElementById('page-superbowl');
  const backTargets = { dashboard: 'Dashboard', season: 'Season Outlook', playoff: 'Playoff Picture' };
  const fromPage = state.sbFromPage || 'dashboard';
  const backLabel = backTargets[fromPage] || 'Dashboard';
  el.innerHTML = `<div class="back-link" onclick="navigateTo('${fromPage}')">← Back to ${backLabel}</div><div style="padding:60px;text-align:center;color:var(--text-muted)">Simulating the real bracket against the live model...</div>`;

  const bracket = await computeRealPlayoffBracket();
  if (state.page !== 'superbowl') return;

  const sb = bracket.superBowl;
  document.title = `${sb.afc} vs ${sb.nfc} — Super Bowl Prediction`;
  checkSuperBowlMatchupChange(bracket);

  const sbPred = await fetchLivePrediction(sb.afc, sb.nfc);
  const tier = sb.confidence != null ? predictionTier(sb.confidence) : null;

  let article = SUPER_BOWL_ARTICLE_CACHE;
  if (!article && state.apiKey) article = await loadSuperBowlArticle(bracket);
  if (state.page !== 'superbowl') return;

  el.innerHTML = `
    <div class="back-link" onclick="navigateTo('${fromPage}')">← Back to ${backLabel}</div>
    <div class="page-header">
      <div>
        <div class="page-title sb-page-title"><span class="sb-page-title-trophy">🏆</span> Super Bowl</div>
        <div class="page-subtitle">Real standings, real seeding, bracket simulated game-by-game against the live model</div>
      </div>
    </div>

    ${renderSuperBowlReveal(bracket)}

    ${sectionHeader('🛤️ Path to the Super Bowl')}
    ${renderSuperBowlPathCard(bracket)}

    ${sectionHeader('📊 Real Team Comparison')}
    <div class="card" style="padding:20px" id="sb-compare-card">
      <div style="color:var(--text-muted);font-size:13px">Loading real team scores...</div>
    </div>

    ${sectionHeader('🔮 Model Confidence & Top Factors')}
    <div class="card" style="padding:20px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
        <span style="font-size:13px;color:var(--text-secondary)">Model favors <strong style="color:${NFL_TEAMS[sb.winner].primary}">${NFL_TEAMS[sb.winner].name}</strong></span>
        ${tier ? `<span class="tier-tag sb-tier-badge-gold">${tier}</span>` : ''}
      </div>
      <div class="sb-confidence-meter-track">
        <div class="sb-confidence-meter-fill" style="width:${sb.confidence || 0}%"></div>
      </div>
      <div style="font-size:12px;color:var(--text-muted);margin:6px 0 14px">${sb.confidence != null ? `${sb.confidence}% confidence` : 'No real confidence available'}</div>
      ${sbPred?.topFactors?.length ? sbPred.topFactors.slice(0, 5).map(f => `
        <div class="gt-storyline">
          <span class="gt-storyline-icon">📈</span>
          <div class="gt-storyline-text"><strong>${f.feature.replace(/_/g, ' ')}</strong> — relative impact ${f.impact.toFixed(2)}</div>
        </div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No real factor breakdown available for this matchup.</div>`}
    </div>

    ${sectionHeader('📰 ' + (article ? article.headline : 'The Breakdown'))}
    <div class="card sb-article-card" style="padding:24px">
      ${article ? `<div class="sb-article-byline">By the Model · Super Bowl LXI Preview</div>` : ''}
      ${article
        ? `<div class="hot-take-reasoning-full" style="white-space:pre-line">${article.article}</div>`
        : `<div class="gt-narrative" style="color:var(--text-muted)">${state.apiKey ? 'Generating a real article from these real stats...' : 'Add your Anthropic API key in Settings to generate a real article about this matchup.'}</div>`}
    </div>
  `;

  setTimeout(() => runSuperBowlAnimation(bracket), 300);
  bindTiltEffect(el.querySelectorAll('.sb-path-half'));

  const compareEl = document.getElementById('sb-compare-card');
  if (compareEl) {
    await renderTeamScoresCompare(sb.afc, sb.nfc, compareEl, { showWinners: true });
    if (state.page !== 'superbowl') return;
    const afcEntry = (bracket.standings || []).find(t => t.team === sb.afc);
    const nfcEntry = (bracket.standings || []).find(t => t.team === sb.nfc);
    compareEl.insertAdjacentHTML('beforeend', `
      <div style="font-size:11px;color:var(--text-muted);margin-top:10px;text-align:center">
        ${afcEntry ? `${sb.afc} ${afcEntry.record} · Elo ${Math.round(afcEntry.elo)}` : sb.afc}
        &nbsp;vs&nbsp;
        ${nfcEntry ? `${sb.nfc} ${nfcEntry.record} · Elo ${Math.round(nfcEntry.elo)}` : sb.nfc}
      </div>
    `);
  }

}

function renderPlayoffBracket(bracket) {
  const renderConf = (conf, cr) => `
    <div class="bracket-conf">
      <div class="bracket-conf-title">${conf}</div>
      <div class="card" style="overflow:hidden">
        ${Object.values(cr.seeds).map(s => {
          const team = NFL_TEAMS[s.team];
          const isSF = s.team === state.favoriteTeam;
          return `
            <div class="bracket-seed-row">
              <div class="seed-num">${s.seed}</div>
              <div class="seed-team" style="color:${isSF ? 'var(--accent)' : team.primary}">${s.team}</div>
              <div class="seed-record">${s.record}</div>
              ${s.seed === 1 ? '<span class="bye-badge">BYE</span>' : '<div style="width:32px"></div>'}
              <button class="path-btn" onclick="showSBPath('${s.team}')">See Path</button>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  return `
    <div class="bracket-container" style="margin-bottom:8px">
      ${renderConf('AFC', bracket.AFC)}
      ${renderConf('NFC', bracket.NFC)}
    </div>
  `;
}

// Reconstructs a team's real journey through the already-simulated bracket —
// same source of truth as the bracket display itself, so this can't diverge.
// The team's own chance to win a matchup, from the winner's confidence.
function pathPct(conf, won) {
  return conf == null ? '' : ` · ${won ? conf : 100 - conf}% to win`;
}

function buildRealPath(team, bracket = REAL_PLAYOFF_BRACKET_CACHE) {
  if (!bracket) return null;
  const cr = Object.values(bracket.AFC.seeds).some(s => s.team === team) ? bracket.AFC : bracket.NFC;
  const seedObj = Object.values(cr.seeds).find(s => s.team === team);
  if (!seedObj) return null;

  const steps = [];
  if (seedObj.seed === 1) {
    steps.push({ round: 'Wild Card', bye: true });
  } else {
    const idx = cr.wcPairs.findIndex(p => p.top.team === team || p.bot.team === team);
    if (idx === -1) return steps;
    const pair = cr.wcPairs[idx];
    const opp = pair.top.team === team ? pair.bot : pair.top;
    const won = cr.wcWinners[idx].team === team;
    steps.push({ round: 'Wild Card', outcome: `${won ? 'Beat' : 'Lost to'} #${opp.seed} ${opp.team}${pathPct(cr.wcConfidences[idx], won)}` });
    if (!won) return steps;
  }

  const divIdx = cr.divPairs.findIndex(p => p.top.team === team || p.bot.team === team);
  if (divIdx === -1) return steps;
  const divPair = cr.divPairs[divIdx];
  const divOpp = divPair.top.team === team ? divPair.bot : divPair.top;
  const divWon = cr.divWinners[divIdx].team === team;
  steps.push({ round: 'Divisional', outcome: `${divWon ? 'Beat' : 'Lost to'} #${divOpp.seed} ${divOpp.team}${pathPct(cr.divConfidences[divIdx], divWon)}` });
  if (!divWon) return steps;

  const otherDivWinner = cr.divWinners.find(w => w.team !== team);
  const confWon = cr.confChamp.team === team;
  steps.push({ round: 'Conference Championship', outcome: `${confWon ? 'Beat' : 'Lost to'} #${otherDivWinner.seed} ${otherDivWinner.team}${pathPct(cr.confChampConfidence, confWon)}` });
  if (!confWon) return steps;

  const sb = bracket.superBowl;
  const sbOpp = sb.afc === team ? sb.nfc : sb.afc;
  const sbWon = sb.winner === team;
  steps.push({ round: 'Super Bowl LXI', outcome: `${sbWon ? 'Beat' : 'Lost to'} ${sbOpp}${pathPct(sb.confidence, sbWon)}` });
  return steps;
}

function showSBPath(team) {
  const path = buildRealPath(team);
  if (!path) return;

  document.getElementById('path-modal-title').textContent = `${NFL_TEAMS[team].name} — Real Path to Super Bowl`;
  document.getElementById('path-modal-content').innerHTML = path.map(step => `
    <div class="path-step">
      <div class="path-round-label">${step.round}</div>
      <div class="path-game-box">
        ${step.bye ? `<div class="path-bye">BYE</div>` : `<div class="path-outcome">${step.outcome}</div>`}
      </div>
    </div>
  `).join('');

  document.getElementById('path-modal-overlay').style.display = 'flex';
}

function closeSBPath(e) {
  if (!e || e.target === document.getElementById('path-modal-overlay')) {
    document.getElementById('path-modal-overlay').style.display = 'none';
  }
}

function renderStandings(standings) {
  const byTeam = {};
  standings.forEach(t => { byTeam[t.team] = t; });
  const divs = ['East', 'North', 'South', 'West'];
  const confTeams = Object.keys(NFL_TEAMS).filter(t => NFL_TEAMS[t].conference === state.standingsConf);

  return `
    <div class="standings-tabs">
      <div class="standings-tab ${state.standingsConf === 'AFC' ? 'active' : ''}" onclick="setStandingsConf('AFC')">AFC</div>
      <div class="standings-tab ${state.standingsConf === 'NFC' ? 'active' : ''}" onclick="setStandingsConf('NFC')">NFC</div>
    </div>
    <div class="standings-grid">
      ${divs.map(div => {
        const teams = confTeams.filter(t => NFL_TEAMS[t].division === div).map(t => byTeam[t]).filter(Boolean);
        const ranked = [...teams].sort((a, b) => recordWinDiff(b) - recordWinDiff(a) || b.elo - a.elo);
        return `
        <div class="card gotw-card division-race-card division-race-mini" style="background:${buildDivisionRaceBackground(ranked)}">
          <div class="gotw-inner">
            <div class="gotw-label">${state.standingsConf} ${div}</div>
            ${renderDivisionRaceTeamColumns(ranked, { compact: true, showGB: true })}
          </div>
        </div>
      `;
      }).join('')}
    </div>
  `;
}

function setStandingsConf(conf) {
  state.standingsConf = conf;
  const el = document.getElementById('page-season');
  const standingsEl = el.querySelector('.standings-tabs')?.parentElement;
  if (standingsEl && REAL_PLAYOFF_BRACKET_CACHE) {
    standingsEl.innerHTML = renderStandings(REAL_PLAYOFF_BRACKET_CACHE.standings);
    animateStandingsNumbers(standingsEl);
  }
}

// First team out (real #8 seed) per conference — same seeding logic as the
// real bracket, one slot further.
function computeBubbleTeam(conf, standings) {
  const g = computeBubbleGroup(conf, standings);
  if (!g.firstOut) return null;
  return {
    team: g.firstOut.team,
    record: g.firstOut.record,
    eloGapToSeed7: g.lastIn ? Math.round(g.lastIn.elo - g.firstOut.elo) : null,
  };
}

function renderBubbleSection(bracket) {
  const afc = computeBubbleTeam('AFC', bracket.standings);
  const nfc = computeBubbleTeam('NFC', bracket.standings);
  const card = (b, conf) => {
    if (!b) return '';
    const team = NFL_TEAMS[b.team];
    return `
      <div class="card bubble-card">
        <div class="bubble-conf">${conf} Wild Card Bubble</div>
        <div class="bubble-team-name" style="color:${team.primary}">${team.name}</div>
        <div class="bubble-stats">
          <div class="bubble-stat">Real record: <strong>${b.record}</strong></div>
          ${b.eloGapToSeed7 != null ? `<div class="bubble-stat">Elo gap to #7 seed: <strong>${b.eloGapToSeed7}</strong></div>` : ''}
        </div>
        <div class="bubble-llm">First team out of the real playoff picture right now.</div>
      </div>
    `;
  };
  return `<div class="bubble-grid" style="margin-bottom:8px">${card(afc, 'AFC')}${card(nfc, 'NFC')}</div>`;
}

function renderAwards() {
  return `
    <div class="card awards-vignette-box">
      <div class="awards-mic-icon">🎙️</div>
      <div style="color:var(--text-muted);font-size:13px;font-style:italic">Award predictions (MVP, DPOY, Coach of the Year, etc.) need real individual-player and team performance data to mean anything — and the 2026 season hasn't started yet. Check back once games have actually been played.</div>
    </div>
  `;
}

// === PLAYER STATS ===
async function renderPlayerStats() {
  const el = document.getElementById('page-players');
  el.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title">Player Stats</div>
        <div class="page-subtitle">2026 Season Leaders</div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" onclick="toggleTheme()">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
    </div>
    <div style="padding:60px;text-align:center;color:var(--text-muted)">Loading real player box scores...</div>
  `;

  const res = await apiFetch('/player-stats/leaders?limit=6');
  if (state.page !== 'players') return;

  if (!res) {
    el.innerHTML = `
      <div class="page-header">
        <div>
          <div class="page-title">Player Stats</div>
          <div class="page-subtitle">2026 Season Leaders</div>
        </div>
      </div>
      <div class="stats-closed-wrap">
        <div class="stats-closed-sign">
          <div class="stats-closed-stamp" style="cursor:pointer" onclick="this.textContent='GAR'">🔒 Module Locked</div>
          <div class="stats-closed-title">Real player box scores aren't loaded yet.</div>
          <div class="stats-closed-body"><p>The backend hasn't run the player-stats pipeline, or no real games have been played this season yet.</p></div>
          <button class="stats-closed-btn" onclick="navigateTo('dashboard')">Take Me Somewhere With Actual Content →</button>
        </div>
      </div>
    `;
    return;
  }

  const weeksLabel = res.weeks_played.length > 1 ? `Weeks ${res.weeks_played[0]}-${res.weeks_played[res.weeks_played.length-1]}` : `Week ${res.weeks_played[0]}`;
  const cats = res.categories;

  el.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title">Player Stats</div>
        <div class="page-subtitle">${res.season} Season Leaders — real box scores, ${weeksLabel}</div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" onclick="toggleTheme()">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
    </div>
    <div class="stat-leader-grid">
      ${Object.entries(cats).map(([key, cat]) => renderStatLeaderCard(key, cat)).join('')}
    </div>
    <div class="stats-closed-footer" style="margin-top:16px;text-align:center">Data via nflverse, updated weekly. <span class="stats-closed-link" style="cursor:pointer" onclick="this.textContent='GAR'">Report a discrepancy</span>.</div>
  `;
}

function renderStatLeaderCard(key, cat) {
  return `
    <div class="stat-leader-card">
      <div class="gt-section-label" style="margin-bottom:8px">${cat.label}</div>
      ${cat.leaders.length ? cat.leaders.map((l, i) => `
        <div class="gt-pr-row" style="margin-bottom:6px;padding:8px 10px" onclick="navigateToPlayer('${escapeAttr(l.player)}')">
          <div class="gt-pr-rank ${i===0?'gold':i===1?'silver':i===2?'bronze':''}" style="font-size:13px;min-width:26px">${i+1}</div>
          <div style="flex:1;min-width:0">
            <div class="gt-pr-team" style="font-size:14px;color:${NFL_TEAMS[l.team]?.primary || 'var(--text-primary)'}">${l.player}</div>
            <div class="gt-pr-take">${l.team} · ${l.position} · ${l.games}gm</div>
          </div>
          <div style="font-family:'Manrope',sans-serif;font-weight:800;font-size:16px;flex-shrink:0">${l.value}</div>
        </div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted);font-size:12px">No real data yet.</div>`}
    </div>
  `;
}

// === SECRET SCHEDULE & COMPLAINTS (hidden easter egg) ===
const SECRET_COMPLAINTS = [
  { from: 'A Concerned Fan', body: 'Why does the schedule maker hate west coast teams? Three straight 10am body clock games. UN-ACC-EPT-A-BLE!!!!.' },
  { from: 'Someone\'s Fantasy Team', body: 'My bye week is the same as my flex player\'s bye week. This is not a coincidence. This is sabotage. SABOTAGE!!!!!!' },
  { from: 'A Guy Who Bet on the Under', body: 'The stat-counting intern still has nothing to write down. I need SOMETHING to write down. Please. Otherwise I lose a LOT of money.' },
  { from: 'The Stat-Counting Intern', body: 'For the last time, I cannot "just make up a rushing total that sounds right." I have a clipboard. I have ethics.(Also I did this before and now I\'m not getting the award.)' },
  { from: 'Max Webb', body: 'Filed 4 complaints this week. Received 0 responses. Filing a complaint about the lack of responses. Also writing a complaint in my magazine.' },
  { from: 'Caleb Williams', body: 'You purposely gave me the hardest schedule. You WILL pay.' },
];

// The Legendary Hidden Page: a two-stage scavenger hunt.
// Stage 1 — four scattered fragments (MAR/LA/JAX/SUN) spell out "Lamar Jaxsun"
// (a phonetic clue for the real name "Lamar Jackson"), which unlocks a second
// clue in the Simulator ("LES"). Combined with three more scattered fragments
// (MY/GAR/RET) that spell "Myles Garret", typing that name into the Danger
// Zone reveals code 27489. Confirming each digit at its matching magazine
// reveals a final code, 63821 — filed as a complaint, Frank confirms it and
// the page unlocks. Get 4-of-5 digits right without the exact code, and
// Argyle Mobbs cuts the ledger off before Frank can confirm it.
const LEGENDARY_FINAL_CODE = '63821';
function normalizeLegendaryInput(s) { return s.toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function legendaryNearMiss(text) {
  const digits = (text || '').replace(/[^0-9]/g, '');
  return digits.includes('6382') || digits.includes('3821');
}

// A small dismissable note, used for every scattered clue-fragment reveal.
function dropClueNote(text) {
  const el = document.createElement('div');
  el.className = 'clue-note-toast';
  el.textContent = text;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('visible'));
  setTimeout(() => {
    el.classList.remove('visible');
    setTimeout(() => el.remove(), 400);
  }, 3200);
}

// Shared small inline code/word field used by the Danger Zone and each
// magazine's masthead icon. onSubmit gets the raw typed value; a wrong
// answer just closes the field silently.
function openInlineCodeField(containerEl, placeholder, onSubmit) {
  if (containerEl.querySelector('.inline-code-field')) return;
  const wrap = document.createElement('div');
  wrap.className = 'inline-code-field';
  wrap.innerHTML = `
    <input type="text" placeholder="${placeholder}" class="inline-code-input">
    <button class="inline-code-btn">Enter</button>
  `;
  containerEl.appendChild(wrap);
  const input = wrap.querySelector('input');
  const btn = wrap.querySelector('button');
  input.focus();
  const submit = () => { onSubmit(input.value); wrap.remove(); };
  btn.onclick = (e) => { e.stopPropagation(); submit(); };
  input.onclick = (e) => e.stopPropagation();
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') submit(); };
}

// Who answers depends on what the complaint is actually about.
const COMPLAINT_RESPONDERS = [
  {
    name: 'Rex Martley',
    keywords: ['schedule', 'bye', 'time slot', '10am', 'primetime', 'kickoff', 'week', 'slate'],
    responses: [
      t => `I write about the schedule for a living and I STILL can't explain it. Filed your complaint about "${t}" right next to my own confusion.`,
      t => `The schedule-makers don't return my calls either. Welcome to the club. "${t}" — logged.`,
    ],
  },
  {
    name: 'The Stat-Counting Intern',
    keywords: ['stat', 'number', 'clipboard', 'count', 'record', 'data', 'estimate'],
    responses: [
      t => `I have nothing to count and now I have "${t}" to not count either. Filed, in pencil, because I only have pencils.`,
      t => `Per my clipboard (still empty): "${t}" has been noted. Do not ask me to estimate anything. Ever.`,
      t => `Filed "${t}". You got the award. I didn't.`,
    ],
  },
  {
    name: 'Max Webb',
    keywords: ['bet', 'odds', 'money', 'model', 'vegas', 'line', 'spread', 'under', 'over'],
    responses: [
      t => `Ran "${t}" through the model. It says you're right, which is rare for this model.`,
      t => `Filed. For what it's worth I've had 4 complaints go unanswered too, so "${t}" is in good company.`,
    ],
  },
  {
    name: 'Carson Bell',
    keywords: ['playoff', 'bracket', 'seed', 'postseason', 'wildcard', 'super bowl'],
    responses: [
      t => `A playoff complaint — "${t}" — before the season's even happened? Bold. Respect the commitment. Filed.`,
    ],
  },
  {
    name: 'James Beckett',
    keywords: ['food', 'party', 'recipe', 'snack', 'wing', 'fun', 'boring'],
    responses: [
      t => `Can't fix "${t}", but I CAN recommend a dip. Complaint filed regardless.`,
    ],
  },
  {
    name: 'Frank Holloway',
    keywords: ['team', 'suspicious', 'evidence', 'unfair', 'rigged', 'sabotage', 'investigat'],
    responses: [
      t => `Opened a case file on "${t}". Preliminary finding: everyone's guilty of something. Filed as evidence. Off the record — there's a legendary hidden page buried in this app. I'm not telling you where the pieces are. Find them yourself.`,
    ],
  },
];
const COMPLAINT_FALLBACKS = [
  { name: 'Max Webb', text: t => `Filed "${t}" right under my own unanswered complaints. Welcome to the drawer.` },
  { name: 'Rex Martley', text: t => `Got your note about "${t}". Can't promise it gets fixed, but it's officially Someone Else's Problem now.` },
  { name: 'Caleb Williams', text: t => `You're complaining about "${t}"? I'M the one who should be complaining. But sure, filed.` },
  { name: 'The Stat-Counting Intern', text: t => `"${t}" has been added to the drawer. The drawer says thank you.` },
];

function truncateComplaint(text, max = 42) {
  return text.length > max ? text.slice(0, max).trim() + '…' : text;
}

function pickComplaintResponse(text) {
  const lower = text.toLowerCase();
  const snippet = truncateComplaint(text);
  const match = COMPLAINT_RESPONDERS.find(r => r.keywords.some(k => lower.includes(k)));
  const turns = [];
  if (match) {
    const respond = match.responses[Math.floor(Math.random() * match.responses.length)];
    turns.push({ from: match.name, body: respond(snippet) });
  } else {
    const fb = COMPLAINT_FALLBACKS[Math.floor(Math.random() * COMPLAINT_FALLBACKS.length)];
    turns.push({ from: fb.name, body: fb.text(snippet) });
  }
  // Scripted callback: the Intern's award grievance always draws Max's deadpan follow-up.
  if (turns[0].from === 'The Stat-Counting Intern') {
    turns.push({ from: 'Max Webb', body: "There's an 89.6382% chance he's being sensitive about the award again." });
  }
  return turns;
}

function renderComplaintsLedger() {
  const el = document.getElementById('secret-complaints-list');
  if (!el) return;
  el.innerHTML = SECRET_COMPLAINTS.map(c => `
    <div class="secret-complaint ${c.isResponse ? 'is-response' : ''}">
      <div class="secret-complaint-from">${c.from}</div>
      <div class="secret-complaint-body">"${c.body}"</div>
    </div>
  `).join('');
}

function renderComplaintFilingArea() {
  const el = document.getElementById('complaint-filing-area');
  if (!el) return;
  const shutdown = localStorage.getItem('nfl_ledger_shutdown') === 'true';
  el.innerHTML = shutdown ? `
    <div class="ledger-shutdown-sign">This Online Ledger was shut down by Argyle Mobbs, Chief of ESPN NFL division</div>
  ` : `
    <div class="secret-file-row">
      <input type="text" id="complaint-input" class="secret-complaint-input" placeholder="File your complaint here..." onkeydown="if(event.key==='Enter')fileComplaint()">
      <button id="file-complaint-btn" class="secret-file-btn" onclick="fileComplaint()">File a Complaint</button>
    </div>
  `;
}

function renderLegendaryUnlockBanner() {
  const el = document.getElementById('legendary-unlock-banner');
  if (!el) return;
  const unlocked = localStorage.getItem('nfl_legendary_unlocked') === 'true';
  el.innerHTML = unlocked ? `
    <div class="secret-section legendary-banner">
      <div class="secret-section-title">🗝️ The Legendary Hidden Page</div>
      <div class="gt-narrative" style="margin-bottom:10px">You cracked the code. It's waiting.</div>
      <button class="stats-closed-btn" style="margin:0" onclick="navigateToLegendaryPage()">Enter →</button>
    </div>
  ` : '';
}

async function fileComplaint() {
  if (localStorage.getItem('nfl_ledger_shutdown') === 'true') return;
  const input = document.getElementById('complaint-input');
  const text = (input?.value || '').trim();
  if (!text) return;
  // Everything filed so far is the conversation's memory — sent back to
  // Claude each time so new replies stay consistent with earlier exchanges.
  const history = SECRET_COMPLAINTS.slice(-20).map(c => ({ from: c.from, body: c.body }));
  if (/\bch(?:annel)?\.?\s?\d+\b/i.test(text)) {
    localStorage.setItem('nfl_secret_channel_unlocked', 'true');
  }
  SECRET_COMPLAINTS.push({ from: 'You', body: text });
  input.value = '';
  renderComplaintsLedger();
  const btn = document.getElementById('file-complaint-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Filing...'; }

  const isExactCode = normalizeLegendaryInput(text).replace(/[^0-9]/g, '') === LEGENDARY_FINAL_CODE;

  if (isExactCode) {
    // Cracked it — Frank confirms and the Legendary Hidden Page unlocks.
    await new Promise(r => setTimeout(r, 700));
    SECRET_COMPLAINTS.push({ from: 'Frank Holloway', body: `That's it. ${LEGENDARY_FINAL_CODE}. I've been chasing this for months — you actually cracked it.`, isResponse: true });
    renderComplaintsLedger();
    localStorage.setItem('nfl_legendary_unlocked', 'true');
    renderLegendaryUnlockBanner();
    if (btn) { btn.disabled = false; btn.textContent = 'File a Complaint'; }
    return;
  }

  if (legendaryNearMiss(text)) {
    // Too close — Argyle cuts Frank off before he can confirm it, and shuts the whole ledger down.
    await new Promise(r => setTimeout(r, 700));
    SECRET_COMPLAINTS.push({ from: 'Argyle Mobbs', body: "That's enough. This ledger is a liability, effective immediately.", isResponse: true });
    renderComplaintsLedger();
    localStorage.setItem('nfl_ledger_shutdown', 'true');
    renderComplaintFilingArea();
    return;
  }

  // With a real API key, let Claude pick 1-3 cast members and write a real
  // back-and-forth reacting to what was typed. Without one, fall back to
  // local keyword matching so the feature still works for everyone.
  let turns = null;
  if (state.apiKey) {
    const result = await apiPost('/complaint-response', { complaint: text, history }, state.apiKey).catch(() => null);
    if (Array.isArray(result) && result.length) turns = result;
  }
  if (!turns) {
    await new Promise(r => setTimeout(r, 500));
    turns = pickComplaintResponse(text);
  }
  for (const turn of turns) {
    await new Promise(r => setTimeout(r, 500));
    SECRET_COMPLAINTS.push({ ...turn, isResponse: true });
    renderComplaintsLedger();
  }
  if (btn) { btn.disabled = false; btn.textContent = 'File a Complaint'; }
}

async function navigateToSecretSchedule() {
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  state.page = 'secret-schedule';
  document.getElementById('page-secret-schedule').classList.add('active');
  await renderSecretSchedule();
}

async function renderSecretSchedule() {
  const el = document.getElementById('page-secret-schedule');
  el.innerHTML = `<div style="color:var(--text-muted);font-size:13px">Pulling the real schedule off a filing cabinet somewhere...</div>`;

  const games = await apiFetch(`/games?season=${CURRENT_SEASON}`);
  if (state.page !== 'secret-schedule') return;

  const byWeek = {};
  (games || []).forEach(g => {
    if (!byWeek[g.week]) byWeek[g.week] = [];
    byWeek[g.week].push(g);
  });
  const weeks = Object.keys(byWeek).map(Number).sort((a, b) => a - b);

  el.innerHTML = `
    <div style="margin-bottom:12px"><a class="back-link" onclick="navigateTo('players')" style="cursor:pointer">← Back to the Closed Sign</a></div>
    <div class="secret-header">
      <div class="secret-stamp">CLASSIFIED</div>
      <div class="secret-title">The Real ${CURRENT_SEASON} Schedule (& Complaints Ledger)</div>
      <div class="secret-sub">You found it. This is the actual real schedule, straight from the league office's own data — no stats on it, because none have happened yet.</div>
    </div>

    <div class="secret-section">
      <div class="secret-section-title">📅 Full Real Schedule</div>
      ${weeks.length ? weeks.map(wk => `
        <div class="secret-week-block">
          <div class="secret-week-label">Week ${wk}</div>
          ${byWeek[wk].map(g => {
            const home = denormalizeTeamAbbr(g.home_team), away = denormalizeTeamAbbr(g.away_team);
            const homeTeam = NFL_TEAMS[home], awayTeam = NFL_TEAMS[away];
            const played = g.home_score !== '' && g.away_score !== '';
            return `
              <div class="secret-game-row">
                <span class="secret-game-date">${g.gameday || '—'}</span>
                <span class="secret-game-matchup">${awayTeam?.name || away} @ ${homeTeam?.name || home}</span>
                <span class="secret-game-score">${played ? `${g.away_score}–${g.home_score}` : '—'}</span>
              </div>
            `;
          }).join('')}
        </div>
      `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">Schedule data not loaded.</div>`}
    </div>

    <div class="secret-section">
      <div class="secret-section-title">📋 Complaints Ledger</div>
      <div id="secret-complaints-list"></div>
      <div id="complaint-filing-area"></div>
    </div>

    <div id="legendary-unlock-banner"></div>
  `;
  renderComplaintsLedger();
  renderComplaintFilingArea();
  renderLegendaryUnlockBanner();
}

async function navigateToLegendaryPage() {
  if (localStorage.getItem('nfl_legendary_unlocked') !== 'true') return;
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  state.page = 'legendary';
  document.getElementById('page-legendary').classList.add('active');
  renderLegendaryPage();
}

function claimLegendaryBadge(id) {
  if (localStorage.getItem('nfl_legendary_badge_claimed') === 'true') return;
  grantBonusBadge(id);
  localStorage.setItem('nfl_legendary_badge_claimed', 'true');
  localStorage.setItem('nfl_legendary_badge_id', id);
  renderLegendaryPage();
  updateSidebarProfile();
}

function renderLegendaryPage() {
  const el = document.getElementById('page-legendary');
  const claimedId = localStorage.getItem('nfl_legendary_badge_id');
  const claimed = localStorage.getItem('nfl_legendary_badge_claimed') === 'true';
  const pickableTiers = ['practice-squad', 'starter', 'pro-bowl'];
  const pickable = BADGE_DEFS.filter(b => pickableTiers.includes(b.tier) && !b.recipe);

  el.innerHTML = `
    <div style="margin-bottom:12px"><a class="back-link" onclick="navigateToSecretSchedule()" style="cursor:pointer">← Back to the Ledger</a></div>
    <div class="legendary-page">
      <div class="legendary-glow"></div>
      <div class="legendary-content">
        <div class="legendary-eyebrow">🗝️ The Legendary Hidden Page</div>
        <div class="legendary-story">
          <p>There's no schedule down here. No stats, no picks, no model.</p>
          <p>Just three fragments — one from a detective who's been chasing this longer than he'll admit, one stamped on a case file nobody was supposed to read closely, one buried in fine print under a version number that doesn't mean anything. You put them together anyway.</p>
          <p>Rex, Max, Carson, James, Frank, the intern with the empty clipboard — none of them know this page exists. That's kind of the point.</p>
          <p>Take something for the trouble.</p>
        </div>
        ${claimed ? `
          <div class="legendary-claimed">
            <div class="legendary-claimed-icon">${BADGE_BY_ID[claimedId]?.icon || '🏅'}</div>
            <div class="legendary-claimed-name">${BADGE_BY_ID[claimedId]?.name || 'Badge'}</div>
            <div class="legendary-claimed-sub">Claimed. It's yours now — check the Badge Case.</div>
          </div>
        ` : `
          <div class="legendary-pick-label">Pick one. Only one.</div>
          <div class="legendary-pick-grid">
            ${pickable.map(b => `
              <div class="legendary-pick-tile" onclick="claimLegendaryBadge('${b.id}')" title="${escapeAttr(b.desc || '')}">
                <div class="bb-badge-medallion metal-${badgeMetalTier(b.tier)}">${b.icon}</div>
                <div class="legendary-pick-name">${b.name}</div>
                <div class="legendary-pick-tier">${TIER_LABELS[b.tier]}</div>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    </div>
  `;
}

// === BEAT THE BOT ===
function renderBeatBot() {
  gradeNewlyFinishedPicks();
  const el = document.getElementById('page-beatbot');
  const L = state.badges.ledger;
  const curses = activeCurses();
  const diff = L.totalCorrect - L.botCorrectTotal;
  const titleClass = diff > 0 ? 'bb-title-winning' : diff < 0 ? 'bb-title-losing' : '';
  const titleIcon = diff > 0 ? '⚔️' : diff < 0 ? '🤖' : '⚔️';

  el.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title ${titleClass}"><span class="bb-title-icon">${titleIcon}</span> Beat the Bot</div>
        <div class="page-subtitle">Your real pick record vs. the model, badge by badge</div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" onclick="toggleTheme()">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
    </div>

    ${renderBBDuelCard(L)}
    ${curses.length ? renderBBCurseBanner(curses) : ''}
    ${renderBBBotCommentary()}
    ${renderBBAdvantagePanel()}
    ${renderBBBadgeCase()}
    ${renderBBForgeSection()}
    ${renderBBPickHistory()}
  `;
}

function renderBBBotCommentary() {
  const lines = [];
  if (badgeOwned('the-gauntlet')) lines.push({ icon: '😰', text: 'The bot admits it: an 8-correct week like yours has it rattled.' });
  if (badgeOwned('the-upset-artist')) lines.push({ icon: '🏳️', text: "The bot concedes — you've beaten its weekly record more than once now." });
  if (badgeOwned('the-comeback')) lines.push({ icon: '🫡', text: 'The bot respects the comeback. You were down in the series, now you\'re not.' });
  if (badgeOwned('the-immortal')) lines.push({ icon: '🔥', text: "Every curse you've ever broken, the bot noticed. It's stopped betting against you." });
  if (!lines.length) return '';
  return `
    <div class="gt-section">
      <div class="gt-section-label">🤖 The Bot Has Thoughts</div>
      ${lines.map(l => `
        <div class="bb-bot-bubble-row">
          <div class="bb-bot-avatar">${l.icon}</div>
          <div class="bb-bot-bubble">${l.text}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderBBPickHistory() {
  if (!badgeOwned('the-marathon')) return '';
  const log = [...state.badges.ledger.pickLog].reverse().slice(0, 50);
  return `
    <div class="gt-section">
      <div class="gt-section-label">📜 Pick History (The Marathon)</div>
      ${log.length ? `<div class="bb-history-grid">${log.map(p => {
        const agreed = p.pick === p.botPick;
        const tip = `${p.away} @ ${p.home} — you picked ${p.pick}, bot picked ${p.botPick}${p.doubleCounted ? ' (2x)' : ''}`;
        return `
          <div class="bb-history-chip ${p.correct ? 'bb-history-win' : 'bb-history-loss'}" title="${escapeAttr(tip)}">
            <span class="bb-history-result">${p.correct ? '✔' : '✘'}</span>
            <img class="bb-history-logo" src="${teamLogoUrl(p.away)}" alt="${p.away}" onerror="this.style.display='none'">
            <img class="bb-history-logo" src="${teamLogoUrl(p.home)}" alt="${p.home}" onerror="this.style.display='none'">
            <span class="bb-history-agree-dot ${agreed ? 'bb-history-agree' : 'bb-history-disagree'}"></span>
          </div>
        `;
      }).join('')}</div>` : `<div class="gt-narrative" style="color:var(--text-muted)">No graded picks yet.</div>`}
    </div>
  `;
}

function escapeAttr(str) {
  return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function handleUserNameInput(val) {
  state.userName = val;
  localStorage.setItem('nfl_user_name', val);
  scheduleAuthSync();
}

function updateSidebarProfile() {
  const nameInput = document.getElementById('sidebar-username-input');
  if (nameInput && document.activeElement !== nameInput) nameInput.value = state.userName || '';
  const flair = document.getElementById('sidebar-badge-flair');
  if (flair) {
    const shown = getDisplayedFlairBadge();
    flair.textContent = shown ? `${shown.icon} ${shown.name}` : '';
    flair.title = shown ? (shown.desc || 'Forged badge') : '';
  }
  const tagsEl = document.getElementById('sidebar-cosmetic-tags');
  if (tagsEl) {
    tagsEl.innerHTML = getCosmeticTags().map(t => `<span title="${escapeAttr(t.title)}">${t.icon}</span>`).join('');
  }
  const maxStreakEl = document.getElementById('sidebar-max-streak');
  if (maxStreakEl) {
    maxStreakEl.textContent = maxStreakDisplayActive() ? `🏆 Best streak: ${state.badges.ledger.longestCorrectStreak}` : '';
  }
}

function setFlairBadge(id) {
  if (!badgeOwned(id)) return;
  state.flairBadge = state.flairBadge === id ? null : id; // click again to unpick, falls back to best-owned
  localStorage.setItem('nfl_flair_badge', state.flairBadge || '');
  scheduleAuthSync();
  updateSidebarProfile();
  if (state.page === 'beatbot') renderBeatBot();
}

function renderBBDuelCard(L) {
  const diff = L.totalCorrect - L.botCorrectTotal;
  const leadText = L.totalPicks === 0 ? 'No graded picks yet — make some picks and check back once games finish.'
    : diff > 0 ? `You're up ${diff} on the bot, career.`
    : diff < 0 ? `The bot's up ${Math.abs(diff)} on you, career.`
    : "Dead even with the bot, career.";
  const youSide = diff > 0 ? 'bb-duel-side-leading' : diff < 0 ? 'bb-duel-side-trailing' : '';
  const botSide = diff < 0 ? 'bb-duel-side-leading' : diff > 0 ? 'bb-duel-side-trailing' : '';

  // Tug-of-war bar: your real correct-pick total vs. the bot's, as a share
  // of the combined total — 50/50 when tied, so the bar always has a
  // meaningful read even in a low-volume start.
  const totalCombined = L.totalCorrect + L.botCorrectTotal;
  const youPct = totalCombined > 0 ? Math.round((L.totalCorrect / totalCombined) * 100) : 50;

  return `
    <div class="gt-section bb-duel-card">
      <div class="bb-duel-glow"></div>
      <div class="gt-section-label">⚔️ The Duel</div>
      <div class="bb-duel-row">
        <div class="bb-duel-side ${youSide}">
          ${diff > 0 ? '<div class="bb-duel-crown">🔥</div>' : ''}
          <div class="bb-duel-num">${L.totalCorrect}-${L.totalPicks - L.totalCorrect}</div>
          <div class="bb-duel-label">You</div>
        </div>
        <div class="bb-duel-vs">VS</div>
        <div class="bb-duel-side ${botSide}">
          ${diff < 0 ? '<div class="bb-duel-crown">🔥</div>' : ''}
          <div class="bb-duel-num">${L.botCorrectTotal}-${L.totalPicks - L.botCorrectTotal}</div>
          <div class="bb-duel-label">The Bot</div>
        </div>
      </div>
      <div class="bb-tug-track">
        <div class="bb-tug-fill-you" style="width:${youPct}%"></div>
        <div class="bb-tug-fill-bot" style="width:${100 - youPct}%"></div>
        <div class="bb-tug-marker" style="left:${youPct}%"></div>
      </div>
      <div class="gt-narrative" style="text-align:center;margin-top:8px">${leadText}</div>
      <div class="bb-duel-stats">
        <div class="bb-duel-stat"><span class="bb-duel-stat-num">${L.currentCorrectStreak}</span><span class="bb-duel-stat-label">Current streak</span></div>
        <div class="bb-duel-stat"><span class="bb-duel-stat-num">${L.longestCorrectStreak}</span><span class="bb-duel-stat-label">Best streak ever</span></div>
        <div class="bb-duel-stat"><span class="bb-duel-stat-num">${L.totalPicks}</span><span class="bb-duel-stat-label">Total picks</span></div>
      </div>
    </div>
  `;
}

function renderBBCurseBanner(curses) {
  const breakHint = curses.some(c => c.id === 'blackout-week') ? 'Go 100% correct for a full week to break it.' : 'Win a pick to break the streak.';
  return `
    <div class="gt-section bb-curse-banner">
      <div class="gt-section-label">☠️ Active Curse${curses.length > 1 ? 's' : ''}</div>
      ${curses.map(c => `
        <div class="gt-storyline" title="Advantages are suppressed while a curse is active.">
          <span class="gt-storyline-icon">${c.icon}</span>
          <div class="gt-storyline-text"><strong>${c.name}</strong> — ${c.desc}</div>
        </div>
      `).join('')}
      <div class="bb-curse-hint">${breakHint}</div>
    </div>
  `;
}

function renderBBAdvantagePanel() {
  const advBadges = BADGE_DEFS.filter(b => b.advantage);
  const tiles = advBadges.map(b => {
    const owned = badgeOwned(b.id);
    const suppressed = owned && advantageSuppressed(b.id);
    const status = !owned ? 'Locked' : suppressed ? 'Suppressed by a curse' : 'Active';
    const dotClass = owned && !suppressed ? 'bb-adv-dot-active' : suppressed ? 'bb-adv-dot-suppressed' : 'bb-adv-dot-locked';
    return `
      <div class="bb-adv-tile ${owned && !suppressed ? 'owned' : ''}" title="${escapeAttr(`${b.name} — ${b.advantage} (${status})`)}">
        <span class="bb-adv-icon">${owned && !suppressed ? '✅' : suppressed ? '🚫' : '🔒'}</span>
        <span class="bb-adv-name">${b.name}</span>
        <span class="bb-adv-dot ${dotClass}"></span>
      </div>
    `;
  }).join('');
  return `
    <div class="gt-section">
      <div class="gt-section-label">🎛️ Advantages</div>
      <div class="bb-adv-grid">${tiles}</div>
    </div>
  `;
}

function renderBBBadgeCase() {
  const tierOrder = ['practice-squad', 'starter', 'pro-bowl', 'hall-of-fame', 'goat', 'ring-of-honor', 'final', 'redemption'];
  const sections = tierOrder.map(tier => {
    const badges = BADGE_DEFS.filter(b => b.tier === tier);
    if (!badges.length) return '';
    const ownedInTier = badges.filter(b => badgeOwned(b.id)).length;
    return `
      <div class="bb-tier-block">
        <div class="bb-tier-label">${TIER_LABELS[tier]} <span class="bb-tier-count">${ownedInTier}/${badges.length}</span></div>
        <div class="bb-badge-grid">
          ${badges.map(b => renderBBBadgeTile(b)).join('')}
        </div>
      </div>
    `;
  }).join('');
  const ownedTotal = BADGE_DEFS.filter(b => badgeOwned(b.id)).length;
  const casePct = Math.round((ownedTotal / BADGE_DEFS.length) * 100);
  return `
    <div class="gt-section bb-badge-case-wood">
      <div class="bb-badge-case-header">
        <div class="gt-section-label" style="margin-bottom:0">🏅 Badge Case</div>
        <div class="bb-badge-case-count">${ownedTotal}/${BADGE_DEFS.length} unlocked</div>
      </div>
      <div class="bb-badge-case-progress-track">
        <div class="bb-badge-case-progress-fill" style="width:${casePct}%"></div>
      </div>
      ${sections}
    </div>
  `;
}

function badgeMetalTier(tier) {
  if (tier === 'practice-squad') return 'pewter';
  if (tier === 'starter') return 'bronze';
  if (tier === 'pro-bowl') return 'silver';
  return 'gold'; // hall-of-fame, goat, ring-of-honor, final, redemption
}

// "How close am I" readout for a locked tile — only for badges in
// BADGE_PROGRESS (a single clean numeric threshold). Forgeable badges get
// their own ingredient-based progress in the Forge section instead; a bar
// here for a compound-condition badge would just be a guess dressed up as
// a real number, so those stay text-only.
function renderBadgeTileProgress(b) {
  const prog = BADGE_PROGRESS[b.id];
  if (!prog) return '';
  const L = state.badges.ledger;
  const current = Math.min(prog.target, prog.current(L) || 0);
  const pct = Math.round((current / prog.target) * 100);
  return `
    <div class="bb-badge-progress-wrap" title="${current} / ${prog.target}">
      <div class="bb-badge-progress-bar" style="width:${pct}%"></div>
    </div>
    <div class="bb-badge-progress-pct">${current}/${prog.target}</div>
  `;
}

function renderBBBadgeTile(b) {
  const owned = badgeOwned(b.id);
  const desc = b.desc || (b.recipe ? `Forge: ${b.recipe.map(id => BADGE_BY_ID[id]?.name || id).join(' + ')}` : '');
  const displayed = getDisplayedFlairBadge();
  const isFlair = owned && displayed && displayed.id === b.id;
  const metal = badgeMetalTier(b.tier);
  const tipSuffix = owned ? (isFlair ? ' — your flair badge' : ' — click to set as flair') : '';
  const fullTip = (b.advantage ? `${desc} — ${b.advantage}` : desc) + tipSuffix;
  const secretClick = !owned && b.id === 'king-of-the-underworld' ? `onclick="dropClueNote('RET')" style="cursor:pointer"` : '';
  // "Almost there" glow — only for single-threshold badges close to unlocking,
  // so the excitement is earned (a real number), not decorative guesswork.
  const prog = !owned ? BADGE_PROGRESS[b.id] : null;
  const closePct = prog ? Math.round((Math.min(prog.target, prog.current(state.badges.ledger) || 0) / prog.target) * 100) : 0;
  const closeClass = closePct >= 70 ? 'bb-badge-tile-close' : '';
  return `
    <div class="bb-badge-tile ${owned ? 'owned' : 'locked'} ${isFlair ? 'flair-selected' : ''} ${closeClass}" title="${escapeAttr(fullTip)}" ${owned ? `onclick="setFlairBadge('${b.id}')" style="cursor:pointer"` : secretClick}>
      ${owned && isFlair ? `<div class="bb-badge-flair-check">★</div>` : ''}
      ${owned
        ? `<div class="bb-badge-medallion metal-${metal}">${b.icon}</div>`
        : `<div class="bb-badge-bracket">${b.advantage ? '<span class="bb-badge-adv-spark">⚡</span>' : ''}</div>`}
      <div class="bb-badge-name">${b.name}</div>
      ${!owned ? renderBadgeTileProgress(b) : ''}
    </div>
  `;
}

function renderBBForgeSection() {
  const forgeable = BADGE_DEFS.filter(b => b.recipe);
  const rows = forgeable.map(b => {
    const already = state.badges.forged.includes(b.id);
    const ready = !already && canForge(b.id);
    const ownedCount = b.recipe.filter(id => badgeOwned(id)).length;
    const pct = already ? 100 : Math.round((ownedCount / b.recipe.length) * 100);
    const metal = badgeMetalTier(b.tier);
    const slotsHtml = b.recipe.map((id, i) => {
      const own = badgeOwned(id);
      const ing = BADGE_BY_ID[id];
      return `
        ${i > 0 ? `<div class="bb-forge-seam ${ready ? 'bb-forge-seam-lit' : ''} ${own && badgeOwned(b.recipe[i-1]) ? 'bb-forge-seam-charged' : ''}"></div>` : ''}
        <div class="bb-forge-slot ${own ? 'filled' : 'empty'}" title="${escapeAttr(ing?.name || id)}">${own ? (ing?.icon || '') : ''}</div>
      `;
    }).join('');
    const rowTip = `${b.name} (${TIER_LABELS[b.tier]}) — forge: ${b.recipe.map(id => BADGE_BY_ID[id]?.name || id).join(' + ')}`;
    return `
      <div class="bb-forge-row metal-${metal} ${ready ? 'bb-forge-row-ready' : ''}" id="forge-row-${b.id}" title="${escapeAttr(rowTip)}">
        <div class="bb-forge-slots">${slotsHtml}</div>
        <div class="bb-forge-arrow">→</div>
        <div class="bb-forge-slot result ${already ? 'filled' : ready ? 'ready' : 'empty'}">${already || ready ? b.icon : ''}</div>
        <div class="bb-forge-recipe">
          <span class="bb-forge-recipe-name">${b.icon} ${b.name}</span>
          <div class="bb-forge-progress-wrap">
            <div class="bb-forge-progress-bar metal-${metal}" style="width:${pct}%"></div>
          </div>
        </div>
        <span class="bb-forge-pct">${pct}%</span>
        <button class="filter-btn bb-forge-icon-btn ${ready ? 'active bb-forge-btn-ready' : ''}" ${already || !ready ? 'disabled' : ''} onclick="handleForgeClick('${b.id}')" title="${already ? 'Forged' : ready ? 'Forge now' : 'Locked'}">
          ${already ? '✓' : ready ? '🔥' : '🔒'}
        </button>
      </div>
    `;
  }).join('');
  const forgedCount = forgeable.filter(b => state.badges.forged.includes(b.id)).length;
  const forgePct = Math.round((forgedCount / forgeable.length) * 100);
  return `
    <div class="gt-section bb-forge-furnace">
      <div class="bb-forge-header">
        <div class="gt-section-label" style="margin-bottom:0">🔨 The Forge</div>
        <div class="bb-forge-header-count">${forgedCount}/${forgeable.length} forged</div>
      </div>
      <div class="bb-forge-header-track">
        <div class="bb-forge-header-fill" style="width:${forgePct}%"></div>
      </div>
      ${rows}
    </div>
  `;
}

function handleForgeClick(id) {
  if (!canForge(id)) return;
  const def = BADGE_BY_ID[id];
  const names = def.recipe.map(i => BADGE_BY_ID[i]?.name).join(' + ');
  if (!confirm(`Forge ${names} into ${def.name}? This permanently spends the ingredient badges.`)) return;
  doForge(id);
  renderBeatBot();
  const row = document.getElementById(`forge-row-${id}`);
  if (row) {
    row.classList.add('bb-forge-merge-flash');
    setTimeout(() => row.classList.remove('bb-forge-merge-flash'), 700);
  }
  checkForNewBadges();
}

// === PLAYER DETAIL ===
async function navigateToPlayer(name) {
  state.currentPlayer = { name };
  state.page = 'player';

  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  document.getElementById('page-player').classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));

  await renderPlayerDetail(name);
}

async function renderPlayerDetail(name) {
  const el = document.getElementById('page-player');
  el.innerHTML = `<div class="back-link" onclick="navigateTo('dashboard')">← Back</div><div style="padding:60px;text-align:center;color:var(--text-muted)">Loading real player data...</div>`;

  const results = await apiFetch(`/roster?name=${encodeURIComponent(name)}`);
  if (state.page !== 'player') return;
  const player = results && results[0];

  if (!player) {
    el.innerHTML = `<div class="back-link" onclick="navigateTo('dashboard')">← Back</div><div style="color:var(--text-muted);padding:20px">Player not found in the real roster data.</div>`;
    return;
  }

  const team = NFL_TEAMS[player.team] || null;
  const isRookie = player.entry_year && String(player.entry_year) === String(CURRENT_SEASON);

  el.innerHTML = `
    <div class="back-link" onclick="navigateTo('dashboard')">← Back</div>
    <div class="player-detail-header">
      ${player.headshot_url ? `<img src="${player.headshot_url}" alt="${player.player_name}" style="width:80px;height:80px;border-radius:50%;object-fit:cover;margin-bottom:10px;border:2px solid ${team ? team.primary : 'var(--border)'}">` : ''}
      <div class="player-detail-name" style="color:${team ? team.primary : 'var(--text-primary)'}">${player.player_name}</div>
      <div class="player-detail-meta">${player.position} · ${team ? team.name : player.team} · #${player.jersey_number ? Math.round(player.jersey_number) : '—'}${isRookie ? ' · Rookie' : ''}</div>
    </div>

    ${sectionHeader('📋 Real Player Info')}
    <div class="card" style="padding:20px;margin-bottom:16px">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
        <div><span style="font-size:11px;color:var(--text-muted)">College</span><div style="font-size:14px">${player.college || '—'}</div></div>
        <div><span style="font-size:11px;color:var(--text-muted)">Experience</span><div style="font-size:14px">${player.years_exp != null ? Math.round(player.years_exp) + (Math.round(player.years_exp) === 1 ? ' year' : ' years') : '—'}</div></div>
        <div><span style="font-size:11px;color:var(--text-muted)">Age</span><div style="font-size:14px">${player.age != null ? Math.round(player.age) : '—'}</div></div>
        <div><span style="font-size:11px;color:var(--text-muted)">Draft</span><div style="font-size:14px">${player.draft_number ? `Pick #${Math.round(player.draft_number)} (${Math.round(player.entry_year)})` : 'Undrafted'}</div></div>
      </div>
    </div>

    <div id="player-detail-stats"><div style="padding:20px;text-align:center;color:var(--text-muted)">Loading real box scores...</div></div>
  `;

  const statRes = await apiFetch(`/player-stats/player?name=${encodeURIComponent(player.player_name)}`);
  if (state.page !== 'player') return;
  const statsEl = document.getElementById('player-detail-stats');
  if (!statsEl) return;

  if (!statRes) {
    statsEl.innerHTML = `
      <div class="card" style="padding:16px 20px">
        <div style="color:var(--text-muted);font-size:13px;font-style:italic">No real box-score data for ${player.player_name} yet this season.</div>
      </div>
    `;
    return;
  }

  const cols = Object.entries(statRes.totals).filter(([, v]) => v > 0).map(([k]) => k);
  statsEl.innerHTML = `
    ${sectionHeader(`📊 ${statRes.season} Real Game Log (${statRes.games} games)`)}
    <div class="card" style="padding:12px 16px;overflow-x:auto">
      <table class="game-log-table">
        <thead>
          <tr>
            <th>Wk</th><th>Opp</th>
            ${cols.map(c => `<th>${PLAYER_STAT_LABELS[c] || c}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${statRes.weekly.map(w => `
            <tr>
              <td>${w.week}</td>
              <td style="color:${NFL_TEAMS[w.opponent]?.primary || 'inherit'}">${w.opponent}</td>
              ${cols.map(c => `<td>${w[c]}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
        <tfoot>
          <tr style="font-weight:800;border-top:2px solid var(--border)">
            <td colspan="2">Total</td>
            ${cols.map(c => `<td>${statRes.totals[c]}</td>`).join('')}
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

const PLAYER_STAT_LABELS = {
  passing_yards: 'Pass Yds', passing_tds: 'Pass TD', passing_interceptions: 'INT',
  carries: 'Car', rushing_yards: 'Rush Yds', rushing_tds: 'Rush TD',
  receptions: 'Rec', targets: 'Tgt', receiving_yards: 'Rec Yds', receiving_tds: 'Rec TD',
  def_sacks: 'Sacks', def_interceptions: 'Def INT', fantasy_points: 'Fantasy Pts',
};

// === SETTINGS ===
function renderSettings() {
  const el = document.getElementById('page-settings');

  el.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title">Settings</div>
        <div class="page-subtitle">Personalize your NFL Predictor</div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" onclick="toggleTheme()">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
    </div>

    <div class="settings-grid">
      <div class="settings-section">
        <div class="settings-section-title">Account</div>
        <div class="settings-row">
          <div>
            <div class="settings-label">Logged in as</div>
            <div class="settings-desc">${escapeAttr(localStorage.getItem('nfl_auth_email') || '—')}</div>
          </div>
          <button class="filter-btn" onclick="authLogout()">Log Out</button>
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">Password</div>
            <div class="settings-desc">Change the password you log in with.</div>
          </div>
          <button class="filter-btn" id="change-pw-toggle" onclick="toggleChangePasswordForm()">Change Password</button>
        </div>
        <form id="change-pw-form" class="change-pw-form" style="display:none" onsubmit="event.preventDefault(); submitChangePassword();">
          <input type="email" class="auth-input" autocomplete="username" value="${escapeAttr(localStorage.getItem('nfl_auth_email') || '')}" style="display:none" readonly>
          <input type="password" id="change-pw-current" class="auth-input" placeholder="Current password" autocomplete="current-password" required>
          <input type="password" id="change-pw-new" class="auth-input" placeholder="New password (min. 8 characters)" autocomplete="new-password" required>
          <input type="password" id="change-pw-confirm" class="auth-input" placeholder="Confirm new password" autocomplete="new-password" required>
          <div id="change-pw-msg"></div>
          <button type="submit" class="auth-submit-btn" id="change-pw-submit">Update Password</button>
        </form>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">Team & Theme</div>

        <div class="settings-row" style="flex-direction:column;align-items:flex-start;gap:10px">
          <div>
            <div class="settings-label">Favorite Team</div>
            <div class="settings-desc">Current: ${state.favoriteTeam ? NFL_TEAMS[state.favoriteTeam]?.name : 'Not set'}</div>
          </div>
          ${renderTeamPickerGrid()}
          ${renderThemeLivePreview()}
        </div>

        <div class="settings-row">
          <div>
            <div class="settings-label">Color Theme</div>
            <div class="settings-desc">Currently: ${state.theme === 'dark' ? 'Dark' : state.theme === 'light' ? 'Light' : 'Prestige'}</div>
          </div>
          <label class="toggle-switch">
            <input type="checkbox" ${state.theme === 'light' ? 'checked' : ''} onchange="toggleTheme()">
            <span class="toggle-slider"></span>
          </label>
        </div>

        <div class="settings-row">
          <div>
            <div class="settings-label">👑 Prestige Mode</div>
            <div class="settings-desc">${prestigeThemeUnlocked() ? 'Gold/dark theme unlocked by Grand Design.' : 'Forge Grand Design to unlock a gold prestige theme.'}</div>
          </div>
          <button class="filter-btn ${state.theme === 'prestige' ? 'active' : ''}" ${prestigeThemeUnlocked() ? '' : 'disabled'} onclick="setTheme(state.theme === 'prestige' ? 'dark' : 'prestige')">
            ${state.theme === 'prestige' ? 'Disable' : prestigeThemeUnlocked() ? 'Enable' : 'Locked'}
          </button>
        </div>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">LLM API Key</div>
        <div class="settings-row" style="flex-direction:column;align-items:flex-start;gap:10px">
          <div>
            <div class="settings-label">Anthropic API Key</div>
            <div class="settings-desc">Enter your Claude API key to use live predictions instead of mock data</div>
          </div>
          <div class="api-key-input-wrap full-width">
            <input type="password" id="api-key-input" placeholder="sk-ant-..." value="${state.apiKey}" oninput="saveApiKey(this.value)">
            <span class="eye-btn" onclick="toggleApiKeyVisibility()">👁</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;min-height:16px">
            <div style="font-size:11px;color:var(--text-muted)">Key is stored in localStorage only. Never sent anywhere without your action.</div>
            <div id="api-key-saved" style="font-size:11px;color:#4ade80;opacity:0;transition:opacity 0.3s">Saved</div>
          </div>
        </div>
      </div>

      <div class="settings-section" style="grid-column:span 2">
        <div class="settings-section-title">Model Tuning</div>
        <div class="settings-desc" style="margin-bottom:12px">Scale how much each factor influences the prediction model. Each factor's real trained default is different — shown next to its slider.</div>
        <div id="model-weights-card">
          <div style="color:var(--text-muted);font-size:12px">Loading...</div>
        </div>
      </div>

      <div class="settings-section" style="grid-column:span 2">
        <div class="settings-section-title">About NFL Predictor</div>
        <div class="about-text">
          <p>NFL Predictor is a personal tool for tracking NFL game predictions powered by AI analysis. It provides game-by-game breakdowns, season projections, player analysis, and award predictions for the 2026 NFL season.</p>
          <p style="margin-top:8px">Predictions are generated by feeding live NFL data (team records, injury reports, historical matchups, and conditions) into an LLM, which reasons through each game and provides a confidence-weighted pick with full analysis.</p>
          <p style="margin-top:8px">Running on <strong>real 2026 NFL schedule and standings data</strong>, with predictions from the live model.</p>
        </div>
      </div>

      <div class="settings-section danger-zone">
        <div class="settings-section-title">Danger Zone</div>
        <div class="danger-stripe-trigger" onclick="openInlineCodeField(this.parentElement, 'Type a name...', submitDangerCode)"></div>
        ${localStorage.getItem('nfl_code_27489_revealed') === 'true' ? `<div class="code-reveal-banner">🔓 27489</div>` : ''}
        <div class="settings-row">
          <div>
            <div class="settings-label">Reset My Picks</div>
            <div class="settings-desc">Clears every game pick you've made. Earned Beat the Bot badges are not affected.</div>
          </div>
          <button class="reset-btn" onclick="confirmResetPicks()">Reset</button>
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">Reset All Settings</div>
            <div class="settings-desc">Clears favorite team, API key, and theme</div>
          </div>
          <button class="reset-btn" onclick="confirmReset()">Reset</button>
        </div>
      </div>
    </div>

    <!-- Confirm dialog -->
    <div id="confirm-overlay" style="display:none" class="confirm-overlay">
      <div class="confirm-box">
        <div class="confirm-title">Reset all settings?</div>
        <div class="confirm-body">This will clear your favorite team, API key, and theme preferences. The app will reload.</div>
        <div class="confirm-actions">
          <button class="btn-secondary" onclick="document.getElementById('confirm-overlay').style.display='none'">Cancel</button>
          <button class="reset-btn" onclick="doReset()">Yes, reset</button>
        </div>
      </div>
    </div>

    <!-- Confirm dialog: reset picks -->
    <div id="confirm-picks-overlay" style="display:none" class="confirm-overlay">
      <div class="confirm-box">
        <div class="confirm-title">Reset all your picks?</div>
        <div class="confirm-body">This clears every game pick you've made. Any Beat the Bot badges you've already earned stay earned.</div>
        <div class="confirm-actions">
          <button class="btn-secondary" onclick="document.getElementById('confirm-picks-overlay').style.display='none'">Cancel</button>
          <button class="reset-btn" onclick="doResetPicks()">Yes, reset my picks</button>
        </div>
      </div>
    </div>

    <div class="version-footer">NFL Predictor v1.0 — Week ${LIVE_WEEK_NUM} · ${CURRENT_SEASON} Season</div>
  `;

  loadModelWeights();
}

const FACTOR_GROUP_LABELS = {
  elo: 'Elo Rating',
  recent_form: 'Recent Form',
  h2h: 'Head-to-Head',
  coaching_situational: 'Coaching + Situational',
  position_strengths: 'Position Strengths',
};

async function loadModelWeights() {
  const res = await apiFetch('/model/weights');
  const card = document.getElementById('model-weights-card');
  if (!card) return;
  if (!res) {
    card.innerHTML = '<div style="color:var(--text-muted);font-size:12px">Backend unavailable — start the API server to tune the model.</div>';
    return;
  }
  const weights = res.weights || {};
  const defaults = res.defaults || {};
  const min = res.min ?? 0, max = res.max ?? 3;
  card.innerHTML = Object.entries(FACTOR_GROUP_LABELS).map(([key, label]) => {
    const val = weights[key] ?? 1.0;
    const def = defaults[key];
    const pct = ((val - min) / (max - min)) * 100;
    return `
      <div class="settings-row" style="flex-direction:column;align-items:flex-start;gap:6px">
        <div style="display:flex;justify-content:space-between;width:100%">
          <div class="settings-label">${label}${def != null ? ` <span style="color:var(--text-muted);font-weight:400">(default ${def.toFixed(1)}x)</span>` : ''}</div>
          <div class="settings-desc" id="model-weight-val-${key}">${val.toFixed(1)}x</div>
        </div>
        <input type="range" class="sim-slider" min="${min}" max="${max}" step="0.1" value="${val}"
          style="width:100%;--pct:${pct}%" oninput="onModelWeightInput('${key}', this.value, ${min}, ${max})"
          onchange="saveModelWeight('${key}', this.value)">
      </div>
    `;
  }).join('');
}

function onModelWeightInput(key, val, min, max) {
  const el = document.getElementById(`model-weight-val-${key}`);
  if (el) el.textContent = parseFloat(val).toFixed(1) + 'x';
  if (event && event.target) {
    const pct = ((parseFloat(val) - min) / (max - min)) * 100;
    event.target.style.setProperty('--pct', pct + '%');
  }
}

async function saveModelWeight(key, val) {
  await apiPost('/model/weights', { [key]: parseFloat(val) });
  livePredictionCache = {};
}

function renderThemeLivePreview() {
  const team = state.favoriteTeam ? NFL_TEAMS[state.favoriteTeam] : null;
  const name = team ? team.name : 'No team selected';
  const abbr = team ? team.abbr : '—';
  return `
    <div class="theme-preview-wrap">
      <div class="theme-preview-label">Live Preview</div>
      <div class="theme-preview-card">
        <div class="theme-preview-swatch" style="background:var(--accent)"></div>
        <div class="theme-preview-info">
          <div class="theme-preview-team">${name}</div>
          <div class="theme-preview-sub">Accent color applied across every glow, chart, and highlight</div>
        </div>
        <div class="theme-preview-badge" style="border-color:var(--accent);color:var(--accent)">${abbr}</div>
      </div>
    </div>
  `;
}

function renderTeamPickerGrid() {
  const confs = ['AFC', 'NFC'];
  const divs = ['East', 'North', 'South', 'West'];
  let html = '<div class="team-picker-grid-wrap">';
  confs.forEach(conf => {
    html += `<div class="team-picker-conf-label">${conf}</div>`;
    divs.forEach(div => {
      const teams = DIVISIONS[conf][div];
      html += `<div class="team-picker-div-label">${div}</div><div class="team-picker-row">`;
      teams.forEach(abbr => {
        const team = NFL_TEAMS[abbr];
        const rgb = hexToRgb(team.primary);
        const rgbStr = rgb ? `${rgb.r},${rgb.g},${rgb.b}` : '100,100,100';
        const isActive = state.favoriteTeam === abbr;
        html += `<button class="team-picker-btn ${isActive ? 'active' : ''}"
          style="--btn-color:${team.primary};--btn-rgb:${rgbStr}"
          onclick="selectFavoriteTeam('${abbr}')"
          title="${team.name}">${abbr}</button>`;
      });
      html += `</div>`;
    });
  });
  html += '</div>';
  return html;
}

function selectFavoriteTeam(abbr) {
  state.favoriteTeam = abbr;
  saveState();
  applyTeamColors();
  renderSidebar();
  renderSettings();
}

function saveApiKey(val) {
  state.apiKey = val;
  localStorage.setItem('nfl_api_key', val);
  const el = document.getElementById('api-key-saved');
  if (!el) return;
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.opacity = '0'; }, 2000);
}

function toggleApiKeyVisibility() {
  const input = document.getElementById('api-key-input');
  if (input) input.type = input.type === 'password' ? 'text' : 'password';
}

function submitDangerCode(value) {
  const norm = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (norm !== 'myles garret' && norm !== 'myles garrett') return;
  localStorage.setItem('nfl_code_27489_revealed', 'true');
  renderSettings();
}

function confirmReset() {
  document.getElementById('confirm-overlay').style.display = 'flex';
}

function doReset() {
  localStorage.clear();
  location.reload();
}

function confirmResetPicks() {
  document.getElementById('confirm-picks-overlay').style.display = 'flex';
}

function doResetPicks() {
  state.userPicks = {};
  saveState();
  document.getElementById('confirm-picks-overlay').style.display = 'none';
  updateSidebarRecord();
  updateSidebarProfile();
  updatePicksSummaryBar();
  if (state.page === 'picks') renderWeeklyPicks();
  if (state.page === 'beatbot') renderBeatBot();
  if (state.page === 'dashboard') renderDashboard();
}

// === TEAM PICKER MODAL ===
function showTeamPicker() {
  const overlay = document.getElementById('team-picker-overlay');
  if (overlay) { overlay.style.display = 'flex'; return; }

  const modal = document.createElement('div');
  modal.id = 'team-picker-overlay';
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal-box" onclick="event.stopPropagation()">
      <div class="modal-title">Choose Your Team</div>
      <div class="modal-subtitle">Select your favorite NFL team to personalize the app</div>
      <span class="modal-close" onclick="closeTeamPicker()">×</span>
      ${['AFC','NFC'].map(conf => `
        <div class="picker-conf-section">
          <div class="picker-conf-label">${conf}</div>
          ${['East','North','South','West'].map(div => `
            <div class="picker-division">
              <div class="picker-div-label">${div}</div>
              <div class="picker-teams-row">
                ${DIVISIONS[conf][div].map(t => `
                  <button class="picker-team-btn ${state.favoriteTeam === t ? 'selected' : ''}"
                    onclick="selectPickerTeam('${t}')" data-team="${t}">
                    ${t}
                  </button>
                `).join('')}
              </div>
            </div>
          `).join('')}
        </div>
      `).join('')}
      <div class="modal-actions">
        <button class="btn-secondary" onclick="closeTeamPicker()">Skip</button>
        <button class="btn-primary" onclick="confirmPickerTeam()">Confirm</button>
      </div>
    </div>
  `;
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeTeamPicker();
  });
  document.body.appendChild(modal);
}

let pickerSelectedTeam = null;

function selectPickerTeam(abbr) {
  pickerSelectedTeam = abbr;
  document.querySelectorAll('.picker-team-btn').forEach(btn => {
    btn.classList.toggle('selected', btn.dataset.team === abbr);
  });
}

function confirmPickerTeam() {
  if (pickerSelectedTeam || state.favoriteTeam) {
    state.favoriteTeam = pickerSelectedTeam || state.favoriteTeam;
    saveState();
    applyTeamColors();
    closeTeamPicker();
    firstRenderReady.then(renderAll);
  }
}

function closeTeamPicker() {
  const overlay = document.getElementById('team-picker-overlay');
  if (overlay) overlay.style.display = 'none';
  if (!state.favoriteTeam) firstRenderReady.then(renderAll);
}

// === WATCH GAME ===
const NETWORK_STREAMS = {
  'CBS':  { name: 'Paramount+',  url: 'https://www.paramountplus.com/live-tv/stream/cbs/' },
  'NBC':  { name: 'Peacock',     url: 'https://www.peacocktv.com/watch/live/sports/nfl' },
  'FOX':  { name: 'Fox Sports',  url: 'https://www.foxsports.com/live' },
  'ESPN': { name: 'ESPN+',       url: 'https://www.espn.com/watch/' },
  'ABC':  { name: 'ESPN+',       url: 'https://www.espn.com/watch/' },
  'NFL+': { name: 'NFL+',        url: 'https://www.nfl.com/plus' },
};

function networkStreamer(network) {
  return NETWORK_STREAMS[network] || { name: network, url: 'https://www.nfl.com' };
}

function watchGame(network, away, home, gameId) {
  const game = gameId && MOCK_GAMES.find(g => g.id === gameId);
  if (game && game.status === 'live') {
    openGameSim(game);
  } else {
    const streamer = networkStreamer(network);
    window.open(streamer.url, '_blank');
  }
}

// === GAME SIMULATION OVERLAY (Canvas) ===

// ---- Field constants (canvas coords) ----
// Canvas is 700 wide x 420 tall
// Field: endzone 60px each side, play area 580px (= 100 yards)
const SIM_W = 700, SIM_H = 420;
const SIM_EZ = 60;           // endzone width px
const SIM_FIELD_W = SIM_W - SIM_EZ * 2; // 580 play-field px
const SIM_TOP = 60, SIM_BOT = SIM_H - 30; // field top/bottom y
const SIM_MID_Y = (SIM_TOP + SIM_BOT) / 2;
const SIM_FIELD_H = SIM_BOT - SIM_TOP;

function yardToPx(yard) {
  // yard 0 = away endzone left edge, yard 100 = home endzone right edge
  return SIM_EZ + (yard / 100) * SIM_FIELD_W;
}

// ---- Formations (all coords relative to LOS, dir=+1 means attacking right) ----
// Each formation returns array of {dx, dy, role, idx} where dx/dy are yards/field-height-fraction offsets from LOS
// dx negative = behind LOS (offense backfield), positive = in front (defense)
// dy is fraction of field height from center: -0.5=top sideline, +0.5=bottom sideline

function getOffenseFormation(formName) {
  // dx = yards behind LOS (negative = behind), dy = -0.5..+0.5 from center
  switch (formName) {
    case 'shotgun': return [
      { dx: -5,  dy:  0,     role: 'QB'  },  // QB in shotgun
      { dx:  0,  dy: -0.08,  role: 'OL'  },  // center
      { dx:  0,  dy: -0.16,  role: 'OL'  },  // LG
      { dx:  0,  dy:  0.08,  role: 'OL'  },  // RG
      { dx:  0,  dy: -0.24,  role: 'OL'  },  // LT
      { dx:  0,  dy:  0.24,  role: 'OL'  },  // RT
      { dx: -4,  dy:  0.1,   role: 'RB'  },  // RB next to QB
      { dx: -1,  dy: -0.38,  role: 'WR'  },  // X receiver far left
      { dx: -1,  dy:  0.38,  role: 'WR'  },  // Z receiver far right
      { dx: -2,  dy: -0.28,  role: 'WR'  },  // slot left
      { dx:  0,  dy:  0.31,  role: 'TE'  },  // TE right of RT
    ];
    case 'iformation': return [
      { dx:  0,  dy:  0,     role: 'QB'  },  // QB under center
      { dx:  0,  dy: -0.08,  role: 'OL'  },
      { dx:  0,  dy: -0.16,  role: 'OL'  },
      { dx:  0,  dy:  0.08,  role: 'OL'  },
      { dx:  0,  dy: -0.24,  role: 'OL'  },
      { dx:  0,  dy:  0.24,  role: 'OL'  },
      { dx: -4,  dy:  0,     role: 'FB'  },  // FB directly behind QB
      { dx: -8,  dy:  0,     role: 'RB'  },  // RB behind FB
      { dx: -1,  dy: -0.42,  role: 'WR'  },  // WR split wide left
      { dx: -1,  dy:  0.42,  role: 'WR'  },  // WR split wide right
      { dx:  0,  dy:  0.31,  role: 'TE'  },  // TE
    ];
    case 'empty': return [
      { dx: -5,  dy:  0,     role: 'QB'  },
      { dx:  0,  dy: -0.08,  role: 'OL'  },
      { dx:  0,  dy: -0.16,  role: 'OL'  },
      { dx:  0,  dy:  0.08,  role: 'OL'  },
      { dx:  0,  dy: -0.24,  role: 'OL'  },
      { dx:  0,  dy:  0.24,  role: 'OL'  },
      { dx: -1,  dy: -0.44,  role: 'WR'  },  // far left
      { dx: -1,  dy:  0.44,  role: 'WR'  },  // far right
      { dx: -3,  dy: -0.28,  role: 'WR'  },  // slot left
      { dx: -3,  dy:  0.28,  role: 'WR'  },  // slot right
      { dx: -1,  dy: -0.1,   role: 'TE'  },  // tight slot
    ];
    case 'goalline': return [
      { dx:  0,  dy:  0,     role: 'QB'  },  // under center
      { dx:  0,  dy: -0.08,  role: 'OL'  },
      { dx:  0,  dy: -0.16,  role: 'OL'  },
      { dx:  0,  dy:  0.08,  role: 'OL'  },
      { dx:  0,  dy: -0.22,  role: 'OL'  },
      { dx:  0,  dy:  0.22,  role: 'OL'  },
      { dx: -3,  dy:  0,     role: 'FB'  },
      { dx: -6,  dy:  0,     role: 'RB'  },
      { dx:  0,  dy: -0.3,   role: 'TE'  },  // extra TE left
      { dx:  0,  dy:  0.3,   role: 'TE'  },  // extra TE right
      { dx: -1,  dy: -0.44,  role: 'WR'  },
    ];
  }
}

function getDefenseFormation(formName) {
  switch (formName) {
    case '43': return [
      { dx: 1,   dy: -0.12,  role: 'DL'  },
      { dx: 1,   dy: -0.04,  role: 'DL'  },
      { dx: 1,   dy:  0.04,  role: 'DL'  },
      { dx: 1,   dy:  0.12,  role: 'DL'  },
      { dx: 8,   dy: -0.18,  role: 'LB'  },
      { dx: 8,   dy:  0,     role: 'LB'  },
      { dx: 8,   dy:  0.18,  role: 'LB'  },
      { dx: 3,   dy: -0.42,  role: 'CB'  },  // CB on WR left
      { dx: 3,   dy:  0.42,  role: 'CB'  },  // CB on WR right
      { dx: 20,  dy: -0.22,  role: 'S'   },  // FS
      { dx: 12,  dy:  0.22,  role: 'S'   },  // SS
    ];
    case '34': return [
      { dx: 1,   dy: -0.1,   role: 'DL'  },
      { dx: 1,   dy:  0,     role: 'DL'  },
      { dx: 1,   dy:  0.1,   role: 'DL'  },
      { dx: 7,   dy: -0.22,  role: 'LB'  },
      { dx: 7,   dy: -0.08,  role: 'LB'  },
      { dx: 7,   dy:  0.08,  role: 'LB'  },
      { dx: 7,   dy:  0.22,  role: 'LB'  },
      { dx: 3,   dy: -0.42,  role: 'CB'  },
      { dx: 3,   dy:  0.42,  role: 'CB'  },
      { dx: 20,  dy: -0.15,  role: 'S'   },
      { dx: 20,  dy:  0.15,  role: 'S'   },
    ];
    case 'nickel': return [
      { dx: 1,   dy: -0.12,  role: 'DL'  },
      { dx: 1,   dy: -0.04,  role: 'DL'  },
      { dx: 1,   dy:  0.04,  role: 'DL'  },
      { dx: 1,   dy:  0.12,  role: 'DL'  },
      { dx: 8,   dy: -0.06,  role: 'LB'  },
      { dx: 8,   dy:  0.06,  role: 'LB'  },
      { dx: 3,   dy: -0.44,  role: 'CB'  },
      { dx: 3,   dy:  0.44,  role: 'CB'  },
      { dx: 5,   dy: -0.28,  role: 'CB'  },  // nickel CB (slot)
      { dx: 18,  dy: -0.15,  role: 'S'   },
      { dx: 18,  dy:  0.15,  role: 'S'   },
    ];
  }
}

// ---- Canvas helpers ----
const SIM_PX_PER_YARD = SIM_FIELD_W / 100;

function formToCanvas(template, losX, dir, color, isOffense) {
  // Players animate from a neutral cluster into their formation positions
  // Offense huddles behind LOS, defense clusters a few yards upfield
  const huddleX = isOffense ? losX - dir * 8 * SIM_PX_PER_YARD : losX + dir * 6 * SIM_PX_PER_YARD;
  return template.map((p, i) => {
    const cx = losX + p.dx * dir * SIM_PX_PER_YARD;
    const cy = SIM_MID_Y + p.dy * SIM_FIELD_H;
    // Start position: clustered near huddle point with slight spread
    const startX = huddleX + (Math.random() - 0.5) * 10;
    const startY = SIM_MID_Y + (Math.random() - 0.5) * 20;
    return { ...p, x: startX, y: startY, tx: cx, ty: cy, color, idx: i };
  });
}

function pickFormations(down, toGo) {
  let offForm, defForm;
  if (toGo <= 2) { offForm = 'goalline'; defForm = '34'; }
  else if (down >= 3 && toGo >= 8) { offForm = 'empty'; defForm = 'nickel'; }
  else if (down === 1 && Math.random() < 0.4) { offForm = 'iformation'; defForm = '43'; }
  else { offForm = 'shotgun'; defForm = Math.random() < 0.5 ? '43' : 'nickel'; }
  return { offForm, defForm };
}

// ---- Simulation state ----
let simState = null;
let simRAF = null;
let simPlayTimer = null;
let simCanvas = null;
let simCtx = null;

// Camera state
let simCam = { x: SIM_W/2, y: SIM_H/2, zoom: 1, tx: SIM_W/2, ty: SIM_H/2, tzoom: 1 };

function openGameSim(game) {
  const awayTeam = NFL_TEAMS[game.away];
  const homeTeam = NFL_TEAMS[game.home];

  simState = {
    game,
    awayColor: awayTeam.primary,
    homeColor: homeTeam.primary,
    awayColorSec: awayTeam.secondary || '#ffffff',
    homeColorSec: homeTeam.secondary || '#ffffff',
    awayScore: game.awayScore,
    homeScore: game.homeScore,
    quarter: game.liveQuarter,
    timeLeft: game.liveTime,
    down: 1, toGo: 10,
    possession: Math.random() < 0.5 ? game.away : game.home,
    ballYard: 25,
    crowdEnergy: 0.5,
    phase: 'huddle',
    phaseT: 0,
    offPlayers: [],
    defPlayers: [],
    ball: { x: 0, y: SIM_MID_Y },
    ballTarget: { x: 0, y: SIM_MID_Y },
    ballArc: false,
    dir: 1,
    losX: 0,
    slowMo: false,
    slowMoTimer: 0,
    targetPlayerIdx: -1,
    gameOver: false,
  };

  simCam = { x: SIM_W/2, y: SIM_MID_Y, zoom: 1, tx: SIM_W/2, ty: SIM_MID_Y, tzoom: 1 };

  resetFormation(simState);

  const overlay = document.getElementById('game-sim-overlay');
  overlay.classList.add('active');
  document.getElementById('sim-final-screen').classList.remove('active');

  // Letterbox animation
  const ltop = document.getElementById('sim-letterbox-top');
  const lbot = document.getElementById('sim-letterbox-bot');
  ltop.classList.add('active');
  lbot.classList.add('active');

  simCanvas = document.getElementById('sim-canvas');
  simCanvas.width = SIM_W;
  simCanvas.height = SIM_H;
  simCtx = simCanvas.getContext('2d');

  updateSimBug();

  if (simRAF) cancelAnimationFrame(simRAF);
  if (simPlayTimer) clearTimeout(simPlayTimer);
  simLoop(performance.now());
  scheduleNextPlay(1800);
}

function closeGameSim() {
  const overlay = document.getElementById('game-sim-overlay');
  overlay.classList.remove('active');
  document.getElementById('sim-letterbox-top').classList.remove('active');
  document.getElementById('sim-letterbox-bot').classList.remove('active');
  document.getElementById('sim-final-screen').classList.remove('active');
  if (simRAF) { cancelAnimationFrame(simRAF); simRAF = null; }
  if (simPlayTimer) { clearTimeout(simPlayTimer); simPlayTimer = null; }
  if (simConfettiRAF) { cancelAnimationFrame(simConfettiRAF); simConfettiRAF = null; }
  simState = null;
}

// ---- Layout a formation given current simState ----
function resetFormation(s) {
  const losX = yardToPx(s.ballYard);
  const isAwayOff = s.possession === s.game.away;
  const dir = isAwayOff ? 1 : -1;

  const offColor = isAwayOff ? s.awayColor : s.homeColor;
  const defColor = isAwayOff ? s.homeColor : s.awayColor;

  const { offForm, defForm } = pickFormations(s.down, s.toGo);
  s.currentOffForm = offForm;
  s.currentDefForm = defForm;

  s.offPlayers = formToCanvas(getOffenseFormation(offForm), losX, dir, offColor, true);
  s.defPlayers = formToCanvas(getDefenseFormation(defForm), losX, dir, defColor, false);

  s.dir = dir;
  s.losX = losX;
  s.ball = { x: losX, y: SIM_MID_Y };
  s.ballTarget = { x: losX, y: SIM_MID_Y };
  s.ballArc = false;
  s.phase = 'huddle';
  s.phaseT = 0;
  s.targetPlayerIdx = -1;
}

// ---- Play types ----
function pickPlayType(s) {
  const r = Math.random();
  if (s.ballYard >= 90 && r < 0.12) return 'touchdown_rush';
  if (r < 0.06) return 'touchdown_pass';
  if (r < 0.08) return 'interception';
  if (r < 0.10) return 'sack';
  if (r < 0.13) return 'fumble';
  if (r < 0.18) return 'incomplete';
  if (r < 0.22) return 'punt';
  if (r < 0.40) return 'run';
  return 'pass';
}

function scheduleNextPlay(delay) {
  if (simPlayTimer) clearTimeout(simPlayTimer);
  simPlayTimer = setTimeout(executePlay, delay);
}

function executePlay() {
  if (!simState) return;
  const s = simState;
  const type = pickPlayType(s);
  const isAwayPoss = s.possession === s.game.away;
  const dir = s.dir;

  let gainYards = 0;
  let scored = false;
  let turnover = false;
  let bigPlayLabel = null;
  const isPass = ['pass','touchdown_pass','interception','incomplete'].includes(type);
  const isRun  = ['run','touchdown_rush','fumble'].includes(type);

  if (type === 'run')           gainYards = Math.floor(Math.random() * 9) - 1;
  else if (type === 'pass')     gainYards = Math.floor(Math.random() * 22) + 2;
  else if (type === 'incomplete') gainYards = 0;
  else if (type === 'sack')     gainYards = -(Math.floor(Math.random() * 8) + 2);
  else if (type === 'touchdown_rush' || type === 'touchdown_pass') {
    gainYards = 100 - s.ballYard; scored = true; bigPlayLabel = '🏈 TOUCHDOWN!';
  } else if (type === 'interception') {
    turnover = true; gainYards = 0; bigPlayLabel = '💥 INTERCEPTED!';
  } else if (type === 'fumble') {
    turnover = true; gainYards = 0; bigPlayLabel = '💥 FUMBLE!';
  } else if (type === 'punt') {
    gainYards = Math.floor(Math.random() * 25) + 30; turnover = true;
  }

  // Bake in current visual positions so snap animation starts from formation, not huddle start
  const preSnapT = easeInOut(Math.min(1, s.phaseT * 1.4));
  s.offPlayers.forEach(p => {
    p.x = lerpLinear(p.x, p.tx, preSnapT);
    p.y = lerpLinear(p.y, p.ty, preSnapT);
  });
  s.defPlayers.forEach(p => {
    p.x = lerpLinear(p.x, p.tx, preSnapT);
    p.y = lerpLinear(p.y, p.ty, preSnapT);
  });

  s.phase = 'snap';
  s.phaseT = 0;

  // --- Gain position on field (canvas x) ---
  const gainedBallYard = Math.max(1, Math.min(99, s.ballYard + gainYards * (isAwayPoss ? 1 : -1)));
  const resultX = scored ? (isAwayPoss ? yardToPx(99) : yardToPx(1)) : yardToPx(gainedBallYard);

  // Pick target receiver for pass plays (first WR or TE in offPlayers)
  const skillPlayers = s.offPlayers.filter(p => ['WR','TE','RB'].includes(p.role));
  const targetPlayer = skillPlayers[Math.floor(Math.random() * skillPlayers.length)] || s.offPlayers[0];
  s.targetPlayerIdx = s.offPlayers.indexOf(targetPlayer);

  // ---- OFFENSE routes ----
  s.offPlayers.forEach(p => {
    if (p.role === 'QB') {
      if (isRun) {
        // Hand off and step to the side
        p.tx = p.x + dir * 15;
        p.ty = p.y;
      } else if (type === 'sack') {
        p.tx = p.x - dir * 10;
        p.ty = p.y;
      } else {
        // Drop back in pocket
        p.tx = p.x - dir * 20;
        p.ty = p.y + (Math.random() - 0.5) * 8;
      }
    } else if (p.role === 'OL') {
      // OL fires forward off the line
      p.tx = p.x + dir * (isRun ? 14 : 6);
      p.ty = p.y + (Math.random() - 0.5) * 10;
    } else if (p.role === 'WR') {
      if (p === targetPlayer && isPass) {
        // Target runs to the result spot
        p.tx = resultX;
        p.ty = p.y + (Math.random() - 0.5) * 30;
      } else if (isPass) {
        // Other WRs run routes — out, go, post based on their position
        const routeType = Math.random();
        const routeDepth = (Math.random() * 40 + 20) * SIM_PX_PER_YARD;
        const lateralShift = routeType < 0.33
          ? -Math.sign(p.dy) * SIM_FIELD_H * 0.15  // out route (away from center)
          : (routeType < 0.66 ? SIM_FIELD_H * 0.1 * -Math.sign(p.dy) : 0); // post / go
        p.tx = p.x + dir * routeDepth;
        p.ty = p.y + lateralShift;
      } else {
        // Run play — WRs stalk-block their CB
        p.tx = p.x + dir * 10;
        p.ty = p.y;
      }
    } else if (p.role === 'TE') {
      if (p === targetPlayer && isPass) {
        p.tx = resultX;
        p.ty = p.y + (Math.random() - 0.5) * 20;
      } else if (isPass) {
        // TE seam or flat route
        p.tx = p.x + dir * (Math.random() * 25 + 10) * SIM_PX_PER_YARD;
        p.ty = p.y + (Math.random() - 0.5) * SIM_FIELD_H * 0.15;
      } else {
        p.tx = p.x + dir * 10;
        p.ty = p.y;
      }
    } else if (p.role === 'RB' || p.role === 'FB') {
      if (isRun) {
        // Carry the ball to result spot
        p.tx = resultX;
        p.ty = SIM_MID_Y + (Math.random() - 0.5) * SIM_FIELD_H * 0.15;
      } else if (p === targetPlayer && isPass) {
        p.tx = resultX;
        p.ty = p.y + (Math.random() - 0.5) * SIM_FIELD_H * 0.1;
      } else {
        // Check release or stay in protection
        p.tx = p.x + dir * 8;
        p.ty = p.y + (Math.random() - 0.5) * 15;
      }
    }
  });

  // ---- DEFENSE reactions ----
  s.defPlayers.forEach(p => {
    if (p.role === 'DL') {
      if (isRun) {
        // DL fights through OL toward the ball carrier
        p.tx = resultX + (Math.random() - 0.5) * 30;
        p.ty = SIM_MID_Y + (Math.random() - 0.5) * SIM_FIELD_H * 0.2;
      } else if (type === 'sack') {
        // DL gets through to QB
        const qb = s.offPlayers.find(q => q.role === 'QB');
        p.tx = (qb ? qb.tx : p.x) + (Math.random() - 0.5) * 15;
        p.ty = (qb ? qb.ty : p.y) + (Math.random() - 0.5) * 10;
      } else {
        p.tx = p.x + dir * (Math.random() * 10 + 4);
        p.ty = p.y + (Math.random() - 0.5) * 10;
      }
    } else if (p.role === 'LB') {
      // LBs pursue the result spot
      p.tx = resultX + (Math.random() - 0.5) * 40;
      p.ty = SIM_MID_Y + (Math.random() - 0.5) * SIM_FIELD_H * 0.25;
    } else if (p.role === 'CB') {
      if (isPass) {
        // CB covers — find nearest WR and follow them
        const nearestWR = s.offPlayers.filter(o => o.role === 'WR' || o.role === 'TE')
          .sort((a, b) => Math.abs(a.y - p.y) - Math.abs(b.y - p.y))[0];
        if (nearestWR) {
          p.tx = nearestWR.tx + (Math.random() - 0.5) * 10;
          p.ty = nearestWR.ty + (Math.random() - 0.5) * 10;
        }
      } else {
        // CB closes on run
        p.tx = resultX + (Math.random() - 0.5) * 30;
        p.ty = SIM_MID_Y + (p.dy > 0 ? 1 : -1) * SIM_FIELD_H * 0.1;
      }
    } else if (p.role === 'S') {
      if (isPass) {
        // Safeties rotate toward the target
        p.tx = resultX + (Math.random() - 0.5) * 50;
        p.ty = SIM_MID_Y + (Math.random() - 0.5) * SIM_FIELD_H * 0.3;
      } else {
        p.tx = resultX + (Math.random() - 0.5) * 40;
        p.ty = SIM_MID_Y + (Math.random() - 0.5) * SIM_FIELD_H * 0.2;
      }
    }
  });

  // ---- Ball trajectory ----
  if (isPass && !turnover) {
    s.ballTarget = { x: resultX, y: targetPlayer.ty || SIM_MID_Y };
    s.ballArc = true;
  } else if (type === 'interception') {
    // Ball goes to a defender
    const safety = s.defPlayers.find(p => p.role === 'S') || s.defPlayers[0];
    s.ballTarget = { x: safety.tx, y: safety.ty };
    s.ballArc = true;
  } else {
    s.ballTarget = { x: resultX, y: SIM_MID_Y };
    s.ballArc = false;
  }

  // ---- Result after play animation ----
  const playDuration = 2400;
  setTimeout(() => {
    if (!simState) return;
    s.phase = 'result';
    s.ballYard = gainedBallYard;

    if (scored) {
      if (isAwayPoss) s.awayScore += 7; else s.homeScore += 7;
      s.game.awayScore = s.awayScore; s.game.homeScore = s.homeScore;
      s.crowdEnergy = Math.min(1, s.crowdEnergy + 0.45);
      s.possession = isAwayPoss ? s.game.home : s.game.away;
      s.ballYard = 25; s.down = 1; s.toGo = 10;
    } else if (turnover) {
      s.crowdEnergy = Math.min(1, s.crowdEnergy + 0.28);
      s.possession = isAwayPoss ? s.game.home : s.game.away;
      s.ballYard = gainedBallYard;
      s.down = 1; s.toGo = 10;
    } else {
      const actualGain = gainYards;
      const newToGo = Math.max(1, s.toGo - actualGain);
      if (actualGain >= s.toGo) { s.down = 1; s.toGo = 10; }
      else { s.down += 1; s.toGo = newToGo; }
      if (s.down > 4) {
        s.possession = isAwayPoss ? s.game.home : s.game.away;
        s.ballYard = gainedBallYard;
        s.down = 1; s.toGo = 10;
      }
    }

    if (bigPlayLabel) {
      s.slowMo = true; s.slowMoTimer = 120;
      showBigPlay(bigPlayLabel);
    }

    let secs = parseLiveTime(s.timeLeft) - Math.floor(Math.random() * 25 + 8);
    if (secs <= 0) { s.quarter = Math.min(s.quarter + 1, 4); secs = 15 * 60; }
    s.timeLeft = formatLiveTime(Math.max(0, secs));
    s.game.liveQuarter = s.quarter; s.game.liveTime = s.timeLeft;
    s.crowdEnergy = Math.max(0.1, s.crowdEnergy - 0.04);

    updateSimBug();
    renderSidebarScores();

    // Check for game over (Q4 clock at 0)
    if (s.quarter >= 4 && parseLiveTime(s.timeLeft) <= 0) {
      s.gameOver = true;
      setTimeout(() => { if (simState) showFinalScreen(simState); }, 1200);
      return;
    }

    setTimeout(() => {
      if (!simState) return;
      resetFormation(simState);
      scheduleNextPlay(1600);
    }, bigPlayLabel ? 2800 : 900);

  }, playDuration);
}

function showBigPlay(label) {
  const el = document.getElementById('sim-bigplay');
  el.textContent = label;
  el.classList.add('active');
  setTimeout(() => el.classList.remove('active'), 2800);
}

function updateSimBug() {
  if (!simState) return;
  const s = simState;
  const away = NFL_TEAMS[s.game.away];
  const home = NFL_TEAMS[s.game.home];

  const bugAway = document.getElementById('sim-bug-away-abbr');
  const bugHome = document.getElementById('sim-bug-home-abbr');
  if (bugAway) { bugAway.textContent = s.game.away; bugAway.style.color = s.awayColor; }
  if (bugHome) { bugHome.textContent = s.game.home; bugHome.style.color = s.homeColor; }
  const el = (id, val) => { const e = document.getElementById(id); if(e) e.textContent = val; };
  el('sim-bug-away-score', s.awayScore);
  el('sim-bug-home-score', s.homeScore);
  el('sim-bug-qtr', `Q${s.quarter}`);
  el('sim-bug-clock', s.timeLeft);

  const ordinal = ['','1ST','2ND','3RD','4TH'][s.down] || `${s.down}TH`;
  const toGoStr = s.toGo >= 10 ? '10' : s.toGo;
  el('sim-down-banner', `${ordinal} & ${toGoStr}`);

  const fillEl = document.getElementById('sim-crowd-fill');
  if (fillEl) fillEl.style.width = `${Math.round(s.crowdEnergy * 100)}%`;
}

// ---- Confetti ----
let simConfettiRAF = null;
let simConfettiParticles = [];

function startConfetti(color1, color2, canvasId = 'sim-confetti-canvas') {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const W = window.innerWidth, H = window.innerHeight;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  simConfettiParticles = Array.from({length: 180}, () => ({
    x: Math.random() * W,
    y: -20 - Math.random() * 200,
    w: 8 + Math.random() * 8,
    h: 4 + Math.random() * 4,
    rot: Math.random() * Math.PI * 2,
    rotV: (Math.random() - 0.5) * 0.15,
    vx: (Math.random() - 0.5) * 3,
    vy: 2 + Math.random() * 4,
    color: Math.random() < 0.5 ? color1 : (Math.random() < 0.5 ? color2 : '#ffffff'),
  }));
  function tick() {
    ctx.clearRect(0,0,W,H);
    simConfettiParticles.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.rot += p.rotV;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w/2, -p.h/2, p.w, p.h);
      ctx.restore();
    });
    simConfettiParticles = simConfettiParticles.filter(p => p.y < H + 30);
    if (simConfettiParticles.length > 0) simConfettiRAF = requestAnimationFrame(tick);
  }
  tick();
}

function showFinalScreen(s) {
  if (simPlayTimer) { clearTimeout(simPlayTimer); simPlayTimer = null; }
  const isAwayWin = s.awayScore > s.homeScore;
  const winTeam = isAwayWin ? s.game.away : s.game.home;
  const winColor = isAwayWin ? s.awayColor : s.homeColor;
  const winColorSec = isAwayWin ? s.awayColorSec : s.homeColorSec;

  const screen = document.getElementById('sim-final-screen');
  screen.style.setProperty('--win-color', winColor);
  screen.classList.add('active');

  document.getElementById('sim-final-winner').textContent = `${winTeam} WINS`;
  document.getElementById('sim-final-winner').style.color = winColor;
  document.getElementById('sim-final-score').textContent = `${s.awayScore} – ${s.homeScore}`;

  const pred = s.game.prediction;
  const correct = pred && pred.pick === winTeam;
  document.getElementById('sim-final-llm').innerHTML =
    `<span class="${correct ? 'badge-correct' : 'badge-wrong'}">${correct ? '✔' : '✘'}</span> LLM picked ${pred ? pred.pick : '—'}`;

  startConfetti(winColor, winColorSec);
}

// ---- Camera helpers ----
function setCameraTarget(tx, ty, tzoom) {
  simCam.tx = tx; simCam.ty = ty; simCam.tzoom = tzoom;
}

function updateCamera() {
  const ease = 0.06;
  simCam.x += (simCam.tx - simCam.x) * ease;
  simCam.y += (simCam.ty - simCam.y) * ease;
  simCam.zoom += (simCam.tzoom - simCam.zoom) * ease;
}

// ---- Render loop ----
function simLoop(now) {
  if (!simState || !simCtx) return;
  simRAF = requestAnimationFrame(simLoop);

  const s = simState;
  const speed = s.slowMo ? 0.007 : 0.022;
  s.phaseT = Math.min(1, s.phaseT + speed);
  if (s.slowMoTimer > 0) { s.slowMoTimer--; if (s.slowMoTimer <= 0) s.slowMo = false; }

  // Camera: zoom in at snap, pull back at huddle
  if (s.phase === 'snap') {
    const ballPx = s.ball.x + (s.ballTarget.x - s.ball.x) * Math.min(1, s.phaseT * 1.5);
    setCameraTarget(ballPx, SIM_MID_Y, 1.55);
  } else {
    setCameraTarget(SIM_W / 2, SIM_MID_Y, 1.0);
  }
  updateCamera();

  const ctx = simCtx;
  ctx.clearRect(0, 0, SIM_W, SIM_H);

  // Apply camera transform
  ctx.save();
  ctx.translate(SIM_W / 2, SIM_H / 2);
  ctx.scale(simCam.zoom, simCam.zoom);
  ctx.translate(-simCam.x, -simCam.y);

  drawField(ctx, s);
  drawPlayers(ctx, s);
  drawBall(ctx, s);

  ctx.restore();
}

function lerpLinear(a, b, t) { return a + (b - a) * t; }
function easeInOut(t) { return t < 0.5 ? 2*t*t : -1+(4-2*t)*t; }

// ---- Draw player as top-down body sprite ----
function drawPlayerSprite(ctx, px, py, angle, color, secColor, role, isTarget, zoomed) {
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(angle);

  const scale = role === 'OL' || role === 'DL' ? 1.15 : 1;

  // Shadow
  ctx.save();
  ctx.rotate(-angle);
  ctx.scale(1, 0.35);
  ctx.beginPath();
  ctx.arc(0, 9 * scale, 7 * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fill();
  ctx.restore();

  // Target glow ring
  if (isTarget) {
    ctx.beginPath();
    ctx.arc(0, 0, 12 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,220,0,0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Shoulder pads (wider horizontal oval)
  ctx.beginPath();
  ctx.ellipse(0, -1 * scale, 7 * scale, 5 * scale, 0, 0, Math.PI * 2);
  ctx.fillStyle = secColor || '#888';
  ctx.fill();

  // Jersey body (torso)
  ctx.beginPath();
  ctx.ellipse(0, 2 * scale, 5 * scale, 6 * scale, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  // Helmet (circle at top)
  ctx.beginPath();
  ctx.arc(0, -5 * scale, 5 * scale, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  // Facemask bar
  ctx.beginPath();
  ctx.moveTo(-3 * scale, -3 * scale);
  ctx.lineTo(3 * scale, -3 * scale);
  ctx.strokeStyle = secColor || '#aaa';
  ctx.lineWidth = 1.2 * scale;
  ctx.stroke();

  // Direction indicator (small white triangle at top of helmet)
  ctx.beginPath();
  ctx.moveTo(0, -9 * scale);
  ctx.lineTo(-2 * scale, -6.5 * scale);
  ctx.lineTo(2 * scale, -6.5 * scale);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fill();

  // Role letter on jersey
  if (zoomed || role === 'QB') {
    ctx.rotate(-angle);  // keep text upright
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = `bold ${6 * scale}px "Barlow Condensed", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(role[0], 0, 4 * scale);
  }

  ctx.restore();
}

function drawField(ctx, s) {
  const away = NFL_TEAMS[s.game.away];
  const home = NFL_TEAMS[s.game.home];

  // Dark background outside field
  ctx.fillStyle = '#080808';
  ctx.fillRect(-200, -200, SIM_W + 400, SIM_H + 400);

  // Away endzone with stripe pattern
  ctx.fillStyle = s.awayColor + '55';
  ctx.fillRect(0, SIM_TOP, SIM_EZ, SIM_FIELD_H);
  ctx.fillStyle = s.awayColor;
  ctx.font = 'bold 13px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.save();
  ctx.translate(SIM_EZ / 2, SIM_MID_Y);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(s.game.away.toUpperCase(), 0, 4);
  ctx.restore();

  // Home endzone
  ctx.fillStyle = s.homeColor + '55';
  ctx.fillRect(SIM_W - SIM_EZ, SIM_TOP, SIM_EZ, SIM_FIELD_H);
  ctx.fillStyle = s.homeColor;
  ctx.save();
  ctx.translate(SIM_W - SIM_EZ / 2, SIM_MID_Y);
  ctx.rotate(Math.PI / 2);
  ctx.fillText(s.game.home.toUpperCase(), 0, 4);
  ctx.restore();

  // Grass stripes
  for (let i = 0; i < 10; i++) {
    const x = SIM_EZ + i * (SIM_FIELD_W / 10);
    ctx.fillStyle = i % 2 === 0 ? '#0e4010' : '#0b380e';
    ctx.fillRect(x, SIM_TOP, SIM_FIELD_W / 10, SIM_FIELD_H);
  }

  // Yard lines
  ctx.lineWidth = 1;
  for (let y = 10; y <= 90; y += 10) {
    const x = yardToPx(y);
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.beginPath(); ctx.moveTo(x, SIM_TOP); ctx.lineTo(x, SIM_BOT); ctx.stroke();
    const label = y <= 50 ? y : 100 - y;
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = 'bold 10px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, SIM_TOP + 12);
    ctx.fillText(label, x, SIM_BOT - 4);
  }

  // 5-yard hash marks
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  const hashTop = SIM_MID_Y - SIM_FIELD_H * 0.12;
  const hashBot = SIM_MID_Y + SIM_FIELD_H * 0.12;
  for (let y = 5; y <= 95; y += 5) {
    const x = yardToPx(y);
    ctx.beginPath(); ctx.moveTo(x, hashTop - 5); ctx.lineTo(x, hashTop + 5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, hashBot - 5); ctx.lineTo(x, hashBot + 5); ctx.stroke();
  }

  // Goal posts (uprights)
  [SIM_EZ - 2, SIM_W - SIM_EZ + 2].forEach((gx, i) => {
    ctx.strokeStyle = 'rgba(255,220,80,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(gx, SIM_MID_Y - 18); ctx.lineTo(gx, SIM_MID_Y + 18); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(gx - 10, SIM_MID_Y - 18); ctx.lineTo(gx + 10, SIM_MID_Y - 18); ctx.stroke();
  });

  // LOS (gold dashed)
  const losX = s.losX || yardToPx(s.ballYard);
  ctx.strokeStyle = 'rgba(250,210,0,0.75)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.moveTo(losX, SIM_TOP); ctx.lineTo(losX, SIM_BOT); ctx.stroke();
  ctx.setLineDash([]);

  // First down line (orange solid)
  const fdYard = s.possession === s.game.away
    ? Math.min(100, s.ballYard + s.toGo)
    : Math.max(0, s.ballYard - s.toGo);
  const fdX = yardToPx(fdYard);
  ctx.strokeStyle = 'rgba(255,130,0,0.85)';
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(fdX, SIM_TOP); ctx.lineTo(fdX, SIM_BOT); ctx.stroke();

  // Field border
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(SIM_EZ, SIM_TOP, SIM_FIELD_W, SIM_FIELD_H);
}

function drawPlayers(ctx, s) {
  const t = easeInOut(Math.min(1, s.phaseT * 1.4));
  const zoomed = simCam.zoom > 1.3;

  const allPlayers = [...s.offPlayers, ...s.defPlayers];
  allPlayers.forEach((p, idx) => {
    const px = lerpLinear(p.x, p.tx, t);
    const py = lerpLinear(p.y, p.ty, t);

    // Compute facing angle from movement direction
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const dist = Math.sqrt(dx*dx + dy*dy);
    const angle = dist > 2 ? Math.atan2(dy, dx) + Math.PI / 2 : -Math.PI / 2;

    const isOff = idx < s.offPlayers.length;
    const isTarget = idx === s.targetPlayerIdx;
    const secColor = isOff
      ? (s.possession === s.game.away ? s.awayColorSec : s.homeColorSec)
      : (s.possession === s.game.away ? s.homeColorSec : s.awayColorSec);

    drawPlayerSprite(ctx, px, py, angle, p.color, secColor, p.role, isTarget, zoomed);
  });
}

function drawBall(ctx, s) {
  const t = easeInOut(Math.min(1, s.phaseT * 1.6));
  const bx = lerpLinear(s.ball.x, s.ballTarget.x, t);
  let by;

  if (s.ballArc && s.phase === 'snap') {
    const peak = Math.min(s.ball.y, s.ballTarget.y) - 50;
    by = s.ball.y + 4 * (peak - s.ball.y) * t * (1 - t) + (s.ballTarget.y - s.ball.y) * t;
  } else {
    by = lerpLinear(s.ball.y, s.ballTarget.y, t);
  }

  // Trail
  for (let i = 3; i >= 1; i--) {
    const tt = Math.max(0, t - i * 0.04);
    const tbx = lerpLinear(s.ball.x, s.ballTarget.x, tt);
    let tby;
    if (s.ballArc && s.phase === 'snap') {
      const peak = Math.min(s.ball.y, s.ballTarget.y) - 50;
      tby = s.ball.y + 4*(peak-s.ball.y)*tt*(1-tt) + (s.ballTarget.y-s.ball.y)*tt;
    } else { tby = lerpLinear(s.ball.y, s.ballTarget.y, tt); }
    ctx.beginPath();
    ctx.arc(tbx, tby, 2.5 - i * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,210,50,${0.15 - i*0.04})`;
    ctx.fill();
  }

  // Glow
  const grd = ctx.createRadialGradient(bx, by, 0, bx, by, 11);
  grd.addColorStop(0, 'rgba(255,230,80,0.6)');
  grd.addColorStop(1, 'rgba(255,200,0,0)');
  ctx.beginPath(); ctx.arc(bx, by, 11, 0, Math.PI * 2);
  ctx.fillStyle = grd; ctx.fill();

  // Ball emoji or drawn oval
  ctx.font = '15px serif';
  ctx.textAlign = 'center';
  ctx.fillText('🏈', bx, by + 5);
}

// === THEME ===
function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  saveState();
  applyTheme();
  // Update toggle buttons
  document.querySelectorAll('#theme-toggle-btn').forEach(btn => {
    btn.textContent = state.theme === 'dark' ? '☀️ Light' : '🌙 Dark';
  });
}

// === UTILITIES ===
function sectionHeader(title) {
  return `
    <div class="section-header">
      <div class="section-header-bar"></div>
      <span class="section-title">${title}</span>
    </div>
  `;
}

function tierClass(tier) {
  switch (tier) {
    case 'Lock': return 'tier-lock-tag';
    case 'Strong Pick': return 'tier-strong-tag';
    case 'Lean': return 'tier-lean-tag';
    case 'Toss-Up': return 'tier-tossup-tag';
    default: return 'tier-tossup-tag';
  }
}

function tierBorderClass(tier) {
  switch (tier) {
    case 'Lock': return 'tier-lock';
    case 'Strong Pick': return 'tier-strong';
    case 'Lean': return 'tier-lean';
    case 'Toss-Up': return 'tier-tossup';
    default: return 'tier-tossup';
  }
}

// Continuous red->yellow->green heat color by confidence, gated behind
// Copycat/Double Agent — a richer signal than the existing 4-bucket tier color.
function heatColor(pct) {
  const t = Math.max(0, Math.min(1, (pct - 50) / 50));
  const hue = 10 + t * 100; // 10=red, 110=green
  return `hsl(${hue}, 75%, 50%)`;
}

function renderConfGauge(pct, pickColor, oppColor) {
  const r = 18;
  const circ = 2 * Math.PI * r;
  const fillDash = (pct / 100) * circ;
  const trackDash = circ;
  return `
    <div class="conf-gauge-wrap" onclick="event.stopPropagation(); if(state.page==='picks') dropClueNote('JAX')">
      <div class="conf-gauge">
        <svg viewBox="0 0 44 44">
          <circle class="conf-gauge-track" cx="22" cy="22" r="${r}"
            stroke-dasharray="${trackDash}" stroke-dashoffset="0"/>
          <circle class="conf-gauge-fill" cx="22" cy="22" r="${r}"
            stroke="${pickColor}"
            stroke-dasharray="${circ}"
            stroke-dashoffset="${circ - fillDash}"
            style="stroke-dashoffset:${circ};"
            data-target-offset="${circ - fillDash}"/>
        </svg>
        <div class="conf-gauge-num">${pct}%</div>
      </div>
    </div>
  `;
}

function animateGauges(container) {
  (container || document).querySelectorAll('.conf-gauge-fill').forEach(circle => {
    const target = parseFloat(circle.dataset.targetOffset);
    circle.style.transition = 'stroke-dashoffset 1.5s cubic-bezier(0.22,1,0.36,1)';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        circle.style.strokeDashoffset = target;
      });
    });
  });
}

function parseMarkdown(text) {
  if (!text) return '';
  // Process line by line for headers and lists, then inline for bold/italic
  const lines = text.split('\n');
  const out = [];
  let inList = false;

  for (const raw of lines) {
    const line = raw
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>');

    if (/^###\s+(.+)/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h3>${line.replace(/^###\s+/, '')}</h3>`);
    } else if (/^##\s+(.+)/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h2>${line.replace(/^##\s+/, '')}</h2>`);
    } else if (/^- /.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${line.replace(/^- /, '')}</li>`);
    } else if (line.trim() === '') {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push('');
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(line);
    }
  }
  if (inList) out.push('</ul>');

  // Wrap consecutive non-tag lines in <p>
  const html = out.join('\n');
  return html
    .split(/\n{2,}/)
    .map(block => {
      block = block.trim();
      if (!block) return '';
      if (/^<(h[23]|ul|li|p)/.test(block)) return block;
      return `<p>${block.replace(/\n/g, '<br>')}</p>`;
    })
    .filter(Boolean)
    .join('');
}

function getMockInjuries() {
  return [
    { team: 'KC', player: 'Travis Kelce', pos: 'TE', status: 'Questionable' },
    { team: 'KC', player: 'Rashee Rice', pos: 'WR', status: 'Doubtful' },
    { team: 'SF', player: 'Trent Williams', pos: 'OT', status: 'Questionable' },
    { team: 'BAL', player: 'Odell Beckham Jr.', pos: 'WR', status: 'Out' },
    { team: 'PHI', player: 'Lane Johnson', pos: 'OT', status: 'Questionable' },
    { team: 'BUF', player: 'Dawson Knox', pos: 'TE', status: 'Out' },
    { team: 'DET', player: 'Sam LaPorta', pos: 'TE', status: 'Questionable' },
    { team: 'MIN', player: 'Jordan Addison', pos: 'WR', status: 'Out' },
    { team: 'DAL', player: 'Micah Parsons', pos: 'LB', status: 'Doubtful' },
    { team: 'GB', player: 'Romeo Doubs', pos: 'WR', status: 'Questionable' },
  ];
}

// ============================================================
// === PLAYOFF PICTURE ===
// ============================================================

async function renderPlayoffPicture() {
  const el = document.getElementById('page-playoff');
  el.innerHTML = `<div style="padding:60px;text-align:center;color:var(--text-muted)">Simulating the real bracket against the live model...</div>`;

  const [bracket, dnaList] = await Promise.all([computeRealPlayoffBracket(), apiFetch('/playoff-dna')]);
  if (state.page !== 'playoff') return; // user navigated away before this resolved

  el.innerHTML = `
    <div style="padding:24px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px">
        <div>
          <div class="page-title">Playoff Picture</div>
          <div class="page-subtitle">Real standings · real seeding · bracket simulated game-by-game against the live model</div>
        </div>
      </div>

      ${sectionHeader('🏆 Playoff Bracket')}
      <div class="bracket-wrapper">
        ${renderConferenceBracket('AFC', bracket.AFC)}
        ${renderConferenceBracket('NFC', bracket.NFC)}
      </div>

      ${sectionHeader('🔥 Most Likely to Surprise')}
      ${renderSurpriseCard(dnaList || [])}

      ${sectionHeader('🏁 Division Races')}
      ${renderDivisionRaces(bracket)}

      ${sectionHeader('🫧 Playoff Bubble')}
      ${renderBubbleTracker(bracket)}

      ${sectionHeader('📍 Path to the #1 Seed')}
      ${renderPathToOneSeed(bracket)}
    </div>
  `;
}

// === REAL BRACKET SIMULATION ===
// Real standings (from /power-rankings) determine seeding; each matchup's
// winner is decided by the same live model that powers every prediction
// elsewhere in the app — not a "top seed always wins" placeholder.
function recordWinDiff(r) {
  const [w, l] = (r.record || '0-0').split('-').map(Number);
  return w - l;
}

function computeRealSeeds(conf, standings) {
  const byTeam = {};
  standings.forEach(r => { byTeam[r.team] = r; });
  const confTeams = Object.keys(NFL_TEAMS).filter(t => NFL_TEAMS[t].conference === conf);
  const divs = ['East', 'North', 'South', 'West'];
  const divWinners = [], rest = [];
  divs.forEach(div => {
    const teams = confTeams
      .filter(t => NFL_TEAMS[t].division === div)
      .map(t => byTeam[t]).filter(Boolean)
      .sort((a, b) => recordWinDiff(b) - recordWinDiff(a) || b.elo - a.elo);
    if (teams.length) {
      divWinners.push(teams[0]);
      rest.push(...teams.slice(1));
    }
  });
  divWinners.sort((a, b) => recordWinDiff(b) - recordWinDiff(a) || b.elo - a.elo);
  rest.sort((a, b) => recordWinDiff(b) - recordWinDiff(a) || b.elo - a.elo);
  return [...divWinners, ...rest.slice(0, 3)].slice(0, 7)
    .map((r, i) => ({ seed: i + 1, team: r.team, record: r.record, elo: r.elo }));
}

async function pickBracketWinner(seedA, seedB) {
  if (!seedA) return seedB;
  if (!seedB) return seedA;
  const pred = await fetchLivePrediction(seedA.team, seedB.team);
  const winnerTeam = pred ? pred.pick : (seedA.seed < seedB.seed ? seedA.team : seedB.team);
  return winnerTeam === seedA.team ? seedA : seedB;
}

// Confidence for a bracket matchup — a second, cache-hit call to
// fetchLivePrediction (keyed by team pair, so this is free: pickBracketWinner
// already populated the cache for this exact matchup) just to read back the
// confidence % without changing what pickBracketWinner returns everywhere
// else in the bracket code.
async function matchupConfidence(seedA, seedB) {
  if (!seedA || !seedB) return null;
  const pred = await fetchLivePrediction(seedA.team, seedB.team);
  return pred ? pred.confidence : null;
}

async function simulateConference(seeds) {
  const s = {}; seeds.forEach(sd => { s[sd.seed] = sd; });
  const wcPairs = [
    { top: s[2], bot: s[7] },
    { top: s[3], bot: s[6] },
    { top: s[4], bot: s[5] },
  ];
  const wcWinners = [];
  const wcConfidences = [];
  for (const p of wcPairs) {
    wcWinners.push(await pickBracketWinner(p.top, p.bot));
    wcConfidences.push(await matchupConfidence(p.top, p.bot));
  }

  // Real re-seeding rule: the #1 seed plays the WORST surviving seed, not a
  // fixed bracket slot — the other two wild-card winners play each other.
  const bySeed = [...wcWinners].sort((a, b) => a.seed - b.seed);
  const worstSurvivor = bySeed[bySeed.length - 1];
  const others = bySeed.filter(w => w !== worstSurvivor);
  const divPairs = [
    { top: s[1], bot: worstSurvivor },
    { top: others[0], bot: others[1] },
  ];
  const divWinners = [];
  const divConfidences = [];
  for (const p of divPairs) {
    divWinners.push(await pickBracketWinner(p.top, p.bot));
    divConfidences.push(await matchupConfidence(p.top, p.bot));
  }

  const confChamp = await pickBracketWinner(divWinners[0], divWinners[1]);
  const confChampConfidence = await matchupConfidence(divWinners[0], divWinners[1]);
  return { seeds: s, wcPairs, wcWinners, wcConfidences, divPairs, divWinners, divConfidences, confChamp, confChampConfidence };
}

let REAL_PLAYOFF_BRACKET_CACHE = null;

async function computeRealPlayoffBracket() {
  if (REAL_PLAYOFF_BRACKET_CACHE) return REAL_PLAYOFF_BRACKET_CACHE;
  const standings = await loadRealStandings();
  const seedsAFC = computeRealSeeds('AFC', standings);
  const seedsNFC = computeRealSeeds('NFC', standings);
  const [AFC, NFC] = await Promise.all([simulateConference(seedsAFC), simulateConference(seedsNFC)]);
  const sbPred = await fetchLivePrediction(AFC.confChamp.team, NFC.confChamp.team);
  const winner = sbPred ? sbPred.pick : AFC.confChamp.team;
  const bracket = { AFC, NFC, superBowl: { afc: AFC.confChamp.team, nfc: NFC.confChamp.team, winner, confidence: sbPred?.confidence }, standings };
  // Only keep it for the rest of the visit if every prediction came back.
  // A request that failed while the server was busy or waking up would
  // otherwise leave blank percentages (and seed-order guesses for winners)
  // stuck until a reload; fetchLivePrediction only caches successes, so the
  // next visit to the page retries just the missing ones.
  const confs = [AFC, NFC].flatMap(c => [...c.wcConfidences, ...c.divConfidences, c.confChampConfidence]);
  if (sbPred && confs.every(c => c != null)) REAL_PLAYOFF_BRACKET_CACHE = bracket;
  return bracket;
}

function renderConferenceBracket(conf, cr) {
  let slotIndex = 0;
  function vsDivider(confidence, winnerTeam) {
    if (confidence == null) return `<div class="bracket-vs-divider">vs</div>`;
    const color = winnerTeam ? (NFL_TEAMS[winnerTeam] || {}).primary : null;
    return `<div class="bracket-vs-divider">vs <span style="color:${color || 'var(--text-secondary)'};font-weight:800">${confidence}%</span></div>`;
  }
  function slot(seedObj, winnerTeam) {
    const i = slotIndex++;
    if (!seedObj) return `<div class="bracket-slot tbd-slot" style="--i:${i}"><span class="bracket-slot-seed">?</span><span class="bracket-slot-team" style="color:var(--text-muted)">TBD</span></div>`;
    const team = NFL_TEAMS[seedObj.team];
    const isBye = seedObj.seed === 1;
    const isWinner = winnerTeam === seedObj.team;
    return `
      <div class="bracket-slot ${isBye?'bye-slot':''} ${isWinner ? 'bracket-slot-winner' : ''}" data-team="${seedObj.team}" onclick="navigateToPlayoffCard('${seedObj.team}')" style="--slot-color:${team.primary};--i:${i}">
        <span class="bracket-pushpin ${isWinner ? 'bracket-pushpin-win' : ''}" title="${isWinner ? 'Advances' : ''}"></span>
        <span class="bracket-slot-seed">${seedObj.seed}</span>
        <span class="bracket-slot-team" style="color:${team.primary}">${seedObj.team}</span>
        <span class="bracket-slot-record">${seedObj.record}</span>
      </div>`;
  }

  const s = cr.seeds;

  return `
    <div class="bracket-conf-block">
      <div class="bracket-conf-title">${conf}</div>
      <div class="bracket-rounds">

        <!-- Wild Card Column -->
        <div class="bracket-col">
          <div class="bracket-col-label">Wild Card</div>
          <div style="margin-bottom:4px">${slot(s[1])}</div>
          <div style="font-size:9px;color:var(--text-muted);text-align:center;margin:2px 0">BYE</div>
          ${cr.wcPairs.map((p, i) => `
            <div class="bracket-matchup-pair" style="margin-top:6px">
              ${slot(p.top, cr.wcWinners[i].team)}
              ${vsDivider(cr.wcConfidences[i], cr.wcWinners[i].team)}
              ${slot(p.bot, cr.wcWinners[i].team)}
            </div>
          `).join('')}
        </div>

        <div style="width:16px;flex-shrink:0"></div>

        <!-- Divisional Column -->
        <div class="bracket-col">
          <div class="bracket-col-label">Divisional</div>
          <div style="margin-top:24px">
            ${cr.divPairs.map((p, i) => `
              <div class="bracket-matchup-pair" style="margin-bottom:12px">
                ${slot(p.top, cr.divWinners[i].team)}
                ${vsDivider(cr.divConfidences[i], cr.divWinners[i].team)}
                ${slot(p.bot, cr.divWinners[i].team)}
              </div>
            `).join('')}
          </div>
        </div>

        <div style="width:16px;flex-shrink:0"></div>

        <!-- Conf Champ Column -->
        <div class="bracket-col">
          <div class="bracket-col-label">Conf. Champ</div>
          <div class="bracket-matchup-pair" style="margin-top:36px">
            ${slot(cr.divWinners[0], cr.confChamp.team)}
            ${vsDivider(cr.confChampConfidence, cr.confChamp.team)}
            ${slot(cr.divWinners[1], cr.confChamp.team)}
          </div>
          <div style="font-size:10px;color:var(--text-muted);text-align:center;margin-top:4px">Live model projection</div>
        </div>

      </div>
    </div>
  `;
}

function recordWinPct(record) {
  const [w, l] = (record || '0-0').split('-').map(Number);
  return (w + l) > 0 ? w / (w + l) : 0.5;
}

// Compares each team's rank by real record vs. rank by real Playoff DNA
// score. A big positive gap = real underlying numbers are better than the
// record shows (overperform candidate going forward); a big negative gap =
// the reverse.
function renderSurpriseCard(dnaList) {
  if (!dnaList.length) return `<div class="gt-narrative" style="color:var(--text-muted)">Real DNA data isn't available right now.</div>`;
  const byRecord = [...dnaList].sort((a, b) => recordWinPct(b.record) - recordWinPct(a.record));
  const byDna = [...dnaList].sort((a, b) => b.dna_score - a.dna_score);
  const recordRank = {}, dnaRank = {};
  byRecord.forEach((t, i) => { recordRank[t.team] = i; });
  byDna.forEach((t, i) => { dnaRank[t.team] = i; });

  let over = null, under = null, maxGap = -Infinity, minGap = Infinity;
  dnaList.forEach(t => {
    const gap = recordRank[t.team] - dnaRank[t.team]; // positive = DNA rank better than record rank
    if (gap > maxGap) { maxGap = gap; over = t; }
    if (gap < minGap) { minGap = gap; under = t; }
  });
  if (!over || !under) return '';

  const overTeam = NFL_TEAMS[over.team], underTeam = NFL_TEAMS[under.team];
  return `
    <div class="surprise-split-card">
      <div class="surprise-half over">
        <div class="surprise-label">🚀 Most Likely to Overperform</div>
        <div class="surprise-team" style="color:${overTeam.primary}">${over.team}</div>
        <div class="surprise-projection">Real DNA rank #${dnaRank[over.team] + 1} vs. record rank #${recordRank[over.team] + 1}</div>
        <div class="surprise-llm">Real record: ${over.record} · Real point diff: ${over.point_diff > 0 ? '+' : ''}${over.point_diff} — the underlying numbers say they're better than their record shows.</div>
      </div>
      <div class="surprise-half under">
        <div class="surprise-label">📉 Most Likely to Underperform</div>
        <div class="surprise-team" style="color:${underTeam.primary}">${under.team}</div>
        <div class="surprise-projection">Real DNA rank #${dnaRank[under.team] + 1} vs. record rank #${recordRank[under.team] + 1}</div>
        <div class="surprise-llm">Real record: ${under.record} · Real point diff: ${under.point_diff > 0 ? '+' : ''}${under.point_diff} — the record is running ahead of the underlying numbers.</div>
      </div>
    </div>
  `;
}

function renderDivisionRaces(bracket) {
  const confs = ['AFC', 'NFC'];
  const divs = ['East', 'North', 'South', 'West'];
  const TOTAL_GAMES = 17;
  const byTeam = {};
  bracket.standings.forEach(t => { byTeam[t.team] = t; });

  return `
    <div class="race-tracks-grid">
      ${confs.map(conf => divs.map(div => {
        const teams = Object.keys(NFL_TEAMS)
          .filter(t => NFL_TEAMS[t].conference === conf && NFL_TEAMS[t].division === div)
          .map(t => byTeam[t]).filter(Boolean)
          .sort((a, b) => recordWinDiff(b) - recordWinDiff(a) || b.elo - a.elo);
        return `
          <div class="race-division-block">
            <div class="race-div-title">${conf} ${div}</div>
            ${teams.map(t => {
              const team = NFL_TEAMS[t.team];
              const [w] = (t.record || '0-0').split('-').map(Number);
              const currentPct = w / TOTAL_GAMES;
              const isFav = t.team === state.favoriteTeam;
              return `
                <div class="race-lane">
                  <div class="race-lane-abbr" style="color:${team.primary}">${t.team}</div>
                  <div class="race-track-bg">
                    <div class="race-dot" ${isFav ? `onclick="event.stopPropagation(); dropClueNote('MY')"` : ''} style="left:${Math.max(currentPct*100,2)}%;background:${team.primary}${isFav?';box-shadow:0 0 6px '+team.primary:''}">
                      ${w > 0 ? w : ''}
                    </div>
                  </div>
                  <div class="race-wins-label">${t.record}</div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }).join('')).join('')}
    </div>
  `;
}

// Real seeds 7-9 per conference: last team in, first team out, and one more
// on the outside looking in — same seeding source as the real bracket.
function computeBubbleGroup(conf, standings) {
  const byTeam = {};
  standings.forEach(t => { byTeam[t.team] = t; });
  const divs = ['East', 'North', 'South', 'West'];
  const confTeams = Object.keys(NFL_TEAMS).filter(t => NFL_TEAMS[t].conference === conf);
  const divWinners = [], rest = [];
  divs.forEach(div => {
    const teams = confTeams.filter(t => NFL_TEAMS[t].division === div).map(t => byTeam[t]).filter(Boolean)
      .sort((a, b) => recordWinDiff(b) - recordWinDiff(a) || b.elo - a.elo);
    if (teams.length) { divWinners.push(teams[0]); rest.push(...teams.slice(1)); }
  });
  rest.sort((a, b) => recordWinDiff(b) - recordWinDiff(a) || b.elo - a.elo);
  return { lastIn: rest[2], firstOut: rest[3], watching: [rest[4]].filter(Boolean) };
}

function renderBubbleTracker(bracket) {
  const confs = ['AFC', 'NFC'];
  function dangerColor(pct) {
    if (pct < 40) return '#4ade80';
    if (pct < 65) return '#fbbf24';
    return '#f87171';
  }
  // Real "danger" proxy: how close (in Elo) this team is to the bubble line —
  // closer to the cutoff team's Elo = higher real danger of a seed swap.
  function bubbleRow(t, cutoffElo, cls) {
    if (!t) return '';
    const team = NFL_TEAMS[t.team];
    const gap = Math.round(t.elo - cutoffElo);
    const dangerPct = Math.max(5, Math.min(95, 50 - gap));
    return `
      <div class="bubble-team-row ${cls}" style="padding-left:10px">
        <div class="bubble-team-abbr" style="color:${team.primary}">${t.team}</div>
        <div class="bubble-info">
          <div class="bubble-record">${t.record} · Elo ${Math.round(t.elo)}</div>
          <div class="bubble-danger-wrap">
            <div class="bubble-danger-bar" style="width:0%;background:${dangerColor(dangerPct)}" data-target="${dangerPct}"></div>
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px;font-style:italic">${gap > 0 ? `+${gap} Elo clear of the cutoff` : `${gap} Elo behind the cutoff`}</div>
        </div>
        <div class="bubble-danger-pct" style="color:${dangerColor(dangerPct)}" title="How close this team's Elo sits to the bubble cutoff — higher % = more likely to swap seeds with the other side of the line">${dangerPct}%</div>
      </div>
    `;
  }

  const html = `
    <div class="bubble-caption">The #7 seed (last team in) vs. the #8 seed (first team out) in each conference — ranked by <strong>Elo</strong>, our running team-strength rating, since it predicts the rest of the season better than a record that could be padded by an easy schedule.</div>
    <div class="bubble-grid">
      ${confs.map(conf => {
        const b = computeBubbleGroup(conf, bracket.standings);
        if (!b.lastIn || !b.firstOut) return '';
        const cutoffElo = b.lastIn.elo;
        return `
          <div class="bubble-conf-block">
            <div class="bubble-conf-title">${conf} Bubble</div>
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#4ade80;margin-bottom:6px">In the Playoffs <span style="color:var(--text-muted);font-weight:600;text-transform:none;letter-spacing:normal">— #7 seed</span></div>
            ${bubbleRow(b.lastIn, cutoffElo, 'bubble-in')}
            <div class="bubble-divider">━━ Bubble Line ━━</div>
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#f87171;margin-bottom:6px">On the Outside <span style="color:var(--text-muted);font-weight:600;text-transform:none;letter-spacing:normal">— #8 seed</span></div>
            ${bubbleRow(b.firstOut, cutoffElo, 'bubble-out')}
            ${b.watching.map(t => bubbleRow(t, cutoffElo, 'bubble-watch')).join('')}
          </div>
        `;
      }).join('')}
    </div>
    <div class="bubble-legend">
      <span class="bubble-legend-item"><span class="bubble-legend-dot" style="background:#4ade80"></span>Safe</span>
      <span class="bubble-legend-item"><span class="bubble-legend-dot" style="background:#fbbf24"></span>Shaky</span>
      <span class="bubble-legend-item"><span class="bubble-legend-dot" style="background:#f87171"></span>Vulnerable</span>
      <span class="bubble-legend-note">— the % is how close this team's Elo sits to the bubble line, not a win-odds forecast</span>
    </div>
  `;

  setTimeout(() => {
    document.querySelectorAll('.bubble-danger-bar').forEach(bar => {
      bar.style.transition = 'width 0.8s cubic-bezier(0.22,1,0.36,1)';
      bar.style.width = bar.dataset.target + '%';
    });
  }, 50);

  return html;
}

function renderPathToOneSeed(bracket) {
  const confs = ['AFC', 'NFC'];
  return `
    <div class="path-grid">
      ${confs.map(conf => {
        const cr = bracket[conf];
        const leader = cr.seeds[1];
        const chaser = cr.seeds[2];
        const team = NFL_TEAMS[leader.team], chaserTeam = NFL_TEAMS[chaser.team];
        const eloGap = Math.round(leader.elo - chaser.elo);
        return `
          <div class="path-conf-block">
            <div class="path-conf-label">${conf} Leader: <span style="color:${team.primary}">${team.name}</span></div>
            <div class="path-scenario-card">
              <div class="path-scenario-icon">🏆</div>
              <div style="flex:1">
                <div class="path-scenario-label" style="color:${team.primary}">Real record: ${leader.record}</div>
                <div class="path-scenario-desc">Holds the real #1 seed and the bye that comes with it.</div>
              </div>
            </div>
            <div class="path-scenario-card">
              <div class="path-scenario-icon">⚔️</div>
              <div style="flex:1">
                <div class="path-scenario-label" style="color:${chaserTeam.primary}">Closest real chaser: ${chaser.team} (${chaser.record})</div>
                <div class="path-scenario-desc">Real Elo gap: ${eloGap > 0 ? '+' : ''}${eloGap} in ${team.name}'s favor.</div>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

// === TEAM PLAYOFF CARD ===
async function navigateToPlayoffCard(abbr) {
  state.page = 'playoffCard';
  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  document.getElementById('page-playoffCard').classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.page === 'playoff'));
  await renderPlayoffCard(abbr);
}

function difficultyColor(d) { return d === 'Easy' ? '#4ade80' : d === 'Hard' ? '#f87171' : '#fbbf24'; }
function difficultyFromWinPct(pct) { return pct >= 60 ? 'Easy' : pct >= 40 ? 'Medium' : 'Hard'; }

async function renderPlayoffCard(abbr) {
  const el = document.getElementById('page-playoffCard');
  const team = NFL_TEAMS[abbr];
  if (!team) { el.innerHTML = '<div class="back-link" onclick="navigateTo(\'playoff\')">← Back</div>'; return; }
  const conf = team.conference;

  el.innerHTML = `<div style="padding:60px;text-align:center;color:var(--text-muted)">Loading real playoff data...</div>`;

  const nflverseAbbr = Object.keys(FRONTEND_ABBR_ALIASES).find(k => FRONTEND_ABBR_ALIASES[k] === abbr) || abbr;
  const [standings, dnaList, gamesRaw] = await Promise.all([
    apiFetch('/power-rankings'),
    apiFetch('/playoff-dna'),
    apiFetch(`/games?season=${CURRENT_SEASON}&team=${nflverseAbbr}`),
  ]);
  if (state.page !== 'playoffCard') return; // navigated away before this resolved

  const seeds = computeRealSeeds(conf, standings || []);
  const seedObj = seeds.find(s => s.team === abbr);
  const dnaEntry = (dnaList || []).find(d => d.team === abbr);

  const games = (gamesRaw || []).filter(g => g.game_type === 'REG').map(g => ({
    week: g.week,
    home: denormalizeTeamAbbr(g.home_team),
    away: denormalizeTeamAbbr(g.away_team),
    isFinal: g.home_score !== '' && g.home_score != null,
  }));
  const upcoming = games.filter(g => !g.isFinal).sort((a, b) => a.week - b.week).slice(0, 8);
  await Promise.all(upcoming.map(async g => { g.prediction = await fetchLivePrediction(g.home, g.away); }));

  const divisionRivals = Object.keys(NFL_TEAMS).filter(t => t !== abbr && NFL_TEAMS[t].conference === conf && NFL_TEAMS[t].division === team.division);
  const rivalRows = divisionRivals.map(t => {
    const rSeed = seeds.find(s => s.team === t);
    const rStanding = (standings || []).find(s => s.team === t);
    const nextGame = games.filter(g => !g.isFinal && (g.home === t || g.away === t)).sort((a,b) => a.week - b.week)[0];
    return { team: t, seed: rSeed, record: rStanding?.record || '—', nextGame };
  });

  const dnaColor = dnaEntry ? (dnaEntry.rank <= 8 ? '#4ade80' : dnaEntry.rank <= 20 ? '#fbbf24' : '#f87171') : 'var(--text-muted)';

  el.innerHTML = `
    <div class="playoff-card-hero" data-abbr="${abbr}" style="background:linear-gradient(135deg,${team.primary}ee,${team.secondary || team.primary}88)">
      <div class="back-link" onclick="navigateTo('playoff')" style="color:rgba(255,255,255,0.7);margin-bottom:12px;cursor:pointer;display:inline-block">← Playoff Picture</div>
      ${seedObj ? `<div class="playoff-card-seed-badge">#${seedObj.seed} Seed · ${conf}${seedObj.seed===1?' · 🏆 Bye Week':''}</div>` : `<div class="playoff-card-seed-badge">Outside the real playoff picture</div>`}
      <div class="playoff-card-team-name">${team.name}</div>
      <div class="playoff-card-record">${seedObj?.record || '—'} real record</div>
    </div>

    <div style="padding:0 24px 24px">

      ${sectionHeader('📊 Real Playoff DNA')}
      <div class="playoff-odds-row">
        ${dnaEntry ? [
          { label: 'DNA Score', val: dnaEntry.dna_score },
          { label: 'League Rank', val: `#${dnaEntry.rank}` },
          { label: 'Elo', val: Math.round(dnaEntry.elo) },
          { label: 'Point Diff', val: (dnaEntry.point_diff > 0 ? '+' : '') + dnaEntry.point_diff },
          { label: 'Close Games', val: `${dnaEntry.close_game_record} (${dnaEntry.close_game_pct}%)` },
        ].map(o => `
          <div class="playoff-odds-cell">
            <div class="playoff-odds-pct" style="color:${dnaColor}">${o.val}</div>
            <div class="playoff-odds-label">${o.label}</div>
          </div>
        `).join('') : `<div class="gt-narrative" style="color:var(--text-muted)">No real DNA data available yet.</div>`}
      </div>

      ${sectionHeader('📝 Real Playoff Read')}
      <div class="card" style="padding:16px 20px;margin-bottom:8px">
        <div style="font-size:14px;line-height:1.7;color:var(--text-secondary)">
          ${buildRealPlayoffNarrative(team, seedObj, dnaEntry, conf)}
        </div>
      </div>

      ${sectionHeader('⚔️ Division Rivals')}
      <div class="card" style="padding:8px 16px;margin-bottom:8px">
        ${rivalRows.map(r => {
          const rt = NFL_TEAMS[r.team];
          return `
            <div class="pc-rival-row">
              <div class="pc-rival-abbr" style="color:${rt.primary}">${r.team}</div>
              <div class="pc-rival-info">
                <div style="font-weight:600;font-size:13px">${rt.name}</div>
                <div class="pc-rival-seed">${r.seed ? `Real #${r.seed.seed} Seed · ` : ''}${r.record}</div>
                <div class="pc-rival-meeting">${r.nextGame ? `Next meeting: Week ${r.nextGame.week}` : 'No games left this season'}</div>
              </div>
            </div>
          `;
        }).join('')}
      </div>

      ${sectionHeader('📅 Real Remaining Schedule')}
      <div class="card" style="margin-bottom:8px;overflow:hidden">
        <table class="pc-schedule-table">
          <thead><tr><th>Wk</th><th>Opponent</th><th>Win %</th><th>Difficulty</th></tr></thead>
          <tbody>
            ${upcoming.length ? upcoming.map(g => {
              const isHome = g.home === abbr;
              const opp = isHome ? g.away : g.home;
              const ot = NFL_TEAMS[opp];
              const winPct = g.prediction ? (g.prediction.pick === abbr ? g.prediction.confidence : 100 - g.prediction.confidence) : 50;
              const difficulty = difficultyFromWinPct(winPct);
              const dc = difficultyColor(difficulty);
              return `
                <tr>
                  <td style="color:var(--text-muted)">${g.week}</td>
                  <td><span style="color:${ot?.primary||'inherit'};font-weight:700">${opp}</span> ${isHome?'HOME':'@'}</td>
                  <td>
                    <div class="pc-difficulty-bar-wrap"><div class="pc-difficulty-bar" style="width:${winPct}%;background:${dc}"></div></div>
                    <span style="font-size:12px;color:${dc}">${winPct}%</span>
                  </td>
                  <td><span class="difficulty-${difficulty.toLowerCase()}" style="font-size:12px;font-weight:700">${difficulty}</span></td>
                </tr>
              `;
            }).join('') : `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:16px">No real games remaining on the schedule.</td></tr>`}
          </tbody>
        </table>
      </div>

    </div>
  `;
}

function buildRealPlayoffNarrative(team, seedObj, dnaEntry, conf) {
  const parts = [];
  if (seedObj) {
    parts.push(seedObj.seed === 1
      ? `${team.name} hold the real #1 seed in the ${conf} at ${seedObj.record}, which means a first-round bye if the playoffs started today.`
      : `${team.name} sit at the real #${seedObj.seed} seed in the ${conf} at ${seedObj.record}.`);
  } else {
    parts.push(`${team.name} are currently outside the real top-7 playoff picture in the ${conf}.`);
  }
  if (dnaEntry) {
    parts.push(`Their real Playoff DNA score is ${dnaEntry.dna_score} (rank #${dnaEntry.rank} in the league), built on a real ${dnaEntry.point_diff > 0 ? '+' : ''}${dnaEntry.point_diff} point differential and a ${dnaEntry.close_game_record} record in one-score games.`);
  }
  return parts.map(p => `<p style="margin:0 0 12px">${p}</p>`).join('');
}

// ============================================================
// === SEASON SIMULATOR ===
// ============================================================

// Real Elo, min-max normalized across the current real league spread onto a
// 5-95 baseline strength scale — replaces the old fake "projected record".
function getTeamStrength(abbr, mods = {}, isChaos = false) {
  if (isChaos) return 50;
  const standings = REAL_STANDINGS_CACHE || [];
  let base = 50;
  if (standings.length) {
    const elos = standings.map(t => t.elo);
    const min = Math.min(...elos), max = Math.max(...elos);
    const entry = standings.find(t => t.team === abbr);
    if (entry && max > min) base = 5 + ((entry.elo - min) / (max - min)) * 90;
  }
  const mod = mods === 'parity' ? (50 - base) * 0.6 : (mods[abbr] || 0);
  return Math.max(5, Math.min(95, base + mod));
}

function buildSimTeams(mods = {}, isChaos = false) {
  const teams = {};
  Object.keys(NFL_TEAMS).forEach(abbr => {
    teams[abbr] = {
      abbr, conf: NFL_TEAMS[abbr].conference, div: NFL_TEAMS[abbr].division,
      str: getTeamStrength(abbr, mods, isChaos),
      // Each simulated season starts from 0-0 — team strength (from real Elo)
      // drives the random outcomes, but the real record must never be used
      // as a head start or games get double-counted (real season + new games).
      w: 0, l: 0,
    };
  });
  return teams;
}

function simOneSeason(mods = {}, isChaos = false) {
  const teams = buildSimTeams(mods, isChaos);

  // Division head-to-head games (each pair plays twice)
  ['AFC', 'NFC'].forEach(conf => {
    const divMap = {};
    Object.values(teams).filter(t => t.conf === conf).forEach(t => {
      if (!divMap[t.div]) divMap[t.div] = [];
      divMap[t.div].push(t);
    });
    Object.values(divMap).forEach(divTeams => {
      for (let i = 0; i < divTeams.length; i++) {
        for (let j = i + 1; j < divTeams.length; j++) {
          const a = divTeams[i], b = divTeams[j];
          for (let g = 0; g < 2; g++) {
            if (Math.random() < a.str / (a.str + b.str)) { a.w++; b.l++; }
            else { b.w++; a.l++; }
          }
        }
      }
    });
  });

  // Remaining non-division games to reach 17 total
  Object.values(teams).forEach(t => {
    const played = t.w + t.l;
    const rem = Math.max(0, 17 - played);
    for (let g = 0; g < rem; g++) {
      if (Math.random() < t.str / 100) t.w++;
      else t.l++;
    }
  });

  // Determine playoff seeds per conference
  const result = {};
  ['AFC', 'NFC'].forEach(conf => {
    const confTeams = Object.values(teams).filter(t => t.conf === conf);
    const divMap = {};
    confTeams.forEach(t => {
      if (!divMap[t.div]) divMap[t.div] = [];
      divMap[t.div].push(t);
    });
    const divWinners = Object.values(divMap).map(div => {
      return div.sort((a, b) => b.w - a.w || a.l - b.l)[0];
    }).sort((a, b) => b.w - a.w || a.l - b.l);

    const wildCards = confTeams
      .filter(t => !divWinners.find(w => w.abbr === t.abbr))
      .sort((a, b) => b.w - a.w || a.l - b.l)
      .slice(0, 3);

    result[conf] = [...divWinners, ...wildCards].map((t, i) => ({
      seed: i + 1, team: t.abbr, w: t.w, l: t.l,
    }));
  });
  return result;
}

function simPlayoffRun(seeds) {
  // Returns {wc: [...winners], divPairs: [...actual matchups], div: [...winners], conf: winner}
  // Seeds: [s1,s2,s3,s4,s5,s6,s7]
  function simGame(a, b) {
    const sa = getTeamStrength(a, state.sim.sliderMods, state.sim.chaosMode);
    const sb = getTeamStrength(b, state.sim.sliderMods, state.sim.chaosMode);
    return Math.random() < sa / (sa + sb) ? a : b;
  }
  const wc = [
    simGame(seeds[1].team, seeds[6].team),
    simGame(seeds[2].team, seeds[5].team),
    simGame(seeds[3].team, seeds[4].team),
  ];
  // Real re-seeding rule: the #1 seed plays whichever surviving wild-card
  // winner has the worst (highest) original seed number — not a fixed
  // bracket slot — so the actual pairing must be tracked, not assumed.
  const divParticipants = [seeds[0].team, ...wc].sort((a, b) => {
    const sa = seeds.findIndex(s => s.team === a);
    const sb = seeds.findIndex(s => s.team === b);
    return sa - sb;
  });
  const divPairs = [
    [divParticipants[0], divParticipants[3]],
    [divParticipants[1], divParticipants[2]],
  ];
  const div = [
    simGame(divPairs[0][0], divPairs[0][1]),
    simGame(divPairs[1][0], divPairs[1][1]),
  ];
  const conf = simGame(div[0], div[1]);
  return { wc, divPairs, div, conf };
}

function runSimulation() {
  const sim = state.sim;
  const getMods = () => {
    if (sim.chaosMode) return {};
    if (sim.mode === 'sliders') return sim.sliderMods;
    if (sim.mode === 'presets') {
      const preset = SIM_PRESETS.find(p => p.id === sim.selectedPreset);
      return preset ? (typeof preset.mods === 'object' ? preset.mods : {}) : {};
    }
    return {};
  };
  const mods = getMods();
  const chaos = sim.chaosMode;

  // Run 1000 simulations
  const N = 1000;
  const playoffCounts = {};
  const divCounts = {};
  const sbCounts = {};
  Object.values(buildSimTeams(mods, chaos)).forEach(t => {
    playoffCounts[t.abbr] = 0;
    divCounts[t.abbr] = 0;
    sbCounts[t.abbr] = 0;
  });

  let baselineRun = null;
  for (let i = 0; i < N; i++) {
    const run = simOneSeason(mods, chaos);
    if (i === 0) baselineRun = run; // save one representative run

    ['AFC', 'NFC'].forEach(conf => {
      const seeds = run[conf];
      seeds.forEach((s, idx) => {
        playoffCounts[s.team]++;
        if (idx < 4) divCounts[s.team]++;
      });
      // Simulate playoff bracket for SB tracking
      try {
        const po = simPlayoffRun(seeds);
        if (po.conf) sbCounts[po.conf]++;
      } catch(e) {}
    });
  }

  // Also run baseline (current mode = 'current', no mods) for impact comparison
  const baselineCounts = {};
  Object.keys(playoffCounts).forEach(t => baselineCounts[t] = 0);
  for (let i = 0; i < N; i++) {
    const run = simOneSeason({}, false);
    ['AFC', 'NFC'].forEach(conf => {
      run[conf].forEach(s => baselineCounts[s.team]++);
    });
  }

  const teamOdds = Object.keys(playoffCounts).map(abbr => ({
    abbr,
    playoffPct: Math.round(playoffCounts[abbr] / N * 100),
    divPct: Math.round(divCounts[abbr] / N * 100),
    sbPct: Math.round(sbCounts[abbr] / N * 100),
    baselinePct: Math.round(baselineCounts[abbr] / N * 100),
    delta: Math.round((playoffCounts[abbr] - baselineCounts[abbr]) / N * 100),
  })).sort((a, b) => b.playoffPct - a.playoffPct);

  state.sim.results = { teamOdds, representativeRun: baselineRun, mods, chaos };
  return state.sim.results;
}

// === SIMULATOR UI ===

function renderSimulator() {
  const el = document.getElementById('page-simulator');
  if (!REAL_STANDINGS_CACHE) {
    loadRealStandings().then(() => { if (state.page === 'simulator') renderSimulator(); });
  }
  const sim = state.sim;
  const modeLabels = { current: 'Current Records', sliders: 'Team Sliders', presets: 'Scenario Presets' };

  el.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title">Season Simulator</div>
        <div class="page-subtitle">Run 1,000 seasons — see who makes the playoffs</div>
      </div>
      <button class="chaos-btn ${sim.chaosMode ? 'chaos-active' : ''}" onclick="toggleChaosMode()">
        ${sim.chaosMode ? '<span class="chaos-beacon">🚨</span> CHAOS ON' : '🎲 Chaos Mode'}
      </button>
    </div>

    <!-- Mode switcher -->
    <div class="sim-mode-tabs">
      ${['current','sliders','presets'].map(m => `
        <button class="sim-mode-tab ${sim.mode === m ? 'active' : ''}" onclick="setSimMode('${m}')">${modeLabels[m]}</button>
      `).join('')}
    </div>

    <!-- Editor panel -->
    <div id="sim-editor-panel">
      ${renderSimEditor()}
    </div>

    <!-- Run button -->
    <div class="sim-run-row">
      <button class="sim-run-btn" onclick="doRunSim()">▶ Run 1,000 Simulations</button>
      <button class="sim-save-btn" onclick="saveSimScenario()" ${sim.savedScenarios.length >= 3 ? 'disabled title="Max 3 saved"' : ''}>💾 Save Scenario</button>
    </div>

    <!-- Saved scenarios -->
    ${sim.savedScenarios.length ? `
      <div class="sim-saved-row">
        <span class="sim-saved-label">Saved:</span>
        ${sim.savedScenarios.map((s, i) => `
          <button class="sim-saved-chip" onclick="loadSimScenario(${i})">${s.name}</button>
          <button class="sim-saved-del" onclick="deleteSimScenario(${i})" title="Delete">×</button>
        `).join('')}
      </div>
    ` : ''}

    <!-- Results -->
    <div id="sim-results-panel">
      ${sim.results ? renderSimResults(sim.results) : '<div class="sim-no-results">Run a simulation to see playoff odds.</div>'}
    </div>
  `;
}

function renderSimEditor() {
  const sim = state.sim;
  if (sim.mode === 'presets') {
    return `
      <div class="sim-presets-grid">
        ${SIM_PRESETS.map(p => `
          <div class="sim-preset-card ${sim.selectedPreset === p.id && !sim.chaosMode ? 'active' : ''}" onclick="selectPreset('${p.id}')">
            <div class="sim-preset-label">${p.label}</div>
            <div class="sim-preset-desc">${p.desc}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  if (sim.mode === 'sliders') {
    const allTeams = Object.keys(NFL_TEAMS).map(abbr => ({ abbr, conf: NFL_TEAMS[abbr].conference }));
    return `
      <div class="sim-sliders-header">
        <span>Drag to boost (+) or weaken (−) each team's projected strength.</span>
        <button class="btn-secondary" style="font-size:11px;padding:3px 10px" onclick="resetSliders()">Reset all</button>
      </div>
      <div class="sim-sliders-grid">
        ${allTeams.map(t => {
          const val = sim.sliderMods[t.abbr] || 0;
          const team = NFL_TEAMS[t.abbr];
          const pct = ((val - (-30)) / 60) * 100;
          return `
            <div class="sim-slider-row">
              <span class="sim-slider-abbr" style="color:${team?.primary || 'var(--accent)'}">${t.abbr}</span>
              <input type="range" class="sim-slider" min="-30" max="30" value="${val}"
                style="--team-color:${team?.primary || 'var(--accent)'};--pct:${pct}%"
                oninput="setSliderMod('${t.abbr}', this.value); document.getElementById('sv-${t.abbr}').textContent = (this.value > 0 ? '+' : '') + this.value; this.style.setProperty('--pct', (((this.value - (-30)) / 60) * 100) + '%')">
              <span class="sim-slider-val" id="sv-${t.abbr}">${val > 0 ? '+' : ''}${val}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  // 'current' mode
  return `
    <div class="sim-current-desc">
      Simulating based on <strong>LLM projected records</strong> for all 32 teams.
      Each team's win probability is derived from their projected season record.
      Switch to <em>Sliders</em> or <em>Presets</em> to modify team strength.
    </div>
  `;
}

function renderSimResults(results) {
  const { teamOdds, representativeRun } = results;
  const isModified = state.sim.mode !== 'current' || state.sim.chaosMode;

  return `
    <div class="sim-results-header">
      <div>
        <div class="sim-results-title">Results — 1,000 Simulated Seasons</div>
        <div class="sim-results-sub">${state.sim.chaosMode ? '🎲 Chaos Mode active — all teams randomized' : ''}</div>
      </div>
      <button class="sim-reveal-btn" onclick="startBracketReveal()">📺 Watch Bracket Reveal</button>
    </div>

    <div class="sim-disclaimer">1 of 1,000 simulated seasons — results reflect probability, not prediction</div>
    <div class="sim-odds-table-wrap">
      <table class="sim-odds-table">
        <thead>
          <tr>
            <th onclick="sortSimTable('team')" class="sim-odds-col-sortable">Team ↕</th>
            <th onclick="sortSimTable('playoff')" class="sim-odds-col-sortable">Playoff % ↕</th>
            <th onclick="sortSimTable('div')" class="sim-odds-col-sortable">Div Win % ↕</th>
            <th onclick="sortSimTable('sb')" class="sim-odds-col-sortable">SB App. % ↕</th>
            ${isModified ? '<th>vs Baseline</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${teamOdds.map(t => {
            const team = NFL_TEAMS[t.abbr];
            const isFav = t.abbr === state.favoriteTeam;
            const deltaClass = t.delta > 0 ? 'delta-pos' : t.delta < 0 ? 'delta-neg' : 'delta-zero';
            const deltaStr = t.delta === 0 ? '—' : (t.delta > 0 ? '+' : '') + t.delta + '%';
            return `
              <tr class="${t.playoffPct >= 50 ? 'playoff-likely' : ''} ${isFav ? 'sim-fav-row' : ''}">
                <td>
                  <span class="sim-team-abbr" style="color:${team?.primary || 'var(--text-primary)'}">${t.abbr}</span>
                </td>
                <td>
                  <div class="sim-pct-cell">
                    <div class="sim-pct-bar" style="width:${t.playoffPct}%;background:${team?.primary || 'var(--accent)'}"></div>
                    <span>${t.playoffPct}%</span>
                  </div>
                </td>
                <td class="sim-pct-num">${t.divPct}%</td>
                <td class="sim-pct-num ${t.sbPct >= 10 ? 'sb-contender' : ''}">${t.sbPct}%</td>
                ${isModified ? `<td class="sim-delta ${deltaClass}">${deltaStr}</td>` : ''}
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

// === SIMULATOR ACTIONS ===

function sortSimTable(col) {
  if (!state.sim.results) return;
  const odds = state.sim.results.teamOdds;
  const sortFns = {
    team: (a, b) => a.abbr.localeCompare(b.abbr),
    playoff: (a, b) => b.playoffPct - a.playoffPct,
    div: (a, b) => b.divPct - a.divPct,
    sb: (a, b) => b.sbPct - a.sbPct,
  };
  if (sortFns[col]) {
    state.sim.results.teamOdds = [...odds].sort(sortFns[col]);
    const resultsEl = document.querySelector('.sim-results-section');
    if (resultsEl) resultsEl.innerHTML = renderSimResults(state.sim.results);
  }
}

function spawnParticleBurst(el) {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  for (let i = 0; i < 18; i++) {
    const p = document.createElement('div');
    p.className = 'sim-particle';
    const angle = (Math.PI * 2 * i) / 18 + Math.random() * 0.3;
    const dist = 60 + Math.random() * 60;
    p.style.left = cx + 'px';
    p.style.top = cy + 'px';
    p.style.setProperty('--px', Math.cos(angle) * dist + 'px');
    p.style.setProperty('--py', Math.sin(angle) * dist + 'px');
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 750);
  }
}

function doRunSim() {
  const btn = document.querySelector('.sim-run-btn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Simulating...'; spawnParticleBurst(btn); }
  setTimeout(() => {
    runSimulation();
    renderSimulator();
    apiPost('/wallet/sim-bonus').then(res => {
      if (res) { state.wallet.balance = res.balance; renderWalletWidget(); }
    });
  }, 50);
}

function setSimMode(mode) {
  state.sim.mode = mode;
  document.getElementById('sim-editor-panel').innerHTML = renderSimEditor();
  document.querySelectorAll('.sim-mode-tab').forEach((el, i) => {
    el.classList.toggle('active', ['current','sliders','presets'][i] === mode);
  });
}

function selectPreset(id) {
  state.sim.selectedPreset = id;
  document.querySelectorAll('.sim-preset-card').forEach(el => el.classList.remove('active'));
  event.currentTarget.classList.add('active');
}

function toggleChaosMode() {
  state.sim.chaosMode = !state.sim.chaosMode;
  renderSimulator();
  if (state.sim.chaosMode) {
    const el = document.getElementById('page-simulator');
    if (el) {
      el.classList.add('control-room-shake');
      setTimeout(() => el.classList.remove('control-room-shake'), 400);
    }
  }
}

function setSliderMod(abbr, val) {
  state.sim.sliderMods[abbr] = parseInt(val);
  saveState();
}

function resetSliders() {
  state.sim.sliderMods = {};
  saveState();
  document.getElementById('sim-editor-panel').innerHTML = renderSimEditor();
}

function saveSimScenario() {
  if (state.sim.savedScenarios.length >= 3) return;
  if (!state.sim.results) { alert('Run a simulation first.'); return; }
  const name = prompt('Name this scenario:', 'Scenario ' + (state.sim.savedScenarios.length + 1));
  if (!name) return;
  if (name.trim().toLowerCase() === 'lamar jackson') dropClueNote('LES');
  state.sim.savedScenarios.push({
    name,
    mode: state.sim.mode,
    sliderMods: { ...state.sim.sliderMods },
    selectedPreset: state.sim.selectedPreset,
    chaosMode: state.sim.chaosMode,
    results: state.sim.results,
  });
  saveState();
  renderSimulator();
}

function loadSimScenario(idx) {
  const s = state.sim.savedScenarios[idx];
  if (!s) return;
  state.sim.mode = s.mode;
  state.sim.sliderMods = { ...s.sliderMods };
  state.sim.selectedPreset = s.selectedPreset;
  state.sim.chaosMode = s.chaosMode;
  state.sim.results = s.results;
  renderSimulator();
}

function deleteSimScenario(idx) {
  state.sim.savedScenarios.splice(idx, 1);
  saveState();
  renderSimulator();
}

// === TV BRACKET REVEAL ===

function startBracketReveal() {
  if (!state.sim.results) return;
  const run = state.sim.results.representativeRun;
  if (!run) return;

  const overlay = document.getElementById('sim-reveal-overlay');
  const content = document.getElementById('sim-reveal-content');
  overlay.style.display = 'flex';
  content.innerHTML = '';

  // Simulate one full playoff run
  const afcRun = simPlayoffRun(run.AFC);
  const nfcRun = simPlayoffRun(run.NFC);
  const superBowlWinner = (() => {
    const as = getTeamStrength(afcRun.conf, state.sim.sliderMods, state.sim.chaosMode);
    const ns = getTeamStrength(nfcRun.conf, state.sim.sliderMods, state.sim.chaosMode);
    return Math.random() < as / (as + ns) ? afcRun.conf : nfcRun.conf;
  })();

  const steps = [];

  // AFC seeding
  steps.push({ type: 'conf-header', conf: 'AFC' });
  run.AFC.forEach((s, i) => steps.push({ type: 'seed', conf: 'AFC', seed: s, delay: 500 + i * 400 }));

  // AFC playoff rounds
  steps.push({ type: 'round-header', label: 'AFC WILD CARD', delay: 400 });
  steps.push({ type: 'matchup', label: `#2 ${run.AFC[1].team} vs #7 ${run.AFC[6].team}`, winner: afcRun.wc[0], delay: 1200 });
  steps.push({ type: 'matchup', label: `#3 ${run.AFC[2].team} vs #6 ${run.AFC[5].team}`, winner: afcRun.wc[1], delay: 1200 });
  steps.push({ type: 'matchup', label: `#4 ${run.AFC[3].team} vs #5 ${run.AFC[4].team}`, winner: afcRun.wc[2], delay: 1200 });
  steps.push({ type: 'round-header', label: 'AFC DIVISIONAL', delay: 600 });
  steps.push({ type: 'matchup', label: `${afcRun.divPairs[0][0]} vs ${afcRun.divPairs[0][1]}`, winner: afcRun.div[0], delay: 1400 });
  steps.push({ type: 'matchup', label: `${afcRun.divPairs[1][0]} vs ${afcRun.divPairs[1][1]}`, winner: afcRun.div[1], delay: 1400 });
  steps.push({ type: 'round-header', label: 'AFC CHAMPIONSHIP', delay: 600 });
  steps.push({ type: 'matchup', label: `${afcRun.div[0]} vs ${afcRun.div[1]}`, winner: afcRun.conf, delay: 1800, big: true });

  // NFC seeding
  steps.push({ type: 'conf-header', conf: 'NFC', delay: 800 });
  run.NFC.forEach((s, i) => steps.push({ type: 'seed', conf: 'NFC', seed: s, delay: 500 + i * 400 }));

  // NFC rounds
  steps.push({ type: 'round-header', label: 'NFC WILD CARD', delay: 400 });
  steps.push({ type: 'matchup', label: `#2 ${run.NFC[1].team} vs #7 ${run.NFC[6].team}`, winner: nfcRun.wc[0], delay: 1200 });
  steps.push({ type: 'matchup', label: `#3 ${run.NFC[2].team} vs #6 ${run.NFC[5].team}`, winner: nfcRun.wc[1], delay: 1200 });
  steps.push({ type: 'matchup', label: `#4 ${run.NFC[3].team} vs #5 ${run.NFC[4].team}`, winner: nfcRun.wc[2], delay: 1200 });
  steps.push({ type: 'round-header', label: 'NFC DIVISIONAL', delay: 600 });
  steps.push({ type: 'matchup', label: `${nfcRun.divPairs[0][0]} vs ${nfcRun.divPairs[0][1]}`, winner: nfcRun.div[0], delay: 1400 });
  steps.push({ type: 'matchup', label: `${nfcRun.divPairs[1][0]} vs ${nfcRun.divPairs[1][1]}`, winner: nfcRun.div[1], delay: 1400 });
  steps.push({ type: 'round-header', label: 'NFC CHAMPIONSHIP', delay: 600 });
  steps.push({ type: 'matchup', label: `${nfcRun.div[0]} vs ${nfcRun.div[1]}`, winner: nfcRun.conf, delay: 1800, big: true });

  // Super Bowl
  steps.push({ type: 'super-bowl', afc: afcRun.conf, nfc: nfcRun.conf, winner: superBowlWinner, delay: 2000 });

  // Play steps sequentially
  let totalDelay = 600;
  steps.forEach((step, i) => {
    const delay = step.delay || 500;
    totalDelay += delay;
    setTimeout(() => renderRevealStep(step, content), totalDelay);
  });
}

function renderRevealStep(step, container) {
  const el = document.createElement('div');

  if (step.type === 'conf-header') {
    container.innerHTML = ''; // clear for next conference
    el.className = 'reveal-conf-header';
    el.textContent = step.conf + ' PLAYOFFS';
    el.style.color = step.conf === 'AFC' ? '#4FC3F7' : '#81C784';
  } else if (step.type === 'seed') {
    el.className = 'reveal-seed-row';
    const team = NFL_TEAMS[step.seed.team];
    const isBye = step.seed.seed === 1;
    el.innerHTML = `
      <span class="reveal-seed-num">#${step.seed.seed}</span>
      <span class="reveal-seed-abbr" style="color:${team?.primary || '#fff'}">${step.seed.team}</span>
      <span class="reveal-seed-record">${step.seed.w}-${step.seed.l}</span>
      ${isBye ? '<span class="reveal-bye">BYE</span>' : ''}
    `;
  } else if (step.type === 'round-header') {
    el.className = 'reveal-round-header';
    el.textContent = step.label;
  } else if (step.type === 'matchup') {
    el.className = 'reveal-matchup' + (step.big ? ' reveal-matchup-big' : '');
    const winTeam = NFL_TEAMS[step.winner];
    el.innerHTML = `
      <span class="reveal-matchup-label">${step.label}</span>
      <span class="reveal-winner-arrow">→</span>
      <span class="reveal-winner-team" style="color:${winTeam?.primary || '#fff'}">${step.winner} WINS</span>
    `;
  } else if (step.type === 'super-bowl') {
    container.innerHTML = '';
    const winTeam = NFL_TEAMS[step.winner];
    el.className = 'reveal-super-bowl';
    el.innerHTML = `
      <div class="reveal-sb-label">SUPER BOWL LXI</div>
      <div class="reveal-sb-matchup">${step.afc} <span style="color:var(--text-muted);font-size:0.6em">vs</span> ${step.nfc}</div>
      <div class="reveal-sb-winner" style="color:${winTeam?.primary || '#fff'}">${step.winner}</div>
      <div class="reveal-sb-sub">${NFL_TEAMS[step.winner]?.name || step.winner} ARE SUPER BOWL CHAMPIONS</div>
    `;
    revealConfetti();
  }

  el.classList.add('reveal-item-enter');
  container.appendChild(el);
}

function revealConfetti() {
  const colors = ['#FFD700','#FF6400','#FF4444','#44FF44','#4FC3F7'];
  const container = document.getElementById('sim-reveal-content');
  for (let i = 0; i < 80; i++) {
    setTimeout(() => {
      const c = document.createElement('div');
      c.className = 'reveal-confetti-piece';
      c.style.cssText = `left:${Math.random()*100}%;background:${colors[Math.floor(Math.random()*colors.length)]};animation-duration:${1.5+Math.random()*1.5}s;animation-delay:${Math.random()*0.5}s`;
      container.appendChild(c);
      setTimeout(() => c.remove(), 3000);
    }, i * 20);
  }
}

function closeReveal() {
  document.getElementById('sim-reveal-overlay').style.display = 'none';
}

// === BIND EVENTS ===
function bindEvents() {
  // Sidebar toggle
  document.getElementById('hamburger-btn')?.addEventListener('click', () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    document.getElementById('sidebar').classList.toggle('collapsed', state.sidebarCollapsed);
  });

  // Nav items
  document.querySelectorAll('.nav-item[data-page]').forEach(el => {
    el.addEventListener('click', () => navigateTo(el.dataset.page));
  });
}

function bindDashboardEvents(el) {
  animateGauges(el);
}

// === LIVE SIMULATION ===
function parseLiveTime(timeStr) {
  const [m, s] = timeStr.split(':').map(Number);
  return m * 60 + s;
}

function formatLiveTime(totalSeconds) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function tickLiveGames() {
  // Animates the mock slate's pretend live games — only meaningful when the
  // mock slate is what's on screen (the real week never loaded).
  if (currentGames() !== MOCK_GAMES) return;
  const liveGames = MOCK_GAMES.filter(g => g.status === 'live');
  if (!liveGames.length) return;

  let changed = false;
  liveGames.forEach(game => {
    let secs = parseLiveTime(game.liveTime);
    secs -= 1;

    if (secs <= 0) {
      // End of quarter
      if (game.liveQuarter >= 4) {
        // Game over — make it final
        game.status = 'final';
        game.liveTime = '0:00';
        if (game.prediction.pick === game.away) {
          game.prediction.correct = game.awayScore > game.homeScore;
        } else {
          game.prediction.correct = game.homeScore > game.awayScore;
        }
      } else {
        game.liveQuarter += 1;
        secs = 15 * 60; // 15:00 next quarter
      }
    } else {
      game.liveTime = formatLiveTime(secs);
    }

    // Random score events (~1% chance per tick per team)
    if (game.status === 'live') {
      if (Math.random() < 0.01) {
        const pts = Math.random() < 0.6 ? 7 : (Math.random() < 0.5 ? 3 : 6);
        if (Math.random() < 0.5) game.awayScore += pts;
        else game.homeScore += pts;
      }
      game.liveTime = formatLiveTime(secs);
    }

    changed = true;
  });

  if (changed) {
    renderSidebarScores();
    // Update live elements in-place to avoid interrupting LLM streaming
    liveGames.forEach(game => {
      const statusText = game.status === 'live'
        ? `Q${game.liveQuarter} ${game.liveTime}`
        : 'Final';
      const scoreText = `${game.awayScore}–${game.homeScore}`;

      document.querySelectorAll(`[data-game-id="${game.id}"]`).forEach(card => {
        const liveEl = card.querySelector('.badge-live');
        if (liveEl) liveEl.innerHTML = `<span class="live-dot"></span>LIVE ${statusText}`;
        const quarterEl = card.querySelector('.game-quarter');
        if (quarterEl) quarterEl.textContent = statusText;
        const scoreEl = card.querySelector('.game-score');
        if (scoreEl) scoreEl.textContent = scoreText;
      });

      if (state.page === 'game' && state.currentGame === game.id) {
        const scoreEl = document.getElementById('game-detail-score');
        if (scoreEl) scoreEl.textContent = `${game.awayScore} – ${game.homeScore}`;
        const quarterEl = document.getElementById('game-detail-quarter');
        if (quarterEl) quarterEl.textContent = statusText;
      }
    });
  }
}

// === START ===
document.addEventListener('DOMContentLoaded', () => {
  init();
  setInterval(tickLiveGames, 1000);
});
