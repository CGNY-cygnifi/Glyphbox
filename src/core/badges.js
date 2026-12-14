// Badges, XP levels and themed challenges. Rules are data; everything here is
// a pure function of the saved progress and attempts, so it can be recomputed
// at any time (after a sync, a restore or an import) and always gives the same answer.
import { dailyStreak } from './habits.js';

// ---- badges --------------------------------------------------------------------------

/**
 * rule.type:
 *   attempts   finished or saved attempts            stars      stars earned in total
 *   perfect    activities with three stars           streak     best daily streak (days)
 *   minutes    practice time in minutes              songs      different songs played
 *   genres     different genres played               twohands   two-star results with both hands
 *   tempo      three-star results in tempo mode      training   training sessions done
 *   trainers   different trainers tried              lessons    lessons completed
 *   challenge  challenge grades reached              gold       challenges finished with the top grade
 * Titles and descriptions live in the translations: badge.<id> and badge.<id>.d
 */
export const BADGES = [
  { id: 'forsta-tonen', icon: 'music', rule: { type: 'attempts', n: 1 } },
  { id: 'tio-pass', icon: 'target', rule: { type: 'attempts', n: 10 } },
  { id: 'femtio-pass', icon: 'target', rule: { type: 'attempts', n: 50 } },
  { id: 'forsta-stjarnan', icon: 'starOn', rule: { type: 'stars', n: 1 } },
  { id: 'stjarnsamlare', icon: 'starOn', rule: { type: 'stars', n: 25 } },
  { id: 'stjarnhimmel', icon: 'sparkles', rule: { type: 'stars', n: 100 } },
  { id: 'tre-av-tre', icon: 'check', rule: { type: 'perfect', n: 1 } },
  { id: 'fem-perfekta', icon: 'check', rule: { type: 'perfect', n: 5 } },
  { id: 'svit-3', icon: 'flame', rule: { type: 'streak', n: 3 } },
  { id: 'svit-7', icon: 'flame', rule: { type: 'streak', n: 7 } },
  { id: 'svit-30', icon: 'flame', rule: { type: 'streak', n: 30 } },
  { id: 'en-timme', icon: 'clock', rule: { type: 'minutes', n: 60 } },
  { id: 'fem-timmar', icon: 'clock', rule: { type: 'minutes', n: 300 } },
  { id: 'upptackare', icon: 'search', rule: { type: 'songs', n: 5 } },
  { id: 'repertoar', icon: 'book', rule: { type: 'songs', n: 15 } },
  { id: 'genreresan', icon: 'flag', rule: { type: 'genres', n: 4 } },
  { id: 'bada-hander', icon: 'hand', rule: { type: 'twohands', n: 1 } },
  { id: 'i-takt', icon: 'metronome', rule: { type: 'tempo', n: 1 } },
  { id: 'tranad', icon: 'target', rule: { type: 'training', n: 10 } },
  { id: 'allsidig', icon: 'sliders', rule: { type: 'trainers', n: 5 } },
  { id: 'forsta-lektionen', icon: 'book', rule: { type: 'lessons', n: 1 } },
  { id: 'tio-lektioner', icon: 'book', rule: { type: 'lessons', n: 10 } },
  { id: 'utmanare', icon: 'trophy', rule: { type: 'challenge', n: 1 } },
  { id: 'guldjakt', icon: 'trophy', rule: { type: 'gold', n: 1 } },
];

const count = (iterable) => new Set(iterable).size;

/**
 * Current value for a rule.
 * @param {{progress:object, attempts?:object[], habit?:object, now?:number, genreOf?:(songId:string)=>string|undefined}} ctx
 */
