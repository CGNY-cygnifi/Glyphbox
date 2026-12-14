// Course logic. Pure functions over course.json and a profile's progress:
// what is unlocked, what is missing, where to continue, how a placement test
// maps to a starting point. No DOM, no storage – the views call these.
//
// Format reference: docs/LESSONS.md.
import { buildScore, barRange, timeInfo, availableArrangements } from './score.js';
import { parseVoice, parseChordTrack, checkBars, parseDuration } from './notation.js';
import { parseChord, parsePitch } from './theory.js';

export const STEP_TYPES = ['explain', 'demo', 'exercise', 'apply', 'perform', 'quiz'];
/** Steps where music is played (by the app or by the student). */
export const PLAY_STEPS = ['demo', 'exercise', 'apply', 'perform'];
/** Player mode used when a step does not say otherwise. */
export const DEFAULT_MODE = { demo: 'listen', exercise: 'wait', apply: 'tempo', perform: 'wait' };
export const ART_KINDS = ['keys', 'hand', 'staff', 'posture', 'beats'];
export const PLACEMENT_SKILLS = ['keys', 'reading', 'rhythm', 'phrase', 'chord'];

// ---- index ---------------------------------------------------------------------

/**
 * Look-up tables for a course.
 * `order` lists every lesson id in teaching order: tracks as listed, their
 * units as listed, then units that belong to no track.
 */
export function indexCourse(course) {
  const tracks = new Map((course.tracks || []).map((t) => [t.id, t]));
  const units = new Map((course.units || []).map((u) => [u.id, u]));
  const lessons = new Map();
  const unitOfLesson = new Map();
  const trackOfUnit = new Map();
  const order = [];
  const seen = new Set();
  const addUnit = (unit) => {
    if (!unit || seen.has(unit.id)) return;
    seen.add(unit.id);
    for (const lesson of unit.lessons || []) {
      lessons.set(lesson.id, lesson);
      unitOfLesson.set(lesson.id, unit.id);
      order.push(lesson.id);
    }
  };
  for (const track of tracks.values()) {
    for (const unitId of track.units || []) {
      if (!trackOfUnit.has(unitId)) trackOfUnit.set(unitId, track.id);
      addUnit(units.get(unitId));
    }
  }
  for (const unit of units.values()) addUnit(unit);

  const index = {
    course,
    tracks,
    units,
    lessons,
    order,
    track: (id) => tracks.get(id) || null,
    unit: (id) => units.get(id) || null,
    lesson: (id) => lessons.get(id) || null,
    unitOf: (lessonId) => units.get(unitOfLesson.get(lessonId)) || null,
    /** Track of a unit id or a lesson id. */
    trackOf: (id) => tracks.get(trackOfUnit.get(units.has(id) ? id : unitOfLesson.get(id))) || null,
    /** Lessons of a unit or a track, in order. */
    lessonsOf(id) {
      if (units.has(id)) return units.get(id).lessons || [];
      const track = tracks.get(id);
      if (!track) return [];
      return (track.units || []).flatMap((unitId) => units.get(unitId)?.lessons || []);
    },
    /** The lesson before this one in the same unit, or null. */
    previous(lessonId) {
      const list = index.unitOf(lessonId)?.lessons || [];
      const i = list.findIndex((l) => l.id === lessonId);
      return i > 0 ? list[i - 1] : null;
    },
    /** The lesson after this one in teaching order, or null. */
    next(lessonId) {
      const i = order.indexOf(lessonId);
      return i >= 0 && i < order.length - 1 ? lessons.get(order[i + 1]) : null;
    },
  };
  return index;
}

// ---- progress helpers ----------------------------------------------------------

/** A checkpoint lesson ends with a performance and can give up to three stars. */
export const isCheckpoint = (lesson) => (lesson.steps || []).some((s) => s.type === 'perform');
export const maxStars = (lesson) => (isCheckpoint(lesson) ? 3 : 0);

