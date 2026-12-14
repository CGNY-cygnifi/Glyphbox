// The staff view: a real score with clefs, key and time signature, barlines,
// rests, accidentals, beams, ties, optional fingering, chord symbols and a cursor
// that follows the shared playback clock. Two layouts:
//   strip  one endless system that scrolls sideways (shown above the falling notes)
//   page   systems wrapped to the width, scrolling down as the music moves on
import { engrave, noteShape, beamGroups } from '../core/engrave.js';
import { label } from '../core/theory.js';
import { loadCss } from './dom.js';
import * as G from './glyphs.js';

loadCss('src/ui/staff.css');

const EPS = 1e-6;
const f = (n) => Math.round(n * 100) / 100;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const esc = (text) => String(text).replace(/[<&>]/g, '');
const MARKS = { missed: '✕', wrong: '✕', early: '‹', late: '›', helped: '?', corrected: '~', unjudged: '–' };

export class Staff {
  /**
   * @param {HTMLElement} container
   * @param {object} score a Score from core/score.js
   * @param {{strip?:boolean, fingering?:boolean, names?:boolean, noteNames?:string, scale?:number, follow?:boolean, onBar?:(bar:number)=>void}} [opts]
   */
  constructor(container, score, opts = {}) {
    this.container = container;
    this.score = score;
    this.opts = { strip: false, fingering: true, names: false, noteNames: 'intl', scale: 1, follow: true, onBar: null, ...opts };
    this.model = engrave(score);
    this.states = new Map();
    this.practiced = null;
    this.range = null;
    this.beat = 0;
    this.inner = document.createElement('div');
    this.inner.className = 'staff-inner';
    this.plate = document.createElement('div');
    this.plate.className = 'staff-plate';
    container.classList.add('staff-host');
    container.append(this.inner, this.plate);
    this._onClick = (e) => {
      const bar = e.target.closest?.('[data-bar]');
      if (bar) this.opts.onBar?.(Number(bar.dataset.bar));
    };
    container.addEventListener('click', this._onClick);
    this._width = 0;
    this._ro = new ResizeObserver(() => {
      const w = container.clientWidth;
      if (w && Math.abs(w - this._width) > 2) this.render();
    });
    this._ro.observe(container);
    this.render();
  }

  destroy() {
    this._ro.disconnect();
    this.container.removeEventListener('click', this._onClick);
    this.container.classList.remove('staff-host');
    this.inner.remove();
    this.plate.remove();
  }

