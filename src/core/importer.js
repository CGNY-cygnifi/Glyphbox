// Local import of the student's own files: MIDI (.mid) and MusicXML
// (.musicxml, .xml, .mxl). The file is read in the browser and turned into a
// song with a `notes` list that buildScore() in score.js understands. Nothing
// is uploaded anywhere.
//
// What is and is not supported is listed in docs/IMPORT.md.
import { snap } from './notation.js';
import { parseChord, keyFifths } from './theory.js';
import { parseMidi, encodeMidi } from './midifile.js';
import { parseMusicXml, readMxl, decodeXmlBytes } from './musicxml.js';

export const UNKNOWN_LICENSE = 'okänd – eget ansvar';

/** Stable id from the file's bytes (FNV-1a), so importing a file again replaces the old copy. */
export function fileHash(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0') + bytes.length.toString(36);
}

const baseName = (filename = '') => filename.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();

function beatsPerBar(time) {
  const [num, den] = String(time).split('/').map(Number);
  return num > 0 && den > 0 ? (num * 4) / den : 4;
}

// ---- hands ------------------------------------------------------------------

/**
 * Split notes without hand information between the hands by pitch. Each hand
 * has a position that follows what it has just played, so a melody that dips
 * below middle C stays in the right hand; notes struck together are divided
 * where it costs the hands least movement, and the hands never cross.
 */
export function splitHands(notes) {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
  let right = 67;
  let left = 48;
  const out = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].start - sorted[i].start < 0.03) j++;
    const group = sorted.slice(i, j); // ascending pitch
    let bestCut = 0;
    let bestCost = Infinity;
    for (let cut = 0; cut <= group.length; cut++) {
      let cost = 0;
      for (let k = 0; k < group.length; k++) cost += Math.abs(group[k].midi - (k < cut ? left : right));
      // One hand reaches about an octave.
      if (cut > 1) cost += Math.max(0, group[cut - 1].midi - group[0].midi - 12) * 4;
      if (group.length - cut > 1) cost += Math.max(0, group.at(-1).midi - group[cut].midi - 12) * 4;
      // Middle C as the default border when nothing else decides.
      for (let k = 0; k < group.length; k++) if (k < cut !== group[k].midi < 60) cost += 1.5;
      if (cost < bestCost) {
        bestCost = cost;
        bestCut = cut;
      }
    }
    const lows = group.slice(0, bestCut);
    const highs = group.slice(bestCut);
    for (const n of lows) out.push({ ...n, hand: 'L' });
    for (const n of highs) out.push({ ...n, hand: 'R' });
    const mean = (list) => list.reduce((a, n) => a + n.midi, 0) / list.length;
    if (lows.length) left += (mean(lows) - left) * 0.4;
    if (highs.length) right += (mean(highs) - right) * 0.4;
    // Keep the hands apart so one line cannot pull both positions together.
    if (right - left < 7) {
      const mid = (right + left) / 2;
      right = mid + 3.5;
      left = mid - 3.5;
    }
    i = j;
  }
  return out;
}

// Whole words only: "Rhodes" is not a right hand.
const RIGHT_NAME = /(^|[^a-zåäö])(right|rh|r\.h|höger|hoger|treble|upper|diskant|melody|melodi)([^a-zåäö]|$)/i;
const LEFT_NAME = /(^|[^a-zåäö])(left|lh|l\.h|vänster|vanster|bass|bas|lower)([^a-zåäö]|$)/i;

