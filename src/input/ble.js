// Bluetooth MIDI (MIDI over Bluetooth Low Energy) straight from the browser,
// for wireless keyboards and adapters that the operating system has not
// already paired as an ordinary MIDI device. Uses Web Bluetooth (Chrome, Edge
// and other Chromium browsers; not Safari or Firefox).
//
// The notes go to the input hub with source 'midi': to the rest of the app a
// Bluetooth keyboard is a MIDI keyboard.
import { Emitter } from '../core/emitter.js';
import { parseMidiMessage } from './midi.js';

export const BLE_MIDI_SERVICE = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
export const BLE_MIDI_CHARACTERISTIC = '7772e5db-3868-4112-a1a9-f2669d106bf3';

const bytesOf = (data) => {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return Uint8Array.from(data || []);
};

/**
 * Decode one Bluetooth MIDI packet into complete MIDI messages with their
 * 13-bit millisecond time stamps.
 *
 * A packet is: header (1 0 t t t t t t = high bits of the time stamp), then
 * for each message a time-stamp byte (1 t t t t t t t) and the MIDI message.
 * The status byte may be left out when it is the same as for the previous
 * message (running status), with or without a time-stamp byte of its own.
 * System exclusive data and system messages are skipped.
 *
 * @param {DataView|Uint8Array|ArrayBuffer|number[]} data
 * @returns {{status:number, d1:number, d2:number, ts:number}[]}
 */
export function parseBleMidiPacket(data) {
  const bytes = bytesOf(data);
  const out = [];
  if (bytes.length < 3 || !(bytes[0] & 0x80)) return out;
  let high = bytes[0] & 0x3f;
  let low = -1;
  let running = 0;
  let sysex = false;
  let i = 1;
  while (i < bytes.length) {
    if (bytes[i] & 0x80) {
      // A time-stamp byte. When its low bits wrap around, the high bits have moved on.
      const ts = bytes[i] & 0x7f;
      if (low >= 0 && ts < low) high = (high + 1) & 0x3f;
      low = ts;
      i++;
      if (i >= bytes.length) break;
      if (bytes[i] & 0x80) {
        const status = bytes[i++];
        if (status === 0xf0) {
          sysex = true;
          running = 0;
          continue;
        }
        if (status === 0xf7) {
          sysex = false;
          continue;
        }
        if (status >= 0xf8) continue; // real-time (clock, active sensing): one byte, running status is kept
        if (status >= 0xf0) {
          // System common: no running status; its data bytes are skipped below.
          running = 0;
          continue;
        }
        sysex = false;
        running = status;
      }
    }
    if (sysex || !running) {
      // System exclusive data, or data bytes with nothing to belong to.
      while (i < bytes.length && !(bytes[i] & 0x80)) i++;
      continue;
    }
    const need = (running & 0xf0) === 0xc0 || (running & 0xf0) === 0xd0 ? 1 : 2;
    if (i + need > bytes.length) break; // cut short
    const d1 = bytes[i];
    const d2 = need === 2 ? bytes[i + 1] : 0;
    if (d1 & 0x80) continue; // damaged: that byte is read as a time stamp instead
    if (d2 & 0x80) {
      i++; // damaged: drop the lone data byte
      continue;
    }
    out.push({ status: running, d1, d2, ts: (high << 7) | (low < 0 ? 0 : low) });
    i += need;
  }
  return out;
}

/**
 * Decode one Bluetooth MIDI packet into complete three-byte MIDI messages
 * (running status expanded), ready for parseMidiMessage() in midi.js.
 * @param {DataView|Uint8Array|ArrayBuffer|number[]} data
 * @returns {number[][]} [[status, data1, data2], ...]
 */
export function parseBleMidi(data) {
  return parseBleMidiPacket(data).map((m) => [m.status, m.d1, m.d2]);
}

const RETRY_MS = [500, 1000, 2000, 4000, 8000, 15000, 15000, 30000, 30000, 30000, 30000, 30000];

export class BleMidiInput extends Emitter {
  /** @param {import('./hub.js').InputHub} hub */
  constructor(hub) {
    super();
    this.hub = hub;
    this.supported = typeof navigator !== 'undefined' && Boolean(navigator.bluetooth?.requestDevice);
    /** 'off' | 'connecting' | 'connected' | 'lost' */
    this.state = 'off';
    /** Name of the device (kept after the connection is lost). */
    this.name = '';
    this.device = null;
    this.lastMessageAt = 0;
    this._char = null;
    this._retry = null;
    this._attempt = 0;
    this._wanted = false;
    this._onValue = (e) => this._packet(e.target.value);
    this._onGone = () => this._lost();
  }

