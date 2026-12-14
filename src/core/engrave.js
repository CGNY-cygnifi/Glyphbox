// Engraving: turns a Score into what a staff needs to be drawn – staves, voices
// split into drawable note values, rests, ties, accidentals, beams and the
// horizontal spacing inside every bar. Pure logic (no DOM), so it is tested in Node.
// Units: one staff space = 10; a staff's top line is y = 0.
import { spell, diatonicIndex, keyAlterations } from './theory.js';

const EPS = 1e-6;

/** Bottom-line diatonic index of each clef (treble: E4, bass: G2). */
export const CLEF_BASE = { treble: 30, bass: 18 };

/** y of a diatonic index on a staff with the given clef (top line = 0, bottom line = 40). */
export const staffY = (di, clef) => 40 - (di - CLEF_BASE[clef]) * 5;

const onGrid = (x, step) => Math.abs(x / step - Math.round(x / step)) < 1e-3;

/** Snap a beat position to what notation can show: sixteenths or triplet eighths. */
export function quant(x) {
  const a = Math.round(x * 4) / 4;
  const b = Math.round(x * 3) / 3;
  return Math.abs(a - x) <= Math.abs(b - x) ? a : b;
}

/** Note value used to draw a duration in beats: { head, stem, flags, dots, triplet }. */
export function noteShape(beats) {
  const table = [
    [4, 'whole', false, 0, 0],
    [3, 'half', true, 0, 1],
    [2, 'half', true, 0, 0],
    [1.5, 'filled', true, 0, 1],
    [1, 'filled', true, 0, 0],
    [0.75, 'filled', true, 1, 1],
    [0.5, 'filled', true, 1, 0],
    [0.375, 'filled', true, 2, 1],
    [0.25, 'filled', true, 2, 0],
  ];
  // Triplet values are drawn as the next larger plain value with a "3".
  const triplet = [
    [4 / 3, 2],
    [2 / 3, 1],
    [1 / 3, 0.5],
    [1 / 6, 0.25],
  ].find(([v]) => Math.abs(v - beats) < 0.02);
  const value = triplet ? triplet[1] : beats;
  let best = table[table.length - 1];
  for (const row of table) {
    if (value >= row[0] - 0.02) {
      best = row;
      break;
    }
  }
  return { head: best[1], stem: best[2], flags: best[3], dots: best[4], triplet: Boolean(triplet) };
}

const NOTE_VALUES = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25];
const REST_VALUES = [4, 2, 1, 0.5, 0.25];

/**
 * Split a duration that starts `rel` beats into its bar into values that can each
 * be drawn as one note (tied together) or one rest.
 */
export function splitValues(rel, dur, isRest = false) {
  const out = [];
  let pos = rel;
  let left = dur;
  for (let guard = 0; guard < 32 && left > 0.1; guard++) {
    let value = null;
    const thirds = (!onGrid(left, 0.25) && onGrid(left, 1 / 3)) || (!onGrid(pos, 0.25) && onGrid(pos, 1 / 3));
    if (thirds) {
      value = left >= 2 / 3 - 0.02 && onGrid(pos, 2 / 3) ? 2 / 3 : Math.min(left, 1 / 3);
    } else {
      for (const v of isRest ? REST_VALUES : NOTE_VALUES) {
        if (v > left + 0.02) continue;
        const grid = isRest ? Math.min(v, 2) : v >= 2 ? 1 : v >= 1 ? 0.5 : 0.25;
        if (onGrid(pos, grid)) {
          value = v;
          break;
        }
      }
      if (value == null) value = Math.min(left, 0.25);
    }
    out.push({ rel: pos, dur: value });
    pos += value;
    left -= value;
  }
  return out;
}