/** Decide the hands for a parsed MIDI file. */
function handsFromMidi(midi) {
  const tracks = midi.tracks
    .map((t) => ({ name: t.name, notes: t.notes.filter((n) => n.channel !== 9 && n.dur > 0) })) // channel 10 = drums
    .filter((t) => t.notes.length);
  if (!tracks.length) throw new Error('The MIDI file has no notes');
  const mean = (list) => list.reduce((a, n) => a + n.midi, 0) / list.length;
  const tag = (list, hand) => list.map((n) => ({ ...n, hand }));

  const named = { R: tracks.find((t) => RIGHT_NAME.test(t.name)), L: tracks.find((t) => LEFT_NAME.test(t.name)) };
  if (named.R && named.L && named.R !== named.L) return { notes: [...tag(named.R.notes, 'R'), ...tag(named.L.notes, 'L')], how: 'names' };
  if (tracks.length === 2) {
    const [a, b] = tracks;
    const [high, low] = mean(a.notes) >= mean(b.notes) ? [a, b] : [b, a];
    return { notes: [...tag(high.notes, 'R'), ...tag(low.notes, 'L')], how: 'tracks' };
  }
  if (tracks.length === 1) {
    const channels = [...new Set(tracks[0].notes.map((n) => n.channel))];
    if (channels.length === 2) {
      const [a, b] = channels.map((c) => tracks[0].notes.filter((n) => n.channel === c));
      const [high, low] = mean(a) >= mean(b) ? [a, b] : [b, a];
      return { notes: [...tag(high, 'R'), ...tag(low, 'L')], how: 'channels' };
    }
  }
  return { notes: splitHands(tracks.flatMap((t) => t.notes)), how: 'pitch' };
}

// ---- tidying ----------------------------------------------------------------

/** Note values a length is pulled to when it is close: multiples of a sixteenth and of a triplet eighth. */
function nearestValue(dur) {
  const a = Math.max(0.25, Math.round(dur * 4) / 4);
  const b = Math.max(1 / 3, Math.round(dur * 3) / 3);
  return Math.abs(a - dur) <= Math.abs(b - dur) ? a : b;
}

/**
 * One key cannot sound twice at once: the same note written twice at the same
 * moment (two voices) becomes one, and a note still sounding when the same
 * key is struck again ends there.
 */
export function cleanOverlaps(notes) {
  const out = notes.map((n) => ({ ...n })).sort((a, b) => a.midi - b.midi || a.start - b.start);
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i];
    const b = out[i + 1];
    if (a.midi !== b.midi) continue;
    if (Math.abs(a.start - b.start) < 1e-6) {
      b.dur = Math.max(a.dur, b.dur);
      if (a.finger && !b.finger) b.finger = a.finger;
      a.dur = 0;
    } else if (a.start + a.dur > b.start) a.dur = snap(b.start - a.start);
  }
  return out.filter((n) => n.dur > 0).sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/**
 * Careful quantisation. A file written by a notation program sits on a grid
 * already: its positions are rounded to that grid and lengths that are close
 * to a note value (programs shorten notes a little for playback) get that
 * value. A recorded performance is left as it was played, because guessing
 * its rhythm would do more harm than good; the staff view rounds for itself.
 * @returns {{notes:object[], onGrid:boolean}}
 */
export function tidyNotes(notes) {
  const GRID = 24; // a 24th of a beat holds 32nd notes as well as triplets
  let off = 0;
  for (const n of notes) off += Math.abs(n.start * GRID - Math.round(n.start * GRID)) / GRID;
  const onGrid = notes.length > 0 && off / notes.length < 0.003;
  const out = notes.map((n) => {
    let start = n.start;
    let dur = n.dur;
    if (onGrid) {
      start = Math.round(start * GRID) / GRID;
      const value = nearestValue(dur);
      dur = Math.abs(value - dur) <= Math.max(0.06, 0.13 * value) ? value : Math.round(dur * 48) / 48;
    }
    return { ...n, start: snap(Math.max(0, start)), dur: snap(Math.max(1 / 16, dur)) };
  });
  return { notes: cleanOverlaps(out), onGrid };
}

/**
 * Remove empty bars at the beginning. Notes that start late in the first bar
 * become a pickup bar. Returns the shift (in beats) and the pickup length.
 */
