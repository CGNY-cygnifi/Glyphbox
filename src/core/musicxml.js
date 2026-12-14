// MusicXML import (score-partwise, and the rarer score-timewise), including
// compressed .mxl files. Works the same in the browser and in Node: it has
// its own small XML reader instead of DOMParser.
//
// What is read: pitches, lengths, rests, chords, ties, voices (backup and
// forward), the two staves of a piano part (staff 1 = right hand, staff 2 =
// left hand), fingering, pickup bar, key, time signature, tempo and chord
// symbols. What is not: see docs/IMPORT.md (repeats are not unfolded, grace
// notes and percussion are skipped, only the first key/time/tempo is kept).
import { snap } from './notation.js';
import { keyName } from './midifile.js';

// ---- a small XML reader -----------------------------------------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescape(text) {
  if (text.indexOf('&') < 0) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code] ?? whole;
  });
}

/**
 * Parse XML into a tree of { name, attrs, children, text }. Comments,
 * processing instructions and the DOCTYPE are skipped. Throws on text that is
 * not XML at all; it is forgiving about the rest.
 */
export function parseXml(source) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const len = source.length;
  let i = 0;
  while (i < len) {
    const lt = source.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) stack[stack.length - 1].text += unescape(source.slice(i, lt));
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      i = end < 0 ? len : end + 3;
    } else if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      stack[stack.length - 1].text += source.slice(lt + 9, end < 0 ? len : end);
      i = end < 0 ? len : end + 3;
    } else if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2);
      i = end < 0 ? len : end + 2;
    } else if (source.startsWith('<!', lt)) {
      // DOCTYPE, possibly with an internal subset in [ ].
      let depth = 0;
      let j = lt + 2;
      for (; j < len; j++) {
        const c = source[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (source[lt + 1] === '/') {
      const end = source.indexOf('>', lt);
      if (stack.length > 1) stack.pop();
      i = end < 0 ? len : end + 1;
    } else {
      // Find the end of the tag, minding ">" inside quoted attribute values.
      let j = lt + 1;
      let quote = '';
      for (; j < len; j++) {
        const c = source[j];
        if (quote) {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
      }
      if (j >= len) throw new Error('Not well-formed XML');
      const selfClosing = source[j - 1] === '/';
      const inner = source.slice(lt + 1, selfClosing ? j - 1 : j);
      const space = inner.search(/\s/);
      const name = (space < 0 ? inner : inner.slice(0, space)).trim();
      if (!name) throw new Error('Not well-formed XML');
      const attrs = {};
      if (space >= 0) {
        const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let m;
        while ((m = re.exec(inner.slice(space)))) attrs[m[1]] = unescape(m[2] ?? m[3] ?? '');
      }
      const el = { name, attrs, children: [], text: '' };
      stack[stack.length - 1].children.push(el);
      if (!selfClosing) stack.push(el);
      i = j + 1;
    }
  }
  if (!root.children.length) throw new Error('Not an XML document');
  return root;
}

const child = (el, name) => (el ? el.children.find((c) => c.name === name) : undefined);
const children = (el, name) => (el ? el.children.filter((c) => c.name === name) : []);
const textOf = (el, name) => {
  const c = child(el, name);
  return c ? c.text.trim() : '';
};
const numberOf = (el, name, fallback = 0) => {
  const v = parseFloat(textOf(el, name));
  return Number.isFinite(v) ? v : fallback;
};
function find(el, name) {
  for (const c of el.children) {
    if (c.name === name) return c;
    const deep = find(c, name);
    if (deep) return deep;
  }
  return null;
}
function findAll(el, name, out = []) {
  for (const c of el.children) {
    if (c.name === name) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

// ---- MusicXML -> notes ------------------------------------------------------

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const KIND = {
  major: '', minor: 'm', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7', diminished: 'dim',
  augmented: 'aug', 'suspended-fourth': 'sus4', 'suspended-second': 'sus2', 'half-diminished': 'm7b5',
  'diminished-seventh': 'dim7', 'major-sixth': '6', 'minor-sixth': 'm6', 'dominant-ninth': '9', power: '5',
  'major-ninth': 'maj7', 'minor-ninth': 'm7', 'dominant-11th': '7', 'dominant-13th': '7', 'major-minor': 'm',
};
const UNIT = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 };

/** Chord quality as the app writes it, or null for kinds without a plain triad ("other", "none"). */
function chordQuality(kind) {
  if (kind in KIND) return KIND[kind];
  if (kind.startsWith('major')) return '';
  if (kind.startsWith('minor')) return 'm';
  if (kind.startsWith('dominant')) return '7';
  if (kind.startsWith('diminished')) return 'dim';
  if (kind.startsWith('augmented')) return 'aug';
  if (kind.startsWith('suspended')) return 'sus4';
  return null;
}

function noteName(stepEl, alterEl) {
  const step = (stepEl || '').toUpperCase();
  if (!(step in STEP)) return '';
  const alter = Math.round(parseFloat(alterEl) || 0);
  return step + (alter > 0 ? '#'.repeat(Math.min(2, alter)) : alter < 0 ? 'b'.repeat(Math.min(2, -alter)) : '');
}

/** Regroup score-timewise (measures holding parts) as parts holding measures. */
function partsOf(score) {
  if (score.name !== 'score-timewise') return children(score, 'part');
  const parts = new Map();
  for (const measure of children(score, 'measure')) {
    for (const part of children(measure, 'part')) {
      const id = part.attrs.id || '';
      if (!parts.has(id)) parts.set(id, { name: 'part', attrs: { id }, children: [], text: '' });
      parts.get(id).children.push({ name: 'measure', attrs: measure.attrs, children: part.children, text: '' });
    }
  }
  return [...parts.values()];
}

/** Read one part. Positions are in beats from the start of the piece. */
function readPart(part, shared) {
  const notes = [];
  const chords = [];
  let divisions = 1;
  let staves = 1;
  let clef = '';
  let barStart = 0;
  const open = new Map(); // tied notes waiting for their continuation
  const measures = children(part, 'measure');
  measures.forEach((measure, index) => {
    let pos = barStart;
    let lastStart = barStart;
    let end = barStart;
    for (const el of measure.children) {
      if (el.name === 'attributes') {
        const d = numberOf(el, 'divisions', 0);
        if (d > 0) divisions = d;
        const st = numberOf(el, 'staves', 0);
        if (st > 0) staves = st;
        const firstClef = children(el, 'clef').find((c) => !c.attrs.number || c.attrs.number === '1');
        if (firstClef && !clef) clef = textOf(firstClef, 'sign'); // later clef changes do not move the hand
        const key = child(el, 'key');
        if (key && shared.key == null && child(key, 'fifths')) {
          shared.key = keyName(numberOf(key, 'fifths', 0), textOf(key, 'mode') === 'minor');
        }
        const time = child(el, 'time');
        if (time && !shared.time && textOf(time, 'beats') && textOf(time, 'beat-type')) {
          // "3+2" style signatures are summed.
          const beats = textOf(time, 'beats').split('+').reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
          shared.time = `${beats}/${parseInt(textOf(time, 'beat-type'), 10) || 4}`;
        }
      } else if (el.name === 'backup') {
        pos -= numberOf(el, 'duration', 0) / divisions;
        if (pos < barStart) pos = barStart;
      } else if (el.name === 'forward') {
        pos += numberOf(el, 'duration', 0) / divisions;
        end = Math.max(end, pos);
      } else if (el.name === 'direction' || el.name === 'sound') {
        if (shared.tempo == null) {
          const sound = el.name === 'sound' ? el : find(el, 'sound');
          const metronome = find(el, 'metronome');
          if (sound && parseFloat(sound.attrs.tempo) > 0) shared.tempo = parseFloat(sound.attrs.tempo);
          else if (metronome && numberOf(metronome, 'per-minute', 0) > 0) {
            const unit = UNIT[textOf(metronome, 'beat-unit')] || 1;
            const dotted = child(metronome, 'beat-unit-dot') ? 1.5 : 1;
            shared.tempo = numberOf(metronome, 'per-minute', 0) * unit * dotted;
          }
        }
      } else if (el.name === 'harmony') {
        const root = child(el, 'root');
        const name = root ? noteName(textOf(root, 'root-step'), textOf(root, 'root-alter')) : '';
        const kindEl = child(el, 'kind');
        const kind = kindEl ? kindEl.text.trim() : 'major';
        const quality = chordQuality(kind);
        if (name && quality != null) {
          const bass = child(el, 'bass');
          const bassName = bass ? noteName(textOf(bass, 'bass-step'), textOf(bass, 'bass-alter')) : '';
          const offset = numberOf(el, 'offset', 0) / divisions;
          chords.push({ symbol: name + quality + (bassName && bassName !== name ? `/${bassName}` : ''), start: pos + offset });
        }
      } else if (el.name === 'note') {
        if (child(el, 'grace') || child(el, 'cue')) continue; // ornaments and cue notes are not played
        const dur = numberOf(el, 'duration', 0) / divisions;
        const isChord = Boolean(child(el, 'chord'));
        const start = isChord ? lastStart : pos;
        if (!isChord) {
          lastStart = pos;
          pos += dur;
          end = Math.max(end, pos);
        }
        const pitch = child(el, 'pitch');
        if (!pitch || child(el, 'rest') || dur <= 0) continue; // rests, unpitched percussion
        const step = textOf(pitch, 'step').toUpperCase();
        if (!(step in STEP)) continue;
        const alter = Math.round(numberOf(pitch, 'alter', 0));
        const midi = (numberOf(pitch, 'octave', 4) + 1) * 12 + STEP[step] + alter;
        if (!(midi >= 0 && midi <= 127)) continue;
        const staff = Math.round(numberOf(el, 'staff', 1));
        const hand = staves >= 2 ? (staff >= 2 ? 'L' : 'R') : clef === 'F' ? 'L' : 'R';
        const ties = [...children(el, 'tie'), ...findAll(el, 'tied')].map((x) => x.attrs.type);
        const key = `${midi}:${staff}`;
        const waiting = open.get(key);
        if (waiting && ties.includes('stop')) {
          waiting.dur = start + dur - waiting.start;
          if (!ties.includes('start')) open.delete(key);
          continue;
        }
        const note = { midi, start, dur, hand, spell: noteName(step, alter) };
        const fingering = find(el, 'fingering');
        const finger = fingering ? parseInt(fingering.text, 10) : NaN;
        if (finger >= 1 && finger <= 5) note.finger = finger;
        notes.push(note);
        if (ties.includes('start')) open.set(key, note);
        else open.delete(key);
      }
    }
    if (index === 0) shared.firstBar = Math.max(shared.firstBar || 0, end - barStart);
    barStart = end;
  });
  return { notes, chords, staves, clef, length: barStart };
}

/**
 * Read a MusicXML document.
 * @param {string} text
 * @returns {{title:string, composer:string, tempo:number, time:string, key:string, pickup:number,
 *   notes:{midi:number,start:number,dur:number,hand:'R'|'L',finger?:number,spell?:string}[],
 *   chords?:{symbol:string,start:number,dur:number}[]}}
 */
export function parseMusicXml(text) {
  const doc = parseXml(String(text));
  const score = doc.children.find((c) => c.name === 'score-partwise' || c.name === 'score-timewise');
  if (!score) throw new Error('Not a MusicXML score');
  const title = textOf(child(score, 'work'), 'work-title') || textOf(score, 'movement-title') || (find(score, 'credit-words')?.text.trim() ?? '');
  const creators = findAll(score, 'creator');
  const composer = (creators.find((c) => c.attrs.type === 'composer') || creators[0])?.text.trim() || '';

  const shared = { key: null, time: '', tempo: null, firstBar: 0 };
  const parts = partsOf(score).map((part) => readPart(part, shared)).filter((p) => p.notes.length);
  if (!parts.length) throw new Error('The score has no notes');

  // A piano part has two staves. Otherwise two single-staff parts are taken as the two hands.
  let chosen;
  const piano = parts.find((p) => p.staves >= 2);
  if (piano) chosen = [piano];
  else if (parts.length >= 2) {
    const mean = (p) => p.notes.reduce((a, n) => a + n.midi, 0) / p.notes.length;
    const [a, b] = parts;
    const [high, low] = mean(a) >= mean(b) ? [a, b] : [b, a];
    for (const n of high.notes) n.hand = 'R';
    for (const n of low.notes) n.hand = 'L';
    chosen = [high, low];
  } else chosen = [parts[0]];

  const notes = chosen
    .flatMap((p) => p.notes)
    .map((n) => ({ ...n, start: snap(n.start), dur: snap(n.dur) }))
    .filter((n) => n.dur > 0)
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  const length = notes.reduce((a, n) => Math.max(a, n.start + n.dur), Math.max(...chosen.map((p) => p.length)));

  const time = shared.time || '4/4';
  const [num, den] = time.split('/').map(Number);
  const beatsPerBar = (num * 4) / den;
  const pickup = shared.firstBar > 0 && shared.firstBar < beatsPerBar - 1e-6 ? snap(shared.firstBar) : 0;

  const result = {
    title,
    composer,
    tempo: Math.round(shared.tempo || 100),
    time,
    key: shared.key || 'C',
    pickup,
    notes,
  };
  const harmony = (parts.find((p) => p.chords.length) || { chords: [] }).chords.sort((a, b) => a.start - b.start);
  if (harmony.length) {
    result.chords = harmony
      .map((c, i) => ({ symbol: c.symbol, start: snap(c.start), dur: snap((harmony[i + 1] ? harmony[i + 1].start : length) - c.start) }))
      .filter((c) => c.dur > 0);
  }
  return result;
}

// ---- .mxl (zip) -------------------------------------------------------------

/** Decode XML bytes: UTF-8 unless a byte-order mark says UTF-16. */
export function decodeXmlBytes(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes);
}

async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack .mxl files');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * List the files in a zip archive (stored or deflated entries, no zip64, no
 * encryption). Returns name -> function that unpacks that file.
 */
export function readZip(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip archive');
  const count = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  const files = new Map();
  for (let n = 0; n < count && pos + 46 <= bytes.length; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const size = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const local = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    files.set(name, async () => {
      if (view.getUint32(local, true) !== 0x04034b50) throw new Error('Damaged zip archive');
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const body = bytes.subarray(start, start + size);
      if (method === 0) return body;
      if (method === 8) return inflate(body);
      throw new Error(`Unsupported zip compression (${method})`);
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

/** Text of the score inside a compressed MusicXML file (.mxl). */
export async function readMxl(data) {
  const files = readZip(data);
  let path = '';
  const container = files.get('META-INF/container.xml');
  if (container) {
    try {
      const rootfile = find(parseXml(decodeXmlBytes(await container())), 'rootfile');
      if (rootfile?.attrs['full-path'] && files.has(rootfile.attrs['full-path'])) path = rootfile.attrs['full-path'];
    } catch {
      /* fall through to guessing */
    }
  }
  if (!path) path = [...files.keys()].find((name) => !name.startsWith('META-INF/') && /\.(musicxml|xml)$/i.test(name)) || '';
  if (!path) throw new Error('No score inside the .mxl file');
  return decodeXmlBytes(await files.get(path)());
}
