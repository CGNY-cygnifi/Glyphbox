// Standard MIDI files (.mid): reading for import, writing for export.
// Positions and lengths are in beats (quarter note = 1), like everywhere else
// in the app.

const text = (bytes) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (b) => String.fromCharCode(b)).join(''); // Latin-1
  }
};

const KEYS_MAJOR = { '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F', 0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'C#' };
const KEYS_MINOR = { '-7': 'Abm', '-6': 'Ebm', '-5': 'Bbm', '-4': 'Fm', '-3': 'Cm', '-2': 'Gm', '-1': 'Dm', 0: 'Am', 1: 'Em', 2: 'Bm', 3: 'F#m', 4: 'C#m', 5: 'G#m', 6: 'D#m', 7: 'A#m' };

/** Key name ("G", "Dm") from a number of sharps (+) or flats (-). */
export function keyName(fifths, minor = false) {
  return (minor ? KEYS_MINOR : KEYS_MAJOR)[fifths] ?? 'C';
}

/**
 * Read a Standard MIDI File (format 0 or 1).
 *
 * @param {Uint8Array|ArrayBuffer} data
 * @returns {{
 *   format:number, ppq:number, tempo:number, time:string, key?:string,
 *   tempos:{beat:number,bpm:number}[], times:{beat:number,time:string}[],
 *   tracks:{name:string, notes:{midi:number,start:number,dur:number,velocity:number,channel:number}[]}[]
 * }} tempo and time are the first ones in the file (tempos and times list every change); velocity is 0-1.
 */
