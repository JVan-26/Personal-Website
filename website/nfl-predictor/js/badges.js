// === BEAT THE BOT — BADGE SYSTEM ===
// Career-long, all-time badge tracking derived from real graded picks
// (state.userPicks vs. real game results + real bot predictions). Badges
// are computed from an incremental ledger (BADGE_LEDGER) rather than
// re-scanned from scratch each time, because the app only ever holds one
// week of live games in memory at once — past weeks' game objects don't
// stick around to be re-scanned.

const PRIMETIME_SLOTS = new Set(['Thursday Night Football', 'Sunday Night Football', 'Monday Night Football']);

function emptyLedger() {
  return {
    gradedGameIds: [],
    totalPicks: 0,
    totalCorrect: 0,
    botCorrectTotal: 0,
    currentCorrectStreak: 0,
    currentWrongStreak: 0,
    longestCorrectStreak: 0,
    contrarianWins: 0,
    underdogCorrectTotal: 0,
    upsetWinsTotal: 0,
    homeCorrectTotal: 0,
    botAgreeStreakCurrent: 0,
    botAgreeStreakBest: 0,
    pickOrder: [],
    agreementSnapshots: {},
    primetimeCorrectTotal: 0,
    divisionCorrectTotal: 0,
    tossupCorrectTotal: 0,
    gotwCorrectTotal: 0,
    weeklyPickCounts: [],
    bestWeekCorrectCount: 0,
    perfectWeeks: 0,
    blackoutWeeks: 0,
    weeksBeatBot: 0,
    weeksCompleted: 0,
    seriesWasLosing: false,
    comebackAchieved: false,
    lastWeekWasBlackout: false,
    safetyNetSavesUsed: 0,
    curseResistanceUsed: false,
    pickLog: [],
    confuseBotWeekLabel: null,
    confuseBotUsesThisWeek: 0,
    confusedGameIds: [],
    scytheWeekLabel: null,
    scytheUsesThisWeek: 0,
    scytheRevealedGameIds: [],
  };
}

function loadBadgeState() {
  let ledger, owned, spent, forged, bonus, seen, curseSeen;
  try { ledger = JSON.parse(localStorage.getItem('nfl_badge_ledger') || 'null') || emptyLedger(); } catch(e) { ledger = emptyLedger(); }
  try { spent = JSON.parse(localStorage.getItem('nfl_badge_spent') || '[]'); } catch(e) { spent = []; }
  try { forged = JSON.parse(localStorage.getItem('nfl_badge_forged') || '[]'); } catch(e) { forged = []; }
  // Badges granted outside their normal earning trigger (e.g. the Legendary
  // Hidden Page reward) — a fixed, manually-added list, not derived from stats.
  try { bonus = JSON.parse(localStorage.getItem('nfl_badge_bonus') || '[]'); } catch(e) { bonus = []; }
  // Badge ids already shown as an "unlocked" toast — so the achievement
  // notification only ever fires once per badge, not on every re-render.
  // If this key has never existed (pre-existing save from before this
  // feature shipped), it's backfilled from currently-owned badges right
  // after state loads, so old achievements don't all toast at once.
  const rawSeen = localStorage.getItem('nfl_badge_seen');
  try { seen = JSON.parse(rawSeen || '[]'); } catch(e) { seen = []; }
  // Curse ids currently toasted as active. Unlike `seen`, a curse id drops
  // out of this list the moment the curse breaks, so it can toast again if
  // it triggers a second time. Same first-load backfill story as `seen`.
  const rawCurseSeen = localStorage.getItem('nfl_badge_curseSeen');
  try { curseSeen = JSON.parse(rawCurseSeen || '[]'); } catch(e) { curseSeen = []; }
  // Backfill any ledger fields added after a user's save was created.
  ledger = Object.assign(emptyLedger(), ledger);
  return { ledger, spent, forged, bonus, seen, curseSeen, _seenIsNew: rawSeen === null, _curseSeenIsNew: rawCurseSeen === null };
}

// Called once after state.badges is populated on app load. Backfills `seen`
// with every already-owned badge (silently) the first time this feature
// runs on a save, so a long-time player isn't hit with a toast avalanche
// for achievements they earned long before this existed.
function backfillSeenBadgesIfNeeded() {
  if (!state.badges._seenIsNew) return;
  state.badges.seen = BADGE_DEFS.filter(b => b.tier !== 'curse' && badgeOwned(b.id)).map(b => b.id);
  delete state.badges._seenIsNew;
  saveBadgeState();
}

// Same idea as backfillSeenBadgesIfNeeded, but for curses: a player who's
// already under a curse from before this feature shipped shouldn't get an
// immediate "curse triggered" toast just for loading the app.
function backfillCurseSeenIfNeeded() {
  if (!state.badges._curseSeenIsNew) return;
  state.badges.curseSeen = activeCurses().map(b => b.id);
  delete state.badges._curseSeenIsNew;
  saveBadgeState();
}