const entry = (progress, id) => progress?.lessons?.[id] || null;
export const isDone = (progress, id) => Boolean(entry(progress, id)?.done);
/** Lessons a placement test let the student skip: open, but without stars. */
export const isSkipped = (progress, id) => Boolean(progress?.placement?.skipped?.includes(id));
const earned = (progress, id) => entry(progress, id)?.stars || 0;
/** Stars counted towards requirements: skipped lessons are waived in full. */
const countedStars = (index, progress, id) => {
  const lesson = index.lesson(id);
  if (!lesson) return 0;
  if (isDone(progress, id)) return earned(progress, id);
  return isSkipped(progress, id) ? maxStars(lesson) : 0;
};
const passed = (progress, id) => isDone(progress, id) || isSkipped(progress, id);

// ---- requirements --------------------------------------------------------------

/**
 * Check one requirement:
 *   { lesson, stars? }  the lesson is done (with at least `stars` stars)
 *   { unit }            every lesson of the unit is done
 *   { unit, stars }     at least `stars` stars collected in the unit
 *   { track } / { track, stars }   the same for a whole track
 *   { stars }           at least `stars` stars in the whole course
 * @returns {{ok:boolean, kind:'lesson'|'unit'|'track'|'course', id:string|null, stars:number, have:number, total?:number, done?:number}}
 */
export function checkRequirement(index, progress, req) {
  const need = req.stars || 0;
  if (req.lesson) {
    const have = countedStars(index, progress, req.lesson);
    const ok = isSkipped(progress, req.lesson) || (isDone(progress, req.lesson) && have >= need);
    return { ok, kind: 'lesson', id: req.lesson, stars: need, have };
  }
  const kind = req.unit ? 'unit' : req.track ? 'track' : 'course';
  const id = req.unit || req.track || null;
  const list = kind === 'course' ? index.order.map((l) => index.lesson(l)) : index.lessonsOf(id);
  const have = list.reduce((sum, l) => sum + countedStars(index, progress, l.id), 0);
  const done = list.filter((l) => passed(progress, l.id)).length;
  const ok = need ? have >= need : list.length > 0 && done === list.length;
  return { ok, kind, id, stars: need, have, done, total: list.length };
}

/**
 * Requirements that apply to a lesson, a unit or a track, own ones first.
 * A lesson without `requires` needs the lesson before it in the same unit.
 */
export function requirementsOf(index, id) {
  const lesson = index.lesson(id);
  if (lesson) {
    const unit = index.unitOf(id);
    const previous = index.previous(id);
    const own = lesson.requires || (previous ? [{ lesson: previous.id }] : []);
    return [...own, ...(unit ? requirementsOf(index, unit.id) : [])];
  }
  const unit = index.unit(id);
  if (unit) return [...(unit.requires || []), ...(index.trackOf(id)?.requires || [])];
  return index.track(id)?.requires || [];
}

/** Requirements that are not met yet (empty = unlocked). */
export function missingFor(index, progress, id) {
  const out = [];
  const seen = new Set();
  for (const req of requirementsOf(index, id)) {
    const key = JSON.stringify(req);
    if (seen.has(key)) continue;
    seen.add(key);
    const r = checkRequirement(index, progress, req);
    if (!r.ok) out.push(r);
  }
  return out;
}

// ---- state ---------------------------------------------------------------------

/**
 * @returns {{id:string, status:'locked'|'open'|'started'|'skipped'|'done', stars:number, maxStars:number, step:number, checkpoint:boolean, missing:object[]}}
 */
export function lessonState(index, progress, id) {
  const lesson = index.lesson(id);
  const e = entry(progress, id);
  const base = { id, stars: e?.stars || 0, maxStars: lesson ? maxStars(lesson) : 0, step: e?.step || 0, checkpoint: lesson ? isCheckpoint(lesson) : false, missing: [] };
  if (e?.done) return { ...base, status: 'done' };
  if (isSkipped(progress, id)) return { ...base, status: 'skipped' };
  const missing = missingFor(index, progress, id);
  if (missing.length) return { ...base, status: 'locked', missing };
  return { ...base, status: e ? 'started' : 'open' };
}

