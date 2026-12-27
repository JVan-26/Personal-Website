/* Shared UI pieces: the colour palette and the glowing MagicButton. */
(function (root) {
  "use strict";
  const G = root.G;

  const PALETTE = {
    BAZOOKA_BASE: [0.50, 0.12, 0.05, 1], BAZOOKA_GLOW: [1.00, 0.50, 0.12, 0.95],
    BAZOOKA_ARMED: [1.00, 0.45, 0.10, 1],
    WATER_BASE: [0.05, 0.20, 0.52, 1], WATER_GLOW: [0.30, 0.70, 1.00, 0.95],
    NIGHT_BASE: [0.20, 0.10, 0.42, 1], NIGHT_GLOW: [0.62, 0.42, 1.00, 0.95],
    NEWGAME_BASE: [0.10, 0.34, 0.24, 1], NEWGAME_GLOW: [0.35, 0.90, 0.60, 0.90],
    DIFFICULTY_BASE: [0.22, 0.24, 0.34, 1], DIFFICULTY_GLOW: [0.55, 0.65, 0.95, 0.9],
    MODE_BASE: [0.30, 0.20, 0.12, 1], MODE_GLOW: [0.85, 0.60, 0.30, 0.9],
    HELP_BASE: [0.10, 0.28, 0.34, 1], HELP_GLOW: [0.35, 0.80, 0.92, 0.9],
    SKY_BOT: [0.06, 0.02, 0.05],
  };

  /** A glowing, rounded, themed button (Kivy MagicButton). */
  class MagicButton {
    constructor(base, glow, text, onRelease) {
      this._base = base; this._glow = glow;
      this.text = text; this.onRelease = onRelease;
      this.disabled = false; this.state = "normal";
      this.x = this.y = this.width = this.height = 0;
      this.fontSize = 16;
    }
    set_base(c) { this._base = c; }
    hit(x, y) { return x >= this.x && x <= this.x + this.width && y >= this.y && y <= this.y + this.height; }
    draw() {
      const dp = G.dp, m = dp(3);
      let base = this._base, glow = this._glow;
      if (this.disabled) {
        base = [base[0] * 0.35, base[1] * 0.35, base[2] * 0.35, 0.55];
        glow = [0.15, 0.15, 0.20, 0.5];
      } else if (this.state === "down") {
        base = [Math.min(base[0] * 1.35, 1), Math.min(base[1] * 1.35, 1), Math.min(base[2] * 1.35, 1), 1];
      }
      G.color(...glow);
      G.roundedRect(this.x, this.y, this.width, this.height, dp(16));
      G.color(...base);
      G.roundedRect(this.x + m, this.y + m, Math.max(this.width - 2 * m, 0), Math.max(this.height - 2 * m, 0), dp(13));
      // shrink the label if a narrow screen squeezes the button
      let size = dp(this.fontSize);
      const maxW = this.width - dp(10);
      const w = G.measure(this.text, { size, bold: true }).w;
      if (w > maxW && w > 0) size *= maxW / w;
      G.text(this.text, this.x + this.width / 2, this.y + this.height / 2,
        { size, bold: true, color: [0.97, 0.97, 1.0, 1] });
    }
  }

  root.PALETTE = PALETTE;
  root.MagicButton = MagicButton;
})(typeof window !== "undefined" ? window : globalThis);