function saveBadgeState() {
  localStorage.setItem('nfl_badge_ledger', JSON.stringify(state.badges.ledger));
  localStorage.setItem('nfl_badge_spent', JSON.stringify(state.badges.spent));
  localStorage.setItem('nfl_badge_forged', JSON.stringify(state.badges.forged));
  localStorage.setItem('nfl_badge_bonus', JSON.stringify(state.badges.bonus));
  localStorage.setItem('nfl_badge_seen', JSON.stringify(state.badges.seen || []));
  localStorage.setItem('nfl_badge_curseSeen', JSON.stringify(state.badges.curseSeen || []));
  scheduleAuthSync();
}

// Diffs currently-active curses against curseSeen and fires a curse-struck
// toast for each newly-triggered one. Breaking a curse removes it from
// curseSeen, so it toasts again if it re-triggers later (unlike achievement
// badges, which only ever unlock once).
function checkForNewCurses() {
  if (!state.badges.curseSeen) state.badges.curseSeen = [];
  const activeIds = activeCurses().map(c => c.id);
  const freshlyTriggered = activeIds.filter(id => !state.badges.curseSeen.includes(id));
  state.badges.curseSeen = activeIds;
  saveBadgeState();
  if (!freshlyTriggered.length || typeof showCurseToast !== 'function') return;
  freshlyTriggered.forEach((id, i) => setTimeout(() => showCurseToast(BADGE_BY_ID[id]), i * 900));
}

// Diffs currently-owned achievement badges (curses excluded — those aren't
// wins) against the seen list and fires a vault-unlock toast for each newly
// earned one. Safe to call often; already-seen badges are a no-op.
function checkForNewBadges() {
  if (!state.badges.seen) state.badges.seen = [];
  const freshlyOwned = BADGE_DEFS.filter(b =>
    b.tier !== 'curse' && !state.badges.seen.includes(b.id) && badgeOwned(b.id)
  );
  if (!freshlyOwned.length) return;
  freshlyOwned.forEach(b => state.badges.seen.push(b.id));
  saveBadgeState();
  if (typeof showBadgeUnlockToast === 'function') {
    freshlyOwned.forEach((b, i) => setTimeout(() => showBadgeUnlockToast(b), i * 900));
  }
}

function isDivisionGame(home, away) {
  const h = NFL_TEAMS[home], a = NFL_TEAMS[away];
  return !!(h && a && h.conference === a.conference && h.division === a.division);
}

// Walks every graded pick not yet counted in the ledger and folds it in.
// Safe to call repeatedly (e.g. every time LIVE_GAMES refreshes) — already
// counted games are skipped via gradedGameIds.
function gradeNewlyFinishedPicks() {
  const L = state.badges.ledger;
  // Real games only — MOCK_GAMES' scripted results would silently earn
  // real, persistent badges off fake outcomes that never happened.
  const source = LIVE_GAMES;
  const graded = new Set(L.gradedGameIds);

  const finals = source.filter(g =>
    g.status === 'final' &&
    state.userPicks[g.id] &&
    g.prediction && g.prediction.pick &&
    !graded.has(g.id)
  );

  // Best-effort chronological order using kickoffISO when available.
  finals.sort((a, b) => (a.kickoffISO || '').localeCompare(b.kickoffISO || ''));

  finals.forEach(g => {
    const up = state.userPicks[g.id];
    const winner = g.awayScore > g.homeScore ? g.away : g.home;
    const userCorrect = up.pick === winner;
    const botCorrect = g.prediction.pick === winner;
    const agreedWithBot = up.pick === g.prediction.pick;
    const isGotw = !!(LIVE_GOTW && g.home === LIVE_GOTW.home && g.away === LIVE_GOTW.away);
    const dbl = doubleCountsFor(g, isGotw) ? 2 : 1;

    L.gradedGameIds.push(g.id);
    L.totalPicks += dbl;
    if (userCorrect) L.totalCorrect += dbl;
    if (botCorrect) L.botCorrectTotal += dbl;

    L.pickLog.push({ gameId: g.id, home: g.home, away: g.away, pick: up.pick, botPick: g.prediction.pick, correct: userCorrect, doubleCounted: dbl === 2, week: LIVE_WEEK_NUM });
    if (L.pickLog.length > 200) L.pickLog.shift();

    // Streaks
    if (userCorrect) {
      // Consume Phoenix Rising's one-time curse-resistance bonus if the
      // wrong streak that just ended actually needed it to avoid a curse.
      if (badgeOwned('phoenix-rising') && !badgeOwned('the-resurrection') && !L.curseResistanceUsed && L.currentWrongStreak >= 3) {
        L.curseResistanceUsed = true;
      }
      L.currentCorrectStreak++;
      L.currentWrongStreak = 0;
      L.longestCorrectStreak = Math.max(L.longestCorrectStreak, L.currentCorrectStreak);
    } else {
      // Safety Net (and its Fortress/Unkillable upgrades): forgive up to N
      // career wrong picks inside a streak, if not currently curse-suppressed.
      const maxSaves = maxSafetyNetSaves();
      const canSave = maxSaves > 0 && L.safetyNetSavesUsed < maxSaves && !isAnyCurseActive();
      if (canSave && L.currentCorrectStreak > 0) {
        L.safetyNetSavesUsed++;
      } else {
        L.currentCorrectStreak = 0;
      }
      L.currentWrongStreak++;
    }

    // Contrarian / underdog
    if (!agreedWithBot && userCorrect) {
      L.contrarianWins++;
      L.underdogCorrectTotal++;
    }

    if (userCorrect && up.pick === g.home) L.homeCorrectTotal++;
    if (userCorrect && PRIMETIME_SLOTS.has(g.slot)) L.primetimeCorrectTotal++;
    if (userCorrect && isDivisionGame(g.home, g.away)) L.divisionCorrectTotal++;
    if (userCorrect && g.prediction.tier === 'Toss-Up') L.tossupCorrectTotal++;
    if (userCorrect && isGotw) L.gotwCorrectTotal++;

    // Career series vs. bot — comeback tracking
    const seriesLosing = L.totalCorrect < L.botCorrectTotal;
    if (seriesLosing) L.seriesWasLosing = true;
    else if (L.seriesWasLosing && L.totalCorrect >= L.botCorrectTotal) L.comebackAchieved = true;
  });

  // Always recompute and re-check, even with zero new finals this call —
  // a week can newly "complete" (LIVE_WEEK_NUM advancing) with nothing left
  // to grade this exact pass, and a pick can finish grading through
  // catchUpOrphanedPicks instead of this loop. Both recomputes are derived
  // fresh from pickLog every time, so neither path can silently miss picks
  // the other one graded.
  recomputeWeeklyPickCounts(L);
  recomputeWeekOutcomes(L);
  recomputeUpsetWins(L);
  saveBadgeState();
  checkForNewBadges();
  checkForNewCurses();
  return finals.length > 0;
}

