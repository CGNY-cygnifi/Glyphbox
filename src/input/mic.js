// Microphone input for acoustic pianos: listens, names ONE note at a time and
// sends it to the input hub with source 'mic'.
//
// Privacy: the sound is analysed in this browser tab only. Nothing is
// recorded, stored or sent anywhere, and the microphone is never played back.
//
// The detection itself lives in ../core/pitch.js (tested in Node). This file
// only gets the audio from the browser: getUserMedia -> AudioWorklet (or an
// AnalyserNode where worklets are missing) -> PitchStream -> hub.
import { Emitter } from '../core/emitter.js';
import { PitchStream } from '../core/pitch.js';

// Runs on the audio thread: hands the samples over in small blocks together
// with the audio-clock time of the last sample in the block.
const TAP = `
class TonfallTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(256);
    this.fill = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.block[this.fill++] = channel[i];
        if (this.fill === this.block.length) {
          this.port.postMessage({ samples: this.block, time: currentTime + (i + 1) / sampleRate }, [this.block.buffer]);
          this.block = new Float32Array(256);
          this.fill = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('tonfall-tap', TonfallTap);
`;

const FRAME_EVERY_MS = 33; // 'frame' events for meters: about 30 per second
const OTHER_INPUT_MS = 1500; // how long the microphone keeps quiet after a note from another input

export class MicInput extends Emitter {
  /** @param {import('./hub.js').InputHub} hub */
  constructor(hub) {
    super();
    this.hub = hub;
    const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    this.supported = Boolean(AC && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia);
    /** 'off' | 'ready' | 'denied' | 'error' | 'unsupported' */
    this.state = this.supported ? 'off' : 'unsupported';
    /** Current level (RMS, 0-1). */
    this.level = 0;
    /** Id and name of the microphone in use. */
    this.deviceId = '';
    this.label = '';
    /** Input delay reported by the browser, already taken off the time stamps (ms). */
    this.inputLatencyMs = 0;
    /** How the audio is fetched: 'worklet' | 'analyser'. */
    this.engine = '';
    this.stream = null;
    this.pitch = null;
    this._ctx = null;
    this._nodes = [];
    this._timer = null;
    this._ownsStream = false;
    this._clock = null;
    this._lastFrameAt = 0;
    this._calibration = null;
    this._starting = null;
    this._turn = 0;
    this._sent = null; // the note currently passed on to the hub
  }

  /** True while the microphone is listening. */
  get active() {
    return this.state === 'ready';
  }

  /** Background level the detector has adapted to (RMS, 0-1). */
  get noiseFloor() {
    return this.pitch?.noiseFloor ?? 0;
  }

  /** Tuning offset learned from the instrument, in cents. */
  get tuningCents() {
    return this.pitch?.tracker.tuning ?? 0;
  }

  /**
   * Start listening. Asks for permission the first time.
   * @param {{deviceId?: string, stream?: MediaStream}} [opts] a specific microphone, or an existing
   *   stream to analyse instead of the microphone (used for testing the chain without one)
   * @returns {Promise<'ready'|'denied'|'error'|'unsupported'>}
   */
  enable(opts = {}) {
    // One start at a time: a second call waits for the first and then usually has nothing left to do.
    const before = this._starting;
    const run = (async () => {
      if (before) await before.catch(() => {});
      return this._enable(opts);
    })();
    this._starting = run;
    const done = () => {
      if (this._starting === run) this._starting = null;
    };
    run.then(done, done);
    return run;
  }

