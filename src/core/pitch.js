// Single-note pitch detection for the microphone input. Pure logic (no Web
// Audio), so the same code runs in the browser and in the Node tests.
//
//   detectPitch(samples, sampleRate)   one analysis window -> { freq, clarity, rms }
//   NoteTracker                        analysis frames     -> on / off / uncertain
//   PitchStream                        raw audio chunks    -> on / off / uncertain
//
// The detector names ONE note at a time. Two or more simultaneous notes are
// reported as "uncertain" (or as the clearly loudest note), never judged as a
// chord. See docs/MIC.md for measured behaviour and limits.
//
// Method: the normalised square difference function of the McLeod Pitch
// Method (autocorrelation through an FFT) finds the period; a windowed
// spectrum then checks that the harmonics of the suggested note really are
// there. That check is what keeps two notes a fifth apart from being reported
// as the (never played) note an octave below the lower one.
import { freqToMidi } from './theory.js';

// ---- FFT --------------------------------------------------------------------

const PLANS = new Map();

function plan(n) {
  let p = PLANS.get(n);
  if (p) return p;
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  p = { n, cos, sin, rev };
  PLANS.set(n, p);
  return p;
}

/** In-place forward FFT (radix 2). */
function fft(re, im, p) {
  const { n, cos, sin, rev } = p;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
      tmp = im[i];
      im[i] = im[j];
      im[j] = tmp;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const a = start + k;
        const b = a + half;
        const wr = cos[t];
        const wi = -sin[t];
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

const nextPow2 = (n) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));

// ---- one analysis window ----------------------------------------------------

const SCRATCH = new Map();
/** Longest lag searched, as a share of the window. */
const LAG_SHARE = 0.6;

function scratch(n) {
  let s = SCRATCH.get(n);
  if (s) return s;
  const m = nextPow2(2 * n);
  const p = nextPow2(n);
  const hann = new Float64Array(n);
  for (let i = 0; i < n; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n);
  s = {
    m,
    p,
    hann,
    x: new Float64Array(n),
    re: new Float64Array(m),
    im: new Float64Array(m),
    sre: new Float64Array(p),
    sim: new Float64Array(p),
    power: new Float64Array(p / 2 + 1),
    nsdf: new Float64Array(Math.floor(n * LAG_SHARE) + 3),
  };
  SCRATCH.set(n, s);
  return s;
}

/**
 * Period candidates (peaks of the NSDF) and the windowed power spectrum of
 * one window. The returned arrays are reused by the next call with the same
 * window length.
 */
function analyseWindow(samples, rate, minFreq, maxFreq) {
  const n = samples.length;
  const sc = scratch(n);
  const { x, re, im, sre, sim, power, nsdf, hann, m, p } = sc;

  let mean = 0;
  for (let i = 0; i < n; i++) mean += samples[i];
  mean /= n;
  let energy = 0;
  re.fill(0);
  im.fill(0);
  sre.fill(0);
  sim.fill(0);
  for (let i = 0; i < n; i++) {
    const v = samples[i] - mean;
    x[i] = v;
    re[i] = v;
    sre[i] = v * hann[i];
    energy += v * v;
  }
  const rms = Math.sqrt(energy / n);

  // Windowed spectrum, used to check which harmonics are really present.
  fft(sre, sim, plan(p));
  let total = 0;
  for (let k = 0; k <= p / 2; k++) {
    power[k] = sre[k] * sre[k] + sim[k] * sim[k];
    if (k > 0) total += power[k];
  }

  // Autocorrelation = inverse FFT of the power spectrum (zero padded, so the
  // correlation does not wrap around).
  fft(re, im, plan(m));
  for (let i = 0; i < m; i++) {
    re[i] = re[i] * re[i] + im[i] * im[i];
    im[i] = 0;
  }
  fft(re, im, plan(m));

  const maxLag = Math.min(Math.floor(n * LAG_SHARE), Math.ceil(rate / minFreq) + 2);
  const minLag = Math.max(2, Math.floor(rate / maxFreq));
  let norm = 2 * energy;
  nsdf[0] = 1;
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    norm -= x[tau - 1] * x[tau - 1] + x[n - tau] * x[n - tau];
    nsdf[tau] = norm > 1e-12 ? (2 * re[tau]) / m / norm : 0;
  }

  // Leave the lobe around lag zero, then collect every local maximum.
  let tau = 1;
  while (tau < maxLag && nsdf[tau] > 0 && nsdf[tau] <= nsdf[tau - 1]) tau++;
  const peaks = [];
  for (; tau <= maxLag; tau++) {
    if (tau < minLag) continue;
    const b = nsdf[tau];
    const a = nsdf[tau - 1];
    const c = nsdf[tau + 1];
    if (b > 0.05 && b > a && b >= c) {
      const d = a - 2 * b + c;
      const shift = d < 0 ? (0.5 * (a - c)) / d : 0;
      peaks.push({ lag: tau + shift, value: Math.min(1, b - 0.25 * (a - c) * shift) });
    }
  }
  return { peaks, nsdf, maxLag, power, total, binHz: rate / p, nyquist: rate / 2, rms, rate };
}