// Money Game doubles Game-of-the-Week picks; Showtime extends that to every
// marquee slot (GOTW, primetime, division rivalries).
function doubleCountsFor(game, isGotw) {
  if (badgeOwned('showtime')) {
    return isGotw || PRIMETIME_SLOTS.has(game.slot) || isDivisionGame(game.home, game.away);
  }
  if (badgeOwned('money-game')) return isGotw;
  return false;
}

// Rebuilds weeklyPickCounts fresh from pickLog every time, rather than
// mutating it incrementally — a pick that grades late (after its week's
// transition already fired, e.g. a game whose score was temporarily stale)
// still lands in the right bucket next time this runs, since it's derived
// from real data instead of accumulated as a side effect of exact timing.
// Entries with no real week attached (pre-dates this field) are dropped
// rather than guessed at.
function recomputeWeeklyPickCounts(L) {
  const byWeek = {};
  L.pickLog.forEach(p => {
    if (p.week == null) return;
    byWeek[p.week] = (byWeek[p.week] || 0) + (p.doubleCounted ? 2 : 1);
  });
  const weeks = Object.keys(byWeek).map(Number).sort((a, b) => a - b);
  L.weeklyPickCounts = weeks.slice(-10).map(w => ({ label: `Week ${w}`, total: byWeek[w] }));
}

// Rebuilds every per-week outcome stat (perfect/blackout/beat-the-bot/
// best-week) fresh from pickLog every time, the same fix as
// recomputeWeeklyPickCounts and for the same reason — a week's picks can
// finish grading through more than one path (this loop while the week is
// still current, or catchUpOrphanedPicks once it isn't), and tracking
// these as a side effect of exactly one of those paths silently missed
// whatever graded through the other (that's how a real 6-2 week once
// recorded itself as a 0-correct Blackout Week — the 6 correct picks had
// graded via the other path). A full rebuild self-corrects any
// already-corrupted counts too, not just future ones.
function recomputeWeekOutcomes(L) {
  const byWeek = {};
  L.pickLog.forEach(p => {
    if (p.week == null) return;
    const b = byWeek[p.week] || (byWeek[p.week] = { correct: 0, wrong: 0, botCorrect: 0, botWrong: 0 });
    const dbl = p.doubleCounted ? 2 : 1;
    const winner = p.correct ? p.pick : (p.pick === p.away ? p.home : p.away);
    if (p.correct) b.correct += dbl; else b.wrong += dbl;
    if (p.botPick === winner) b.botCorrect += dbl; else b.botWrong += dbl;
  });

  const weeks = Object.keys(byWeek).map(Number).sort((a, b) => a - b);
  L.bestWeekCorrectCount = weeks.reduce((max, wk) => Math.max(max, byWeek[wk].correct), 0);

  // Only a week strictly before the currently-live one counts as "done" —
  // the live week's picks are still arriving, so it can't be judged yet.
  const completed = weeks.filter(wk => wk < LIVE_WEEK_NUM && (byWeek[wk].correct + byWeek[wk].wrong) > 0);
  L.weeksCompleted = completed.length;
  L.perfectWeeks = completed.filter(wk => byWeek[wk].wrong === 0).length;
  L.blackoutWeeks = completed.filter(wk => byWeek[wk].correct === 0).length;
  L.weeksBeatBot = completed.filter(wk => byWeek[wk].correct > byWeek[wk].botCorrect).length;
  const lastCompleted = completed[completed.length - 1];
  L.lastWeekWasBlackout = lastCompleted != null && byWeek[lastCompleted].correct === 0;
}