export function ruleValue(rule, { progress, attempts = [], habit = {}, now = Date.now(), genreOf = () => undefined }) {
  const acts = Object.entries(progress?.activities || {});
  switch (rule.type) {
    case 'attempts':
      return attempts.length;
    case 'stars':
      return attempts.reduce((sum, a) => sum + (a.stars || 0), 0);
    case 'perfect':
      return acts.filter(([, a]) => (a.bestStars || 0) >= 3).length;
    case 'streak':
      // rest days are honoured, the practice goal too
      return dailyStreak(progress?.days, habit, now).best;
    case 'minutes':
      return Math.floor(Object.values(progress?.days || {}).reduce((sum, d) => sum + (d.sec || 0), 0) / 60);
    case 'songs':
      return count(attempts.filter((a) => a.songId).map((a) => a.songId));
    case 'genres':
      return count(attempts.filter((a) => a.songId).map((a) => genreOf(a.songId)).filter(Boolean));
    case 'twohands':
      return attempts.filter((a) => a.songId && a.hands === 'both' && a.arrangement && a.arrangement !== 'melody' && (a.stars || 0) >= 2).length;
    case 'tempo':
      return attempts.filter((a) => a.mode === 'tempo' && (a.rate || 1) >= 0.99 && (a.stars || 0) >= 3).length;
    case 'training':
      return attempts.filter((a) => a.kind === 'training').length;
    case 'trainers':
      return count(attempts.filter((a) => a.kind === 'training').map((a) => String(a.activityId).split(':')[1]));
    case 'lessons':
      return Object.values(progress?.lessons || {}).filter((l) => l.done).length;
    case 'challenge':
      return Object.values(progress?.challenges || {}).reduce((sum, c) => sum + Object.keys(c.grades || {}).length, 0);
    case 'gold':
      return Object.values(progress?.challenges || {}).filter((c) => c.top).length;
    default:
      return 0;
  }
}

/** Every badge with its progress: [{ id, icon, value, goal, earned, at }]. */
export function evaluateBadges(ctx) {
  return BADGES.map((badge) => {
    const value = ruleValue(badge.rule, ctx);
    const at = ctx.progress?.badges?.[badge.id] || null;
    return { id: badge.id, icon: badge.icon, value: Math.min(value, badge.rule.n), goal: badge.rule.n, earned: Boolean(at) || value >= badge.rule.n, at };
  });
}

/** Ids of badges whose rule is met but that are not saved in progress.badges yet. */
export function newBadges(ctx) {
  return evaluateBadges(ctx)
    .filter((b) => b.earned && !b.at)
    .map((b) => b.id);
}

// ---- XP levels -------------------------------------------------------------------------

/** XP needed to go from a level to the next: 60, 90, 120 … */
const xpStep = (level) => 60 + 30 * (level - 1);

/** { level, into, span, total } – "into" of "span" XP towards the next level. */
export function xpLevel(xp = 0) {
  let level = 1;
  let floor = 0;
  while (xp >= floor + xpStep(level)) {
    floor += xpStep(level);
    level++;
  }
  return { level, into: xp - floor, span: xpStep(level), total: xp };
}

/** Rewards for child profiles: one sticker per level. */
export const STICKERS = ['🎵', '🐣', '🦊', '🐸', '🦉', '🚀', '🌈', '🦄', '🐳', '🎩', '🐉', '👑', '🌟', '🪐', '🏆'];

export function stickersFor(xp = 0) {
  const { level } = xpLevel(xp);
  return STICKERS.map((sticker, i) => ({ sticker, level: i + 1, earned: i + 1 <= level }));
}

// ---- challenges ------------------------------------------------------------------------
//
// A challenge (content/<pack>/challenges.json):
//   { id, title, description, icon, window: { from: "12-01", to: "01-06" },
//     songs: [songId, ...],
//     grades: [{ id: "brons", count: "any" | "hands" | "tempo", need: 4 }, ...] }
// window dates are "MM-DD" (returns every year, may cross New Year) or "YYYY-MM-DD" (once).
// A grade counts the best stars per song, earned while the challenge is open:
//   any    any arrangement and mode
//   hands  arrangements with a left-hand part (anything but "melody")
//   tempo  tempo mode at full speed

const pad = (n) => String(n).padStart(2, '0');
const endOfDay = (y, m, d) => new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
const startOfDay = (y, m, d) => new Date(y, m - 1, d, 0, 0, 0, 0).getTime();

/**
 * When is the challenge open? Returns the period that is open now, or else the next one.
 * @returns {{state:'active'|'upcoming'|'past', from:number, to:number, season:string, daysLeft:number, startsIn:number}}
 */