  async _enable({ deviceId, stream } = {}) {
    if (!this.supported) return this._set('unsupported');
    if (this.state === 'ready' && !stream && (deviceId === undefined || deviceId === this.deviceId)) return this.state;
    this._teardown();
    const turn = ++this._turn; // disable() while we wait cancels this start
    let own = null;
    try {
      if (!stream) own = await this._open(deviceId);
    } catch (err) {
      if (turn !== this._turn) return this.state;
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'PermissionDeniedError');
      return this._set(denied ? 'denied' : 'error');
    }
    if (turn !== this._turn) {
      if (own) for (const track of own.getTracks()) track.stop();
      return this.state;
    }
    this.stream = own || stream;
    this._ownsStream = Boolean(own);
    try {
      await this._listen();
    } catch (err) {
      console.warn('mic', err);
      if (turn !== this._turn) return this.state;
      this._teardown();
      return this._set('error');
    }
    if (turn !== this._turn) return this.state;
    return this._set('ready');
  }

  /** Stop listening and let go of the microphone. */
  disable() {
    this._turn++;
    this._teardown();
    if (this.state !== 'unsupported') this._set('off');
  }

  /** Microphones the browser knows about (names appear once permission is given). */
  async devices() {
    if (!this.supported || !navigator.mediaDevices.enumerateDevices) return [];
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      return list.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Mikrofon ${i + 1}` }));
    } catch {
      return [];
    }
  }

  /**
   * Measure the background noise: keep quiet for `ms` milliseconds. The
   * detector then only reacts to sound that is clearly louder.
   * @returns {Promise<number>} the measured level (RMS, 0-1); 0 when not listening
   */
  calibrate(ms = 1500) {
    if (!this.active || !this.pitch) return Promise.resolve(0);
    return new Promise((resolve) => {
      const levels = [];
      this._calibration = levels;
      setTimeout(() => {
        if (this._calibration === levels) this._calibration = null;
        if (!levels.length || !this.pitch) return resolve(this.noiseFloor);
        levels.sort((a, b) => a - b);
        const floor = levels[Math.floor(levels.length * 0.75)];
        const tracker = this.pitch.tracker;
        tracker.floor = Math.min(tracker.o.maxFloor, floor);
        resolve(floor);
      }, ms);
    });
  }

  // ---- internals ------------------------------------------------------------

  /** The clock the hub's time stamps use. */
  _now() {
    return performance.now();
  }

  _set(state) {
    if (state !== this.state) {
      this.state = state;
      this.emit('state', state);
      this.hub.emit('status', { source: 'mic', state });
    }
    return state;
  }

  async _open(deviceId) {
    // The browser's speech processing would remove exactly what we listen for.
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio, video: false });
    } catch (err) {
      // The chosen microphone is gone: fall back to the default one.
      if (deviceId && err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
        return navigator.mediaDevices.getUserMedia({ audio, video: false });
      }
      throw err;
    }
  }

  async _listen() {
    const AC = window.AudioContext || window.webkitAudioContext;
    const turn = this._turn;
    const ctx = (this._ctx = new AC({ latencyHint: 'interactive' }));
    // Normally immediate once the microphone is allowed; never wait for it for ever.
    if (ctx.state === 'suspended') await Promise.race([ctx.resume().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1500))]);
    if (turn !== this._turn) return;
    const track = this.stream.getAudioTracks()[0];
    const settings = track?.getSettings?.() || {};
    this.deviceId = settings.deviceId || '';
    this.label = track?.label || '';
    this.inputLatencyMs = Number.isFinite(settings.latency) ? settings.latency * 1000 : 0;
    if (track) {
      track.addEventListener('ended', () => {
        // Unplugged or taken by another program.
        if (this.stream && this.stream.getAudioTracks()[0] === track) {
          this._teardown();
          this._set('error');
        }
      });
    }

    this.pitch = new PitchStream({ sampleRate: ctx.sampleRate });
    this._clock = null;
    const source = ctx.createMediaStreamSource(this.stream);
    // Rumble and DC carry no notes but disturb the level.
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 35;
    highpass.Q.value = 0.7;
    // A muted path to the output keeps the graph running; the microphone is never heard.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(highpass);
    mute.connect(ctx.destination);
    this._nodes = [source, highpass, mute];

    let tap = null;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      const url = URL.createObjectURL(new Blob([TAP], { type: 'application/javascript' }));
      try {
        await ctx.audioWorklet.addModule(url);
        if (turn !== this._turn) return; // switched off while the worklet loaded
        tap = new AudioWorkletNode(ctx, 'tonfall-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      } catch (err) {
        console.warn('mic: no audio worklet, using the analyser instead', err);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (tap) {
      this.engine = 'worklet';
      tap.port.onmessage = (e) => this._process(e.data.samples, this._toClock(e.data.time));
      highpass.connect(tap);
      tap.connect(mute);
      this._nodes.push(tap);
    } else {
      this.engine = 'analyser';
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      highpass.connect(analyser);
      analyser.connect(mute);
      this._nodes.push(analyser);
      const buffer = new Float32Array(analyser.fftSize);
      let last = ctx.currentTime;
      this._timer = setInterval(() => {
        const now = ctx.currentTime;
        const fresh = Math.min(buffer.length, Math.round((now - last) * ctx.sampleRate));
        if (fresh <= 0) return;
        last = now;
        analyser.getFloatTimeDomainData(buffer);
        this._process(buffer.subarray(buffer.length - fresh), this._now() - this.inputLatencyMs);
      }, 8);
    }
  }

  /**
   * Audio-clock seconds -> performance.now() milliseconds. Messages from the
   * audio thread arrive a little late and unevenly; the quickest ones seen
   * lately tell how the two clocks relate.
   */
  _toClock(audioTime) {
    const now = this._now();
    const offset = now - audioTime * 1000;
    const clock = (this._clock ||= { offset, since: now });
    if (offset < clock.offset) clock.offset = offset;
    else if (now - clock.since > 10000) {
      // Let the estimate drift upwards slowly so a changed delay is followed.
      clock.offset += Math.min(offset - clock.offset, 2);
      clock.since = now;
    }
    return audioTime * 1000 + clock.offset - this.inputLatencyMs;
  }

  /**
   * Is another input (MIDI, touch, computer keyboard) being played at `time`?
   * True while one of its keys is down and for a moment after its last event.
   */
  _otherInput(time) {
    for (const source of this.hub.held.values()) if (source !== 'mic') return true;
    const seen = this.hub.lastSeen || {};
    for (const source in seen) if (source !== 'mic' && seen[source] > time - OTHER_INPUT_MS) return true;
    return false;
  }

  /** One block of samples ending at `endTime` (performance.now() scale, ms). */
  _process(samples, endTime) {
    const pitch = this.pitch;
    if (!pitch) return;
    const events = pitch.feed(samples, endTime);
    const last = pitch.last;
    this.level = last.rms;
    if (this._calibration) this._calibration.push(last.rms);
    for (const e of events) {
      if (e.type === 'on') {
        // Someone playing a MIDI keyboard or the on-screen piano is heard by the
        // microphone too: those notes have already arrived and must not count twice.
        if (this._otherInput(e.time)) continue;
        if (this._sent != null && this._sent !== e.midi) this.hub.noteOff(this._sent, { time: e.time, source: 'mic' });
        this._sent = e.midi;
        this.hub.noteOn(e.midi, { velocity: e.velocity, time: e.time, source: 'mic' });
      } else if (e.type === 'off') {
        if (this._sent !== e.midi) continue; // a note that was never passed on
        this._sent = null;
        if (this.hub.held.get(e.midi) === 'mic') this.hub.noteOff(e.midi, { time: e.time, source: 'mic' });
      } else if (e.type === 'uncertain') {
        if (this._otherInput(endTime)) continue;
        this.hub.uncertain('mic', e.reason);
      }
    }
    if (endTime - this._lastFrameAt >= FRAME_EVERY_MS || endTime < this._lastFrameAt) {
      this._lastFrameAt = endTime;
      const clear = last.midi != null && last.clarity >= 0.8 && last.rms > pitch.tracker.gate;
      this.emit('frame', {
        rms: last.rms,
        db: last.db,
        freq: clear ? last.freq : 0,
        midi: clear ? last.midi : null,
        clarity: last.clarity,
        cents: clear ? last.cents : 0,
        noiseFloor: pitch.noiseFloor,
      });
    }
  }

  _teardown() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    for (const node of this._nodes) {
      try {
        if (node.port) node.port.onmessage = null;
        node.disconnect();
      } catch {
        /* already gone */
      }
    }
    this._nodes = [];
    if (this.stream && this._ownsStream) for (const track of this.stream.getTracks()) track.stop();
    this.stream = null;
    if (this._ctx) this._ctx.close().catch(() => {});
    this._ctx = null;
    this.pitch = null;
    this._calibration = null;
    this.level = 0;
    this.engine = '';
    this._sent = null;
    this.hub.releaseAll('mic'); // no stuck notes
  }
}
