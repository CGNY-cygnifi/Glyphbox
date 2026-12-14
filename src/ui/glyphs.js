// Tonfall's own music glyphs, drawn as SVG paths (no music font needed), and
// staffSnippet(): a small static staff for flashcards and lesson illustrations.
//
// Units: one staff space = 10. A staff's top line is y = 0, its bottom line y = 40.
// Every glyph function returns an SVG string positioned at (x, y) where y is the
// staff's top line unless something else is said. Ink colour is currentColor.
import { spell, diatonicIndex, keyAlterations } from '../core/theory.js';
import { CLEF_BASE, staffY, noteShape } from '../core/engrave.js';

export { CLEF_BASE, staffY, noteShape };

export const SP = 10;
const f = (n) => Math.round(n * 100) / 100;

export function staffLines(x, y, width) {
  let out = '';
  for (let i = 0; i < 5; i++) out += `<line x1="${f(x)}" x2="${f(x + width)}" y1="${y + i * 10}" y2="${y + i * 10}"/>`;
  return `<g class="lines" stroke="currentColor" stroke-width="0.9" opacity="0.55">${out}</g>`;
}

export function trebleClef(x, y) {
  return (
    `<g transform="translate(${f(x)} ${f(y)})" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">` +
    '<path d="M1.5 33.5C-4 34.5-6.5 27.5-1 24.5C5 21.5 11 27 9.5 33.5C8 40.5-2 43-7.5 37.5C-13 31.5-9.5 22-3 15.5C2 10.5 8.5 4 8-4.5C7.7-9.5 4.5-13.5 2-10.5C-1.5-6.5-1.5 0-.5 6L5 47C6 53 1.5 57-3.5 55.5"/>' +
    '<circle cx="-3.8" cy="52.6" r="2.6" fill="currentColor" stroke="none"/></g>'
  );
}

export function bassClef(x, y) {
  return (
    `<g transform="translate(${f(x)} ${f(y)})" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round">` +
    '<path d="M-7.5 12C-9.5 5.5-4-.5 2-.5C9-.5 12 6 10.5 13C9 21 1 28.5-10 33"/>' +
    '<g fill="currentColor" stroke="none"><circle cx="-7.3" cy="11.6" r="3"/><circle cx="16.5" cy="5" r="1.9"/><circle cx="16.5" cy="15" r="1.9"/></g></g>'
  );
}

export const clefGlyph = (clef, x, y) => (clef === 'bass' ? bassClef(x, y) : trebleClef(x, y));

/** Notehead centred on (x, y). kind: 'filled' | 'half' | 'whole'. */
export function notehead(kind, x, y, attrs = '') {
  if (kind === 'whole') {
    return `<path ${attrs} fill-rule="evenodd" transform="translate(${f(x)} ${f(y)})" d="M-8.2 0a8.2 4.9 0 1 0 16.4 0a8.2 4.9 0 1 0-16.4 0ZM-3.6-2.9c2.3-1.4 5.4-.2 6.6 2.2c.9 1.8.5 3.2-.6 3.8c-2.3 1.300-5.300-.1-6.500-2.300c-.900-1.600-.600-3 .5-3.700Z"/>`;
  }
  if (kind === 'half') {
    return `<path ${attrs} fill-rule="evenodd" transform="translate(${f(x)} ${f(y)}) rotate(-22)" d="M-6.700 0a6.700 4.500 0 1 0 13.400 0a6.700 4.500 0 1 0-13.400 0ZM-5.400 0a5.400 2.300 0 1 1 10.800 0a5.400 2.300 0 1 1-10.800 0Z"/>`;
  }
  return `<ellipse ${attrs} cx="0" cy="0" rx="6.500" ry="4.500" transform="translate(${f(x)} ${f(y)}) rotate(-22)"/>`;
}

/** Flag(s) at the end of a stem. (x, y) is the stem tip. */
export function flag(x, y, up, count = 1) {
  let out = '';
  for (let i = 0; i < count; i++) {
    const dy = i * 7.5 * (up ? 1 : -1);
    out += `<path transform="translate(${f(x)} ${f(y + dy)}) scale(1 ${up ? 1 : -1})" d="M0 0C.5 9 11 11.500 8 24C9.500 15 4 11.500 0 10Z"/>`;
  }
  return out;
}