/**
 * McLeod's choice: the first peak that reaches k times the highest peak.
 * Peaks just after it (ripple from strong overtones) may replace it when
 * they are higher.
 */
function pick(peaks, k) {
  let max = 0;
  for (const p of peaks) if (p.value > max) max = p.value;
  if (max <= 0) return null;
  let chosen = null;
  for (const p of peaks) {
    if (!chosen) {
      if (p.value >= k * max) chosen = p;
    } else if (p.lag < chosen.lag * 1.3) {
      if (p.value > chosen.value) chosen = p;
    } else break;
  }
  return chosen;
}

/**
 * Energy of the spectral peak at `freq` (0 when there is no peak there). The
 * peak has to sit within 3.5 % of `freq`, so a partial of a neighbouring note
 * is not mistaken for it.
 */
function partial(an, freq) {
  const { power, binHz } = an;
  const center = freq / binHz;
  const tol = Math.max(0.3, center * 0.035);
  const lo = Math.max(1, Math.floor(center - tol));
  const hi = Math.min(power.length - 2, Math.ceil(center + tol));
  let best = -1;
  for (let k = lo; k <= hi; k++) {
    // A real partial is a local maximum; the skirt of a neighbouring one is not.
    if (power[k] < power[k - 1] || power[k] < power[k + 1]) continue;
    if (best < 0 || power[k] > power[best]) best = k;
  }
  if (best < 0) return 0;
  const a = Math.log(power[best - 1] + 1e-30);
  const b = Math.log(power[best] + 1e-30);
  const c = Math.log(power[best + 1] + 1e-30);
  const d = a - 2 * b + c;
  const shift = d < 0 ? (0.5 * (a - c)) / d : 0;
  if (Math.abs(best + shift - center) > tol) return 0;
  return power[best - 1] + power[best] + power[best + 1];
}

/**
 * One note repeats itself period after period. Two notes a second apart
 * blend into one "average" period that quickly falls apart, so the NSDF
 * three or four periods later tells them from a single note.
 * @returns {number} periods that could be checked (0-4), or -1 when the check fails
 */
function persists(an, peak) {
  const { nsdf, maxLag } = an;
  const k = Math.min(4, Math.floor(maxLag / peak.lag));
  if (k < 2) return 0;
  const at = k * peak.lag;
  const i = Math.round(at);
  let value = -1;
  for (let j = Math.max(1, i - 2); j <= Math.min(maxLag, i + 2); j++) if (nsdf[j] > value) value = nsdf[j];
  const need = k >= 4 ? 0.84 : k === 3 ? 0.89 : 0.93;
  return value >= need * peak.value ? k : -1;
}

/**
 * Does the period agree with the spectrum? When a second note pulls the NSDF
 * peak sideways, the suggested frequency no longer sits on the fundamental's
 * own spectral peak (the result would be a note between two keys).
 */
