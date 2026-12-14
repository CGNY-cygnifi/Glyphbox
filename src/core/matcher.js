// Matching what the student plays against the score. Pure logic: no audio, no DOM.
//
//   TempoMatcher – the pulse keeps going; each note is hit (on time / early /
//                  late), missed, or an extra wrong note.
//   WaitStepper  – the music waits at each note or chord until it is played.

/** Timing window presets in milliseconds: accept = counted as a hit, good = on time. */
export const WINDOWS = {
  strict: { acceptMs: 140, goodMs: 55 },
  normal: { acceptMs: 220, goodMs: 90 },
  relaxed: { acceptMs: 340, goodMs: 140 },
};

export class TempoMatcher {
  /**
   * @param {Array<{id:number, midi:number, start:number, bar:number}>} notes sorted by start (beats)
   * @param {{secPerBeat?:number, acceptMs?:number, goodMs?:number}} [opts]
   */
  constructor(notes, { secPerBeat = 0.6, acceptMs = WINDOWS.normal.acceptMs, goodMs = WINDOWS.normal.goodMs } = {}) {
    this.notes = notes;
    this.secPerBeat = secPerBeat;
    this.acceptMs = acceptMs;
    this.goodMs = goodMs;
    this.state = new Map();
    this.wrong = [];
    this.cursor = 0;
  }

  get acceptBeats() {
    return this.acceptMs / 1000 / this.secPerBeat;
  }

  /**
   * The student struck `midi` at clock position `beat`.
   * With `single` (an input that hears one note at a time, i.e. the microphone)
   * the other notes of a chord are marked "unjudged" instead of missed.
   * @returns {{type:'hit', note:object, timing:'ontime'|'early'|'late', deltaMs:number, unjudged:object[]}
   *          |{type:'wrong', midi:number, beat:number, expected:number[]}}
   */
  noteOn(midi, beat, { single = false } = {}) {
    const accept = this.acceptBeats;
    let match = null;
    const expected = [];
    for (let i = this.cursor; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.start - beat > accept) break;
      if (this.state.has(n.id) || Math.abs(n.start - beat) > accept) continue;
      if (n.midi === midi) {
        match = n; // earliest pending note of this pitch inside the window
        break;
      }
      expected.push(n.midi);
    }
    if (!match) {
      const wrong = { type: 'wrong', midi, beat, expected };
      this.wrong.push(wrong);
      return wrong;
    }
    const deltaMs = (beat - match.start) * this.secPerBeat * 1000;
    const timing = Math.abs(deltaMs) <= this.goodMs ? 'ontime' : deltaMs < 0 ? 'early' : 'late';
    this.state.set(match.id, { status: 'hit', timing, deltaMs });
    const unjudged = [];
    if (single) {
      for (let i = this.cursor; i < this.notes.length; i++) {
        const n = this.notes[i];
        if (n.start - match.start > 1e-6) break;
        if (Math.abs(n.start - match.start) > 1e-6 || this.state.has(n.id)) continue;
        this.state.set(n.id, { status: 'unjudged' });
        unjudged.push(n);
      }
    }
    return { type: 'hit', note: match, timing, deltaMs, unjudged };
  }

  /** Move time forward; returns notes whose window closed without being played. */
  advance(beat) {
    const accept = this.acceptBeats;
    const missed = [];
    for (let i = this.cursor; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.start + accept >= beat) break;
      if (!this.state.has(n.id)) {
        this.state.set(n.id, { status: 'missed' });
        missed.push(n);
      }
    }
    while (this.cursor < this.notes.length && this.state.has(this.notes[this.cursor].id)) this.cursor++;
    return missed;
  }

  /** Forget everything from `fromBeat` on (restart, seek back, next loop pass). */
  reset(fromBeat = -Infinity) {
    for (const n of this.notes) if (n.start >= fromBeat - 1e-9) this.state.delete(n.id);
    this.wrong = this.wrong.filter((w) => w.beat < fromBeat);
    this.cursor = 0;
    while (this.cursor < this.notes.length && this.state.has(this.notes[this.cursor].id)) this.cursor++;
  }

  /** Mark notes before `beat` as skipped so a seek forward does not count them as missed. */
  skipTo(beat) {
    for (const n of this.notes) {
      if (n.start < beat - 1e-9 && !this.state.has(n.id)) this.state.set(n.id, { status: 'skipped' });
    }
    this.advance(beat - this.acceptBeats);
  }

  statusOf(note) {
    return this.state.get(note.id) || null;
  }
}