// Oracle's Apprentice: total career upsets (you correct, bot's favorite
// under 40% — equivalently, bot's own confidence in ITS pick over 60%,
// since confidence is always the favored side's probability). A plain
// cumulative count, not a streak — derived fresh from pickLog + the frozen
// per-game PREDICTION_LEDGER confidence snapshot every time, the same
// "recompute, don't accumulate as a side effect" fix as the two functions
// above, since this used to be a streak tracked only inside this file's own
// forEach loop and silently missed any pick graded via catchUpOrphanedPicks.
function recomputeUpsetWins(L) {
  let total = 0;
  L.pickLog.forEach(p => {
    const agreedWithBot = p.pick === p.botPick;
    if (agreedWithBot || !p.correct) return;
    const conf = PREDICTION_LEDGER[p.gameId]?.confidence;
    if (conf != null && conf > 60) total += p.doubleCounted ? 2 : 1;
  });
  L.upsetWinsTotal = total;
}

// Bot-agreement streak is knowable the instant a pick is made — it doesn't
// depend on the game finishing, unlike every other streak in the ledger.
// Tracked as a snapshot per game id (not a blind increment) so editing an
// old pick recomputes correctly instead of double-counting.
function recordPickAgreement(gameId, agreed) {
  const L = state.badges.ledger;
  if (!L.pickOrder.includes(gameId)) L.pickOrder.push(gameId);
  L.agreementSnapshots[gameId] = agreed;
  recomputeAgreementStreak();
  saveBadgeState();
}

function clearPickAgreement(gameId) {
  const L = state.badges.ledger;
  delete L.agreementSnapshots[gameId];
  recomputeAgreementStreak();
  saveBadgeState();
}

function recomputeAgreementStreak() {
  const L = state.badges.ledger;
  let current = 0, best = 0;
  L.pickOrder.forEach(gameId => {
    if (!(gameId in L.agreementSnapshots)) return;
    if (L.agreementSnapshots[gameId]) { current++; best = Math.max(best, current); }
    else { current = 0; }
  });
  L.botAgreeStreakCurrent = current;
  L.botAgreeStreakBest = best;
}