export function trimStart(notes, time) {
  if (!notes.length) return { shift: 0, pickup: 0 };
  const bar = beatsPerBar(time);
  const first = notes.reduce((a, n) => Math.min(a, n.start), Infinity);
  const emptyBars = Math.floor((first + 1e-6) / bar);
  const rest = first - emptyBars * bar;
  // A first note in the second half of the bar is an upbeat; earlier than that it is just a rest.
  if (rest >= bar / 2 - 1e-6 && rest > 1e-6) return { shift: snap(first), pickup: snap(bar - rest) };
  return { shift: snap(emptyBars * bar), pickup: 0 };
}

// ---- describing the song ----------------------------------------------------

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

/** Guess the key from which notes are used and for how long (Krumhansl's key profiles). */
export function estimateKey(notes) {
  const weight = new Array(12).fill(0);
  for (const n of notes) weight[((n.midi % 12) + 12) % 12] += Math.min(n.dur, 4);
  const corr = (profile, tonic) => {
    const mw = weight.reduce((a, b) => a + b, 0) / 12;
    const mp = profile.reduce((a, b) => a + b, 0) / 12;
    let num = 0;
    let dw = 0;
    let dp = 0;
    for (let i = 0; i < 12; i++) {
      const w = weight[(i + tonic) % 12] - mw;
      const p = profile[i] - mp;
      num += w * p;
      dw += w * w;
      dp += p * p;
    }
    return dw && dp ? num / Math.sqrt(dw * dp) : 0;
  };
  let best = { key: 'C', score: -Infinity };
  for (let tonic = 0; tonic < 12; tonic++) {
    const major = corr(MAJOR, tonic);
    const minor = corr(MINOR, tonic);
    if (major > best.score) best = { key: MAJOR_NAMES[tonic], score: major };
    if (minor > best.score) best = { key: MINOR_NAMES[tonic], score: minor };
  }
  return best.key;
}

/**
 * Rough difficulty 1-5 from speed, both hands, chords, reach and black keys.
 * The speed limits were set by comparing with the levels of the app's own songs.
 */
