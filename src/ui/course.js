// Route #/kurs: the course map. Pick a track, see every unit and lesson with
// stars, locks and what is needed to unlock them, and continue where you stopped.
import { app } from '../app.js';
import { h, icon, clear, add, fill, loadCss, stars } from './dom.js';
import { t, tx } from '../i18n.js';
import { indexCourse, lessonState, unitState, trackState, nextLesson } from '../core/course.js';
import { requirementText } from './course-strings.js';

loadCss('src/ui/course.css');

const STATE_ICON = { done: 'check', open: 'play', started: 'play', skipped: 'next', locked: 'lock' };

export default function mount(view, { query, navigate }) {
  const course = app.content.course;
  const page = h('div', { class: 'page course-page' });
  clear(view).append(page);
  if (!course?.units?.length) {
    add(page, h('div', { class: 'empty' }, t('course.missing'), h('br'), h('a', { href: '#/' }, t('common.back'))));
    return null;
  }
  const index = indexCourse(course);
  const kid = app.isChild;
  const trackIds = [...index.tracks.keys()];

  const startTrack = () => {
    if (query.spar && index.track(query.spar)) return query.spar;
    const p = app.progress;
    if (p.courseTrack && index.track(p.courseTrack)) return p.courseTrack;
    const resume = nextLesson(index, p);
    return index.trackOf(resume)?.id || trackIds[0];
  };
  let trackId = startTrack();

  const top = h('div', { class: 'course-top' });
  const tabs = h('div', { class: 'track-tabs', role: 'tablist', 'aria-label': t('course.tracks') });
  const panel = h('div', { class: 'track-panel', role: 'tabpanel', tabindex: '0' });
  add(page, h('header', {}, h('h1', {}, t('course.title')), h('p', {}, t(kid ? 'course.lead.kid' : 'course.lead'))), top, tabs, panel);

  const reqList = (missing) => h('ul', { class: 'req-list' }, missing.map((m) => h('li', {}, icon('lock', 14), h('span', {}, requirementText(index, m)))));

  function drawTop(progress) {
    const id = nextLesson(index, progress, trackId);
    const lesson = id ? index.lesson(id) : null;
    const state = lesson ? lessonState(index, progress, id) : null;
    const nothingYet = !Object.keys(progress.lessons || {}).length;
    let card;
    if (lesson) {
      const unit = index.unitOf(id);
      const track = index.trackOf(id);
      const started = state.status === 'started' && state.step > 0;
      card = h(
        'a',
        { class: 'card continue-card', href: `#/lektion/${id}` },
        h('span', { class: 'continue-icon', 'aria-hidden': 'true' }, icon('play', 28)),
        h(
          'span',
          { class: 'continue-text' },
          h('span', { class: 'continue-label' }, t(started ? 'course.resume.label' : nothingYet ? 'course.start' : 'course.next.label')),
          h('strong', {}, tx(lesson.title)),
          h(
            'span',
            { class: 'muted small' },
            [track ? tx(track.title) : null, unit ? tx(unit.title) : null, started ? t('course.resume.step', { n: state.step + 1, total: lesson.steps.length }) : t('course.minutes', { n: lesson.minutes || 3 })].filter(Boolean).join(' · '),
          ),
        ),
        h('span', { class: 'btn primary big' }, t(nothingYet ? 'common.start' : 'course.continue'), icon('next', 18)),
      );
    } else {
      card = h('div', { class: 'card continue-card done' }, h('span', { class: 'continue-icon', 'aria-hidden': 'true' }, icon('trophy', 28)), h('span', { class: 'continue-text' }, h('strong', {}, t('course.alldone'))), h('a', { class: 'btn', href: '#/' }, t('nav.play')));
    }
    const placement = progress.placement;
    const test = h(
      'div',
      { class: 'placement-row' },
      icon('flag', 18),
      h('span', { class: 'grow' }, placement ? t('course.placement.done', { level: placement.level }) : t('course.placement.sub')),
      h('a', { class: 'btn small', href: '#/nivatest' }, t(placement ? 'course.placement.again' : 'course.placement')),
    );
    fill(top, card, test);
  }

  function drawTabs(progress) {
    fill(
      tabs,
      trackIds.map((id) => {
        const track = index.track(id);
        const st = trackState(index, progress, id);
        const on = id === trackId;
        const mark = st.status === 'done' ? ['check', t('course.track.done')] : st.status === 'locked' ? ['lock', t('course.track.locked')] : null;
        return h(
          'button',
          {
            type: 'button',
            role: 'tab',
            class: `track-tab${on ? ' on' : ''} ${st.status}`,
            'aria-selected': String(on),
            tabindex: on ? '0' : '-1',
            dataset: { track: id },
            onclick: () => pick(id),
            onkeydown: (e) => {
              const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!dir) return;
              e.preventDefault();
              pick(trackIds[(trackIds.indexOf(id) + dir + trackIds.length) % trackIds.length], true);
            },
          },
          h('span', { class: 'track-icon', 'aria-hidden': 'true' }, icon(track.icon || 'book', 22)),
          h(
            'span',
            { class: 'track-text' },
            h('strong', {}, tx(track.title)),
            h('span', { class: 'small' }, mark ? [icon(mark[0], 13), ' ', mark[1], ' · '] : null, t('course.track.progress', { done: st.done, total: st.total }), st.skipped ? ` · ${t('course.track.skipped', { n: st.skipped })}` : null),
          ),
        );
      }),
    );
  }

  const sameReq = (a, b) => a.kind === b.kind && a.id === b.id && a.stars === b.stars;

  /** `shown`: requirements already listed for the whole unit or track, not repeated per lesson. */
  function lessonRow(progress, lesson, n, shown) {
    const st = lessonState(index, progress, lesson.id);
    const locked = st.status === 'locked';
    const need = st.missing.filter((m) => !shown.some((x) => sameReq(x, m)));
    const stateText = t(`course.state.${st.status}`);
    const inner = [
      h('span', { class: 'lesson-state', title: stateText }, icon(STATE_ICON[st.status], 18), h('span', { class: 'sr-only' }, `${stateText}. `)),
      h(
        'span',
        { class: 'lesson-main' },
        h('strong', {}, `${n}. ${tx(lesson.title)}`),
        h('span', { class: 'small muted' }, tx(lesson.goal, kid)),
        locked && need.length ? h('span', { class: 'small lesson-need' }, t('course.requires'), ' ', need.map((m) => requirementText(index, m)).join(' · ')) : null,
        st.status === 'skipped' ? h('span', { class: 'small lesson-need' }, t('course.state.skipped')) : null,
        st.status === 'started' && st.step > 0 ? h('span', { class: 'small lesson-need' }, t('course.resume.step', { n: st.step + 1, total: lesson.steps.length })) : null,
      ),
      h(
        'span',
        { class: 'lesson-meta' },
        st.checkpoint ? stars(st.stars, 3, 18) : null,
        h('span', { class: 'small muted' }, icon('clock', 13), ' ', t('course.minutes', { n: lesson.minutes || 3 })),
      ),
    ];
    return h('li', { class: `lesson-row ${st.status}${st.checkpoint ? ' checkpoint' : ''}` }, locked ? h('div', { class: 'lesson-link', 'aria-disabled': 'true' }, inner) : h('a', { class: 'lesson-link', href: `#/lektion/${lesson.id}` }, inner));
  }

  function drawPanel(progress) {
    const track = index.track(trackId);
    const st = trackState(index, progress, trackId);
    panel.setAttribute('aria-label', tx(track.title));
    const cert = progress.certificates?.[trackId];
    fill(
      panel,
      h(
        'div',
        { class: 'track-about' },
        h('p', { class: 'lead' }, tx(track.about, kid)),
        st.missing.length ? h('div', { class: 'track-locked' }, h('p', {}, h('strong', {}, t('course.requires'))), reqList(st.missing)) : null,
        h('p', { class: 'small muted cert-line' }, icon('trophy', 15), ' ', cert ? t('course.cert.have') : t('course.cert.rule'), cert ? [' ', h('a', { href: '#/framsteg' }, t('nav.progress'))] : null),
      ),
      track.units.map((unitId, i) => {
        const unit = index.unit(unitId);
        const us = unitState(index, progress, unitId);
        const own = (unit.requires || []).length ? us.missing.filter((m) => !st.missing.some((x) => sameReq(x, m))) : [];
        const shown = [...st.missing, ...own];
        return h(
          'section',
          { class: `card unit ${us.status}`, 'aria-labelledby': `unit-${unitId}` },
          h(
            'header',
            { class: 'unit-head' },
            h('div', {}, h('h4', {}, t('course.unit', { n: i + 1 })), h('h2', { id: `unit-${unitId}` }, us.status === 'locked' ? [icon('lock', 18), ' '] : us.status === 'done' ? [icon('check', 18), ' '] : null, tx(unit.title)), h('p', { class: 'muted' }, tx(unit.about, kid))),
            h('div', { class: 'unit-stars', title: t('course.unit.stars', { have: us.stars, max: us.maxStars }) }, icon('starOn', 18), h('span', {}, `${us.stars} / ${us.maxStars}`), h('span', { class: 'sr-only' }, t('course.unit.stars', { have: us.stars, max: us.maxStars }))),
          ),
          own.length ? h('div', { class: 'unit-locked' }, h('p', {}, h('strong', {}, t('course.requires'))), reqList(own)) : null,
          h('ol', { class: 'lessons' }, unit.lessons.map((lesson, k) => lessonRow(progress, lesson, k + 1, shown))),
        );
      }),
    );
  }

  function draw() {
    const progress = app.progress;
    drawTop(progress);
    drawTabs(progress);
    drawPanel(progress);
  }

  function pick(id, focus = false) {
    if (id === trackId) return;
    trackId = id;
    app.updateProgress((p) => {
      p.courseTrack = id;
    });
    history.replaceState(null, '', `#/kurs?spar=${id}`);
    draw();
    if (focus) tabs.querySelector(`[data-track="${id}"]`)?.focus();
  }

  draw();
  void navigate;
  return null;
}