function pulled(an, freq) {
  const { power, binHz } = an;
  const center = freq / binHz;
  const lo = Math.max(1, Math.floor(center * 0.93));
  const hi = Math.min(power.length - 2, Math.ceil(center * 1.07));
  let best = -1;
  for (let k = lo; k <= hi; k++) {
    if (power[k] < power[k - 1] || power[k] < power[k + 1]) continue;
    if (best < 0 || power[k] > power[best]) best = k;
  }
  if (best < 0 || power[best] < 0.02 * an.total) return false; // no fundamental to compare with
  const a = Math.log(power[best - 1] + 1e-30);
  const b = Math.log(power[best] + 1e-30);
  const c = Math.log(power[best + 1] + 1e-30);
  const d = a - 2 * b + c;
  const peakHz = (best + (d < 0 ? (0.5 * (a - c)) / d : 0)) * binHz;
  return Math.abs(peakHz - freq) > Math.max(0.012 * freq, 0.08 * binHz);
}

/** Energy of harmonics 1..count of `freq` (index 0 unused; -1 above Nyquist). */
function harmonics(an, freq, count = 8) {
  const out = new Float64Array(count + 1);
  for (let h = 1; h <= count; h++) out[h] = h * freq < an.nyquist * 0.95 ? partial(an, h * freq) : -1;
  return out;
}

const SIGNIFICANT = 0.0025; // -26 dB below the strongest harmonic

/**
 * Is `freq` a note that is really sounding, or only the common period of
 * several other notes? A real note has its fundamental, or - when the
 * fundamental is weak, as in the bass - at least harmonics 2, 3 and 5. Two
 * notes at a simple interval never produce that pattern.
 */
function genuine(e) {
  let max = 0;
  for (let h = 1; h < e.length; h++) if (e[h] > max) max = e[h];
  if (max <= 0) return false;
  const has = (h) => e[h] < 0 || e[h] >= SIGNIFICANT * max;
  return e[1] >= SIGNIFICANT * max || (has(2) && has(3) && has(5) && e[2] >= 0 && e[3] >= 0);
}

/** A quick accept for short windows: a clear period whose fundamental is the lowest thing heard. */
function early(an, minAccept, cfg) {
  const p = pick(an.peaks, cfg.k);
  if (!p || p.value < cfg.clarity) return null;
  const freq = an.rate / p.lag;
  if (freq < minAccept) return null;
  if (persists(an, p) < 3 || pulled(an, freq)) return null;
  const upTo = Math.floor(freq / an.binHz - 2.5);
  let low = 0;
  for (let k = 1; k <= upTo; k++) low += an.power[k];
  if (low > 0.03 * an.total) return null;
  if (partial(an, freq) < 0.05 * an.total) return null;
  return { freq, clarity: p.value, rms: an.rms };
}

/** The full decision for one window. */
function judge(an, cfg) {
  const none = { freq: 0, clarity: 0, rms: an.rms };
  const p = pick(an.peaks, cfg.k);
  if (!p) return none;
  const freq = an.rate / p.lag;
  const e = harmonics(an, freq);
  if (persists(an, p) < 0 || pulled(an, freq)) return { ...none, clarity: Math.min(p.value, 0.5), several: true };
  if (genuine(e)) {
    // Only even harmonics: the note is really an octave higher.
    let odd = 0;
    let even = 0;
    for (let h = 1; h < e.length; h++) {
      if (e[h] <= 0) continue;
      if (h % 2) odd += e[h];
      else even += e[h];
    }
    if (odd < 0.08 * even) {
      const upper = an.peaks.find((q) => Math.abs(q.lag - p.lag / 2) < Math.max(1, p.lag * 0.03));
      if (upper) return { freq: an.rate / upper.lag, clarity: upper.value, rms: an.rms };
    }
    return { freq, clarity: p.value, rms: an.rms };
  }
  // The period fits several notes at once. Report the loudest of them if it
  // stands out, otherwise nothing.
  const others = an.peaks.filter((q) => q.lag < p.lag * 0.97).sort((a, b) => b.value - a.value);
  for (const q of others.slice(0, 4)) {
    const f = an.rate / q.lag;
    if (partial(an, f) >= 0.1 * an.total && !pulled(an, f) && persists(an, q) >= 0) return { freq: f, clarity: q.value, rms: an.rms, several: true };
  }
  return { ...none, clarity: Math.min(p.value, 0.5), several: true };
}

