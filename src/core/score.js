// Turns a song (content JSON or an import) into a playable Score.
import { keyFifths } from './theory.js';
import { parseVoice, parseChordTrack, snap } from './notation.js';
import { arrangeLeft, compChords, accompaniment } from './arranger.js';

/** "6/8" -> { num, den, beatsPerBar, pulse } with beats counted in quarter notes. */
export function timeInfo(time = '4/4') {
  const [num, den] = String(time).split('/').map(Number);
  const beatsPerBar = (num * 4) / den;
  const compound = den === 8 && num > 3 && num % 3 === 0;
  return { num, den, beatsPerBar, pulse: compound ? 1.5 : 4 / den };
}

const GENERATED = ['bass', 'fifth', 'triad', 'broken'];
/** Rough difficulty added by each arrangement on top of the song's own level. */
export const ARRANGEMENT_LEVEL = { melody: 0, bass: 1, fifth: 1, comp: 1, triad: 2, broken: 3, original: 0 };

/** Arrangements a song can be played in, easiest first. */
export function availableArrangements(song) {
  if (song.arrangements) return song.arrangements;
  const hasLeft = Boolean(song.lh) || (song.notes || []).some((n) => n.hand === 'L');
  const hasRight = Boolean(song.rh) || (song.notes || []).some((n) => n.hand === 'R');
  const list = [];
  if (hasRight && (hasLeft || song.chords)) list.push('melody');
  if (song.chords && hasRight) list.push(...GENERATED);
  if (hasLeft || !song.chords) list.push('original');
  if (song.chords) list.push('comp');
  return list;
}

/**
 * Build a Score:
 *   notes    what the student plays (sorted, each with id, bar, hand)
 *   backing  melody the app plays in comp mode
 *   acc      generated accompaniment (bass + chords), optional in the player
 *   barStarts[i] .. barStarts[i + 1] is bar i; barNumber(i) = i + firstBarNumber
 */
export function buildScore(song, { arrangement } = {}) {
  const time = timeInfo(song.time);
  const pickup = song.pickup || 0;
  const arr = arrangement || availableArrangements(song).at(-1) || 'original';

  let right = [];
  let left = [];
  if (song.notes) {
    right = song.notes.filter((n) => n.hand !== 'L').map((n) => ({ ...n, hand: 'R' }));
    left = song.notes.filter((n) => n.hand === 'L').map((n) => ({ ...n }));
  } else {
    right = parseVoice(song.rh, { hand: 'R' }).notes;
    left = parseVoice(song.lh, { hand: 'L' }).notes;
  }
  const chords = Array.isArray(song.chords) ? song.chords : parseChordTrack(song.chords).chords;

  let length = 0;
  for (const n of [...right, ...left]) length = Math.max(length, n.start + n.dur);
  for (const c of chords) length = Math.max(length, c.start + c.dur);

  const barStarts = [0];
  if (pickup) barStarts.push(pickup);
  while (barStarts.at(-1) < length - 1e-6) barStarts.push(snap(barStarts.at(-1) + time.beatsPerBar));
  if (barStarts.length < 2) barStarts.push(time.beatsPerBar);
  const ctx = { beatsPerBar: time.beatsPerBar, pulse: time.pulse, barStarts };

  let notes;
  let backing = [];
  if (arr === 'comp') {
    notes = compChords(chords, ctx);
    backing = right.map((n) => ({ ...n }));
  } else if (arr === 'melody') {
    notes = right;
  } else if (GENERATED.includes(arr)) {
    notes = [...right, ...arrangeLeft(chords, arr, ctx)];
  } else {
    notes = [...right, ...left];
  }

  notes = notes
    .map((n) => ({ ...n }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  let bar = 0;
  notes.forEach((n, i) => {
    while (bar < barStarts.length - 2 && barStarts[bar + 1] <= n.start + 1e-6) bar++;
    n.id = i;
    n.bar = bar;
  });

  const firstBarNumber = pickup ? 0 : 1;
  const sections = (song.sections || []).map(([name, from, to], i) => ({ id: `s${i}`, name, from, to }));

  return {
    songId: song.id,
    arrangement: arr,
    tempo: song.tempo || 100,
    time,
    key: song.key || 'C',
    fifths: keyFifths(song.key || 'C'),
    pickup,
    notes,
    backing,
    acc: chords.length ? accompaniment(chords, ctx) : [],
    chords,
    barStarts,
    bars: barStarts.length - 1,
    length: barStarts.at(-1),
    firstBarNumber,
    sections,
  };
}

/** Index of the bar containing `beat` (clamped). */
export function barIndexAt(score, beat) {
  const b = score.barStarts;
  let lo = 0;
  let hi = b.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (b[mid] <= beat + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export const barNumber = (score, index) => index + score.firstBarNumber;

/** Beat range covering bar numbers [from, to] (inclusive, as shown to the student). */
export function barRange(score, from, to) {
  const last = score.bars - 1;
  const a = Math.min(last, Math.max(0, from - score.firstBarNumber));
  const z = Math.min(last, Math.max(a, to - score.firstBarNumber));
  return { from: score.barStarts[a], to: score.barStarts[z + 1], fromBar: a, toBar: z };
}

/** Lowest and highest pitch across everything the student plays. */
export function pitchRange(score) {
  let lo = 127;
  let hi = 0;
  for (const n of [...score.notes, ...score.backing]) {
    lo = Math.min(lo, n.midi);
    hi = Math.max(hi, n.midi);
  }
  return lo > hi ? { lo: 60, hi: 72 } : { lo, hi };
}
