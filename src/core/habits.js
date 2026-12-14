// Practice habits: streaks, goals, rest days, calendar and reminder times.
// Pure logic over progress.days ("YYYY-MM-DD" -> { sec, attempts, stars }) and
// settings.habit; "now" is always passed in so everything can be tested.
//
// The rules, in words (the app shows the same text to the student):
//   • A day counts when the practice time that day reaches the goal (goalMin).
//   • Daily mode: the streak is the number of counted days in a row. Today is
//     still open – a day that is not finished never breaks the streak.
//     Rest days (chosen weekdays) are skipped: they neither add to nor break it,
//     and practising on a rest day still counts.
//   • Weekly mode: a week (Monday–Sunday) counts when at least daysPerWeek days
//     in it count. The streak is the number of counted weeks in a row; the
//     current week is open until Sunday.
// Weekdays are numbered as in JavaScript: 0 = Sunday … 6 = Saturday.
import { dayKey } from './storage.js';

export const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first

export function normalizeHabit(habit = {}) {
  const num = (value, fallback, lo, hi) => (Number.isFinite(Number(value)) ? Math.max(lo, Math.min(hi, Math.round(Number(value)))) : fallback);
  const days = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((d) => d >= 0 && d <= 6))];
  return {
    mode: habit.mode === 'weekly' ? 'weekly' : 'daily',
    goalMin: num(habit.goalMin, 5, 1, 120),
    daysPerWeek: num(habit.daysPerWeek, 4, 1, 7),
    restDays: days(habit.restDays),
    reminderDays: days(habit.reminderDays),
    reminderTime: /^\d{1,2}:\d{2}$/.test(habit.reminderTime || '') ? habit.reminderTime : '17:00',
  };
}

// ---- dates (local calendar days) ---------------------------------------------------

export function keyToDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon: safe from daylight-saving shifts
}

export function addDays(key, n) {
  const date = keyToDate(key);
  date.setDate(date.getDate() + n);
  return dayKey(date.getTime());
}

export const weekdayOf = (key) => keyToDate(key).getDay();

/** Monday of the week a day belongs to. */
export const weekStart = (key) => addDays(key, -((weekdayOf(key) + 6) % 7));

// ---- one day -------------------------------------------------------------------------

const secOf = (days, key) => days?.[key]?.sec || 0;

/** Did the practice on this day reach the goal? */
export function dayMet(days, key, habit) {
  return secOf(days, key) >= normalizeHabit(habit).goalMin * 60;
}

/**
 * State of one day for the calendar:
 * "met" · "partial" (practised, under the goal) · "rest" · "missed" · "open" (today, not there yet) · "future" · "none" (before the first practice)
 */
export function dayState(days, key, habit, todayKey, firstKey = null) {
  const h = normalizeHabit(habit);
  if (key > todayKey) return 'future';
  if (dayMet(days, key, h)) return 'met';
  if (secOf(days, key) > 0 || days?.[key]?.attempts) return key === todayKey ? 'open' : 'partial';
  if (key === todayKey) return h.mode === 'daily' && h.restDays.includes(weekdayOf(key)) ? 'rest' : 'open';
  if (firstKey && key < firstKey) return 'none';
  if (h.mode === 'daily' && h.restDays.includes(weekdayOf(key))) return 'rest';
  return h.mode === 'daily' ? 'missed' : 'none';
}

const firstDay = (days) => Object.keys(days || {}).sort()[0] || null;

// ---- streaks ---------------------------------------------------------------------------

