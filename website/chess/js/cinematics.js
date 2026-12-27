/* The intro and victory cinematics — ports of IntroOverlay and VictoryOverlay
 * from KivyChess/main.py. Times, positions and colours match the Kivy version.
 */
(function (root) {
  "use strict";
  const G = root.G, chess = root.chess;
  const dp = (v) => G.dp(v);
  const { clamp, lerp, easeOut, smooth } = G;
  const rad = G.rad;
  const rnd = () => Math.random();
  const runif = (a, b) => a + (b - a) * Math.random();

  const INTRO_STORY =
    "Two [color=ffd23f]wizard-kings[/color] stand across from each other.\n\n" +
    "The board between them is the [color=9fd0ff]battlefield[/color].\n" +
    "Every piece is a soldier. Every move is a command.\n\n" +
    "But watch out: [color=ff8a5c]the gods will disrupt this battle.[/color]\n\n" +
    "[i]The king who falls last wins everything.[/i]";

  const ORIGIN_PANELS = [
    ["Two Kings.",
      "Each rules a kingdom. Each commands an army.\n" +
      "[color=ffd23f]Pawns, knights, bishops, rooks[/color] —\n" +
      "all willing to fall so their king may stand.", 4.5],
    ["One Board.",
      "The battlefield is [color=9fd0ff]eight squares wide[/color].\n" +
      "There is no running. There is no hiding.\n\n" +
      "[color=c79bff][i]Every move matters.[/i][/color]", 5.5],
    ["No Mercy.",
      "When your king is surrounded, the war is over.\n" +
      "Your army is gone. Your kingdom is forfeit.\n\n" +
      "[color=ff8a5c][i]Checkmate.[/i][/color]", 4.5],
    ["The Solari.",
      "[color=cc2200]The White King and his army.[/color]\n" +
      "Their weapon: [color=cc2200]lightning[/color] — fast, blinding, precise.\n" +
      "Their vision: order, light, and rules for everything.\n\n" +
      "[i]A perfect world — if you obey.[/i]", 6.0],
    ["The Umbrae.",
      "[color=c79bff]The Black King and his army.[/color]\n" +
      "Their weapon: [color=c79bff]void orbs[/color] — slow, inevitable, consuming.\n" +
      "Their vision: no rules, no walls, only the shifting dark.\n\n" +
      "[i]Freedom — and the dark that comes with it.[/i]", 6.0],
  ];
  const PROLOGUE_TOTAL = ORIGIN_PANELS.reduce((s, p) => s + p[2], 0);

  class IntroOverlay {
    constructor(opts = {}) {
      this._on_begin = opts.on_begin || null;
      this._is_rematch = !!opts.is_rematch;
      this._t = 0;
      this._exit = null;
      this.done = false;
      this.opacity = 1;
      this._frozen = false;          // after _finish(): tableau holds still
      this._sky = G.img("sky_bg.png");
      this._wizL = G.img("wiz_solari.png");
      this._wizR = G.img("wiz_umbrae.png");
      const rng = new G.Rng(5);
      this._sparks = Array.from({ length: 8 }, () => [rng.uniform(-0.62, 0.62), rng.uniform(-0.5, 0.58), rng.uniform(0, 6.28)]);
      this._prologue_done = false;
      this._prologue_t = 0;
      const arng = new G.Rng(13);
      const lineup = ["R", "N", "B", "Q", "K", "B", "N"];
      this._army_S = lineup.map((l, i) => [i / 6, 0.9 + 0.18 * arng.random(), arng.uniform(0, 0.4), l]);
      this._army_U = lineup.map((l, i) => [i / 6, 0.9 + 0.18 * arng.random(), arng.uniform(0, 0.4), l]);
      this._embers = Array.from({ length: 22 }, () => [rng.random(), rng.random(), rng.uniform(0.4, 1.0), rng.uniform(0, 6.28)]);
      const C = IntroOverlay;
      this._shakes = C.DUEL_SPELLS.map(([st, dur, , kind]) => [st + 0.7 * dur, 3 * C.STAGGER[kind]]);
      this._shakes.push([C.BLOCK, 9], [C.EXPLODE, 16], [C.UMBRA_ARMY, 6], [C.SOLARI_BOLT + 0.15, 8]);
      this.colOpacity = 0;
      this.crests = { realm: { o: 0, cx: 0.5, cy: 1.28 }, sol: { o: 0, cx: -0.15, cy: 0.71 }, umb: { o: 0, cx: 1.15, cy: 0.71 } };
      this.begin = new root.MagicButton(root.PALETTE.BAZOOKA_BASE, root.PALETTE.BAZOOKA_GLOW, "Begin Battle");
      this.begin.fontSize = 22;
      this._pressed = false;
      this.x = this.y = this.width = this.height = 0;
    }

    layout(x, y, w, h) { this.x = x; this.y = y; this.width = w; this.height = h; }
    get top() { return this.y + this.height; }

    // ---- timeline ------------------------------------------------------------
    update(dt) {
      if (this._exit != null) {
        this._exit += dt;
        if (this._exit >= IntroOverlay.EXIT_END) {
          this.done = true;
          if (this._on_begin) this._on_begin();
        }
        return;
      }
      if (this._frozen) return;
      if (!this._prologue_done) {
        this._prologue_t += dt;
        if (this._prologue_t >= PROLOGUE_TOTAL) { this._prologue_done = true; this._prologue_t = 0; }
      } else {
        this._t += dt;
        if (this._t >= IntroOverlay.REVEAL_END) this._finish();
      }
    }

    _finish() {
      this._prologue_done = true;
      this._t = Math.max(this._t, IntroOverlay.REVEAL_END);
      this._frozen = true;
      this.colOpacity = 1;
    }

    _begin() {
      if (this._exit != null) return;
      this._frozen = true;
      this._t = IntroOverlay.REVEAL_END;
      this._exit = 0;
    }

    on_touch_down(x, y) {
      if (this._exit != null) return true;
      if (this._t < IntroOverlay.REVEAL_END) { this._finish(); return true; }
      if (this.begin.hit(x, y)) { this._pressed = true; this.begin.state = "down"; }
      return true;
    }
    on_touch_up(x, y) {
      if (this._pressed) {
        this._pressed = false;
        this.begin.state = "normal";
        if (this.begin.hit(x, y)) this._begin();
      }
      return true;
    }

    draw() {
      if (this.width <= 0 || this.height <= 0) return;
      const prevMul = G.alphaMul;
      G.alphaMul = prevMul * this.opacity;
      if (!this._prologue_done) this._render_prologue();
      else this._render();
      G.alphaMul = prevMul;
    }

    // ---- prologue (five story panels) ------------------------------------------
    _render_prologue() {
      const pt = this._prologue_t, w = this.width, h = this.height;
      const x0 = this.x, y0 = this.y;
      let elapsed = 0, idx = ORIGIN_PANELS.length - 1, local = ORIGIN_PANELS[idx][2];
      for (let i = 0; i < ORIGIN_PANELS.length; i++) {
        const dur = ORIGIN_PANELS[i][2];
        if (pt < elapsed + dur) { idx = i; local = pt - elapsed; break; }
        elapsed += dur;
      }
      const dur = ORIGIN_PANELS[idx][2];
      const fadeIn = Math.min(local / 0.7, 1);
      const fadeOut = Math.max(0, 1 - (local - (dur - 0.7)) / 0.7);
      const alpha = Math.min(fadeIn, fadeOut);

      G.color(0.04, 0.02, 0.08, 1);
      G.rect(x0, y0, w, h);
      const hint = [[0.9, 0.7, 0.1], [0.5, 0.1, 0.8], [0.8, 0.1, 0.1], [1.0, 0.85, 0.3], [0.5, 0.1, 0.9]];
      const hc = hint[Math.min(idx, hint.length - 1)];
      G.color(hc[0], hc[1], hc[2], 0.10 * alpha);
      G.rect(x0, y0, w, h);
      if (idx === 3) this._draw_solari_vision(x0, y0, w, h, local, alpha, pt);
      else if (idx === 4) this._draw_umbrae_vision(x0, y0, w, h, local, alpha, pt);
      G.color(hc[0], hc[1], hc[2], 0.35 * alpha);
      G.line([x0 + w * 0.15, y0 + h * 0.60, x0 + w * 0.85, y0 + h * 0.60], dp(1.2));

      // the panel's title and body text
      const [title, body] = ORIGIN_PANELS[idx];
      const vision = idx >= 3;
      const tcol = idx === 3 ? [0.72, 0.08, 0.04, 1] : idx === 4 ? [0.78, 0.50, 1.0, 1] : [1.0, 0.88, 0.55, 1];
      const bcol = idx === 3 ? [0.18, 0.06, 0.04, 1] : [0.90, 0.88, 0.96, 1];
      G.text(title, x0 + w / 2, y0 + h * (vision ? 0.90 : 0.65), { size: dp(36), bold: true, color: tcol, alpha });
      G.text(body, x0 + w / 2, y0 + h * (vision ? 0.74 : 0.44),
        { size: dp(18), markup: true, color: bcol, width: w * 0.76, alpha });
    }

    _draw_solari_vision(x0, y0, w, h, lt, alpha, pt) {
      G.color(1.0, 0.95, 0.70, alpha * 0.85);
      G.rect(x0, y0 + h * 0.30, w, h * 0.70);
      G.color(1.0, 0.80, 0.30, alpha * 0.60);
      G.rect(x0, y0, w, h * 0.30);
      const sunCx = x0 + w * 0.5, sunCy = y0 + h * 0.78, sunR = w * 0.12;
      const pulse = 0.5 + 0.5 * Math.sin(pt * 3);
      G.color(1.0, 0.98, 0.82, alpha * 0.50);
      G.ellipse(sunCx - sunR * 2.2, sunCy - sunR * 2.2, sunR * 4.4, sunR * 4.4);
      G.color(1.0, 0.95, 0.55, alpha * 0.80);
      G.ellipse(sunCx - sunR * 1.3, sunCy - sunR * 1.3, sunR * 2.6, sunR * 2.6);
      G.color(1.0, 1.0, 0.92, alpha);
      G.ellipse(sunCx - sunR, sunCy - sunR, sunR * 2, sunR * 2);
      for (let ri = 0; ri < 12; ri++) {
        const a = rad(ri * 30);
        G.color(1.0, 0.90, 0.50, alpha * 0.70);
        G.line([sunCx + Math.cos(a) * sunR * 1.25, sunCy + Math.sin(a) * sunR * 1.25,
          sunCx + Math.cos(a) * sunR * (1.9 + 0.15 * pulse), sunCy + Math.sin(a) * sunR * (1.9 + 0.15 * pulse)], dp(2.5));
      }
      G.color(0.95, 0.88, 0.65, alpha);
      G.rect(x0, y0, w, h * 0.22);
      G.color(0.85, 0.76, 0.50, alpha * 0.80);
      G.line([x0, y0 + h * 0.22, x0 + w, y0 + h * 0.22], dp(2));
      const towerCols = [[1.0, 0.92, 0.60], [0.95, 0.85, 0.50], [0.88, 0.78, 0.42]];
      for (let ti = 0; ti < 7; ti++) {
        const tx = x0 + (ti + 0.5) / 7 * w, th = h * (0.28 + (ti % 3) * 0.06), tw = w * 0.055, ty = y0 + h * 0.22;
        const tc = towerCols[ti % 3];
        G.color(tc[0], tc[1], tc[2], alpha * 0.90);
        G.rect(tx - tw / 2, ty, tw, th);
        for (let bi = 0; bi < 4; bi++) {
          G.color(0.70, 0.60, 0.35, alpha * 0.90);
          G.rect(tx - tw / 2 + bi * tw / 3, ty + th, tw / 4.5, tw * 0.35);
        }
        G.color(0.08, 0.06, 0.04, alpha * 0.85);
        G.rect(tx - tw * 0.18, ty + th * 0.45, tw * 0.36, tw * 0.32);
        for (let bi = 0; bi < 3; bi++) {
          const bx = tx - tw * 0.18 + bi * tw * 0.13;
          G.color(0.35, 0.28, 0.18, alpha * 0.95);
          G.line([bx, ty + th * 0.45, bx, ty + th * 0.45 + tw * 0.32], dp(1.2));
        }
        G.color(0.80, 0.70, 0.40, alpha * 0.50);
        G.line([tx, ty, tx, ty + th], dp(1));
      }
      const marchX = ((pt * w * 0.06) % (w * 1.2)) - w * 0.1;
      for (let si = 0; si < 8; si++) {
        const sx = marchX + si * w * 0.13;
        if (sx > x0 - dp(20) && sx < x0 + w + dp(20)) {
          G.color(0.85, 0.75, 0.40, alpha * 0.75);
          G.rect(sx - dp(5), y0 + h * 0.22, dp(10), dp(22));
          G.ellipse(sx - dp(5), y0 + h * 0.22 + dp(22), dp(10), dp(10));
          G.color(1.0, 0.90, 0.50, alpha * 0.65);
          G.line([sx + dp(6), y0 + h * 0.22, sx + dp(6), y0 + h * 0.22 + dp(38)], dp(1.5));
        }
      }
      for (const pp of [0.12, 0.38, 0.62, 0.88]) {
        const px = x0 + pp * w, pw = w * 0.07, ph = h * 0.14, py = y0 + h * 0.22;
        G.color(0.42, 0.36, 0.24, alpha * 0.92);
        G.rect(px - pw / 2, py, pw, ph);
        G.color(0.30, 0.25, 0.16, alpha * 0.92);
        G.rect(px - pw / 2, py + ph, pw, ph * 0.12);
        for (let wi = 0; wi < 3; wi++) {
          const wx = px - pw * 0.28 + wi * pw * 0.28, wy = py + ph * 0.30, ww = pw * 0.18, wh = ph * 0.28;
          G.color(0.08, 0.06, 0.04, alpha * 0.90);
          G.rect(wx, wy, ww, wh);
          for (let bi = 0; bi < 3; bi++) {
            G.color(0.30, 0.26, 0.20, alpha * 0.95);
            G.line([wx + bi * ww / 2.5, wy, wx + bi * ww / 2.5, wy + wh], dp(1.5));
          }
          G.color(0.30, 0.26, 0.20, alpha * 0.95);
          G.line([wx, wy + wh * 0.5, wx + ww, wy + wh * 0.5], dp(1.5));
        }
        G.color(0.60, 0.50, 0.28, alpha * 0.70);
        G.rect(px - pw * 0.22, py + ph * 0.70, pw * 0.44, ph * 0.12);
      }
      G.color(1.0, 0.90, 0.55, alpha * 0.08);
      for (let gi = 0; gi < 10; gi++) { const gx = x0 + gi / 9 * w; G.line([gx, y0, gx, y0 + h], dp(1)); }
      for (let gi = 0; gi < 6; gi++) { const gy = y0 + gi / 5 * h; G.line([x0, gy, x0 + w, gy], dp(1)); }
    }

    _draw_umbrae_vision(x0, y0, w, h, lt, alpha, pt) {
      G.color(0.04 + 0.03 * Math.sin(pt * 0.7), 0.01 + 0.02 * Math.sin(pt * 0.5 + 1), 0.12 + 0.06 * Math.sin(pt * 0.9 + 2), alpha);
      G.rect(x0, y0, w, h);
      const rng = new G.Rng(42);
      const mod1 = (v) => ((v % 1) + 1) % 1;
      for (let oi = 0; oi < 14; oi++) {
        const oxB = rng.random(), oyB = rng.random();
        const spx = rng.uniform(-0.04, 0.04), spy = rng.uniform(-0.03, 0.03);
        const phase = rng.uniform(0, 6.28), sz = rng.uniform(0.04, 0.14);
        const hueT = pt * rng.uniform(0.3, 1.2) + phase;
        const r = 0.45 + 0.35 * Math.sin(hueT), g = 0.10 + 0.10 * Math.sin(hueT + 2.1), b = 0.70 + 0.28 * Math.sin(hueT + 4.2);
        const ox = x0 + mod1(oxB + pt * spx + 0.04 * Math.sin(pt * 1.3 + phase)) * w;
        const oy = y0 + mod1(oyB + pt * spy + 0.04 * Math.cos(pt * 1.1 + phase)) * h;
        const orr = w * sz;
        G.color(r, g, b, alpha * 0.12);
        G.ellipse(ox - orr * 2, oy - orr * 2, orr * 4, orr * 4);
        G.color(0.06, 0.02, 0.12, alpha * 0.92);
        G.ellipse(ox - orr, oy - orr, orr * 2, orr * 2);
        G.color(r, g, b, alpha * 0.55);
        G.circle(ox, oy, orr * (1 + 0.12 * Math.sin(pt * 3.5 + phase)), dp(1.8));
      }
      const rng2 = new G.Rng(7);
      for (let gi = 0; gi < 6; gi++) {
        const gPhase = rng2.uniform(0, 6.28);
        const life = (pt * rng2.uniform(0.4, 0.9) + gPhase) % 3;
        const ga = Math.max(0, Math.sin(life * Math.PI / 3));
        const gx = x0 + rng2.uniform(0.1, 0.9) * w, gy = y0 + rng2.uniform(0.2, 0.8) * h, gs = w * rng2.uniform(0.04, 0.10);
        G.color(0.55 + 0.3 * Math.sin(pt + gi), 0.15 + 0.1 * Math.sin(pt * 1.3 + gi), 0.80 + 0.18 * Math.sin(pt * 0.7 + gi), alpha * ga * 0.45);
        const shape = Math.floor(pt * 0.5 + gi) % 3;
        if (shape === 0) G.line([gx, gy + gs, gx - gs, gy - gs, gx + gs, gy - gs, gx, gy + gs], dp(1.5));
        else if (shape === 1) G.lineRect(gx - gs, gy - gs, gs * 2, gs * 2, dp(1.5));
        else G.circle(gx, gy, gs, dp(1.5));
      }
      for (let ti = 0; ti < 5; ti++) {
        const ph = ti * 1.26 + pt * 0.4, pts = [];
        const tx0 = x0 + (0.1 + ti * 0.18) * w, ty0 = y0 + h * (0.3 + 0.1 * Math.sin(ph));
        for (let si = 0; si < 12; si++) {
          const f = si / 11;
          pts.push(tx0 + f * w * 0.22, ty0 + Math.sin(pt * 2.2 + f * 8 + ti * 2) * h * 0.12);
        }
        G.color(0.55, 0.18, 0.85, alpha * 0.35);
        G.line(pts, dp(1.5));
      }
      const rng3 = new G.Rng(99);
      for (let i = 0; i < 30; i++) {
        const pxB = rng3.random(), pyB = rng3.random(), ph = rng3.uniform(0, 6.28), spd = rng3.uniform(0.02, 0.08);
        const px = x0 + mod1(pxB + pt * spd * Math.cos(ph)) * w;
        const py = y0 + mod1(pyB + pt * spd * Math.sin(ph)) * h;
        const pa = 0.4 + 0.4 * Math.sin(pt * 4 + ph);
        G.color(0.55, 0.22 + 0.2 * Math.sin(pt + ph), 0.90, alpha * pa * 0.60);
        G.ellipse(px - dp(3), py - dp(3), dp(6), dp(6));
      }
    }

    // ---- shared drawing helpers ------------------------------------------------
    _jagged(a, b, segs, jitter) {
      const pts = [a[0], a[1]];
      for (let i = 1; i < segs; i++) {
        const f = i / segs;
        pts.push(lerp(a[0], b[0], f) + runif(-1, 1) * jitter, lerp(a[1], b[1], f) + runif(-1, 1) * jitter);
      }
      pts.push(b[0], b[1]);
      return pts;
    }

    _wizard_aura(cx, cy, r, col, alpha, t, mirror) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      for (const [k, al] of [[1.0, 0.05], [0.72, 0.10], [0.5, 0.16]]) {
        const rr = r * k * (1 + 0.06 * pulse);
        G.color(col[0], col[1], col[2], al * alpha * (0.7 + 0.3 * pulse));
        G.ellipse(cx - rr, cy - rr, 2 * rr, 2 * rr);
      }
      for (const [dx, dy, ph] of this._sparks) {
        const tw = 0.5 + 0.5 * Math.sin(t * 6 + ph);
        const px = cx + mirror * dx * r, py = cy + dy * r, s = dp(2 + 2.4 * tw);
        G.color(col[0], col[1], col[2], alpha * (0.25 + 0.65 * tw));
        G.ellipse(px - s, py - s, 2 * s, 2 * s);
      }
    }

    _streak(a, b, alpha, t) {
      G.color(0.35, 0.6, 1.0, 0.20 * alpha);
      G.line([a[0], a[1], b[0], b[1]], dp(22));
      G.color(0.6, 0.82, 1.0, 0.34 * alpha);
      G.line([a[0], a[1], b[0], b[1]], dp(13));
      const path = this._jagged(a, b, 9, dp(11));
      G.color(0.85, 0.93, 1.0, alpha);
      G.line(path, dp(5));
      G.color(1, 1, 1, alpha);
      G.line(path, dp(2.5));
      for (let fk = 0; fk < 3; fk++) {
        const idx = 2 * (fk + 2);
        if (idx + 1 < path.length) {
          const bx = path[idx], by = path[idx + 1], ang = runif(0, 6.28), L = dp(runif(18, 42));
          const fp = this._jagged([bx, by], [bx + Math.cos(ang) * L, by + Math.sin(ang) * L], 3, dp(6));
          G.color(0.8, 0.9, 1.0, alpha * 0.8);
          G.line(fp, dp(1.6));
        }
      }
      for (let k = 0; k < 5; k++) {
        const f = (t * 1.7 + k / 5) % 1;
        const px = lerp(a[0], b[0], f), py = lerp(a[1], b[1], f), s = dp(3);
        G.color(1, 1, 1, alpha * 0.9);
        G.ellipse(px - s, py - s, 2 * s, 2 * s);
      }
    }

    _orb(pos, r, alpha, t) {
      const [ox, oy] = pos, pulse = 1 + 0.07 * Math.sin(t * 9);
      for (const [k, al] of [[2.4, 0.08], [1.9, 0.14], [1.45, 0.22]]) {
        const rr = r * k * pulse;
        G.color(0.5, 0.18, 0.82, al * alpha);
        G.ellipse(ox - rr, oy - rr, 2 * rr, 2 * rr);
      }
      G.color(0.45, 0.16, 0.66, alpha);
      G.ellipse(ox - r, oy - r, 2 * r, 2 * r);
      G.color(0.07, 0.02, 0.15, alpha);
      const core = r * 0.62;
      G.ellipse(ox - core, oy - core, 2 * core, 2 * core);
      G.color(0.72, 0.36, 0.96, alpha);
      G.circle(ox, oy, r * pulse, dp(2.5));
      for (let i = 0; i < 6; i++) {
        const a0 = runif(0, 6.28), r2 = r * runif(1.35, 1.9);
        const p = this._jagged([ox + Math.cos(a0) * r, oy + Math.sin(a0) * r], [ox + Math.cos(a0) * r2, oy + Math.sin(a0) * r2], 3, dp(5));
        G.color(0.82, 0.5, 1.0, alpha * runif(0.4, 1.0));
        G.line(p, dp(1.6));
      }
      for (let k = 0; k < 7; k++) {
        const ang = k * 0.9 + t * 2;
        const dd = r * (2.2 - ((t * 1.2 + k / 7) % 1) * 1.4);
        const px = ox + Math.cos(ang) * dd, py = oy + Math.sin(ang) * dd, s = dp(2.2);
        G.color(0.78, 0.46, 1.0, alpha * 0.8);
        G.ellipse(px - s, py - s, 2 * s, 2 * s);
      }
    }

    _draw_staff(grip, tip, tipcol, alpha, t) {
      G.color(0.32, 0.22, 0.14, alpha);
      G.line([grip[0], grip[1], tip[0], tip[1]], dp(5));
      const pulse = 0.6 + 0.4 * Math.sin(t * 12), gr = dp(8 + 6 * pulse);
      G.color(tipcol[0], tipcol[1], tipcol[2], 0.5 * alpha);
      G.ellipse(tip[0] - gr, tip[1] - gr, 2 * gr, 2 * gr);
      const cr = dp(5);
      G.color(Math.min(tipcol[0] + 0.3, 1), Math.min(tipcol[1] + 0.3, 1), Math.min(tipcol[2] + 0.3, 1), alpha);
      G.ellipse(tip[0] - cr, tip[1] - cr, 2 * cr, 2 * cr);
    }

    _staff_gesture(kind, rest, over, aim, low, p) {
      if (kind === "bolt") {
        if (p < 0.45) return [lerp(rest, over, smooth(p / 0.45)), 1];
        const tp = clamp((p - 0.45) / 0.22);
        return [lerp(over, aim, smooth(tp)), 1 + 0.3 * tp];
      }
      if (kind === "comet") {
        if (p < 0.5) return [lerp(rest, over, smooth(p / 0.5)), 1];
        return [lerp(over, aim, smooth(clamp((p - 0.5) / 0.28))), 1];
      }
      if (kind === "spears") {
        if (p < 0.62) return [rest + (aim < rest ? -1 : 1) * 720 * (p / 0.62), 1];
        const tp = clamp((p - 0.62) / 0.22);
        return [lerp(rest, aim, tp), 1 + 0.25 * tp];
      }
      if (kind === "voidorb") {
        if (p < 0.45) return [lerp(rest, low, smooth(p / 0.45)), 1];
        const tp = clamp((p - 0.45) / 0.28);
        return [lerp(low, aim, smooth(tp)), 1 + 0.15 * tp];
      }
      if (kind === "tendrils") return [rest + Math.sin(p * 6.28 * 1.5) * 42, 1];
      if (kind === "swarm") {
        if (p < 0.6) return [rest + Math.sin(p * 64) * 13, 1];
        const tp = clamp((p - 0.6) / 0.25);
        return [lerp(rest, aim, tp), 1 + 0.2 * tp];
      }
      return [rest, 1];
    }

    _staff_pose(side, t) {
      const C = IntroOverlay;
      const [rest, over, aim, low] = side === "S" ? [72, 90, 8, -35] : [108, 90, 172, 215];
      if (side === "S" && t >= C.SOLARI_BOLT) {
        return [lerp(aim, over, smooth(clamp((t - C.SOLARI_BOLT) / 0.3))), 1];
      }
      if (side === "S" && t >= C.SOLARI_FIRE) {
        if (t < C.SOLARI_FIRE + 0.16) return [lerp(rest, over, smooth(clamp((t - C.SOLARI_FIRE) / 0.16))), 1];
        const fp = clamp((t - C.SOLARI_FIRE - 0.16) / 0.3);
        return [lerp(over, aim, smooth(fp)), 1 + 0.3 * fp];
      }
      if (side === "U" && t >= C.SOLARI_FIRE) {
        if (t < C.UMBRAE_FIRE) return [lerp(rest, over, smooth(clamp((t - C.SOLARI_FIRE) / 0.5))), 1];
        const fp = clamp((t - C.UMBRAE_FIRE) / 0.4);
        return [lerp(over, aim, smooth(fp)), 1 + 0.3 * fp];
      }
      for (const [st, dur, caster, kind] of C.DUEL_SPELLS) {
        if (caster === side && st <= t && t <= st + dur) return this._staff_gesture(kind, rest, over, aim, low, (t - st) / dur);
      }
      return [rest, 1];
    }

    _draw_weapon(kind, bx, baseY, h, glow, alpha) {
      root.ChessBoard.prototype._draw_weapon.call(null, kind, bx, baseY, h, glow, alpha);
    }

    _draw_army(side, x0, yb, w, shH, rise, salute = 0, crumble = 0) {
      const region = side === "S" ? [0.05, 0.45] : [0.55, 0.95];
      const army = side === "S" ? this._army_S : this._army_U;
      const prefix = side === "S" ? "W" : "B";
      const glow = side === "S" ? [1.0, 0.85, 0.4] : [0.72, 0.42, 1.0];
      const kinds = { R: "maul", N: "lance", B: "orbstaff", Q: "scepter", K: "greatsword" };
      const weapons = [];
      for (const [xf, szf, stag, letter] of army) {
        const r = clamp((rise - stag) / 0.6);
        const a = Math.min(1, r * 1.6) * (1 - crumble);
        if (a <= 0.01) continue;
        const sx = x0 + lerp(region[0], region[1], xf) * w;
        const box = shH * 0.30 * szf;
        const feet = yb + shH * 0.02 - box * (1 - r) - box * 0.4 * crumble;
        const tex = G.img(prefix + letter + ".png");
        if (!tex) continue;
        const scale = Math.min(box / tex.width, box / tex.height);
        const pw = tex.width * scale, ph = tex.height * scale;
        G.color(1, 1, 1, a);
        G.image(tex, sx - pw / 2, feet, pw, ph);
        if (crumble > 0) {
          for (let m = 0; m < 3; m++) {
            const mx = sx + (m - 1) * box * 0.22, my = feet + box * (0.2 + 0.6 * crumble) + box * 0.25 * m;
            G.color(glow[0] * 0.6, glow[1] * 0.5, glow[2] * 0.6, a);
            G.ellipse(mx - dp(2), my - dp(2), dp(4), dp(4));
          }
        }
        weapons.push([kinds[letter] || "orbstaff", sx + pw * 0.22, feet + box * 0.25 * salute, box * 1.05, a]);
      }
      for (const [wk, bx, feet, h, a] of weapons) this._draw_weapon(wk, bx, feet, h, glow, a);
    }

    _draw_barrier(cx, cy, r, alpha, flare) {
      for (const [k, al] of [[1.18, 0.22], [1.0, 0.45], [0.84, 0.8]]) {
        G.color(0.55, 0.22, 0.92, al * alpha);
        G.circle(cx, cy, r * k, dp(3), 210, 330);
      }
      if (flare > 0) {
        G.color(0.88, 0.65, 1.0, flare * alpha);
        G.circle(cx, cy, r, dp(4 + 4 * flare), 205, 335);
      }
    }

    _draw_spell(kind, side, origin, target, p, alpha) {
      const travel = Math.min(p / 0.7, 1), impact = clamp((p - 0.7) / 0.3);
      const px = lerp(origin[0], target[0], travel), py = lerp(origin[1], target[1], travel);
      const perp = Math.atan2(target[1] - origin[1], target[0] - origin[0]) + Math.PI / 2;
      if (kind === "bolt") {
        const path = this._jagged(origin, [px, py], 9, dp(12));
        G.color(0.5, 0.7, 1.0, 0.35 * alpha); G.line(path, dp(11));
        G.color(0.9, 0.95, 1.0, alpha); G.line(path, dp(4));
        G.color(1, 1, 1, alpha); G.line(path, dp(2));
      } else if (kind === "comet") {
        const arc = Math.sin(travel * Math.PI) * dp(70), hx = px, hy = py + arc;
        for (let k = 0; k < 7; k++) {
          const tk = Math.max(travel - k * 0.05, 0);
          const tx = lerp(origin[0], target[0], tk), ty = lerp(origin[1], target[1], tk) + Math.sin(tk * Math.PI) * dp(70);
          const rr = dp(14) - k * 1.5;
          if (rr > 0) { G.color(1.0, 0.55 - 0.05 * k, 0.12, alpha * (0.55 - k * 0.07)); G.ellipse(tx - rr, ty - rr, 2 * rr, 2 * rr); }
        }
        const r = dp(15);
        G.color(1.0, 0.6, 0.15, 0.45 * alpha); G.ellipse(hx - r * 1.8, hy - r * 1.8, r * 3.6, r * 3.6);
        G.color(1.0, 0.82, 0.3, alpha); G.ellipse(hx - r, hy - r, 2 * r, 2 * r);
        G.color(1.0, 0.98, 0.85, alpha); G.ellipse(hx - r * 0.5, hy - r * 0.5, r, r);
      } else if (kind === "spears") {
        for (let i = 0; i < 5; i++) {
          const off = (i - 2) / 4 * dp(80);
          const tx = target[0] + Math.cos(perp) * off, ty = target[1] + Math.sin(perp) * off;
          const ex = lerp(origin[0], tx, travel), ey = lerp(origin[1], ty, travel);
          G.color(0.7, 0.88, 1.0, 0.5 * alpha); G.line([origin[0], origin[1], ex, ey], dp(4));
          G.color(1, 1, 1, alpha); G.line([origin[0], origin[1], ex, ey], dp(1.6));
          G.ellipse(ex - dp(4), ey - dp(4), dp(8), dp(8));
        }
      } else if (kind === "voidorb") {
        const r = dp(20);
        G.color(0.5, 0.2, 0.85, 0.4 * alpha); G.ellipse(px - r * 1.9, py - r * 1.9, r * 3.8, r * 3.8);
        G.color(0.09, 0.03, 0.17, alpha); G.ellipse(px - r, py - r, 2 * r, 2 * r);
        G.color(0.65, 0.32, 0.95, alpha); G.circle(px, py, r * (1 + 0.08 * Math.sin(p * 10)), dp(2.5));
      } else if (kind === "tendrils") {
        for (let j = 0; j < 3; j++) {
          const pts = [];
          for (let i = 0; i < 11; i++) {
            const f = i / 10;
            const bx = lerp(origin[0], px, f), by = lerp(origin[1], py, f);
            const amp = dp(14) * Math.sin(f * 6.28 + j * 2 + p * 10) * (0.4 + 0.6 * f);
            pts.push(bx + Math.cos(perp) * amp, by + Math.sin(perp) * amp);
          }
          G.color(0.5, 0.18, 0.78, alpha * 0.9); G.line(pts, dp(3));
        }
      } else if (kind === "swarm") {
        for (let i = 0; i < 12; i++) {
          const tk = clamp(travel - (i % 4) * 0.05 + 0.08);
          let bx = lerp(origin[0], target[0], tk), by = lerp(origin[1], target[1], tk);
          const wob = Math.sin(p * 11 + i) * dp(22) * (1 - tk);
          bx += Math.cos(perp) * wob; by += Math.sin(perp) * wob;
          G.color(0.10, 0.03, 0.20, alpha); G.ellipse(bx - dp(4), by - dp(4), dp(8), dp(8));
          G.color(0.58, 0.28, 0.88, alpha * 0.85); G.ellipse(bx - dp(2), by - dp(2), dp(4), dp(4));
        }
      }

      if (impact > 0) {
        const [tx, ty] = target, fa = alpha * Math.max(0, 1 - impact * 1.1);
        if (kind === "bolt") {
          G.color(1.0, 0.98, 0.7, fa);
          for (let a = 0; a < 360; a += 30) {
            const ra = rad(a), L = dp(8) + dp(38) * impact, pts = [tx, ty];
            let cx2 = tx, cy2 = ty;
            for (let seg = 0; seg < 3; seg++) {
              const jra = ra + rad((-15 + seg * 15) * Math.pow(-1, seg));
              cx2 += Math.cos(jra) * L / 3; cy2 += Math.sin(jra) * L / 3;
              pts.push(cx2, cy2);
            }
            G.line(pts, dp(1.5));
          }
          G.color(1.0, 1.0, 0.5, fa * 0.6);
          const er = dp(12) * impact; G.ellipse(tx - er, ty - er, 2 * er, 2 * er);
        } else if (kind === "comet") {
          G.color(1.0, 0.6, 0.2, fa);
          const cr = dp(6) + dp(28) * impact; G.circle(tx, ty, cr, dp(3));
          G.color(1.0, 0.85, 0.3, fa * 0.5);
          const cr2 = cr * 0.55; G.ellipse(tx - cr2, ty - cr2, 2 * cr2, 2 * cr2);
          const rng2 = new G.Rng(42);
          for (let i = 0; i < 14; i++) {
            const ea = rng2.uniform(0, 6.28), ed = dp(5) + dp(40) * impact * rng2.uniform(0.3, 1.0);
            const ex = tx + Math.cos(ea) * ed, ey = ty + Math.sin(ea) * ed;
            G.color(1.0, rng2.uniform(0.3, 0.7), 0.1, fa * rng2.uniform(0.5, 1.0));
            const es = dp(2 + 4 * (1 - impact)); G.ellipse(ex - es, ey - es, 2 * es, 2 * es);
          }
        } else if (kind === "spears") {
          G.color(1.0, 0.95, 0.8, fa);
          for (let a = 0; a < 360; a += 20) {
            const ra = rad(a), L = dp(12) + dp(32) * impact, off = rad(12);
            G.line([tx + Math.cos(ra + off) * dp(5), ty + Math.sin(ra + off) * dp(5), tx + Math.cos(ra) * L, ty + Math.sin(ra) * L], dp(2));
          }
          G.color(1.0, 0.9, 0.5, fa * 0.5);
          const sr = dp(10) * impact; G.ellipse(tx - sr, ty - sr, 2 * sr, 2 * sr);
        } else if (kind === "voidorb") {
          for (let i = 0; i < 3; i++) {
            const ri = (1 - impact) * (dp(8) + dp(20) * i);
            if (ri < dp(2)) continue;
            G.color(0.5, 0.0, 0.9, fa * (0.5 + 0.5 * i / 3)); G.circle(tx, ty, ri, dp(2));
          }
          G.color(0.2, 0.0, 0.5, fa);
          const vr = dp(14) * impact; G.ellipse(tx - vr, ty - vr, 2 * vr, 2 * vr);
          G.color(0, 0, 0, fa * 0.8);
          const c3 = dp(7) * impact; G.ellipse(tx - c3, ty - c3, 2 * c3, 2 * c3);
        } else if (kind === "tendrils") {
          G.color(0.7, 0.3, 1.0, fa);
          for (let i = 0; i < 8; i++) {
            const sa0 = rad(i * 45), ea0 = sa0 + rad(90) * impact, pts = [];
            for (let s = 0; s <= 8; s++) {
              const sa = lerp(sa0, ea0, s / 8), r3 = dp(4) + dp(20) * (s / 8) * impact;
              pts.push(tx + Math.cos(sa) * r3, ty + Math.sin(sa) * r3);
            }
            G.line(pts, dp(2));
          }
        } else if (kind === "swarm") {
          const rng3 = new G.Rng(99);
          for (let i = 0; i < 16; i++) {
            const ea = rng3.uniform(0, 6.28), ed = dp(6) + dp(36) * impact * rng3.uniform(0.2, 1.0);
            const ex = tx + Math.cos(ea) * ed, ey = ty + Math.sin(ea) * ed;
            G.color(0.6, 0.2, 1.0, fa * rng3.uniform(0.4, 0.9));
            const ss = dp(2 + 5 * (1 - impact)); G.ellipse(ex - ss, ey - ss, 2 * ss, 2 * ss);
          }
          G.color(0.4, 0.1, 0.8, fa * 0.4); G.circle(tx, ty, dp(20) * impact, dp(1.5));
        }
      }
    }

    // ---- the duel, reveal and exit ------------------------------------------------
    _render() {
      const C = IntroOverlay;
      const w = this.width, h = this.height, t = this._t;
      let x0 = this.x, y0 = this.y;
      let shk = 0;
      for (const [et, amp] of this._shakes) if (et <= t && t < et + 0.3) shk = Math.max(shk, dp(amp) * (1 - (t - et) / 0.3));
      x0 += shk * Math.sin(t * 53);
      y0 += shk * Math.sin(t * 61 + 1.1);
      // wizard/army size: half the height, as in Kivy; capped by the width so
      // tall phone screens keep the 4:3 proportions (no change at 4:3 or wider)
      const shH = Math.min(0.5 * h, 0.375 * w), shW = shH * (360 / 520), yb = y0 + 0.05 * h;
      const ep = easeOut(clamp(t / C.ENTER_END));
      const xL = lerp(x0 - shW, x0 + 0.17 * w - shW / 2, ep);
      const xR = lerp(x0 + w, x0 + 0.83 * w - shW / 2, ep);
      const wa = 1 - smooth(clamp((t - C.REVEAL_START) / (C.REVEAL_END - C.REVEAL_START)));
      const bp = clamp((t - C.EXPLODE) / (C.BLAST_END - C.EXPLODE));
      let sLx = 0, sLy = 0, sRx = 0, sRy = 0;
      for (const [st, dur, caster, kind] of C.DUEL_SPELLS) {
        if (st <= t && t <= st + dur && (t - st) / dur > 0.7) {
          const imp = ((t - st) / dur - 0.7) / 0.3, env = (1 - imp) * C.STAGGER[kind];
          const knock = dp(10) * env, shx = dp(3.5) * env * Math.sin(imp * 34), shy = dp(3.0) * env * Math.sin(imp * 44 + 1.3);
          if (caster === "S") { sRx += knock + shx; sRy += shy; } else { sLx += -knock + shx; sLy += shy; }
        }
      }
      if (C.BLOCK <= t && t < C.BLOCK + 0.5) {
        const rec = 1 - (t - C.BLOCK) / 0.5;
        sLx += -dp(16) * rec;
        sLy += dp(5) * rec * Math.sin((t - C.BLOCK) * 32);
      }
      const xLd = xL + sLx, yLd = yb + sLy, xRd = xR + sRx, yRd = yb + sRy;
      const gripL = [xLd + shW * 0.86, yLd + shH * 0.56], gripR = [xRd + shW * 0.14, yRd + shH * 0.56];
      const staffLen = shH * 0.5;
      const [angL, reachL] = this._staff_pose("S", t), [angR, reachR] = this._staff_pose("U", t);
      const tipL = [gripL[0] + Math.cos(rad(angL)) * staffLen * reachL, gripL[1] + Math.sin(rad(angL)) * staffLen * reachL];
      const tipR = [gripR[0] + Math.cos(rad(angR)) * staffLen * reachR, gripR[1] + Math.sin(rad(angR)) * staffLen * reachR];
      const solChest = [xL + shW * 0.5, yb + shH * 0.58], umbChest = [xR + shW * 0.5, yb + shH * 0.58];
      const coll = [x0 + 0.5 * w, y0 + 0.52 * h];

      // sky, cover-fit and slightly over-scaled so the shake shows no edge
      const tex = this._sky;
      if (tex) {
        const sc = Math.max(w / tex.width, h / tex.height) * 1.06;
        G.color(1, 1, 1, 1);
        G.image(tex, x0 + (w - tex.width * sc) / 2, y0 + (h - tex.height * sc) / 2, tex.width * sc, tex.height * sc);
      }
      for (const [ex, ey, b, ph] of this._embers) {
        const yy = (ey + t * 0.018 * (0.6 + b)) % 1;
        const px = x0 + (ex + 0.012 * Math.sin(t * 0.6 + ph)) * w, py = y0 + yy * h, es = dp(1.4 + 2.2 * b);
        G.color(1.0, 0.5 + 0.3 * b, 0.15, 0.12 + 0.22 * b);
        G.ellipse(px - es, py - es, 2 * es, 2 * es);
      }
      if (t >= C.UMBRA_ARMY) this._draw_army("U", x0, yb, w, shH, clamp((t - C.UMBRA_ARMY) / 0.9), clamp((t - C.UMBRA_ARMY - 0.9) / 0.35));
      if (t >= C.SOLARI_ARMY) this._draw_army("S", x0, yb, w, shH, clamp((t - C.SOLARI_ARMY) / 0.9), clamp((t - C.SOLARI_ARMY - 0.9) / 0.35));
      if (wa > 0.01) {
        this._wizard_aura(xLd + shW / 2, yLd + shH * 0.5, shW * 0.85, [1.0, 0.9, 0.55], wa, t, 1);
        this._wizard_aura(xRd + shW / 2, yRd + shH * 0.5, shW * 0.85, [0.62, 0.36, 0.98], wa, t, -1);
        G.color(1, 1, 1, wa);
        G.image(this._wizL, xLd, yLd, shW, shH);
        G.image(this._wizR, xRd, yRd, shW, shH);
        this._draw_staff(gripL, tipL, [1.0, 0.85, 0.4], wa, t);
        this._draw_staff(gripR, tipR, [0.72, 0.42, 1.0], wa, t);
        for (const [st, dur, caster, kind] of C.DUEL_SPELLS) {
          if (st <= t && t <= st + dur) {
            const p = (t - st) / dur;
            if (caster === "S") this._draw_spell(kind, "S", tipL, umbChest, p, wa);
            else this._draw_spell(kind, "U", tipR, solChest, p, wa);
          }
        }
      }
      // finale: Solari strikes from above, Umbrae's barrier holds
      const umbCx = xR + shW * 0.5, umbCy = yb + shH * 0.55, barrierR = shW * 0.55;
      const impactPt = [umbCx - barrierR, umbCy];
      const solCx = xL + shW * 0.5, skyTop = [solCx, y0 + h], chargePt = [solCx, yb + shH * 0.95];
      const tCharged = C.SOLARI_FIRE + 0.16, rayHit = C.SOLARI_FIRE + 0.36;
      let barP = 0, strain = 0;
      if (t >= C.SOLARI_FIRE) {
        if (t < C.SOLARI_FIRE + 0.3) barP = clamp((t - C.SOLARI_FIRE) / 0.3);
        else if (t < C.BLOCK + 0.18) { barP = 1; strain = rayHit <= t && t < C.BLOCK ? 1 : 0; }
        else barP = Math.max(0, 1 - (t - C.BLOCK - 0.18) / (C.UMBRAE_FIRE + 0.3 - C.BLOCK - 0.18));
      }
      if (C.SOLARI_FIRE <= t && t < C.BLOCK && wa > 0.01) {
        if (t < tCharged) {
          const dd = clamp((t - C.SOLARI_FIRE) / (tCharged - C.SOLARI_FIRE));
          this._streak(skyTop, [skyTop[0], lerp(skyTop[1], chargePt[1], dd)], wa, t);
        } else if (t < rayHit) {
          const cc = clamp((t - tCharged) / (rayHit - tCharged));
          this._streak(chargePt, [lerp(chargePt[0], impactPt[0], cc), lerp(chargePt[1], impactPt[1], cc)], wa, t);
        } else {
          this._streak(chargePt, impactPt, wa, t);
          for (let a = 0; a < 360; a += 50) {
            const ra = rad(a + t * 120), L = dp(6) + dp(18) * (0.5 + 0.5 * Math.sin(t * 30));
            G.color(0.9, 0.85, 1.0, wa * 0.8);
            G.line([impactPt[0], impactPt[1], impactPt[0] + Math.cos(ra) * L, impactPt[1] + Math.sin(ra) * L], dp(2));
          }
        }
      }
      const stress = strain ? clamp((t - rayHit) / Math.max(0.01, C.BLOCK - rayHit)) : 0;
      let flare = strain ? 0.35 + 0.25 * (0.5 + 0.5 * Math.sin(t * 26)) : 0;
      flare = Math.max(flare, 1 - Math.abs(t - rayHit) / 0.15, 1 - Math.abs(t - C.BLOCK) / 0.15);
      if (barP > 0.01 && wa > 0.01) {
        const wob = 1 - (0.05 + 0.10 * stress) * (0.5 + 0.5 * Math.sin(t * 22));
        const push = dp(8) * stress * (0.5 + 0.5 * Math.sin(t * 18));
        this._draw_barrier(umbCx + push, umbCy, barrierR * wob, barP * wa, flare);
        if (strain && t < C.BLOCK) {
          for (let i = 0; i < Math.floor(2 + 5 * stress); i++) {
            const ang = runif(1.7, 4.6), ln = barrierR * runif(0.3, 0.85);
            const crk = this._jagged(impactPt, [impactPt[0] + Math.cos(ang) * ln, impactPt[1] + Math.sin(ang) * ln], 4, dp(5));
            G.color(0.95, 0.85, 1.0, (0.35 + 0.5 * stress) * wa);
            G.line(crk, dp(1.6));
          }
        }
      }
      if (C.UMBRAE_FIRE <= t && t < C.EXPLODE + 0.1 && wa > 0.01) {
        const up = clamp((t - C.UMBRAE_FIRE) / (C.EXPLODE - C.UMBRAE_FIRE));
        this._orb([lerp(tipR[0], coll[0], up), lerp(tipR[1], coll[1], up)], 0.05 * w, wa, t);
      }
      if (t >= C.EXPLODE && bp < 1) {
        const ba = 1 - bp, [cx2, cy2] = coll;
        const sf = Math.max(0, 1 - bp * 2);
        if (sf > 0) { G.color(1, 1, 1, 0.95 * sf); G.rect(this.x - dp(20), this.y - dp(20), w + dp(40), h + dp(40)); }
        const rf = lerp(0.03 * w, 0.5 * w, bp);
        G.color(1.0, 0.97, 1.0, ba); G.ellipse(cx2 - rf, cy2 - rf, 2 * rf, 2 * rf);
        for (const ph of [0, 0.22, 0.45]) {
          const rb = bp + ph;
          if (rb < 1) { G.color(0.85, 0.65, 1.0, (1 - rb) * ba); G.circle(cx2, cy2, lerp(0.05 * w, 0.66 * w, rb), dp(3)); }
        }
        for (let ang = 0; ang < 360; ang += 18) {
          const ra = rad(ang), L = lerp(0.05 * w, 0.4 * w, bp);
          G.color(1.0, 0.95, 1.0, ba * 0.55);
          G.line([cx2, cy2, cx2 + Math.cos(ra) * L, cy2 + Math.sin(ra) * L], dp(2));
        }
        for (let k = 0; k < 16; k++) {
          const ra = k * 0.45 + 0.3, dist = lerp(0.05 * w, 0.5 * w, bp);
          const px = cx2 + Math.cos(ra) * dist, py = cy2 + Math.sin(ra) * dist, s = dp(1 + 3 * ba);
          G.color(1, 0.9, 1.0, ba); G.ellipse(px - s, py - s, 2 * s, 2 * s);
        }
      }
      if (C.SOLARI_BOLT <= t && t < C.SOLARI_ARMY + 0.5 && wa > 0.01) {
        const bx = x0 + 0.25 * w;
        const strike = this._jagged([bx, y0 + h], [bx, yb + shH * 0.05], 10, dp(16));
        const fl = Math.max(0, 1 - Math.abs(t - (C.SOLARI_BOLT + 0.15)) / 0.18);
        G.color(0.6, 0.8, 1.0, 0.4 + 0.5 * fl); G.line(strike, dp(10));
        G.color(1, 1, 1, 0.7 + 0.3 * fl); G.line(strike, dp(4));
        if (fl > 0) {
          const r = shW * (0.4 + 0.9 * fl);
          G.color(0.85, 0.92, 1.0, fl * 0.7); G.ellipse(bx - r, yb - r * 0.4, 2 * r, r * 0.8);
        }
      }
      const sw = clamp((t - C.REVEAL_START) / 0.7);
      if (sw > 0 && sw < 1) {
        const cx2 = x0 + 0.5 * w, cy2 = y0 + 0.5 * h;
        for (const ph of [0, 0.28]) {
          const rb = sw + ph;
          if (rb < 1) { G.color(1.0, 0.92, 0.6, (1 - rb) * 0.7); G.circle(cx2, cy2, lerp(0.05, 0.72, rb) * w, dp(3)); }
        }
        G.color(1, 1, 1, (1 - sw) * 0.45);
        G.rect(this.x - dp(20), this.y - dp(20), w + dp(40), h + dp(40));
      }
      const barf = smooth(clamp(t / 0.6)) * (1 - smooth(clamp((t - C.REVEAL_START) / (C.REVEAL_END - C.REVEAL_START))));
      const bh = this.height * 0.07 * barf;
      if (bh > 0.5) {
        G.color(0, 0, 0, 1);
        G.rect(this.x, this.top - bh, this.width, bh);
        G.rect(this.x, this.y, this.width, bh);
      }

      // Begin-Battle exit: a bishop strikes the realm crest, it becomes the orb
      if (this._exit != null) {
        const xt = this._exit;
        const crx = this.x + 0.5 * w, cry = this.y + 0.85 * h;
        const bbx = x0 + lerp(0.55, 0.95, 2 / 6) * w, bby = yb + shH * 0.20;
        if (xt < C.EXIT_STREAK) {
          const sp = xt / C.EXIT_STREAK;
          const path = this._jagged([bbx, bby], [lerp(bbx, crx, sp), lerp(bby, cry, sp)], 8, dp(9));
          G.color(0.5, 0.2, 0.85, 0.4); G.line(path, dp(10));
          G.color(0.72, 0.42, 1.0, 1); G.line(path, dp(3));
        } else if (xt < C.EXIT_PULSE) {
          const pl = 0.5 + 0.5 * Math.sin((xt - C.EXIT_STREAK) * 34);
          G.color(0.72, 0.42, 1.0, 0.55 * pl); G.circle(crx, cry, dp(48) * (1 + 0.14 * pl), dp(3));
        } else if (xt < C.EXIT_ORB_END) {
          this._orb([crx, cry], dp(46) * (1 + 0.06 * Math.sin((xt - C.EXIT_PULSE) * 8)), 1, xt);
        } else {
          const bpp = clamp((xt - C.EXIT_ORB_END) / 0.5), ba = 1 - bpp;
          G.color(1, 1, 1, 0.95 * Math.max(0, 1 - bpp * 2));
          G.rect(this.x - dp(20), this.y - dp(20), w + dp(40), h + dp(40));
          const rf = lerp(dp(20), 0.7 * w, bpp);
          G.color(0.85, 0.6, 1.0, ba); G.ellipse(crx - rf, cry - rf, 2 * rf, 2 * rf);
          for (let ang = 0; ang < 360; ang += 18) {
            const ra = rad(ang), L = lerp(dp(20), 0.55 * w, bpp);
            G.color(0.9, 0.7, 1.0, ba * 0.6);
            G.line([crx, cry, crx + Math.cos(ra) * L, cry + Math.sin(ra) * L], dp(2));
          }
        }
      }

      // ---- title entrance: crests fly in, then the title block rises in ----
      const cp = clamp((t - C.REVEAL_START) / 0.6), e = easeOut(cp), sm2 = smooth(cp);
      this.crests.realm = { o: sm2, cx: 0.5, cy: lerp(1.28, 0.85, e) };
      this.crests.sol = { o: sm2, cx: lerp(-0.15, 0.17, e), cy: 0.71 };
      this.crests.umb = { o: sm2, cx: lerp(1.15, 0.83, e), cy: 0.71 };
      if (!this._frozen || this._exit == null) {
        this.colOpacity = smooth(clamp((t - C.REVEAL_START - 0.2) / (C.REVEAL_END - C.REVEAL_START - 0.2)));
      }
      if (this._exit != null) {
        if (this._exit >= C.EXIT_STREAK && this._exit < C.EXIT_PULSE) {
          this.crests.realm.o = 0.6 + 0.4 * (0.5 + 0.5 * Math.sin((this._exit - C.EXIT_STREAK) * 34));
        } else if (this._exit >= C.EXIT_PULSE) this.crests.realm.o = 0;
        this.opacity = 1 - clamp((this._exit - (C.EXIT_ORB_END + 0.35)) / (C.EXIT_END - C.EXIT_ORB_END - 0.35));
      }
      this._draw_col();
      this._draw_crest("crest_realm.png", this.crests.realm, dp(92));
      this._draw_crest("crest_solari.png", this.crests.sol, dp(66));
      this._draw_crest("crest_umbrae.png", this.crests.umb, dp(66));
    }

    _draw_crest(name, c, sz) {
      const img = G.img(name);
      if (!img || c.o <= 0.003) return;
      const s = Math.min(sz / img.width, sz / img.height);
      const w = img.width * s, h = img.height * s;
      G.color(1, 1, 1, c.o);
      G.image(img, this.x + c.cx * this.width - w / 2, this.y + c.cy * this.height - h / 2, w, h);
    }

    /** The title block: a vertical Kivy BoxLayout, laid out bottom-up. */
    _draw_col() {
      const o = this.colOpacity;
      const w = this.width, h = this.height;
      const bw = 0.72 * w, bh = 0.36 * h;
      const bx = this.x + 0.5 * w - bw / 2, by = this.y + 0.32 * h - bh / 2;
      const padX = dp(26), padY = dp(10), gap = dp(8);
      const innerW = bw - 2 * padX;
      const storyOpts = { size: dp(15), markup: true, color: [0.92, 0.94, 1.0, 1], width: innerW };
      const storyH = G.measure(INTRO_STORY, storyOpts).h;
      const fixed = dp(70) + dp(26) + storyH + dp(64);
      const spacer = Math.max(0, (bh - 2 * padY - 5 * gap - fixed) / 2);
      let y = by + padY + spacer + gap;                        // bottom spacer, then up
      const btnY = y; y += dp(64) + gap;
      const storyY = y; y += storyH + gap;
      const subY = y; y += dp(26) + gap;
      const titleY = y;
      const b = this.begin;
      b.width = dp(240); b.height = dp(64);
      b.x = this.x + 0.5 * w - b.width / 2; b.y = btnY;
      if (o <= 0.003) { b.width = 0; return; }               // not clickable yet
      const prev = G.alphaMul;
      G.alphaMul = prev * o;
      G.text("MAGICAL CHESS", this.x + w / 2, titleY + dp(35), { size: dp(42), bold: true, color: [1.0, 0.86, 0.35, 1] });
      G.text("[i]The Final Battle[/i]", this.x + w / 2, subY + dp(13), { size: dp(19), markup: true, color: [0.80, 0.82, 0.95, 1] });
      G.text(INTRO_STORY, this.x + w / 2, storyY + storyH / 2, storyOpts);
      b.draw();
      G.alphaMul = prev;
    }
  }

  Object.assign(IntroOverlay, {
    ENTER_END: 1.2, SOLARI_FIRE: 6.3, BLOCK: 7.2, UMBRAE_FIRE: 7.5, EXPLODE: 8.3, BLAST_END: 9.0,
    UMBRA_ARMY: 8.7, SOLARI_BOLT: 9.9, SOLARI_ARMY: 10.2, REVEAL_START: 11.1, REVEAL_END: 11.8,
    DUEL_SPELLS: [[1.3, 0.9, "S", "bolt"], [1.8, 1.1, "U", "voidorb"], [2.8, 1.0, "S", "comet"],
      [3.6, 1.1, "U", "tendrils"], [4.6, 0.9, "S", "spears"], [5.1, 1.1, "U", "swarm"]],
    STAGGER: { bolt: 2, comet: 1, spears: 3, voidorb: 2, tendrils: 3, swarm: 1 },
    EXIT_STREAK: 0.5, EXIT_PULSE: 1.0, EXIT_ORB_END: 4.0, EXIT_END: 5.0,
  });

  // ---------------------------------------------------------------------------
  class VictoryOverlay extends IntroOverlay {
    constructor(winnerColor, wins, onDone) {
      super({});
      this._t = 0;
      this._on_done = onDone || null;
      this.done = false;
      this._sol_wins = winnerColor === chess.WHITE;
      this._house = this._sol_wins ? "Solari" : "Umbrae";
      this._wiz = G.img(this._sol_wins ? "wiz_solari.png" : "wiz_umbrae.png");
      this._crest = G.img(this._sol_wins ? "crest_solari.png" : "crest_umbrae.png");
      if (this._sol_wins) { this._col = [1.0, 0.90, 0.55]; this._tip = [1.0, 0.85, 0.40]; this._accent = [1.0, 0.98, 0.85]; }
      else { this._col = [0.62, 0.36, 0.98]; this._tip = [0.72, 0.42, 1.0]; this._accent = [0.88, 0.72, 1.0]; }
      const rng = new G.Rng(77);
      this._sparks = Array.from({ length: 8 }, () => [rng.uniform(-0.62, 0.62), rng.uniform(-0.5, 0.58), rng.uniform(0, 6.28)]);
      this._embers = Array.from({ length: 22 }, () => [rng.random(), rng.random(), rng.uniform(0.4, 1.0), rng.uniform(0, 6.28)]);
      this._confetti = Array.from({ length: 60 }, () => [rng.random(), rng.uniform(0.10, 0.22), rng.uniform(0, 6.28),
        rng.uniform(3, 6), rng.uniform(2, 6), Math.floor(rng.random() * 3)]);
      const lineup = ["R", "N", "B", "Q"];
      this._guard = lineup.map((l, i) => [i / 3, 0.9 + 0.18 * rng.random(), rng.uniform(0, 0.4), l]);
      this._score = wins ? `Duels won  -  Solari ${wins[true] || 0}   |   Umbrae ${wins[false] || 0}` : "";
    }

    update(dt) {
      this._t += dt;
      if (this._t >= VictoryOverlay.TOTAL) this._close();
    }
    _close() {
      if (this.done) return;
      this.done = true;
      if (this._on_done) this._on_done();
    }
    on_touch_down() { this._close(); return true; }
    on_touch_up() { return true; }
    draw() { if (this.width > 2 && this.height > 2) this._render(); }

    _draw_guard(x0, yb, w, shH, rise, salute) {
      const prefix = this._sol_wins ? "W" : "B";
      const kinds = { R: "maul", N: "lance", B: "orbstaff", Q: "scepter", K: "greatsword" };
      const weapons = [];
      for (const [region, flip] of [[[0.04, 0.30], false], [[0.70, 0.96], true]]) {
        for (let [xf, szf, stag, letter] of this._guard) {
          if (flip) xf = 1 - xf;
          const r = clamp((rise - stag) / 0.6), a = Math.min(1, r * 1.6);
          if (a <= 0.01) continue;
          const sx = x0 + lerp(region[0], region[1], xf) * w;
          const box = shH * 0.30 * szf, feet = yb + shH * 0.02 - box * (1 - r);
          const tex = G.img(prefix + letter + ".png");
          if (!tex) continue;
          const scale = Math.min(box / tex.width, box / tex.height), pw = tex.width * scale, ph = tex.height * scale;
          G.color(1, 1, 1, a);
          G.image(tex, sx - pw / 2, feet, pw, ph);
          weapons.push([kinds[letter] || "orbstaff", sx + pw * 0.22, feet + box * 0.25 * salute, box * 1.05, a]);
        }
      }
      for (const [wk, bx, feet, h, a] of weapons) this._draw_weapon(wk, bx, feet, h, this._tip, a);
    }

    _render() {
      const V = VictoryOverlay;
      const w = this.width, h = this.height, t = this._t;
      let x0 = this.x, y0 = this.y;
      if (V.BURST <= t && t < V.BURST + 0.4) {
        const amp = dp(12) * (1 - (t - V.BURST) / 0.4);
        x0 += amp * Math.sin(t * 53); y0 += amp * Math.sin(t * 61 + 1.1);
      }
      const col = this._col, acc = this._accent;
      const shH = Math.min(0.5 * h, 0.375 * w), shW = shH * (360 / 520), yb = y0 + 0.05 * h;
      const rise = easeOut(clamp((t - V.RISE) / (V.RISE_END - V.RISE)));
      const bob = dp(4) * Math.sin(t * 2.2) * rise;
      const wx = x0 + w * 0.5 - shW / 2, wy = lerp(y0 - shH, yb + dp(12), rise) + bob;
      const wcx = wx + shW / 2, wcy = wy + shH * 0.5;
      const grip = this._sol_wins ? [wx + shW * 0.86, wy + shH * 0.56] : [wx + shW * 0.14, wy + shH * 0.56];
      const rest = this._sol_wins ? 72 : 108;
      const lift = smooth(clamp((t - V.RAISE) / 0.5));
      const ang = rad(lerp(rest, 90, lift)), staffLen = shH * 0.5 * (1 + 0.12 * lift);
      const tip = [grip[0] + Math.cos(ang) * staffLen, grip[1] + Math.sin(ang) * staffLen];

      G.color(0, 0, 0, 1);
      G.rect(this.x, this.y, w, h);
      const sky = this._sky;
      if (sky) {
        const sc = Math.max(w / sky.width, h / sky.height) * 1.06;
        G.color(1, 1, 1, smooth(clamp((t - V.SKY_IN) / 1)));
        G.image(sky, x0 + (w - sky.width * sc) / 2, y0 + (h - sky.height * sc) / 2, sky.width * sc, sky.height * sc);
      }
      for (const [ex, ey, b, ph] of this._embers) {
        const yy = (ey + t * 0.03 * (0.6 + b)) % 1;
        const px = x0 + (ex + 0.012 * Math.sin(t * 0.6 + ph)) * w, es = dp(1.4 + 2.2 * b);
        G.color(col[0], col[1], col[2], 0.12 + 0.25 * b);
        G.ellipse(px - es, y0 + yy * h - es, 2 * es, 2 * es);
      }
      const rayA = smooth(clamp((t - V.RAYS) / 0.8));
      if (rayA > 0.01) {
        const R = Math.max(w, h) * 0.9, n = 14;
        for (let k = 0; k < n; k++) {
          const a0 = t * 0.25 + k * 2 * Math.PI / n, a1 = a0 + Math.PI / n * 0.55;
          G.color(col[0], col[1], col[2], 0.13 * rayA);
          G.line([wcx, wcy, wcx + Math.cos(a0) * R, wcy + Math.sin(a0) * R, wcx + Math.cos(a1) * R, wcy + Math.sin(a1) * R, wcx, wcy], dp(1));
          for (const f of [0.25, 0.5, 0.75]) {
            const am = lerp(a0, a1, f);
            G.line([wcx, wcy, wcx + Math.cos(am) * R, wcy + Math.sin(am) * R], dp(9));
          }
        }
        const cr = shH * 0.42 * (0.9 + 0.1 * rayA), ct = this._crest;
        if (ct) {
          const cs = cr / Math.max(ct.width, ct.height) * 2;
          G.color(1, 1, 1, 0.30 * rayA);
          G.image(ct, wcx - ct.width * cs / 2, wy + shH * 0.95 - ct.height * cs / 2, ct.width * cs, ct.height * cs);
        }
      }
      if (t >= V.ARMY) this._draw_guard(x0, yb, w, shH, clamp((t - V.ARMY) / 0.9), clamp((t - V.SALUTE) / 0.35));
      const wa = Math.min(1, rise * 1.5);
      if (wa > 0.01) {
        const boost = 1 + 0.6 * smooth(clamp((t - V.BURST) / 0.3)) * (1 - smooth(clamp((t - V.BURST - 0.3) / 1.2)));
        this._wizard_aura(wcx, wcy, shW * 0.95 * boost, col, wa, t, this._sol_wins ? 1 : -1);
        G.color(1, 1, 1, wa);
        G.image(this._wiz, wx, wy, shW, shH);
        this._draw_staff(grip, tip, this._tip, wa, t);
      }
      const pil = clamp((t - V.BURST) / 0.25) * (1 - smooth(clamp((t - V.BURST - 0.6) / 1.6)));
      if (pil > 0.01) {
        const top = y0 + h + dp(20);
        for (const [wd, al] of [[dp(46), 0.15], [dp(24), 0.35], [dp(9), 0.9]]) {
          G.color(acc[0], acc[1], acc[2], al * pil);
          G.line([tip[0], tip[1], tip[0], top], wd);
        }
        G.color(1, 1, 1, pil);
        G.line(this._jagged(tip, [tip[0], top], 12, dp(6)), dp(2.5));
      }
      for (let k = 0; k < 3; k++) {
        const rp = clamp((t - V.BURST - k * 0.18) / 1.1);
        if (rp > 0 && rp < 1) {
          G.color(acc[0], acc[1], acc[2], 0.7 * (1 - rp));
          G.circle(tip[0], tip[1], dp(20) + rp * Math.max(w, h) * 0.6, dp(3 * (1 - rp) + 1));
        }
      }
      const fl = t >= V.BURST ? 1 - clamp((t - V.BURST) / 0.35) : 0;
      if (fl > 0.01) { G.color(1, 1, 1, 0.75 * fl); G.rect(this.x, this.y, w, h); }
      const cf = smooth(clamp((t - V.CONFETTI) / 0.5));
      if (cf > 0.01) {
        const palette = [col, acc, [1, 1, 1]], ct = t - V.CONFETTI;
        for (const [cx, spd, ph, sz, spin, ci] of this._confetti) {
          const yy = 1.05 - ((ct * spd + ph / 6.28) % 1.1);
          const px = x0 + (cx + 0.03 * Math.sin(ct * 1.5 + ph)) * w, py = y0 + yy * h;
          const flat = Math.abs(Math.sin(ct * spin + ph)), c = palette[ci];
          G.color(c[0], c[1], c[2], 0.85 * cf);
          G.rect(px, py, dp(sz), dp(sz) * (0.25 + 0.75 * flat));
        }
      }
      const cp = easeOut(clamp((t - V.CARD) / 0.7));
      const banH = dp(76), banCy = lerp(y0 + h + banH, y0 + h * 0.88, cp);
      if (cp > 0.01) {
        const banW = Math.min(w * 0.86, dp(620)), bx = x0 + (w - banW) / 2;
        const pulse = 0.5 + 0.5 * Math.sin(t * 3);
        G.color(col[0], col[1], col[2], 0.30 * (0.7 + 0.3 * pulse));
        G.roundedRect(bx - dp(10), banCy - banH / 2 - dp(10), banW + dp(20), banH + dp(20), dp(22));
        G.color(0.07, 0.06, 0.12, 0.88);
        G.roundedRect(bx, banCy - banH / 2, banW, banH, dp(16));
        G.color(1.0, 0.86, 0.35, 0.95);
        G.lineRoundedRect(bx, banCy - banH / 2, banW, banH, dp(16), dp(2));
        for (const sx of [bx + dp(26), bx + banW - dp(26)]) {
          const s = dp(5 + 3 * pulse);
          G.color(col[0], col[1], col[2], 0.9);
          G.ellipse(sx - s, banCy - s, 2 * s, 2 * s);
        }
        // the title shrinks to fit inside the banner on narrow screens
        let size = dp(40);
        const tw = G.measure(`${this._house.toUpperCase()} VICTORIOUS!`, { size, bold: true }).w;
        if (tw > banW - dp(70)) size *= (banW - dp(70)) / tw;
        const out = 1 - clamp((t - V.FADE) / 0.6);
        G.text(`${this._house.toUpperCase()} VICTORIOUS!`, x0 + w / 2, banCy,
          { size, bold: true, color: [1.0, 0.86, 0.35, 1], alpha: clamp(cp * 2) * out });
      }
      const out = 1 - clamp((t - V.FADE) / 0.6);
      if (this._score) {
        G.text(this._score, this.x + w / 2, this.y + h * 0.785,
          { size: dp(18), bold: true, color: [...acc, 1], alpha: clamp((t - V.SCORE) / 0.6) * out, width: w - dp(20) });
      }
      G.text("[i]Tap to continue[/i]", this.x + w / 2, this.y + h * 0.05,
        { size: dp(14), markup: true, color: [0.85, 0.87, 0.95, 1],
          alpha: clamp((t - V.SCORE - 0.8) / 0.6) * out * (0.6 + 0.4 * Math.sin(t * 3)) });
      const fade = smooth(clamp((t - V.FADE) / (V.TOTAL - V.FADE)));
      if (fade > 0.01) { G.color(0, 0, 0, fade); G.rect(this.x, this.y, w, h); }
    }
  }
  Object.assign(VictoryOverlay, {
    SKY_IN: 0, RISE: 0.4, RISE_END: 2.2, RAISE: 2.4, BURST: 3.0, RAYS: 3.1, ARMY: 3.6,
    SALUTE: 4.6, CARD: 4.2, CONFETTI: 4.4, SCORE: 5.6, FADE: 11.0, TOTAL: 12.0,
  });

  root.IntroOverlay = IntroOverlay;
  root.VictoryOverlay = VictoryOverlay;
})(typeof window !== "undefined" ? window : globalThis);