export function challengeWindow(challenge, now = Date.now()) {
  const w = challenge.window || {};
  const parse = (text) => String(text || '').split('-').map(Number);
  const day = 86400000;
  let from;
  let to;
  if (String(w.from).length > 5) {
    const [fy, fm, fd] = parse(w.from);
    const [ty, tm, td] = parse(w.to);
    from = startOfDay(fy, fm, fd);
    to = endOfDay(ty, tm, td);
  } else {
    const [fm, fd] = parse(w.from);
    const [tm, td] = parse(w.to);
    const wraps = tm < fm || (tm === fm && td < fd);
    const year = new Date(now).getFullYear();
    // candidates: the period that started last year, this year's, next year's
    for (const y of [year - 1, year, year + 1]) {
      from = startOfDay(y, fm, fd);
      to = endOfDay(wraps ? y + 1 : y, tm, td);
      if (now <= to) break;
    }
  }
  const state = now < from ? 'upcoming' : now > to ? 'past' : 'active';
  const start = new Date(from);
  return {
    state,
    from,
    to,
    season: `${start.getFullYear()}-${pad(start.getMonth() + 1)}`,
    daysLeft: state === 'active' ? Math.max(0, Math.ceil((to - now) / day)) : 0,
    startsIn: state === 'upcoming' ? Math.ceil((from - now) / day) : 0,
  };
}

const COUNTS = {
  any: () => true,
  hands: (a) => Boolean(a.arrangement) && a.arrangement !== 'melody' && a.hands !== 'R' && a.hands !== 'L',
  tempo: (a) => a.mode === 'tempo' && (a.rate || 1) >= 0.99,
};

/**
 * Where a student stands in a challenge, from the attempts made while it is open.
 * @returns {{season:string, state:string, songs:{id:string, plays:number, any:number, hands:number, tempo:number}[],
 *   grades:{id:string, count:string, need:number, have:number, reached:boolean}[], grade:string|null, next:object|null, stars:number, maxStars:number}}
 */
export function challengeProgress(challenge, attempts = [], now = Date.now()) {
  const win = challengeWindow(challenge, now);
  const songs = (challenge.songs || []).map((id) => ({ id, plays: 0, any: 0, hands: 0, tempo: 0 }));
  const byId = new Map(songs.map((s) => [s.id, s]));
  for (const a of attempts) {
    const song = byId.get(a.songId);
    if (!song || a.at < win.from || a.at > win.to || a.finished === false) continue;
    if (String(a.activityId || '').includes('#')) continue; // a section, not the whole song
    song.plays++;
    for (const [kind, test] of Object.entries(COUNTS)) if (test(a)) song[kind] = Math.max(song[kind], a.stars || 0);
  }
  const sum = (kind) => songs.reduce((total, s) => total + s[kind], 0);
  const grades = (challenge.grades || []).map((g) => {
    const have = sum(g.count in COUNTS ? g.count : 'any');
    return { id: g.id, count: g.count || 'any', need: g.need, have: Math.min(have, g.need), reached: have >= g.need };
  });
  // Grades are a ladder: a higher grade needs the ones before it.
  let grade = null;
  let next = null;
  for (const g of grades) {
    if (g.reached && !next) grade = g.id;
    else if (!next) next = g;
  }
  return { season: win.season, state: win.state, window: win, songs, grades, grade, next, stars: sum('any'), maxStars: songs.length * 3 };
}

/**
 * Fold the current standing into progress.challenges[id]:
 *   { season, grade, stars, at, grades: { "<season>:<gradeId>": timestamp }, top: boolean }
 * Returns { entry, reached: [gradeId, ...] } where reached lists grades that are new.
 */
export function updateChallengeEntry(entry, challenge, standing, now = Date.now()) {
  const next = { season: standing.season, grade: null, stars: 0, at: now, top: false, ...entry, grades: { ...(entry?.grades || {}) } };
  const reached = [];
  let ladder = true;
  for (const g of standing.grades) {
    ladder = ladder && g.reached;
    if (!ladder) break;
    const key = `${standing.season}:${g.id}`;
    if (!next.grades[key]) {
      next.grades[key] = now;
      reached.push(g.id);
    }
  }
  next.season = standing.season;
  next.grade = standing.grade;
  next.stars = standing.stars;
  if (reached.length) next.at = now;
  const last = (challenge.grades || []).at(-1);
  next.top = next.top || Boolean(last && standing.grade === last.id);
  return { entry: next, reached };
}

/** Challenges sorted: open ones first (ending soonest), then upcoming, each with its window. */
export function sortChallenges(challenges, now = Date.now()) {
  return challenges
    .map((challenge) => ({ challenge, window: challengeWindow(challenge, now) }))
    .sort((a, b) => {
      const rank = (x) => (x.window.state === 'active' ? 0 : 1);
      return rank(a) - rank(b) || (a.window.state === 'active' ? a.window.to - b.window.to : a.window.from - b.window.from);
    });
}
