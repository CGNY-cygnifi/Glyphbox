// Route #/framsteg: practice time, streak and calendar, goals and reminders,
// skills, course progress, badges, certificates and history.
import { app } from '../app.js';
import { h, icon, fill, loadCss, stars } from './dom.js';
import { t, tx, getLang } from '../i18n.js';
import { streakText, tn } from './habit-strings.js';
import { toast } from './toast.js';
import { label as noteLabel, octaveOf } from '../core/theory.js';
import { dayKey } from '../core/storage.js';
import * as H from '../core/habits.js';
import { evaluateBadges, xpLevel, stickersFor, sortChallenges, challengeProgress } from '../core/badges.js';
import { TRAINERS, levelState, courseLevel, hardestPitches } from '../core/training.js';
import { listCertificates, exportCertificate, listCertifiers, attestCertificate } from '../core/certificates.js';
import { notificationState, askNotificationPermission, showNotification } from '../core/reminders.js';
import { badgeContext } from '../extras.js';
import { drawMilestone, drawCertificate, shareDialog, download } from './share.js';
import { songStars } from './home.js'; // also brings the names of the skills (skill.*)

loadCss('src/ui/progress.css');

const STATE = { met: '✓', partial: '◐', rest: '–', missed: '·', open: '○', future: '', none: '' };
const fullName = (midi) => `${noteLabel(midi, app.settings.noteNames)}${octaveOf(midi)}`;
const fmt = (options) => new Intl.DateTimeFormat(getLang(), options);
const weekdayName = (day, width = 'short') => fmt({ weekday: width }).format(new Date(2024, 0, 7 + day)); // 7 Jan 2024 was a Sunday
const dateText = (ts, options = { day: 'numeric', month: 'long', year: 'numeric' }) => fmt(options).format(new Date(ts));

function timeText(sec) {
  const min = Math.round(sec / 60);
  if (sec > 0 && min < 1) return t('time.under');
  if (min < 60) return t('time.m', { m: min });
  return t('time.hm', { h: Math.floor(min / 60), m: min % 60 });
}

