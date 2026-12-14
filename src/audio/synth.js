// A small piano-like synthesizer on the Web Audio API. No samples, so the app
// stays tiny and works offline. Four mixer channels with their own volume:
//   piano   – what the student plays       backing – notes the app plays
//   acc     – generated accompaniment      click   – metronome
import { midiToFreq } from '../core/theory.js';

const CHANNELS = ['piano', 'backing', 'acc', 'click'];
const MAX_VOICES = 48;

export class Synth {
  constructor() {
    this.ctx = null;
    this.gains = {};
    this.volumes = { piano: 0.9, backing: 0.7, acc: 0.5, click: 0.6 };
    this.voices = new Set();
    this.held = new Map(); // "channel:midi" -> voice (live notes waiting for noteOff)
    this.sustain = false;
    this.sustained = new Set();
    this.waves = [];
  }

  /** Create the audio graph. Must first be called from a user gesture. */
  ensure() {
    if (this.ctx) {
      // iOS reports "interrupted" after a call, Siri or a trip to the home screen.
      if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return null;
    // iPhone: play through the ring/silent switch, like a music app does.
    try {
      if (globalThis.navigator?.audioSession) navigator.audioSession.type = 'playback';
    } catch {}
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    const master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(comp).connect(ctx.destination);
    this.master = master;
    for (const ch of CHANNELS) {
      const g = ctx.createGain();
      g.gain.value = this.volumes[ch];
      g.connect(master);
      this.gains[ch] = g;
    }
    // Three timbres: dark for the bass, brighter towards the treble.
    const harmonics = [
      [1, 0.62, 0.38, 0.22, 0.16, 0.1, 0.07, 0.05, 0.03, 0.02],
      [1, 0.48, 0.24, 0.12, 0.07, 0.04, 0.02],
      [1, 0.3, 0.1, 0.04, 0.015],
    ];
    this.waves = harmonics.map((h) => {
      const real = new Float32Array(h.length + 1);
      const imag = new Float32Array([0, ...h]);
      return ctx.createPeriodicWave(real, imag);
    });
    // Older iOS only wakes the audio hardware once something has played.
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      src.connect(ctx.destination);
      src.start(0);
    } catch {}
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  get ready() {
    return Boolean(this.ctx) && this.ctx.state === 'running';
  }

  /** Audio clock time in seconds (0 before the first gesture). */
  get time() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  setVolume(channel, value) {
    this.volumes[channel] = value;
    if (this.gains[channel]) this.gains[channel].gain.setTargetAtTime(value, this.ctx.currentTime, 0.02);
  }

  _voice(midi, { velocity = 0.8, channel = 'piano', when = 0, dur = null }) {
    const ctx = this.ensure();
    if (!ctx) return null;
    if (this.voices.size >= MAX_VOICES) {
      const oldest = this.voices.values().next().value;
      oldest.stop(ctx.currentTime, 0.02);
    }
    const t0 = Math.max(ctx.currentTime, when);
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(this.waves[midi < 48 ? 0 : midi < 72 ? 1 : 2]);
    osc.frequency.value = freq;
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 2.003; // slight inharmonic shimmer
    const g2 = ctx.createGain();
    g2.gain.value = 0.12;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const bright = Math.min(14000, freq * (3 + 9 * velocity));
    filter.frequency.setValueAtTime(bright, t0);
    filter.frequency.setTargetAtTime(Math.min(9000, freq * 2.2 + 300), t0, 0.35);
    filter.Q.value = 0.5;
    const amp = ctx.createGain();
    const peak = 0.34 * velocity * (midi < 40 ? 1.25 : 1);
    // Lower strings ring longer.
    const decay = Math.max(0.35, 3.2 - (midi - 36) * 0.045);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(peak, t0 + 0.006);
    amp.gain.setTargetAtTime(peak * 0.0008, t0 + 0.006, decay);
    osc.connect(filter);
    osc2.connect(g2).connect(filter);
    filter.connect(amp).connect(this.gains[channel] || this.master);
    osc.start(t0);
    osc2.start(t0);
    const voice = {
      midi,
      channel,
      startAt: t0,
      stopped: false,
      stop: (at = ctx.currentTime, release = 0.14) => {
        if (voice.stopped) return;
        voice.stopped = true;
        const t = Math.max(at, t0 + 0.01);
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(0.0001, t, release / 3);
        osc.stop(t + release * 2 + 0.05);
        osc2.stop(t + release * 2 + 0.05);
      },
    };
    osc.onended = () => {
      this.voices.delete(voice);
      amp.disconnect();
    };
    // Let a ringing note die away naturally instead of living forever.
    osc.stop(t0 + decay * 7 + 1);
    osc2.stop(t0 + decay * 7 + 1);
    if (dur != null) voice.stop(t0 + Math.max(0.05, dur));
    this.voices.add(voice);
    return voice;
  }

  /** A live note: sounds until noteOff (or until the sustain pedal is released). */
  noteOn(midi, velocity = 0.8, channel = 'piano') {
    const key = `${channel}:${midi}`;
    this.held.get(key)?.stop();
    this.sustained.delete(key);
    const voice = this._voice(midi, { velocity, channel });
    if (voice) this.held.set(key, voice);
  }

  noteOff(midi, channel = 'piano') {
    const key = `${channel}:${midi}`;
    if (!this.held.has(key)) return;
    if (this.sustain) {
      this.sustained.add(key);
      return;
    }
    this.held.get(key).stop();
    this.held.delete(key);
  }

  setSustain(on) {
    this.sustain = on;
    if (on) return;
    for (const key of this.sustained) {
      this.held.get(key)?.stop();
      this.held.delete(key);
    }
    this.sustained.clear();
  }

  /** A scheduled note with a known length (playback, demos). `when` is audio time. */
  play(midi, { when = 0, dur = 0.5, velocity = 0.7, channel = 'backing' } = {}) {
    return this._voice(midi, { velocity, channel, when, dur });
  }

  /** Metronome click at audio time `when`. */
  click(when = 0, accent = false) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = Math.max(ctx.currentTime, when);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = accent ? 1568 : 1046;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.32, t0 + 0.002);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05);
    osc.connect(amp).connect(this.gains.click);
    osc.start(t0);
    osc.stop(t0 + 0.07);
  }

  /** Silence everything on some channels (pause, seek, leaving the player). */
  stopAll(channels = CHANNELS) {
    if (!this.ctx) return;
    for (const voice of this.voices) if (channels.includes(voice.channel)) voice.stop(this.ctx.currentTime, 0.04);
    for (const [key, voice] of this.held) {
      if (channels.includes(voice.channel)) {
        this.held.delete(key);
        this.sustained.delete(key);
      }
    }
  }
}