const DEFAULTS = { minFreq: 46, maxFreq: 4500, k: 0.9, clarity: 0.8 };

/**
 * Pitch of one window of audio.
 * @param {Float32Array|Float64Array|number[]} samples at least ~4 periods of the lowest note wanted
 * @param {number} sampleRate
 * @param {{minFreq?:number, maxFreq?:number, k?:number}} [opts]
 * @returns {{freq:number, clarity:number, rms:number, several?:boolean}} freq is 0 when no note was found;
 *   clarity (0-1) says how periodic the sound is; several = more than one note heard.
 */
export function detectPitch(samples, sampleRate, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  if (!samples || samples.length < 64) return { freq: 0, clarity: 0, rms: 0 };
  const an = analyseWindow(samples, sampleRate, cfg.minFreq, Math.min(cfg.maxFreq, sampleRate * 0.45));
  if (an.rms < 1e-7) return { freq: 0, clarity: 0, rms: an.rms };
  return judge(an, cfg);
}

// ---- frames -> note events --------------------------------------------------

const RELATED = new Set([12, 19, 24, 28, 31]);
const related = (a, b) => RELATED.has(Math.abs(a - b));

/** Rough key velocity (0-1) from a microphone level. Depends on gain, so only a hint. */
export function velocityFromLevel(rms) {
  const db = 20 * Math.log10(Math.max(rms, 1e-6));
  return Math.min(1, Math.max(0.2, (db + 46) / 36));
}

/**
 * Turns analysis frames into note events with hysteresis.
 *
 *   on         { type, midi, velocity, time, cents, retrigger? }
 *   off        { type, midi, time }
 *   uncertain  { type, reason: 'several' | 'unclear' | 'noisy' | 'loud', time }
 *
 * A note starts when a new attack (rise in level) is followed by frames that
 * agree on one pitch; `time` is the moment of the attack, not the moment the
 * pitch was confirmed. Sound above the noise floor that never becomes a clear
 * single pitch gives "uncertain": an input problem, not a wrong note.
 */
export class NoteTracker {
  constructor(opts = {}) {
    this.o = {
      clarityOn: 0.8,
      clarityHold: 0.5,
      absGate: 0.002, // about -54 dBFS
      gateRatio: 2.5, // a note must be this much louder than the noise floor
      attackRatio: 1.45,
      fluxOn: 0.45, // new energy relative to what was sounding (see PitchStream)
      fluxFromMidi: 40, // below E2 the short window is too short for flux to mean anything
      confirm: 2, // agreeing frames after an attack
      confirmQuiet: 4, // ... without an attack
      confirmRelated: 8, // ... for an octave/twelfth jump without an attack
      confirmRepeat: 4, // ... for the same note struck again
      warmupMs: 250, // listen to the room before naming anything
      droneMs: 1000, // a "note" that has not faded at all by then is a hum, not a piano
      droneBlockMs: 30000,
      minRepeatMs: 90,
      attackGapMs: 70, // the level keeps rising for a few frames after one attack
      attackWindowMs: 240,
      uncertainAfterMs: 160,
      uncertainEveryMs: 1000,
      lostMs: 250,
      offFrames: 3,
      floorRiseMs: 1500,
      maxFloor: 0.05,
      ...opts,
    };
    this.reset();
  }