export function parseMidi(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  const need = (n) => {
    if (pos + n > bytes.length) throw new Error('MIDI file is cut short');
  };
  const chunk = () => {
    need(8);
    const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const length = view.getUint32(pos + 4);
    pos += 8;
    return { id, length };
  };

  let head = chunk();
  if (head.id === 'RIFF') {
    // RMID: a MIDI file wrapped in a RIFF container.
    pos += 4;
    while (pos < bytes.length - 8) {
      const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
      if (id === 'MThd') break;
      pos++;
    }
    head = chunk();
  }
  if (head.id !== 'MThd' || head.length < 6) throw new Error('Not a MIDI file');
  need(head.length);
  const format = view.getUint16(pos);
  const trackCount = view.getUint16(pos + 2);
  const division = view.getUint16(pos + 4);
  pos += head.length;
  if (format > 1) throw new Error('MIDI format 2 is not supported');
  if (division & 0x8000) throw new Error('MIDI files with SMPTE timing are not supported');
  const ppq = division || 480;

  const result = { format, ppq, tempo: 120, time: '4/4', tempos: [], times: [], tracks: [] };
  let gotTempo = false;
  let gotTime = false;

  for (let t = 0; t < trackCount && pos < bytes.length; t++) {
    const { id, length } = chunk();
    const end = Math.min(bytes.length, pos + length);
    if (id !== 'MTrk') {
      pos = end;
      t--; // unknown chunks do not count as tracks
      if (pos >= bytes.length) break;
      continue;
    }
    const track = { name: '', notes: [] };
    const open = new Map(); // channel * 128 + pitch -> stack of notes waiting for their note-off
    let tick = 0;
    let running = 0;
    const varLen = () => {
      let value = 0;
      for (let i = 0; i < 4 && pos < end; i++) {
        const b = bytes[pos++];
        value = (value << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      return value;
    };
    const close = (key, at) => {
      const stack = open.get(key);
      const note = stack && stack.shift();
      if (note) note.dur = Math.max(0, at - note.start);
    };

    while (pos < end) {
      tick += varLen();
      if (pos >= end) break;
      let status = bytes[pos];
      if (status & 0x80) pos++;
      else status = running; // running status: the status byte is left out
      if (status === 0xff) {
        const type = bytes[pos++];
        const len = varLen();
        const body = bytes.subarray(pos, Math.min(end, pos + len));
        pos += len;
        if (type === 0x2f) break;
        if (type === 0x03 && !track.name) track.name = text(body).trim();
        else if (type === 0x51 && body.length >= 3) {
          const micro = (body[0] << 16) | (body[1] << 8) | body[2];
          const bpm = micro > 0 ? Math.round(6000000000 / micro) / 100 : 120;
          result.tempos.push({ beat: tick / ppq, bpm });
          if (!gotTempo) {
            result.tempo = bpm;
            gotTempo = true;
          }
        } else if (type === 0x58 && body.length >= 2) {
          const time = `${body[0]}/${2 ** body[1]}`;
          result.times.push({ beat: tick / ppq, time });
          if (!gotTime) {
            result.time = time;
            gotTime = true;
          }
        } else if (type === 0x59 && body.length >= 2 && !result.key) {
          const fifths = body[0] > 127 ? body[0] - 256 : body[0];
          result.key = keyName(fifths, body[1] === 1);
        }
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const len = varLen(); // system exclusive: skipped
        pos += len;
        continue;
      }
      if (status < 0x80) throw new Error('Damaged MIDI track');
      running = status;
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const d1 = bytes[pos++];
      const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[pos++];
      const key = channel * 128 + d1;
      if (kind === 0x90 && d2 > 0) {
        const note = { midi: d1, start: tick, dur: -1, velocity: d2 / 127, channel };
        track.notes.push(note);
        if (!open.has(key)) open.set(key, []);
        open.get(key).push(note);
      } else if (kind === 0x80 || kind === 0x90) {
        close(key, tick);
      }
    }
    // Notes that were never released last to the end of the track.
    for (const note of track.notes) if (note.dur < 0) note.dur = Math.max(0, tick - note.start);
    for (const note of track.notes) {
      note.start /= ppq;
      note.dur /= ppq;
    }
    track.notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    result.tracks.push(track);
    pos = end;
  }
  if (!result.tempos.length) result.tempos.push({ beat: 0, bpm: result.tempo });
  if (!result.times.length) result.times.push({ beat: 0, time: result.time });
  return result;
}

// ---- writing ----------------------------------------------------------------

function varBytes(value) {
  const out = [value & 0x7f];
  let v = Math.floor(value / 128);
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  return out;
}

const ascii = (s) => Array.from(s, (c) => c.charCodeAt(0));
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];

function trackChunk(events) {
  // Note-offs before note-ons at the same tick, so repeated notes stay apart.
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const body = [];
  let last = 0;
  for (const e of events) {
    body.push(...varBytes(Math.max(0, e.tick - last)), ...e.bytes);
    last = Math.max(last, e.tick);
  }
  body.push(0, 0xff, 0x2f, 0);
  return [...ascii('MTrk'), ...u32(body.length), ...body];
}

const meta = (type, data) => [0xff, type, ...varBytes(data.length), ...data];

/**
 * Write a Standard MIDI File (format 1). Notes with hand 'L' go to their own
 * track ("Left hand", channel 2), everything else to "Right hand" (channel 1),
 * so the hands survive a round trip through importFile().
 *
 * @param {{tempo?:number, time?:string, key?:string, title?:string,
 *   notes:{midi:number,start:number,dur:number,velocity?:number,hand?:string}[]}} song
 *   start and dur in beats; velocity 0-1
 * @returns {Uint8Array}
 */
export function encodeMidi({ tempo = 120, time = '4/4', key, title = '', notes = [] } = {}) {
  const ppq = 480;
  const tick = (beats) => Math.max(0, Math.round(beats * ppq));
  const [num, den] = String(time).split('/').map(Number);
  const micro = Math.round(60000000 / Math.max(1, tempo));
  const conductor = [
    { tick: 0, order: 0, bytes: meta(0x03, Array.from(new TextEncoder().encode(title || 'Tonfall'))) },
    { tick: 0, order: 0, bytes: meta(0x58, [num || 4, Math.max(0, Math.round(Math.log2(den || 4))), 24, 8]) },
    { tick: 0, order: 0, bytes: meta(0x51, [(micro >> 16) & 255, (micro >> 8) & 255, micro & 255]) },
  ];
  if (key) {
    const minor = /m$/.test(key);
    const table = minor ? KEYS_MINOR : KEYS_MAJOR;
    const fifths = Number(Object.keys(table).find((k) => table[k] === key) ?? 0);
    conductor.push({ tick: 0, order: 0, bytes: meta(0x59, [fifths & 255, minor ? 1 : 0]) });
  }

  const hands = [
    { name: 'Right hand', channel: 0, notes: notes.filter((n) => n.hand !== 'L') },
    { name: 'Left hand', channel: 1, notes: notes.filter((n) => n.hand === 'L') },
  ].filter((h, i) => h.notes.length || i === 0);
  const chunks = [trackChunk(conductor)];
  for (const hand of hands) {
    const events = [
      { tick: 0, order: 0, bytes: meta(0x03, ascii(hand.name)) },
      { tick: 0, order: 0, bytes: [0xc0 | hand.channel, 0] }, // acoustic grand piano
    ];
    for (const n of hand.notes) {
      if (!(n.midi >= 0 && n.midi <= 127)) continue;
      const on = tick(n.start);
      const off = Math.max(on + 1, tick(n.start + n.dur));
      const velocity = Math.min(127, Math.max(1, Math.round((n.velocity ?? 0.7) * 127)));
      events.push({ tick: on, order: 2, bytes: [0x90 | hand.channel, n.midi, velocity] });
      events.push({ tick: off, order: 1, bytes: [0x80 | hand.channel, n.midi, 0] });
    }
    chunks.push(trackChunk(events));
  }
  const header = [...ascii('MThd'), ...u32(6), ...u16(1), ...u16(chunks.length), ...u16(ppq)];
  return Uint8Array.from([...header, ...chunks.flat()]);
}
