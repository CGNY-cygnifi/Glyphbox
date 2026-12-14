// Generates left-hand parts, chord comping and backing from a chord track, so
// one melody + chord symbols yields several arrangements of the same piece.
import { parseChord, pitchClass } from './theory.js';
import { snap } from './notation.js';

/** First MIDI pitch at or above `low` with the given pitch class. */
export function pitchAtOrAbove(pc, low) {
  let midi = low;
  while (pitchClass(midi) !== pc) midi++;
  return midi;
}

/** Close-position triad nearest to `center`, lowest note within [low, low + 11]. */
export function voiceTriad(chord, center = 55, low = 45) {
  const pcs = chord.intervals.slice(0, 3).map((i) => pitchClass(chord.root + i));
  let best = null;
  for (let inv = 0; inv < pcs.length; inv++) {
    const order = [...pcs.slice(inv), ...pcs.slice(0, inv)];
    const voicing = [pitchAtOrAbove(order[0], low)];
    for (let i = 1; i < order.length; i++) voicing.push(pitchAtOrAbove(order[i], voicing[i - 1] + 1));
    const mean = voicing.reduce((a, b) => a + b, 0) / voicing.length;
    const cost = Math.abs(mean - center);
    if (!best || cost < best.cost) best = { voicing, cost, mean };
  }
  return best.voicing;
}

/** Split each chord at barlines so parts restrike every bar. */
function segments(chords, barStarts) {
  const out = [];
  for (const c of chords) {
    const parsed = parseChord(c.symbol);
    if (!parsed) continue;
    const end = c.start + c.dur;
    let from = c.start;
    for (let i = 1; i < barStarts.length && from < end - 1e-9; i++) {
      if (barStarts[i] <= from + 1e-9) continue;
      const to = Math.min(end, barStarts[i]);
      out.push({ chord: parsed, start: snap(from), dur: snap(to - from) });
      from = to;
    }
    if (from < end - 1e-9) out.push({ chord: parsed, start: snap(from), dur: snap(end - from) });
  }
  return out;
}

const FINGERS_L = [5, 3, 1];
const FINGERS_R = [1, 3, 5];

/**
 * Left-hand part in one of four styles:
 *   bass    – root held        fifth  – root + fifth held
 *   triad   – block chord      broken – broken-chord pattern fitted to the meter
 */
export function arrangeLeft(chords, style, { beatsPerBar, pulse, barStarts }) {
  const notes = [];
  let center = 52;
  const add = (midi, start, dur, finger) => notes.push({ midi, start: snap(start), dur: snap(dur), hand: 'L', finger });
  for (const seg of segments(chords, barStarts)) {
    const { chord, start, dur } = seg;
    if (style === 'bass' || style === 'fifth') {
      const root = pitchAtOrAbove(chord.bass, 43);
      add(root, start, dur, style === 'fifth' ? 5 : undefined);
      if (style === 'fifth') add(root + (chord.intervals.includes(7) ? 7 : chord.intervals[2] ?? 7), start, dur, 1);
      continue;
    }
    const triad = voiceTriad(chord, center);
    center = triad.reduce((a, b) => a + b, 0) / triad.length;
    if (style === 'triad') {
      triad.forEach((midi, i) => add(midi, start, dur, FINGERS_L[i]));
      continue;
    }
    // broken
    // A chord with two tones (C5) has no third tone to break: the root an octave up takes its place.
    const [lo, mid, hi = lo + 12] = triad;
    let pattern;
    let step;
    if (pulse === 1.5) {
      pattern = [[lo], [mid], [hi]];
      step = 0.5;
    } else if (beatsPerBar === 3) {
      pattern = [[lo], [mid, hi], [mid, hi]];
      step = 1;
    } else {
      pattern = [[lo], [hi], [mid], [hi]];
      step = 0.5;
    }
    for (let t = 0, i = 0; t < dur - 1e-9; t += step, i++) {
      const len = Math.min(step, dur - t);
      for (const midi of pattern[i % pattern.length]) add(midi, start + t, len, FINGERS_L[triad.indexOf(midi)]);
    }
  }
  return notes;
}

/** Chord-comping part for the student: root in the left hand, triad in the right. */
export function compChords(chords, { barStarts }) {
  const notes = [];
  let center = 62;
  for (const seg of segments(chords, barStarts)) {
    const triad = voiceTriad(seg.chord, center, 55);
    center = triad.reduce((a, b) => a + b, 0) / triad.length;
    triad.forEach((midi, i) => notes.push({ midi, start: seg.start, dur: seg.dur, hand: 'R', finger: FINGERS_R[i] }));
    notes.push({ midi: pitchAtOrAbove(seg.chord.bass, 41), start: seg.start, dur: seg.dur, hand: 'L' });
  }
  return notes;
}

/** Soft backing (bass + sustained chord) played by the app, never by the student. */
export function accompaniment(chords, { barStarts }) {
  const notes = [];
  let center = 60;
  for (const seg of segments(chords, barStarts)) {
    const triad = voiceTriad(seg.chord, center, 52);
    center = triad.reduce((a, b) => a + b, 0) / triad.length;
    for (const midi of triad) notes.push({ midi, start: seg.start, dur: seg.dur, velocity: 0.35 });
    notes.push({ midi: pitchAtOrAbove(seg.chord.bass, 36), start: seg.start, dur: seg.dur, velocity: 0.5 });
  }
  return notes;
}
