"""
Real LLM analysis via Claude API.
Key is passed per-request — never stored server-side.
"""

import re
import anthropic
from backend.data.scores import get_team_scores


def build_game_prompt(home: str, away: str, prediction: dict, home_scores: dict, away_scores: dict) -> str:
    def fmt_scores(s):
        sc = s.get('scores', {})
        raw = s.get('raw', {})
        return (
            f"  Offense: {sc.get('offense', '?')}/100  Defense: {sc.get('defense', '?')}/100  "
            f"Coaching: {sc.get('coaching', '?')}/100  Momentum: {sc.get('momentum', '?')}/100\n"
            f"  PPG: {raw.get('ppg', '?')}  PAPG: {raw.get('papg', '?')}  Record: {s.get('record', '?')}"
        )

    win_pct = round(prediction.get('home_win_prob', 0.5) * 100)
    spread  = prediction.get('predicted_spread', 0)
    total   = prediction.get('predicted_total', 44)
    spread_str = f"{home} -{abs(spread):.1f}" if spread > 0 else f"{away} -{abs(spread):.1f}"

    # Precompute favorite/underdog in Python rather than asking Claude to
    # infer "who's favored" from a raw percentage — that inference step was
    # producing internally inconsistent output (e.g. a "**The case for X**"
    # heading that didn't match the team the paragraph underneath discussed).
    favorite, underdog = (home, away) if win_pct >= 50 else (away, home)
    favorite_pct = win_pct if favorite == home else 100 - win_pct
    underdog_pct = 100 - favorite_pct

    top_factors = prediction.get('top_factors', [])
    factors_str = ', '.join(f['feature'].replace('_', ' ') for f in top_factors[:3])

    return f"""You are an opinionated NFL analyst for the NFL Predictor app. Your job is to give sharp, informed, slightly spicy game analysis — think The Athletic meets sports bar. Be confident, have a point of view, back it up with the stats below.

GAME: {away} @ {home}

MODEL PREDICTION:
- Favorite: {favorite} ({favorite_pct}% win probability)
- Underdog: {underdog} ({underdog_pct}% win probability)
- Predicted spread: {spread_str}
- Predicted total: {total:.1f} points
- Key factors driving prediction: {factors_str}

{home} TEAM SCORES (percentile rank vs NFL history):
{fmt_scores(home_scores)}

{away} TEAM SCORES (percentile rank vs NFL history):
{fmt_scores(away_scores)}

Write a game analysis with these sections (use markdown). {favorite} is the pick — every section below is about these two specific teams, {home} and {away}, and no others.

**[PICK: {favorite}]** — One punchy sentence on why {favorite} wins.

Then 2-3 paragraphs of analysis covering:
- The key matchup that decides this game
- What each team's scores tell us (coaching edge, momentum, offense vs defense)
- One thing that could flip the result

End with:
**The case for {underdog}** — A single contrarian paragraph arguing specifically how {underdog} could beat {favorite} instead. Make it honest, not dismissive — and make sure the paragraph is actually about {underdog}, not {favorite}.

Keep it under 350 words total. Be opinionated. Don't hedge everything."""


async def analyze_game(home: str, away: str, prediction: dict, api_key: str) -> dict:
    """Call Claude to analyze a game. Returns analysis text + pick."""
    home_scores = get_team_scores(home)
    away_scores = get_team_scores(away)

    prompt = build_game_prompt(home, away, prediction, home_scores, away_scores)

    client = anthropic.Anthropic(api_key=api_key)

    message = client.messages.create(
        model='claude-sonnet-4-6',
        max_tokens=600,
        messages=[{'role': 'user', 'content': prompt}],
    )

    text = message.content[0].text

    # Pick comes from the same deterministic win_pct comparison used to build
    # the prompt (not regex-parsed from Claude's free text) — the prompt now
    # tells Claude who the pick is rather than asking it to work that out, so
    # this always agrees with what the analysis text itself says.
    home_win_prob = prediction.get('home_win_prob', 0.5)
    pick = home if home_win_prob >= 0.5 else away
    confidence = round(abs(home_win_prob - 0.5) * 200)  # 0-100

    return {
        'analysis': text,
        'pick': pick,
        'home_win_prob': home_win_prob,
        'away_win_prob': prediction.get('away_win_prob', 1 - home_win_prob),
        'predicted_spread': prediction.get('predicted_spread', 0),
        'predicted_total': prediction.get('predicted_total', 44),
        'confidence': confidence,
        'home_scores': home_scores,
        'away_scores': away_scores,
    }