/** Rest for a duration in beats. y is the staff's top line. */
export function rest(beats, x, y) {
  const g = (inner, extra = '') => `<g class="rest" transform="translate(${f(x)} ${f(y)})" ${extra}>${inner}</g>`;
  if (beats >= 4 - 1e-6) return g('<rect x="-6.500" y="10" width="13" height="5" rx=".6"/>');
  if (beats >= 2 - 1e-6) return g('<rect x="-6.500" y="15" width="13" height="5" rx=".6"/>');
  if (beats >= 1 - 1e-6) {
    return g('<path d="M-2.500 8.500L3 16C0 18.800-1.500 21.200 2.600 26C-2.500 24.300-5.500 27.500-1.200 32"/>', 'fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"');
  }
  if (beats >= 0.5 - 1e-6) {
    return g('<circle cx="-2.400" cy="16.500" r="2.400"/><path d="M-2.400 18.300C.5 19.600 3.600 18 5 15L.6 31" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round"/>');
  }
  return g(
    '<circle cx="-1.400" cy="16.500" r="2.300"/><circle cx="-3.400" cy="26.500" r="2.300"/><path d="M-1.400 18.300C1.500 19.600 4.600 18 6 15L-.5 40M-3.400 28.300C-.5 29.600 2 28 3.400 25" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round"/>',
  );
}

/** Accidental centred on (x, y) (y = the note's line/space). alter: -1 flat, 0 natural, 1 sharp. */
export function accidental(alter, x, y) {
  const open = `<g class="acc" transform="translate(${f(x)} ${f(y)})" fill="none" stroke="currentColor" stroke-linecap="round">`;
  if (alter > 0) {
    return `${open}<path d="M-2.200-12V13M2.200-13V12" stroke-width="1.200"/><path d="M-5-3L5-6.200M-5 6.200L5 3" stroke-width="3" stroke-linecap="butt"/></g>`;
  }
  if (alter < 0) {
    return `${open}<path d="M-3.200-17V6" stroke-width="1.300"/><path d="M-3.200-1.500C0-5.500 5-4.500 4.500-.5C4 3-1 5-3.200 6.200" stroke-width="1.900"/></g>`;
  }
  return `${open}<path d="M-2.600-13V5.500M2.600-5.500V13" stroke-width="1.200"/><path d="M-2.600-3.800L2.600-5.800M-2.600 5.800L2.600 3.800" stroke-width="2.800" stroke-linecap="butt"/></g>`;
}

const SHARP_POS = { treble: [38, 35, 39, 36, 33, 37, 34], bass: [24, 21, 25, 22, 19, 23, 20] };
const FLAT_POS = { treble: [34, 37, 33, 36, 32, 35, 31], bass: [20, 23, 19, 22, 18, 21, 17] };

/** Key signature starting at x. Returns { svg, width }. */
export function keySignature(fifths, clef, x, y) {
  let svg = '';
  const n = Math.abs(fifths);
  const pos = (fifths > 0 ? SHARP_POS : FLAT_POS)[clef];
  for (let i = 0; i < n; i++) svg += accidental(fifths > 0 ? 1 : -1, x + 5 + i * 9.500, y + staffY(pos[i], clef));
  return { svg, width: n ? n * 9.500 + 6 : 0 };
}

/** Time signature digits centred on x. */
export function timeSignature(time, x, y) {
  const [num, den] = String(time).split('/');
  const text = (value, ty) => `<text x="${f(x)}" y="${f(y + ty)}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="25">${String(value).replace(/[<&]/g, '')}</text>`;
  return `<g class="timesig">${text(num, 18.500)}${text(den, 38.500)}</g>`;
}

/** Ledger lines for a note at diatonic index di. */
export function ledgerLines(di, clef, x, y, half = 10.500) {
  const base = CLEF_BASE[clef];
  let out = '';
  for (let d = base - 2; d >= di; d -= 2) out += `<line x1="${f(x - half)}" x2="${f(x + half)}" y1="${f(y + staffY(d, clef))}" y2="${f(y + staffY(d, clef))}"/>`;
  for (let d = base + 10; d <= di; d += 2) out += `<line x1="${f(x - half)}" x2="${f(x + half)}" y1="${f(y + staffY(d, clef))}" y2="${f(y + staffY(d, clef))}"/>`;
  return out ? `<g class="ledger" stroke="currentColor" stroke-width="1.100">${out}</g>` : '';
}

