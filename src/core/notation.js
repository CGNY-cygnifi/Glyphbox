// Tonfall notation (TFN): a compact, hand-writable text format for one voice.
//
//   C4q D4 E4h | F#4e G4e A4q. rq | C4+E4+G4w@135 | A4h~ A4h
//
//   pitch      C4, F#4, Bb3 (scientific pitch, C4 = middle C); chords joined with "+"
//   rest       r
//   duration   w h q e s (whole .. sixteenth), dots "." and triplet suffix "t";
//              omitted duration repeats the previous one
//   fingering  @1..5 (one digit per chord tone, in the order written)
//   tie        "~" after a token ties it to the same pitch in the next token
//   barline    "|" (optional, used for validation)
import { parsePitch, spell } from './theory.js';

const BASE = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25 };
const PITCH = '[A-G](?:#{1,2}|b{1,2})?-?\\d';
const TOKEN = new RegExp(`^(r|${PITCH}(?:\\+${PITCH})*)([whqes]\\.{0,2}t?)?(?:@([1-5]+))?(~)?$`);

export const TICKS = 960;
export const snap = (beats) => Math.round(beats * TICKS) / TICKS;

/** Duration code ("q", "e.", "et") to beats (quarter note = 1). */
export function parseDuration(code) {
  const m = /^([whqes])(\.{0,2})(t?)$/.exec(code);
  if (!m) throw new Error(`Invalid duration: ${code}`);
  let beats = BASE[m[1]];
  if (m[2].length === 1) beats *= 1.5;
  if (m[2].length === 2) beats *= 1.75;
  if (m[3]) beats *= 2 / 3;
  return beats;
}

/** Parse one voice. Returns { notes, bars (beat position of each barline), length }. */
export function parseVoice(text, { hand = 'R', start = 0 } = {}) {
  const notes = [];
  const bars = [];
  let pos = start;
  let dur = 1;
  let ties = new Map();
  for (const raw of String(text || '').split(/\s+/)) {
    if (!raw) continue;
    if (raw === '|') {
      bars.push(snap(pos));
      continue;
    }
    const m = TOKEN.exec(raw);
    if (!m) throw new Error(`Invalid token "${raw}"`);
    if (m[2]) dur = parseDuration(m[2]);
    const nextTies = new Map();
    if (m[1] !== 'r') {
      m[1].split('+').forEach((name, i) => {
        const p = parsePitch(name);
        let note = ties.get(p.midi);
        if (note) {
          note.dur = snap(note.dur + dur);
        } else {
          note = { midi: p.midi, start: snap(pos), dur: snap(dur), hand, spell: p.spell };
          if (m[3] && m[3][i]) note.finger = Number(m[3][i]);
          notes.push(note);
        }
        if (m[4]) nextTies.set(p.midi, note);
      });
    }
    ties = nextTies;
    pos += dur;
  }
  return { notes, bars, length: snap(pos) };
}

/** Compare barline positions with the time signature. Returns a list of problems. */
export function checkBars(voice, beatsPerBar, pickup = 0) {
  const problems = [];
  voice.bars.forEach((pos, i) => {
    const expected = snap((pickup || beatsPerBar) + i * beatsPerBar);
    if (Math.abs(pos - expected) > 1e-6) problems.push(`bar ${i + 1}: barline at beat ${pos}, expected ${expected}`);
  });
  return problems;
}

/** Parse a chord track: "C:4 F:2 G:2 | Am:4 -:4". "-" means no chord. */
export function parseChordTrack(text, { start = 0 } = {}) {
  const chords = [];
  let pos = start;
  for (const raw of String(text || '').split(/\s+/)) {
    if (!raw || raw === '|') continue;
    const m = /^(.+):(\d+(?:\.\d+)?)$/.exec(raw);
    if (!m) throw new Error(`Invalid chord token "${raw}"`);
    const dur = Number(m[2]);
    if (m[1] !== '-') chords.push({ symbol: m[1], start: snap(pos), dur });
    pos += dur;
  }
  return { chords, length: snap(pos) };
}

// ---- writing ----------------------------------------------------------------

/** Note values in 24ths of a beat. Plain values come first: they win over triplets on a tie. */
const VALUES = [
  [144, 'w.'], [96, 'w'], [72, 'h.'], [48, 'h'], [36, 'q.'], [24, 'q'], [18, 'e.'], [12, 'e'], [9, 's.'], [6, 's'],
  [64, 'wt'], [32, 'ht'], [16, 'qt'], [8, 'et'], [4, 'st'],
];
const VALUE_LENGTH = new Map(VALUES.map(([len, code]) => [code, len]));
const splits = new Map([[0, []]]);

