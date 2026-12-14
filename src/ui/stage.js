// The stage: notes falling onto a piano keyboard, drawn on one canvas.
// The keyboard is also the on-screen piano (multi-touch, glissando).
import { isBlack, label as noteLabel, pitchClass } from '../core/theory.js';

export const THEMES = {
  aurora: { name: 'Norrsken', R: '#ffb648', L: '#6ea0ff', bg: ['#070913', '#0e1230'], glow: true },
  skog: { name: 'Skog', R: '#d4f06a', L: '#35d6a6', bg: ['#06100d', '#0c2420'], glow: true },
  neon: { name: 'Neon', R: '#ff62d2', L: '#4de3ff', bg: ['#0b0614', '#1a0d33'], glow: true },
  klassisk: { name: 'Klassisk', R: '#f3efe4', L: '#a9b6e0', bg: ['#101116', '#16181f'], glow: false },
};

const GOOD = '#5fe39a';
const BAD = '#ff6b6b';
const WARN = '#ffd166';
const BLACK_OFFSET = { 1: -0.08, 3: 0.08, 6: -0.1, 8: 0, 10: 0.1 };

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function mix(hex, other, t) {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(other.slice(1), 16);
  const ch = (shift) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export class Stage {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onDown?:(midi:number)=>void, onUp?:(midi:number)=>void}} [handlers] on-screen piano callbacks
   */
  constructor(canvas, { onDown, onUp } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onDown = onDown;
    this.onUp = onUp;
    this.theme = THEMES.aurora;
    this.opts = {
      labels: 'keys', // none | keys | notes | both
      noteNames: 'intl',
      fingering: true,
      visibleBeats: 8,
      keyHints: null, // Map midi -> computer key label
      trails: false, // free play: played notes rise from the keys
      dimOthers: true, // app-played notes are drawn fainter than the student's
      kbShare: 0, // 0 = normal keyboard height; 0.8 = keyboard fills 80 % of the stage
      reduceMotion: false,
      flats: false,
    };
    this.notes = [];
    this.barStarts = [];
    this.firstBarNumber = 1;
    this.maxDur = 1;
    this.loop = null;
    /** note id -> 'hit' | 'early' | 'late' | 'missed' | 'helped' | 'corrected' */
    this.noteState = new Map();
    /** predicate: is this note played by the student (true) or by the app (false)? */
    this.isPracticed = () => true;
    this.held = new Map(); // midi -> { good: boolean|null }
    this.pending = new Set(); // keys the music is waiting for
    this.hints = new Set(); // keys shown as an explicit hint
    this.marks = [];
    this.particles = [];
    this.trails = [];
    this.pointers = new Map();
    this.lo = 48;
    this.hi = 84;
    this.keys = new Map();
    this.pulse = 0;
    this._prevBeat = 0;
    this._bindPointer();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  destroy() {
    this.observer.disconnect();
  }

  setTheme(name) {
    this.theme = THEMES[name] || THEMES.aurora;
    this._bg = null;
  }

  setOptions(opts) {
    const relayout = 'kbShare' in opts && opts.kbShare !== this.opts.kbShare;
    Object.assign(this.opts, opts);
    if (relayout) this._layoutKeys();
  }

  /** Show a score. `isPracticed(note)` tells student notes from app-played ones. */
  setScore(score, isPracticed = () => true) {
    this.notes = score ? [...score.notes, ...score.backing.map((n, i) => ({ ...n, id: `b${i}`, backing: true }))] : [];
    this.notes.sort((a, b) => a.start - b.start);
    this.barStarts = score ? score.barStarts : [];
    this.firstBarNumber = score ? score.firstBarNumber : 1;
    this.maxDur = this.notes.reduce((m, n) => Math.max(m, n.dur), 1);
    this.isPracticed = isPracticed;
    this.noteState.clear();
    this.opts.flats = score ? score.fifths < 0 : false;
  }

  /** Keyboard range. Grows to whole white keys and at least two octaves. */
  setRange(lo, hi) {
    lo -= 2;
    hi += 2;
    while (hi - lo < 24) {
      if (lo > 21) lo--;
      if (hi - lo < 24 && hi < 108) hi++;
    }
    while (isBlack(lo)) lo--;
    while (isBlack(hi)) hi++;
    this.lo = Math.max(21, lo);
    this.hi = Math.min(108, hi);
    this._layoutKeys();
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr;
    this.W = w;
    this.H = h;
    this._bg = null;
    this._layoutKeys();
  }

  _layoutKeys() {
    if (!this.W) return;
    const whites = [];
    for (let m = this.lo; m <= this.hi; m++) if (!isBlack(m)) whites.push(m);
    const ww = this.W / whites.length;
    this.whiteW = ww;
    // kbShare: the keyboard takes this part of the height (full-screen piano on phones).
    const share = this.opts.kbShare;
    this.kbH = share ? Math.round(Math.max(64, this.H * share)) : Math.round(Math.max(64, Math.min(ww * 4.4, 210, this.H * 0.38)));
    this._bg = null;
    this.blackH = this.kbH * 0.62;
    this.hitY = this.H - this.kbH;
    this.keys.clear();
    whites.forEach((m, i) => this.keys.set(m, { midi: m, black: false, x: i * ww, w: ww }));
    const bw = ww * 0.6;
    for (let m = this.lo; m <= this.hi; m++) {
      if (!isBlack(m)) continue;
      const right = this.keys.get(m + 1);
      if (!right) continue;
      this.keys.set(m, { midi: m, black: true, x: right.x - bw / 2 + BLACK_OFFSET[pitchClass(m)] * ww, w: bw });
    }
  }

  /** MIDI pitch of the key at canvas position (x, y), or null above the keyboard. */
  keyAt(x, y) {
    if (y < this.hitY) return null;
    if (y < this.hitY + this.blackH) {
      for (const k of this.keys.values()) if (k.black && x >= k.x && x <= k.x + k.w) return k.midi;
    }
    for (const k of this.keys.values()) if (!k.black && x >= k.x && x < k.x + k.w) return k.midi;
    return null;
  }

  _bindPointer() {
    const c = this.canvas;
    const pos = (e) => {
      const r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const release = (e) => {
      const midi = this.pointers.get(e.pointerId);
      if (midi == null) return;
      this.pointers.delete(e.pointerId);
      if (![...this.pointers.values()].includes(midi)) this.onUp?.(midi);
    };
    c.addEventListener('pointerdown', (e) => {
      const midi = this.keyAt(...pos(e));
      if (midi == null) return;
      e.preventDefault();
      c.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, midi);
      this.onDown?.(midi);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const midi = this.keyAt(...pos(e));
      const prev = this.pointers.get(e.pointerId);
      if (midi == null || midi === prev) return;
      this.pointers.set(e.pointerId, midi);
      if (![...this.pointers.values()].includes(prev)) this.onUp?.(prev);
      this.onDown?.(midi);
    });
    c.addEventListener('pointerup', release);
    c.addEventListener('pointercancel', release);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---- feedback -------------------------------------------------------------

  /** A key went down. good: true (expected), false (wrong), null (free playing). */
  press(midi, good = null, hand = null) {
    this.held.set(midi, { good, hand });
    if (this.opts.trails) this.trails.push({ midi, from: performance.now(), to: null, hand });
  }

  releaseKey(midi) {
    this.held.delete(midi);
    const now = performance.now();
    for (const t of this.trails) if (t.midi === midi && t.to == null) t.to = now;
  }

  /** Sparks where a note lands. */
  burst(midi, color, count = 12) {
    const k = this.keys.get(midi);
    if (!k || this.opts.reduceMotion) return;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: k.x + k.w / 2 + (Math.random() - 0.5) * k.w,
        y: this.hitY,
        vx: (Math.random() - 0.5) * 90,
        vy: -60 - Math.random() * 170,
        life: 0.5 + Math.random() * 0.5,
        age: 0,
        size: 1.2 + Math.random() * 2.2,
        color,
      });
    }
    if (this.particles.length > 500) this.particles.splice(0, this.particles.length - 500);
  }

  /** A short symbol or word floating up from a key: ✓, ✕, "tidigt", "sent". */
  mark(midi, text, kind = 'good') {
    const k = this.keys.get(midi);
    if (!k) return;
    this.marks.push({ x: k.x + k.w / 2, y: this.hitY - 14, text, color: kind === 'good' ? GOOD : kind === 'bad' ? BAD : WARN, age: 0 });
    if (this.marks.length > 40) this.marks.shift();
  }

  setNoteState(id, state) {
    this.noteState.set(id, state);
  }

  clearNoteStates(fromBeat = -Infinity) {
    if (fromBeat === -Infinity) return this.noteState.clear();
    for (const n of this.notes) if (n.start >= fromBeat - 1e-6) this.noteState.delete(n.id);
  }

  // ---- drawing ----------------------------------------------------------------

  /**
   * @param {number} beat current clock position
   * @param {number} dt seconds since the previous frame
   * @param {boolean} live true while music is moving (app-played notes light their keys)
   */
  draw(beat, dt = 0.016, live = true) {
    if (!this.W) return;
    const ctx = this.ctx;
    const { W, hitY } = this;
    this.pulse += dt;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (!this._bg) {
      this._bg = ctx.createLinearGradient(0, 0, 0, hitY);
      this._bg.addColorStop(0, this.theme.bg[0]);
      this._bg.addColorStop(1, this.theme.bg[1]);
    }
    ctx.fillStyle = this._bg;
    ctx.fillRect(0, 0, W, this.H);

    this._drawLanes(ctx);
    const ppb = hitY / this.opts.visibleBeats;
    this._drawBars(ctx, beat, ppb);
    const sounding = this._drawNotes(ctx, beat, ppb, live);
    if (this.opts.trails) this._drawTrails(ctx);
    this._drawHitLine(ctx, sounding);
    this._drawParticles(ctx, dt);
    this._drawKeyboard(ctx, sounding);
    this._drawMarks(ctx, dt);
  }

  _drawLanes(ctx) {
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (const k of this.keys.values()) if (k.black) ctx.fillRect(k.x, 0, k.w, this.hitY);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const k of this.keys.values()) {
      if (k.black || pitchClass(k.midi) !== 0) continue;
      ctx.moveTo(Math.round(k.x) + 0.5, 0);
      ctx.lineTo(Math.round(k.x) + 0.5, this.hitY);
    }
    ctx.stroke();
  }

  _drawBars(ctx, beat, ppb) {
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    for (let i = 0; i < this.barStarts.length; i++) {
      const y = this.hitY - (this.barStarts[i] - beat) * ppb;
      if (y < -2 || y > this.hitY) continue;
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(this.W, Math.round(y) + 0.5);
      ctx.stroke();
      if (i < this.barStarts.length - 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.32)';
        ctx.fillText(String(i + this.firstBarNumber), 6, y - 3);
      }
    }
    if (this.loop) {
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      const yTo = this.hitY - (this.loop.to - beat) * ppb;
      const yFrom = this.hitY - (this.loop.from - beat) * ppb;
      if (yTo > 0) ctx.fillRect(0, 0, this.W, Math.min(yTo, this.hitY));
      if (yFrom < this.hitY) ctx.fillRect(0, Math.max(0, yFrom), this.W, this.hitY - Math.max(0, yFrom));
    }
  }

  _drawNotes(ctx, beat, ppb, live) {
    const sounding = new Map(); // midi -> colour, for keys the app is playing
    const { hitY, opts, theme } = this;
    const horizon = beat + opts.visibleBeats;
    // first note that can still be visible
    let lo = 0;
    let hi = this.notes.length;
    const from = beat - this.maxDur - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.notes[mid].start < from) lo = mid + 1;
      else hi = mid;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.W, hitY);
    ctx.clip();
    const fontSize = Math.max(9, Math.min(15, this.whiteW * 0.42));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let i = lo; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.start > horizon) break;
      const k = this.keys.get(n.midi);
      if (!k) continue;
      const yBottom = hitY - (n.start - beat) * ppb;
      const height = Math.max(6, n.dur * ppb - 3);
      const yTop = yBottom - height;
      if (yTop > hitY) continue;
      const practiced = !n.backing && this.isPracticed(n);
      const bright = practiced || !opts.dimOthers;
      const state = this.noteState.get(n.id);
      const base = n.hand === 'L' ? theme.L : theme.R;
      let color = base;
      let alpha = bright ? 1 : 0.42;
      if (state === 'missed') {
        color = '#7c8194';
        alpha = 0.55;
      } else if (state === 'unjudged') {
        color = mix(base, '#7c8194', 0.5);
        alpha = 0.6;
      } else if (state === 'helped' || state === 'corrected' || state === 'early' || state === 'late') {
        color = mix(base, '#ffffff', 0.25);
      } else if (state === 'hit') {
        color = mix(base, '#ffffff', 0.45);
      }
      const inset = k.black ? 1 : Math.max(1.5, k.w * 0.12);
      const x = k.x + inset;
      const w = k.w - inset * 2;
      const playing = n.start <= beat && n.start + n.dur > beat;
      if (playing && live && (!practiced || state)) sounding.set(n.midi, base);
      // sparks when an app-played note lands
      if (live && !practiced && n.start > this._prevBeat && n.start <= beat && beat - this._prevBeat < 1) this.burst(n.midi, base, bright ? 8 : 3);

      ctx.globalAlpha = alpha;
      if (theme.glow && !opts.reduceMotion && bright && state !== 'missed') {
        ctx.shadowColor = rgba(base, 0.9);
        ctx.shadowBlur = playing ? 22 : 10;
      }
      const grad = ctx.createLinearGradient(0, yTop, 0, yBottom);
      grad.addColorStop(0, k.black ? mix(color, '#000000', 0.4) : mix(color, '#000000', 0.22));
      grad.addColorStop(1, color);
      ctx.fillStyle = grad;
      roundRect(ctx, x, yTop, w, height, n.hand === 'L' ? 3 : Math.min(7, w / 2));
      ctx.fill();
      ctx.shadowBlur = 0;
      if (n.hand === 'L' && w > 7) {
        // left-hand notes carry a centre stripe, so hands differ by more than colour
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.fillRect(x + w / 2 - 1, yTop + 3, 2, Math.max(0, height - 6));
      }
      if (state === 'missed' && height > 12) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
        ctx.fillText('✕', x + w / 2, yBottom - 2);
      } else if (bright && height > fontSize + 4 && w > 9) {
        let text = '';
        if (opts.fingering && n.finger) text = String(n.finger);
        else if (opts.labels === 'notes' || opts.labels === 'both') text = noteLabel(n.midi, opts.noteNames, opts.flats);
        if (text) {
          ctx.fillStyle = 'rgba(10,12,24,0.85)';
          ctx.font = `700 ${text.length > 2 ? fontSize * 0.72 : fontSize}px system-ui, sans-serif`;
          ctx.fillText(text, x + w / 2, yBottom - 3);
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    this._prevBeat = beat;
    return sounding;
  }

  _drawTrails(ctx) {
    const now = performance.now();
    const speed = this.hitY / 4000; // px per ms
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.W, this.hitY);
    ctx.clip();
    this.trails = this.trails.filter((t) => t.to == null || (now - t.to) * speed < this.hitY + 20);
    for (const t of this.trails) {
      const k = this.keys.get(t.midi);
      if (!k) continue;
      const color = t.hand === 'L' ? this.theme.L : this.theme.R;
      const yBottom = this.hitY - (t.to == null ? 0 : (now - t.to) * speed);
      const yTop = this.hitY - (now - t.from) * speed;
      const inset = k.black ? 1 : Math.max(1.5, k.w * 0.12);
      if (this.theme.glow && !this.opts.reduceMotion) {
        ctx.shadowColor = rgba(color, 0.9);
        ctx.shadowBlur = 14;
      }
      const grad = ctx.createLinearGradient(0, yTop, 0, yBottom);
      grad.addColorStop(0, rgba(color, 0.25));
      grad.addColorStop(1, color);
      ctx.fillStyle = grad;
      roundRect(ctx, k.x + inset, yTop, k.w - inset * 2, Math.max(4, yBottom - yTop), 5);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawHitLine(ctx, sounding) {
    const { hitY, W, theme } = this;
    // beams of light above keys that are sounding
    const beams = new Map(sounding);
    for (const [midi, h] of this.held) {
      beams.set(midi, h.good === false ? BAD : h.hand === 'L' ? theme.L : h.hand === 'R' ? theme.R : beams.get(midi) || '#cfd6ff');
    }
    if (!this.opts.reduceMotion) {
      for (const [midi, color] of beams) {
        const k = this.keys.get(midi);
        if (!k) continue;
        const g = ctx.createLinearGradient(0, hitY - 150, 0, hitY);
        g.addColorStop(0, rgba(color.startsWith('#') ? color : '#ffffff', 0));
        g.addColorStop(1, rgba(color.startsWith('#') ? color : '#ffffff', 0.34));
        ctx.fillStyle = g;
        ctx.fillRect(k.x, hitY - 150, k.w, 150);
      }
    }
    const line = ctx.createLinearGradient(0, 0, W, 0);
    line.addColorStop(0, rgba(theme.L, 0.9));
    line.addColorStop(1, rgba(theme.R, 0.9));
    ctx.fillStyle = line;
    ctx.fillRect(0, hitY - 2, W, 2);
  }

  _drawParticles(ctx, dt) {
    if (!this.particles.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this.particles = this.particles.filter((p) => (p.age += dt) < p.life);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 140 * dt;
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawMarks(ctx, dt) {
    if (!this.marks.length) return;
    this.marks = this.marks.filter((m) => (m.age += dt) < 0.9);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const m of this.marks) {
      const t = m.age / 0.9;
      ctx.globalAlpha = 1 - t * t;
      ctx.font = `800 ${m.text.length > 1 ? 13 : 20}px system-ui, sans-serif`;
      const y = m.y - t * 34;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(5,6,14,0.85)';
      ctx.strokeText(m.text, m.x, y);
      ctx.fillStyle = m.color;
      ctx.fillText(m.text, m.x, y);
    }
    ctx.globalAlpha = 1;
  }

  _keyFill(k, sounding) {
    const held = this.held.get(k.midi);
    if (held) {
      if (held.good === false) return BAD;
      if (held.hand) return held.hand === 'L' ? this.theme.L : this.theme.R;
      return held.good ? GOOD : '#b9c4ff';
    }
    return sounding.get(k.midi) || null;
  }

  _drawKeyboard(ctx, sounding) {
    const { hitY, kbH, blackH, opts } = this;
    const pulse = 0.55 + 0.45 * Math.sin(this.pulse * 5);
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, hitY, this.W, kbH);
    const showNames = opts.labels === 'keys' || opts.labels === 'both';
    const nameSize = Math.max(9, Math.min(14, this.whiteW * 0.4));
    ctx.textAlign = 'center';

    for (const k of this.keys.values()) {
      if (k.black) continue;
      const fill = this._keyFill(k, sounding);
      const g = ctx.createLinearGradient(0, hitY, 0, hitY + kbH);
      if (fill) {
        g.addColorStop(0, mix(fill, '#ffffff', 0.15));
        g.addColorStop(1, mix(fill, '#ffffff', 0.55));
      } else {
        g.addColorStop(0, '#dcd8cf');
        g.addColorStop(0.12, '#f6f3ec');
        g.addColorStop(1, '#fdfbf6');
      }
      ctx.fillStyle = g;
      roundRect(ctx, k.x + 0.75, hitY + 1, k.w - 1.5, kbH - 3, Math.min(5, k.w * 0.2));
      ctx.fill();
      this._decorateKey(ctx, k, pulse, hitY + kbH - 10, nameSize, showNames, '#2a2d3d');
    }
    for (const k of this.keys.values()) {
      if (!k.black) continue;
      const fill = this._keyFill(k, sounding);
      const g = ctx.createLinearGradient(0, hitY, 0, hitY + blackH);
      if (fill) {
        g.addColorStop(0, mix(fill, '#000000', 0.35));
        g.addColorStop(1, fill);
      } else {
        g.addColorStop(0, '#0b0c12');
        g.addColorStop(0.85, '#24262f');
        g.addColorStop(1, '#101117');
      }
      ctx.fillStyle = g;
      roundRect(ctx, k.x, hitY, k.w, blackH, Math.min(4, k.w * 0.25));
      ctx.fill();
      this._decorateKey(ctx, k, pulse, hitY + blackH - 8, nameSize * 0.85, false, '#f0f0f6');
    }
  }

  _decorateKey(ctx, k, pulse, baseY, size, showName, ink) {
    const cx = k.x + k.w / 2;
    const held = this.held.get(k.midi);
    const pending = this.pending.has(k.midi);
    const hint = this.hints.has(k.midi);
    ctx.textBaseline = 'alphabetic';
    if (pending || hint) {
      // the key the music is waiting for: a ring, plus the name when hinted
      const r = Math.min(k.w * 0.32, 11);
      ctx.lineWidth = hint ? 3 : 2;
      ctx.strokeStyle = rgba(hint ? '#ffd166' : '#5fe39a', hint ? 0.55 + 0.45 * pulse : 0.9);
      ctx.beginPath();
      ctx.arc(cx, baseY - r - (k.black ? 2 : 16), r, 0, Math.PI * 2);
      ctx.stroke();
      if (hint) {
        ctx.fillStyle = rgba('#ffd166', 0.3 + 0.3 * pulse);
        ctx.fill();
      }
    }
    if (held && held.good === false) {
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${size + 3}px system-ui, sans-serif`;
      ctx.fillText('✕', cx, baseY - (k.black ? 4 : 18));
    }
    const hintKey = this.opts.keyHints?.get(k.midi);
    if (hintKey && !k.black) {
      ctx.fillStyle = 'rgba(42,45,61,0.5)';
      ctx.font = `600 ${size * 0.85}px system-ui, sans-serif`;
      ctx.fillText(hintKey, cx, baseY - size - 20);
    } else if (hintKey) {
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = `600 ${size * 0.85}px system-ui, sans-serif`;
      ctx.fillText(hintKey, cx, this.hitY + 14);
    }
    if (k.black) return;
    const isC = pitchClass(k.midi) === 0;
    if (showName || hint || isC) {
      ctx.fillStyle = hint ? '#000000' : isC ? ink : rgba('#2a2d3d', 0.62);
      ctx.font = `${isC || hint ? 700 : 500} ${size}px system-ui, sans-serif`;
      const name = noteLabel(k.midi, this.opts.noteNames, this.opts.flats);
      ctx.fillText(isC && this.opts.noteNames !== 'solfege' ? name + (Math.floor(k.midi / 12) - 1) : name, cx, baseY);
    }
  }
}
