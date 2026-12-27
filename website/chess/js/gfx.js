/* Drawing layer for the browser port.
 *
 * The Kivy game draws with a y-up coordinate system (origin bottom-left) and
 * Kivy's canvas vocabulary (Color, Rectangle, Ellipse, Line ...). Porting every
 * drawing call by hand would invite mistakes, so this file provides the same
 * vocabulary on top of a 2D canvas: G.color(), G.rect(), G.ellipse(), G.line()
 * all take Kivy-style y-up coordinates and convert them here, once.
 */
(function (root) {
  "use strict";

  const G = {
    ctx: null,
    H: 0,                 // canvas height in CSS px (for the y flip)
    W: 0,
    scale: 1,             // UI scale; dp(x) = x * scale
    alphaMul: 1,          // whole-overlay opacity (Kivy widget.opacity)
    _rgba: [1, 1, 1, 1],
  };

  G.dp = (v) => v * G.scale;
  const dp = G.dp;

  G.begin = function (ctx, w, h) {
    G.ctx = ctx; G.W = w; G.H = h;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
  };

  const css = (r, g, b, a) =>
    `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;

  /** Kivy Color(r, g, b, a). Also accepts a single [r, g, b(, a)] array. */
  G.color = function (r, g, b, a) {
    if (Array.isArray(r)) { [r, g, b, a] = [r[0], r[1], r[2], r.length > 3 ? r[3] : (g ?? 1)]; }
    if (a === undefined) a = 1;
    a = Math.max(0, Math.min(1, a)) * G.alphaMul;
    G._rgba = [r, g, b, a];
    const s = css(r, g, b, a);
    G.ctx.fillStyle = s;
    G.ctx.strokeStyle = s;
  };

  const Y = (y) => G.H - y;

  G.rect = function (x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    G.ctx.fillRect(x, Y(y + h), w, h);
  };

  G.ellipse = function (x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    const c = G.ctx;
    c.beginPath();
    c.ellipse(x + w / 2, Y(y + h / 2), w / 2, h / 2, 0, 0, Math.PI * 2);
    c.fill();
  };

  G.roundedRect = function (x, y, w, h, r) {
    if (w <= 0 || h <= 0) return;
    const c = G.ctx;
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.roundRect(x, Y(y + h), w, h, r);
    c.fill();
  };

  // Kivy's Line(width=w) is drawn w on each side of the path: 2w thick.
  const lw = (w) => Math.max(1, 2 * (w ?? 1));

  /** Kivy Line(points=[x0, y0, x1, y1, ...], width) */
  G.line = function (pts, width) {
    if (pts.length < 4) return;
    const c = G.ctx;
    c.lineWidth = lw(width);
    c.beginPath();
    c.moveTo(pts[0], Y(pts[1]));
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], Y(pts[i + 1]));
    c.stroke();
  };

  /** Kivy Line(circle=(cx, cy, r[, angle_start, angle_end]), width).
   *  Kivy angles are degrees clockwise from 12 o'clock. */
  G.circle = function (cx, cy, r, width, a0, a1) {
    if (r <= 0) return;
    const c = G.ctx;
    c.lineWidth = lw(width);
    c.beginPath();
    if (a0 === undefined) c.arc(cx, Y(cy), r, 0, Math.PI * 2);
    else c.arc(cx, Y(cy), r, (a0 - 90) * Math.PI / 180, (a1 - 90) * Math.PI / 180);
    c.stroke();
  };

  G.lineRect = function (x, y, w, h, width) {
    const c = G.ctx;
    c.lineWidth = lw(width);
    c.strokeRect(x, Y(y + h), w, h);
  };

  G.lineRoundedRect = function (x, y, w, h, r, width) {
    const c = G.ctx;
    c.lineWidth = lw(width);
    c.beginPath();
    c.roundRect(x, Y(y + h), w, h, Math.min(r, w / 2, h / 2));
    c.stroke();
  };

  /** Kivy Rectangle(texture=img) tinted only by the current alpha. */
  G.image = function (img, x, y, w, h) {
    if (!img || !img.width || w <= 0 || h <= 0) return;
    const c = G.ctx;
    c.globalAlpha = G._rgba[3];
    c.drawImage(img, x, Y(y + h), w, h);
    c.globalAlpha = 1;
  };

  /** Draw a sub-rectangle of an image (sx, sy, sw, sh in image px, y-down). */
  G.imagePart = function (img, sx, sy, sw, sh, x, y, w, h) {
    if (!img || !img.width) return;
    const c = G.ctx;
    c.globalAlpha = G._rgba[3];
    c.drawImage(img, sx, sy, sw, sh, x, Y(y + h), w, h);
    c.globalAlpha = 1;
  };

  // ---- images ---------------------------------------------------------------
  G.images = {};
  G.img = (name) => G.images[name];
  G.loadImages = function (names, base) {
    return Promise.all(names.map((n) => new Promise((res) => {
      const im = new Image();
      im.onload = () => { G.images[n] = im; res(); };
      im.onerror = () => { console.warn("missing image", n); res(); };
      im.src = base + encodeURIComponent(n);
    })));
  };

  // ---- text -----------------------------------------------------------------
  // Kivy's default font is Roboto; the fonts ship with the page (see style.css).
  const FONT = "Roboto, 'Helvetica Neue', Arial, sans-serif";
  const fontStr = (size, bold, italic) =>
    `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${size}px ${FONT}`;

  /** Parse Kivy markup ([b], [i], [color=rrggbb]) into runs. */
  function parseMarkup(text, markup, base) {
    const runs = [];
    if (!markup) { runs.push({ text, bold: base.bold, italic: base.italic, color: base.color }); return runs; }
    const stack = { b: 0, i: 0, color: [] };
    const re = /\[(\/?)(b|i|color)(?:=([#0-9a-fA-F]+))?\]/g;
    let last = 0, m;
    const emit = (s) => {
      if (!s) return;
      runs.push({
        text: s,
        bold: base.bold || stack.b > 0,
        italic: base.italic || stack.i > 0,
        color: stack.color.length ? stack.color[stack.color.length - 1] : base.color,
      });
    };
    while ((m = re.exec(text))) {
      emit(text.slice(last, m.index));
      last = re.lastIndex;
      const close = m[1] === "/";
      if (m[2] === "b") stack.b += close ? -1 : 1;
      else if (m[2] === "i") stack.i += close ? -1 : 1;
      else if (close) stack.color.pop();
      else {
        const h = m[3].replace("#", "");
        stack.color.push([parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255,
          parseInt(h.slice(4, 6), 16) / 255, 1]);
      }
    }
    emit(text.slice(last));
    return runs;
  }

  /** Split runs into lines (on \n and, with a width, by word wrapping). */
  function layout(runs, size, maxW) {
    const c = G.ctx;
    const lines = [[]];
    const pushWord = (word, run) => {
      const line = lines[lines.length - 1];
      c.font = fontStr(size, run.bold, run.italic);
      const w = c.measureText(word).width;
      if (maxW && line.length) {
        const lineW = line.reduce((s, p) => s + p.w, 0);
        if (lineW + w > maxW && word.trim()) {
          // drop trailing space on the finished line, start a new one
          const lastP = line[line.length - 1];
          if (lastP && lastP.text === " ") line.pop();
          lines.push([]);
          if (!word.trim()) return;
        }
      }
      lines[lines.length - 1].push({ text: word, w, run });
    };
    for (const run of runs) {
      const parts = run.text.split("\n");
      parts.forEach((part, i) => {
        if (i > 0) lines.push([]);
        const words = part.split(/( )/);
        for (const w of words) if (w) pushWord(w, run);
      });
    }
    return lines.map((l) => ({ pieces: l, w: l.reduce((s, p) => s + p.w, 0) }));
  }

  /**
   * Draw text like a Kivy Label, centred on (cx, cy) in y-up coordinates.
   * opts: size, bold, italic, color [r,g,b,a], markup, width (wrap width),
   *       halign ("center" | "left"), alpha.
   * Returns {w, h} of the text block.
   */
  G.text = function (text, cx, cy, opts) {
    const o = Object.assign({ size: 15, bold: false, italic: false, color: [1, 1, 1, 1],
      markup: false, width: 0, halign: "center", alpha: 1, measureOnly: false }, opts);
    const c = G.ctx;
    const runs = parseMarkup(text, o.markup, o);
    const lines = layout(runs, o.size, o.width);
    const lh = o.size * 1.17;                       // Roboto line height in Kivy
    const blockH = lh * lines.length;
    const blockW = Math.max(0, ...lines.map((l) => l.w));
    o.alpha *= G.alphaMul;
    if (o.measureOnly || o.alpha <= 0.003) return { w: blockW, h: blockH };
    let top = Y(cy) - blockH / 2;
    c.textBaseline = "middle";
    for (const line of lines) {
      let x = o.halign === "left" ? cx : cx - line.w / 2;
      const midY = top + lh / 2 + o.size * 0.02;
      for (const p of line.pieces) {
        c.font = fontStr(o.size, p.run.bold, p.run.italic);
        const col = p.run.color;
        c.fillStyle = css(col[0], col[1], col[2], (col[3] ?? 1) * o.alpha);
        c.fillText(p.text, x, midY);
        x += p.w;
      }
      top += lh;
    }
    return { w: blockW, h: blockH };
  };

  G.measure = (text, opts) => G.text(text, 0, 0, Object.assign({}, opts, { measureOnly: true }));

  // ---- seeded random (stands in for Python's random.Random(seed)) ---------
  class Rng {
    constructor(seed) { this.s = (seed >>> 0) || 1; }
    random() {
      let t = (this.s += 0x6D2B79F5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    uniform(a, b) { return a + (b - a) * this.random(); }
  }
  G.Rng = Rng;

  // global random helpers (Python's module-level random.*)
  G.rand = {
    random: () => Math.random(),
    uniform: (a, b) => a + (b - a) * Math.random(),
    randrange: (n) => Math.floor(Math.random() * n),
    choice: (seq) => seq[Math.floor(Math.random() * seq.length)],
    choices: (seq, weights) => {
      const total = weights.reduce((s, w) => s + w, 0);
      let r = Math.random() * total;
      for (let i = 0; i < seq.length; i++) { r -= weights[i]; if (r < 0) return [seq[i]]; }
      return [seq[seq.length - 1]];
    },
  };

  G.clamp = (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
  G.lerp = (a, b, f) => a + (b - a) * f;
  G.easeOut = (x) => 1 - Math.pow(1 - x, 3);
  G.smooth = (x) => x * x * (3 - 2 * x);
  G.rad = (d) => d * Math.PI / 180;

  root.G = G;
  if (typeof module !== "undefined") module.exports = G;
})(typeof window !== "undefined" ? window : globalThis);