  reset() {
    this.floor = null;
    this.current = null;
    this.cand = null;
    this.attack = null;
    this.attackBorn = -Infinity;
    this.levels = [];
    this.brights = [];
    this.prevLevel = 0;
    this.prevBright = 0;
    /** Pitches that turned out to be a steady hum: midi -> time until which they are ignored. */
    this.drones = new Map();
    this.lastT = null;
    this.closed = 0;
    this.unclearMs = 0;
    this.votes = { several: 0, unclear: 0 };
    this.lastUncertain = -Infinity;
    this.age = 0;
    /** Learned tuning offset of the instrument in cents (an old piano may be flat). */
    this.tuning = this.o.tuning || 0;
  }

  /** Level a sound must pass to be considered at all. */
  get gate() {
    return Math.max(this.o.absGate, (this.floor ?? 0) * this.o.gateRatio);
  }

  /**
   * @param {{freq:number, clarity:number, level:number, bright?:number, flux?:number, span?:number, several?:boolean, clipped?:boolean}} frame
   *   level = RMS of the newest ~20 ms; bright = the same for the treble-weighted signal and
   *   flux = spectral flux (both optional; they find attacks that hardly change the level);
   *   span = length in ms of the window the pitch was read from
   * @param {number} t time of the end of the frame, milliseconds
   * @returns {object[]} events
   */
  push(frame, t) {
    const o = this.o;
    const ev = [];
    const level = frame.level;
    const hop = this.lastT == null ? 10 : Math.max(1, t - this.lastT);
    this.lastT = t;
    if (this.age < o.warmupMs) {
      // Just started: take what is heard now as the room's own sound.
      this.age += hop;
      this.floor = Math.min(o.maxFloor, Math.max(this.floor ?? 0, level));
      this.prevLevel = level;
      return ev;
    }
    if (this.floor == null) this.floor = Math.min(level, o.maxFloor);
    const gate = this.gate;

    // --- attack: the level jumps above what it has just been
    let recentMin = Infinity;
    for (const l of this.levels) if (l < recentMin) recentMin = l;
    if (!Number.isFinite(recentMin)) recentMin = level;
    const bright = frame.bright ?? 0;
    let brightMin = Infinity;
    for (const b of this.brights) if (b < brightMin) brightMin = b;
    if (!Number.isFinite(brightMin)) brightMin = bright;
    const louder = level > recentMin * o.attackRatio && level > this.prevLevel * 1.1;
    // The finer signs of an attack are only trusted where they are steady:
    // not while an earlier attack is still waiting for its pitch, and flux
    // not on top of a bass note.
    const waiting = this.attack && !this.current;
    const brighter = !waiting && bright > brightMin * o.attackRatio && bright > this.prevBright * 1.1 && level > this.prevLevel;
    const sudden = !waiting && !(this.current && this.current.midi < o.fluxFromMidi) && (frame.flux ?? 0) >= o.fluxOn;
    if (level > gate && (louder || brighter || sudden) && t - this.attackBorn > o.attackGapMs) {
      this.attack = { time: t - (louder || brighter ? hop / 2 : hop), born: t, level, same: 0 };
      this.attackBorn = t;
      // Later frames are compared with what is heard after this attack.
      this.levels.length = 0;
      this.brights.length = 0;
    }
    if (this.current) this.current.peak = Math.max(this.current.peak, t - this.current.onAt < 60 ? level : 0);
    if (this.attack) {
      this.attack.level = Math.max(this.attack.level, level);
      if (t - this.attack.born > o.attackWindowMs) this.attack = null;
    }
    this.levels.push(level);
    if (this.levels.length > 6) this.levels.shift();
    this.brights.push(bright);
    if (this.brights.length > 6) this.brights.shift();
    this.prevLevel = level;
    this.prevBright = bright;

    // --- noise floor: follows the level while nothing is being played
    if (level < this.floor) this.floor += (level - this.floor) * 0.25;
    else if (!this.current && !this.attack) this.floor = Math.min(o.maxFloor, this.floor + (level - this.floor) * Math.min(1, hop / o.floorRiseMs));

    // --- pitch of this frame
    let midi = null;
    let cents = 0;
    if (frame.freq > 0) {
      const exact = freqToMidi(frame.freq) - this.tuning / 100;
      midi = Math.round(exact);
      cents = (exact - midi) * 100;
    }
    const open = level > gate;
    if (midi != null && this.drones.size) {
      const until = this.drones.get(midi);
      if (until != null && until < t) this.drones.delete(midi);
      else if (until != null) midi = null;
    }
    const clear = midi != null && open && frame.clarity >= o.clarityOn;
    const holds = midi != null && this.current && midi === this.current.midi && frame.clarity >= o.clarityHold && level > gate * 0.7;

    if (this.current && (clear || holds) && midi === this.current.midi) {
      // The same note keeps sounding.
      const cur = this.current;
      cur.lost = 0;
      this.unclearMs = 0;
      this.cand = null;
      if (clear) this.tuning = Math.max(-60, Math.min(60, this.tuning + cents * 0.01));
      const steady = Math.abs(cents - cur.cents) < 20; // a neighbouring note pulls the pitch away
      if (this.attack && clear && steady && t - cur.onAt >= o.minRepeatMs) {
        // Struck again: same pitch, new attack.
        // Wait until the window is mostly newer than the attack: until then it
        // may still show the old note although a new one has been struck.
        if (++this.attack.same >= o.confirmRepeat && t - this.attack.born >= 0.75 * (frame.span || 0)) {
          ev.push({ type: 'off', midi: cur.midi, time: this.attack.time });
          ev.push({ type: 'on', midi: cur.midi, velocity: velocityFromLevel(this.attack.level), time: this.attack.time, cents, retrigger: true });
          this.current = { midi: cur.midi, onAt: t, lost: 0, peak: this.attack.level, cents };
          this.attack = null;
        }
      } else {
        if (clear && !this.attack) cur.cents += (cents - cur.cents) * 0.2;
        if (t - cur.onAt >= o.droneMs && level >= 0.92 * cur.peak) {
          // Steady for this long: a hum or a whistle, not a piano. Let it go,
          // treat it as background and do not fall for the same pitch again soon.
          ev.push({ type: 'off', midi: cur.midi, time: t });
          this.drones.set(cur.midi, t + o.droneBlockMs);
          this.current = null;
          this.floor = Math.min(o.maxFloor, level);
        }
      }
    } else if (clear) {
      // A different pitch (or the first one).
      if (!this.cand || this.cand.midi !== midi) this.cand = { midi, count: 0, first: t, gap: 0 };
      this.cand.count++;
      this.cand.gap = 0;
      const need = this.attack ? o.confirm : this.current && related(midi, this.current.midi) ? o.confirmRelated : o.confirmQuiet;
      if (this.cand.count >= need) {
        // Without a detected attack the start is estimated from when the pitch
        // first showed: by then the new note filled about half the window.
        const time = this.attack ? this.attack.time : this.cand.first - hop - (frame.span || 0) / 2;
        if (this.current) ev.push({ type: 'off', midi: this.current.midi, time });
        ev.push({ type: 'on', midi, velocity: velocityFromLevel(Math.max(level, this.attack?.level || 0)), time, cents });
        this.current = { midi, onAt: t, lost: 0, peak: Math.max(level, this.attack?.level || 0), cents };
        this.attack = null;
        this.cand = null;
        this.unclearMs = 0;
        this.votes = { several: 0, unclear: 0 };
      }
    } else {
      // Nothing clear in this frame.
      if (this.cand && ++this.cand.gap > 1) this.cand = null;
      if (this.current) this.current.lost += hop;
      if (open) {
        this.unclearMs += hop;
        this.votes[frame.several ? 'several' : 'unclear']++;
      }
    }
    if (!open) {
      this.unclearMs = 0;
      this.votes = { several: 0, unclear: 0 };
    }

    // --- endings
    this.closed = level < gate * 0.7 ? this.closed + 1 : 0;
    if (this.current && (this.closed >= o.offFrames || this.current.lost >= o.lostMs)) {
      ev.push({ type: 'off', midi: this.current.midi, time: t });
      this.current = null;
    }
    if (this.unclearMs >= o.uncertainAfterMs && t - this.lastUncertain >= o.uncertainEveryMs) {
      const reason = frame.clipped ? 'loud' : this.floor > 0.03 ? 'noisy' : this.votes.several > this.votes.unclear ? 'several' : 'unclear';
      ev.push({ type: 'uncertain', reason, time: t });
      this.lastUncertain = t;
      this.unclearMs = 0;
      this.votes = { several: 0, unclear: 0 };
    }
    return ev;
  }
}