/** The fewest note values that add up to `units` (24ths of a beat), longest first; null when none do. */
function splitLength(units) {
  for (let u = 1; u <= units; u++) {
    if (splits.has(u)) continue;
    let best = null;
    for (const [len, code] of VALUES) {
      const rest = u >= len ? splits.get(u - len) : null;
      if (rest && (!best || rest.length + 1 < best.length)) best = [...rest, code];
    }
    splits.set(u, best && best.sort((a, b) => VALUE_LENGTH.get(b) - VALUE_LENGTH.get(a)));
  }
  return splits.get(units);
}

/**
 * Write one voice as TFN text: the reverse of parseVoice(). Notes that start
 * together become a chord. A note still sounding when the next one starts is
 * cut there, because a voice plays one thing at a time. Lengths are written
 * with ties across barlines; the last bar is filled with a rest.
 * Throws when a length cannot be written (anything finer than a sixteenth
 * triplet).
 * @param {{midi:number,start:number,dur:number,spell?:string,finger?:number}[]} notes
 * @param {{beatsPerBar?:number, pickup?:number, fifths?:number}} [o] fifths: key signature, for spelling
 */
export function formatVoice(notes, { beatsPerBar = 4, pickup = 0, fifths = 0 } = {}) {
  const units = (beats) => Math.round(beats * 24);
  const groups = new Map();
  for (const n of notes) {
    const at = units(n.start);
    const len = units(n.dur);
    if (len <= 0) continue;
    if (!groups.has(at)) groups.set(at, { at, len, notes: [] });
    const group = groups.get(at);
    group.len = Math.min(group.len, len);
    if (!group.notes.some((x) => x.midi === n.midi)) group.notes.push(n);
  }
  const list = [...groups.values()].sort((a, b) => a.at - b.at);
  list.forEach((group, i) => {
    if (list[i + 1]) group.len = Math.min(group.len, list[i + 1].at - group.at);
    group.notes.sort((a, b) => a.midi - b.midi);
  });

  const bar = units(beatsPerBar);
  const first = pickup ? units(pickup) : bar;
  const nextBar = (pos) => (pos < first ? first : first + (Math.floor((pos - first) / bar) + 1) * bar);
  const nameOf = (n) => {
    const s = spell(n.midi, fifths, n.spell);
    return s.step + (s.alter > 0 ? '#'.repeat(s.alter) : 'b'.repeat(-s.alter)) + s.octave;
  };

  const out = [];
  let pos = 0;
  let lastCode = '';
  const write = (name, len, fingers = '') => {
    let left = len;
    while (left > 0) {
      const piece = Math.min(left, nextBar(pos) - pos);
      const codes = splitLength(piece);
      if (!codes) throw new Error(`A length of ${piece}/24 beat at beat ${pos / 24} cannot be written`);
      left -= piece;
      codes.forEach((code, i) => {
        const tie = name !== 'r' && (i < codes.length - 1 || left > 0) ? '~' : '';
        out.push(name + (code === lastCode ? '' : code) + fingers + tie);
        lastCode = code;
        fingers = '';
        pos += VALUE_LENGTH.get(code);
      });
      if (pos === nextBar(pos - 1)) out.push('|');
    }
  };
  for (const group of list) {
    if (group.at > pos) write('r', group.at - pos);
    const fingered = group.notes.every((n) => n.finger >= 1 && n.finger <= 5);
    write(group.notes.map(nameOf).join('+'), group.len, fingered ? `@${group.notes.map((n) => n.finger).join('')}` : '');
  }
  if (pos > 0 && out.at(-1) !== '|') write('r', nextBar(pos) - pos);
  if (out.at(-1) === '|') out.pop();
  return out.join(' ');
}

/**
 * Write a chord track: the reverse of parseChordTrack(). Gaps become "-", and
 * the track is filled up to `length` so that it covers the whole melody.
 * @param {{symbol:string,start:number,dur:number}[]} chords
 * @param {number} length in beats
 */
export function formatChordTrack(chords, length) {
  const out = [];
  const number = (beats) => String(Math.round(beats * 1000) / 1000);
  const sorted = [...chords].sort((a, b) => a.start - b.start);
  let pos = 0;
  sorted.forEach((chord, i) => {
    const start = Math.max(pos, chord.start);
    const end = Math.min(length, chord.start + chord.dur, sorted[i + 1] ? sorted[i + 1].start : length);
    if (end - start < 1e-6) return;
    if (start - pos > 1e-6) out.push(`-:${number(start - pos)}`);
    out.push(`${chord.symbol}:${number(end - start)}`);
    pos = end;
  });
  if (length - pos > 1e-6) out.push(`-:${number(length - pos)}`);
  return out.join(' ');
}
