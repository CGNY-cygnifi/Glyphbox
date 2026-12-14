// Short training sessions: generators, levels, judging and adaptive suggestions.
// Pure logic with a seedable random source, so every session can be tested and
// the same seed always gives the same exercise.
import { isBlack, midiToName, pitchClass } from './theory.js';
import { dayKey } from './storage.js';

// ---- random -------------------------------------------------------------------

/** Text -> 32-bit seed (FNV-1a). */
export function hashSeed(text) {
  let hash = 2166136261;
  for (const ch of String(text)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Seedable random source (mulberry32). Returns a function giving 0 <= x < 1. */
export function rng(seed = Date.now()) {
  let a = (typeof seed === 'string' ? hashSeed(seed) : seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const randInt = (rand, lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
export const pick = (rand, list) => list[Math.floor(rand() * list.length)];

export function shuffle(rand, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Pick one item; weightOf(item) decides how likely it is. */
export function weightedPick(rand, items, weightOf = () => 1) {
  const weights = items.map((item) => Math.max(0, weightOf(item)));
  const total = weights.reduce((a, b) => a + b, 0);
  if (!total) return pick(rand, items);
  let x = rand() * total;
  for (let i = 0; i < items.length; i++) {
    x -= weights[i];
    if (x < 0) return items[i];
  }
  return items.at(-1);
}

// ---- the trainers ---------------------------------------------------------------

/**
 * place:  "go" works anywhere, without an instrument · "piano" needs keys
 *         (a real instrument or the on-screen piano) · "both"
 * unlock: "sequence" – a level opens when the one before has two stars
 *         "course"   – as sequence, and levels also open as the course is completed
 *         "open"     – everything is available from the start
 */
export const TRAINERS = [
  { id: 'noter', kind: 'cards', place: 'go', icon: 'music', levels: 5, unlock: 'course', rounds: 10, minutes: 2 },
  { id: 'tangent', kind: 'keys', place: 'both', icon: 'piano', levels: 5, unlock: 'course', rounds: 10, minutes: 2 },
  { id: 'puls', kind: 'pulse', place: 'go', icon: 'metronome', levels: 4, unlock: 'sequence', rounds: 1, minutes: 1 },
  { id: 'rytm', kind: 'rhythm', place: 'go', icon: 'wave', levels: 5, unlock: 'sequence', rounds: 4, minutes: 2 },
  { id: 'gehor', kind: 'ear', place: 'go', icon: 'ear', levels: 5, unlock: 'sequence', rounds: 8, minutes: 2 },
  { id: 'harma', kind: 'echo', place: 'both', icon: 'refresh', levels: 4, unlock: 'sequence', rounds: 4, minutes: 2 },
  { id: 'avista', kind: 'sight', place: 'piano', icon: 'eye', levels: 5, unlock: 'course', rounds: 1, minutes: 2 },
  { id: 'femfinger', kind: 'warmup', place: 'piano', icon: 'hand', levels: 4, unlock: 'sequence', rounds: 1, minutes: 1 },
  { id: 'skalor', kind: 'warmup', place: 'piano', icon: 'up', levels: 5, unlock: 'sequence', rounds: 1, minutes: 2 },
  { id: 'teknik', kind: 'demo', place: 'go', icon: 'sparkles', levels: 6, unlock: 'open', rounds: 1, minutes: 1 },
];

export const trainerById = (id) => TRAINERS.find((t) => t.id === id) || null;

/** 0–3 stars for a share of right answers. */
export function starsForAccuracy(accuracy) {
  return accuracy >= 0.9 ? 3 : accuracy >= 0.75 ? 2 : accuracy >= 0.5 ? 1 : 0;
}

// ---- levels ---------------------------------------------------------------------

/** Course level 1–5: one more for every unit whose lessons are all done. */
export function courseLevel(course, lessons = {}) {
  let level = 1;
  for (const unit of course?.units || []) {
    const list = unit.lessons || [];
    if (list.length && list.every((l) => lessons[l.id]?.done)) level++;
  }
  return Math.min(5, level);
}

/**
 * Which levels of a trainer are open, and which one to work on next.
 * entry is progress.training[trainerId]:
 *   { level, best, plays, lastAt, byLevel: { [level]: { best, stars, plays } } }
 */
export function levelState(trainer, entry, courseLvl = 1) {
  const byLevel = entry?.byLevel || {};
  const starsAt = (n) => byLevel[n]?.stars || 0;
  let unlocked = 1;
  if (trainer.unlock === 'open') unlocked = trainer.levels;
  else {
    while (unlocked < trainer.levels && starsAt(unlocked) >= 2) unlocked++;
    if (trainer.unlock === 'course') unlocked = Math.max(unlocked, Math.min(trainer.levels, courseLvl));
  }
  // Work on the newest open level; for demonstrations, the first one not seen yet.
  let current = unlocked;
  if (trainer.unlock === 'open') {
    current = 1;
    for (let n = 1; n <= trainer.levels; n++) {
      if (!byLevel[n]?.plays) {
        current = n;
        break;
      }
    }
  }
  const stars = {};
  for (let n = 1; n <= trainer.levels; n++) stars[n] = starsAt(n);
  return { unlocked, current, stars, levels: trainer.levels };
}

/** Fold one finished session into progress.training[trainerId]. Returns a new entry. */
export function applyResult(entry, level, { accuracy = 0, stars = starsForAccuracy(accuracy), at = Date.now() } = {}) {
  const next = { level: 1, best: 0, plays: 0, lastAt: 0, ...entry, byLevel: { ...(entry?.byLevel || {}) } };
  const lv = { best: 0, stars: 0, plays: 0, ...next.byLevel[level] };
  lv.best = Math.max(lv.best, accuracy);
  lv.stars = Math.max(lv.stars, stars);
  lv.plays++;
  lv.last = accuracy;
  next.byLevel[level] = lv;
  next.plays++;
  next.lastAt = Math.max(next.lastAt || 0, at);
  // level = the highest level reached so far; best = best share of right answers there
  next.level = Math.max(next.level || 1, level);
  next.best = next.byLevel[next.level]?.best || 0;
  return next;
}

// ---- name the note / find the key ---------------------------------------------------

const NOTE_POOLS = {
  1: { lo: 60, hi: 67, black: false, clefs: ['treble'] }, // C4–G4
  2: { lo: 60, hi: 77, black: false, clefs: ['treble'] }, // C4–F5
  3: { lo: 43, hi: 60, black: false, clefs: ['bass'] }, // G2–C4
  4: { lo: 40, hi: 81, black: false, clefs: ['treble', 'bass'] }, // E2–A5, ledger lines
  5: { lo: 40, hi: 81, black: true, clefs: ['treble', 'bass'] }, // and the black keys
};
const NATURALS = [0, 2, 4, 5, 7, 9, 11];

/** Every pitch a level may ask for. */
export function notePool(level) {
  const pool = NOTE_POOLS[Math.max(1, Math.min(5, level))];
  const out = [];
  for (let midi = pool.lo; midi <= pool.hi; midi++) if (pool.black || !isBlack(midi)) out.push(midi);
  return out;
}

/** Clef a pitch is shown in at a level. */
export function clefFor(midi, level) {
  const pool = NOTE_POOLS[Math.max(1, Math.min(5, level))];
  if (pool.clefs.length === 1) return pool.clefs[0];
  return midi >= 60 ? 'treble' : 'bass';
}

/**
 * How much more often a pitch should come up: pitches the student often gets
 * wrong weigh up to four times as much, pitches never seen a little extra.
 * @param {Record<string,[number,number]>} stats progress.pitch: midi -> [right, wrong]
 */
export function pitchWeight(stats, midi) {
  const [ok, bad] = stats?.[midi] || [0, 0];
  const seen = ok + bad;
  if (!seen) return 1.5;
  return 1 + 3 * ((bad + 0.5) / (seen + 1));
}

/** The pitches a student misses most. */
export function hardestPitches(stats, { min = 3, limit = 3, threshold = 0.25 } = {}) {
  return Object.entries(stats || {})
    .map(([midi, [ok, bad]]) => ({ midi: Number(midi), seen: ok + bad, rate: ok + bad ? bad / (ok + bad) : 0 }))
    .filter((p) => p.seen >= min && p.rate >= threshold)
    .sort((a, b) => b.rate - a.rate || b.seen - a.seen)
    .slice(0, limit);
}

function drawPitches(level, count, rand, stats) {
  const pool = notePool(level);
  const out = [];
  let prev = null;
  for (let i = 0; i < count; i++) {
    const midi = weightedPick(
      rand,
      pool.filter((m) => m !== prev),
      (m) => pitchWeight(stats, m),
    );
    out.push(midi);
    prev = midi;
  }
  return out;
}

/**
 * Flashcards: which note is this?
 * @returns {{midi:number, clef:string, answer:number, choices:number[]}[]} answer and choices are pitch classes
 */
export function noteCards(level, count, rand, { stats = null } = {}) {
  return drawPitches(level, count, rand, stats).map((midi) => {
    const answer = pitchClass(midi);
    let choices = NATURALS;
    if (isBlack(midi) || level >= 5) {
      const others = shuffle(rand, [answer - 2, answer - 1, answer + 1, answer + 2].map(pitchClass)).slice(0, 3);
      choices = [...new Set([answer, ...others])].sort((a, b) => a - b);
    }
    return { midi, clef: clefFor(midi, level), answer, choices };
  });
}

/**
 * Note -> key: press the key for the note shown.
 * @returns {{midi:number, clef:string, named:boolean}[]} named: also show the note name (level 1)
 */
export function keyTargets(level, count, rand, { stats = null } = {}) {
  return drawPitches(level, count, rand, stats).map((midi) => ({ midi, clef: clefFor(midi, level), named: level === 1 }));
}

/** Keyboard range that holds every target of a level, as whole octaves. */
export function keyRange(level) {
  const pool = notePool(level);
  const lo = Math.floor(pool[0] / 12) * 12;
  const hi = Math.ceil((pool.at(-1) + 1) / 12) * 12;
  return [lo, hi];
}

// ---- pulse and rhythm ---------------------------------------------------------------

const BEATS = { w: 4, 'h.': 3, h: 2, 'q.': 1.5, q: 1, e: 0.5 };

/** Tap along with the click; on higher levels the click falls silent for a while. */
export function pulsePlan(level, rand) {
  const plans = {
    1: { bpm: [72, 80], beats: 8, silentFrom: null },
    2: { bpm: [92, 108], beats: 12, silentFrom: null },
    3: { bpm: [80, 96], beats: 12, silentFrom: 8 },
    4: { bpm: [66, 120], beats: 16, silentFrom: 4 },
  };
  const p = plans[Math.max(1, Math.min(4, level))];
  return { bpm: randInt(rand, p.bpm[0] / 2, p.bpm[1] / 2) * 2, countIn: 4, beats: p.beats, silentFrom: p.silentFrom };
}

// Rhythm cells: [beats, [[duration, isRest], ...]]
const CELLS = {
  q: [1, [['q', false]]],
  h: [2, [['h', false]]],
  w: [4, [['w', false]]],
  rq: [1, [['q', true]]],
  ee: [1, [['e', false], ['e', false]]],
  re: [1, [['e', true], ['e', false]]],
  'q.e': [2, [['q.', false], ['e', false]]],
  eqe: [2, [['e', false], ['q', false], ['e', false]]],
  'h.': [3, [['h.', false]]],
};
const RHYTHM_LEVELS = {
  1: { cells: ['q', 'q', 'h'], bars: 1, bpm: 80 },
  2: { cells: ['q', 'q', 'h', 'rq', 'w'], bars: 1, bpm: 80 },
  3: { cells: ['q', 'q', 'h', 'rq', 'ee', 'ee'], bars: 1, bpm: 88 },
  4: { cells: ['q', 'h', 'rq', 'ee', 'q.e', 're'], bars: 2, bpm: 88 },
  5: { cells: ['q', 'rq', 'ee', 'q.e', 're', 'eqe', 'h.'], bars: 2, bpm: 96 },
};

/**
 * A rhythm to echo in 4/4.
 * @returns {{items:{d:string, rest:boolean, start:number}[], onsets:number[], beats:number, bars:number, bpm:number, time:string}}
 */
export function rhythmPattern(level, rand) {
  const cfg = RHYTHM_LEVELS[Math.max(1, Math.min(5, level))];
  for (let attempt = 0; attempt < 40; attempt++) {
    const items = [];
    let pos = 0;
    for (let bar = 0; bar < cfg.bars; bar++) {
      let left = 4;
      while (left > 0) {
        const fits = cfg.cells.filter((id) => CELLS[id][0] <= left && (left === 4 || id !== 'w') && !(pos === 0 && (id === 'rq' || id === 're')));
        const [beats, parts] = CELLS[pick(rand, fits)];
        for (const [d, rest] of parts) {
          items.push({ d, rest, start: pos });
          pos += BEATS[d];
        }
        left -= beats;
      }
    }
    const onsets = items.filter((i) => !i.rest).map((i) => i.start);
    const kinds = new Set(items.map((i) => i.d + (i.rest ? 'r' : '')));
    // at least three notes, and more than one kind of note value
    if (onsets.length >= 3 && (kinds.size > 1 || level === 1) && onsets.length <= 6 * cfg.bars) {
      return { items, onsets, beats: 4 * cfg.bars, bars: cfg.bars, bpm: cfg.bpm, time: '4/4' };
    }
  }
  const items = [['q', 0], ['q', 1], ['h', 2]].map(([d, start]) => ({ d, rest: false, start }));
  return { items, onsets: [0, 1, 2], beats: 4, bars: 1, bpm: cfg.bpm, time: '4/4' };
}

/**
 * Compare taps with the expected onsets (both in beats).
 * A tap within `tight` beats is on time, within `tol` early or late.
 */
export function judgeRhythm(onsets, taps, { tol = 0.3, tight = 0.14 } = {}) {
  const used = new Set();
  const results = onsets.map((onset) => {
    let best = -1;
    let bestDelta = Infinity;
    taps.forEach((tap, i) => {
      const delta = tap - onset;
      if (!used.has(i) && Math.abs(delta) <= tol && Math.abs(delta) < Math.abs(bestDelta)) {
        best = i;
        bestDelta = delta;
      }
    });
    if (best < 0) return { onset, status: 'missed', delta: null };
    used.add(best);
    return { onset, status: Math.abs(bestDelta) <= tight ? 'ontime' : bestDelta < 0 ? 'early' : 'late', delta: bestDelta };
  });
  const count = (status) => results.filter((r) => r.status === status).length;
  const r = { results, ontime: count('ontime'), early: count('early'), late: count('late'), missed: count('missed'), extra: taps.length - used.size };
  const hits = results.filter((x) => x.delta != null);
  r.meanDelta = hits.length ? hits.reduce((sum, x) => sum + x.delta, 0) / hits.length : 0;
  r.spread = hits.length ? Math.sqrt(hits.reduce((sum, x) => sum + (x.delta - r.meanDelta) ** 2, 0) / hits.length) : 0;
  r.accuracy = onsets.length ? Math.max(0, Math.min(1, (r.ontime + 0.6 * (r.early + r.late) - 0.5 * r.extra) / onsets.length)) : 0;
  return r;
}

// ---- ear -----------------------------------------------------------------------------

const INTERVALS = { m2: 1, M2: 2, m3: 3, M3: 4, P4: 5, P5: 7, M6: 9, P8: 12 };
const EAR_LEVELS = {
  1: { type: 'direction', gaps: [5, 7, 8, 9, 12], choices: ['higher', 'lower'] },
  2: { type: 'direction', gaps: [0, 1, 2, 3, 4], choices: ['higher', 'lower', 'same'] },
  3: { type: 'interval', set: ['M2', 'M3', 'P5', 'P8'], down: false },
  4: { type: 'interval', set: ['M2', 'M3', 'P4', 'P5', 'M6', 'P8'], down: false },
  5: { type: 'interval', set: ['m2', 'M2', 'm3', 'M3', 'P4', 'P5', 'M6', 'P8'], down: true },
};

/**
 * @returns {{type:'direction'|'interval', notes:[number, number], answer:string, choices:string[]}}
 */
export function earQuestion(level, rand) {
  const cfg = EAR_LEVELS[Math.max(1, Math.min(5, level))];
  const first = randInt(rand, 57, 67);
  if (cfg.type === 'direction') {
    const gap = pick(rand, cfg.gaps);
    const up = rand() < 0.5;
    const second = gap === 0 ? first : first + (up ? gap : -gap);
    return { type: 'direction', notes: [first, second], answer: gap === 0 ? 'same' : up ? 'higher' : 'lower', choices: cfg.choices };
  }
  const name = pick(rand, cfg.set);
  const down = cfg.down && rand() < 0.4;
  return { type: 'interval', notes: [first, first + (down ? -1 : 1) * INTERVALS[name]], answer: name, choices: cfg.set, down };
}

const C_MAJOR = [60, 62, 64, 65, 67, 69, 71, 72];
const ECHO_LEVELS = {
  1: { length: 3, top: 4, leap: 1 }, // C–G, steps
  2: { length: 4, top: 4, leap: 2 }, // steps and thirds
  3: { length: 5, top: 7, leap: 2 }, // a whole octave
  4: { length: 6, top: 7, leap: 4 }, // with leaps
};

/** A short melody to hear and play back. The first note is always shown. */
export function echoMelody(level, rand) {
  const cfg = ECHO_LEVELS[Math.max(1, Math.min(4, level))];
  let degree = pick(rand, level === 1 ? [0, 2, 4] : [0, 2, 4, Math.min(cfg.top, 7)]);
  const notes = [C_MAJOR[degree]];
  while (notes.length < cfg.length) {
    const moves = [];
    for (let d = -cfg.leap; d <= cfg.leap; d++) if (d && degree + d >= 0 && degree + d <= cfg.top) moves.push(d);
    degree += pick(rand, moves);
    notes.push(C_MAJOR[degree]);
  }
  return { notes, range: [60, 72], bpm: level >= 3 ? 84 : 72 };
}

/** Compare what was played with the melody, note by note. */
export function judgeEcho(expected, played) {
  const results = expected.map((midi, i) => ({ midi, played: played[i] ?? null, ok: played[i] === midi }));
  const right = results.filter((r) => r.ok).length;
  return { results, right, total: expected.length, accuracy: expected.length ? right / expected.length : 0 };
}

// ---- sight-reading -----------------------------------------------------------------

const SIGHT_LEVELS = {
  1: { keys: [['C', 60]], span: 5, leap: 1, times: ['4/4'], bars4: ['q q q q', 'q q h', 'h q q', 'h h'], bars3: [], finger: 'all', hand: ['R'] },
  2: { keys: [['C', 60]], span: 5, leap: 2, times: ['4/4', '3/4'], bars4: ['q q q q', 'q q h', 'h q q', 'h h', 'q h q'], bars3: ['q q q', 'h q', 'q h'], finger: 'first', hand: ['R'] },
  3: { keys: [['C', 60], ['G', 67], ['F', 65]], span: 5, leap: 2, times: ['4/4', '3/4'], bars4: ['q q q q', 'q q h', 'e e q h', 'q e e q q', 'h q q'], bars3: ['q q q', 'h q', 'e e q q'], finger: 'first', hand: ['R'] },
  4: { keys: [['C', 48], ['C', 60], ['G', 55]], span: 5, leap: 2, times: ['4/4', '3/4'], bars4: ['q q q q', 'q q h', 'e e q h', 'h q q', 'q e e h'], bars3: ['q q q', 'h q', 'h.'], finger: 'first', hand: ['L', 'R'] },
  5: { keys: [['C', 60], ['G', 55], ['F', 53], ['D', 62]], span: 8, leap: 3, times: ['4/4', '3/4'], bars4: ['q q q q', 'q. e q q', 'e e q h', 'q. e h', 'q e e q q', 'h q q'], bars3: ['q q q', 'q. e q', 'h q', 'e e q q'], finger: 'none', hand: ['R'] },
};
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11, 12];

/**
 * A new short phrase to read at sight. Returns a song that buildScore() accepts.
 * Phrases move mostly by step, stay in one hand position on the lower levels
 * and always end on the keynote.
 */
export function sightPhrase(level, rand, { bars = 4 } = {}) {
  const lv = Math.max(1, Math.min(5, level));
  const cfg = SIGHT_LEVELS[lv];
  const [key, tonic] = pick(rand, cfg.keys);
  const hand = tonic < 60 ? 'L' : cfg.hand.includes('R') ? 'R' : 'L';
  const time = pick(rand, cfg.times);
  const flats = key === 'F';
  const scale = MAJOR_STEPS.slice(0, cfg.span).map((s) => tonic + s);
  const name = (midi) => midiToName(midi, flats);
  const fingerOf = (index) => (cfg.span > 5 ? null : hand === 'R' ? index + 1 : 5 - index);
  const templates = time === '3/4' ? cfg.bars3 : cfg.bars4;
  const lastBar = time === '3/4' ? ['h.'] : pick(rand, [['q', 'q', 'h'], ['h', 'h']]);

  // Rhythm first, so the melody knows how many notes it has to get home in.
  const plan = [];
  for (let bar = 0; bar < bars; bar++) plan.push(bar === bars - 1 ? lastBar : pick(rand, templates).split(' '));
  const total = plan.flat().length;
  let degree = pick(rand, [0, 2, 4].filter((d) => d < cfg.span));
  const tokens = [];
  let index = 0;
  plan.forEach((durations, bar) => {
    for (const d of durations) {
      const remaining = total - 1 - index;
      if (index > 0 && remaining === 0) degree = 0;
      else if (index > 0) {
        const moves = [];
        for (let step = -cfg.leap; step <= cfg.leap; step++) {
          const next = degree + step;
          if (!step || next < 0 || next >= cfg.span) continue;
          if (next > remaining * cfg.leap) continue; // must still be able to reach the keynote
          if (remaining === 1 && next === 0) continue; // arrive on the keynote, do not sit on it
          // steps are three times as likely as leaps
          for (let k = 0; k < (Math.abs(step) === 1 ? 3 : 1); k++) moves.push(step);
        }
        degree = moves.length ? degree + pick(rand, moves) : Math.max(0, degree - 1);
      }
      const finger = fingerOf(degree);
      const showFinger = finger && (cfg.finger === 'all' || (cfg.finger === 'first' && index === 0));
      tokens.push(`${name(scale[degree])}${d}${showFinger ? `@${finger}` : ''}`);
      index++;
    }
    if (bar < bars - 1) tokens.push('|');
  });
  const voice = tokens.join(' ');
  return {
    id: `avista-${lv}`,
    title: { sv: 'A vista', en: 'Sight-reading' },
    level: lv,
    tempo: lv >= 3 ? 76 : 66,
    time,
    key,
    hand,
    [hand === 'R' ? 'rh' : 'lh']: voice,
    lo: scale[0],
    hi: scale.at(-1),
  };
}

// ---- warm-ups ---------------------------------------------------------------------

const WARMUPS = {
  femfinger: [
    { tempo: 76, time: '4/4', key: 'C', rh: 'C4q@1 D4@2 E4@3 F4@4 | G4@5 F4@4 E4@3 D4@2 | C4@1 E4@3 G4@5 E4@3 | C4w@1' },
    { tempo: 76, time: '4/4', key: 'C', lh: 'C3q@5 D3@4 E3@3 F3@2 | G3@1 F3@2 E3@3 D3@4 | C3@5 E3@3 G3@1 E3@3 | C3w@5' },
    {
      tempo: 72,
      time: '4/4',
      key: 'C',
      rh: 'C4q@1 D4@2 E4@3 F4@4 | G4@5 F4@4 E4@3 D4@2 | C4@1 E4@3 G4@5 E4@3 | C4w@1',
      lh: 'C3q@5 D3@4 E3@3 F3@2 | G3@1 F3@2 E3@3 D3@4 | C3@5 E3@3 G3@1 E3@3 | C3w@5',
    },
    {
      tempo: 80,
      time: '4/4',
      key: 'G',
      rh: 'G4e@1 A4@2 B4@3 C5@4 D5@5 C5@4 B4@3 A4@2 | G4e@1 B4@3 D5@5 B4@3 G4h@1 | G4e@1 A4@2 B4@3 C5@4 D5@5 C5@4 B4@3 A4@2 | G4w@1',
      lh: 'G3e@5 A3@4 B3@3 C4@2 D4@1 C4@2 B3@3 A3@4 | G3e@5 B3@3 D4@1 B3@3 G3h@5 | G3e@5 A3@4 B3@3 C4@2 D4@1 C4@2 B3@3 A3@4 | G3w@5',
    },
  ],
  skalor: [
    { tempo: 72, time: '4/4', key: 'C', rh: 'C4q@1 D4@2 E4@3 F4@1 | G4@2 A4@3 B4@4 C5@5 | C5@5 B4@4 A4@3 G4@2 | F4@1 E4@3 D4@2 C4@1' },
    { tempo: 72, time: '4/4', key: 'C', lh: 'C3q@5 D3@4 E3@3 F3@2 | G3@1 A3@3 B3@2 C4@1 | C4@1 B3@2 A3@3 G3@1 | F3@2 E3@3 D3@4 C3@5' },
    { tempo: 72, time: '4/4', key: 'G', rh: 'G4q@1 A4@2 B4@3 C5@1 | D5@2 E5@3 F#5@4 G5@5 | G5@5 F#5@4 E5@3 D5@2 | C5@1 B4@3 A4@2 G4@1' },
    { tempo: 72, time: '4/4', key: 'F', rh: 'F4q@1 G4@2 A4@3 Bb4@4 | C5@1 D5@2 E5@3 F5@4 | F5@4 E5@3 D5@2 C5@1 | Bb4@4 A4@3 G4@2 F4@1' },
    {
      tempo: 66,
      time: '4/4',
      key: 'C',
      rh: 'C4q@1 D4@2 E4@3 F4@1 | G4@2 A4@3 B4@4 C5@5 | C5@5 B4@4 A4@3 G4@2 | F4@1 E4@3 D4@2 C4@1',
      lh: 'C3q@5 D3@4 E3@3 F3@2 | G3@1 A3@3 B3@2 C4@1 | C4@1 B3@2 A3@3 G3@1 | F3@2 E3@3 D3@4 C3@5',
    },
  ],
};

/** A warm-up as a song for buildScore(). */
export function warmup(trainerId, level) {
  const list = WARMUPS[trainerId];
  if (!list) return null;
  const lv = Math.max(1, Math.min(list.length, level));
  return { id: `${trainerId}-${lv}`, level: lv, ...list[lv - 1] };
}

// ---- technique demonstrations ------------------------------------------------------
// The app plays, captions change with the music. These are advice: the app
// cannot see hands, so nothing here is graded.

export const DEMOS = [
  {
    id: 'handstallning',
    title: { sv: 'Rundade fingrar', en: 'Curved fingers' },
    song: { tempo: 60, time: '4/4', key: 'C', rh: 'C4q@1 D4@2 E4@3 F4@4 | G4h@5 rh | G4q@5 F4@4 E4@3 D4@2 | C4w@1' },
    captions: [
      { at: 0, text: { sv: 'Sitt mitt för klaviaturen. Sänk axlarna.', en: 'Sit at the middle of the keyboard. Drop your shoulders.', kid: { sv: 'Sitt mitt framför pianot.', en: 'Sit in front of the middle of the piano.' } } },
      { at: 4, text: { sv: 'Runda fingrarna, som om handen håller en liten boll.', en: 'Curve your fingers, as if the hand holds a small ball.', kid: { sv: 'Låtsas att du håller en liten boll.', en: 'Pretend you are holding a small ball.' } } },
      { at: 8, text: { sv: 'Varje finger har sin egen tangent: tummen på C.', en: 'Each finger has its own key: thumb on C.', kid: { sv: 'Ett finger per tangent. Tummen på C.', en: 'One finger for each key. Thumb on C.' } } },
      { at: 12, text: { sv: 'Låt armens tyngd sjunka ner i tangenten – tryck inte.', en: 'Let the weight of the arm sink into the key – do not push.', kid: { sv: 'Låt fingret falla mjukt.', en: 'Let the finger fall softly.' } } },
    ],
  },
  {
    id: 'legato',
    title: { sv: 'Bind ihop tonerna (legato)', en: 'Join the notes (legato)' },
    song: { tempo: 60, time: '4/4', key: 'C', rh: 'C4h@1 D4@2 | E4h@3 F4@4 | G4h@5 F4@4 | E4w@3' },
    captions: [
      { at: 0, text: { sv: 'Legato betyder bundet: tonerna hänger ihop.', en: 'Legato means joined: the notes connect.', kid: { sv: 'Legato: tonerna håller varandra i handen.', en: 'Legato: the notes hold hands.' } } },
      { at: 4, text: { sv: 'Släpp den gamla tangenten först när nästa ton låter.', en: 'Release the old key only when the next note sounds.', kid: { sv: 'Släpp först när nästa ton låter.', en: 'Let go when the next note sounds.' } } },
      { at: 8, text: { sv: 'Tänk att fingrarna går, de hoppar inte.', en: 'Think of the fingers walking, not jumping.', kid: { sv: 'Fingrarna går, de hoppar inte.', en: 'The fingers walk, they do not jump.' } } },
      { at: 12, text: { sv: 'Lyssna: det ska inte bli någon lucka mellan tonerna.', en: 'Listen: there should be no gap between the notes.', kid: { sv: 'Lyssna: inga luckor.', en: 'Listen: no gaps.' } } },
    ],
  },
  {
    id: 'staccato',
    title: { sv: 'Korta toner (staccato)', en: 'Short notes (staccato)' },
    song: { tempo: 72, time: '4/4', key: 'C', rh: 'C4e@1 re D4e@2 re E4e@3 re F4e@4 re | G4e@5 re F4e@4 re E4e@3 re D4e@2 re | C4e@1 re E4e@3 re G4e@5 re E4e@3 re | C4h@1 rh' },
    captions: [
      { at: 0, text: { sv: 'Staccato betyder kort: tonen studsar.', en: 'Staccato means short: the note bounces.', kid: { sv: 'Staccato: tonen studsar som en boll.', en: 'Staccato: the note bounces like a ball.' } } },
      { at: 4, text: { sv: 'Lyft fingret direkt, men håll handen nära tangenterna.', en: 'Lift the finger at once, but keep the hand close to the keys.', kid: { sv: 'Lyft fingret direkt.', en: 'Lift the finger right away.' } } },
      { at: 8, text: { sv: 'Pulsen är densamma – det är bara tonerna som blir kortare.', en: 'The pulse stays the same – only the notes get shorter.', kid: { sv: 'Samma takt, kortare toner.', en: 'Same beat, shorter notes.' } } },
    ],
  },
  {
    id: 'tumme-under',
    title: { sv: 'Tummen under', en: 'Thumb under' },
    song: { tempo: 56, time: '4/4', key: 'C', rh: 'C4q@1 D4@2 E4@3 F4@1 | G4@2 A4@3 B4@4 C5@5 | C5@5 B4@4 A4@3 G4@2 | F4@1 E4@3 D4@2 C4@1' },
    captions: [
      { at: 0, text: { sv: 'En skala har åtta toner men handen har fem fingrar.', en: 'A scale has eight notes but the hand has five fingers.', kid: { sv: 'Åtta toner, fem fingrar. Hur gör man?', en: 'Eight notes, five fingers. How?' } } },
      { at: 2, text: { sv: 'Medan trean spelar E smyger tummen under handen …', en: 'While finger 3 plays E, the thumb slips under the hand …', kid: { sv: 'Tummen smyger under …', en: 'The thumb sneaks under …' } } },
      { at: 3, text: { sv: '… och landar på F. Handen följer med, armbågen sticker inte ut.', en: '… and lands on F. The hand follows, the elbow stays in.', kid: { sv: '… och landar på F!', en: '… and lands on F!' } } },
      { at: 8, text: { sv: 'På vägen ner: när tummen spelat F kliver trean över till E.', en: 'On the way down: after the thumb plays F, finger 3 steps over to E.', kid: { sv: 'Ner: trean kliver över tummen.', en: 'Down: finger 3 steps over the thumb.' } } },
      { at: 13, text: { sv: 'Öva långsamt så att det inte hörs var bytet sker.', en: 'Practise slowly so the change cannot be heard.', kid: { sv: 'Öva långsamt.', en: 'Practise slowly.' } } },
    ],
  },
  {
    id: 'ackordgrepp',
    title: { sv: 'Ackordgrepp', en: 'Chord shape' },
    song: { tempo: 60, time: '4/4', key: 'C', rh: 'C4q@1 E4@3 G4@5 E4@3 | C4+E4+G4h@135 C4+E4+G4h@135 | C4q@1 F4@3 A4@5 F4@3 | C4+F4+A4h@135 C4+E4+G4h@135' },
    captions: [
      { at: 0, text: { sv: 'Ett treklangsackord: varannan vit tangent, finger 1, 3 och 5.', en: 'A triad: every other white key, fingers 1, 3 and 5.', kid: { sv: 'Ackord: hoppa över en tangent. Finger 1, 3, 5.', en: 'Chord: skip a key. Fingers 1, 3, 5.' } } },
      { at: 4, text: { sv: 'Forma greppet i luften och låt alla tre fingrar landa samtidigt.', en: 'Shape the chord in the air and let all three fingers land together.', kid: { sv: 'Alla tre landar samtidigt.', en: 'All three land together.' } } },
      { at: 8, text: { sv: 'Byte till F: tummen ligger kvar på C, de andra flyttar ett steg.', en: 'Change to F: the thumb stays on C, the others move one step.', kid: { sv: 'Tummen stannar på C. De andra flyttar.', en: 'The thumb stays on C. The others move.' } } },
      { at: 12, text: { sv: 'Håll handleden mjuk. Spänner det, skaka loss och börja om.', en: 'Keep the wrist soft. If it tenses, shake loose and start again.', kid: { sv: 'Mjuk handled. Skaka loss om det spänner.', en: 'Soft wrist. Shake loose if it feels tight.' } } },
    ],
  },
  {
    id: 'tva-hander',
    title: { sv: 'Två händer samtidigt', en: 'Two hands together' },
    song: {
      tempo: 56,
      time: '4/4',
      key: 'C',
      rh: 'C4q@1 D4@2 E4@3 F4@4 | G4h@5 E4@3 | G4q@5 F4@4 E4@3 D4@2 | C4w@1',
      lh: 'C3h@5 E3@3 | G3h@1 E3@3 | C3h@5 G3@1 | C3w@5',
    },
    captions: [
      { at: 0, text: { sv: 'Börja med händerna var för sig tills de kan sin del.', en: 'Start with one hand at a time until each knows its part.', kid: { sv: 'Öva en hand i taget först.', en: 'Practise one hand at a time first.' } } },
      { at: 4, text: { sv: 'Lägg ihop långsamt. Vänster hand spelar långa toner, höger rör sig.', en: 'Put them together slowly. The left hand holds long notes, the right hand moves.', kid: { sv: 'Sen tillsammans – jättelångsamt.', en: 'Then together – very slowly.' } } },
      { at: 8, text: { sv: 'Titta på var händerna spelar samtidigt: där möts de.', en: 'Notice where the hands play at the same time: that is where they meet.', kid: { sv: 'Titta var händerna spelar samtidigt.', en: 'Look where the hands play together.' } } },
      { at: 12, text: { sv: 'Fastnar du? Gå ner i tempo – inte upp i spänning.', en: 'Stuck? Lower the tempo – not your shoulders towards your ears.', kid: { sv: 'Fastnar du? Spela långsammare.', en: 'Stuck? Play slower.' } } },
    ],
  },
];

/** The caption to show at a beat position. */
export function captionAt(demo, beat) {
  let current = null;
  for (const c of demo.captions) if (c.at <= beat + 1e-6) current = c;
  return current;
}

// ---- adaptive suggestions ----------------------------------------------------------

const DAY = 86400000;

/** Share of early/late notes and of hinted notes in the latest song attempts. */
export function recentPlayingStats(attempts, limit = 12) {
  const recent = attempts.filter((a) => a.stats && a.kind !== 'training').slice(-limit);
  let played = 0;
  let offBeat = 0;
  let total = 0;
  let helped = 0;
  for (const a of recent) {
    const s = a.stats;
    if (a.mode === 'tempo') {
      played += s.played || 0;
      offBeat += (s.early || 0) + (s.late || 0);
    } else {
      total += s.total || 0;
      helped += (s.helped || 0) + (s.corrected || 0);
    }
  }
  return { timing: played >= 8 ? offBeat / played : 0, reading: total >= 8 ? helped / total : 0 };
}

/**
 * What is worth training right now, hardest first.
 * @returns {{id:string, level:number, reason:string, detail?:object, score:number}[]}
 * reason: "notes" (specific notes are often missed) · "timing" · "reading" ·
 *         "practice" (latest results were weak) · "levelup" · "new" · "stale" · "keep"
 */
export function suggestTrainers({ progress, attempts = [], course = null, now = Date.now(), place = 'any', limit = TRAINERS.length } = {}) {
  const training = progress?.training || {};
  const cLevel = courseLevel(course, progress?.lessons);
  const weak = hardestPitches(progress?.pitch);
  const playing = recentPlayingStats(attempts);
  const out = [];
  for (const trainer of TRAINERS) {
    if (place !== 'any' && trainer.place !== 'both' && trainer.place !== place) continue;
    const entry = training[trainer.id];
    const state = levelState(trainer, entry, cLevel);
    const mine = attempts.filter((a) => a.activityId === `train:${trainer.id}` || a.activityId?.startsWith(`train:${trainer.id}:`)).slice(-3);
    const avg = mine.length ? mine.reduce((sum, a) => sum + (a.accuracy || 0), 0) / mine.length : null;
    const days = entry?.lastAt ? (now - entry.lastAt) / DAY : null;
    const reasons = [];
    if ((trainer.id === 'noter' || trainer.id === 'tangent') && weak.length) reasons.push(['notes', 2 + 4 * weak[0].rate, { midis: weak.map((w) => w.midi) }]);
    if ((trainer.id === 'puls' || trainer.id === 'rytm') && playing.timing > 0.3) reasons.push(['timing', 2 + 4 * playing.timing]);
    if ((trainer.id === 'avista' || trainer.id === 'noter') && playing.reading > 0.3) reasons.push(['reading', 1.5 + 3 * playing.reading]);
    if (avg != null && avg < 0.75) reasons.push(['practice', 1 + 4 * (1 - avg), { accuracy: avg }]);
    if (entry && trainer.unlock !== 'open' && state.stars[state.current] === 0 && state.current > 1) reasons.push(['levelup', 2.2, { level: state.current }]);
    if (!entry) reasons.push(['new', 2]);
    if (days != null && days >= 3) reasons.push(['stale', 1 + Math.min(days, 10) * 0.25, { days: Math.floor(days) }]);
    if (!reasons.length) reasons.push(['keep', 0.5]);
    reasons.sort((a, b) => b[1] - a[1]);
    const score = reasons.reduce((sum, r, i) => sum + r[1] * (i ? 0.3 : 1), 0);
    out.push({ id: trainer.id, level: state.current, reason: reasons[0][0], detail: reasons[0][2], score });
  }
  return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
}

/**
 * Today's session: up to three short trainers of different kinds. The choice is
 * the same all day (it only changes when a new result changes what is hardest).
 */
export function dailyPlan({ progress, attempts = [], course = null, now = Date.now(), place = 'any', size = 3 } = {}) {
  const ranked = suggestTrainers({ progress, attempts, course, now, place });
  const rand = rng(`${dayKey(now)}:${place}`);
  // Small day-seeded nudge so equal scores do not give the same plan every day.
  const nudged = ranked.map((s) => ({ ...s, score: s.score + rand() * 0.6 })).sort((a, b) => b.score - a.score);
  const plan = [];
  const kinds = new Set();
  for (const s of nudged) {
    const trainer = trainerById(s.id);
    if (kinds.has(trainer.kind) || trainer.kind === 'demo') continue;
    kinds.add(trainer.kind);
    plan.push({ ...s, minutes: trainer.minutes });
    if (plan.length >= size) break;
  }
  return plan;
}
