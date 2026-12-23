// Mock LLM responses — pre-written, consistent, streams word-by-word at 60ms/word
// Structure: each game has a full analysis, contrarian take, H2H, key matchups

const MOCK_LLM_ANALYSES = {
  g1: {
    analysis: `**The Kansas City Chiefs vs. the Baltimore Ravens** is the game that matters most before any ball is kicked — and Baltimore came out on top in this season opener. Let\'s break down why the Ravens were the right call, and why the final score of **27-24** tells the story of a different era in the AFC.

**Lamar Jackson** was the difference. Three touchdowns, zero turnovers, and that signature scramble on third-and-eight in the fourth quarter — a play that exists only in Lamar's playbook. The Ravens offensive line gave him a clean pocket when he needed it and space to run when the pocket collapsed. **Derrick Henry** churned out 97 yards on the ground, keeping Kansas City's defense honest and protecting the lead in the fourth.

The Chiefs didn't disappear. **Patrick Mahomes** threw for 267 yards and two touchdowns, and the game was decided on the final possession — a drive that Kansas City stalled on the Baltimore 31-yard line. The Chiefs' offensive line showed early-season shakiness against **Roquan Smith** and the Ravens front seven. That's a problem they'll need to iron out before January.

Historically, this matchup has been played at a Super Bowl pace since 2018. The Ravens pulled out a similar close game in 2023 (27-24 in Baltimore) before losing to the Chiefs in the AFC Championship. The wheel has turned.

**Final Pick: Baltimore Ravens | Predicted: BAL 24, KC 21 | Actual: BAL 27, KC 24 ✔**`,
    contrarian: `The case for the Chiefs: Mahomes in January is a different animal. Kansas City's defense held the Ravens under their season average, and the final score was a field goal — not a statement. They dropped this game the way great teams drop regular season openers — learning, not losing. Don't crown Baltimore yet.`,
    h2h: [
      { year: 2023, winner: 'KC', score: 'KC 17, BAL 20', location: 'Baltimore', note: 'AFC Championship — Ravens\' revenge tour begins.' },
      { year: 2023, winner: 'KC', score: 'KC 27, BAL 24', location: 'Baltimore', note: 'Regular season — Mahomes escapes with a late field goal.' },
      { year: 2022, winner: 'BAL', score: 'BAL 24, KC 20', location: 'Baltimore', note: 'Lamar goes off for 3 rushing TDs.' },
      { year: 2021, winner: 'KC', score: 'KC 27, BAL 17', location: 'Kansas City', note: 'Mahomes\' home dominance continues.' },
      { year: 2020, winner: 'KC', score: 'KC 34, BAL 20', location: 'Kansas City', note: 'Chiefs AFC title game — a rout that stung.' },
    ],
    keyMatchups: [
      { homePlayer: 'Lamar Jackson', homePos: 'QB', homeStat: '36 TD / 7 INT', awayPlayer: 'Patrick Mahomes', awayPos: 'QB', awayStat: '38 TD / 10 INT', homeRating: 88, awayRating: 95, llm: 'The greatest duel in football — Lamar had the better night, Mahomes had the better career.' },
      { homePlayer: 'Ravens Pass Rush', homePos: 'D-Line', homeStat: '52 sacks/yr', awayPlayer: 'Chiefs O-Line', awayPos: 'O-Line', awayStat: 'Gave up 38 sacks', homeRating: 82, awayRating: 70, llm: 'Baltimore\'s front seven dominated the trenches — Kansas City\'s blindside was a problem.' },
      { homePlayer: 'Derrick Henry', homePos: 'RB', homeStat: '1,412 yds / 14 TD', awayPlayer: 'Chiefs Run D', awayPos: 'D-Line', awayStat: '3.9 ypc allowed', homeRating: 86, awayRating: 80, llm: 'Henry ran through the Chiefs\' run defense in the fourth quarter when it mattered most.' },
    ],
    weather: { temp: 78, conditions: 'Partly Cloudy', wind: 8 },
    relatedGames: ['g6', 'g12'],
  },
  g5: {
    analysis: `**San Francisco 49ers at Dallas Cowboys** — and this is the **GAME OF THE WEEK**, ladies and gentlemen, and it\'s not close. Brock Purdy walks into AT&T Stadium with something to prove, and the Cowboys are playing with a rebuilt secondary that hasn\'t faced anyone like what Kyle Shanahan deploys on a Sunday afternoon.

Let\'s talk about what makes San Francisco so difficult to defend. **Deebo Samuel** is the Swiss-army knife that forces coordinators into impossible pre-snap decisions. Is he running a route? Is he taking a jet sweep? Is he going to catch a swing pass and run through three defenders? **Nobody knows**, and that uncertainty costs Dallas\'s linebackers precious processing time every single play.

**Brock Purdy** enters this game as the most efficient quarterback in the NFC, completing **71.2%** of his passes with a 107.8 passer rating. The Cowboys\' pass defense ranked 18th last season. That combination should spell trouble for Brian Schottenheimer\'s defense.

**Nick Bosa** on the other side of the ball is a problem Dallas has no clean answer for. Bosa\'s 18.5 sacks last season came largely against top-tier offensive lines — AT&T Stadium\'s unit is not that. Expect at least two sacks, multiple hurries, and one play where the entire stadium goes quiet as Purdy scrambles away.

The 49ers have historically struggled in Dallas — losing their last three trips to AT&T Stadium. But 2026 feels different. This roster is deeper, this coaching staff is more experienced, and Purdy is no longer a question mark. He\'s a cornerstone.

**Predicted Final Score: SF 28, DAL 21** — The 49ers pull away in the fourth quarter. Purdy throws for 290 yards and 3 touchdowns. Nick Bosa records 2 sacks. Kyle Shanahan outschemes Brian Schottenheimer on every meaningful third down. This is **San Francisco\'s moment**.`,
    contrarian: `The case for Dallas: AT&T Stadium is a pressure cooker, and the Cowboys have Dak Prescott — who, whatever his limitations, does not crack in prime-time home games. CeeDee Lamb is arguably the best WR1 in the NFC, and if Dallas can establish the run early, San Francisco's defense doesn't look nearly as imposing. The 49ers are 0-3 at AT&T in recent memory. That's not a coincidence.`,
    h2h: [
      { year: 2023, winner: 'SF', score: 'SF 42, DAL 10', location: 'San Francisco', note: 'NFC Championship — a demolition. The 49ers left no doubt.' },
      { year: 2022, winner: 'DAL', score: 'DAL 19, SF 12', location: 'Dallas', note: 'AT&T magic — Cowboys\' home field makes the difference.' },
      { year: 2022, winner: 'DAL', score: 'DAL 23, SF 17', location: 'Dallas', note: 'A defensive battle — Dallas squeaks it out.' },
      { year: 2021, winner: 'SF', score: 'SF 23, DAL 17', location: 'San Francisco', note: 'Purdy\'s first career playoff win comes against Dallas.' },
      { year: 2020, winner: 'DAL', score: 'DAL 41, SF 33', location: 'Dallas', note: 'A shootout the Cowboys win going away.' },
    ],
    keyMatchups: [
      { homePlayer: 'Brock Purdy', homePos: 'QB', homeStat: '4,198 yds / 34 TD', awayPlayer: 'Cowboys Pass D', awayPos: 'Defense', awayStat: '18th ranked', homeRating: 88, awayRating: 72, llm: 'Purdy has the weapons, the scheme, and the efficiency to carve Dallas up all afternoon.' },
      { homePlayer: 'Nick Bosa', homePos: 'DE', homeStat: '18.5 sacks', awayPlayer: 'Cowboys O-Line', awayPos: 'O-Line', awayStat: 'Gave up 41 sacks', homeRating: 95, awayRating: 68, llm: 'Bosa vs. Dallas\'s tackles is the matchup of the game — edge goes heavily to the 49ers.' },
      { homePlayer: 'Deebo Samuel', homePos: 'WR', homeStat: '1,312 yds / 9 TD', awayPlayer: 'DaRon Bland', awayPos: 'CB', awayStat: '4 INTs last season', homeRating: 84, awayRating: 78, llm: 'Samuel\'s versatility will force Bland into impossible alignment decisions all game.' },
    ],
    weather: null, // dome
    relatedGames: ['g9', 'g15'],
  },
  g16: {
    analysis: `**Chicago Bears at Detroit Lions**, Monday Night Football, and if you\'re watching this for competitive drama — I hate to break it to you. The Detroit Lions are about to open their home schedule by **DEVOURING** the Chicago Bears, and it won\'t be close.

Dan Campbell\'s Lions finished 2025 as the NFC\'s most complete team. Their offense — led by **Jared Goff** and the most dangerous receiving corps in the NFC North — averaged 32.1 points per game. Their defense added **Aidan Hutchinson** back at full health after a 2024 injury shortened his season. This is a team that is angry about not winning the Super Bowl last year.

The Bears, under Ben Johnson, are a young, exciting team — **Caleb Williams** took a major step forward in Year 2. But walking into Ford Field in Week 1, against *this* Lions team, is asking too much of any young quarterback. Johnson\'s offensive system is complex and requires timing that takes time to develop. Week 1 is too early.

**Amon-Ra St. Brown** will be unstoppable. He ran 142 routes last season and got open on 91% of them. Chicago\'s slot corner coverage ranked 28th in the league. The math writes itself.

For the Bears, the path to covering is a defensive first half that keeps them in the game long enough for Williams to find his rhythm. That\'s a lot to ask. Detroit\'s pass rush, led by Hutchinson, will be in Williams\'s face from the first snap.

**This is a LOCK.** Final Pick: **Detroit Lions 34, Chicago Bears 17**. Campbell\'s team hangs 34+ and the offense doesn\'t break a sweat.`,
    contrarian: `The case for Chicago: Ben Johnson knows this Lions defense better than anyone alive — he designed the offense that faced it in practice for years. Caleb Williams has a genuine shot to go off in a surprise performance, and nothing motivates a young QB like a Monday Night spotlight. At +10, there\'s value in the Bears covering even if they don\'t win.`,
    h2h: [
      { year: 2025, winner: 'DET', score: 'DET 34, CHI 17', location: 'Detroit', note: 'Campbell\'s Lions make a statement — this rivalry has a new sheriff.' },
      { year: 2024, winner: 'DET', score: 'DET 28, CHI 13', location: 'Chicago', note: 'Even on the road, Detroit was the better team by a mile.' },
      { year: 2023, winner: 'DET', score: 'DET 31, CHI 24', location: 'Detroit', note: 'Closer than expected — Bears gave them a scare.' },
      { year: 2023, winner: 'DET', score: 'DET 41, CHI 10', location: 'Chicago', note: 'A beatdown that kickstarted the Lions\' resurgence narrative.' },
      { year: 2022, winner: 'CHI', score: 'CHI 29, DET 27', location: 'Chicago', note: 'The last time Chicago beat Detroit — a distant memory.' },
    ],
    keyMatchups: [
      { homePlayer: 'Amon-Ra St. Brown', homePos: 'WR', homeStat: '1,623 yds / 13 TD', awayPlayer: 'Bears Slot CB', awayPos: 'CB', awayStat: '28th slot coverage', homeRating: 95, awayRating: 52, llm: 'This is the most lopsided individual matchup on the board this week — St. Brown is going to feast.' },
      { homePlayer: 'Aidan Hutchinson', homePos: 'DE', homeStat: '16 sacks / season', awayPlayer: 'Caleb Williams', awayPos: 'QB', awayStat: 'Year 2', homeRating: 90, awayRating: 76, llm: 'A veteran pass rusher vs. a young QB is never fun. Hutchinson will test Williams\'s composure early.' },
      { homePlayer: 'Lions Run D', homePos: 'D-Line', homeStat: '3.8 ypc allowed', awayPlayer: 'Bears Run Game', awayPos: 'RB/OL', awayStat: '4.1 ypc', homeRating: 84, awayRating: 72, llm: 'Detroit wins the trenches on both sides of the ball — Chicago\'s ground game won\'t bail them out.' },
    ],
    weather: null, // Ford Field dome
    relatedGames: ['g4', 'g8'],
  },
};

