/* Chess rules for Magical Chess (browser port).
 *
 * A small python-chess work-alike: the Kivy game was written against
 * python-chess, so this mirrors the parts of its behaviour the game relies on,
 * including the unusual ones (kings can be captured when left en prise after a
 * wasted turn, pieces can be removed or changed mid-game, null moves).
 *
 * Squares are 0..63 with a1 = 0, b1 = 1, ... h8 = 63.
 * Colours: WHITE = true, BLACK = false.
 */
(function (root) {
  "use strict";

  const WHITE = true, BLACK = false;
  const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
  const SYMBOLS = ["", "p", "n", "b", "r", "q", "k"];
  const FILES = "abcdefgh";

  const squareFile = (s) => s & 7;
  const squareRank = (s) => s >> 3;
  const square = (f, r) => r * 8 + f;
  const squareName = (s) => FILES[s & 7] + ((s >> 3) + 1);
  const parseSquare = (n) => square(FILES.indexOf(n[0]), parseInt(n[1], 10) - 1);

  // piece codes: 0 empty; type | 8 for black
  const code = (type, color) => type | (color ? 0 : 8);
  const typeOf = (c) => c & 7;
  const colorOf = (c) => (c & 8) === 0;

  class Piece {
    constructor(type, color) { this.piece_type = type; this.color = color; }
    symbol() { const s = SYMBOLS[this.piece_type]; return this.color ? s.toUpperCase() : s; }
  }

  class Move {
    constructor(from, to, promotion = 0) {
      this.from_square = from; this.to_square = to; this.promotion = promotion;
    }
    static null() { return new Move(-1, -1, 0); }
    isNull() { return this.from_square < 0; }
    equals(o) {
      return o && this.from_square === o.from_square && this.to_square === o.to_square &&
        (this.promotion || 0) === (o.promotion || 0);
    }
    uci() {
      if (this.isNull()) return "0000";
      return squareName(this.from_square) + squareName(this.to_square) +
        (this.promotion ? SYMBOLS[this.promotion] : "");
    }
  }

  const KNIGHT_D = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KING_D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const ROOK_D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const BISHOP_D = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

  // castling-rights bits
  const WK = 1, WQ = 2, BK = 4, BQ = 8;

  class Board {
    constructor(fen) {
      this.sq = new Int8Array(64);
      this._stack = [];
      this._keys = [];
      this.setFen(fen || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    }

    setFen(fen) {
      const [place, turn, cast, ep, half, full] = fen.trim().split(/\s+/);
      this.sq.fill(0);
      let r = 7, f = 0;
      for (const ch of place) {
        if (ch === "/") { r--; f = 0; continue; }
        if (/\d/.test(ch)) { f += +ch; continue; }
        const t = SYMBOLS.indexOf(ch.toLowerCase());
        this.sq[square(f, r)] = code(t, ch === ch.toUpperCase());
        f++;
      }
      this.turn = turn !== "b";
      this.castling = 0;
      if (cast && cast !== "-") {
        if (cast.includes("K")) this.castling |= WK;
        if (cast.includes("Q")) this.castling |= WQ;
        if (cast.includes("k")) this.castling |= BK;
        if (cast.includes("q")) this.castling |= BQ;
      }
      this.ep_square = ep && ep !== "-" ? parseSquare(ep) : null;
      this.halfmove_clock = half ? +half : 0;
      this.fullmove_number = full ? +full : 1;
      this._stack = [];
      this._keys = [this._key()];
    }

    fen() {
      let s = "";
      for (let r = 7; r >= 0; r--) {
        let empty = 0;
        for (let f = 0; f < 8; f++) {
          const c = this.sq[square(f, r)];
          if (!c) { empty++; continue; }
          if (empty) { s += empty; empty = 0; }
          const sym = SYMBOLS[typeOf(c)];
          s += colorOf(c) ? sym.toUpperCase() : sym;
        }
        if (empty) s += empty;
        if (r) s += "/";
      }
      const cr = this._effectiveCastling();
      let c = "";
      if (cr & WK) c += "K"; if (cr & WQ) c += "Q"; if (cr & BK) c += "k"; if (cr & BQ) c += "q";
      return `${s} ${this.turn ? "w" : "b"} ${c || "-"} ${this.ep_square != null ? squareName(this.ep_square) : "-"} ${this.halfmove_clock} ${this.fullmove_number}`;
    }

    copy() {
      const b = Object.create(Board.prototype);
      b.sq = new Int8Array(this.sq);
      b.turn = this.turn; b.castling = this.castling; b.ep_square = this.ep_square;
      b.halfmove_clock = this.halfmove_clock; b.fullmove_number = this.fullmove_number;
      b._stack = []; b._keys = this._keys.slice();
      return b;
    }

    // ---- pieces -----------------------------------------------------------
    piece_at(s) {
      const c = this.sq[s];
      return c ? new Piece(typeOf(c), colorOf(c)) : null;
    }
    set_piece_at(s, piece) { this.sq[s] = piece ? code(piece.piece_type, piece.color) : 0; }
    remove_piece_at(s) {
      const p = this.piece_at(s);
      this.sq[s] = 0;
      return p;
    }
    king(color) {
      const k = code(KING, color);
      for (let s = 0; s < 64; s++) if (this.sq[s] === k) return s;
      return null;
    }
    pieces(type, color) {
      const k = code(type, color), out = [];
      for (let s = 0; s < 64; s++) if (this.sq[s] === k) out.push(s);
      return out;
    }

    // ---- attacks ----------------------------------------------------------
    /** Squares holding `color` pieces that attack square `s`. */
    attackers(color, s) {
      const out = [], f0 = s & 7, r0 = s >> 3, sq = this.sq;
      const at = (f, r) => (f >= 0 && f < 8 && r >= 0 && r < 8) ? sq[r * 8 + f] : -1;
      // pawns: a white pawn attacks up-diagonally, so it sits one rank below
      const pr = color ? r0 - 1 : r0 + 1, pc = code(PAWN, color);
      for (const df of [-1, 1]) if (at(f0 + df, pr) === pc) out.push(pr * 8 + f0 + df);
      const nc = code(KNIGHT, color), kc = code(KING, color);
      for (const [df, dr] of KNIGHT_D) if (at(f0 + df, r0 + dr) === nc) out.push((r0 + dr) * 8 + f0 + df);
      for (const [df, dr] of KING_D) if (at(f0 + df, r0 + dr) === kc) out.push((r0 + dr) * 8 + f0 + df);
      const rc = code(ROOK, color), bc = code(BISHOP, color), qc = code(QUEEN, color);
      const slide = (dirs, a, b) => {
        for (const [df, dr] of dirs) {
          let f = f0 + df, r = r0 + dr;
          while (f >= 0 && f < 8 && r >= 0 && r < 8) {
            const c = sq[r * 8 + f];
            if (c) { if (c === a || c === b) out.push(r * 8 + f); break; }
            f += df; r += dr;
          }
        }
      };
      slide(ROOK_D, rc, qc);
      slide(BISHOP_D, bc, qc);
      return out;
    }
    is_attacked_by(color, s) { return this.attackers(color, s).length > 0; }

    is_check() {
      const k = this.king(this.turn);
      return k != null && this.is_attacked_by(!this.turn, k);
    }
    checkers() {
      const k = this.king(this.turn);
      return k == null ? [] : this.attackers(!this.turn, k);
    }

    // castling rights only count while king and rook stand on their squares
    // (python-chess "cleans" them the same way)
    _effectiveCastling() {
      let c = this.castling;
      const wk = this.sq[4] === code(KING, WHITE), bk = this.sq[60] === code(KING, BLACK);
      if (!(wk && this.sq[7] === code(ROOK, WHITE))) c &= ~WK;
      if (!(wk && this.sq[0] === code(ROOK, WHITE))) c &= ~WQ;
      if (!(bk && this.sq[63] === code(ROOK, BLACK))) c &= ~BK;
      if (!(bk && this.sq[56] === code(ROOK, BLACK))) c &= ~BQ;
      return c;
    }

    // ---- move generation --------------------------------------------------
    *_pseudoLegal() {
      const us = this.turn, sq = this.sq;
      for (let s = 0; s < 64; s++) {
        const c = sq[s];
        if (!c || colorOf(c) !== us) continue;
        const t = typeOf(c), f0 = s & 7, r0 = s >> 3;
        const target = (f, r) => {
          if (f < 0 || f > 7 || r < 0 || r > 7) return -1;      // off board
          const tc = sq[r * 8 + f];
          if (!tc) return 0;                                     // empty
          return colorOf(tc) === us ? -1 : 1;                    // own / enemy
        };
        if (t === PAWN) {
          const dir = us ? 1 : -1, start = us ? 1 : 6, last = us ? 7 : 0;
          const pushTo = (to) => {
            if ((to >> 3) === last) return [QUEEN, ROOK, BISHOP, KNIGHT].map((p) => new Move(s, to, p));
            return [new Move(s, to)];
          };
          const r1 = r0 + dir;
          if (r1 >= 0 && r1 <= 7 && !sq[r1 * 8 + f0]) {
            yield* pushTo(r1 * 8 + f0);
            const r2 = r0 + 2 * dir;
            if (r0 === start && !sq[r2 * 8 + f0]) yield new Move(s, r2 * 8 + f0);
          }
          for (const df of [-1, 1]) {
            const f = f0 + df;
            if (f < 0 || f > 7 || r1 < 0 || r1 > 7) continue;
            const to = r1 * 8 + f;
            if (target(f, r1) === 1) yield* pushTo(to);
            else if (to === this.ep_square && !sq[to]) yield new Move(s, to);
          }
        } else if (t === KNIGHT || t === KING) {
          for (const [df, dr] of (t === KNIGHT ? KNIGHT_D : KING_D)) {
            if (target(f0 + df, r0 + dr) >= 0) yield new Move(s, (r0 + dr) * 8 + f0 + df);
          }
          if (t === KING) yield* this._castlingMoves(s);
        } else {
          const dirs = t === ROOK ? ROOK_D : t === BISHOP ? BISHOP_D : ROOK_D.concat(BISHOP_D);
          for (const [df, dr] of dirs) {
            let f = f0 + df, r = r0 + dr;
            while (true) {
              const k = target(f, r);
              if (k < 0) break;
              yield new Move(s, r * 8 + f);
              if (k === 1) break;
              f += df; r += dr;
            }
          }
        }
      }
    }

    *_castlingMoves(ks) {
      const us = this.turn, cr = this._effectiveCastling(), them = !us;
      if (us && ks !== 4) return;
      if (!us && ks !== 60) return;
      if (this.is_attacked_by(them, ks)) return;
      const base = us ? 0 : 56;
      const kSide = us ? WK : BK, qSide = us ? WQ : BQ;
      if (cr & kSide && !this.sq[base + 5] && !this.sq[base + 6] &&
          !this.is_attacked_by(them, base + 5) && !this.is_attacked_by(them, base + 6)) {
        yield new Move(ks, base + 6);
      }
      if (cr & qSide && !this.sq[base + 1] && !this.sq[base + 2] && !this.sq[base + 3] &&
          !this.is_attacked_by(them, base + 3) && !this.is_attacked_by(them, base + 2)) {
        yield new Move(ks, base + 2);
      }
    }

    /** All legal moves (python-chess semantics: with no king, pseudo-legal). */
    get legal_moves() {
      const out = [], us = this.turn;
      const hasKing = this.king(us) != null;
      for (const m of this._pseudoLegal()) {
        if (!hasKing) { out.push(m); continue; }
        this.push(m);
        const k = this.king(us);
        const safe = k == null || !this.is_attacked_by(!us, k);
        this.pop();
        if (safe) out.push(m);
      }
      return out;
    }
    _anyLegal() {
      const us = this.turn;
      const hasKing = this.king(us) != null;
      for (const m of this._pseudoLegal()) {
        if (!hasKing) return true;
        this.push(m);
        const k = this.king(us);
        const safe = k == null || !this.is_attacked_by(!us, k);
        this.pop();
        if (safe) return true;
      }
      return false;
    }
    is_legal(move) { return this.legal_moves.some((m) => m.equals(move)); }

    // ---- move properties --------------------------------------------------
    is_en_passant(m) {
      if (m.isNull()) return false;
      const c = this.sq[m.from_square];
      return typeOf(c) === PAWN && m.to_square === this.ep_square && !this.sq[m.to_square] &&
        (m.from_square & 7) !== (m.to_square & 7);
    }
    is_capture(m) {
      if (m.isNull()) return false;
      const tc = this.sq[m.to_square];
      return (tc !== 0 && colorOf(tc) !== this.turn) || this.is_en_passant(m);
    }
    is_castling(m) {
      const c = this.sq[m.from_square];
      return typeOf(c) === KING && Math.abs((m.to_square & 7) - (m.from_square & 7)) === 2;
    }

    // ---- make / unmake ----------------------------------------------------
    push(m) {
      this._stack.push({
        sq: new Int8Array(this.sq), turn: this.turn, castling: this.castling,
        ep: this.ep_square, half: this.halfmove_clock, full: this.fullmove_number,
      });
      const us = this.turn;
      if (!m.isNull()) {
        const from = m.from_square, to = m.to_square, c = this.sq[from], t = typeOf(c);
        const capture = this.sq[to] !== 0 || this.is_en_passant(m);
        if (this.is_en_passant(m)) this.sq[square(to & 7, from >> 3)] = 0;
        if (t === KING && Math.abs((to & 7) - (from & 7)) === 2) {     // castling rook hop
          const base = from & ~7;
          if ((to & 7) === 6) { this.sq[base + 5] = this.sq[base + 7]; this.sq[base + 7] = 0; }
          else { this.sq[base + 3] = this.sq[base]; this.sq[base] = 0; }
        }
        this.sq[to] = m.promotion ? code(m.promotion, us) : c;
        this.sq[from] = 0;
        // rights vanish when a king or rook leaves home, or a rook is captured there
        for (const s of [from, to]) {
          if (s === 4) this.castling &= ~(WK | WQ);
          if (s === 60) this.castling &= ~(BK | BQ);
          if (s === 7) this.castling &= ~WK;
          if (s === 0) this.castling &= ~WQ;
          if (s === 63) this.castling &= ~BK;
          if (s === 56) this.castling &= ~BQ;
        }
        this.ep_square = (t === PAWN && Math.abs(to - from) === 16) ? (from + to) / 2 : null;
        this.halfmove_clock = (t === PAWN || capture) ? 0 : this.halfmove_clock + 1;
      } else {
        this.ep_square = null;
        this.halfmove_clock += 1;
      }
      if (!us) this.fullmove_number += 1;
      this.turn = !us;
      this._keys.push(this._key());
    }

    pop() {
      const st = this._stack.pop();
      this.sq.set(st.sq);            // in place: generators hold a reference to it
      this.turn = st.turn; this.castling = st.castling;
      this.ep_square = st.ep; this.halfmove_clock = st.half; this.fullmove_number = st.full;
      this._keys.pop();
    }

    _key() {
      return String.fromCharCode.apply(null, this.sq) + (this.turn ? "w" : "b") +
        this._effectiveCastling() + (this.ep_square ?? "-");
    }

    // ---- game end ---------------------------------------------------------
    is_checkmate() { return this.is_check() && !this._anyLegal(); }
    is_stalemate() { return !this.is_check() && !this._anyLegal(); }

    has_insufficient_material(color) {
      const mine = [], theirs = [];
      for (let s = 0; s < 64; s++) {
        const c = this.sq[s];
        if (!c) continue;
        (colorOf(c) === color ? mine : theirs).push([s, typeOf(c)]);
      }
      if (mine.some(([, t]) => t === PAWN || t === ROOK || t === QUEEN)) return false;
      if (mine.some(([, t]) => t === KNIGHT)) {
        return mine.length <= 2 && !theirs.some(([, t]) => t !== KING && t !== QUEEN);
      }
      if (mine.some(([, t]) => t === BISHOP)) {
        let dark = false, light = false, pawnsOrKnights = false;
        for (let s = 0; s < 64; s++) {
          const t = typeOf(this.sq[s]);
          if (t === BISHOP) (((s >> 3) + (s & 7)) % 2 === 0 ? (dark = true) : (light = true));
          if (t === PAWN || t === KNIGHT) pawnsOrKnights = true;
        }
        return !(dark && light) && !pawnsOrKnights;
      }
      return true;
    }
    is_insufficient_material() {
      return this.has_insufficient_material(WHITE) && this.has_insufficient_material(BLACK);
    }
    is_seventyfive_moves() { return this.halfmove_clock >= 150 && this._anyLegal(); }
    is_fivefold_repetition() {
      const k = this._keys[this._keys.length - 1];
      let n = 0;
      for (const x of this._keys) if (x === k) n++;
      return n >= 5;
    }
    is_game_over() {
      return !this._anyLegal() || this.is_insufficient_material() ||
        this.halfmove_clock >= 150 || this.is_fivefold_repetition();
    }

    // ---- notation ---------------------------------------------------------
    san(m) {
      if (m.isNull()) return "--";
      const c = this.sq[m.from_square], t = typeOf(c);
      let s;
      if (t === KING && this.is_castling(m)) {
        s = (m.to_square & 7) === 6 ? "O-O" : "O-O-O";
      } else {
        const cap = this.is_capture(m);
        if (t === PAWN) {
          s = cap ? FILES[m.from_square & 7] + "x" : "";
          s += squareName(m.to_square);
          if (m.promotion) s += "=" + SYMBOLS[m.promotion].toUpperCase();
        } else {
          s = SYMBOLS[t].toUpperCase();
          const others = this.legal_moves.filter((o) => o.to_square === m.to_square &&
            o.from_square !== m.from_square && this.sq[o.from_square] === c);
          if (others.length) {
            const sameFile = others.some((o) => (o.from_square & 7) === (m.from_square & 7));
            const sameRank = others.some((o) => (o.from_square >> 3) === (m.from_square >> 3));
            if (!sameFile) s += FILES[m.from_square & 7];
            else if (!sameRank) s += (m.from_square >> 3) + 1;
            else s += squareName(m.from_square);
          }
          if (cap) s += "x";
          s += squareName(m.to_square);
        }
      }
      this.push(m);
      if (this.is_checkmate()) s += "#";
      else if (this.is_check()) s += "+";
      this.pop();
      return s;
    }
  }

  const SQUARES = Array.from({ length: 64 }, (_, i) => i);

  const chess = {
    WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, SQUARES,
    Board, Move, Piece, square, square_file: squareFile, square_rank: squareRank,
    square_name: squareName, parse_square: parseSquare,
  };
  // named squares: chess.A1 ... chess.H8
  for (let s = 0; s < 64; s++) chess[squareName(s).toUpperCase()] = s;

  root.chess = chess;
  if (typeof module !== "undefined") module.exports = chess;
})(typeof window !== "undefined" ? window : globalThis);
