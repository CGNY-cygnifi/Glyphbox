// Play on the computer keyboard: the home row is the white keys from C,
// the row above holds the black keys. Z and X shift the octave.
const MAP = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
  KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
};

export class KeysInput {
  /** @param {import('./hub.js').InputHub} hub */
  constructor(hub) {
    this.hub = hub;
    this.base = 60;
    this.enabled = true;
    this.down = new Map();
    this._onDown = (e) => this._keydown(e);
    this._onUp = (e) => this._keyup(e);
    this._onBlur = () => this._releaseAll();
  }

  attach(target = window) {
    target.addEventListener('keydown', this._onDown);
    target.addEventListener('keyup', this._onUp);
    target.addEventListener('blur', this._onBlur);
  }

  /** Centre the two playable octaves on the music being played. */
  setBase(midi) {
    this._releaseAll();
    this.base = Math.max(24, Math.min(96, Math.round(midi / 12) * 12));
  }

  /** Map of MIDI pitch -> key cap label for the keys that are playable right now. */
  labels(swedish = true) {
    const caps = { Semicolon: swedish ? 'Ö' : ';', Quote: swedish ? 'Ä' : "'" };
    const out = new Map();
    for (const [code, offset] of Object.entries(MAP)) out.set(this.base + offset, caps[code] || code.replace('Key', ''));
    return out;
  }

  /** Computer key code for a pitch, if it is reachable right now. */
  codeFor(midi) {
    return Object.keys(MAP).find((code) => this.base + MAP[code] === midi) || null;
  }

  _typing(e) {
    const el = e.target;
    return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  _keydown(e) {
    if (!this.enabled || e.repeat || e.ctrlKey || e.metaKey || e.altKey || this._typing(e)) return;
    if (e.code === 'KeyZ' || e.code === 'KeyX') {
      this.setBase(this.base + (e.code === 'KeyZ' ? -12 : 12));
      this.hub.emit('status', { source: 'keys', base: this.base });
      return;
    }
    if (!(e.code in MAP) || this.down.has(e.code)) return;
    const midi = this.base + MAP[e.code];
    this.down.set(e.code, midi);
    this.hub.noteOn(midi, { velocity: 0.75, time: e.timeStamp || performance.now(), source: 'keys' });
    e.preventDefault();
  }

  _keyup(e) {
    const midi = this.down.get(e.code);
    if (midi == null) return;
    this.down.delete(e.code);
    this.hub.noteOff(midi, { time: e.timeStamp || performance.now(), source: 'keys' });
  }

  _releaseAll() {
    for (const midi of this.down.values()) this.hub.noteOff(midi, { source: 'keys' });
    this.down.clear();
  }
}