/** Curly brace joining two staves, from y to y + height at x. */
export function brace(x, y, height) {
  const m = height / 2;
  return `<path transform="translate(${f(x)} ${f(y)})" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" d="M0 0C-8 ${f(m * 0.35)} 3 ${f(m * 0.8)}-6 ${f(m)}C3 ${f(m * 1.2)}-8 ${f(m * 1.650)} 0 ${f(height)}"/>`;
}

/** Tie or slur arc between two points; below = curve downwards. */
export function tie(x1, x2, y, below) {
  const d = below ? 1 : -1;
  const h = Math.min(7, 3 + (x2 - x1) * 0.06) * d;
  const mid = (x1 + x2) / 2;
  return `<path class="tie" fill="currentColor" d="M${f(x1)} ${f(y)}Q${f(mid)} ${f(y + h * 1.900)} ${f(x2)} ${f(y)}Q${f(mid)} ${f(y + h * 1.400)} ${f(x1)} ${f(y)}Z"/>`;
}

const DUR = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, 'h.': 3, 'q.': 1.5, 'e.': 0.75 };

/**
 * Small static staff for flashcards and lesson illustrations.
 * @param {object} o
 * @param {'treble'|'bass'|'grand'} [o.clef='treble']
 * @param {(number|number[]|null)[]} o.notes MIDI numbers left to right; an array is a chord, null a rest
 * @param {number} [o.fifths=0] key signature, -7..7
 * @param {string|null} [o.time=null] e.g. '4/4' draws a time signature
 * @param {string|string[]} [o.durations='q'] 'w' | 'h' | 'q' | 'e' | 's' (dotted: 'q.') for all notes or one per note
 * @param {(string|null)[]} [o.labels] text under each note, e.g. note names
 * @param {(string|null)[]} [o.colors] CSS colour per note
 * @param {number} [o.scale=1]
 * @returns {SVGSVGElement}
 */
