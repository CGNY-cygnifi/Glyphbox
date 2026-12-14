// Local-first persistence: profiles, progress and practice attempts.
// Works without an account. Everything for one profile lives under its own keys,
// so profiles never mix and can be exported, restored or deleted one at a time.
// Attempts carry a stable id; adding the same attempt twice changes nothing.
import { uuid as randomId } from './uuid.js';

export const SCHEMA = 1;

/** In-memory key-value store (tests, private mode fallback). */
export class MemoryKV {
  constructor() {
    this.map = new Map();
  }
  get(key) {
    return this.map.has(key) ? JSON.parse(this.map.get(key)) : null;
  }
  set(key, value) {
    this.map.set(key, JSON.stringify(value));
  }
  remove(key) {
    this.map.delete(key);
  }
}

/** localStorage-backed store. Falls back to memory when storage is unavailable. */
export class LocalKV {
  constructor(storage, prefix = 'tonfall:') {
    this.storage = storage;
    this.prefix = prefix;
    this.fallback = new MemoryKV();
    this.broken = false;
  }
  get(key) {
    if (this.broken) return this.fallback.get(key);
    try {
      const raw = this.storage.getItem(this.prefix + key);
      return raw == null ? null : JSON.parse(raw);
    } catch {
      return this.fallback.get(key);
    }
  }
  set(key, value) {
    this.fallback.set(key, value);
    if (this.broken) return;
    try {
      this.storage.setItem(this.prefix + key, JSON.stringify(value));
    } catch {
      this.broken = true; // quota or blocked storage: keep working in memory
    }
  }
  remove(key) {
    this.fallback.remove(key);
    try {
      this.storage.removeItem(this.prefix + key);
    } catch {
      /* ignore */
    }
  }
}

const pad = (n) => String(n).padStart(2, '0');
/** Local calendar day of a timestamp, "YYYY-MM-DD". */
export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function defaultSettings() {
  return {
    lang: 'sv',
    noteNames: 'intl', // intl | sv | solfege
    labels: 'keys', // none | keys | notes | both
    theme: 'aurora',
    contrast: false,
    noteSize: 1,
    reduceMotion: false,
    view: 'fall', // fall | staff | both
    mode: 'wait', // wait | tempo | listen
    hands: 'both',
    window: 'normal',
    countIn: true,
    metronome: false,
    otherHand: true,
    accompaniment: false,
    fingering: true,
    hints: true,
    follow: true, // the sheet scrolls along with the music
    input: 'auto', // auto | midi | mic | touch
    midiDevice: '',
    keyboardSize: 'auto',
    micBacking: false, // with the microphone on: also play the app's own parts (headphones)
    // mic: the detector already timestamps the onset; 30 ms is an estimate for the
    // rest of the chain, not measured on real devices (see docs/MIC.md)
    latencyMs: { midi: 0, touch: 0, keys: 0, mic: 30 },
    volumes: { piano: 0.9, backing: 0.7, acc: 0.5, click: 0.6 },
    habit: { mode: 'daily', goalMin: 5, daysPerWeek: 4, restDays: [], reminderDays: [], reminderTime: '17:00' },
  };
}

export function defaultProgress() {
  return {
    schema: SCHEMA,
    activities: {}, // activityId -> { plays, bestStars, bestAccuracy, lastAt, sec }
    lessons: {}, // lessonId -> { step, done, stars, at }
    favorites: [],
    recents: [],
    days: {}, // "YYYY-MM-DD" -> { sec, attempts, stars }
    xp: 0,
    badges: {}, // badgeId -> timestamp
    pitch: {}, // midi -> [ok, bad]
    training: {}, // trainerId -> { level, best, plays }
    challenges: {},
    certificates: {},
    suggestions: [],
    resume: null, // { route, label, at }
  };
}

/** XP earned by one attempt. */
export function xpFor(attempt) {
  return 5 + (attempt.stars || 0) * 5 + Math.round(Math.min(attempt.durationSec || 0, 600) / 30);
}

