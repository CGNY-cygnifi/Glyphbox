// Music theory helpers: pitch names, spelling, key signatures, chords.
// Pure module with no dependencies.

export const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export const pitchClass = (midi) => ((midi % 12) + 12) % 12;
export const octaveOf = (midi) => Math.floor(midi / 12) - 1;
export const isBlack = (midi) => [1, 3, 6, 8, 10].includes(pitchClass(midi));
export const midiToFreq = (midi) => 440 * 2 ** ((midi - 69) / 12);
export const freqToMidi = (freq) => 69 + 12 * Math.log2(freq / 440);

/** Parse "F#4" / "Bb3" into { step, alter, octave, midi, spell }. */
export function parsePitch(name) {
  const m = /^([A-G])(#{1,2}|b{1,2})?(-?\d)$/.exec(String(name).trim());
  if (!m) throw new Error(`Invalid pitch name: ${name}`);
  const acc = m[2] || '';
  const alter = acc.startsWith('#') ? acc.length : -acc.length;
  const octave = Number(m[3]);
  return { step: m[1], alter, octave, midi: (octave + 1) * 12 + STEP_PC[m[1]] + alter, spell: m[1] + acc };
}

export const nameToMidi = (name) => parsePitch(name).midi;

export function midiToName(midi, flats = false) {
  return (flats ? FLAT : SHARP)[pitchClass(midi)] + octaveOf(midi);
}

const KEY_FIFTHS = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6,
  Am: 0, Em: 1, Bm: 2, 'F#m': 3, 'C#m': 4, 'G#m': 5, Dm: -1, Gm: -2, Cm: -3, Fm: -4, Bbm: -5,
};

/** Number of sharps (positive) or flats (negative) for a key such as "G" or "Dm". */
export function keyFifths(key) {
  return KEY_FIFTHS[key] ?? 0;
}

const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

/** Map step -> alteration implied by the key signature. */
export function keyAlterations(fifths) {
  const out = {};
  for (let i = 0; i < Math.abs(fifths); i++) {
    if (fifths > 0) out[SHARP_ORDER[i]] = 1;
    else out[FLAT_ORDER[i]] = -1;
  }
  return out;
}

/**
 * Spell a MIDI pitch as { step, alter, octave }. A source spelling such as "Bb"
 * wins; otherwise sharp keys use sharps and flat keys use flats.
 */
export function spell(midi, fifths = 0, hint) {
  if (hint) {
    const m = /^([A-G])(#{1,2}|b{1,2})?$/.exec(hint);
    if (m) {
      const acc = m[2] || '';
      const alter = acc.startsWith('#') ? acc.length : acc.length ? -acc.length : 0;
      return { step: m[1], alter, octave: octaveOf(midi - alter) };
    }
  }
  const name = (fifths < 0 ? FLAT : SHARP)[pitchClass(midi)];
  const alter = name.length > 1 ? (name[1] === '#' ? 1 : -1) : 0;
  return { step: name[0], alter, octave: octaveOf(midi - alter) };
}

/** Position on an endless staff: one unit per diatonic step (C0 = 0). */
export const diatonicIndex = ({ step, octave }) => octave * 7 + STEPS.indexOf(step);

const LABELS = {
  intl: ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'],
  intlFlat: ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'],
  sv: ['C', 'Ciss', 'D', 'Diss', 'E', 'F', 'Fiss', 'G', 'Giss', 'A', 'Aiss', 'H'],
  svFlat: ['C', 'Dess', 'D', 'Ess', 'E', 'F', 'Gess', 'G', 'Ass', 'A', 'B', 'H'],
  solfege: ['do', 'di', 're', 'ri', 'mi', 'fa', 'fi', 'sol', 'si', 'la', 'li', 'ti'],
  solfegeFlat: ['do', 'ra', 're', 'me', 'mi', 'fa', 'se', 'sol', 'le', 'la', 'te', 'ti'],
};

/**
 * Display label for a pitch. system: "intl" (C D E F G A B), "sv" (Swedish
 * names with H for B natural and B for B flat) or "solfege".
 */
export function label(midi, system = 'intl', flats = false) {
  const table = LABELS[system + (flats ? 'Flat' : '')] || LABELS.intl;
  return table[pitchClass(midi)];
}

const QUALITIES = [
  ['maj7', [0, 4, 7, 11]], ['M7', [0, 4, 7, 11]], ['m7b5', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]],
  ['m7', [0, 3, 7, 10]], ['m6', [0, 3, 7, 9]], ['add9', [0, 4, 7, 14]], ['sus2', [0, 2, 7]],
  ['sus4', [0, 5, 7]], ['sus', [0, 5, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['+', [0, 4, 8]],
  ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['6', [0, 4, 7, 9]], ['9', [0, 4, 7, 10, 14]], ['5', [0, 7]],
  ['', [0, 4, 7]],
];

/** Parse a chord symbol such as "Am", "G7", "D/F#" or "Cmaj7". Returns null for "N.C.". */
export function parseChord(symbol) {
  const m = /^([A-G](?:#|b)?)([^/]*)(?:\/([A-G](?:#|b)?))?$/.exec(String(symbol).trim());
  if (!m) return null;
  const quality = QUALITIES.find(([name]) => name === m[2]);
  if (!quality) return null;
  const root = pitchClass(STEP_PC[m[1][0]] + (m[1][1] === '#' ? 1 : m[1][1] === 'b' ? -1 : 0));
  const bass = m[3] ? pitchClass(STEP_PC[m[3][0]] + (m[3][1] === '#' ? 1 : m[3][1] === 'b' ? -1 : 0)) : root;
  return { symbol, root, bass, quality: quality[0], intervals: quality[1], flats: /b/.test(m[1]) || m[1] === 'F' };
}

/** Name the chord formed by a set of MIDI pitches, or null. */
export function detectChord(midis, flats = false) {
  const pcs = [...new Set(midis.map(pitchClass))];
  if (pcs.length < 3) return null;
  const lowest = pitchClass(Math.min(...midis));
  const names = flats ? FLAT : SHARP;
  let best = null;
  for (const root of pcs) {
    for (const [name, intervals] of QUALITIES) {
      if (name === 'M7' || name === 'sus' || name === '+' || name === '5') continue;
      const set = intervals.map((i) => pitchClass(root + i));
      if (set.length !== pcs.length || !pcs.every((pc) => set.includes(pc))) continue;
      const cand = { symbol: names[root] + name + (root === lowest ? '' : `/${names[lowest]}`), inverted: root !== lowest };
      if (!best || (best.inverted && !cand.inverted)) best = cand;
    }
  }
  return best ? best.symbol : null;
}
