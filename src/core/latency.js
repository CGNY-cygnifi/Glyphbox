// Latency calibration: the student plays along with a steady click and the
// app measures how far from the click the notes arrive. The median of those
// offsets becomes settings.latencyMs[source], which the player subtracts from
// every note time before judging timing.
//
// All times are milliseconds on one clock (performance.now()). "Click" times
// are when the click is heard, not when it was scheduled.

export const LATENCY_MIN = -60;
export const LATENCY_MAX = 400;

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median absolute deviation: how unsteady the taps are, robust against a few outliers. */
export function spread(values) {
  if (!values.length) return 0;
  const m = median(values);
  return median(values.map((v) => Math.abs(v - m)));
}

/**
 * Pair every click with the closest tap (each tap is used once).
 * @param {number[]} clicks
 * @param {number[]} taps
 * @param {number} maxOffset taps further away than this from every click are ignored
 * @returns {{offsets:number[], missed:number, extra:number}} offsets = tap − click
 */
export function tapOffsets(clicks, taps, maxOffset = 300) {
  const best = new Map(); // click index -> offset
  let extra = 0;
  for (const tap of taps) {
    let index = -1;
    let offset = Infinity;
    for (let i = 0; i < clicks.length; i++) {
      const d = tap - clicks[i];
      if (Math.abs(d) < Math.abs(offset)) {
        offset = d;
        index = i;
      }
    }
    if (index < 0 || Math.abs(offset) > maxOffset) {
      extra++;
      continue;
    }
    if (!best.has(index)) best.set(index, offset);
    else {
      extra++; // two taps on one click: keep the closer one
      if (Math.abs(offset) < Math.abs(best.get(index))) best.set(index, offset);
    }
  }
  return { offsets: [...best.values()], missed: clicks.length - best.size, extra };
}

export function clampLatency(ms) {
  return Math.max(LATENCY_MIN, Math.min(LATENCY_MAX, Math.round(ms)));
}

/**
 * Estimate the latency of one input from a calibration run.
 * @param {number[]} clicks times the measured clicks were heard
 * @param {number[]} taps times the notes arrived
 * @param {{minTaps?:number, maxOffset?:number, maxSpread?:number}} [opts]
 * @returns {{ok:boolean, reason?:'few'|'unsteady', latencyMs:number, spreadMs:number, used:number, missed:number, extra:number}}
 *   ok = false when there were too few usable taps ('few') or they were too
 *   uneven to trust ('unsteady'); latencyMs is still the best guess.
 */
export function estimateLatency(clicks, taps, { minTaps = 6, maxOffset = 300, maxSpread = 60 } = {}) {
  const { offsets, missed, extra } = tapOffsets(clicks, taps, maxOffset);
  const latencyMs = clampLatency(median(offsets));
  const spreadMs = Math.round(spread(offsets));
  const base = { latencyMs, spreadMs, used: offsets.length, missed, extra };
  if (offsets.length < Math.min(minTaps, clicks.length)) return { ok: false, reason: 'few', ...base };
  if (spreadMs > maxSpread) return { ok: false, reason: 'unsteady', ...base };
  return { ok: true, ...base };
}

/** Times (ms) of `count` clicks, `intervalMs` apart, starting at `firstAt`. */
export function clickTimes(firstAt, intervalMs, count) {
  return Array.from({ length: count }, (_, i) => firstAt + i * intervalMs);
}