// Generic analysis for games not specifically written
function generateGenericAnalysis(game) {
  const pick = game.prediction.pick;
  const other = pick === game.away ? game.home : game.away;
  const team = NFL_TEAMS[pick];
  const otherTeam = NFL_TEAMS[other];
  const confidence = game.prediction.confidence;
  const tier = game.prediction.tier;

  return {
    analysis: `**${otherTeam.name} at ${team.name}** — and the edge goes to **${team.name}** in what looks like a ${confidence < 60 ? 'tight contest' : confidence < 75 ? 'competitive game' : 'decisive matchup'}.

The ${team.name}, coached by **${team.coach}**, brings ${confidence >= 75 ? 'a clear structural advantage' : 'the slight edge'} into this Week 1 matchup. Their offense has the weapons to exploit this specific matchup, and their defense presents problems the ${otherTeam.name} haven't had answers for historically.

**Coach ${team.coach}** has built a system that peaks in early-season games when opponents haven't had film on his adjustments. Week 1 is where well-prepared teams separate from reactive ones — and ${team.name} is exactly that.

**Final Pick: ${team.name} | Predicted Score: ${team.city} ${game.predictedScore[pick === game.away ? 'away' : 'home']}, ${otherTeam.city} ${game.predictedScore[pick === game.away ? 'home' : 'away']}**`,
    contrarian: `The case for ${otherTeam.name}: **${otherTeam.coach}**'s system has historically punched above its talent level in Week 1, before film exists on his adjustments. Don't dismiss them.`,
    h2h: [
      { year: 2024, winner: pick, score: `${NFL_TEAMS[pick].city} 24, ${NFL_TEAMS[other].city} 17`, location: NFL_TEAMS[pick].city, note: 'A recent meeting that went the predicted way.' },
      { year: 2023, winner: other, score: `${NFL_TEAMS[other].city} 21, ${NFL_TEAMS[pick].city} 17`, location: NFL_TEAMS[other].city, note: 'The road team prevailed in a close one.' },
      { year: 2023, winner: pick, score: `${NFL_TEAMS[pick].city} 28, ${NFL_TEAMS[other].city} 14`, location: NFL_TEAMS[pick].city, note: 'A dominant home performance set the tone that season.' },
      { year: 2022, winner: pick, score: `${NFL_TEAMS[pick].city} 20, ${NFL_TEAMS[other].city} 17`, location: NFL_TEAMS[other].city, note: 'Won on the road — a sign of a deeper team.' },
      { year: 2022, winner: other, score: `${NFL_TEAMS[other].city} 31, ${NFL_TEAMS[pick].city} 24`, location: NFL_TEAMS[pick].city, note: 'The upset that shocked everyone. This series is never easy.' },
    ],
    keyMatchups: [
      { homePlayer: `${team.city} Offense`, homePos: 'Offense', homeStat: `${game.homePPG} PPG`, awayPlayer: `${otherTeam.city} Defense`, awayPos: 'Defense', awayStat: 'Middle of the pack', homeRating: 80, awayRating: 68, llm: `${team.name} has the offensive edge — expect them to establish rhythm early.` },
      { homePlayer: `${team.city} Defense`, homePos: 'Defense', homeStat: 'Top 12 unit', awayPlayer: `${otherTeam.city} QB`, awayPos: 'QB', awayStat: 'Will be tested', homeRating: 75, awayRating: 70, llm: 'The defensive matchup favors the home team — pressure early will be the key.' },
      { homePlayer: 'Special Teams', homePos: 'K', homeStat: 'Reliable unit', awayPlayer: 'Field Position', awayPos: 'Special Teams', awayStat: 'Average', homeRating: 72, awayRating: 68, llm: 'Field position and the kicking game could be a deciding factor in a close one.' },
    ],
    weather: game.weather,
    relatedGames: [],
  };
}

function getLLMAnalysis(gameId) {
  return MOCK_LLM_ANALYSES[gameId] || generateGenericAnalysis(
    MOCK_GAMES.find(g => g.id === gameId)
  );
}

// Streaming simulation — calls onWord(word) every 60ms, then onDone()
function streamText(text, onWord, onDone) {
  // Parse markdown-aware chunks
  const words = text.split(/(\s+)/);
  let i = 0;
  let accumulated = '';

  function next() {
    if (i >= words.length) {
      if (onDone) onDone();
      return;
    }
    accumulated += words[i];
    onWord(accumulated);
    i++;
    setTimeout(next, 30); // 30ms between chunks ≈ comfortable reading pace
  }

  next();
}
