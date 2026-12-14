// Turns matcher results into a summary the student can act on: what was hit,
// how the timing was, which bars to practise, and up to three stars.
// Only things the app can actually measure are reported here.
import { barIndexAt } from './score.js';

const newBar = (bar) => ({ bar, total: 0, ok: 0, missed: 0, wrong: 0, early: 0, late: 0, corrected: 0, helped: 0 });

function finish(result, bars) {
  result.perBar = [...bars.values()].sort((a, b) => a.bar - b.bar);
  result.weakBars = result.perBar
    .map((b) => ({
      bar: b.bar,
      badness: (b.missed + b.wrong + 0.5 * (b.early + b.late) + 0.7 * b.corrected + b.helped) / Math.max(1, b.total),
    }))
    .filter((b) => b.badness >= 0.34)
    .sort((a, b) => b.badness - a.badness)
    .slice(0, 4)
    .map((b) => b.bar)
    .sort((a, b) => a - b);
  result.accuracy = result.total ? result.played / result.total : 0;
  result.stars = starsFor(result);
  result.tips = tipsFor(result);
  return result;
}

/** Summary of a tempo-mode performance between two beat positions. */
export function summarizeTempo(score, notes, matcher, { fromBeat = -Infinity, toBeat = Infinity } = {}) {
  const r = { mode: 'tempo', total: 0, played: 0, ontime: 0, early: 0, late: 0, missed: 0, wrong: 0, unjudged: 0, avgDeltaMs: 0, pitches: {} };
  const bars = new Map();
  const bar = (i) => bars.get(i) || bars.set(i, newBar(i)).get(i);
  let deltaSum = 0;
  for (const n of notes) {
    if (n.start < fromBeat - 1e-6 || n.start >= toBeat - 1e-6) continue;
    const st = matcher.statusOf(n);
    if (st && st.status === 'skipped') continue;
    if (st && st.status === 'unjudged') {
      r.unjudged++; // chord tones the input could not hear: neither right nor wrong
      continue;
    }
    const b = bar(n.bar);
    const p = (r.pitches[n.midi] ||= [0, 0]);
    r.total++;
    b.total++;
    if (st && st.status === 'hit') {
      r.played++;
      r[st.timing]++;
      deltaSum += st.deltaMs;
      if (st.timing === 'ontime') b.ok++;
      else b[st.timing]++;
      p[0]++;
    } else {
      r.missed++;
      b.missed++;
      p[1]++;
    }
  }
  for (const w of matcher.wrong) {
    if (w.beat < fromBeat - 1e-6 || w.beat >= toBeat + 1e-6) continue;
    r.wrong++;
    bar(barIndexAt(score, w.beat)).wrong++;
  }
  r.avgDeltaMs = r.played ? deltaSum / r.played : 0;
  return finish(r, bars);
}

/** Summary of a wait-mode run up to the group the student reached. */
export function summarizeWait(score, notes, stepper) {
  const r = { mode: 'wait', total: 0, played: 0, clean: 0, corrected: 0, helped: 0, missed: 0, wrong: 0, unjudged: 0, pitches: {} };
  const bars = new Map();
  const bar = (i) => bars.get(i) || bars.set(i, newBar(i)).get(i);
  for (const n of notes) {
    const st = stepper.statusOf(n);
    if (!st) continue; // not reached
    if (st.status === 'unjudged') {
      r.unjudged++;
      continue;
    }
    const b = bar(n.bar);
    const p = (r.pitches[n.midi] ||= [0, 0]);
    r.total++;
    r.played++;
    b.total++;
    r[st.status]++;
    if (st.status === 'clean') {
      b.ok++;
      p[0]++;
    } else {
      b[st.status]++;
      p[1]++;
    }
  }
  for (const w of stepper.wrong) {
    r.wrong++;
    bar(w.bar).wrong++;
  }
  r.finished = stepper.done;
  return finish(r, bars);
}

/** 0–3 stars. Tempo mode weighs hits, timing and extra notes; wait mode weighs independence. */
export function starsFor(r) {
  if (!r.total) return 0;
  let quality;
  if (r.mode === 'wait') {
    quality = (r.clean + 0.6 * r.corrected + 0.3 * r.helped) / r.total;
    r.quality = quality;
    if (!r.finished) return 0;
    return quality >= 0.9 ? 3 : quality >= 0.7 ? 2 : 1;
  }
  const hitShare = r.played / r.total;
  const onTimeShare = r.played ? r.ontime / r.played : 0;
  quality = hitShare * (0.75 + 0.25 * onTimeShare) - Math.min(0.25, (0.5 * r.wrong) / r.total);
  r.quality = Math.max(0, quality);
  return quality >= 0.9 ? 3 : quality >= 0.75 ? 2 : quality >= 0.5 ? 1 : 0;
}

/** Keys of short, measurable observations shown after a performance. */
export function tipsFor(r) {
  const tips = [];
  if (r.mode === 'tempo') {
    if (r.played >= 4 && r.early > r.late * 2 && r.early / r.played > 0.3) tips.push('tip.early');
    if (r.played >= 4 && r.late > r.early * 2 && r.late / r.played > 0.3) tips.push('tip.late');
    if (r.total >= 4 && r.missed / r.total > 0.3) tips.push('tip.slower');
  } else if (r.total >= 4 && r.helped / r.total > 0.3) {
    tips.push('tip.hints');
  }
  if (r.total >= 4 && r.wrong / r.total > 0.3) tips.push('tip.wrong');
  if (r.weakBars.length) tips.push('tip.loop');
  if (!tips.length && r.stars === 3) tips.push('tip.faster');
  return tips;
}

/** Merge consecutive bar indices into [from, to] runs, e.g. [2,3,7] -> [[2,3],[7,7]]. */
export function barRuns(bars) {
  const runs = [];
  for (const b of bars) {
    const last = runs.at(-1);
    if (last && b === last[1] + 1) last[1] = b;
    else runs.push([b, b]);
  }
  return runs;
}