const median = (list) => {
  const sorted = list.map((n) => n.midi).sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

/**
 * Which staves a score is drawn on. Two hands give a grand staff; a chord-comp
 * arrangement is shown as a lead sheet (the melody as cue notes under the chord symbols).
 */
export function planStaves(score) {
  if (score.arrangement === 'comp' && score.backing?.length) {
    return [{ hand: 'cue', cue: true, clef: 'treble', notes: score.backing.map((n, i) => ({ ...n, id: `cue${i}` })) }];
  }
  const right = score.notes.filter((n) => n.hand !== 'L');
  const left = score.notes.filter((n) => n.hand === 'L');
  const staves = [];
  if (right.length) staves.push({ hand: 'R', clef: median(right) < 54 ? 'bass' : 'treble', notes: right });
  if (left.length) staves.push({ hand: 'L', clef: median(left) > 63 ? 'treble' : 'bass', notes: left });
  if (!staves.length) staves.push({ hand: 'R', clef: 'treble', notes: [] });
  return staves;
}

function barIndex(score, beat) {
  let b = 0;
  while (b < score.bars - 1 && score.barStarts[b + 1] <= beat + EPS) b++;
  return b;
}

/**
 * One staff's notes as a single voice: for every bar a list of pieces
 *   { kind: 'note'|'rest', rel, dur, group?, first?, tied?, tieNext?, full? }
 * A group is the notes that start together (a chord); long notes are split at
 * barlines and into drawable values, joined by ties.
 */
export function voicePieces(notes, score) {
  const groups = [];
  for (const n of [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi)) {
    const start = quant(n.start);
    const last = groups.at(-1);
    if (last && Math.abs(last.start - start) < EPS) last.notes.push(n);
    else groups.push({ start, notes: [n], dur: 0 });
  }
  groups.forEach((g, i) => {
    const next = groups[i + 1]?.start ?? score.length;
    const room = Math.max(next - g.start, 1 / 12);
    let dur = Math.min(Math.max(quant(Math.max(...g.notes.map((n) => n.dur))), 0.25), room);
    // A gap too short to be worth a rest is played legato on paper.
    if (room - dur < 0.2) dur = room;
    g.dur = dur;
  });

  const bars = Array.from({ length: score.bars }, () => []);
  for (const g of groups) {
    let b = barIndex(score, g.start);
    let pos = g.start;
    const end = g.start + g.dur;
    let prev = null;
    while (pos < end - EPS && b < score.bars) {
      const b0 = score.barStarts[b];
      const segEnd = Math.min(end, score.barStarts[b + 1]);
      for (const v of splitValues(pos - b0, segEnd - pos)) {
        const piece = { kind: 'note', rel: v.rel, dur: v.dur, group: g, first: !prev, tied: Boolean(prev), tieNext: false };
        if (prev) prev.tieNext = true;
        prev = piece;
        bars[b].push(piece);
      }
      pos = segEnd;
      b++;
    }
  }

  return bars.map((pieces, b) => {
    const length = score.barStarts[b + 1] - score.barStarts[b];
    if (!pieces.length) return [{ kind: 'rest', rel: 0, dur: length, full: true }];
    pieces.sort((x, y) => x.rel - y.rel);
    const out = [];
    let pos = 0;
    for (const p of pieces) {
      if (p.rel - pos > 0.12) for (const v of splitValues(pos, p.rel - pos, true)) out.push({ kind: 'rest', rel: v.rel, dur: v.dur });
      out.push(p);
      pos = Math.max(pos, p.rel + p.dur);
    }
    if (length - pos > 0.12) for (const v of splitValues(pos, length - pos, true)) out.push({ kind: 'rest', rel: v.rel, dur: v.dur });
    return out;
  });
}

/** Indices of pieces that share a beam: neighbouring short notes inside one pulse. */
export function beamGroups(pieces, pulse = 1) {
  const groups = [];
  let run = [];
  let key = null;
  const flush = () => {
    if (run.length > 1) groups.push(run);
    run = [];
  };
  pieces.forEach((p, i) => {
    const short = p.kind === 'note' && noteShape(p.dur).flags > 0;
    const k = Math.floor((p.rel + 1e-3) / pulse);
    if (!short || k !== key) flush();
    if (short) {
      run.push(i);
      key = k;
    } else key = null;
  });
  flush();
  return groups;
}

/**
 * Horizontal layout of one bar across all staves. Adds to every piece:
 *   col (index into columns), tones [{ note, sp, di, y, acc }] for notes.
 * Returns { columns: [{ rel, x }], width }.
 */
export function layoutBar(staffPieces, clefs, length, fifths) {
  const keyAlt = keyAlterations(fifths);
  const rels = new Set();
  staffPieces.forEach((pieces, si) => {
    const memory = {};
    for (const p of pieces) {
      if (!p.full) rels.add(Math.round(p.rel * 960) / 960);
      if (p.kind !== 'note') continue;
      p.tones = p.group.notes.map((note) => {
        const sp = spell(note.midi, fifths, note.spell);
        const di = diatonicIndex(sp);
        let acc = null;
        if (!p.tied) {
          const implied = memory[di] ?? keyAlt[sp.step] ?? 0;
          if (sp.alter !== implied) acc = sp.alter;
          memory[di] = sp.alter;
        }
        return { note, sp, di, y: staffY(di, clefs[si]), acc };
      });
    }
  });
  const sorted = [...rels].sort((a, b) => a - b);
  if (!sorted.length) return { columns: [{ rel: 0, x: 28 }], width: 56 };
  const index = new Map(sorted.map((rel, i) => [rel, i]));
  const info = sorted.map((rel) => ({ rel, acc: false, second: false, dot: false }));
  for (const pieces of staffPieces) {
    for (const p of pieces) {
      if (p.full) {
        p.col = 0;
        continue;
      }
      p.col = index.get(Math.round(p.rel * 960) / 960);
      const c = info[p.col];
      if (p.kind !== 'note') continue;
      if (p.tones.some((tone) => tone.acc != null)) c.acc = true;
      if (p.tones.some((tone, i) => i > 0 && tone.di - p.tones[i - 1].di === 1)) c.second = true;
      if (noteShape(p.dur).dots) c.dot = true;
    }
  }
  let x = 15;
  const columns = info.map((c, i) => {
    const colX = x + (c.acc ? 11 : 0);
    const dt = (info[i + 1]?.rel ?? length) - c.rel;
    x = colX + 15 + 23 * Math.sqrt(Math.max(dt, 0.1)) + (c.second ? 8 : 0) + (c.dot ? 3 : 0);
    return { rel: c.rel, x: colX };
  });
  return { columns, width: Math.max(48, x + 1) };
}

/** Full engraving model of a score: staves with their pieces, and the layout of every bar. */
export function engrave(score) {
  const staves = planStaves(score).map((st) => ({ ...st, bars: voicePieces(st.notes, score), up: 0, down: 0 }));
  const clefs = staves.map((st) => st.clef);
  const bars = [];
  for (let b = 0; b < score.bars; b++) {
    const length = score.barStarts[b + 1] - score.barStarts[b];
    bars.push({ ...layoutBar(staves.map((st) => st.bars[b]), clefs, length, score.fifths || 0), start: score.barStarts[b], length });
  }
  for (const st of staves) {
    for (const pieces of st.bars) {
      for (const p of pieces) {
        for (const tone of p.tones || []) {
          st.up = Math.max(st.up, -tone.y);
          st.down = Math.max(st.down, tone.y - 40);
        }
      }
    }
  }
  return { staves, bars, fifths: score.fifths || 0 };
}