def build_team_checkup_prompt(team_name: str, entry: dict, scores: dict) -> str:
    sc = scores.get('scores', {})
    raw = scores.get('raw', {})
    return f"""You are an opinionated NFL analyst for the NFL Predictor app. Write a short magazine-style "check up" article on how the real {team_name} are actually doing this season. Use ONLY the real stats below — never invent a score, stat, or storyline detail that isn't supported by this data.

REAL {team_name} STATS:
- Record: {entry['record']}
- Elo: {entry['elo']} (real rank #{entry.get('rank', '?')} in the league)
- Real point differential: {entry['point_diff']:+.0f}
- Offense: {sc.get('offense', '?')}/100  Defense: {sc.get('defense', '?')}/100  Coaching: {sc.get('coaching', '?')}/100  Momentum: {sc.get('momentum', '?')}/100
- PPG: {raw.get('ppg', '?')}  PAPG: {raw.get('papg', '?')}

Output format, exactly:
Line 1: HEADLINE: <a short, punchy headline about this team's real season so far, 2-5 words>
Then 2-3 short paragraphs (under 220 words total) covering: what's really working, what's really not, and your honest real read on where this team is actually heading. Be opinionated and specific to this real team — no generic filler, no disclaimers."""


async def analyze_team_checkup(team_name: str, entry: dict, scores: dict, api_key: str) -> dict:
    """Real model data + a real Claude call — a short named headline plus a
    real-stats-grounded article on how one real team is actually doing."""
    prompt = build_team_checkup_prompt(team_name, entry, scores)

    client = anthropic.Anthropic(api_key=api_key)
    message = client.messages.create(
        model='claude-sonnet-4-6',
        max_tokens=450,
        messages=[{'role': 'user', 'content': prompt}],
    )
    text = message.content[0].text.strip()

    lines = text.split('\n')
    m = re.match(r'^HEADLINE:\s*(.+)$', lines[0].strip())
    headline = m.group(1).strip().strip('"') if m else f'{team_name} Check Up'
    article = '\n'.join(lines[1:]).strip() if m else text

    return {'headline': headline, 'article': article}


def build_super_bowl_prompt(afc: str, nfc: str, winner: str, confidence, afc_entry: dict, nfc_entry: dict, afc_scores: dict, nfc_scores: dict) -> str:
    def fmt_scores(s):
        sc = s.get('scores', {})
        raw = s.get('raw', {})
        return (
            f"Offense: {sc.get('offense', '?')}/100  Defense: {sc.get('defense', '?')}/100  "
            f"Coaching: {sc.get('coaching', '?')}/100  Momentum: {sc.get('momentum', '?')}/100  "
            f"PPG: {raw.get('ppg', '?')}  PAPG: {raw.get('papg', '?')}"
        )
    underdog = nfc if winner == afc else afc
    conf_str = f"{confidence}%" if confidence is not None else "a slight edge"

    return f"""You are an opinionated NFL analyst for the NFL Predictor app. Write a feature-length magazine preview of the real predicted Super Bowl LXI matchup. Use ONLY the real stats below — never invent a score, stat, or storyline detail that isn't supported by this data.

REAL MATCHUP: {afc} (AFC Champion, real record {afc_entry['record']}, Elo {afc_entry['elo']}) vs {nfc} (NFC Champion, real record {nfc_entry['record']}, Elo {nfc_entry['elo']})

{afc} real stats: {fmt_scores(afc_scores)}
{nfc} real stats: {fmt_scores(nfc_scores)}

MODEL PREDICTION: {winner} favored at {conf_str}.

Output format, exactly:
Line 1: HEADLINE: <a short, punchy magazine-style headline for this Super Bowl matchup, 2-6 words>
Then a feature-length article (400-500 words) covering: the real strength-on-strength matchup that decides this game, what each team's real scores say about their path here, and why the model favors {winner}. End with a dedicated paragraph headed "The Case for the Upset" arguing specifically and honestly how {underdog} could actually win instead — a real case, not a dismissive one. Be opinionated and specific to these two real teams, no generic filler."""


async def analyze_super_bowl(afc: str, nfc: str, winner: str, confidence, afc_entry: dict, nfc_entry: dict, afc_scores: dict, nfc_scores: dict, api_key: str) -> dict:
    """Real model data + a real Claude call — a feature-length Super Bowl
    preview grounded in both finalists' real stats, with a dedicated,
    honest case-for-the-upset paragraph."""
    prompt = build_super_bowl_prompt(afc, nfc, winner, confidence, afc_entry, nfc_entry, afc_scores, nfc_scores)

    client = anthropic.Anthropic(api_key=api_key)
    message = client.messages.create(
        model='claude-sonnet-4-6',
        max_tokens=900,
        messages=[{'role': 'user', 'content': prompt}],
    )
    text = message.content[0].text.strip()

    lines = text.split('\n')
    m = re.match(r'^HEADLINE:\s*(.+)$', lines[0].strip())
    headline = m.group(1).strip().strip('"') if m else f'{afc} vs {nfc}'
    article = '\n'.join(lines[1:]).strip() if m else text

    return {'headline': headline, 'article': article}