function groupState(index, progress, id, lessons) {
  const states = lessons.map((l) => lessonState(index, progress, l.id));
  const done = states.filter((s) => s.status === 'done').length;
  const skipped = states.filter((s) => s.status === 'skipped').length;
  const missing = missingFor(index, progress, id);
  const total = lessons.length;
  // A track or unit is complete when nothing is left to do and every
  // checkpoint has really been performed (a placement test cannot do that).
  const complete = total > 0 && done + skipped === total && states.every((s) => !s.checkpoint || s.status === 'done');
  return {
    id,
    total,
    done,
    skipped,
    stars: states.reduce((sum, s) => sum + (s.status === 'done' ? s.stars : 0), 0),
    maxStars: states.reduce((sum, s) => sum + s.maxStars, 0),
    missing,
    complete,
    status: complete ? 'done' : missing.length && !done ? 'locked' : 'open',
  };
}

export const unitState = (index, progress, id) => groupState(index, progress, id, index.lessonsOf(id));
export const trackState = (index, progress, id) => groupState(index, progress, id, index.lessonsOf(id));

/**
 * Where to continue: the lesson the student was in the middle of, else the
 * first open lesson (in the given track first, then anywhere).
 * @returns {string|null} lesson id
 */
export function nextLesson(index, progress, trackId) {
  const inTrack = trackId ? index.lessonsOf(trackId).map((l) => l.id) : [];
  const lists = [inTrack, index.order];
  for (const list of lists) {
    const states = list.map((id) => lessonState(index, progress, id));
    const started = states.filter((s) => s.status === 'started').sort((a, b) => (entry(progress, b.id)?.at || 0) - (entry(progress, a.id)?.at || 0))[0];
    if (started) return started.id;
    const open = states.find((s) => s.status === 'open');
    if (open) return open.id;
  }
  // everything done: offer the checkpoints that are only skipped, then nothing
  return index.order.find((id) => lessonState(index, progress, id).status === 'skipped') || null;
}

// ---- writing progress ----------------------------------------------------------

/** Remember which step the student is on (resume where you left off). */
export function saveStep(progress, lessonId, step, now = Date.now()) {
  progress.lessons ||= {};
  const e = (progress.lessons[lessonId] ||= { step: 0, done: false, stars: 0, at: now });
  e.step = step;
  e.at = now;
  return e;
}

/**
 * Mark a lesson as finished. Keeps the best star count, awards the track
 * certificate when the track becomes complete.
 * @returns {{first:boolean, improved:boolean, unlocked:string[], trackDone:string|null}}
 */
export function completeLesson(index, progress, lessonId, stars = 0, now = Date.now()) {
  const lockedBefore = index.order.filter((id) => lessonState(index, progress, id).status === 'locked');
  progress.lessons ||= {};
  const e = (progress.lessons[lessonId] ||= { step: 0, done: false, stars: 0, at: now });
  const first = !e.done;
  const lesson = index.lesson(lessonId);
  stars = Math.max(0, Math.min(stars || 0, lesson ? maxStars(lesson) : 3)); // only checkpoints give stars
  const improved = stars > (e.stars || 0);
  e.done = true;
  e.stars = Math.max(e.stars || 0, stars);
  e.step = 0;
  e.at = now;

  let trackDone = null;
  const track = index.trackOf(lessonId);
  if (track) {
    const state = trackState(index, progress, track.id);
    if (state.complete) {
      progress.certificates ||= {};
      const before = progress.certificates[track.id];
      if (!before) trackDone = track.id;
      progress.certificates[track.id] = { at: before?.at || now, stars: state.stars, lessons: state.total };
    }
  }
  const unlocked = lockedBefore.filter((id) => lessonState(index, progress, id).status !== 'locked');
  return { first, improved, unlocked, trackDone };
}

// ---- music of a step -----------------------------------------------------------