  setOptions(patch) {
    let changed = false;
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined && this.opts[key] !== value) {
        this.opts[key] = value;
        changed = true;
      }
    }
    if (changed) this.render();
  }

  setLayout(strip) {
    this.setOptions({ strip: Boolean(strip) });
  }

  /** Notes the student plays; everything else is drawn lighter. */
  setPracticed(ids) {
    this.practiced = ids && ids.size ? ids : null;
    this._applyDim();
  }

  /** Shade the bars that are being practised (beats), or null for the whole piece. */
  setRange(from, to) {
    this.range = from == null ? null : { from, to };
    this._applyRange();
  }

  setNoteState(id, state) {
    this.states.set(id, state);
    this._applyState(id, state);
  }

  /** Forget feedback for notes from `fromBeat` on (or all of it). */
  clearStates(fromBeat = -Infinity) {
    for (const id of [...this.states.keys()]) {
      const note = this.score.notes[id];
      if (!note || note.start >= fromBeat - EPS) {
        this.states.delete(id);
        this._applyState(id, null);
      }
    }
  }

  // ---- layout -----------------------------------------------------------------

  render() {
    const { strip, scale } = this.opts;
    const m = this.model;
    const score = this.score;
    const W = (this._width = this.container.clientWidth || 800);
    const spPx = (strip ? (W < 620 ? 6.400 : 7.600) : W < 620 ? 6.800 : 8.400) * (scale || 1);
    const z = (this.z = spPx / 10);
    const grand = m.staves.length > 1;
    const hasChords = score.chords.some((c) => c.symbol);
    const names = this.opts.names;
    const fingering = this.opts.fingering;

    // vertical metrics, in units
    const above = Math.max(strip ? 24 : 30, m.staves[0].up + (fingering ? 24 : 14)) + (hasChords ? 13 : 0);
    const gap = grand ? Math.max(strip ? 52 : 62, m.staves[0].down + m.staves[1].up + (names ? 38 : 24)) : 0;
    const last = m.staves.at(-1);
    const below = Math.max(strip ? 18 : 26, last.down + (fingering && last.hand === 'L' ? 24 : 12) + (names ? 14 : 0));
    const sysH = above + 40 + (grand ? gap + 40 : 0) + below;
    const staffTops = m.staves.map((_, i) => above + i * (40 + gap));

    const keyWidth = Math.abs(m.fifths) ? Math.abs(m.fifths) * 9.500 + 6 : 0;
    const left = grand ? 14 : 8;
    const headWidth = (withTime) => 34 + keyWidth + (withTime ? 28 : 0) + 4;

    // systems
    const systems = [];
    if (strip) {
      systems.push({ bars: m.bars.map((_, i) => i), stretch: 1, withTime: true });
    } else {
      const avail = W / z - left - 10;
      let current = null;
      m.bars.forEach((bar, i) => {
        if (current && current.used + bar.width > current.room) current = null;
        if (!current) {
          const withTime = !systems.length;
          current = { bars: [], used: 0, room: avail - headWidth(withTime), withTime, stretch: 1 };
          systems.push(current);
        }
        current.bars.push(i);
        current.used += bar.width;
      });
      systems.forEach((sys, i) => {
        const full = sys.room / sys.used;
        sys.stretch = i === systems.length - 1 ? Math.min(full, 1.250) : full;
      });
    }

    let svg = '';
    let top = '';
    this.anchors = [];
    this.sys = [];
    this.marksAt = new Map();
    const tiesFrom = new Map(); // group -> { x, ys, up, sys }
    const pulse = score.time.pulse || 1;
    const firstNumber = score.firstBarNumber ?? 1;
    let y0 = strip ? 0 : 6;
    let totalWidth = 0;

    systems.forEach((sys, si) => {
      const head = headWidth(sys.withTime);
      let x = left + head;
      const sysInfo = { y: y0, height: sysH, from: m.bars[sys.bars[0]].start, to: 0, x0: left, x1: 0, anchors: [], bars: [] };
      const tops = staffTops.map((t) => y0 + t);
      const yTop = tops[0];
      const yBottom = tops.at(-1) + 40;
      let body = '';

      // header: clefs, key, time
      m.staves.forEach((st, i) => {
        body += G.clefGlyph(st.clef, left + 16, tops[i]);
        body += G.keySignature(m.fifths, st.clef, left + 30, tops[i]).svg;
        if (sys.withTime) body += G.timeSignature(`${score.time.num}/${score.time.den}`, left + 34 + keyWidth + 12, tops[i]);
      });
      if (grand) body += G.brace(left - 5, yTop, yBottom - yTop);

      for (const b of sys.bars) {
        const bar = m.bars[b];
        const bw = bar.width * sys.stretch;
        const colX = (c) => x + bar.columns[c].x * sys.stretch;
        sysInfo.bars.push({ index: b, x, w: bw });
        for (const c of bar.columns) sysInfo.anchors.push([bar.start + c.rel, x + c.x * sys.stretch]);

        // bar number
        const number = firstNumber + b;
        if (number > 0 && (strip || b === sys.bars[0]) && b > 0) body += `<text class="barnum" x="${f(x + 3)}" y="${f(yTop - 5)}">${number}</text>`;

        m.staves.forEach((st, sti) => {
          const sy = tops[sti];
          const pieces = st.bars[b];
          const infos = pieces.map((p) => {
            const px = p.full ? x + bw / 2 : colX(p.col);
            if (p.kind === 'rest') return { p, x: px };
            const ys = p.tones.map((tone) => sy + tone.y);
            const hi = Math.min(...ys);
            const lo = Math.max(...ys);
            return { p, x: px, ys, hi, lo, shape: noteShape(p.dur), up: (hi + lo) / 2 > sy + 20 + EPS, tip: null, beamed: false };
          });
          const stemX = (n) => n.x + (n.up ? 6.100 : -6.100);

          // beams
          for (const group of beamGroups(pieces, pulse)) {
            const members = group.map((i) => infos[i]);
            const mean = members.reduce((sum, n) => sum + (n.hi + n.lo) / 2, 0) / members.length;
            const up = mean > sy + 20;
            members.forEach((n) => (n.up = up));
            const first = members[0];
            const lastM = members.at(-1);
            const x1 = stemX(first);
            const x2 = stemX(lastM);
            const tipOf = (n) => (up ? n.hi - 31 : n.lo + 31);
            const slope = clamp((tipOf(lastM) - tipOf(first)) / Math.max(1, x2 - x1), -0.220, 0.220);
            let base = tipOf(first);
            let shift = 0;
            for (const n of members) {
              const line = base + slope * (stemX(n) - x1);
              const spare = up ? n.hi - 27 - line : line - (n.lo + 27);
              if (spare < shift) shift = spare;
            }
            base += up ? shift : -shift;
            const at = (px) => base + slope * (px - x1);
            members.forEach((n) => {
              n.tip = at(stemX(n));
              n.beamed = true;
            });
            const th = up ? 5 : -5;
            const beam = (a, b2, offset) =>
              `<path d="M${f(a - 0.700)} ${f(at(a) + offset)}L${f(b2 + 0.700)} ${f(at(b2) + offset)}L${f(b2 + 0.700)} ${f(at(b2) + offset + th)}L${f(a - 0.700)} ${f(at(a) + offset + th)}Z"/>`;
            body += beam(x1, x2, 0);
            const second = up ? 8 : -8;
            members.forEach((n, i) => {
              if (n.shape.flags < 2) return;
              const next = members[i + 1];
              const prev = members[i - 1];
              if (next && next.shape.flags >= 2) body += beam(stemX(n), stemX(next), second);
              else if (!(prev && prev.shape.flags >= 2)) body += prev ? beam(stemX(n) - 9, stemX(n), second) : beam(stemX(n), stemX(n) + 9, second);
            });
            if (members.every((n) => n.shape.triplet)) {
              body += `<text class="tuplet" x="${f((x1 + x2) / 2)}" y="${f(at((x1 + x2) / 2) + (up ? -4 : 12))}">3</text>`;
            }
          }

          for (const n of infos) {
            const p = n.p;
            if (p.kind === 'rest') {
              body += `<g class="${st.cue ? 'cue' : ''}">${G.rest(p.full ? 4 : p.dur, n.x, sy)}${[3, 1.5, 0.75].includes(p.dur) && !p.full ? `<circle cx="${f(n.x + 9)}" cy="${f(sy + 25)}" r="1.600"/>` : ''}</g>`;
              continue;
            }
            const { shape, up } = n;
            // heads, accidentals, dots – one group per note so feedback can colour it
            let prevDi = null;
            let prevShift = false;
            let accCount = 0;
            const order = up ? p.tones.map((_, i) => i) : p.tones.map((_, i) => p.tones.length - 1 - i);
            const shiftOf = new Map();
            for (const i of order) {
              const tone = p.tones[i];
              const isSecond = prevDi != null && Math.abs(tone.di - prevDi) === 1 && !prevShift;
              shiftOf.set(i, isSecond);
              prevShift = isSecond;
              prevDi = tone.di;
            }
            const anyShift = [...shiftOf.values()].some(Boolean);
            p.tones.forEach((tone, i) => {
              const y = n.ys[i];
              const hx = n.x + (shiftOf.get(i) ? (up ? 12.200 : -12.200) : 0);
              let inner = G.notehead(shape.head, hx, y);
              if (tone.acc != null) {
                inner += G.accidental(tone.acc, n.x - 15 - (accCount % 2) * 9 - (anyShift && !up ? 12 : 0), y);
                accCount++;
              }
              if (shape.dots) inner += `<circle cx="${f(n.x + 11 + (anyShift && up ? 12 : 0))}" cy="${f(y - ((tone.di - G.CLEF_BASE[st.clef]) % 2 === 0 ? 5 : 0))}" r="1.700"/>`;
              body += G.ledgerLines(tone.di, st.clef, hx, sy);
              body += `<g class="n${st.cue ? ' cue' : ''}" data-id="${tone.note.id}">${inner}</g>`;
              if (!this.marksAt.has(tone.note.id)) this.marksAt.set(tone.note.id, { x: n.x, y: Math.min(sy - 4, n.hi - 12) });
            });
            // stem and flags
            if (shape.stem) {
              const sx = stemX(n);
              const from = up ? n.lo : n.hi;
              if (n.tip == null) {
                n.tip = up ? n.hi - 33 : n.lo + 33;
                if (up && n.tip > sy + 20) n.tip = sy + 20;
                if (!up && n.tip < sy + 20) n.tip = sy + 20;
              }
              body += `<line class="stem${st.cue ? ' cue' : ''}" x1="${f(sx)}" x2="${f(sx)}" y1="${f(from)}" y2="${f(n.tip)}"/>`;
              if (!n.beamed && shape.flags) body += G.flag(sx, n.tip, up, shape.flags);
              if (!n.beamed && shape.triplet) body += `<text class="tuplet" x="${f(n.x)}" y="${f(up ? n.tip - 4 : n.tip + 12)}">3</text>`;
            }
            // ties
            if (p.tied) {
              const from = tiesFrom.get(p.group);
              const below = up;
              for (const y of n.ys) {
                const ty = y + (below ? 7 : -7);
                if (from && from.sys === si) body += G.tie(from.x + 8, n.x - 8, ty, below);
                else {
                  body += G.tie(n.x - 24, n.x - 8, ty, below);
                  if (from) svg += G.tie(from.x + 8, from.x + 24, ty - y0 + from.y0, below);
                }
              }
            }
            if (p.tieNext) tiesFrom.set(p.group, { x: n.x, sys: si, y0 });
            // fingering and note names
            if (p.first && fingering) {
              const fingers = p.tones.filter((tone) => tone.note.finger);
              if (fingers.length) {
                if (st.hand === 'L') {
                  let fy = Math.max(n.lo + 17, (!up && n.tip ? n.tip : 0) + 12, sy + 40 + 14);
                  for (const tone of fingers) {
                    top += `<text class="finger" x="${f(n.x)}" y="${f(fy)}">${esc(tone.note.finger)}</text>`;
                    fy += 10;
                  }
                } else {
                  let fy = Math.min(n.hi - 10, (up && n.tip != null ? n.tip : Infinity) - 5, sy - 7);
                  for (const tone of fingers.slice().reverse()) {
                    top += `<text class="finger" x="${f(n.x)}" y="${f(fy)}">${esc(tone.note.finger)}</text>`;
                    fy -= 10;
                  }
                }
              }
            }
            if (p.first && names) {
              const text = p.tones.map((tone) => label(tone.note.midi, this.opts.noteNames, m.fifths < 0)).join(' ');
              top += `<text class="name" x="${f(n.x)}" y="${f(sy + 40 + st.down + 13 + (fingering && st.hand === 'L' ? 12 : 0))}">${esc(text)}</text>`;
            }
          }
        });

        x += bw;
        // barline (the last one is a final double barline)
        const finalBar = b === m.bars.length - 1;
        body += `<line class="barline" x1="${f(x)}" x2="${f(x)}" y1="${f(yTop)}" y2="${f(yBottom)}"/>`;
        if (finalBar) body += `<rect x="${f(x + 3)}" y="${f(yTop)}" width="3.600" height="${f(yBottom - yTop)}"/>`;
      }

      sysInfo.x1 = x;
      sysInfo.to = m.bars[sys.bars.at(-1)].start + m.bars[sys.bars.at(-1)].length;
      sysInfo.anchors.push([sysInfo.to, x]);
      sysInfo.headRight = left + head;
      sysInfo.tops = tops;
      this.sys.push(sysInfo);

      // staff lines and the opening barline
      let frame = '';
      for (const t of tops) frame += G.staffLines(left, t, x - left);
      frame += `<line class="barline" x1="${left}" x2="${left}" y1="${f(yTop)}" y2="${f(yBottom)}"/>`;

      // chord symbols above the system
      let chords = '';
      let lastSymbol = null;
      for (const c of score.chords) {
        if (!c.symbol || c.start < sysInfo.from - EPS || c.start >= sysInfo.to - EPS) continue;
        if (c.symbol === lastSymbol) continue;
        lastSymbol = c.symbol;
        chords += `<text class="chordsym" x="${f(this._xIn(sysInfo, c.start) - 5)}" y="${f(y0 + 13)}">${esc(c.symbol)}</text>`;
      }

      // clickable bars (drawn last so they are on top)
      let hits = '';
      for (const bar of sysInfo.bars) {
        hits += `<rect class="bar" data-bar="${bar.index}" x="${f(bar.x)}" y="${f(yTop - 12)}" width="${f(bar.w)}" height="${f(yBottom - yTop + 24)}" rx="3"><title>${firstNumber + bar.index}</title></rect>`;
      }
      svg += `<g class="system">${frame}${body}${chords}</g>`;
      top += hits;
      totalWidth = Math.max(totalWidth, x + (strip ? W / z : 10));
      y0 += sysH + (strip ? 0 : 8);
    });

    const height = strip ? sysH : y0 + 10;
    const width = strip ? totalWidth : W / z;
    this.widthUnits = width;
    this.inner.style.width = `${f(width * z)}px`;
    this.inner.style.height = `${f(height * z)}px`;
    this.inner.innerHTML =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(width)} ${f(height)}" width="${f(width * z)}" height="${f(height * z)}" role="img">` +
      `<g fill="currentColor" stroke="none">${svg}</g><g class="over">${top}</g><g class="marks"></g><rect class="cursor" x="0" y="0" width="2.600" height="10" rx="1.300"/></svg>`;
    this.svg = this.inner.firstElementChild;
    this.cursor = this.svg.querySelector('.cursor');
    this.marks = this.svg.querySelector('.marks');
    this.byId = new Map();
    for (const el of this.svg.querySelectorAll('.n')) {
      const key = el.dataset.id;
      (this.byId.get(key) || this.byId.set(key, []).get(key)).push(el);
    }
    this.barEls = [...this.svg.querySelectorAll('.bar')];

    // strip: clef and key signature stay in place while the music scrolls
    if (strip) {
      const s0 = this.sys[0];
      const plateW = left + 34 + keyWidth + 2;
      let plate = '';
      m.staves.forEach((st, i) => {
        plate += G.staffLines(0, s0.tops[i], plateW + 14);
        plate += G.clefGlyph(st.clef, left + 16, s0.tops[i]);
        plate += G.keySignature(m.fifths, st.clef, left + 30, s0.tops[i]).svg;
      });
      if (grand) plate += G.brace(left - 5, s0.tops[0], s0.tops.at(-1) + 40 - s0.tops[0]);
      this.plate.hidden = false;
      this.plate.style.width = `${f((plateW + 14) * z)}px`;
      this.plate.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(plateW + 14)} ${f(height)}" width="${f((plateW + 14) * z)}" height="${f(height * z)}" fill="currentColor" aria-hidden="true">${plate}</svg>`;
      this.plateW = plateW * z;
      this.container.scrollTop = 0;
    } else {
      this.plate.hidden = true;
      this.plate.innerHTML = '';
      this.inner.style.transform = '';
    }

    this._sysIndex = -1;
    this._barNow = -1;
    for (const [id, state] of this.states) this._applyState(id, state);
    this._applyDim();
    this._applyRange();
    this.setBeat(this.beat, true);
  }

  // ---- cursor -----------------------------------------------------------------

  _xIn(sys, beat) {
    const a = sys.anchors;
    if (beat <= a[0][0]) return a[0][1] - Math.min(14, (a[0][0] - beat) * 12);
    for (let i = 1; i < a.length; i++) {
      if (beat <= a[i][0]) {
        const [b0, x0] = a[i - 1];
        const [b1, x1] = a[i];
        return x0 + ((beat - b0) / Math.max(b1 - b0, EPS)) * (x1 - x0);
      }
    }
    return a.at(-1)[1];
  }

  /** Move the cursor (and the view) to a beat. Called every frame. */
  setBeat(beat, force = false) {
    this.beat = beat;
    if (!this.sys?.length) return;
    let si = this._sysIndex >= 0 ? this._sysIndex : 0;
    if (beat < this.sys[si].from - EPS || beat >= this.sys[si].to - EPS) {
      si = this.sys.findIndex((s) => beat < s.to - EPS);
      if (si < 0) si = this.sys.length - 1;
    }
    const sys = this.sys[si];
    const x = this._xIn(sys, beat);
    this.cursor.setAttribute('x', f(x - 1.300));
    if (si !== this._sysIndex || force) {
      this._sysIndex = si;
      this.cursor.setAttribute('y', f(sys.tops[0] - 10));
      this.cursor.setAttribute('height', f(sys.tops.at(-1) + 40 - sys.tops[0] + 20));
      if (!this.opts.strip && this.opts.follow) {
        const topPx = sys.y * this.z - 8;
        const smooth = !force && !document.documentElement.classList.contains('reduce-motion');
        if (this.container.scrollHeight > this.container.clientHeight + 2) this.container.scrollTo({ top: Math.max(0, topPx), behavior: smooth ? 'smooth' : 'auto' });
      }
    }
    if (this.opts.strip) {
      const view = this._width;
      const lead = this.plateW + (view - this.plateW) * 0.280;
      const max = Math.max(0, this.widthUnits * this.z - view);
      const offset = clamp(x * this.z - lead, 0, max);
      this.inner.style.transform = `translateX(${f(-offset)}px)`;
    }
    // current bar
    let barNow = -1;
    for (const bar of sys.bars) if (x >= bar.x - 0.5) barNow = bar.index;
    if (barNow !== this._barNow) {
      this.barEls[this._barNow]?.classList.remove('now');
      this.barEls[barNow]?.classList.add('now');
      this._barNow = barNow;
    }
  }

  // ---- feedback ---------------------------------------------------------------

  _applyState(id, state) {
    const els = this.byId?.get(String(id));
    if (!els) return;
    for (const el of els) {
      if (state) el.dataset.state = state;
      else delete el.dataset.state;
    }
    this.marks.querySelector(`[data-for="${id}"]`)?.remove();
    const symbol = state && MARKS[state];
    const at = this.marksAt.get(id);
    if (symbol && at) {
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('class', `mark ${state}`);
      text.setAttribute('x', f(at.x));
      text.setAttribute('y', f(at.y));
      text.dataset.for = id;
      text.textContent = symbol;
      this.marks.append(text);
    }
  }

  _applyDim() {
    if (!this.byId) return;
    for (const [id, els] of this.byId) {
      const dim = this.practiced ? !this.practiced.has(Number(id)) && !String(id).startsWith('cue') : false;
      for (const el of els) el.classList.toggle('dim', dim);
    }
  }

  _applyRange() {
    if (!this.barEls) return;
    const r = this.range;
    this.barEls.forEach((el, i) => {
      const start = this.model.bars[i].start;
      el.classList.toggle('range', Boolean(r) && start >= r.from - EPS && start < r.to - EPS);
    });
  }
}