export function dailyStreak(days, habit, now = Date.now()) {
  const h = normalizeHabit(habit);
  const today = dayKey(now);
  const first = firstDay(days);
  const isRest = (key) => h.restDays.includes(weekdayOf(key));
  const todayMet = dayMet(days, today, h);
  let current = todayMet ? 1 : 0;
  if (first) {
    for (let key = addDays(today, -1); key >= first; key = addDays(key, -1)) {
      if (dayMet(days, key, h)) current++;
      else if (!isRest(key)) break;
    }
  }
  let best = 0;
  let run = 0;
  if (first) {
    for (let key = first; key <= today; key = addDays(key, 1)) {
      if (dayMet(days, key, h)) run++;
      else if (key !== today && !isRest(key)) run = 0;
      best = Math.max(best, run);
    }
  }
  return {
    mode: 'daily',
    unit: 'days',
    current,
    best: Math.max(best, current),
    todayMet,
    restToday: isRest(today),
    // The streak is alive but today's practice is still missing.
    atRisk: current > 0 && !todayMet && !isRest(today),
  };
}

function weekMetDays(days, monday, h, upTo) {
  let met = 0;
  for (let i = 0; i < 7; i++) {
    const key = addDays(monday, i);
    if (key <= upTo && dayMet(days, key, h)) met++;
  }
  return met;
}

export function weeklyStreak(days, habit, now = Date.now()) {
  const h = normalizeHabit(habit);
  const today = dayKey(now);
  const first = firstDay(days);
  const thisMonday = weekStart(today);
  const thisWeekMet = weekMetDays(days, thisMonday, h, today);
  const weekDone = thisWeekMet >= h.daysPerWeek;
  let current = weekDone ? 1 : 0;
  let best = 0;
  if (first) {
    const firstMonday = weekStart(first);
    for (let monday = addDays(thisMonday, -7); monday >= firstMonday; monday = addDays(monday, -7)) {
      if (weekMetDays(days, monday, h, today) >= h.daysPerWeek) current++;
      else break;
    }
    let run = 0;
    for (let monday = firstMonday; monday <= thisMonday; monday = addDays(monday, 7)) {
      if (weekMetDays(days, monday, h, today) >= h.daysPerWeek) run++;
      else if (monday !== thisMonday) run = 0;
      best = Math.max(best, run);
    }
  }
  const daysLeft = 7 - ((weekdayOf(today) + 6) % 7) - (dayMet(days, today, h) ? 1 : 0);
  return {
    mode: 'weekly',
    unit: 'weeks',
    current,
    best: Math.max(best, current),
    todayMet: dayMet(days, today, h),
    weekMet: thisWeekMet,
    weekGoal: h.daysPerWeek,
    weekDone,
    // Not enough days left this week to reach the goal unless today counts too.
    atRisk: current > 0 && !weekDone && h.daysPerWeek - thisWeekMet >= daysLeft,
  };
}

/** The streak for the chosen mode. */
export function streak(days, habit, now = Date.now()) {
  return normalizeHabit(habit).mode === 'weekly' ? weeklyStreak(days, habit, now) : dailyStreak(days, habit, now);
}

// ---- today, week, month ------------------------------------------------------------------

export function todayProgress(days, habit, now = Date.now()) {
  const h = normalizeHabit(habit);
  const sec = secOf(days, dayKey(now));
  const goalSec = h.goalMin * 60;
  return { sec, goalSec, share: Math.min(1, sec / goalSec), met: sec >= goalSec, leftSec: Math.max(0, goalSec - sec) };
}

/** Monday–Sunday of the current week. */
export function weekOverview(days, habit, now = Date.now()) {
  const h = normalizeHabit(habit);
  const today = dayKey(now);
  const monday = weekStart(today);
  const first = firstDay(days) || today; // nothing practised yet: nothing is missed either
  const cells = [];
  let sec = 0;
  let met = 0;
  for (let i = 0; i < 7; i++) {
    const key = addDays(monday, i);
    const state = dayState(days, key, h, today, first);
    if (state === 'met') met++;
    sec += secOf(days, key);
    cells.push({ key, weekday: weekdayOf(key), state, sec: secOf(days, key), isToday: key === today });
  }
  const goalDays = h.mode === 'weekly' ? h.daysPerWeek : 7 - h.restDays.length;
  return { cells, sec, met, goalDays, goalSec: goalDays * h.goalMin * 60 };
}