// === BADGE DEFINITIONS ===
// trigger(L) evaluates against the ledger. Base badges are always
// re-derived from the ledger; forged badges live in state.badges.forged.
const BADGE_DEFS = [
  // Curses
  { id: 'cold-snap', name: 'Cold Snap', tier: 'curse', icon: '🧊', desc: '3 wrong picks in a row.', trigger: L => L.currentWrongStreak >= 3 + curseThresholdBonus() },
  { id: 'dead-streak', name: 'Dead Streak', tier: 'curse', icon: '💀', desc: '5 wrong picks in a row.', trigger: L => L.currentWrongStreak >= 5 + curseThresholdBonus() },
  { id: 'blackout-week', name: 'Blackout Week', tier: 'curse', icon: '🪦', desc: 'Went 0-for-a-full-week.', trigger: L => L.lastWeekWasBlackout },
  { id: 'phoenix-rising', name: 'Phoenix Rising', tier: 'redemption', icon: '🕊️', desc: 'Broke a Blackout Week curse with a full correct week.', trigger: L => L.perfectWeeks > 0 && L.blackoutWeeks > 0, advantage: 'Raises the wrong-streak threshold for Cold Snap/Dead Streak by one pick, once.' },

  // Streaks
  { id: 'heating-up', name: 'Heating Up', tier: 'practice-squad', icon: '🔥', desc: '3 correct picks in a row. You might need more to make the team.', trigger: L => L.currentCorrectStreak >= 3 || L.longestCorrectStreak >= 3 },
  { id: 'hot-streak', name: 'Hot Streak', tier: 'starter', icon: '⚡', desc: '5 correct picks in a row. Good job! You made it. Can you keep it up?', trigger: L => L.longestCorrectStreak >= 5, advantage: 'A confetti animation plays whenever you extend your streak further.' },
  { id: 'the-gauntlet', name: 'The Gauntlet', tier: 'pro-bowl', icon: '🌋', desc: '8 correct picks in a week. You are slowly rising in the ranks.', trigger: L => L.bestWeekCorrectCount >= 8, advantage: "The bot's Beat the Bot page admits an 8-correct week has it rattled." },
  { id: 'safety-net', name: 'Safety Net', tier: 'starter', icon: '🛡️', desc: 'Ever hit a 5-game correct streak. The Strong Safety has got your back.', trigger: L => L.longestCorrectStreak >= 5, advantage: 'One wrong pick per career does not break an active streak.' },

  // Contrarian
  { id: 'rebel-picker', name: 'Rebel Picker', tier: 'starter', icon: '🐻', desc: "Beat the bot's favorite 5 times. You like the rebels. Don't become one.", trigger: L => L.contrarianWins >= 5, advantage: "Shows how far your pick diverges from the bot's confidence, right on the card." },
  { id: 'apex-predator', name: 'Apex Predator', tier: 'pro-bowl', icon: '🐻‍❄️', desc: "Beat the bot's favorite 15 times, career. The best of the best... of the worst. So, like, medium?", trigger: L => L.contrarianWins >= 15, advantage: 'Permanently shows the confidence-gap on every game card, curse-proof.' },

  // Underdog Hunter
  { id: 'underdog-hunter', name: 'Underdog Hunter', tier: 'starter', icon: '🎲', desc: '10 correct underdogs, career. You get them good. Will they get you back?', trigger: L => L.underdogCorrectTotal >= 10, advantage: "Underdog picks get bonus flavor text pulled from the model's top factor." },
  { id: 'oracles-apprentice', name: "The Oracle's Apprentice", tier: 'pro-bowl', icon: '🎯', desc: '4 correct upsets (bot <40%), career. You got a job as an apprentice. Do NOT blow it.', trigger: L => L.upsetWinsTotal >= 4, advantage: "Shows the bot's top predictive factor before you pick." },

  // Home Loyalist
  { id: 'homefield-believer', name: 'Homefield Believer', tier: 'starter', icon: '🏠', desc: 'Correctly picked the home team 10x, career. Loyalty is your middle name. ', trigger: L => L.homeCorrectTotal >= 10, advantage: 'Adds real venue info (dome/outdoor, stadium name) to every home game card.' },

  // Situational
  { id: 'spotlight-season', name: 'Spotlight Season', tier: 'starter', icon: '🌙', desc: '5 correct primetime picks, career. Under the lights. Will you withstand the pressure?', trigger: L => L.primetimeCorrectTotal >= 5, advantage: 'Primetime games get a gold glow highlight on their card.' },
  { id: 'rivalry-reader', name: 'Rivalry Reader', tier: 'starter', icon: '🏟️', desc: '5 correct division picks, career. Rivalry? No problem.', trigger: L => L.divisionCorrectTotal >= 5 },
  { id: 'wildcard', name: 'Wildcard', tier: 'starter', icon: '🃏', desc: '3 correct true toss-ups. No one knows what is next.', trigger: L => L.tossupCorrectTotal >= 3, advantage: "Once a week, \"confuse the bot\" on one game — swaps its prediction display with a jokey placeholder." },
  { id: 'vegas-whisperer', name: 'Vegas Whisperer', tier: 'pro-bowl', icon: '👁️', desc: '10 correct toss-ups, career. What are they whispering? Something good?', trigger: L => L.tossupCorrectTotal >= 10, advantage: 'Reveals exact win% instead of just the confidence tier.' },
  { id: 'circus-game', name: 'Circus Game', tier: 'pro-bowl', icon: '🎪', desc: 'Correctly picked a Game of the Week. Nice one. Almost.', trigger: L => L.gotwCorrectTotal >= 1 },

  // Bot Rivalry
  { id: 'copycat', name: 'Copycat', tier: 'practice-squad', icon: '🤝', desc: 'Agreed with the bot 10x in a row. Tiger or lion?', trigger: L => L.botAgreeStreakBest >= 10, advantage: "Color-codes every game's confidence by exact win% — a continuous heat scale layered on top of the usual tier colors." },
  { id: 'the-upset-artist', name: 'The Upset Artist', tier: 'starter', icon: '🤖', desc: "Beat the bot's weekly record, 3 separate weeks. You have perfected the art of upset predicting.", trigger: L => L.weeksBeatBot >= 3, advantage: "The bot's Beat the Bot page concedes when you've beaten its weekly record." },
  { id: 'the-comeback', name: 'The Comeback', tier: 'starter', icon: '🔁', desc: 'Clawed a losing series record back to even/ahead. Not dead... yet.', trigger: L => L.comebackAchieved, advantage: "The bot's Beat the Bot page acknowledges the comeback." },

  // Milestones
  // Triggers on making a pick at all, not on it grading — unlike every
  // other badge here, this one shouldn't have to wait for a game to finish.
  { id: 'first-down', name: 'First Down', tier: 'practice-squad', icon: '📋', desc: 'Your first pick ever. Took a long time. Now the fun begins...', trigger: () => Object.keys(state.userPicks || {}).length >= 1 },
  { id: 'century-club', name: 'Century Club', tier: 'starter', icon: '💯', desc: '100 total picks, career. Got old. Still going.', trigger: L => L.totalPicks >= 100, advantage: 'A veteran tag (🎖️) appears next to your name in the sidebar.' },
  { id: 'never-missed-a-snap', name: 'Training Dedication', tier: 'starter', icon: '🎖️', desc: 'Picked at least 31 games in 2 weeks. All games must be finished to get this badge. You\'ll probably get the starting spot!', trigger: L => {
    const last2 = L.weeklyPickCounts.slice(-2);
    return last2.length === 2 && (last2[0].total + last2[1].total) >= 31;
  } },
  { id: 'season-champion', name: 'Season Champion', tier: 'pro-bowl', icon: '🥇', desc: "Beat the bot's win% for a season. You won the super bowl!!!!", trigger: L => L.totalPicks >= 20 && L.totalCorrect > L.botCorrectTotal, advantage: 'A crown (👑) appears next to your name in the sidebar.' },
  { id: 'the-sweep', name: 'S-T-R-I-K-E!', tier: 'pro-bowl', icon: '🎳', desc: 'A full week, 100% correct. Too easy. Can you get even better?', trigger: L => L.perfectWeeks >= 1, advantage: 'A one-time confetti celebration plays when your final pick of a perfect week grades.' },

  // Hall of Fame (forged)
  { id: 'the-oracle', name: 'The Oracle', tier: 'hall-of-fame', icon: '🔮', recipe: ['apex-predator', 'oracles-apprentice'], advantage: "Permanently shows the bot's top factor AND exact win% on every game, curse-proof." },
  { id: 'supernova', name: 'Supernova', tier: 'hall-of-fame', icon: '🌟', recipe: ['hot-streak', 'the-gauntlet'] },
  { id: 'money-game', name: 'Money Game', tier: 'hall-of-fame', icon: '💰', recipe: ['vegas-whisperer', 'circus-game'], advantage: 'Your Game of the Week pick counts double toward your totals — win or lose.' },
  { id: 'gamblers-ghost', name: "The Gambler's Ghost", tier: 'hall-of-fame', icon: '👻', recipe: ['the-upset-artist', 'wildcard'], advantage: 'True toss-up games are automatically flagged across every page.' },
  { id: 'the-marathon', name: 'The Marathon', tier: 'hall-of-fame', icon: '🏃', recipe: ['century-club', 'never-missed-a-snap'], advantage: 'Unlocks a full scrollable log of every pick you\'ve ever made and its result.' },
  { id: 'the-resurrection', name: 'The Rise', tier: 'hall-of-fame', icon: '🐦‍🔥', recipe: ['first-down', 'season-champion'], advantage: "Phoenix Rising's curse-threshold bonus becomes standing and permanent, not one-time." },
  { id: 'center-stage', name: 'Center Stage', tier: 'hall-of-fame', icon: '🎬', recipe: ['rivalry-reader', 'spotlight-season'] },
  { id: 'double-agent', name: 'Double Agent', tier: 'hall-of-fame', icon: '🕵️', recipe: ['copycat', 'the-sweep'], advantage: "Copycat's confidence color-coding becomes permanent and curse-proof." },
  { id: 'the-fortress', name: 'The Fortress', tier: 'hall-of-fame', icon: '🏰', recipe: ['safety-net', 'homefield-believer'], advantage: 'Upgrades Safety Net to 2 forgiven wrong picks per career.' },

  // GOAT Status (forged)
  { id: 'the-immortal', name: 'The Immortal', tier: 'goat', icon: '♾️', recipe: ['the-resurrection', 'the-comeback'], advantage: "Every curse you break, not just Blackout Week, gets a Phoenix-style acknowledgment." },
  { id: 'critical-mass', name: 'Critical Mass', tier: 'goat', icon: '💥', recipe: ['supernova', 'heating-up'], advantage: 'Your best-ever streak is shown permanently in the sidebar, not just your current one.' },
  { id: 'prophet-of-chaos', name: 'The Prophet of Chaos', tier: 'goat', icon: '🌀', recipe: ['the-oracle', 'underdog-hunter'], advantage: 'Every toss-up-caliber game is flagged as "chaotic" across the app.' },
  { id: 'the-phantom', name: 'The Mage', tier: 'goat', icon: '🧙🏿‍♂️', recipe: ['gamblers-ghost', 'rebel-picker'], advantage: "Unlimited \"confuse the bot\" uses, plus a permanent confidence-gap display." },
  { id: 'showtime', name: 'Doomsday Clock', tier: 'goat', icon: '🎆', recipe: ['money-game', 'center-stage'], advantage: "Money Game's double-or-nothing extends to every marquee game — GOTW, primetime, and division rivalries." },
  { id: 'the-mastermind', name: 'Sensei', tier: 'goat', icon: '🥷🏿', recipe: ['double-agent', 'the-marathon'], advantage: 'A strategist icon (🥷🏿) appears next to your name in the sidebar.' },

  // Ring of Honor (forged)
  { id: 'unkillable', name: 'Unkillable', tier: 'ring-of-honor', icon: '🔰', recipe: ['the-immortal', 'critical-mass'], advantage: 'Upgrades Safety Net to 4 forgiven wrong picks per career — the strongest streak protection in the game.' },
  { id: 'the-reaper', name: 'The Reaper', tier: 'ring-of-honor', icon: '☠️', recipe: ['prophet-of-chaos', 'the-phantom'], advantage: "A scythe button on each game reveals its exact win% on click — up to 4 games a week." },
  { id: 'grand-design', name: 'Grand Design', tier: 'ring-of-honor', icon: '📐', recipe: ['showtime', 'the-mastermind'], advantage: 'Unlocks a gold Prestige color theme in Settings.' },

  // Final
  { id: 'king-of-the-underworld', name: 'King of the Underworld', tier: 'final', icon: '👑', recipe: ['unkillable', 'the-reaper', 'grand-design'], advantage: 'Full, uncapped transparency — exact win%, top factor, and predicted spread/total on every single game, always. Plus, you automatically get every single badge!' },
];