export function staffSnippet({ clef = 'treble', notes = [], fifths = 0, time = null, durations = 'q', labels = null, colors = null, scale = 1 } = {}) {
  const grand = clef === 'grand';
  const staves = grand ? ['treble', 'bass'] : [clef === 'bass' ? 'bass' : 'treble'];
  const gap = 70; // distance between the two staves' top lines minus 40
  const keyAlt = keyAlterations(fifths);
  const durOf = (i) => DUR[Array.isArray(durations) ? durations[i] ?? 'q' : durations] ?? 1;

  // Vertical extent: find the highest and lowest note per staff to make room for ledger lines.
  const placed = notes.map((entry, i) => {
    if (entry == null) return { rest: true, beats: durOf(i) };
    const midis = (Array.isArray(entry) ? entry : [entry]).slice().sort((a, b) => a - b);
    return {
      beats: durOf(i),
      tones: midis.map((midi) => {
        const sp = spell(midi, fifths);
        const staff = grand ? (midi >= 60 ? 0 : 1) : 0;
        return { midi, sp, di: diatonicIndex(sp), staff };
      }),
    };
  });
  let top = -14;
  let bottom = (grand ? 40 + gap + 40 : 40) + 14;
  const staffTop = (i) => i * (40 + gap);
  for (const p of placed) {
    for (const tone of p.tones || []) {
      const y = staffTop(tone.staff) + staffY(tone.di, staves[tone.staff]);
      top = Math.min(top, y - 42);
      bottom = Math.max(bottom, y + 42);
    }
  }
  if (labels) bottom += 16;

  let x = 6;
  let svg = '';
  const left = x;
  x += 16;
  staves.forEach((c, i) => (svg += clefGlyph(c, x, staffTop(i))));
  x += c0(staves[0]);
  let keyWidth = 0;
  staves.forEach((c, i) => {
    const k = keySignature(fifths, c, x, staffTop(i));
    svg += k.svg;
    keyWidth = k.width;
  });
  x += keyWidth;
  if (time) {
    x += 12;
    staves.forEach((c, i) => (svg += timeSignature(time, x, staffTop(i))));
    x += 14;
  }
  x += 16;

  const seen = {}; // accidentals already shown: "staff:di" -> alter
  placed.forEach((p, i) => {
    const width = 24 + Math.min(34, p.beats * 14);
    const color = colors?.[i] ? ` style="color:${colors[i]}"` : '';
    let inner = '';
    if (p.rest) {
      staves.forEach((c, si) => (inner += rest(p.beats, x, staffTop(si))));
    } else {
      const shape = noteShape(p.beats);
      const hasAcc = p.tones.some((tone) => tone.sp.alter !== (seen[`${tone.staff}:${tone.di}`] ?? keyAlt[tone.sp.step] ?? 0));
      if (hasAcc) x += 9;
      for (const si of [0, 1]) {
        const tones = p.tones.filter((tone) => tone.staff === si);
        if (!tones.length) continue;
        const c = staves[si];
        const y0 = staffTop(si);
        const ys = tones.map((tone) => y0 + staffY(tone.di, c));
        const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
        const up = mid > y0 + 20;
        let prevDi = null;
        tones.forEach((tone, k) => {
          const y = ys[k];
          // A second sits on the other side of the stem.
          const shifted = prevDi != null && tone.di - prevDi === 1 && !tones[k - 1]._shift;
          tone._shift = shifted;
          prevDi = tone.di;
          const nx = x + (shifted ? (up ? 12.200 : -12.200) : 0);
          inner += ledgerLines(tone.di, c, nx, y0);
          const key = `${si}:${tone.di}`;
          const implied = seen[key] ?? keyAlt[tone.sp.step] ?? 0;
          if (tone.sp.alter !== implied) inner += accidental(tone.sp.alter, x - 15, y);
          seen[key] = tone.sp.alter;
          inner += notehead(shape.head, nx, y);
          if (shape.dots) inner += `<circle cx="${f(nx + 11)}" cy="${f(y - (tone.di % 2 === CLEF_BASE[c] % 2 ? 5 : 0))}" r="1.700"/>`;
        });
        if (shape.stem) {
          const sx = x + (up ? 6.100 : -6.100);
          const from = up ? Math.max(...ys) : Math.min(...ys);
          const far = up ? Math.min(...ys) : Math.max(...ys);
          let tip = far + (up ? -35 : 35);
          // Stems of notes far from the staff reach the middle line.
          if (up && tip > y0 + 20) tip = y0 + 20;
          if (!up && tip < y0 + 20) tip = y0 + 20;
          inner += `<line x1="${f(sx)}" x2="${f(sx)}" y1="${f(from)}" y2="${f(tip)}" stroke="currentColor" stroke-width="1.400"/>`;
          if (shape.flags) inner += flag(sx, tip, up, shape.flags);
        }
      }
    }
    if (labels?.[i]) {
      inner += `<text x="${f(x)}" y="${f(bottom - 4)}" text-anchor="middle" font-size="13" font-weight="600" font-family="inherit">${String(labels[i]).replace(/[<&]/g, '')}</text>`;
    }
    svg += `<g class="snip-note" fill="currentColor"${color}>${inner}</g>`;
    x += width;
  });
  const right = Math.max(x, left + 90);
  let frame = '';
  staves.forEach((c, i) => (frame += staffLines(left, staffTop(i), right - left)));
  const yEnd = staffTop(staves.length - 1) + 40;
  frame += `<g stroke="currentColor" stroke-width="1.200"><line x1="${left}" x2="${left}" y1="0" y2="${yEnd}"/><line x1="${f(right)}" x2="${f(right)}" y1="0" y2="${yEnd}"/></g>`;
  if (grand) frame += brace(left - 5, 0, yEnd);

  const vbX = grand ? -8 : 0;
  const w = right + 6 - vbX;
  const hgt = bottom - top;
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', `${vbX} ${f(top)} ${f(w)} ${f(hgt)}`);
  el.setAttribute('width', f(w * 0.9 * scale));
  el.setAttribute('height', f(hgt * 0.9 * scale));
  el.setAttribute('class', 'staff-snippet');
  el.setAttribute('role', 'img');
  el.setAttribute('fill', 'currentColor');
  el.innerHTML = frame + svg;
  return el;
}

// Width taken by a clef before the key signature starts.
function c0(clef) {
  return clef === 'bass' ? 24 : 20;
}