// ---- audio chunks -> note events --------------------------------------------

/** Windowed-sinc low-pass used before picking every `factor`-th sample. */
function lowpass(factor) {
  const half = 12 * factor;
  const taps = new Float64Array(2 * half + 1);
  const fc = 0.4 / factor;
  let sum = 0;
  for (let i = -half; i <= half; i++) {
    const sinc = i === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * i) / (Math.PI * i);
    const w = 0.54 + 0.46 * Math.cos((Math.PI * i) / half);
    taps[i + half] = sinc * w;
    sum += taps[i + half];
  }
  for (let i = 0; i < taps.length; i++) taps[i] /= sum;
  return { half, taps };
}

/**
 * The whole chain for a live signal. Feed it audio as it arrives (any chunk
 * size); it analyses a frame every ~10 ms and returns the note events.
 *
 * Three window lengths are tried for each frame: about 21 ms for notes from
 * middle C upwards (fast), 43 ms for the octave below, 85 ms for the bass.
 * The longer windows are down-sampled first, so every analysis costs the same.
 */
export class PitchStream {
  /**
   * @param {{sampleRate:number, minFreq?:number, maxFreq?:number, tracker?:object}} opts
   */
  constructor({ sampleRate, minFreq = DEFAULTS.minFreq, maxFreq = DEFAULTS.maxFreq, tracker = {} } = {}) {
    this.sampleRate = sampleRate;
    this.cfg = { ...DEFAULTS, minFreq, maxFreq };
    this.n = nextPow2(sampleRate * 0.02);
    this.hop = this.n >> 1;
    this.stages = [0, 1, 2].map((s) => {
      const factor = 1 << s;
      const rate = sampleRate / factor;
      return { factor, rate, minAccept: (3.05 * rate) / Math.floor(this.n * LAG_SHARE), filter: s ? lowpass(factor) : null, buf: new Float32Array(this.n) };
    });
    this.size = this.n * 4 + 256;
    this.ring = new Float32Array(this.size);
    this.pos = 0;
    this.sinceHop = 0;
    this.mags = new Float32Array(this.n / 2 + 1);
    this.flux = 0;
    this.tracker = new NoteTracker(tracker);
    /** The latest frame, for level meters and tuners. */
    this.last = { rms: 0, db: -120, freq: 0, midi: null, clarity: 0, cents: 0 };
    /** Length of one analysis hop in milliseconds. */
    this.hopMs = (this.hop / sampleRate) * 1000;
  }