const BADGE_BY_ID = Object.fromEntries(BADGE_DEFS.map(b => [b.id, b]));

const TIER_LABELS = {
  'curse': 'Curse',
  'redemption': 'Redemption',
  'practice-squad': 'Practice Squad',
  'starter': 'Starter',
  'pro-bowl': 'Pro Bowl',
  'hall-of-fame': 'Hall of Fame',
  'goat': 'GOAT Status',
  'ring-of-honor': 'Ring of Honor',
  'final': 'Final',
};

function isCurseId(id) { return BADGE_BY_ID[id]?.tier === 'curse'; }

function badgeOwned(id) {
  const def = BADGE_BY_ID[id];
  if (!def) return false;
  if (state.badges.spent.includes(id)) return false;
  // King of the Underworld's advantage promises every single badge —
  // curses excluded, since those aren't wins and auto-granting them would
  // put an "active curse" on someone the game is supposed to be rewarding.
  if (id !== 'king-of-the-underworld' && def.tier !== 'curse' && state.badges.forged.includes('king-of-the-underworld') && !state.badges.spent.includes('king-of-the-underworld')) {
    return true;
  }
  if (state.badges.bonus && state.badges.bonus.includes(id)) return true;
  if (def.recipe) return state.badges.forged.includes(id);
  // Curses intentionally stay live — they reflect a real *current* state
  // (are you on a cold streak right now), not a permanent achievement.
  if (def.tier === 'curse') return def.trigger(state.badges.ledger);
  // Once a real achievement has legitimately triggered and been recorded
  // as seen, it stays earned permanently. Several triggers are based on a
  // sliding or currently-fluctuating window (e.g. Training Dedication's
  // "31 picks across your last 2 weeks") that naturally stops being true
  // again later as time moves on — without this, a real achievement would
  // un-earn itself the moment the window slides past it, which is backwards.
  if (state.badges.seen && state.badges.seen.includes(id)) return true;
  return def.trigger(state.badges.ledger);
}

