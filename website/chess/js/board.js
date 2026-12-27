/* The game board: rules on top of chess, the bot, and the board's effects.
 * A line-by-line port of the Kivy ChessBoard class (KivyChess/main.py), so the
 * rules behave the same as the desktop game. Kivy coordinates (y-up) are kept;
 * gfx.js converts them for the canvas.
 */
(function (root) {
  "use strict";
  const chess = root.chess, G = root.G;
  const dp = (v) => G.dp(v);
  const { WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING } = chess;
  const random = G.rand;

  // ---- a tiny stand-in for Kivy's Clock ------------------------------------
  const Clock = {
    time: 0,
    _once: [],
    _seq: 0,
    schedule_once(fn, delay = 0) {
      const ev = { at: this.time + delay, fn, id: ++this._seq, cancelled: false,
        cancel() { this.cancelled = true; } };
      this._once.push(ev);
      return ev;
    },
    tick(dt) {
      this.time += dt;
      const due = this._once.filter((e) => !e.cancelled && e.at <= this.time);
      this._once = this._once.filter((e) => !e.cancelled && e.at > this.time);
      for (const e of due) e.fn(dt);
    },
    get_boottime() { return this.time; },
  };

  const BOARD_PIC = "board.png";
  const FRAME_FRAC = 0.10;
  const SELECT = [0.98, 0.85, 0.30, 0.45];
  const DOT = [0.95, 0.95, 0.95, 0.82];

  const FIRE_FALL_TIME = 0.25, FIRE_HOLD_TIME = 0.35;
  const WATER_SWEEP_TIME = 0.55, TELEPORT_TIME = 0.45, FIRE_DEATH_TIME = 0.55;

  const UPGRADE = { [PAWN]: KNIGHT, [KNIGHT]: ROOK, [BISHOP]: ROOK, [ROOK]: QUEEN };
  const FIRE_KINDS = ["none", "Blue fire", "Green fire", "Red fire"];
  const FIRE_WEIGHTS = [1, 40, 33, 26];
  const HOUSE = (c) => (c ? "Solari" : "Umbrae");

  const PU_INFO = [
    ["vanguard", "Vanguard", PAWN, 2, "P"],
    ["ambush", "Ambush", KNIGHT, 2, "N"],
    ["blessing", "Blessing", BISHOP, 2, "B"],
    ["castle", "Castle", ROOK, 2, "R"],
    ["sovereign", "Sovereign", QUEEN, 1, "Q"],
    ["laststand", "Last Stand", null, 4, "K"],
  ];
  const SHIELD_ON_CAPTURE = { [KNIGHT]: "ambush", [BISHOP]: "blessing" };

  const DUEL_TIME = 2.4;
  const BOT_DEPTH_EASY = 1, BOT_DEPTH_HARD = 3;
  const PIECE_VALUE = { [PAWN]: 1, [KNIGHT]: 3, [BISHOP]: 3, [ROOK]: 5, [QUEEN]: 9, [KING]: 0 };
  const SHIELD_BONUS = 2.0, CENTER_BONUS = 0.2;
  const CENTER_SQUARES = [chess.D4, chess.E4, chess.D5, chess.E5];
  const TUT_PAGES = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `tut_${i}.png`);

  const pieceFilename = (p) => `${p.color ? "W" : "B"}${p.symbol().toUpperCase()}.png`;
  const sideName = (c) => (c ? "White" : "Black");
  const maxBy = (arr, key) => arr.reduce((best, x) => (best === undefined || key(x) > key(best) ? x : best), undefined);

  class ChessBoard {
    constructor(statusLabel) {
      this.status_label = statusLabel;
      this.x = 0; this.y = 0; this.width = 0; this.height = 0;
      this.bazooka_button = this.water_button = this.night_button = null;
      this.difficulty_button = this.mode_button = null;
      this.on_game_over = null;
      this.on_check = this.on_last_stand = this.on_mage_summoned = null;
      this.on_powerup_earned = this.on_mage_cast = null;
      this._cinematic_pending = false;
      this.difficulty = "Hard";
      this.vs_bot = true;
      this._bot_bazooka_pending = false;
      this.new_game();
    }

    new_game() {
      this.board = new chess.Board();
      this.selected = null;
      this.shields = new Set();
      this.water_turns = 0;
      this.night_turns = 0;
      this.bazooka_armed = false;
      this.fire = null;
      this._fire_status = null;
      this.projectile = null;
      this.duel = null;
      this.last_stand = null;
      this.event = null;
      this._event_ev = null;
      this.water_sweep = null;
      this.teleport = null;
      this.fire_death = null;
      this._move_history = [];
      this._show_history = false;
      this.tutorial = null;
      this.winner = null;
      this._game_over_fired = false;
      this.used = { true: new Set(), false: new Set() };
      this.powerups = { true: new Set(), false: new Set() };
      this.mages = { true: null, false: null };
      this.mage_summoned = { true: false, false: false };
      this.mage_selected = null;
      this.king_lives = { true: 2, false: 2 };
      this.bot_color = this.vs_bot ? BLACK : null;
      this._bot_bazooka_pending = false;
      this._refresh_bazooka_button();
      this._refresh_spell_buttons();
      this._refresh_difficulty_button();
      this._refresh_mode_button();
      this.update_status();
    }

    // ---- geometry -----------------------------------------------------------
    get board_pix() { return Math.min(this.width, this.height); }
    get pic_origin() {
      const bp = this.board_pix;
      return [this.x + (this.width - bp) / 2, this.y + (this.height - bp) / 2];
    }
    get square_size() { return this.board_pix * (1 - 2 * FRAME_FRAC) / 8; }
    get play_origin() {
      const [ox, oy] = this.pic_origin, inset = this.board_pix * FRAME_FRAC;
      return [ox + inset, oy + inset];
    }
    get center_x() { return this.x + this.width / 2; }
    get center_y() { return this.y + this.height / 2; }
    square_to_px(s) {
      const [ox, oy] = this.play_origin, sq = this.square_size;
      return [ox + chess.square_file(s) * sq, oy + chess.square_rank(s) * sq];
    }
    square_center(s) {
      const [px, py] = this.square_to_px(s), sq = this.square_size;
      return [px + sq / 2, py + sq / 2];
    }
    px_to_square(x, y) {
      const [ox, oy] = this.play_origin, sq = this.square_size;
      const f = Math.floor((x - ox) / sq), r = Math.floor((y - oy) / sq);
      return (f >= 0 && f <= 7 && r >= 0 && r <= 7) ? chess.square(f, r) : null;
    }
    collide_point(x, y) {
      return x >= this.x && x <= this.x + this.width && y >= this.y && y <= this.y + this.height;
    }

    // ---- sprites ------------------------------------------------------------
    texture(name) { return G.img(name); }
    _blit(name, px, py, fit, pad = 0.9) {
      const tex = this.texture(name);
      if (!tex) return;
      const s = Math.min(fit / tex.width, fit / tex.height) * pad;
      const w = tex.width * s, h = tex.height * s;
      G.color(1, 1, 1, 1);
      G.image(tex, px + (fit - w) / 2, py + (fit - h) / 2, w, h);
    }
    _blit_center(name, cx, cy, fit, alpha = 1, scale = 1) {
      const tex = this.texture(name);
      if (!tex) return;
      const s = Math.min(fit / tex.width, fit / tex.height) * 0.9 * scale;
      const w = tex.width * s, h = tex.height * s;
      G.color(1, 1, 1, alpha);
      G.image(tex, cx - w / 2, cy - h / 2, w, h);
    }

    // ---- per-frame animation (Kivy schedule_interval steppers) ---------------
    update(dt) {
      if (this.fire) this._step_fire(dt);
      if (this.water_sweep) this._step_water(dt);
      if (this.teleport) this._step_teleport(dt);
      if (this.fire_death) this._step_fire_death(dt);
      if (this.last_stand) this._step_last_stand(dt);
      if (this.projectile) this._step_mortar(dt);
      if (this.duel) this._step_duel(dt);
    }
    redraw() { /* the app redraws every frame */ }

    // ---- drawing ------------------------------------------------------------
    draw() {
      const sq = this.square_size;
      if (sq <= 0) return;
      const [ox, oy] = this.pic_origin, bp = this.board_pix;
      G.color(1, 1, 1, 1);
      G.image(this.texture(BOARD_PIC), ox, oy, bp, bp);

      // drifting embers that grow with the move count
      const moveN = this.board.fullmove_number;
      const nEmbers = Math.min(2 + Math.floor(moveN / 4), 14);
      const tNow = Clock.get_boottime();
      const rngE = new G.Rng(42);
      for (let i = 0; i < nEmbers; i++) {
        const ex = rngE.random(), eyBase = rngE.random();
        const b = rngE.uniform(0.3, 1.0), ph = rngE.uniform(0, 6.28);
        const yy = (eyBase + tNow * 0.008 * (0.4 + b * 0.5)) % 1.0;
        const pxE = ox + (ex + 0.008 * Math.sin(tNow * 0.5 + ph)) * bp;
        const pyE = oy + yy * bp;
        const es = dp(1.2 + 1.8 * b);
        const ea = (0.06 + 0.10 * b) * Math.min(1, moveN / 8);
        G.color(1, 0.5 + 0.3 * b, 0.15, ea);
        G.ellipse(pxE - es, pyE - es, 2 * es, 2 * es);
      }

      // check pulse over the king
      if (this.board.is_check()) {
        const ks = this.board.king(this.board.turn);
        if (ks != null) {
          const [kpx, kpy] = this.square_to_px(ks);
          G.color(1, 0.1, 0.1, 0.12 + 0.10 * Math.sin(tNow * 8));
          const gr2 = sq * 0.55;
          G.ellipse(kpx + sq / 2 - gr2, kpy + sq / 2 - gr2, 2 * gr2, 2 * gr2);
        }
      }

      if (this.selected != null) {
        G.color(...SELECT);
        const [px, py] = this.square_to_px(this.selected);
        G.rect(px, py, sq, sq);
      }

      for (const s of chess.SQUARES) {
        if (this.duel && (s === this.duel.frm || s === this.duel.cap)) continue;
        const piece = this.board.piece_at(s);
        const [px, py] = this.square_to_px(s);
        if (piece) this._blit(pieceFilename(piece), px, py, sq);
        if (this.shields.has(s)) {
          const pulse = 0.72 + 0.28 * Math.sin(tNow * 3.5);
          this._blit("Shield.png", px, py, sq, 0.7 * pulse);
        }
      }

      if (this.selected != null) {
        G.color(...DOT);
        for (const m of this.board.legal_moves) {
          if (m.from_square !== this.selected) continue;
          const [px, py] = this.square_to_px(m.to_square);
          const d = sq * 0.28;
          G.ellipse(px + (sq - d) / 2, py + (sq - d) / 2, d, d);
        }
      }

      if (this.night_turns > 0) {
        G.color(1, 1, 1, 1);
        G.image(this.texture("NP.png"), ox, oy, bp, bp);
      }

      this._draw_powerup_badges();
      this._draw_mages();
      this._draw_king_lives();
      if (this.duel) this._draw_duel();

      if (this.fire) {
        let [px, py] = this.square_to_px(this.fire.sq);
        const t = this.fire.t;
        if (t < FIRE_FALL_TIME) {
          const top = oy + bp;
          py = top - (top - py) * (t / FIRE_FALL_TIME);
        }
        this._blit(this.fire.tex, px, py, sq, 1.0);
      }
      if (this.projectile) {
        const [mx, my] = this.projectile.pos;
        this._blit("Mortar.png", mx - sq / 2, my - sq / 2, sq, 0.8);
      }
      if (this.teleport) this._draw_teleport();
      if (this.fire_death) this._draw_fire_death();
      if (this.last_stand) this._draw_last_stand();
      if (this.water_sweep) this._draw_water_sweep();
      this._draw_turn_badge();

      if (this.event) {
        const m = G.measure(this.event.text, { size: dp(30), bold: true });
        const bandH = m.h + dp(22);
        const cy = this.y + this.height * 0.5;
        G.color(0, 0, 0, 0.62);
        G.rect(this.x, cy - bandH / 2, this.width, bandH);
        G.text(this.event.text, this.center_x, cy, { size: dp(30), bold: true, color: [1, 0.9, 0.5, 1] });
      }

      if (this._show_history && this._move_history.length) this._draw_history(ox, oy, bp);

      const winner = this._winner_color();
      if (winner != null) {
        G.color(0, 0, 0, 0.55);
        G.rect(this.x, this.y, this.width, this.height);
        this._blit_center(winner ? "win_w.png" : "win_b.png", this.center_x, this.center_y, bp * 0.72);
      }
      if (this.tutorial) this._draw_tutorial();
    }

    _draw_history(ox, oy, bp) {
      const hist = this._move_history;
      const lines = [];
      for (let i = Math.max(0, hist.length - 10); i < hist.length; i += 2) {
        const n = Math.floor(i / 2) + 1;
        lines.push(hist[i + 1] ? `${n}. ${hist[i]}  ${hist[i + 1]}` : `${n}. ${hist[i]}`);
      }
      const text = lines.join("\n");
      const panelW = bp * 0.48, panelH = dp(18) * lines.length + dp(28);
      const panelX = ox + bp - panelW - dp(4), panelY = oy + dp(4);
      G.color(0, 0, 0.05, 0.82);
      G.rect(panelX, panelY, panelW, panelH);
      G.color(0.8, 0.7, 1.0, 0.7);
      G.lineRect(panelX, panelY, panelW, panelH, dp(1));
      const opts = { size: dp(12), color: [0.95, 0.90, 1.0, 1], halign: "left" };
      const m = G.measure(text, opts);
      G.text(text, panelX + dp(6), panelY + dp(6) + m.h / 2, opts);
    }

    _draw_weapon(kind, bx, baseY, h, g, alpha) {
      const top = baseY + h;
      G.color(0.30, 0.22, 0.14, alpha);
      G.line([bx, baseY, bx, top - h * 0.2], dp(2.6));
      if (kind === "orbstaff") {
        const gr = h * 0.16;
        G.color(g[0], g[1], g[2], 0.4 * alpha);
        G.ellipse(bx - gr * 1.7, top - gr * 1.7, gr * 3.4, gr * 3.4);
        G.color(g[0], g[1], g[2], alpha);
        G.ellipse(bx - gr, top - gr, 2 * gr, 2 * gr);
      } else if (kind === "lance") {
        const gr = h * 0.1;
        G.color(g[0], g[1], g[2], 0.4 * alpha);
        G.ellipse(bx - gr, top - h * 0.2 - gr, 2 * gr, 2 * gr);
        G.color(g[0], g[1], g[2], alpha);
        G.line([bx - h * 0.08, top - h * 0.22, bx, top, bx + h * 0.08, top - h * 0.22], dp(2));
      } else if (kind === "maul") {
        const hw = h * 0.2;
        G.color(g[0], g[1], g[2], 0.4 * alpha);
        G.ellipse(bx - hw * 1.5, top - h * 0.1 - hw * 1.5, hw * 3, hw * 3);
        G.color(g[0], g[1], g[2], alpha);
        G.rect(bx - hw, top - h * 0.1 - hw, 2 * hw, hw * 1.7);
      } else if (kind === "scepter") {
        const cx = bx, cyt = top - h * 0.08, gr = h * 0.13;
        G.color(g[0], g[1], g[2], 0.45 * alpha);
        G.ellipse(cx - gr, cyt - gr, 2 * gr, 2 * gr);
        G.color(g[0], g[1], g[2], alpha);
        for (let a = 0; a < 360; a += 45) {
          const ra = G.rad(a);
          G.line([cx, cyt, cx + Math.cos(ra) * h * 0.13, cyt + Math.sin(ra) * h * 0.13], dp(1.8));
        }
      } else {
        G.color(g[0], g[1], g[2], 0.4 * alpha);
        G.line([bx, baseY + h * 0.32, bx, top], dp(7));
        G.color(g[0], g[1], g[2], alpha);
        G.line([bx, baseY + h * 0.32, bx, top], dp(3));
        G.color(0.55, 0.45, 0.3, alpha);
        G.line([bx - h * 0.13, baseY + h * 0.32, bx + h * 0.13, baseY + h * 0.32], dp(3));
      }
    }

    _draw_mages() {
      const sq = this.square_size;
      for (const color of [WHITE, BLACK]) {
        const m = this.mages[color];
        if (!m) continue;
        const [px, py] = this.square_to_px(m.sq);
        this._blit(color ? "mage_w.png" : "mage_b.png", px, py, sq);
        const n = m.lives, d = sq * 0.14;
        const cx = px + sq / 2, cy = py + sq * 0.84;
        G.color(1.0, 0.30, 0.42, 1);
        for (let i = 0; i < n; i++) G.ellipse(cx - n * d / 2 + i * d, cy, d * 0.8, d * 0.8);
        if (this.mage_selected === color) {
          const [ccx, ccy] = this.square_center(m.sq);
          G.color(1.0, 0.82, 0.25, 0.95);
          G.circle(ccx, ccy, sq * 0.5, dp(2.4));
        }
      }
    }

    _draw_king_lives() {
      const sq = this.square_size;
      for (const color of [WHITE, BLACK]) {
        if (!this.powerups[color].has("laststand") || this.king_lives[color] <= 1) continue;
        const ks = this.board.king(color);
        if (ks == null) continue;
        const [px, py] = this.square_to_px(ks);
        const d = sq * 0.16;
        G.color(0.45, 1.0, 0.4, 1);
        G.ellipse(px + sq / 2 - d / 2, py + sq * 0.86, d, d);
      }
    }

    _draw_last_stand() {
      const ls = this.last_stand, sq = this.square_size;
      const top = this.pic_origin[1] + this.board_pix;
      const bright = ls.frame % 2 === 0;
      for (const s of ls.targets) {
        const [cx, cy] = this.square_center(s);
        const pts = [cx, top], seg = (top - cy) / 6;
        for (let i = 1; i < 6; i++) pts.push(cx + (Math.random() - 0.5) * sq * 0.6, top - seg * i);
        pts.push(cx, cy);
        G.color(0.45, 1.0, 0.35, bright ? 0.95 : 0.5);
        G.line(pts, bright ? dp(2.4) : dp(1.3));
        const r = sq * (bright ? 0.42 : 0.3);
        G.color(0.55, 1.0, 0.4, 0.45);
        G.ellipse(cx - r, cy - r, 2 * r, 2 * r);
      }
    }

    _draw_teleport() {
      const tp = this.teleport, sq = this.square_size;
      const t = tp.t / TELEPORT_TIME;
      const [fx, fy] = this.square_center(tp.frm), [tx, ty] = this.square_center(tp.to);
      const top = this.pic_origin[1] + this.board_pix;
      if (t < 0.6) {
        const p = t / 0.6;
        const cols = [[1, .95, .69], [1, .82, .25], [1, .62, .17], [1, .42, .10], [.9, .14, 0], [.72, .11, 0]];
        const c = cols[Math.min(Math.floor(p * cols.length), cols.length - 1)];
        const rad = sq * 0.15 + sq * 0.5 * p;
        G.color(c[0], c[1], c[2], 1 - p);
        for (let a = 0; a < 360; a += 45) {
          const ra = G.rad(a);
          G.line([fx, fy, fx + Math.cos(ra) * rad, fy + Math.sin(ra) * rad], Math.max(dp(1), dp(3) * (1 - p)));
        }
      }
      if (t > 0.35) {
        const flick = Math.floor(t * 40) % 2 === 0;
        const pts = [tx, top], seg = (top - ty) / 6;
        for (let i = 1; i < 6; i++) pts.push(tx + (Math.random() - 0.5) * sq * 0.5, top - seg * i);
        pts.push(tx, ty);
        if (flick) { G.color(0.49, 0.98, 1.0, 0.95); G.line(pts, dp(2.4)); }
        else { G.color(0.12, 0.56, 1.0, 0.9); G.line(pts, dp(4.5)); }
      }
      if (t > 0.8) {
        const ip = (t - 0.8) / 0.2;
        G.color(0.81, 0.94, 1.0, 1 - ip);
        const r = sq * 0.2 + sq * 0.3 * ip;
        for (let a = 0; a < 360; a += 45) {
          const ra = G.rad(a);
          G.line([tx, ty, tx + Math.cos(ra) * r, ty + Math.sin(ra) * r], dp(2));
        }
      }
    }

    _draw_water_sweep() {
      const [ox, oy] = this.pic_origin, bp = this.board_pix;
      const tex = this.texture("Waves.png");
      if (!tex) return;
      const frac = Math.min(this.water_sweep.t / WATER_SWEEP_TIME, 1);
      const tw = tex.width * (bp / tex.height);
      const x = ox - tw + (bp + tw) * frac;
      G.color(1, 1, 1, 0.85);
      G.image(tex, x, oy, tw, bp);
    }

    // ---- tutorial -----------------------------------------------------------
    show_tutorial() { this.tutorial = { page: 0 }; }
    _advance_tutorial() {
      this.tutorial.page += 1;
      if (this.tutorial.page >= TUT_PAGES.length) this.tutorial = null;
    }
    _draw_tutorial() {
      G.color(0, 0, 0, 0.80);
      G.rect(this.x, this.y, this.width, this.height);
      const i = this.tutorial.page;
      this._blit_center(TUT_PAGES[i], this.center_x, this.center_y, this.board_pix * 0.98);
      const label = `Tap to continue   (${i + 1}/${TUT_PAGES.length})`;
      const opts = { size: dp(16), bold: true, color: [1, 0.9, 0.5, 1] };
      const m = G.measure(label, opts);
      G.text(label, this.center_x, this.y + dp(8) + m.h / 2, opts);
    }

    _draw_turn_badge() {
      if (this._game_over()) return;
      const [ox, oy] = this.pic_origin, bp = this.board_pix;
      const tex = this.texture("turn.png");
      if (!tex) return;
      const w = bp * 0.13, h = w * tex.height / tex.width, m = bp * 0.012;
      const [x, y] = this.board.turn === WHITE ? [ox + bp - w - m, oy + m] : [ox + m, oy + bp - h - m];
      G.color(1, 1, 1, 1);
      G.image(tex, x, y, w, h);
    }

    _draw_powerup_badges() {
      const [ox, oy] = this.pic_origin, bp = this.board_pix;
      const inset = bp * FRAME_FRAC;
      if (inset <= 0) return;
      const size = inset * 0.78, gap = size * 1.12;
      for (const color of [WHITE, BLACK]) {
        const earned = this.powerups[color];
        if (!earned.size) continue;
        const rowY = color ? oy + (inset - size) / 2 : oy + bp - inset + (inset - size) / 2;
        let i = 0;
        for (const [name, , , , bl] of PU_INFO) {
          if (!earned.has(name)) continue;
          if (name === "sovereign" && this.shielded_count(color, QUEEN) < 1) continue;
          this._blit(`pu_${bl}.png`, ox + inset + i * gap, rowY, size, 1.0);
          i++;
        }
      }
    }

    // ---- input --------------------------------------------------------------
    on_touch_down(x, y) {
      if (!this.collide_point(x, y)) return false;
      if (this.tutorial) { this._advance_tutorial(); return true; }
      if (this._game_over()) return true;
      if (this.duel || this.projectile || this.last_stand || this.teleport) return true;
      if (this.board.turn === this.bot_color) return true;
      const square = this.px_to_square(x, y);
      if (square == null) return true;

      const owner = this._mage_at(square);
      if (owner != null && owner === this.board.turn) { this._click_mage(owner); return true; }
      if (this.mage_selected != null) {
        if (this._try_move_mage(this.mage_selected, square)) return true;
        this.mage_selected = null;
      }

      if (this.bazooka_armed) {
        if (this.shields.has(square) && !this.projectile) this.fire_mortar(square);
        this.bazooka_armed = false;
        this._refresh_bazooka_button();
        this._refresh_spell_buttons();
        return true;
      }

      if (this.selected == null) this._try_select(square);
      else if (square === this.selected) this.selected = null;
      else if (!this._try_move(this.selected, square)) this._try_select(square);
      return true;
    }

    _try_select(square) {
      const p = this.board.piece_at(square);
      this.selected = p && p.color === this.board.turn ? square : null;
    }

    _try_move(frm, to) {
      let move = new chess.Move(frm, to);
      const piece = this.board.piece_at(frm);
      if (piece && piece.piece_type === PAWN && [0, 7].includes(chess.square_rank(to))) {
        move = new chess.Move(frm, to, QUEEN);
      }
      if (!this.board.is_legal(move)) return false;

      const mcolor = this._mage_at(to);
      if (mcolor != null) {
        if (mcolor === piece.color) return false;
        this.mages[mcolor].lives -= 1;
        if (this.mages[mcolor].lives > 0) {
          this.selected = null;
          this.board.push(chess.Move.null());
          this._end_turn();
          return true;
        }
        this.mages[mcolor] = null;
        this._announce(`${sideName(mcolor)} Mage has fallen!`);
      }

      if (this.board.is_capture(move)) {
        const cap = this.board.is_en_passant(move)
          ? chess.square(chess.square_file(to), chess.square_rank(frm)) : to;
        const target = this.board.piece_at(cap);
        const smash = piece.piece_type === ROOK && this.powerups[piece.color].has("castle");
        if (this._is_protected(target, cap, smash)) {
          this.selected = null;
          this.board.push(chess.Move.null());
          this._end_turn();
          return true;
        }
        if (this.shields.has(cap) && !smash) {
          this.shields.delete(cap);
          this.selected = null;
          this.board.push(chess.Move.null());
          this._end_turn();
          return true;
        }
        this._start_duel(frm, to, cap, move);
        return true;
      }

      let san;
      try { san = this.board.san(move); } catch (e) { san = move.uci(); }
      this._move_history.push(san);
      this.board.push(move);
      if (this.shields.has(frm)) { this.shields.delete(frm); this.shields.add(to); }
      this.selected = null;
      this._start_teleport(frm, to);
      this._end_turn();
      return true;
    }

    // ---- turn / magic -------------------------------------------------------
    _end_turn() {
      this._check_last_stand();
      if (this.night_turns > 0) this.night_turns -= 1;
      this._refresh_spell_buttons();
      this.update_status();
      if (!this._game_over()) {
        const inCheck = this.board.is_check();
        this.spawn_fire();
        this._cinematic_pending = false;
        this.check_powerups();
        if (inCheck && this.on_check) {
          this.on_check(this.board.turn === WHITE ? BLACK : WHITE);
          this._cinematic_pending = true;
        }
        if (!this._cinematic_pending && this.board.turn === this.bot_color) {
          Clock.schedule_once(() => this.bot_move(), 0.6);
        }
      }
      this._maybe_announce_winner();
    }

    spawn_fire() {
      if (this.water_turns > 0) { this.water_turns -= 1; this.update_status(); return; }
      const moveN = this.board.fullmove_number;
      const weights = moveN <= 5 ? [1, 48, 38, 0] : moveN >= 15 ? [1, 36, 30, 33] : FIRE_WEIGHTS;
      const kind = random.choices(FIRE_KINDS, weights)[0];
      if (kind === "none") return;
      const square = random.randrange(64);
      const piece = this.board.piece_at(square);
      if (piece && piece.piece_type === KING) return;

      if (kind === "Blue fire") {
        if (piece && !this.shields.has(square)) {
          this.shields.add(square);
          this._fire_status = "The gods bestow their favor upon a warrior.";
        } else this._fire_status = null;
      } else if (kind === "Red fire") {
        if (piece) {
          if (this.shields.has(square)) {
            this.shields.delete(square);
            this._fire_status = "The blessing shatters, absorbing divine wrath.";
          } else if (piece.piece_type === PAWN && this.powerups[piece.color].has("vanguard")) {
            this._fire_status = null;
          } else {
            this.fire_death = { sq: square, tex: pieceFilename(piece), t: 0 };
            this.board.remove_piece_at(square);
            this._fire_status = "Divine wrath strikes the field.";
          }
        } else this._fire_status = null;
      } else if (kind === "Green fire") {
        if (piece && !this.shields.has(square)) {
          const nt = UPGRADE[piece.piece_type];
          if (nt) {
            this.board.set_piece_at(square, new chess.Piece(nt, piece.color));
            this._fire_status = "Power surges through a warrior — they are reborn.";
          } else this._fire_status = null;
        } else this._fire_status = null;
      }
      this.fire = { sq: square, tex: kind + ".png", t: 0 };
    }

    _step_fire(dt) {
      this.fire.t += dt;
      if (this.fire.t >= FIRE_FALL_TIME + FIRE_HOLD_TIME) { this.fire = null; this.update_status(); }
    }

    // ---- power-ups ----------------------------------------------------------
    shielded_count(color, type) {
      let n = 0;
      for (const s of this.shields) {
        const p = this.board.piece_at(s);
        if (p && p.color === color && (type == null || p.piece_type === type)) n++;
      }
      return n;
    }

    _is_protected(target, sq, smash) {
      if (!target) return false;
      return target.piece_type === QUEEN && this.powerups[target.color].has("sovereign") &&
        this.shields.has(sq) && !smash;
    }

    _check_last_stand() {
      if (!this.board.is_checkmate()) return;
      const color = this.board.turn;
      if (this.powerups[color].has("laststand") && this.king_lives[color] > 1) {
        this.king_lives[color] -= 1;
        this._last_stand_nova(color);
      }
    }

    _last_stand_nova(color) {
      const ks = this.board.king(color);
      if (ks == null) return;
      const f0 = chess.square_file(ks), r0 = chess.square_rank(ks);
      const targets = [];
      for (const dr of [-1, 0, 1]) for (const df of [-1, 0, 1]) {
        if (!df && !dr) continue;
        const f = f0 + df, r = r0 + dr;
        if (f < 0 || f > 7 || r < 0 || r > 7) continue;
        const s = chess.square(f, r);
        const p = this.board.piece_at(s);
        if (p && p.piece_type !== KING) {
          this.board.remove_piece_at(s);
          this.shields.delete(s);
          targets.push(s);
        }
        const mc = this._mage_at(s);
        if (mc != null) { this.mages[mc] = null; if (!targets.includes(s)) targets.push(s); }
      }
      let guard = 0;
      while (this.board.is_check() && guard < 16) {
        const checkers = this.board.checkers();
        if (!checkers.length) break;
        for (const s of checkers) {
          const p = this.board.piece_at(s);
          if (p && p.piece_type !== KING) {
            this.board.remove_piece_at(s);
            this.shields.delete(s);
            if (!targets.includes(s)) targets.push(s);
          }
        }
        guard++;
      }
      this.last_stand = { king: ks, targets, frame: 0, acc: 0 };
      this._announce("LAST STAND!");
      if (this.on_last_stand) { this._cinematic_pending = true; this.on_last_stand(color); }
    }

    _step_last_stand(dt) {
      // the Kivy version advanced one frame per 1/60 s tick
      this.last_stand.acc += dt;
      while (this.last_stand && this.last_stand.acc >= 1 / 60) {
        this.last_stand.acc -= 1 / 60;
        this.last_stand.frame += 1;
        if (this.last_stand.frame > 12) { this.last_stand = null; this.update_status(); }
      }
    }

    _start_teleport(frm, to) { this.teleport = { frm, to, t: 0 }; }
    _step_teleport(dt) {
      this.teleport.t += dt;
      if (this.teleport.t >= TELEPORT_TIME) this.teleport = null;
    }
    _step_fire_death(dt) {
      this.fire_death.t += dt;
      if (this.fire_death.t >= FIRE_DEATH_TIME) this.fire_death = null;
    }

    _draw_fire_death() {
      const d = this.fire_death, sq = this.square_size;
      const [px, py] = this.square_to_px(d.sq);
      const cx = px + sq / 2, cy = py + sq / 2;
      const p = d.t / FIRE_DEATH_TIME;
      const alpha = Math.max(0, 1 - p * 1.4), scale = 1 - p * 0.5;
      if (alpha > 0) this._blit_center(d.tex, cx, cy, sq, alpha, scale);
      const rng = new G.Rng(Math.floor(p * 12) + 1);
      for (let i = 0; i < 10; i++) {
        const ang = rng.uniform(0, 6.28);
        const dist = sq * 0.5 * p * rng.uniform(0.4, 1.0);
        const mx = cx + Math.cos(ang) * dist, my = cy + Math.sin(ang) * dist;
        const ms = dp(3 + 5 * (1 - p)) * rng.uniform(0.5, 1.0);
        const ma = Math.max(0, (1 - p) * rng.uniform(0.5, 1.0));
        G.color(1, rng.uniform(0.2, 0.6), 0, ma);
        G.ellipse(mx - ms, my - ms, 2 * ms, 2 * ms);
      }
      if (p < 0.25) {
        G.color(1, 0.5, 0.1, (0.25 - p) / 0.25 * 0.7);
        G.ellipse(cx - sq * 0.4, cy - sq * 0.4, sq * 0.8, sq * 0.8);
      }
    }

    check_powerups() {
      for (const color of [WHITE, BLACK]) {
        for (const [name, label, ptype, need] of PU_INFO) {
          if (!this.powerups[color].has(name) && this.shielded_count(color, ptype) >= need) {
            this.powerups[color].add(name);
            this._announce(`${sideName(color)} gains ${label}!`);
            if (this.on_powerup_earned) { this._cinematic_pending = true; this.on_powerup_earned(color, label); }
          }
        }
        this._maybe_summon_mage(color);
      }
    }

    // ---- the Mage -----------------------------------------------------------
    _mage_at(s) {
      for (const color of [WHITE, BLACK]) {
        const m = this.mages[color];
        if (m && m.sq === s) return color;
      }
      return null;
    }

    _empty_square_near(sq) {
      const f0 = chess.square_file(sq), r0 = chess.square_rank(sq);
      for (const dr of [-1, 0, 1]) for (const df of [-1, 0, 1]) {
        if (!df && !dr) continue;
        const f = f0 + df, r = r0 + dr;
        if (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
          const s = chess.square(f, r);
          if (!this.board.piece_at(s) && this._mage_at(s) == null) return s;
        }
      }
      for (const s of chess.SQUARES) if (!this.board.piece_at(s) && this._mage_at(s) == null) return s;
      return null;
    }

    _maybe_summon_mage(color) {
      if (this.mage_summoned[color] || this.powerups[color].size < 4) return;
      const ks = this.board.king(color);
      if (ks == null) return;
      const sq = this._empty_square_near(ks);
      if (sq == null) return;
      this.mages[color] = { sq, lives: 3 };
      this.mage_summoned[color] = true;
      this._announce(`${sideName(color)} summons a MAGE!`);
      if (this.on_mage_summoned) { this._cinematic_pending = true; this.on_mage_summoned(color); }
    }

    _click_mage(color) {
      if (this.mage_selected === color) {
        this.mage_selected = null;
        this._cast_mage_spell(color);
        this._mage_end_turn();
      } else this.mage_selected = color;
    }

    _try_move_mage(color, square) {
      const m = this.mages[color];
      if (!m) return false;
      const cf = chess.square_file(m.sq), cr = chess.square_rank(m.sq);
      const tf = chess.square_file(square), tr = chess.square_rank(square);
      if (Math.max(Math.abs(tf - cf), Math.abs(tr - cr)) !== 1) return false;
      if (this.board.piece_at(square) || this._mage_at(square) != null) return false;
      this.mage_selected = null;
      const frm = m.sq;
      m.sq = square;
      this._start_teleport(frm, square);
      this._mage_end_turn();
      return true;
    }

    _mage_end_turn() {
      this.board.push(chess.Move.null());
      this.selected = null;
      this._end_turn();
    }

    _friendly_squares(color, pred) {
      const out = [];
      for (const s of chess.SQUARES) {
        const p = this.board.piece_at(s);
        if (p && p.color === color && (!pred || pred(s, p))) out.push(s);
      }
      return out;
    }
    _value_at(s) { return PIECE_VALUE[this.board.piece_at(s).piece_type] || 0; }

    _mage_fireball() { this.spawn_fire(); }
    _mage_ward(color) {
      const enemy = !color;
      const threatened = this._friendly_squares(color).filter(
        (s) => this.board.attackers(enemy, s).length && !this.shields.has(s));
      const cand = threatened.length ? threatened
        : this._friendly_squares(color).filter((s) => !this.shields.has(s));
      if (cand.length) this.shields.add(maxBy(cand, (s) => this._value_at(s)));
    }
    _mage_smite(color) {
      const cand = this._friendly_squares(!color, (s, p) => p.piece_type !== KING && !this.shields.has(s));
      if (cand.length) this.board.remove_piece_at(maxBy(cand, (s) => this._value_at(s)));
    }
    _mage_bless(color) {
      const cand = this._friendly_squares(color, (s, p) => p.piece_type in UPGRADE);
      if (!cand.length) return;
      const advance = (s) => {
        const p = this.board.piece_at(s);
        if (p.piece_type === PAWN) { const r = chess.square_rank(s); return color ? r : 7 - r; }
        return PIECE_VALUE[p.piece_type] || 0;
      };
      const s = maxBy(cand, advance);
      const p = this.board.piece_at(s);
      this.board.set_piece_at(s, new chess.Piece(UPGRADE[p.piece_type], color));
    }
    _mage_eclipse() { this.night_turns = 2; }
    _mage_deluge() { this.water_turns = 2; }

    _cast_mage_spell(color) {
      const spells = [
        ["Fireball", (c) => this._mage_fireball(c)], ["Ward", (c) => this._mage_ward(c)],
        ["Smite", (c) => this._mage_smite(c)], ["Blessing", (c) => this._mage_bless(c)],
        ["Eclipse", (c) => this._mage_eclipse(c)], ["Deluge", (c) => this._mage_deluge(c)],
      ];
      const enemy = !color;
      const weights = spells.map(([name]) => {
        if (name === "Smite") {
          const cand = this._friendly_squares(enemy, (s, p) => p.piece_type !== KING && !this.shields.has(s));
          const w = cand.reduce((sum, s) => sum + this._value_at(s), 0);
          return Math.max(w * 2, 1);
        }
        if (name === "Ward") {
          const th = this._friendly_squares(color).filter(
            (s) => this.board.attackers(enemy, s).length && !this.shields.has(s));
          return Math.max(th.length * 3, 1);
        }
        if (name === "Blessing") {
          return Math.max(this._friendly_squares(color, (s, p) => p.piece_type in UPGRADE).length * 2, 1);
        }
        if (name === "Deluge") return Math.max(10 - this.board.fullmove_number, 1);
        if (name === "Eclipse") return 4;
        return 3;
      });
      const pool = [];
      spells.forEach((sp, i) => { for (let k = 0; k < Math.max(1, Math.round(weights[i])); k++) pool.push(sp); });
      const [name, fn] = random.choice(pool);
      fn(color);
      this._announce(`${sideName(color)} Mage casts ${name}!`);
      if (this.on_mage_cast) { this._cinematic_pending = true; this.on_mage_cast(color, name); }
    }

    // ---- toolbar actions ----------------------------------------------------
    toggle_history() { this._show_history = !this._show_history; }

    toggle_bazooka() {
      if (this._game_over() || this.board.turn === this.bot_color) return;
      if (!this.bazooka_armed && this.used[this.board.turn].has("bazooka")) {
        this.status_label.text = "Bazooka already fired — only one shot per battle.";
        return;
      }
      this.bazooka_armed = !this.bazooka_armed;
      this._refresh_bazooka_button();
      this._refresh_spell_buttons();
    }

    _refresh_bazooka_button() {
      const b = this.bazooka_button;
      if (!b) return;
      b.text = this.bazooka_armed ? "Bazooka: ARMED" : "Bazooka";
      b.set_base(this.bazooka_armed ? root.PALETTE.BAZOOKA_ARMED : root.PALETTE.BAZOOKA_BASE);
    }

    _refresh_spell_buttons() {
      const used = this.used[this.board.turn];
      if (this.water_button) this.water_button.disabled = used.has("water");
      if (this.night_button) this.night_button.disabled = used.has("night");
      if (this.bazooka_button) this.bazooka_button.disabled = used.has("bazooka") && !this.bazooka_armed;
    }

    fire_mortar(square) {
      this.used[this.board.turn].add("bazooka");
      const [tx, ty] = this.square_center(square);
      this.projectile = { pos: [this.x, ty], target: [tx, ty], sq: square };
    }

    _step_mortar(dt) {
      const p = this.projectile;
      const [px, py] = p.pos, [tx, ty] = p.target;
      const dx = tx - px, dy = ty - py;
      const dist = Math.hypot(dx, dy);
      // Kivy moved the shell this far per 1/60 s tick
      const speed = Math.max(this.square_size * 0.18, 1) * dt * 60;
      if (dist <= speed) {
        this.shields.delete(p.sq);
        this.projectile = null;
        if (this._bot_bazooka_pending) {
          this._bot_bazooka_pending = false;
          Clock.schedule_once(() => this._bot_make_move(), 0.15);
        }
        return;
      }
      p.pos[0] += dx / dist * speed;
      p.pos[1] += dy / dist * speed;
    }

    // ---- capture duel -------------------------------------------------------
    _start_duel(frm, to, cap, move) {
      const atk = this.board.piece_at(frm), dfn = this.board.piece_at(cap);
      const weaponMap = { [ROOK]: "maul", [KNIGHT]: "lance", [BISHOP]: "orbstaff",
        [QUEEN]: "scepter", [KING]: "greatsword", [PAWN]: "lance" };
      const rng = new G.Rng(frm * 100 + cap + 1);
      this.duel = {
        atk_tex: pieceFilename(atk), dfn_tex: dfn ? pieceFilename(dfn) : null,
        frm, to, cap, move, t: 0, atk_color: atk.color,
        captured_king: !!(dfn && dfn.piece_type === KING),
        weapon: weaponMap[atk.piece_type] || "lance",
        glow: atk.color ? [1.0, 0.85, 0.4] : [0.72, 0.42, 1.0],
        frags: Array.from({ length: 10 }, () => [rng.uniform(-1, 1), rng.uniform(0.2, 1.2), rng.uniform(0.3, 1.0)]),
      };
      this.selected = null;
    }

    _step_duel(dt) {
      this.duel.t += dt;
      if (this.duel.t < DUEL_TIME) return;
      const d = this.duel;
      this.duel = null;
      this.board.push(d.move);
      this.shields.delete(d.cap);
      if (this.shields.has(d.frm)) { this.shields.delete(d.frm); this.shields.add(d.to); }
      if (d.captured_king) {
        this.winner = d.atk_color;
        this.selected = null;
        this.update_status();
        this._maybe_announce_winner();
        return;
      }
      const mover = this.board.piece_at(d.to);
      if (mover) {
        const po = SHIELD_ON_CAPTURE[mover.piece_type];
        if (po && this.powerups[mover.color].has(po) && !this.shields.has(d.to)) this.shields.add(d.to);
      }
      this.selected = null;
      this._end_turn();
    }

    _draw_duel() {
      const d = this.duel, sq = this.square_size, p = d.t / DUEL_TIME, g = d.glow;
      const [fcx, fcy] = this.square_center(d.frm);
      const [dcx, dcy] = this.square_center(d.cap);
      const [tcx, tcy] = this.square_center(d.to);
      const mx = (fcx + dcx) / 2, my = (fcy + dcy) / 2;
      if (p < 0.38) {
        const q = p / 0.38;
        const ax = fcx + (mx - fcx) * Math.pow(q, 0.6), ay = fcy + (my - fcy) * Math.pow(q, 0.6);
        const tremble = Math.sin(p * 80) * sq * 0.03 * q;
        if (d.dfn_tex) this._blit_center(d.dfn_tex, dcx + tremble, dcy + tremble, sq);
        this._blit_center(d.atk_tex, ax, ay, sq);
        const swing = Math.PI * 0.5 * (1 - q);
        const wbx = ax + Math.cos(swing) * sq * 0.18;
        const wby = ay + sq * 0.55 + Math.sin(swing) * sq * 0.55;
        G.color(g[0], g[1], g[2], 0.55 + 0.35 * q);
        G.ellipse(ax - sq * 0.55, ay - sq * 0.55, sq * 1.1, sq * 1.1);
        this._draw_weapon(d.weapon, wbx, wby - sq * 0.35, sq * 0.55, g, 1);
      } else if (p < 0.55) {
        const q = (p - 0.38) / 0.17, flash = 1 - q;
        G.color(g[0], g[1], g[2], flash * 0.9);
        G.ellipse(mx - sq * 0.7, my - sq * 0.7, sq * 1.4, sq * 1.4);
        G.color(1, 1, 1, flash * 0.7);
        G.ellipse(mx - sq * 0.4, my - sq * 0.4, sq * 0.8, sq * 0.8);
        this._blit_center(d.atk_tex, mx, my, sq);
        this._draw_weapon(d.weapon, mx + sq * 0.15, my, sq * 0.55, g, flash);
        const off = q * sq * 0.08;
        if (d.dfn_tex) this._blit_center(d.dfn_tex, mx + off, my - off, sq, 1 - q * 0.3, 1);
        G.color(g[0], g[1], g[2], (1 - q) * 0.6);
        G.circle(mx, my, sq * (0.3 + q * 0.7), dp(3));
      } else if (p < 0.82) {
        const q = (p - 0.55) / 0.27;
        this._blit_center(d.atk_tex, mx, my, sq);
        for (const [fdx, fdy, fsz] of d.frags) {
          const dist = q * sq * 1.2;
          const fx = mx + fdx * dist, fy = my + fdy * dist;
          const fsize = sq * fsz * 0.28 * (1 - q * 0.5);
          const falpha = 1 - q * 0.85, spin = q * Math.PI * 2 * fdx;
          G.color(g[0], g[1], g[2], falpha * 0.5);
          G.ellipse(fx - fsize * 0.8, fy - fsize * 0.8, fsize * 1.6, fsize * 1.6);
          G.color(1, 1, 1, falpha * 0.8);
          const hw = fsize * 0.5, corners = [];
          for (const [cx, cy] of [[-hw, -hw], [hw, -hw], [hw, hw], [-hw, hw], [-hw, -hw]]) {
            corners.push(fx + cx * Math.cos(spin) - cy * Math.sin(spin), fy + cx * Math.sin(spin) + cy * Math.cos(spin));
          }
          G.line(corners, dp(1.5));
        }
        G.color(g[0], g[1], g[2], (1 - q) * 0.35);
        G.ellipse(mx - sq * 0.5, my - sq * 0.5, sq, sq);
      } else {
        const q = (p - 0.82) / 0.18;
        this._blit_center(d.atk_tex, mx + (tcx - mx) * q, my + (tcy - my) * q, sq);
        for (const [fdx, fdy, fsz] of d.frags.slice(0, 5)) {
          const fx = mx + fdx * sq * 1.2 + fdx * q * sq * 0.3;
          const fy = my + fdy * sq * 1.2 - q * sq * 0.4;
          const fsize = sq * fsz * 0.14 * (1 - q);
          G.color(g[0], g[1], g[2], (1 - q) * 0.4);
          G.ellipse(fx - fsize, fy - fsize, fsize * 2, fsize * 2);
        }
      }
    }

    // ---- water / night ------------------------------------------------------
    cast_water() {
      if (this._game_over() || this.board.turn === this.bot_color) return;
      if (this.used[this.board.turn].has("water")) {
        this.status_label.text = "Water already spent — the gods will not be silenced twice.";
        return;
      }
      this._do_water();
    }
    _do_water() {
      if (this.used[this.board.turn].has("water")) return;
      this.used[this.board.turn].add("water");
      this.water_turns = 2;
      this.water_sweep = { t: 0 };
      this._refresh_spell_buttons();
      this.update_status();
    }
    _step_water(dt) {
      this.water_sweep.t += dt;
      if (this.water_sweep.t >= WATER_SWEEP_TIME) this.water_sweep = null;
    }

    cast_night() {
      if (this._game_over() || this.board.turn === this.bot_color) return;
      if (this.used[this.board.turn].has("night")) {
        this.status_label.text = "Night already cast — darkness cannot fall twice.";
        return;
      }
      this._do_night();
    }
    _do_night() {
      if (this.used[this.board.turn].has("night")) return;
      this.used[this.board.turn].add("night");
      this.night_turns = 2;
      this._refresh_spell_buttons();
      this.update_status();
    }

    // ---- announcement banner -------------------------------------------------
    _announce(text) {
      this.event = { text };
      this.update_status();
      // each banner clears 1.6 s after it was shown (Kivy scheduled one clear
      // per announcement; the latest one wins the same way here)
      Clock.schedule_once(() => { this.event = null; }, 1.6);
    }

    // ---- bot ------------------------------------------------------------------
    _material(board) {
      let score = 0;
      for (let s = 0; s < 64; s++) {
        const c = board.sq[s];
        if (!c) continue;
        const v = PIECE_VALUE[c & 7];
        score += (c & 8) ? -v : v;
      }
      return score;
    }

    _evaluate(board, magical) {
      let score = this._material(board);
      if (magical) {
        for (const s of this.shields) {
          const p = board.piece_at(s);
          if (p) score += p.color ? SHIELD_BONUS : -SHIELD_BONUS;
        }
        for (const s of CENTER_SQUARES) {
          const p = board.piece_at(s);
          if (p) score += p.color ? CENTER_BONUS : -CENTER_BONUS;
        }
        if (this.mages[WHITE] && this.mages[WHITE].lives > 0) score += 3;
        if (this.mages[BLACK] && this.mages[BLACK].lives > 0) score -= 3;
      }
      return score;
    }

    _ordered_moves(board) {
      const moves = board.legal_moves;
      // captures first (stable, like Python's sorted(..., reverse=True))
      return moves.filter((m) => board.is_capture(m)).concat(moves.filter((m) => !board.is_capture(m)));
    }

    _search(board, depth, alpha, beta, magical) {
      if (depth === 0 || board.is_game_over()) {
        const e = this._evaluate(board, magical);
        return board.turn === WHITE ? e : -e;
      }
      let best = -Infinity;
      for (const mv of this._ordered_moves(board)) {
        board.push(mv);
        best = Math.max(best, -this._search(board, depth - 1, -beta, -alpha, magical));
        board.pop();
        alpha = Math.max(alpha, best);
        if (alpha >= beta) break;
      }
      return best;
    }

    bot_move() {
      if (this.board.turn !== this.bot_color || this._game_over()) return;
      if (this.duel || this.projectile || this.last_stand || this.teleport) {
        Clock.schedule_once(() => this.bot_move(), 0.2);
        return;
      }
      if (this.difficulty === "Hard") {
        this._bot_use_spells();
        const target = this._bot_bazooka_target();
        if (target != null) {
          this._bot_bazooka_pending = true;
          this.fire_mortar(target);
          return;
        }
      }
      this._bot_make_move();
    }

    _bot_make_move() {
      if (this.board.turn !== this.bot_color || this._game_over()) return;
      for (const mv of this.board.legal_moves) {
        const tp = this.board.piece_at(mv.to_square);
        if (tp && tp.piece_type === KING) { this._try_move(mv.from_square, mv.to_square); return; }
      }
      const depth = this.difficulty === "Hard" ? BOT_DEPTH_HARD : BOT_DEPTH_EASY;
      const magical = this.difficulty === "Hard";
      let bestVal = -Infinity, best = [];
      const b = this.board;
      for (const mv of this._ordered_moves(b)) {
        const wasted = b.is_capture(mv) && this.shields.has(mv.to_square);
        b.push(mv);
        let val = -this._search(b, depth - 1, -Infinity, Infinity, magical);
        b.pop();
        if (wasted) val -= 5;
        if (val > bestVal) { bestVal = val; best = [mv]; }
        else if (val === bestVal) best.push(mv);
      }
      if (best.length) {
        const choice = (this.difficulty === "Easy" && random.random() < 0.25)
          ? random.choice(this.board.legal_moves) : random.choice(best);
        this._try_move(choice.from_square, choice.to_square);
      }
    }

    _bot_use_spells() {
      const me = this.bot_color;
      const mat = this._material(this.board);
      const ahead = me === BLACK ? mat : -mat;
      if (!this.used[me].has("water") && ahead >= 3) this._do_water();
      if (!this.used[me].has("night") && this.board.fullmove_number >= 4 && ahead < 6) this._do_night();
    }

    _bot_bazooka_target() {
      if (this.used[this.bot_color].has("bazooka")) return null;
      const enemy = !this.bot_color;
      const em = this.mages[enemy];
      if (em && this.shields.has(em.sq)) return em.sq;
      let bestSq = null, bestVal = 0;
      for (const s of this.shields) {
        const p = this.board.piece_at(s);
        if (p && p.color !== this.bot_color && this.board.attackers(this.bot_color, s).length) {
          const v = PIECE_VALUE[p.piece_type] || 0;
          if (v > bestVal) { bestSq = s; bestVal = v; }
        }
      }
      return bestVal >= 3 ? bestSq : null;
    }

    toggle_difficulty() {
      this.difficulty = this.difficulty === "Hard" ? "Easy" : "Hard";
      this._refresh_difficulty_button();
    }
    _refresh_difficulty_button() {
      if (this.difficulty_button) this.difficulty_button.text = `Bot: ${this.difficulty}`;
    }
    toggle_mode() { this.vs_bot = !this.vs_bot; this.new_game(); }
    _refresh_mode_button() {
      if (this.mode_button) this.mode_button.text = this.vs_bot ? "Mode: Vs Bot" : "Mode: 2 Player";
      if (this.difficulty_button) this.difficulty_button.disabled = !this.vs_bot;
    }

    // ---- game over ------------------------------------------------------------
    _winner_color() {
      if (this.winner != null) return this.winner;
      if (this.board.is_checkmate()) return this.board.turn === WHITE ? BLACK : WHITE;
      return null;
    }
    _game_over() { return this.winner != null || this.board.is_game_over(); }
    _maybe_announce_winner() {
      const w = this._winner_color();
      if (w != null && !this._game_over_fired) {
        this._game_over_fired = true;
        if (this.on_game_over) Clock.schedule_once(() => this.on_game_over(w), 0.5);
      }
    }

    // ---- status line ----------------------------------------------------------
    update_status() {
      const b = this.board;
      let text;
      if (this.winner != null) text = `${HOUSE(this.winner)} win - enemy king captured!`;
      else if (b.is_checkmate()) text = `Checkmate - ${HOUSE(b.turn === WHITE ? BLACK : WHITE)} win!`;
      else if (b.is_stalemate()) text = "Stalemate";
      else if (b.is_insufficient_material()) text = "Draw - insufficient material";
      else {
        if (this._fire_status && this.fire) text = this._fire_status;
        else {
          this._fire_status = null;
          if (b.is_check()) text = b.turn === BLACK ? "The light tightens around your king." : "Darkness closes in.";
          else text = b.turn === WHITE ? "The Solari command." : "The Umbrae move.";
        }
        if (this.water_turns > 0) text += "   The gods fall silent.";
        if (this.night_turns > 0) text += "   The field goes dark.";
      }
      this.status_label.text = text;
    }
  }

  root.Clock = Clock;
  root.ChessBoard = ChessBoard;
  root.BOARD_CONST = { DUEL_TIME, PU_INFO, TUT_PAGES, HOUSE };
  if (typeof module !== "undefined") module.exports = { ChessBoard, Clock };
})(typeof window !== "undefined" ? window : globalThis);