  get noiseFloor() {
    return this.tracker.floor ?? 0;
  }

  reset() {
    this.ring.fill(0);
    this.pos = 0;
    this.sinceHop = 0;
    this.tracker.reset();
  }

  /**
   * @param {Float32Array} chunk mono samples (-1..1)
   * @param {number} endTimeMs time of the last sample of the chunk
   * @returns {object[]} events from NoteTracker
   */
  feed(chunk, endTimeMs = 0) {
    const events = [];
    const msPer = 1000 / this.sampleRate;
    for (let i = 0; i < chunk.length; i++) {
      this.ring[this.pos] = chunk[i];
      this.pos = this.pos + 1 === this.size ? 0 : this.pos + 1;
      if (++this.sinceHop >= this.hop) {
        this.sinceHop = 0;
        const out = this._frame(endTimeMs - (chunk.length - 1 - i) * msPer);
        for (const e of out) events.push(e);
      }
    }
    return events;
  }

  /** The newest n samples, down-sampled for stages 1 and 2. */
  _window(stage) {
    const { factor, filter, buf } = this.stages[stage];
    const { ring, size, n } = this;
    if (!filter) {
      let idx = (this.pos - n + size) % size;
      for (let i = 0; i < n; i++) {
        buf[i] = ring[idx];
        idx = idx + 1 === size ? 0 : idx + 1;
      }
      return buf;
    }
    const { half, taps } = filter;
    const last = this.pos - 1 - half; // centre of the newest output sample
    for (let j = 0; j < n; j++) {
      let idx = (((last - (n - 1 - j) * factor - half) % size) + size) % size;
      let acc = 0;
      for (let k = 0; k < taps.length; k++) {
        acc += taps[k] * ring[idx];
        idx = idx + 1 === size ? 0 : idx + 1;
      }
      buf[j] = acc;
    }
    return buf;
  }