function grantBonusBadge(id) {
  if (!BADGE_BY_ID[id]) return false;
  if (!state.badges.bonus) state.badges.bonus = [];
  if (!state.badges.bonus.includes(id)) state.badges.bonus.push(id);
  // The Legendary Hidden Page has its own dedicated reveal moment for this
  // badge — mark it seen so the generic vault-unlock toast doesn't also fire.
  if (!state.badges.seen) state.badges.seen = [];
  if (!state.badges.seen.includes(id)) state.badges.seen.push(id);
  saveBadgeState();
  return true;
}

function isAnyCurseActive() {
  return BADGE_DEFS.filter(b => b.tier === 'curse').some(b => badgeOwned(b.id));
}

function activeCurses() {
  return BADGE_DEFS.filter(b => b.tier === 'curse' && badgeOwned(b.id));
}

// Only these badges' advantages actually check curse state in their real
// resolver logic (safety-net-family saves, and the base-tier reveals that
// get upgraded to curse-proof at Hall of Fame). Every other advantage in
// the game is either always-on or a one-time/cosmetic effect — showing them
// as "suppressed" during a curse would be a lie the UI tells the player.
const CURSE_SUPPRESSIBLE_IDS = new Set([
  'safety-net', 'the-fortress', 'unkillable',
  'copycat', 'rebel-picker', 'oracles-apprentice', 'vegas-whisperer',
]);

function advantageSuppressed(id) {
  return CURSE_SUPPRESSIBLE_IDS.has(id) && isAnyCurseActive();
}

function ownedAdvantage(advantageKeyword) {
  // Returns true if the user owns a badge granting this advantage and it's
  // not currently suppressed by an active curse.
  const badge = BADGE_DEFS.find(b => b.advantage && b.advantage.includes(advantageKeyword));
  if (!badge) return false;
  return badgeOwned(badge.id) && !advantageSuppressed(badge.id);
}

function canForge(recipeBadgeId) {
  const def = BADGE_BY_ID[recipeBadgeId];
  if (!def || !def.recipe) return false;
  if (state.badges.forged.includes(recipeBadgeId)) return false; // already forged
  return def.recipe.every(ingId => badgeOwned(ingId));
}

function doForge(recipeBadgeId) {
  const def = BADGE_BY_ID[recipeBadgeId];
  if (!def || !canForge(recipeBadgeId)) return false;
  def.recipe.forEach(ingId => state.badges.spent.push(ingId));
  state.badges.forged.push(recipeBadgeId);
  saveBadgeState();
  return true;
}

const TIER_RANK = {
  'practice-squad': 1, 'starter': 2, 'pro-bowl': 3, 'redemption': 4,
  'hall-of-fame': 5, 'goat': 6, 'ring-of-honor': 7, 'final': 8,
};

// The single most prestigious badge currently owned — used as the flair
// appended to the user's display name. Curses are excluded (rank undefined).
function getBestOwnedBadge() {
  const owned = allOwnedBadges().filter(b => TIER_RANK[b.tier]);
  if (!owned.length) return null;
  return owned.reduce((best, b) => (TIER_RANK[b.tier] > TIER_RANK[best.tier] ? b : best));
}

// The badge actually shown as flair: the player's chosen badge if they
// still own it, otherwise falls back to the single best owned badge.
function getDisplayedFlairBadge() {
  if (state.flairBadge && badgeOwned(state.flairBadge)) return BADGE_BY_ID[state.flairBadge];
  return getBestOwnedBadge();
}

function allOwnedBadges() {
  return BADGE_DEFS.filter(b => b.tier !== 'curse' && badgeOwned(b.id));
}