const asLookup = (songs) => (typeof songs === 'function' ? songs : (id) => (songs instanceof Map ? songs.get(id) : (songs || []).find((s) => s.id === id)) || null);

/**
 * Turn the `music` of a step into a playable score.
 *   { song, arrangement?, bars?, tempo? }                    a piece from the catalogue
 *   { rh?, lh?, chords?, tempo?, time?, key?, pickup?, arrangement?, bars? }   written inline (TFN)
 * Extra parts the app plays for the student: `backing` (TFN) and
 * `backingSong` (the melody of a catalogue song).
 * @returns {{score:object, range:{from:number,to:number,fromBar:number,toBar:number}|null, song:object|null}}
 */
export function buildStepScore(music, songs) {
  const getSong = asLookup(songs);
  if (!music) throw new Error('Step has no music');
  const inline = Boolean(music.rh || music.lh);
  let source = null;
  let song;
  let arrangement = music.arrangement;
  if (!inline) {
    source = getSong(music.song);
    if (!source) throw new Error(`Unknown song "${music.song}"`);
    song = music.tempo ? { ...source, tempo: music.tempo } : source;
    if (arrangement && !availableArrangements(source).includes(arrangement)) throw new Error(`"${music.song}" has no arrangement "${arrangement}"`);
    arrangement ||= availableArrangements(source)[0];
  } else {
    song = { id: 'inline', tempo: music.tempo || 88, time: music.time || '4/4', key: music.key || 'C', pickup: music.pickup || 0, rh: music.rh || '', lh: music.lh || '', chords: music.chords || '' };
    arrangement ||= 'original';
  }
  const score = buildScore(song, { arrangement });
  const extra = [];
  if (music.backing) extra.push(...parseVoice(music.backing, { hand: 'R' }).notes);
  if (music.backingSong) {
    const b = getSong(music.backingSong);
    if (!b) throw new Error(`Unknown song "${music.backingSong}"`);
    extra.push(...parseVoice(b.rh, { hand: 'R' }).notes);
  }
  if (extra.length) score.backing = [...score.backing, ...extra.map((n) => ({ ...n, velocity: 0.55 }))].sort((a, b) => a.start - b.start || a.midi - b.midi);
  const range = music.bars ? barRange(score, music.bars[0], music.bars[1]) : null;
  return { score, range, song: source };
}

/** Notes the student plays in a step (inside its bar range and hand). */
export function studentNotes(step, songs) {
  const { score, range } = buildStepScore(step.music, songs);
  return score.notes.filter((n) => (!range || (n.start >= range.from - 1e-6 && n.start < range.to - 1e-6)) && (!step.hands || step.hands === 'both' || n.hand === step.hands));
}

/** True when all pitches fit the two octaves of the computer keyboard at once. */
export function fitsComputerKeyboard(notes) {
  if (!notes.length) return true;
  for (let base = 24; base <= 96; base += 12) if (notes.every((n) => n.midi >= base && n.midi <= base + 17)) return true;
  return false;
}

// ---- placement test ------------------------------------------------------------

/**
 * Map placement scores (0..1 per skill) to a level and a starting lesson.
 * Rules are data in course.placement.rules: [{ level, need: {skill: min}, skip: [unitIds] }];
 * they are tried in order and evaluation stops at the first rule that is not met.
 * @returns {{level:number, startLesson:string|null, skipped:string[]}}
 */
export function evaluatePlacement(course, scores = {}) {
  const index = indexCourse(course);
  let level = 1;
  const skipped = [];
  for (const rule of course.placement?.rules || []) {
    const ok = Object.entries(rule.need || {}).every(([skill, min]) => (scores[skill] || 0) >= min - 1e-9);
    if (!ok) break;
    level = Math.max(level, rule.level || level);
    for (const unitId of rule.skip || []) for (const l of index.lessonsOf(unitId)) if (!skipped.includes(l.id)) skipped.push(l.id);
  }
  const startLesson = index.order.find((id) => !skipped.includes(id)) || index.order[0] || null;
  return { level: Math.max(1, Math.min(5, level)), startLesson, skipped };
}