export function estimateLevel(notes, tempo) {
  if (!notes.length) return 1;
  const perSecond = (list) => {
    const starts = [...new Set(list.map((n) => n.start))].sort((a, b) => a - b);
    if (starts.length < 2) return 0;
    // Typical distances between notes (the quicker quarter and the median), not the average over long rests.
    const gaps = starts.slice(1).map((s, i) => s - starts[i]).sort((a, b) => a - b);
    const rate = (share) => tempo / 60 / (gaps[Math.floor(gaps.length * share)] || 1);
    return (rate(0.25) + rate(0.5)) / 2;
  };
  const right = notes.filter((n) => n.hand !== 'L');
  const left = notes.filter((n) => n.hand === 'L');
  const speed = Math.max(perSecond(right), perSecond(left));
  let level = speed < 2 ? 1 : speed < 3 ? 2 : speed < 4.5 ? 3 : speed < 6.5 ? 4 : 5;
  if (left.length > notes.length * 0.15 && right.length > notes.length * 0.15) level += 1; // both hands
  const groups = new Map();
  for (const n of notes) {
    const key = `${n.hand}:${n.start}`;
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  const chordShare = [...groups.values()].filter((c) => c >= 3).length / groups.size;
  if (chordShare > 0.15) level += 1;
  const reach = (list) => (list.length ? list.reduce((a, n) => Math.max(a, n.midi), 0) - list.reduce((a, n) => Math.min(a, n.midi), 127) : 0);
  if (Math.max(reach(right), reach(left)) > 19) level += 0.5;
  const black = notes.filter((n) => [1, 3, 6, 8, 10].includes(((n.midi % 12) + 12) % 12)).length / notes.length;
  if (black > 0.3) level += 0.5;
  return Math.max(1, Math.min(5, Math.round(level)));
}

/** Practice sections of four or eight bars: [name, fromBar, toBar]. */
function autoSections(length, time, pickup) {
  const bar = beatsPerBar(time);
  const bars = Math.ceil((length - pickup - 1e-6) / bar);
  if (bars < 8) return [];
  const size = bars <= 16 ? 4 : bars <= 96 ? 8 : 16;
  const out = [];
  for (let from = 1; from <= bars; from += size) {
    const to = Math.min(bars, from + size - 1);
    if (to - from + 1 >= 2) out.push([`${from}–${to}`, from, to]);
  }
  return out;
}

/** Keys the rest of the app draws a key signature for; others are given by their twin with the same signature. */
const SAME_SIGNATURE = { Cb: 'B', 'C#': 'Db', Abm: 'G#m', Ebm: 'Gb', 'D#m': 'F#', 'A#m': 'Bbm' };
export function knownKey(key) {
  const name = SAME_SIGNATURE[key] || key || 'C';
  return name === 'C' || name === 'Am' || keyFifths(name) !== 0 ? name : 'C';
}

/** More notes than this do not fit in the browser's storage for a profile. */
export const MAX_NOTES = 20000;

function makeSong({ id, title, composer, tempo, time, key, pickup, notes, chords, filename, format }) {
  if (notes.length > MAX_NOTES) throw new Error(`The file is too large: ${notes.length} notes (at most ${MAX_NOTES})`);
  const name = (title || '').trim() || baseName(filename) || 'Import';
  const author = (composer || '').trim();
  const length = notes.reduce((a, n) => Math.max(a, n.start + n.dur), 0);
  const song = {
    id: `import-${id}`,
    title: { sv: name, en: name },
    composer: author,
    genre: 'import',
    level: estimateLevel(notes, tempo),
    skills: [],
    tempo: Math.max(30, Math.min(240, Math.round(tempo) || 100)),
    time,
    key: knownKey(key),
    notes,
    imported: true,
    importedFrom: format,
    composition: { author: author || 'okänd / unknown', license: UNKNOWN_LICENSE, source: filename || '' },
  };
  if (pickup > 0) song.pickup = pickup;
  if (chords && chords.length) song.chords = chords;
  const sections = autoSections(length, time, pickup);
  if (sections.length) song.sections = sections;
  // Imports do not pass through loadContent(), which builds this for the packs.
  song.license = {
    composition: song.composition,
    notation: { author: '', license: UNKNOWN_LICENSE, source: filename || '' },
    audio: { author: 'Syntetiseras i appen / synthesised in the app', license: '–' },
  };
  return song;
}

// ---- the two formats --------------------------------------------------------

const GENERIC_NAME = /^(piano|pianoforte|klaver|flygel|acoustic|grand|electric|bright|keyboard|instrument|staff|track|spår|midi|voice|right|left|rh|lh|untitled|tonfall|\d)/i;

/**
 * @param {Uint8Array} bytes
 * @param {string} [filename]
 */
export function songFromMidi(bytes, filename = '') {
  const midi = parseMidi(bytes);
  const { notes: handed, how } = handsFromMidi(midi);
  let { notes, onGrid } = tidyNotes(handed.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, hand: n.hand })));
  if (!notes.length) throw new Error('The MIDI file has no notes');
  const usable = (time) => (/^\d+\/(1|2|4|8|16)$/.test(time) && !time.startsWith('0/') ? time : '4/4');
  let time = usable(midi.time);
  let shift = 0;
  let pickup = 0;
  // A short first bar with its own time signature is how some programs write a pickup.
  const second = midi.times[1];
  const shortFirstBar = Boolean(second && midi.times[0].beat === 0 && second.beat > 0 && second.beat < beatsPerBar(usable(second.time)) - 1e-6);
  if (shortFirstBar) {
    time = usable(second.time);
    pickup = snap(second.beat);
  } else ({ shift, pickup } = trimStart(notes, time));
  if (shift) notes = notes.map((n) => ({ ...n, start: snap(n.start - shift) }));
  // The name of the sequence: by the standard the first track's name, when it is not just an instrument.
  const first = midi.tracks[0];
  const named = first && first.name && (midi.format === 0 || !first.notes.length) && !GENERIC_NAME.test(first.name) && first.name.length > 2 ? first.name : '';
  const song = makeSong({
    id: fileHash(bytes),
    title: named || baseName(filename),
    composer: '',
    tempo: midi.tempo,
    time,
    key: midi.key || estimateKey(notes),
    pickup,
    notes,
    filename,
    format: 'midi',
  });
  // What the import had to decide or leave out, for anyone who wants to show it.
  song.importInfo = { hands: how, quantised: onGrid, tempoChanges: midi.tempos.length - 1, timeChanges: midi.times.length - 1 - (shortFirstBar ? 1 : 0) };
  return song;
}

