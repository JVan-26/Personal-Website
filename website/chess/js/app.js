/* App shell: layout, toolbar, input and the main loop (Kivy ChessApp.build). */
(function () {
  "use strict";
  const G = window.G, P = window.PALETTE, chess = window.chess, Clock = window.Clock;
  const dp = (v) => G.dp(v);

  const IMAGES = [
    "board.png", "duel_bg.png", "sky_bg.png", "wiz_solari.png", "wiz_umbrae.png",
    "crest_realm.png", "crest_solari.png", "crest_umbrae.png", "win_w.png", "win_b.png",
    "Shield.png", "Mortar.png", "NP.png", "Waves.png", "turn.png", "mage_w.png", "mage_b.png",
    "Blue fire.png", "Green fire.png", "Red fire.png",
    ...["W", "B"].flatMap((c) => "PNBRQK".split("").map((p) => `${c}${p}.png`)),
    ..."PNBRQK".split("").map((p) => `pu_${p}.png`),
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `tut_${i}.png`),
  ];

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0;

  const status = { text: "" };
  const board = new window.ChessBoard(status);
  const overlays = [];
  const duelState = { count: 1, wins: { true: 0, false: 0 } };
  let introShown = false;

  function showIntro() {
    if (overlays.some((o) => o.constructor === window.IntroOverlay)) return;
    const isRematch = introShown;
    introShown = true;
    overlays.push(new window.IntroOverlay({ is_rematch: isRematch }));
    layout();
  }
  function showVictory(winner) {
    if (overlays.some((o) => o instanceof window.VictoryOverlay)) return;
    duelState.wins[winner] = (duelState.wins[winner] || 0) + 1;
    overlays.push(new window.VictoryOverlay(winner, { ...duelState.wins }, () => {
      duelState.count += 1;
      board.new_game();
      showIntro();
    }));
    layout();
  }
  board.on_game_over = showVictory;

  const B = (base, glow, text, fn) => new window.MagicButton(base, glow, text, fn);
  const baz = B(P.BAZOOKA_BASE, P.BAZOOKA_GLOW, "Bazooka", () => board.toggle_bazooka());
  const water = B(P.WATER_BASE, P.WATER_GLOW, "Water", () => board.cast_water());
  const night = B(P.NIGHT_BASE, P.NIGHT_GLOW, "Night", () => board.cast_night());
  const diff = B(P.DIFFICULTY_BASE, P.DIFFICULTY_GLOW, "Bot: Hard", () => board.toggle_difficulty());
  const mode = B(P.MODE_BASE, P.MODE_GLOW, "Mode: Vs Bot", () => board.toggle_mode());
  const helpb = B(P.HELP_BASE, P.HELP_GLOW, "Help", () => board.show_tutorial());
  const histb = B(P.HELP_BASE, P.HELP_GLOW, "History", () => board.toggle_history());
  const newgame = B(P.NEWGAME_BASE, P.NEWGAME_GLOW, "New Game", () => { board.new_game(); showIntro(); });
  const buttons = [baz, water, night, diff, mode, helpb, histb, newgame];
  board.bazooka_button = baz; board.water_button = water; board.night_button = night;
  board.difficulty_button = diff; board.mode_button = mode;
  board._refresh_spell_buttons(); board._refresh_difficulty_button(); board._refresh_mode_button();

  // first-game coach: runs once, after the opening cinematic (?tutorial=1 replays it)
  const coach = new window.Coach(board, { spells: [baz, water, night], help: helpb });
  const query = new URLSearchParams(location.search);
  coach.pending = query.get("tutorial") === "1" || (!window.Coach.seen() && !query.get("debug"));
  window.__game = { board, coach };   // read-only hook for automated play tests

  const statusBox = { x: 0, y: 0, w: 0, h: 0 };

  // ---- layout (y-up, like Kivy) ---------------------------------------------
  function layout() {
    const dpr = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the Kivy game was designed for an 800x600 window; scale with the screen
    G.scale = Math.max(0.6, Math.min(1.8, Math.min(W, H) / 600));
    G.begin(ctx, W, H);

    // toolbar: one row of 8, or two rows of 4 when the screen is narrow
    const pad = dp(8), gap = dp(8), rowH = dp(62);
    const rows = W < dp(700) ? 2 : 1;
    const perRow = buttons.length / rows;
    const tbH = rows * rowH - (rows - 1) * pad;
    const bw = (W - 2 * pad - (perRow - 1) * gap) / perRow;
    buttons.forEach((b, i) => {
      const r = Math.floor(i / perRow), c = i % perRow;
      b.x = pad + c * (bw + gap);
      b.y = tbH - pad - (r + 1) * (rowH - 2 * pad) - r * gap;
      b.width = bw; b.height = rowH - 2 * pad;
    });
    const statusH = dp(44);
    statusBox.x = 0; statusBox.y = H - statusH; statusBox.w = W; statusBox.h = statusH;
    board.x = 0; board.y = tbH; board.width = W; board.height = H - statusH - tbH;
    for (const o of overlays) o.layout(0, 0, W, H);
  }

  // ---- drawing --------------------------------------------------------------
  function drawBackdrop() {
    G.color(...P.SKY_BOT, 1);
    G.rect(0, 0, W, H);
    const tex = G.img("duel_bg.png");
    if (!tex) return;
    const s = Math.max(W / tex.width, H / tex.height);
    G.color(1, 1, 1, 1);
    G.image(tex, (W - tex.width * s) / 2, (H - tex.height * s) / 2, tex.width * s, tex.height * s);
  }

  function drawStatus() {
    let size = dp(21);
    const tw = G.measure(status.text, { size, bold: true }).w;
    if (tw > W - dp(16)) size *= (W - dp(16)) / tw;
    G.text(status.text, W / 2, statusBox.y + statusBox.h / 2, { size, bold: true, color: [1.0, 0.86, 0.35, 1] });
  }

  function frame() {
    G.begin(ctx, W, H);
    ctx.clearRect(0, 0, W, H);
    drawBackdrop();
    drawStatus();
    board.draw();
    for (const b of buttons) b.draw();
    coach.draw();
    for (const o of overlays) o.draw();
  }

  // ---- main loop --------------------------------------------------------------
  let last = performance.now();
  let frozen = false;               // debug screenshots hold time still
  function loop(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!frozen) {
      Clock.tick(dt);
      board.update(dt);
      for (const o of overlays) o.update(dt);
      for (let i = overlays.length - 1; i >= 0; i--) if (overlays[i].done) overlays.splice(i, 1);
      if (coach.pending && !overlays.length) coach.begin();
      if (!overlays.length) coach.update(dt);
    }
    frame();
    requestAnimationFrame(loop);
  }

  // ---- input (pointer -> Kivy y-up coordinates) -----------------------------
  let pressed = null;
  const toKivy = (e) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, H - (e.clientY - r.top)];
  };
  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const [x, y] = toKivy(e);
    const top = overlays[overlays.length - 1];
    if (top) { top.on_touch_down(x, y); return; }
    if (coach.on_touch_down(x, y)) return;
    const btn = buttons.find((b) => b.hit(x, y));
    if (btn) {
      if (!btn.disabled) { btn.state = "down"; pressed = btn; }
      return;
    }
    board.on_touch_down(x, y);
  });
  window.addEventListener("pointerup", (e) => {
    const [x, y] = toKivy(e);
    const top = overlays[overlays.length - 1];
    if (top && top.on_touch_up) top.on_touch_up(x, y);
    coach.on_touch_up(x, y);
    if (pressed) {
      const b = pressed;
      pressed = null;
      b.state = "normal";
      if (b.hit(x, y) && !b.disabled) b.onRelease();
    }
  });
  window.addEventListener("resize", layout);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---- debug views for screenshot tests: ?debug=intro&t=8.4 etc. ------------
  function applyDebug(q) {
    const view = q.get("debug");
    if (!view) return;
    frozen = true;
    const num = (k, d) => (q.has(k) ? parseFloat(q.get(k)) : d);
    const intro = () => overlays.find((o) => o.constructor === window.IntroOverlay);
    if (view === "prologue") { const o = intro(); o._prologue_t = num("t", 2); }
    else if (view === "intro") { const o = intro(); o._prologue_done = true; o._t = num("t", 8.4); }
    else if (view === "exit") { const o = intro(); o._prologue_done = true; o._t = 11.8; o._frozen = true; o._exit = num("t", 2); }
    else if (view === "victory") {
      overlays.length = 0;
      showVictory(q.get("w") === "black" ? chess.BLACK : chess.WHITE);
      overlays[0]._t = num("t", 7);
    } else if (view.startsWith("game")) {
      overlays.length = 0;
      board.spawn_fire = () => {};
      board.board = new chess.Board(q.get("fen") || "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4");
      board.shields = new Set([chess.C4, chess.F6]);
      board.powerups[chess.WHITE] = new Set(["vanguard", "castle"]);
      board.powerups[chess.BLACK] = new Set(["ambush"]);
      board.selected = chess.F3;
      board.mages[chess.WHITE] = { sq: chess.E3, lives: 2 };
      if (view === "game-night") { board.selected = null; board.night_turns = 2; board._announce("White gains Castle!"); }
      if (view === "game-help") board.show_tutorial();
      if (view === "game-coach") {
        board.selected = null;
        coach.begin(); coach.step = num("step", 0); coach.t = 1;
        if (coach.step === 2) board.selected = chess.E2;
        board.board = new chess.Board(coach.step >= 4 ? "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2" : undefined);
        board.shields = new Set(); board.mages[chess.WHITE] = null;
        board.powerups[chess.WHITE] = new Set(); board.powerups[chess.BLACK] = new Set();
      }
      if (view === "game-hist") { board._move_history = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"]; board._show_history = true; }
      if (view === "game-duel") {
        board.selected = null;
        board.board = new chess.Board("4k3/8/8/3p4/8/4N3/8/4K3 w - - 0 1");
        board._try_move(chess.E3, chess.D5);
        board.duel.t = num("t", 0.5) * 2.4;
      }
      board.update_status();
    }
    document.body.dataset.ready = "1";
  }

  // ---- start ------------------------------------------------------------------
  async function start() {
    const fontLoads = ["400 16px Roboto", "700 16px Roboto", "italic 400 16px Roboto", "italic 700 16px Roboto"]
      .map((f) => document.fonts.load(f).catch(() => {}));
    await Promise.all([G.loadImages(IMAGES, "assets/"), ...fontLoads]);
    document.getElementById("loading").remove();
    layout();
    showIntro();
    applyDebug(new URLSearchParams(location.search));
    requestAnimationFrame(loop);
  }
  start();
})();