  /**
   * Let the student pick a Bluetooth MIDI device and connect to it. Must be
   * called from a click (the browser shows its own device chooser). Rejects
   * with NotFoundError when the chooser is closed.
   * @returns {Promise<'off'|'connecting'|'connected'|'lost'>}
   */
  async connect() {
    if (!this.supported) return this.state;
    if (this.state === 'connected' || this.state === 'connecting') return this.state;
    clearTimeout(this._retry);
    // A device that dropped out is tried again directly, without the chooser.
    if (this.device && this.state === 'lost') {
      try {
        this._wanted = true;
        return await this._open();
      } catch (err) {
        this._forget();
        this._set('off');
        throw err;
      }
    }
    const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [BLE_MIDI_SERVICE] }] });
    this._forget();
    this.device = device;
    this.name = device.name || 'Bluetooth MIDI';
    device.addEventListener('gattserverdisconnected', this._onGone);
    this._wanted = true;
    try {
      return await this._open();
    } catch (err) {
      this._forget();
      this._set('off');
      throw err;
    }
  }

  /** Disconnect and stop reconnecting. */
  disconnect() {
    this._wanted = false;
    clearTimeout(this._retry);
    const wasConnected = this.state === 'connected';
    this._forget();
    this.hub.releaseAll('midi');
    if (wasConnected) this.hub.emit('status', { source: 'midi', change: 'disconnected', port: this.name, ble: true });
    this._set('off');
  }

  // ---- internals ------------------------------------------------------------

  _set(state) {
    if (state === this.state) return state;
    this.state = state;
    this.emit('change', { state, name: this.name });
    return state;
  }

  async _open() {
    const device = this.device;
    this._set('connecting');
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(BLE_MIDI_SERVICE);
    const char = await service.getCharacteristic(BLE_MIDI_CHARACTERISTIC);
    await char.startNotifications();
    if (this.device !== device || !this._wanted) {
      // Disconnected by the student while the connection was being set up.
      try {
        device.gatt.disconnect();
      } catch {
        /* already gone */
      }
      return this.state;
    }
    if (this._char) this._char.removeEventListener('characteristicvaluechanged', this._onValue);
    this._char = char;
    char.addEventListener('characteristicvaluechanged', this._onValue);
    this._attempt = 0;
    this._set('connected');
    this.hub.emit('status', { source: 'midi', change: 'connected', port: this.name, ble: true });
    return this.state;
  }

  /** The device went away (out of range, switched off): try to get it back. */
  _lost() {
    if (!this._wanted || !this.device) return;
    if (this._char) this._char.removeEventListener('characteristicvaluechanged', this._onValue);
    this._char = null;
    this.hub.releaseAll('midi'); // no stuck notes
    if (this.state === 'connected') this.hub.emit('status', { source: 'midi', change: 'disconnected', port: this.name, ble: true });
    this._set('lost');
    this._reconnect();
  }

  _reconnect() {
    clearTimeout(this._retry);
    if (!this._wanted || !this.device || this._attempt >= RETRY_MS.length) return; // gives up; stays 'lost'
    this._retry = setTimeout(async () => {
      if (!this._wanted || !this.device || this.state === 'connected') return;
      try {
        await this._open();
      } catch {
        if (!this._wanted) return;
        this._set('lost');
        this._reconnect();
      }
    }, RETRY_MS[this._attempt++]);
  }

  _forget() {
    if (this._char) this._char.removeEventListener('characteristicvaluechanged', this._onValue);
    this._char = null;
    if (this.device) {
      this.device.removeEventListener('gattserverdisconnected', this._onGone);
      try {
        if (this.device.gatt?.connected) this.device.gatt.disconnect();
      } catch {
        /* already gone */
      }
    }
    this.device = null;
  }

  /** One notification from the device. */
  _packet(value, now = performance.now()) {
    const messages = parseBleMidiPacket(value);
    if (!messages.length) return;
    this.lastMessageAt = now;
    // Messages in one packet were played at different moments: use their own
    // time stamps to place them before the arrival of the packet.
    const lastTs = messages[messages.length - 1].ts;
    for (const m of messages) {
      const parsed = parseMidiMessage([m.status, m.d1, m.d2]);
      if (!parsed) continue;
      const early = (lastTs - m.ts + 8192) % 8192;
      const time = now - (early <= 50 ? early : 0);
      if (parsed.type === 'on') this.hub.noteOn(parsed.midi, { velocity: parsed.velocity, time, source: 'midi' });
      else if (parsed.type === 'off') this.hub.noteOff(parsed.midi, { time, source: 'midi' });
      else this.hub.setSustain(parsed.on, 'midi');
    }
  }
}