/** Group notes that start together (a chord or both hands on one beat). */
export function groupByStart(notes, eps = 1e-6) {
  const groups = [];
  for (const n of notes) {
    const last = groups.at(-1);
    if (last && Math.abs(last.start - n.start) <= eps) last.notes.push(n);
    else groups.push({ start: n.start, notes: [n] });
  }
  return groups;
}

export class WaitStepper {
  /** @param {Array<{id:number, midi:number, start:number, bar:number}>} notes sorted by start */
  constructor(notes) {
    this.groups = groupByStart(notes);
    this.state = new Map();
    this.wrong = [];
    this.index = 0;
    this._enter();
  }

  _enter() {
    const g = this.groups[this.index];
    this.pending = new Set(g ? g.notes.map((n) => n.id) : []);
    this.groupWrong = 0;
    this.hinted = false;
  }

  /** The note or chord the music is waiting for, or null when finished. */
  get current() {
    return this.groups[this.index] || null;
  }

  get done() {
    return this.index >= this.groups.length;
  }

  /** Pitches still missing from the current group. */
  get pendingMidis() {
    const g = this.current;
    return g ? g.notes.filter((n) => this.pending.has(n.id)).map((n) => n.midi) : [];
  }

  /** A hint was shown for the current group: its notes count as played with help. */
  hint() {
    if (this.current) this.hinted = true;
  }

  /**
   * With `single` (an input that hears one note at a time, i.e. the microphone)
   * one note of a chord moves the music on; the rest are marked "unjudged".
   * @returns {{type:'hit', note:object, status:'clean'|'corrected'|'helped', complete:boolean, unjudged:object[]}
   *          |{type:'wrong', midi:number, expected:number[]}|{type:'repeat'}|{type:'done'}}
   */
  noteOn(midi, { single = false } = {}) {
    const g = this.current;
    if (!g) return { type: 'done' };
    const note = g.notes.find((n) => n.midi === midi && this.pending.has(n.id));
    if (!note) {
      if (g.notes.some((n) => n.midi === midi)) return { type: 'repeat' };
      this.groupWrong++;
      this.wrong.push({ midi, beat: g.start, bar: g.notes[0].bar });
      return { type: 'wrong', midi, expected: this.pendingMidis };
    }
    this.pending.delete(note.id);
    const status = this.hinted ? 'helped' : this.groupWrong ? 'corrected' : 'clean';
    this.state.set(note.id, { status });
    const unjudged = [];
    if (single && this.pending.size) {
      for (const other of g.notes) {
        if (!this.pending.has(other.id)) continue;
        this.state.set(other.id, { status: 'unjudged' });
        unjudged.push(other);
      }
      this.pending.clear();
    }
    const complete = this.pending.size === 0;
    if (complete) {
      this.index++;
      this._enter();
    }
    return { type: 'hit', note, status, complete, unjudged };
  }

  /** Jump to the first group at or after `beat`, clearing results from there on. */
  seek(beat) {
    this.index = this.groups.findIndex((g) => g.start >= beat - 1e-6);
    if (this.index < 0) this.index = this.groups.length;
    for (let i = this.index; i < this.groups.length; i++) {
      for (const n of this.groups[i].notes) this.state.delete(n.id);
    }
    this.wrong = this.wrong.filter((w) => w.beat < beat - 1e-6);
    this._enter();
  }

  statusOf(note) {
    return this.state.get(note.id) || null;
  }
}