/**
 * One month as rows of seven cells (Monday first); null pads the first and last week.
 * @param {number} month 0–11
 */
export function monthCalendar(days, habit, year, month, now = Date.now()) {
  const h = normalizeHabit(habit);
  const today = dayKey(now);
  const first = firstDay(days) || today; // nothing practised yet: nothing is missed either
  const count = new Date(year, month + 1, 0).getDate();
  const weeks = [];
  let row = new Array((new Date(year, month, 1).getDay() + 6) % 7).fill(null);
  let metDays = 0;
  let sec = 0;
  for (let d = 1; d <= count; d++) {
    const key = dayKey(new Date(year, month, d, 12).getTime());
    const state = dayState(days, key, h, today, first);
    if (state === 'met') metDays++;
    sec += secOf(days, key);
    row.push({ key, day: d, weekday: weekdayOf(key), state, sec: secOf(days, key), isToday: key === today });
    if (row.length === 7) {
      weeks.push(row);
      row = [];
    }
  }
  if (row.length) {
    while (row.length < 7) row.push(null);
    weeks.push(row);
  }
  return { year, month, weeks, metDays, sec };
}

/** Practice time for the latest n days, oldest first. */
export function practiceSeries(days, now = Date.now(), n = 14) {
  const today = dayKey(now);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const key = addDays(today, -i);
    out.push({ key, weekday: weekdayOf(key), sec: secOf(days, key), attempts: days?.[key]?.attempts || 0 });
  }
  return out;
}

export function totals(days) {
  const out = { sec: 0, days: 0, attempts: 0, stars: 0 };
  for (const d of Object.values(days || {})) {
    out.sec += d.sec || 0;
    out.attempts += d.attempts || 0;
    out.stars += d.stars || 0;
    if ((d.sec || 0) > 0 || d.attempts) out.days++;
  }
  return out;
}

/** The rules that apply to these settings, as translation keys with parameters. */
export function habitRules(habit) {
  const h = normalizeHabit(habit);
  const rules = [{ key: 'rule.goal', params: { min: h.goalMin } }];
  if (h.mode === 'daily') {
    rules.push({ key: 'rule.daily' });
    rules.push(h.restDays.length ? { key: 'rule.rest', days: WEEK.filter((d) => h.restDays.includes(d)) } : { key: 'rule.norest' });
    rules.push({ key: 'rule.today' });
  } else {
    rules.push({ key: 'rule.weekly', params: { n: h.daysPerWeek } });
    rules.push({ key: 'rule.week.open' });
  }
  rules.push({ key: 'rule.counts' });
  return rules;
}

// ---- reminders -----------------------------------------------------------------------------

function reminderMoment(habit, key) {
  const [hh, mm] = habit.reminderTime.split(':').map(Number);
  const date = keyToDate(key);
  date.setHours(hh, mm, 0, 0);
  return date.getTime();
}

/**
 * Should a reminder be shown now? Yes when today is a reminder day, the time
 * has passed, today's goal is not reached and no reminder was shown today.
 * @param {string|null} lastShownKey day key of the latest reminder
 */
export function reminderDue(habit, days, now = Date.now(), lastShownKey = null) {
  const h = normalizeHabit(habit);
  const today = dayKey(now);
  if (!h.reminderDays.includes(weekdayOf(today))) return false;
  if (lastShownKey === today) return false;
  if (dayMet(days, today, h)) return false;
  return now >= reminderMoment(h, today);
}

/** Timestamp of the next reminder after now, or null when reminders are off. */
export function nextReminderAt(habit, now = Date.now()) {
  const h = normalizeHabit(habit);
  if (!h.reminderDays.length) return null;
  const today = dayKey(now);
  for (let i = 0; i <= 7; i++) {
    const key = addDays(today, i);
    if (!h.reminderDays.includes(weekdayOf(key))) continue;
    const at = reminderMoment(h, key);
    if (at > now) return at;
  }
  return null;
}