// ---- validation ----------------------------------------------------------------

const both = (value) => Boolean(value && typeof value === 'object' && value.sv && value.en);

/**
 * Check a course for mistakes a contributor can make. Returns a list of
 * readable problems (empty = fine). Used by tests/course.test.mjs.
 */
export function validateCourse(course, songs) {
  const getSong = asLookup(songs);
  const problems = [];
  const bad = (where, what) => problems.push(`${where}: ${what}`);
  const index = indexCourse(course);
  const idOk = (id) => typeof id === 'string' && /^[a-z0-9-]+$/.test(id);

  const ids = new Set();
  const unique = (id, where) => {
    if (!idOk(id)) bad(where, `invalid id "${id}"`);
    if (ids.has(id)) bad(where, `id "${id}" is used twice`);
    ids.add(id);
  };

  if (!Array.isArray(course.units) || !course.units.length) bad('course', 'no units');
  for (const track of course.tracks || []) {
    unique(track.id, `track ${track.id}`);
    if (!both(track.title)) bad(`track ${track.id}`, 'title needs sv and en');
    if (!track.units?.length) bad(`track ${track.id}`, 'no units');
    for (const unitId of track.units || []) if (!index.unit(unitId)) bad(`track ${track.id}`, `unknown unit "${unitId}"`);
  }
  const inTracks = (course.tracks || []).flatMap((t) => t.units || []);
  for (const unit of course.units || []) {
    unique(unit.id, `unit ${unit.id}`);
    if (!both(unit.title)) bad(`unit ${unit.id}`, 'title needs sv and en');
    if (!unit.lessons?.length) bad(`unit ${unit.id}`, 'no lessons');
    if (course.tracks && inTracks.filter((id) => id === unit.id).length !== 1) bad(`unit ${unit.id}`, 'must belong to exactly one track');
  }

  const checkReqs = (where, list, selfId) => {
    if (list == null) return;
    if (!Array.isArray(list)) return bad(where, 'requires must be a list');
    for (const req of list) {
      const keys = ['lesson', 'unit', 'track'].filter((k) => req[k]);
      if (keys.length > 1) bad(where, 'a requirement names one of lesson, unit or track');
      if (!keys.length && !req.stars) bad(where, 'empty requirement');
      if (req.lesson && !index.lesson(req.lesson)) bad(where, `requires unknown lesson "${req.lesson}"`);
      if (req.unit && !index.unit(req.unit)) bad(where, `requires unknown unit "${req.unit}"`);
      if (req.track && !index.track(req.track)) bad(where, `requires unknown track "${req.track}"`);
      if (req.lesson === selfId || req.unit === selfId || req.track === selfId) bad(where, 'requires itself');
      if (req.stars != null && !(Number.isInteger(req.stars) && req.stars > 0)) bad(where, 'stars must be a positive whole number');
      if (req.lesson && req.stars > maxStars(index.lesson(req.lesson) || { steps: [] })) bad(where, `asks for more stars than "${req.lesson}" can give`);
      if (req.stars && !req.lesson) {
        // stars that can be earned before this point: everything in scope except what is being unlocked
        const scope = req.unit || req.track ? index.lessonsOf(req.unit || req.track) : index.order.map((id) => index.lesson(id));
        const own = new Set(index.lesson(selfId) ? [selfId] : index.lessonsOf(selfId).map((l) => l.id));
        const reachable = scope.filter((l) => !own.has(l.id)).reduce((sum, l) => sum + maxStars(l), 0);
        if (req.stars > reachable) bad(where, `asks for ${req.stars} stars but only ${reachable} can be earned`);
      }
    }
  };
  for (const track of course.tracks || []) checkReqs(`track ${track.id}`, track.requires, track.id);
  for (const unit of course.units || []) checkReqs(`unit ${unit.id}`, unit.requires, unit.id);

  const checkArt = (where, art) => {
    if (!art) return;
    if (!ART_KINDS.includes(art.kind)) return bad(where, `unknown art kind "${art.kind}"`);
    const pitches = [art.from, art.to, ...(art.mark || []), ...(art.markL || []), ...(art.kind === 'staff' ? (art.notes || []).flat() : [])];
    for (const p of pitches) {
      if (p == null || typeof p === 'number') continue;
      try {
        parsePitch(p);
      } catch {
        bad(where, `invalid pitch "${p}" in art`);
      }
    }
    if (art.kind === 'staff' && !art.notes?.length) bad(where, 'staff art needs notes');
    if (art.kind === 'beats') {
      try {
        const total = (art.pattern || []).reduce((sum, token) => sum + parseDuration(String(token).replace(/^r/, '')), 0);
        const bar = timeInfo(art.time || '4/4').beatsPerBar;
        if (!total || Math.abs(total / bar - Math.round(total / bar)) > 1e-6) bad(where, `beats art does not fill whole bars (${total} beats)`);
      } catch (err) {
        bad(where, err.message);
      }
    }
    if (art.caption && !both(art.caption)) bad(where, 'art caption needs sv and en');
  };

  const checkMusic = (where, step) => {
    const music = step.music;
    if (!music) return bad(where, 'needs music');
    const inline = Boolean(music.rh || music.lh);
    if (!inline && !music.song) return bad(where, 'music needs a song or inline rh/lh');
    try {
      if (inline) {
        const time = timeInfo(music.time || '4/4');
        const pickup = music.pickup || 0;
        const lengths = [];
        for (const hand of ['rh', 'lh', 'backing']) {
          if (!music[hand]) continue;
          const voice = parseVoice(music[hand]);
          for (const p of checkBars(voice, time.beatsPerBar, pickup)) bad(where, `${hand}: ${p}`);
          const body = voice.length - pickup;
          if (Math.abs(body / time.beatsPerBar - Math.round(body / time.beatsPerBar)) > 1e-6) bad(where, `${hand}: last bar is not full (${voice.length} beats)`);
          lengths.push(voice.length);
        }
        if (music.chords) {
          const track = parseChordTrack(music.chords);
          for (const c of track.chords) if (!parseChord(c.symbol)) bad(where, `unknown chord ${c.symbol}`);
          lengths.push(track.length);
        }
        if (lengths.some((l) => Math.abs(l - lengths[0]) > 1e-6)) bad(where, `parts have different lengths (${lengths.join(', ')} beats)`);
      }
      const { score, range } = buildStepScore(music, getSong);
      const notes = score.notes.filter((n) => !range || (n.start >= range.from - 1e-6 && n.start < range.to - 1e-6));
      if (step.type !== 'demo' && !notes.length) bad(where, 'nothing to play');
      if (music.bars) {
        const [from, to] = music.bars;
        const last = score.bars - 1 + score.firstBarNumber;
        if (!(from >= score.firstBarNumber && to >= from && to <= last)) bad(where, `bars ${from}–${to} are outside the piece (${score.firstBarNumber}–${last})`);
      }
      if (step.hands && step.hands !== 'both' && !score.notes.some((n) => n.hand === step.hands)) bad(where, `no notes for hand ${step.hands}`);
      for (const c of step.captions || []) {
        if (!both(c.text)) bad(where, 'caption needs sv and en');
        if (!(c.at >= 0 && c.at < score.length)) bad(where, `caption at beat ${c.at} is outside the music`);
      }
      if (music.backingSong) {
        const b = getSong(music.backingSong);
        const len = parseVoice(b.rh).length;
        if (Math.abs(len - score.length) > timeInfo(b.time).beatsPerBar) bad(where, `backing song is ${len} beats, the part is ${score.length}`);
      }
    } catch (err) {
      bad(where, err.message);
    }
  };

  for (const lessonId of index.order) {
    const lesson = index.lesson(lessonId);
    const where = `lesson ${lessonId}`;
    unique(lessonId, where);
    if (!both(lesson.title)) bad(where, 'title needs sv and en');
    if (!both(lesson.goal)) bad(where, 'goal needs sv and en');
    checkReqs(where, lesson.requires, lessonId);
    for (const more of lesson.more || []) if (!getSong(more.song || more)) bad(where, `"more" points to unknown song "${more.song || more}"`);
    if (!lesson.steps?.length) {
      bad(where, 'no steps');
      continue;
    }
    lesson.steps.forEach((step, i) => {
      const at = `${where} step ${i + 1} (${step.type})`;
      if (!STEP_TYPES.includes(step.type)) return bad(at, 'unknown step type');
      if (step.title && !both(step.title)) bad(at, 'title needs sv and en');
      if (step.text && !both(step.text)) bad(at, 'text needs sv and en');
      if (step.text?.kid && !both(step.text.kid)) bad(at, 'kid text needs sv and en');
      if (step.tip && !both(step.tip)) bad(at, 'tip needs sv and en');
      if (step.type === 'explain' && !step.text) bad(at, 'needs text');
      if (step.mode && !['listen', 'wait', 'tempo'].includes(step.mode)) bad(at, `unknown mode "${step.mode}"`);
      if (step.view && !['fall', 'both', 'staff'].includes(step.view)) bad(at, `unknown view "${step.view}"`);
      if (step.hands && !['L', 'R', 'both'].includes(step.hands)) bad(at, `unknown hands "${step.hands}"`);
      checkArt(at, step.art);
      if (step.type === 'quiz') {
        if (!both(step.question)) bad(at, 'question needs sv and en');
        if (!Array.isArray(step.options) || step.options.length < 2) bad(at, 'needs at least two options');
        for (const o of step.options || []) if (typeof o !== 'string' && !both(o)) bad(at, 'options need sv and en');
        if (!(Number.isInteger(step.answer) && step.answer >= 0 && step.answer < (step.options || []).length)) bad(at, 'answer must be the index of an option');
        if (step.why && !both(step.why)) bad(at, 'why needs sv and en');
      }
      if (PLAY_STEPS.includes(step.type)) checkMusic(at, step);
      if (step.type === 'perform' && step.pass != null && !(step.pass >= 1 && step.pass <= 3)) bad(at, 'pass must be 1–3');
      if (step.type === 'perform' && (step.mode || DEFAULT_MODE.perform) === 'listen') bad(at, 'a performance cannot be in listen mode');
    });
  }

  // nothing may wait for itself, directly or through other requirements
  const lessonDeps = (id) => {
    const out = new Set();
    for (const req of requirementsOf(index, id)) {
      if (req.stars && !req.lesson) continue; // star sums do not need every lesson
      const list = req.lesson ? [req.lesson] : index.lessonsOf(req.unit || req.track).map((l) => l.id);
      for (const dep of list) if (index.lesson(dep)) out.add(dep);
    }
    return out;
  };
  const colour = new Map();
  const visit = (id) => {
    if (colour.get(id) === 2) return false;
    if (colour.get(id) === 1) return true;
    colour.set(id, 1);
    for (const dep of lessonDeps(id)) {
      if (visit(dep)) {
        bad(`lesson ${id}`, `requirements form a loop through "${dep}"`);
        break;
      }
    }
    colour.set(id, 2);
    return false;
  };
  for (const id of index.order) visit(id);

  if (index.order.length && lessonState(index, { lessons: {} }, index.order[0]).status === 'locked') bad('course', 'the very first lesson is locked for a new student');

  for (const rule of course.placement?.rules || []) {
    for (const skill of Object.keys(rule.need || {})) if (!PLACEMENT_SKILLS.includes(skill)) bad('placement', `unknown skill "${skill}"`);
    for (const unitId of rule.skip || []) if (!index.unit(unitId)) bad('placement', `unknown unit "${unitId}"`);
    if (!(rule.level >= 1 && rule.level <= 5)) bad('placement', 'level must be 1–5');
  }
  return problems;
}