/** Fold one new attempt into the aggregated progress. */
export function applyAttempt(progress, attempt) {
  const act = (progress.activities[attempt.activityId] ||= { plays: 0, bestStars: 0, bestAccuracy: 0, lastAt: 0, sec: 0 });
  act.plays++;
  act.bestStars = Math.max(act.bestStars, attempt.stars || 0);
  act.bestAccuracy = Math.max(act.bestAccuracy, attempt.accuracy || 0);
  act.lastAt = Math.max(act.lastAt, attempt.at);
  act.sec += attempt.durationSec || 0;
  const day = (progress.days[dayKey(attempt.at)] ||= { sec: 0, attempts: 0, stars: 0 });
  day.sec += attempt.durationSec || 0;
  day.attempts++;
  day.stars += attempt.stars || 0;
  progress.xp += xpFor(attempt);
  for (const [midi, [ok, bad]] of Object.entries(attempt.pitches || {})) {
    const p = (progress.pitch[midi] ||= [0, 0]);
    p[0] += ok;
    p[1] += bad;
  }
  if (attempt.songId) {
    progress.recents = [attempt.songId, ...progress.recents.filter((id) => id !== attempt.songId)].slice(0, 12);
  }
}

export class Store {
  /**
   * @param {{get:Function,set:Function,remove:Function}} kv
   * @param {{now?:() => number, uuid?:() => string}} [deps]
   */
  constructor(kv, { now = () => Date.now(), uuid = () => randomId() } = {}) {
    this.kv = kv;
    this.now = now;
    this.uuid = uuid;
    this.meta = kv.get('meta') || { schema: SCHEMA, profiles: [], active: null };
  }

  _saveMeta() {
    this.kv.set('meta', this.meta);
  }

  // ---- profiles -----------------------------------------------------------

  listProfiles() {
    return this.meta.profiles.map((id) => this.kv.get(`profile:${id}`)).filter(Boolean);
  }

  get activeId() {
    return this.meta.active;
  }

  setActive(id) {
    if (!this.meta.profiles.includes(id)) throw new Error('Unknown profile');
    this.meta.active = id;
    this._saveMeta();
  }

  createProfile({ name = '', kind = 'adult', color = 0, lang = 'sv' } = {}) {
    const id = this.uuid();
    const profile = {
      id,
      name,
      kind,
      color,
      createdAt: this.now(),
      onboarding: { done: false, experience: '', goal: '', instrument: '', input: '' },
      settings: { ...defaultSettings(), lang },
      guardian: { maxLevel: 0, hidden: [], genres: [] },
      sync: { url: '', id: '', token: '', lastAt: 0 },
    };
    this.kv.set(`profile:${id}`, profile);
    this.kv.set(`progress:${id}`, defaultProgress());
    this.kv.set(`attempts:${id}`, []);
    this.meta.profiles.push(id);
    if (!this.meta.active) this.meta.active = id;
    this._saveMeta();
    return profile;
  }

  getProfile(id = this.activeId) {
    const profile = this.kv.get(`profile:${id}`);
    if (!profile) return null;
    // Fill in settings added by newer versions.
    const defaults = defaultSettings();
    profile.settings = {
      ...defaults,
      ...profile.settings,
      latencyMs: { ...defaults.latencyMs, ...profile.settings?.latencyMs },
      volumes: { ...defaults.volumes, ...profile.settings?.volumes },
      habit: { ...defaults.habit, ...profile.settings?.habit },
    };
    profile.guardian = { maxLevel: 0, hidden: [], genres: [], ...profile.guardian };
    profile.sync = { url: '', id: '', token: '', lastAt: 0, ...profile.sync };
    return profile;
  }

  saveProfile(profile) {
    this.kv.set(`profile:${profile.id}`, profile);
  }

  /** Remove one profile and everything stored for it. Other profiles are untouched. */
  deleteProfile(id) {
    for (const key of ['profile', 'progress', 'attempts', 'imports']) this.kv.remove(`${key}:${id}`);
    this.meta.profiles = this.meta.profiles.filter((p) => p !== id);
    if (this.meta.active === id) this.meta.active = this.meta.profiles[0] || null;
    this._saveMeta();
  }