/** What an attempt was, in words. */
function attemptTitle(a) {
  const id = String(a.activityId || '');
  if (a.songId) {
    const song = app.song(a.songId);
    const part = id.includes('#') ? ` · ${t('hist.section')}` : '';
    return `${song ? tx(song.title) : a.songId}${a.arrangement ? ` · ${t(`arr.${a.arrangement}`)}` : ''}${part}`;
  }
  if (id.startsWith('train:')) {
    const trainer = id.split(':')[1];
    return `${t(`tr.${trainer}`)}${a.level ? ` · ${t('common.level')} ${a.level}` : ''}`;
  }
  for (const unit of app.content.course?.units || []) {
    const lesson = (unit.lessons || []).find((l) => id.split(/[:#]/).includes(l.id));
    if (lesson) return tx(lesson.title) || lesson.id;
  }
  return id;
}

export default function mount(view) {
  const page = h('div', { class: 'page progress-page' });
  const now = () => Date.now();
  let month = { y: new Date().getFullYear(), m: new Date().getMonth() };
  let showAllHistory = false;

  const setHabit = (patch, fid) => {
    app.setSettings({ habit: { ...H.normalizeHabit(app.settings.habit), ...patch } });
    draw(fid);
  };
  const toggleDay = (list, day) => (list.includes(day) ? list.filter((d) => d !== day) : [...list, day]);

  // ---- sections -------------------------------------------------------------------

  const tiles = (progress, habit) => {
    const run = H.streak(progress.days, habit, now());
    const today = H.todayProgress(progress.days, habit, now());
    const all = H.totals(progress.days);
    const acts = Object.values(progress.activities);
    const starSum = acts.reduce((sum, a) => sum + (a.bestStars || 0), 0);
    const perfect = acts.filter((a) => a.bestStars >= 3).length;
    const xp = xpLevel(progress.xp);
    const status = run.todayMet ? t('hab.today.met') : run.restToday ? t('hab.today.rest') : run.atRisk ? t('hab.today.risk') : run.current ? t('hab.today.open') : t('hab.today.start');
    const tile = (cls, ic, value, label, extra) => h('div', { class: `card tile ${cls}` }, h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, icon(ic, 22)), h('strong', {}, value), h('span', { class: 'muted small' }, label), extra || null);
    return h(
      'section',
      { class: 'tiles', 'aria-label': t('pr.summary') },
      tile(
        `streak${run.current ? ' alive' : ''}`,
        'flame',
        streakText(run),
        `${run.todayMet ? '✓ ' : run.atRisk ? '! ' : ''}${status}`,
        run.current >= 2
          ? h(
              'button',
              {
                type: 'button',
                class: 'btn small ghost',
                onclick: () =>
                  shareDialog(
                    drawMilestone({ kicker: t('hab.streak'), big: String(run.current), title: streakText(run), detail: t('share.streak.detail'), name: app.profile.name, date: dateText(now()), accent: '#ff9a8b' }),
                    { label: streakText(run), filename: `tonfall-${run.unit === 'weeks' ? 'veckor' : 'dagar'}-${run.current}.png`, text: `${streakText(run)} – Tonfall` },
                  ),
              },
              icon('share', 14),
              t('share.share'),
            )
          : null,
      ),
      tile(
        'today',
        'target',
        `${timeText(today.sec)} / ${timeText(today.goalSec)}`,
        today.met ? `✓ ${t('pr.today.met')}` : t('pr.today'),
        h('div', { class: 'meter', role: 'img', 'aria-label': t('tr.today.aria', { min: Math.round(today.sec / 60), goal: Math.round(today.goalSec / 60) }) }, h('i', { style: { width: `${Math.round(today.share * 100)}%` } })),
      ),
      tile('time', 'clock', timeText(all.sec), tn('pr.total', all.days)),
      tile('stars', 'starOn', String(starSum), t('pr.stars', { n: perfect })),
      tile(
        'xp',
        'sparkles',
        t('xp.level', { n: xp.level }),
        t('xp.next', { n: xp.span - xp.into }),
        h('div', { class: 'meter', role: 'img', 'aria-label': `${xp.into} / ${xp.span} XP` }, h('i', { style: { width: `${Math.round((100 * xp.into) / xp.span)}%` } })),
      ),
    );
  };

  const stickerShelf = (progress) =>
    h(
      'section',
      { class: 'card' },
      h('h2', {}, t('kid.stickers')),
      h('p', { class: 'muted' }, t('kid.stickers.sub')),
      h(
        'ul',
        { class: 'stickers' },
        stickersFor(progress.xp).map((s) =>
          h('li', { class: s.earned ? 'earned' : 'locked', 'aria-label': s.earned ? t('kid.sticker.have', { n: s.level }) : t('kid.sticker.locked', { n: s.level }) }, h('span', { 'aria-hidden': 'true' }, s.earned ? s.sticker : '?'), h('small', {}, t('xp.level', { n: s.level }))),
        ),
      ),
    );

  const calendar = (progress, habit) => {
    const cal = H.monthCalendar(progress.days, habit, month.y, month.m, now());
    const title = fmt({ month: 'long', year: 'numeric' }).format(new Date(month.y, month.m, 1));
    const step = (delta) => {
      const d = new Date(month.y, month.m + delta, 1);
      month = { y: d.getFullYear(), m: d.getMonth() };
      draw(delta < 0 ? 'cal-prev' : 'cal-next');
    };
    const atCurrent = month.y === new Date().getFullYear() && month.m === new Date().getMonth();
    const cellLabel = (c) => `${fmt({ day: 'numeric', month: 'long' }).format(H.keyToDate(c.key))}: ${c.sec ? timeText(c.sec) : t('cal.none')}${c.state === 'met' ? `, ${t('cal.met')}` : c.state === 'rest' ? `, ${t('cal.rest')}` : c.state === 'partial' ? `, ${t('cal.partial')}` : c.state === 'open' ? `, ${t('cal.open')}` : ''}`;
    return h(
      'div',
      { class: 'calendar' },
      h(
        'div',
        { class: 'row between' },
        h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('cal.prev'), dataset: { fid: 'cal-prev' }, onclick: () => step(-1) }, icon('back', 16)),
        h('strong', { class: 'cal-title', 'aria-live': 'polite' }, title),
        h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('cal.next'), dataset: { fid: 'cal-next' }, disabled: atCurrent, onclick: () => step(1) }, icon('next', 16)),
      ),
      h(
        'table',
        { class: 'cal-table' },
        h('caption', { class: 'sr-only' }, title),
        h('thead', {}, h('tr', {}, H.WEEK.map((d) => h('th', { scope: 'col', abbr: weekdayName(d, 'long') }, weekdayName(d))))),
        h(
          'tbody',
          {},
          cal.weeks.map((row) =>
            h(
              'tr',
              {},
              row.map((c) =>
                c
                  ? h('td', { class: `day ${c.state}${c.isToday ? ' today' : ''}`, 'aria-label': cellLabel(c), title: cellLabel(c) }, h('span', { class: 'num', 'aria-hidden': 'true' }, String(c.day)), h('span', { class: 'sym', 'aria-hidden': 'true' }, STATE[c.state]))
                  : h('td', { class: 'pad' }),
              ),
            ),
          ),
        ),
      ),
      h(
        'ul',
        { class: 'cal-legend small muted' },
        [['met', 'cal.met'], ['partial', 'cal.partial'], ['open', 'cal.open'], ['rest', 'cal.rest'], ['missed', 'cal.missed']].map(([state, key]) => h('li', {}, h('span', { class: `sym ${state}`, 'aria-hidden': 'true' }, STATE[state]), ' ', t(key))),
      ),
      h('p', { class: 'small muted' }, tn('cal.month', cal.metDays, { time: timeText(cal.sec) })),
    );
  };

  const dayChips = (label, selected, onToggle, fidPrefix) =>
    h(
      'div',
      { class: 'day-chips', role: 'group', 'aria-label': label },
      H.WEEK.map((d) =>
        h('button', { type: 'button', class: 'chip small', 'aria-pressed': String(selected.includes(d)), 'aria-label': weekdayName(d, 'long'), dataset: { fid: `${fidPrefix}${d}` }, onclick: () => onToggle(d, `${fidPrefix}${d}`) }, weekdayName(d)),
      ),
    );

  const habitCard = (progress, habit) => {
    const rules = H.habitRules(habit).map((r) => h('li', {}, r.key === 'rule.rest' ? t('rule.rest', { days: r.days.map((d) => weekdayName(d, 'long')).join(', ') }) : t(r.key, r.params)));
    const week = H.weekOverview(progress.days, habit, now());
    const select = (fid, value, options, onChange, label) =>
      h(
        'label',
        { class: 'field' },
        label,
        h('select', { dataset: { fid }, onchange: (e) => onChange(Number(e.target.value)) }, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))),
      );
    return h(
      'section',
      { class: 'card habit-card', 'aria-labelledby': 'habit-h' },
      h('h2', { id: 'habit-h' }, icon('calendar', 22), ' ', t('hab.title')),
      h(
        'div',
        { class: 'habit-grid' },
        calendar(progress, habit),
        h(
          'div',
          { class: 'stack' },
          h('p', {}, h('strong', {}, t('hab.week')), ' ', tn(habit.mode === 'weekly' ? 'hab.week.weekly' : 'hab.week.daily', week.met, { goal: week.goalDays, time: timeText(week.sec) })),
          h('h3', {}, t('hab.goal')),
          h(
            'div',
            { class: 'seg', role: 'group', 'aria-label': t('hab.mode') },
            [['daily', t('hab.mode.daily')], ['weekly', t('hab.mode.weekly')]].map(([value, text]) =>
              h('button', { type: 'button', class: habit.mode === value ? 'on' : '', 'aria-pressed': String(habit.mode === value), dataset: { fid: `mode-${value}` }, onclick: () => setHabit({ mode: value }, `mode-${value}`) }, text),
            ),
          ),
          h(
            'div',
            { class: 'row wrap' },
            select('goal', habit.goalMin, [1, 3, 5, 10, 15, 20, 30, 45, 60].map((m) => [m, t('time.m', { m })]), (v) => setHabit({ goalMin: v }, 'goal'), t('hab.goal.min')),
            habit.mode === 'weekly' ? select('perweek', habit.daysPerWeek, [1, 2, 3, 4, 5, 6, 7].map((n) => [n, t('hab.days.n', { n })]), (v) => setHabit({ daysPerWeek: v }, 'perweek'), t('hab.goal.days')) : null,
          ),
          habit.mode === 'daily' ? [h('h3', {}, t('hab.rest')), h('p', { class: 'hint' }, t('hab.rest.help')), dayChips(t('hab.rest'), habit.restDays, (d, fid) => setHabit({ restDays: toggleDay(habit.restDays, d) }, fid), 'rest-')] : null,
          h('h3', {}, t('hab.rules')),
          h('ul', { class: 'rules' }, rules),
        ),
      ),
    );
  };

  const reminderCard = (habit) => {
    const state = notificationState();
    const on = habit.reminderDays.length > 0;
    return h(
      'section',
      { class: 'card', 'aria-labelledby': 'rem-h' },
      h('h2', { id: 'rem-h' }, icon('clock', 22), ' ', t('rem.h')),
      h('p', { class: 'muted' }, t('rem.sub')),
      dayChips(t('rem.days'), habit.reminderDays, (d, fid) => setHabit({ reminderDays: toggleDay(habit.reminderDays, d) }, fid), 'rem-'),
      h(
        'div',
        { class: 'row wrap' },
        h('label', { class: 'field' }, t('rem.time'), h('input', { type: 'time', value: habit.reminderTime, dataset: { fid: 'rem-time' }, onchange: (e) => e.target.value && setHabit({ reminderTime: e.target.value }, 'rem-time') })),
        state === 'default'
          ? h(
              'button',
              {
                type: 'button',
                class: 'btn',
                dataset: { fid: 'rem-allow' },
                onclick: async () => {
                  const result = await askNotificationPermission();
                  toast(t(result === 'granted' ? 'rem.allowed' : 'rem.denied'));
                  draw('rem-test');
                },
              },
              t('rem.allow'),
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            class: 'btn ghost',
            dataset: { fid: 'rem-test' },
            onclick: async () => {
              const body = t('rem.body', { min: habit.goalMin });
              if (!(await showNotification(t('rem.title'), body))) toast(`♪ ${body}`, 5000);
            },
          },
          t('rem.test'),
        ),
      ),
      h('p', { class: 'small' }, on ? `✓ ${t('rem.on', { days: H.WEEK.filter((d) => habit.reminderDays.includes(d)).map((d) => weekdayName(d)).join(', '), time: habit.reminderTime })}` : t('rem.off')),
      h('p', { class: 'small muted' }, t(state === 'granted' ? 'rem.state.granted' : state === 'denied' ? 'rem.state.denied' : state === 'unsupported' ? 'rem.state.unsupported' : 'rem.state.default')),
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('rem.limits')),
    );
  };

  const chart = (progress, habit) => {
    const series = H.practiceSeries(progress.days, now(), 14);
    const goal = habit.goalMin * 60;
    const max = Math.max(goal * 1.5, ...series.map((d) => d.sec));
    const sum = series.reduce((total, d) => total + d.sec, 0);
    return h(
      'section',
      { class: 'card', 'aria-labelledby': 'chart-h' },
      h('h2', { id: 'chart-h' }, t('pr.chart')),
      h('p', { class: 'muted' }, t('pr.chart.sum', { time: timeText(sum) })),
      h(
        'ol',
        { class: 'bars', style: `--goal-n:${(goal / max).toFixed(3)}` },
        series.map((d) =>
          h(
            'li',
            { class: d.sec >= goal ? 'met' : d.sec ? 'some' : 'none', title: `${fmt({ weekday: 'long', day: 'numeric', month: 'short' }).format(H.keyToDate(d.key))}: ${timeText(d.sec)}` },
            h('span', { class: 'sr-only' }, `${fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(H.keyToDate(d.key))}: ${d.sec ? timeText(d.sec) : t('cal.none')}`),
            h('i', { style: { height: `${Math.max(d.sec ? 4 : 0, (100 * d.sec) / max)}%` }, 'aria-hidden': 'true' }),
            h('small', { 'aria-hidden': 'true' }, d.key === dayKey(now()) ? t('pr.today.short') : weekdayName(d.weekday).slice(0, 2)),
          ),
        ),
      ),
      h('p', { class: 'small muted' }, h('span', { class: 'goal-key', 'aria-hidden': 'true' }), ' ', t('pr.chart.goal', { time: timeText(goal) })),
    );
  };

  const skills = (progress) => {
    const cLevel = courseLevel(app.content.course, progress.lessons);
    const weak = hardestPitches(progress.pitch, { limit: 5 });
    const strong = Object.entries(progress.pitch)
      .map(([midi, [ok, bad]]) => ({ midi: Number(midi), seen: ok + bad, rate: ok / Math.max(1, ok + bad) }))
      .filter((p) => p.seen >= 5 && p.rate >= 0.9)
      .sort((a, b) => b.seen - a.seen)
      .slice(0, 6);
    const seenNotes = Object.keys(progress.pitch).length;
    // skills named on the songs: average of the best stars on songs that train them
    const bySkill = new Map();
    const playedSongs = new Set(Object.keys(progress.activities).filter((id) => id.startsWith('song:') && !id.includes('#')).map((id) => id.split(':')[1]));
    for (const song of app.songs()) {
      if (!playedSongs.has(song.id)) continue;
      const best = songStars(progress, song.id);
      for (const skill of song.skills || []) {
        const entry = bySkill.get(skill) || bySkill.set(skill, { stars: 0, songs: 0 }).get(skill);
        entry.stars += best;
        entry.songs++;
      }
    }
    const skillName = (id) => (t(`skill.${id}`) === `skill.${id}` ? id : t(`skill.${id}`));
    const trained = TRAINERS.filter((tr) => progress.training[tr.id]);
    return h(
      'section',
      { class: 'card', 'aria-labelledby': 'skills-h' },
      h('h2', { id: 'skills-h' }, t('pr.skills')),
      seenNotes
        ? h(
            'div',
            { class: 'skill-notes' },
            h('p', {}, h('strong', {}, t('pr.notes.weak')), ' ', weak.length ? weak.map((p) => h('span', { class: 'badge warn' }, t('pr.notes.miss', { name: fullName(p.midi), pct: Math.round(p.rate * 100) }))) : h('span', { class: 'muted' }, t('pr.notes.noweak'))),
            strong.length ? h('p', {}, h('strong', {}, t('pr.notes.strong')), ' ', strong.map((p) => h('span', { class: 'badge rec' }, `✓ ${fullName(p.midi)}`))) : null,
            weak.length ? h('a', { class: 'btn small', href: '#/trana/noter' }, icon('target', 14), t('pr.notes.train')) : null,
          )
        : h('p', { class: 'muted' }, t('pr.skills.none')),
      bySkill.size
        ? h(
            'ul',
            { class: 'skill-bars' },
            [...bySkill].map(([id, s]) =>
              h('li', {}, h('span', {}, skillName(id)), h('div', { class: 'meter', role: 'img', 'aria-label': t('pr.skill.aria', { n: (s.stars / s.songs).toFixed(1), songs: s.songs }) }, h('i', { style: { width: `${Math.round((100 * s.stars) / (3 * s.songs))}%` } })), h('small', { class: 'muted' }, tn('pr.skill.songs', s.songs))),
            ),
          )
        : null,
      trained.length
        ? [
            h('h3', {}, t('pr.training')),
            h(
              'ul',
              { class: 'train-list' },
              trained.map((tr) => {
                const state = levelState(tr, progress.training[tr.id], cLevel);
                return h('li', {}, h('a', { href: `#/trana/${tr.id}` }, icon(tr.icon, 16), ' ', t(`tr.${tr.id}`)), tr.kind === 'demo' ? h('span', { class: 'muted small' }, t('tr.demo.seen', { n: Object.keys(progress.training[tr.id].byLevel || {}).length, max: tr.levels })) : [h('span', { class: 'muted small' }, t('tr.level.of', { n: state.current, max: state.levels })), stars(state.stars[state.current] || 0, 3, 14)]);
              }),
            ),
          ]
        : null,
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('pr.skills.note')),
    );
  };

  const course = (progress) => {
    const units = app.content.course?.units || [];
    if (!units.length) return null;
    const tracks = app.content.course.tracks?.length ? app.content.course.tracks : [{ id: '', title: '', units: units.map((u) => u.id) }];
    const unitRow = (unit) => {
      const lessons = unit.lessons || [];
      const done = lessons.filter((l) => progress.lessons[l.id]?.done).length;
      const got = lessons.reduce((sum, l) => sum + (progress.lessons[l.id]?.stars || 0), 0);
      return h(
        'li',
        {},
        h('span', { class: 'grow' }, done === lessons.length && lessons.length ? '✓ ' : '', tx(unit.title, app.isChild) || unit.id),
        h('div', { class: 'meter', role: 'img', 'aria-label': t('pr.course.aria', { done, total: lessons.length }) }, h('i', { style: { width: `${lessons.length ? Math.round((100 * done) / lessons.length) : 0}%` } })),
        h('small', { class: 'muted' }, `${done}/${lessons.length} · ${got} ★`),
      );
    };
    return h(
      'section',
      { class: 'card', 'aria-labelledby': 'course-h' },
      h('div', { class: 'row between wrap' }, h('h2', { id: 'course-h' }, icon('book', 22), ' ', t('pr.course')), h('a', { class: 'btn small', href: '#/kurs' }, t('pr.course.open'))),
      tracks.map((track) => {
        const mine = units.filter((u) => (track.units || []).includes(u.id));
        if (!mine.length) return null;
        const all = mine.flatMap((u) => u.lessons || []);
        const done = all.filter((l) => progress.lessons[l.id]?.done).length;
        return [
          track.title ? h('h3', { class: 'track-h' }, tx(track.title, app.isChild), ' ', h('span', { class: 'muted small' }, t('pr.course.count', { done, total: all.length })), progress.certificates?.[track.id] ? h('span', { class: 'badge rec' }, `✓ ${t('cert.have')}`) : null) : null,
          h('ul', { class: 'unit-list' }, mine.map(unitRow)),
        ];
      }),
    );
  };

  const challengeCard = () => {
    const open = sortChallenges(app.content.challenges || [], now()).find((x) => x.window.state === 'active');
    if (!open) return null;
    const standing = challengeProgress(open.challenge, app.store.getAttempts(app.profile.id), now());
    const next = standing.next;
    return h(
      'a',
      { class: 'card challenge-link', href: `#/utmaningar/${open.challenge.id}` },
      h('span', { class: 'tile-icon', 'aria-hidden': 'true', style: { color: open.challenge.color || null } }, icon(open.challenge.icon || 'trophy', 26)),
      h(
        'span',
        { class: 'grow' },
        h('span', { class: 'small muted' }, t('ch.now'), ' · ', open.window.daysLeft <= 1 ? t('ch.left.last') : t('ch.left', { n: open.window.daysLeft })),
        h('strong', {}, tx(open.challenge.title)),
        h('span', { class: 'small' }, next ? t('ch.next', { have: next.have, need: next.need, grade: tx(open.challenge.grades.find((g) => g.id === next.id).title) }) : `✓ ${t('ch.all.done')}`),
      ),
      h('span', { class: 'btn small' }, t('ch.open'), icon('next', 14)),
    );
  };

  const badges = () => {
    const list = evaluateBadges(badgeContext(app, now()));
    const earned = list.filter((b) => b.earned);
    const share = (b) =>
      shareDialog(drawMilestone({ kicker: t('badge.kicker'), title: t(`badge.${b.id}`), detail: t(`badge.${b.id}.d`), stars: null, big: '★', name: app.profile.name, date: b.at ? dateText(b.at) : dateText(now()), accent: '#ffd166' }), {
        label: t(`badge.${b.id}`),
        filename: `tonfall-${b.id}.png`,
        text: `${t(`badge.${b.id}`)} – Tonfall`,
      });
    return h(
      'section',
      { class: 'card', 'aria-labelledby': 'badges-h' },
      h('h2', { id: 'badges-h' }, icon('trophy', 22), ' ', t('badge.h'), ' ', h('span', { class: 'muted small' }, `${earned.length}/${list.length}`)),
      h(
        'ul',
        { class: 'badge-grid' },
        list.map((b) =>
          h(
            'li',
            { class: b.earned ? 'earned' : 'locked' },
            h('span', { class: 'badge-icon', 'aria-hidden': 'true' }, icon(b.earned ? b.icon : 'lock', 24)),
            h('strong', {}, t(`badge.${b.id}`)),
            h('span', { class: 'small muted' }, t(`badge.${b.id}.d`)),
            b.earned
              ? h('button', { type: 'button', class: 'btn small ghost', 'aria-label': `${t('share.share')}: ${t(`badge.${b.id}`)}`, onclick: () => share(b) }, `✓ ${b.at ? dateText(b.at, { day: 'numeric', month: 'short' }) : t('badge.earned')}`, icon('share', 12))
              : h('span', { class: 'small' }, h('span', { class: 'meter mini', role: 'img', 'aria-label': `${b.value} / ${b.goal}` }, h('i', { style: { width: `${Math.round((100 * b.value) / b.goal)}%` } })), ` ${b.value}/${b.goal}`),
          ),
        ),
      ),
    );
  };

  const certificates = (progress) => {
    const list = listCertificates(app.profile, app.content.course, progress, { now: now() });
    const show = (cert) => {
      const title = tx(cert.track.title) || cert.track.id;
      const canvas = drawCertificate({
        heading: t(app.isChild ? 'cert.heading.kid' : 'cert.heading'),
        intro: t('cert.intro'),
        name: cert.holder.name || t('cert.noname'),
        outro: t('cert.outro'),
        track: title,
        date: dateText(Date.parse(cert.result.completedAt)),
        facts: [t('cert.lessons', { n: cert.result.lessonsDone }), t('cert.stars', { n: cert.result.stars, max: cert.result.maxStars }), t('cert.time', { time: timeText(cert.result.practiceSec) })],
        basis: t('cert.basis'),
        id: `${t('cert.id')}: ${cert.id}`,
      });
      shareDialog(canvas, {
        label: `${t('cert.heading')} – ${title}`,
        filename: `tonfall-certifikat-${cert.track.id}.png`,
        print: true,
        extra: () => [
          h('button', { type: 'button', class: 'btn', onclick: () => (download(exportCertificate(cert), `tonfall-certifikat-${cert.track.id}.json`, 'application/json'), toast(t('share.saved'))) }, icon('download', 16), t('cert.export')),
          listCertifiers().map((c) =>
            h(
              'button',
              {
                type: 'button',
                class: 'btn',
                onclick: async () => {
                  try {
                    const attested = await attestCertificate(cert, c.id);
                    download(exportCertificate(attested), `tonfall-certifikat-${cert.track.id}-${c.id}.json`, 'application/json');
                    toast(t('cert.attested', { name: c.name }));
                  } catch {
                    toast(t('cert.attest.fail', { name: c.name }));
                  }
                },
              },
              t('cert.attest', { name: c.name }),
            ),
          ),
        ],
      });
    };
    return h(
      'section',
      { class: 'card', 'aria-labelledby': 'cert-h' },
      h('h2', { id: 'cert-h' }, icon('flag', 22), ' ', t('cert.h')),
      list.length
        ? h(
            'ul',
            { class: 'cert-list' },
            list.map((cert) =>
              h(
                'li',
                {},
                h('span', { class: 'grow' }, h('strong', {}, tx(cert.track.title) || cert.track.id), h('span', { class: 'small muted' }, ` · ${dateText(Date.parse(cert.result.completedAt))} · ${cert.result.stars}/${cert.result.maxStars} ★`)),
                h('button', { type: 'button', class: 'btn small', onclick: () => show(cert) }, t('cert.show')),
              ),
            ),
          )
        : h('p', { class: 'muted' }, t('cert.none')),
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('cert.note')),
    );
  };

  const history = () => {
    const attempts = app.store.getAttempts(app.profile.id);
    const shown = attempts.slice(showAllHistory ? -200 : -12).reverse();
    return h(
      'section',
      { class: 'card', 'aria-labelledby': 'hist-h' },
      h('h2', { id: 'hist-h' }, t('hist.h'), ' ', h('span', { class: 'muted small' }, tn('hist.count', attempts.length))),
      shown.length
        ? h(
            'div',
            { class: 'hist-wrap' },
            h(
              'table',
              { class: 'hist' },
              h('thead', {}, h('tr', {}, [t('hist.when'), t('hist.what'), t('hist.mode'), t('hist.result'), t('hist.time')].map((text) => h('th', { scope: 'col' }, text)))),
              h(
                'tbody',
                {},
                shown.map((a) =>
                  h(
                    'tr',
                    {},
                    h('td', {}, dateText(a.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })),
                    h('td', {}, attemptTitle(a), a.finished === false ? h('span', { class: 'badge' }, t('hist.partial')) : null),
                    h('td', {}, a.mode ? t(`mode.${a.mode}`) : a.kind === 'training' ? t('nav.train') : '–'),
                    h('td', {}, stars(a.stars || 0, 3, 14), ` ${Math.round((a.accuracy || 0) * 100)} %`),
                    h('td', {}, timeText(a.durationSec || 0)),
                  ),
                ),
              ),
            ),
          )
        : h('p', { class: 'muted' }, t('hist.none')),
      attempts.length > 12 ? h('button', { type: 'button', class: 'btn small ghost', dataset: { fid: 'hist-more' }, onclick: () => ((showAllHistory = !showAllHistory), draw('hist-more')) }, t(showAllHistory ? 'hist.less' : 'hist.more')) : null,
    );
  };

  // ---- the page ---------------------------------------------------------------------

  function draw(focusId) {
    const progress = app.progress;
    const habit = H.normalizeHabit(app.settings.habit);
    const kid = app.isChild;
    const keepScroll = view.scrollTop;
    fill(
      page,
      h('header', {}, h('h1', {}, app.profile.name ? t('pr.title.name', { name: app.profile.name }) : t('pr.title')), h('p', {}, t(kid ? 'pr.lead.kid' : 'pr.lead'))),
      tiles(progress, habit),
      kid ? stickerShelf(progress) : null,
      challengeCard(),
      habitCard(progress, habit),
      kid ? null : chart(progress, habit),
      course(progress),
      badges(),
      kid ? null : skills(progress),
      certificates(progress),
      reminderCard(habit),
      kid ? null : history(),
    );
    view.scrollTop = keepScroll;
    if (focusId) page.querySelector(`[data-fid="${focusId}"]`)?.focus({ preventScroll: true });
  }

  draw();
  fill(view, page);
  const off = app.on('progress', () => {
    // a badge or challenge grade arrived while the page is open
    if (!page.contains(document.activeElement) || document.activeElement === document.body) draw();
  });
  return () => off();
}
