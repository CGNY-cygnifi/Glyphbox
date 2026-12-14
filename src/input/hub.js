// One stream of note events for the whole app, whatever the student plays on.
//
//   { type: 'on' | 'off', midi, pitchClass, octave, velocity, time, source }
//
// time is a performance.now() timestamp in milliseconds; source is one of
// 'midi' | 'mic' | 'touch' | 'keys'. Other events: 'sustain' { on, source },
// 'uncertain' { source, reason } (input heard but not trusted), 'status'.
import { Emitter } from '../core/emitter.js';
import { pitchClass, octaveOf } from '../core/theory.js';

export class InputHub extends Emitter {
  constructor() {
    super();
    /** midi -> source for every key that is currently down */
    this.held = new Map();
    this.sustain = false;
    /** source -> timestamp of the last event, to show which input is live */
    this.lastSeen = {};
  }

  noteOn(midi, { velocity = 0.8, time = performance.now(), source = 'touch' } = {}) {
    if (midi < 0 || midi > 127) return;
    // A new strike on a key that is still down (sustain pedal, fast repeats).
    if (this.held.has(midi)) this._emit('off', midi, 0, time, this.held.get(midi));
    this.held.set(midi, source);
    this._emit('on', midi, velocity, time, source);
  }

  noteOff(midi, { time = performance.now(), source = 'touch' } = {}) {
    if (!this.held.has(midi)) return;
    this.held.delete(midi);
    this._emit('off', midi, 0, time, source);
  }

  setSustain(on, source = 'midi') {
    this.sustain = on;
    this.emit('sustain', { on, source });
  }

  /** The input heard something it cannot name reliably (noise, several tones). */
  uncertain(source, reason) {
    this.emit('uncertain', { source, reason, time: performance.now() });
  }

  /** Release every key from one source (device unplugged, window lost focus). */
  releaseAll(source) {
    for (const [midi, src] of [...this.held]) if (!source || src === source) this.noteOff(midi, { source: src });
  }

  _emit(type, midi, velocity, time, source) {
    this.lastSeen[source] = time;
    const event = { type, midi, pitchClass: pitchClass(midi), octave: octaveOf(midi), velocity, time, source };
    this.emit(type, event);
    this.emit('note', event);
  }
}