  _frame(t) {
    const w0 = this._window(0);
    let mean = 0;
    for (let i = 0; i < w0.length; i++) mean += w0[i];
    mean /= w0.length;
    let energy = 0;
    let diff = 0;
    let peak = 0;
    for (let i = 0; i < w0.length; i++) {
      const v = w0[i] - mean;
      energy += v * v;
      if (i) diff += (w0[i] - w0[i - 1]) * (w0[i] - w0[i - 1]);
      const a = Math.abs(w0[i]);
      if (a > peak) peak = a;
    }
    const level = Math.sqrt(energy / w0.length);
    const bright = Math.sqrt(diff / w0.length); // first difference = treble-weighted
    const tr = this.tracker;
    let res = { freq: 0, clarity: 0 };
    this.flux = 0;
    if (tr.floor != null && (level > tr.gate * 0.7 || tr.current)) res = this._detect(w0);
    else this.mags.fill(0);
    const events = tr.push({ freq: res.freq, clarity: res.clarity, several: res.several, span: res.span, level, bright, flux: this.flux, clipped: peak >= 0.99 }, t);
    let midi = null;
    let cents = 0;
    if (res.freq > 0) {
      const exact = freqToMidi(res.freq) - tr.tuning / 100;
      midi = Math.round(exact);
      cents = (exact - midi) * 100;
    }
    this.last = { rms: level, db: 20 * Math.log10(Math.max(level, 1e-6)), freq: res.freq, midi, clarity: res.clarity, cents };
    return events;
  }

  /**
   * Spectral flux: how much new energy has appeared since the previous frame,
   * relative to what was already sounding. A new note adds energy in new
   * places even when the level hardly changes (legato playing).
   */
  _flux(power) {
    const mags = this.mags;
    let up = 0;
    let before = 0;
    for (let k = 1; k < mags.length; k++) {
      const m = Math.sqrt(power[k]);
      if (m > mags[k]) up += m - mags[k];
      before += mags[k];
      mags[k] = m;
    }
    return before > 1e-9 ? up / before : up > 0 ? 10 : 0;
  }

  _detect(w0) {
    const cfg = this.cfg;
    for (let s = 0; s < this.stages.length; s++) {
      const st = this.stages[s];
      const w = s === 0 ? w0 : this._window(s);
      const an = analyseWindow(w, st.rate, cfg.minFreq, Math.min(cfg.maxFreq, st.rate * 0.42));
      if (s === 0) this.flux = this._flux(an.power);
      if (an.rms < 1e-7) return { freq: 0, clarity: 0 };
      const span = (this.n / st.rate) * 1000;
      if (s < this.stages.length - 1) {
        const quick = early(an, st.minAccept, cfg);
        if (quick) return { ...quick, span };
      } else {
        return { ...judge(an, cfg), span };
      }
    }
    return { freq: 0, clarity: 0 };
  }
}