/**
 * @param {string} text the MusicXML document
 * @param {string} [filename]
 * @param {Uint8Array} [bytes] the file's bytes, for a stable id (the text is used otherwise)
 */
export function songFromMusicXml(text, filename = '', bytes) {
  const xml = parseMusicXml(text);
  let notes = cleanOverlaps(
    xml.notes.map((n) => {
      const note = { midi: n.midi, start: n.start, dur: n.dur, hand: n.hand };
      if (n.finger) note.finger = n.finger;
      if (n.spell) note.spell = n.spell;
      return note;
    }),
  );
  let chords = (xml.chords || []).filter((c) => parseChord(c.symbol));
  let pickup = xml.pickup;
  // Empty bars before the music starts are dropped (a real pickup bar is kept).
  if (!pickup) {
    const trimmed = trimStart(notes, xml.time);
    if (trimmed.shift) {
      notes = notes.map((n) => ({ ...n, start: snap(n.start - trimmed.shift) }));
      chords = chords.map((c) => ({ ...c, start: snap(c.start - trimmed.shift) })).filter((c) => c.start >= 0);
      pickup = trimmed.pickup;
    }
  }
  return makeSong({
    id: fileHash(bytes || new TextEncoder().encode(text)),
    title: xml.title || baseName(filename),
    composer: xml.composer,
    tempo: xml.tempo,
    time: xml.time,
    key: xml.key,
    pickup,
    notes,
    chords,
    filename,
    format: 'musicxml',
  });
}

/** 'midi' | 'mxl' | 'musicxml' | '' from the first bytes and the file name. */
export function detectFormat(bytes, filename = '') {
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic === 'MThd' || (magic === 'RIFF' && /\.(mid|midi|rmi)$/i.test(filename))) return 'midi';
  if (magic.startsWith('PK')) return 'mxl';
  const head = decodeXmlBytes(bytes.subarray(0, 400)).replace(/^﻿/, '').trimStart();
  if (head.startsWith('<')) return 'musicxml';
  if (/\.(mid|midi)$/i.test(filename)) return 'midi';
  if (/\.mxl$/i.test(filename)) return 'mxl';
  if (/\.(xml|musicxml)$/i.test(filename)) return 'musicxml';
  return '';
}

/**
 * Turn a file's bytes into a song.
 * @param {Uint8Array|ArrayBuffer} data
 * @param {string} [filename]
 * @returns {Promise<object>} a song for app.store.saveImport()
 */
export async function importBytes(data, filename = '') {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const format = detectFormat(bytes, filename);
  if (format === 'midi') return songFromMidi(bytes, filename);
  if (format === 'mxl') return songFromMusicXml(await readMxl(bytes), filename, bytes);
  if (format === 'musicxml') return songFromMusicXml(decodeXmlBytes(bytes), filename, bytes);
  throw new Error('Unknown file type: only MIDI (.mid) and MusicXML (.musicxml, .xml, .mxl) can be imported');
}

/**
 * Import a file the student picked or dropped. Everything happens locally.
 * @param {File|Blob} file
 * @returns {Promise<object>} song
 */
export async function importFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return importBytes(bytes, file.name || '');
}

/** A song or score as a MIDI file (the reverse of the import). */
export function exportMidi(song) {
  const title = typeof song.title === 'object' ? song.title.sv || song.title.en || '' : song.title || '';
  return encodeMidi({ tempo: song.tempo, time: typeof song.time === 'string' ? song.time : `${song.time?.num || 4}/${song.time?.den || 4}`, key: song.key, title, notes: song.notes || [] });
}