COMPLAINT_CAST = """- Rex Martley — Gridiron Times editor. Folksy, confident sports-anchor voice, obsessed with the schedule and power rankings.
- Max Webb — Fourth & Analytics editor. Deadpan stats/model/betting nerd, treats everything as a probability. When the Stat-Counting Intern says his line about the award, Max immediately follows with a hyper-precise fake probability about how sensitive the Intern is being.
- Carson Bell — Postseason Post editor. Dramatic, movie-trailer voice, only cares about the playoffs.
- James Beckett — End Zone Entertainer editor. Upbeat party/food guy, always redirects to snacks. He is always arguing with Max. He is always wrong in his arguements. He is a cook, not a lawyer.
- Frank Holloway — Flag on the League editor. Noir detective voice, treats every complaint like a case file. Every time he responds, he mentions — off the record — that there's a legendary hidden page buried in this app, but refuses to say where the pieces are. He wants the user to find them.
- The Stat-Counting Intern — Has an empty clipboard because the season hasn't started. Defeated, literal, easily wounded. Whenever he talks about the award he was denied, he says some version of "You got the award. I didn't."
- Argyle Mobbs, Chief of ESPN NFL division - Short, clipped, always going at the Intern. No one wants to get on his bad side, not even Max. He wants to recruit the user for NFL stats. He will sabotage the Complaints Ledger and shut it down if you get too close to the answer. A sign will appear on it, saying "This Online Ledger was shut down by Argyle Mobbs, Chief of ESPN NFL division"
- Caleb Williams — An NFL player who thinks every complaint is secretly about him, and responds with several petty reasons why the complainer is against him."""

# Exact display names Claude must be snapped to — a free-text reply can drift
# ("Stat-Cutting Intern" instead of "Stat-Counting Intern"), so the name that
# actually renders is matched against this list rather than trusted verbatim.
CAST_NAMES = [
    'Rex Martley', 'Max Webb', 'Carson Bell', 'James Beckett',
    'Frank Holloway', 'The Stat-Counting Intern', 'Caleb Williams',
    'Argyle Mobbs',
]


def snap_cast_name(raw: str) -> str:
    raw_lower = raw.strip().lower()
    for name in CAST_NAMES:
        if name.lower() == raw_lower:
            return name
    raw_words = set(raw_lower.replace('-', ' ').split())
    best, best_score = CAST_NAMES[1], 0  # default: Max Webb
    for name in CAST_NAMES:
        name_words = set(name.lower().replace('-', ' ').split())
        score = len(raw_words & name_words)
        if score > best_score:
            best, best_score = name, score
    return best


def build_complaint_prompt(complaint: str, history: list) -> str:
    history_str = ''
    if history:
        lines = [f"{h.get('from', '?')}: {h.get('body', '')}" for h in history[-12:]]
        history_str = "CONVERSATION SO FAR (oldest to newest):\n" + "\n".join(lines) + "\n\n"

    return f"""You are running the complaints ledger of a satirical NFL app, where cast members react to user complaints in-character, as an ongoing conversation.

CAST:
{COMPLAINT_CAST}

{history_str}USER'S NEW COMPLAINT: "{complaint}"

Pick 1 to 3 cast members to react, in order, like a real back-and-forth — usually just one, but let a second (or rarely third) character jump in when their personality would obviously interject (e.g. the Intern's award line triggers Max's probability follow-up). Stay consistent with the conversation so far — callbacks to earlier lines are good.

Each reply: 1-2 sentences, under 200 characters, dry and in-character, referencing specifics from the complaint rather than deflecting generically.

Respond with EXACTLY this format, one line per speaker, nothing else:
NAME|||reply text
NAME|||reply text"""


async def get_complaint_responses(complaint: str, history: list, api_key: str) -> list:
    """Call Claude to pick 1-3 cast members and write an in-character,
    context-aware exchange reacting to a user's joke complaint. Falls back to
    a single generic reply if parsing fails."""
    client = anthropic.Anthropic(api_key=api_key)
    prompt = build_complaint_prompt(complaint, history)

    message = client.messages.create(
        model='claude-sonnet-4-6',
        max_tokens=300,
        messages=[{'role': 'user', 'content': prompt}],
    )
    text = message.content[0].text.strip()

    turns = []
    for line in text.split('\n'):
        line = line.strip()
        if '|||' not in line:
            continue
        name, _, body = line.partition('|||')
        body = body.strip()
        if body:
            turns.append({'from': snap_cast_name(name), 'body': body})

    return turns or [{'from': 'Max Webb', 'body': text[:200]}]
