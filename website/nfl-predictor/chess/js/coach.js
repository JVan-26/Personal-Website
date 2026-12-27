/* First-game coach: a short interactive tutorial played on the real board.
 *
 * Card steps are modal (Next / Skip buttons). Hint steps show a banner and
 * wait for the player to do the thing (pick a piece, make a move), letting
 * taps through to the board. Finishing or skipping remembers it in
 * localStorage so it only runs once; ?tutorial=1 forces it again.
 */
(function (root) {
  "use strict";
  const G = root.G, P = root.PALETTE, chess = root.chess;
  const dp = (v) => G.dp(v);

  const STORE_KEY = "magicalChess.tutorialDone";
  const GOLD = [1, 0.86, 0.35, 1];
  const CARD_FILL = [0.12, 0.14, 0.20, 0.97];
  const FADE = 0.25;

  function seen() {
    try { return root.localStorage && root.localStorage.getItem(STORE_KEY) === "1"; } catch (e) { return false; }
  }
  function markSeen() {
    try { if (root.localStorage) root.localStorage.setItem(STORE_KEY, "1"); } catch (e) { /* private mode */ }
  }

  class Coach {
    /** ui: { spells: [MagicButton...], help: MagicButton } */
    constructor(board, ui) {
      this.board = board;
      this.ui = ui;
      this.step = -1;            // -1 = not running
      this.t = 0;                // time since the current step appeared
      this.pending = false;      // waiting for the intro to finish
      this._pressed = null;
      this._boxes = {};          // hit areas from the last draw
      this.nextBtn = new root.MagicButton(P.NEWGAME_BASE, P.NEWGAME_GLOW, "Next", () => this.next());
      this.skipBtn = new root.MagicButton(P.DIFFICULTY_BASE, P.DIFFICULTY_GLOW, "Skip tutorial", () => this.finish());
      this.STEPS = this._steps();
    }

    static seen() { return seen(); }
    get active() { return this.step >= 0; }

    begin() { this.pending = false; this.step = 0; this.t = 0; }
    next() {
      this.step += 1; this.t = 0;
      if (this.step >= this.STEPS.length) this.finish();
    }
    finish() { this.step = -1; this.pending = false; markSeen(); }

    // ---- the steps ------------------------------------------------------------
    _steps() {
      const b = () => this.board;
      const human = () => b().board.turn !== b().bot_color;
      return [
        {
          kind: "card", title: "Welcome, Commander!", button: "Start",
          body: "You lead the [color=ffd75a][b]Solari[/b][/color] (White) against the Umbrae.\n" +
                "Capture the enemy [b]king[/b] to win.\n\n" +
                "Let's play your first move together.",
        },
        {
          kind: "hint", text: "Tap one of your [b]white pieces[/b] to pick it up.",
          done: () => b().selected != null,
          rings: () => this._movablePieces(),
        },
        {
          kind: "hint", text: "The dots show where it can go. Tap a [b]dot[/b] to move there.",
          done: () => b().board.turn !== chess.WHITE,
          back: () => b().selected == null && b().board.turn === chess.WHITE,
          rings: () => this._targets(),
        },
        {
          kind: "hint", text: "Nice move! Now watch the Umbrae answer...",
          done: () => this._idle() && human(),
          minTime: 0.8,
        },
        {
          kind: "card", title: "Magic Fire",
          body: "After every move, a fire strikes a random square:\n\n" +
                "[color=6fb6ff][b]Blue fire[/b][/color]  puts a [b]shield[/b] on the piece there.\n" +
                "[color=6fdc78][b]Green fire[/b][/color]  [b]upgrades[/b] the piece.\n" +
                "[color=ff7a6a][b]Red fire[/b][/color]  [b]destroys[/b] it, unless it's shielded.\n\n" +
                "Kings are immune to every fire.",
        },
        {
          kind: "card", title: "Shields & Power-Ups",
          body: "Attacking a shielded piece only knocks its shield off. The piece survives.\n\n" +
                "Get [b]2 pawns, knights, bishops or rooks[/b] shielded (or your queen) " +
                "to earn a [color=ffd75a][b]power-up[/b][/color]. It shows as a gold badge on your side of the board.",
        },
        {
          kind: "card", title: "Spells", highlight: () => this.ui.spells,
          body: "These three buttons are your spells. Each one works [b]once per game[/b]:\n\n" +
                "[color=ffa04a][b]Bazooka[/b][/color]  tap it, then tap an enemy shield to blast it off.\n" +
                "[color=6fb6ff][b]Water[/b][/color]  stops the fires for 2 turns.\n" +
                "[color=b48cff][b]Night[/b][/color]  plunges the board into darkness for a few turns.",
        },
        {
          kind: "card", title: "You're Ready!", button: "Play", highlight: () => [this.ui.help],
          body: "Tap [b]Help[/b] any time for the full rulebook.\n\n" +
                "Now go capture that king. Good luck!",
        },
      ];
    }

    _movablePieces() {
      const b = this.board, seen = new Set();
      for (const m of b.board.legal_moves) {
        const p = b.board.piece_at(m.from_square);
        if (p && p.color === b.board.turn) seen.add(m.from_square);
      }
      return [...seen];
    }
    _targets() {
      const b = this.board;
      if (b.selected == null) return [];
      return b.board.legal_moves.filter((m) => m.from_square === b.selected).map((m) => m.to_square);
    }

    /** Nothing animating and nothing waiting to be read. */
    _idle() {
      const b = this.board;
      return !(b.duel || b.projectile || b.teleport || b.last_stand || b.fire || b.fire_death ||
               b.water_sweep || b.event || b.tutorial || b._game_over());
    }

    /** Cards wait for a calm moment on the player's turn. */
    _visible() {
      const s = this.STEPS[this.step];
      if (!s) return false;
      if (s.kind === "card") return this._idle() && this.board.board.turn !== this.board.bot_color;
      return !this.board.tutorial && !this.board._game_over();
    }

    // ---- per frame ------------------------------------------------------------
    update(dt) {
      if (!this.active) return;
      const s = this.STEPS[this.step];
      if (!this._visible()) { if (s.kind === "card") this.t = 0; return; }
      this.t += dt;
      if (s.kind !== "hint") return;
      if (s.back && s.back()) { this.step -= 1; this.t = FADE; return; }
      if (s.done() && this.t >= (s.minTime || 0)) this.next();
    }

    draw() {
      this._boxes = {};
      if (!this.active || !this._visible()) return;
      const s = this.STEPS[this.step];
      const a = Math.min(1, this.t / FADE);
      if (s.kind === "card") this._drawCard(s, a);
      else this._drawHint(s, a);
    }

    _drawRings(squares, a) {
      const b = this.board, sq = b.square_size;
      const pulse = 0.55 + 0.45 * Math.sin(this.t * 5);
      G.color(GOLD[0], GOLD[1], GOLD[2], a * (0.45 + 0.5 * pulse));
      for (const s of squares) {
        const [px, py] = b.square_to_px(s);
        const m = sq * 0.06;
        G.lineRoundedRect(px + m, py + m, sq - 2 * m, sq - 2 * m, sq * 0.22, dp(1.6));
      }
    }

    _drawHint(s, a) {
      if (s.rings) this._drawRings(s.rings(), a);
      const b = this.board;
      const W = G.W, size = dp(17);
      const bw = Math.min(W - dp(16), dp(600));
      const skipW = dp(64);
      const textW = bw - skipW - dp(28);
      const m = G.measure(s.text, { size, markup: true, width: textW });
      const bh = Math.max(dp(48), m.h + dp(20));
      const bx = (W - bw) / 2;
      // sit at the top of the board area, under the status line
      const by = b.y + b.height - bh - dp(6);
      G.color(0, 0, 0, 0.55 * a);
      G.roundedRect(bx + dp(2), by - dp(3), bw, bh, dp(14));
      G.color(CARD_FILL[0], CARD_FILL[1], CARD_FILL[2], 0.94 * a);
      G.roundedRect(bx, by, bw, bh, dp(14));
      G.color(GOLD[0], GOLD[1], GOLD[2], 0.85 * a);
      G.lineRoundedRect(bx, by, bw, bh, dp(14), dp(1.2));
      G.text(s.text, bx + dp(14) + textW / 2, by + bh / 2,
        { size, markup: true, width: textW, color: [0.96, 0.96, 1, 1], alpha: a });
      // a small "Skip" link on the right
      const sx = bx + bw - skipW - dp(8), sy = by + (bh - dp(30)) / 2;
      G.color(1, 1, 1, 0.10 * a);
      G.roundedRect(sx, sy, skipW, dp(30), dp(10));
      G.text("Skip", sx + skipW / 2, sy + dp(15), { size: dp(14), bold: true, color: [0.8, 0.82, 0.9, 1], alpha: a });
      this._boxes.skip = { x: sx, y: sy, w: skipW, h: dp(30) };
    }

    _drawCard(s, a) {
      const b = this.board, W = G.W;
      // dim everything above the toolbar so highlighted buttons stand out
      G.color(0, 0, 0, 0.62 * a);
      G.rect(0, b.y, W, G.H - b.y);
      G.color(0, 0, 0, 0.45 * a);
      G.rect(0, 0, W, b.y);
      const hl = s.highlight ? s.highlight() : [];
      for (const btn of hl) btn.draw();
      if (hl.length) {
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 5);
        G.color(GOLD[0], GOLD[1], GOLD[2], a * (0.5 + 0.5 * pulse));
        for (const btn of hl) {
          G.lineRoundedRect(btn.x - dp(3), btn.y - dp(3), btn.width + dp(6), btn.height + dp(6), dp(18), dp(1.8));
        }
      }

      const cw = Math.min(W * 0.92, dp(480));
      const pad = dp(20);
      const bodyW = cw - 2 * pad;
      const titleSize = dp(24), bodySize = dp(16);
      const titleM = G.measure(s.title, { size: titleSize, bold: true });
      const bodyM = G.measure(s.body, { size: bodySize, markup: true, width: bodyW });
      const btnH = dp(44);
      const ch = pad + titleM.h + dp(14) + bodyM.h + dp(18) + btnH + pad;
      const cx = (W - cw) / 2;
      // centred on the board, but never off the top of the screen
      let cy = b.y + (b.height - ch) / 2;
      cy = Math.min(cy, G.H - ch - dp(6));
      cy = Math.max(cy, dp(4));

      G.alphaMul = a;
      G.color(0, 0, 0, 0.5);
      G.roundedRect(cx + dp(3), cy - dp(4), cw, ch, dp(18));
      G.color(...CARD_FILL);
      G.roundedRect(cx, cy, cw, ch, dp(18));
      G.color(...GOLD);
      G.lineRoundedRect(cx, cy, cw, ch, dp(18), dp(1.6));

      let y = cy + ch - pad;
      G.text(s.title, cx + cw / 2, y - titleM.h / 2, { size: titleSize, bold: true, color: GOLD });
      y -= titleM.h + dp(7);
      G.color(0.45, 0.5, 0.62, 0.8);
      G.rect(cx + pad, y, cw - 2 * pad, Math.max(1, dp(0.8)));
      y -= dp(7);
      G.text(s.body, cx + pad, y - bodyM.h / 2,
        { size: bodySize, markup: true, width: bodyW, halign: "left", color: [0.93, 0.94, 0.98, 1] });

      // step dots, then the buttons
      const nSteps = this.STEPS.length;
      for (let i = 0; i < nSteps; i++) {
        const on = i === this.step;
        G.color(...(on ? GOLD : [0.5, 0.52, 0.6, 0.7]));
        const r = on ? dp(3.5) : dp(2.5);
        const dx = cx + pad + i * dp(12);
        G.ellipse(dx - r + dp(4), cy + pad + btnH / 2 - r, 2 * r, 2 * r);
      }
      const last = this.step === nSteps - 1;
      const nextW = dp(116), skipW = dp(140);
      this.nextBtn.text = s.button || "Next";
      this.nextBtn.x = cx + cw - pad - nextW; this.nextBtn.y = cy + pad;
      this.nextBtn.width = nextW; this.nextBtn.height = btnH;
      this.nextBtn.draw();
      if (!last) {
        this.skipBtn.fontSize = 14;
        this.skipBtn.x = this.nextBtn.x - dp(10) - skipW; this.skipBtn.y = cy + pad;
        this.skipBtn.width = skipW; this.skipBtn.height = btnH;
        this.skipBtn.draw();
      } else {
        this.skipBtn.width = 0;
      }
      G.alphaMul = 1;
      this._boxes.card = { x: cx, y: cy, w: cw, h: ch };
    }

    // ---- input ----------------------------------------------------------------
    /** Returns true when the coach used the touch (it must not reach the game). */
    on_touch_down(x, y) {
      if (!this.active || !this._visible()) return false;
      const s = this.STEPS[this.step];
      if (s.kind === "hint") {
        const k = this._boxes.skip;
        if (k && x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h) { this.finish(); return true; }
        return false;
      }
      if (this.t < FADE) return true;            // ignore taps while it fades in
      for (const btn of [this.nextBtn, this.skipBtn]) {
        if (btn.width > 0 && btn.hit(x, y)) { btn.state = "down"; this._pressed = btn; }
      }
      return true;                               // cards are modal
    }

    on_touch_up(x, y) {
      const btn = this._pressed;
      if (!btn) return false;
      this._pressed = null;
      btn.state = "normal";
      if (btn.hit(x, y)) btn.onRelease();
      return true;
    }
  }

  root.Coach = Coach;
  if (typeof module !== "undefined") module.exports = Coach;
})(typeof window !== "undefined" ? window : globalThis);
