// MIDI keyboards and digital pianos through the Web MIDI API (USB, and
// Bluetooth MIDI devices that the operating system has already paired).

/**
 * Decode one MIDI message.
 * @param {Uint8Array|number[]} data
 * @returns {{type:'on', midi:number, velocity:number}|{type:'off', midi:number}
 *          |{type:'sustain', on:boolean}|null}
 */
export function parseMidiMessage(data) {
  if (!data || data.length < 2) return null;
  const kind = data[0] & 0xf0;
  if (kind === 0x90 && data.length >= 3) {
    return data[2] > 0 ? { type: 'on', midi: data[1], velocity: data[2] / 127 } : { type: 'off', midi: data[1] };
  }
  if (kind === 0x80) return { type: 'off', midi: data[1] };
  if (kind === 0xb0 && data.length >= 3 && data[1] === 64) return { type: 'sustain', on: data[2] >= 64 };
  return null;
}

export class MidiInput {
  /** @param {import('./hub.js').InputHub} hub */
  constructor(hub) {
    this.hub = hub;
    this.supported = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
    /** 'idle' | 'ready' | 'denied' | 'unsupported' */
    this.state = this.supported ? 'idle' : 'unsupported';
    this.access = null;
    this.devices = [];
    /** Device id to listen to; empty = every connected device. */
    this.selected = '';
    this.lastMessageAt = 0;
  }

  /** Ask for MIDI access. Safe to call again; resolves to the current state. */
  async enable() {
    if (!this.supported) return this.state;
    if (this.access) return this.state;
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
    } catch {
      this.state = 'denied';
      this.hub.emit('status', { source: 'midi', state: this.state });
      return this.state;
    }
    this.state = 'ready';
    this.access.onstatechange = (e) => this._refresh(e);
    this._refresh();
    return this.state;
  }

  _refresh(event) {
    const before = new Set(this.devices.map((d) => d.id));
    this.devices = [];
    for (const input of this.access.inputs.values()) {
      if (input.state !== 'connected') continue;
      this.devices.push({ id: input.id, name: input.name || 'MIDI', manufacturer: input.manufacturer || '' });
      input.onmidimessage = (msg) => this._message(input, msg);
    }
    const after = new Set(this.devices.map((d) => d.id));
    let change = null;
    if (event) {
      if ([...after].some((id) => !before.has(id))) change = 'connected';
      else if ([...before].some((id) => !after.has(id))) change = 'disconnected';
    }
    if (change === 'disconnected') this.hub.releaseAll('midi'); // no stuck notes after unplugging
    this.hub.emit('status', { source: 'midi', state: this.state, devices: this.devices, change, port: event?.port?.name });
  }

  _message(input, msg) {
    if (this.selected && input.id !== this.selected) return;
    const parsed = parseMidiMessage(msg.data);
    if (!parsed) return;
    const time = msg.timeStamp || performance.now();
    this.lastMessageAt = time;
    if (parsed.type === 'on') this.hub.noteOn(parsed.midi, { velocity: parsed.velocity, time, source: 'midi' });
    else if (parsed.type === 'off') this.hub.noteOff(parsed.midi, { time, source: 'midi' });
    else this.hub.setSustain(parsed.on, 'midi');
  }
}