  /** Clear progress and history but keep the profile and its settings. */
  resetProfile(id) {
    this.kv.set(`progress:${id}`, defaultProgress());
    this.kv.set(`attempts:${id}`, []);
  }

  // ---- progress -----------------------------------------------------------

  getProgress(id = this.activeId) {
    return { ...defaultProgress(), ...(this.kv.get(`progress:${id}`) || {}) };
  }

  /** Load, mutate through `fn`, save. Returns the updated progress. */
  updateProgress(id, fn) {
    const progress = this.getProgress(id);
    fn(progress);
    this.kv.set(`progress:${id}`, progress);
    return progress;
  }

  // ---- attempts -----------------------------------------------------------

  getAttempts(id = this.activeId) {
    return this.kv.get(`attempts:${id}`) || [];
  }

  /** Create an attempt record with a new stable id (not yet stored). */
  newAttempt(fields) {
    return { id: this.uuid(), at: this.now(), stars: 0, accuracy: 0, durationSec: 0, ...fields };
  }

  /**
   * Store attempts. Attempts whose id is already known are ignored, so local
   * saves, imports and repeated syncs never count the same attempt twice.
   * @returns {number} how many attempts were new
   */
  addAttempts(id, attempts) {
    const list = this.getAttempts(id);
    const known = new Set(list.map((a) => a.id));
    const fresh = [];
    for (const a of attempts) {
      if (!a || !a.id || known.has(a.id)) continue;
      known.add(a.id);
      fresh.push(a);
    }
    if (!fresh.length) return 0;
    list.push(...fresh);
    list.sort((a, b) => a.at - b.at);
    this.kv.set(`attempts:${id}`, list);
    this.updateProgress(id, (progress) => {
      for (const a of fresh.sort((x, y) => x.at - y.at)) applyAttempt(progress, a);
    });
    return fresh.length;
  }

  addAttempt(id, attempt) {
    return this.addAttempts(id, [attempt]) === 1;
  }

  // ---- imported songs -----------------------------------------------------

  getImports(id = this.activeId) {
    return this.kv.get(`imports:${id}`) || [];
  }

  saveImport(id, song) {
    const list = this.getImports(id).filter((s) => s.id !== song.id);
    list.push(song);
    this.kv.set(`imports:${id}`, list);
  }

  removeImport(id, songId) {
    this.kv.set(`imports:${id}`, this.getImports(id).filter((s) => s.id !== songId));
  }

  // ---- export / restore ---------------------------------------------------

  exportProfile(id) {
    return {
      format: 'tonfall-profile',
      schema: SCHEMA,
      exportedAt: this.now(),
      // The sync token is a secret: it never leaves the device in an export.
      profile: ((p) => p && { ...p, sync: { ...p.sync, token: '' } })(this.getProfile(id)),
      progress: this.getProgress(id),
      attempts: this.getAttempts(id),
      imports: this.getImports(id),
    };
  }

  /**
   * Restore an exported profile. If a profile with the same id exists, its
   * attempts are merged (by id) instead of duplicated; otherwise it is created.
   * @returns {string} the profile id
   */
  importProfile(bundle) {
    if (!bundle || bundle.format !== 'tonfall-profile' || !bundle.profile?.id) throw new Error('Not a Tonfall profile export');
    const id = bundle.profile.id;
    if (this.meta.profiles.includes(id)) {
      this.addAttempts(id, bundle.attempts || []);
      for (const song of bundle.imports || []) this.saveImport(id, song);
      return id;
    }
    this.kv.set(`profile:${id}`, bundle.profile);
    this.kv.set(`progress:${id}`, { ...defaultProgress(), ...bundle.progress });
    this.kv.set(`attempts:${id}`, bundle.attempts || []);
    this.kv.set(`imports:${id}`, bundle.imports || []);
    this.meta.profiles.push(id);
    if (!this.meta.active) this.meta.active = id;
    this._saveMeta();
    return id;
  }
}