// === ADVANTAGE RESOLVERS ===
// Each of these resolves "what does this player actually get right now,"
// accounting for badge ownership, curse suppression, and which upgraded
// version of a perk (if any) supersedes a weaker one.

function maxSafetyNetSaves() {
  if (badgeOwned('unkillable')) return 4;
  if (badgeOwned('the-fortress')) return 2;
  if (badgeOwned('safety-net')) return 1;
  return 0;
}

// Does NOT check isAnyCurseActive() — this determines whether a curse
// triggers in the first place, so checking curse state here would be circular.
function curseThresholdBonus() {
  if (badgeOwned('the-resurrection')) return 1;
  if (badgeOwned('phoenix-rising') && !state.badges.ledger.curseResistanceUsed) return 1;
  return 0;
}

function confidenceColorCodingActive() {
  return badgeOwned('double-agent') || (badgeOwned('copycat') && !isAnyCurseActive());
}

function confidenceGapActive() {
  return badgeOwned('apex-predator') || badgeOwned('the-phantom') || (badgeOwned('rebel-picker') && !isAnyCurseActive());
}

function tossupRadarActive() {
  return badgeOwned('gamblers-ghost') || badgeOwned('prophet-of-chaos');
}

// Small extra icons shown next to the sidebar name, independent of whichever
// badge is chosen as the main flair.
function getCosmeticTags() {
  const tags = [];
  if (badgeOwned('century-club')) tags.push({ icon: '🎖️', title: 'Veteran — 100+ career picks' });
  if (badgeOwned('season-champion')) tags.push({ icon: '👑', title: "Season Champion — beat the bot's win% for a season" });
  if (badgeOwned('the-mastermind')) tags.push({ icon: '🥷🏿', title: 'Sensei' });
  return tags;
}

function venueFlavorActive() { return badgeOwned('homefield-believer'); }
function underdogFlavorActive() { return badgeOwned('underdog-hunter'); }
function primetimeHighlightActive() { return badgeOwned('spotlight-season'); }
function maxStreakDisplayActive() { return badgeOwned('critical-mass'); }
function prestigeThemeUnlocked() { return badgeOwned('grand-design'); }

// What info to reveal about a given game's prediction. King of the
// Underworld is the uncapped superset of everything else here.
function transparencyInfo(game) {
  if (badgeOwned('king-of-the-underworld')) {
    return { showFactor: true, showExactPct: true, showSpreadTotal: true };
  }
  const oracleActive = badgeOwned('the-oracle'); // curse-proof, permanent
  const suppressed = isAnyCurseActive();
  return {
    showFactor: oracleActive || (badgeOwned('oracles-apprentice') && !suppressed),
    showExactPct: oracleActive || (badgeOwned('vegas-whisperer') && !suppressed) || isScytheRevealed(game.id),
    showSpreadTotal: false,
  };
}

// === CONFUSE THE BOT (Wildcard: 1/week · Gambler's Ghost/Phantom: unlimited) ===
function confuseBotUnlimited() {
  return badgeOwned('gamblers-ghost') || badgeOwned('the-phantom');
}

function confuseBotWeeklyCapRemaining() {
  if (confuseBotUnlimited()) return Infinity;
  if (!badgeOwned('wildcard')) return 0;
  const L = state.badges.ledger;
  const wk = LIVE_WEEK_LABEL || 'demo-week';
  if (L.confuseBotWeekLabel !== wk) return 1;
  return Math.max(0, 1 - L.confuseBotUsesThisWeek);
}

function useConfuseBot(gameId) {
  if (confuseBotWeeklyCapRemaining() <= 0) return false;
  const L = state.badges.ledger;
  const wk = LIVE_WEEK_LABEL || 'demo-week';
  if (!confuseBotUnlimited()) {
    if (L.confuseBotWeekLabel !== wk) { L.confuseBotWeekLabel = wk; L.confuseBotUsesThisWeek = 0; }
    L.confuseBotUsesThisWeek++;
  }
  if (!L.confusedGameIds.includes(gameId)) L.confusedGameIds.push(gameId);
  saveBadgeState();
  return true;
}

function isGameConfused(gameId) {
  return state.badges.ledger.confusedGameIds.includes(gameId);
}

// === THE SCYTHE (The Reaper: reveal exact win% on up to 4 games/week) ===
function scytheWeeklyCapRemaining() {
  if (!badgeOwned('the-reaper')) return 0;
  const L = state.badges.ledger;
  const wk = LIVE_WEEK_LABEL || 'demo-week';
  if (L.scytheWeekLabel !== wk) return 4;
  return Math.max(0, 4 - L.scytheUsesThisWeek);
}

function useScythe(gameId) {
  if (isScytheRevealed(gameId)) return true;
  if (scytheWeeklyCapRemaining() <= 0) return false;
  const L = state.badges.ledger;
  const wk = LIVE_WEEK_LABEL || 'demo-week';
  if (L.scytheWeekLabel !== wk) { L.scytheWeekLabel = wk; L.scytheUsesThisWeek = 0; }
  L.scytheUsesThisWeek++;
  L.scytheRevealedGameIds.push(gameId);
  saveBadgeState();
  return true;
}

function isScytheRevealed(gameId) {
  return state.badges.ledger.scytheRevealedGameIds.includes(gameId);
}
