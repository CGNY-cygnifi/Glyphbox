// Route #/nivatest: an optional placement test. Five short tasks give a score
// per skill; core/course.js turns the scores into a level, a recommended first
// lesson and a list of lessons to mark as skipped (open, but without stars).
import { app } from '../app.js';
import { h, icon, clear, add, fill, loadCss } from './dom.js';
import { t, tx } from '../i18n.js';
import { indexCourse, evaluatePlacement, lessonState, PLACEMENT_SKILLS } from '../core/course.js';
import { keysArt, nameOf } from './lesson.js';
import './course-strings.js';

loadCss('src/ui/course.css');

const NATURALS = [60, 62, 64, 65, 67, 69, 71];
const LETTER_PC = { KeyC: 0, KeyD: 2, KeyE: 4, KeyF: 5, KeyG: 7, KeyA: 9, KeyB: 11, KeyH: 11 };
const pcOf = (midi) => ((midi % 12) + 12) % 12;

export default async function mount(view, { navigate }) {
  const course = app.content.course;
  const page = h('div', { class: 'page place-page' });
  clear(view).append(page);
  if (!course?.units?.length) {
    add(page, h('div', { class: 'empty' }, t('course.missing'), h('br'), h('a', { href: '#/' }, t('common.back'))));
    return null;
  }
  const glyphs = await import('./glyphs.js').catch(() => null);
  const index = indexCourse(course);
  const kid = app.isChild;
  const scores = {};
  let cleanups = [];
  const endTask = () => {
    for (const fn of cleanups.splice(0)) fn();
    app.keys.enabled = true;
  };

  // ---- the on-screen keyboard shared by three tasks ----
  function keyboard(ui, { latch = false } = {}) {
    const svg = keysArt(
      { from: 'C4', to: 'E5', labels: 'none' },
      { interactive: true, latch, onDown: (m) => app.input.noteOn(m, { source: 'touch' }), onUp: (m) => app.input.noteOff(m, { source: 'touch' }) },
    );
    const key = (m) => svg.querySelector(`[data-midi="${m}"]`);
    ui.onCleanup(app.input.on('on', (e) => key(e.midi)?.classList.add('down')));
    ui.onCleanup(app.input.on('off', (e) => key(e.midi)?.classList.remove('down')));
    ui.onCleanup(() => app.input.releaseAll('touch'));
    app.keys.setBase(60);
    return h('div', { class: 'place-keys' }, svg, h('p', { class: 'small muted' }, t('place.input', { names: NATURALS.map(nameOf).join(' ') })));
  }

  // ---- tasks: each fills ui.body and calls ui.done(score 0..1) ----
  const tasks = {
    keys(ui) {
      const items = [{ pcs: [0], name: nameOf(60) }, { pcs: [5], name: nameOf(65) }, { pcs: [9], name: nameOf(69) }, { pcs: [6, 8, 10], black: true }];
      let i = 0;
      let right = 0;
      let busy = false;
      const ask = h('p', { class: 'place-ask' });
      const show = () => {
        ask.textContent = items[i].black ? t('place.keys.black') : t('place.keys.ask', { name: items[i].name });
        ui.count(i + 1, items.length);
      };
      add(ui.body, ask, keyboard(ui));
      show();
      ui.partial = () => right / items.length;
      ui.onCleanup(
        app.input.on('on', (e) => {
          if (busy) return;
          const ok = items[i].pcs.includes(e.pitchClass);
          if (ok) right++;
          ui.say(ok, `${t(ok ? 'place.right' : 'place.wrong')} · ${t('place.heard', { name: nameOf(e.midi) })}`);
          busy = true;
          ui.later(() => {
            busy = false;
            if (++i >= items.length) return ui.done(right / items.length);
            ui.say(null);
            show();
          }, 900);
        }),
      );
    },

    reading(ui) {
      const items = [
        { clef: 'treble', midi: 67 },
        { clef: 'treble', midi: 64 },
        { clef: 'treble', midi: 74 },
        { clef: 'bass', midi: 53 },
      ];
      let i = 0;
      let right = 0;
      let busy = false;
      const paper = h('div', { class: 'place-paper' });
      const options = h('div', { class: 'place-options', role: 'group', 'aria-label': t('place.reading.ask') });
      const show = () => {
        const svg = glyphs.staffSnippet({ clef: items[i].clef, notes: [items[i].midi], durations: 'w', scale: 1.6 });
        svg.setAttribute('aria-label', t(`place.reading.${items[i].clef}`));
        fill(paper, svg);
        ui.count(i + 1, items.length);
      };
      const answer = (pc) => {
        if (busy) return;
        const ok = pc === pcOf(items[i].midi);
        if (ok) right++;
        ui.say(ok, `${t(ok ? 'place.right' : 'place.wrong')} · ${nameOf(items[i].midi)}`);
        busy = true;
        ui.later(() => {
          busy = false;
          if (++i >= items.length) return ui.done(right / items.length);
          ui.say(null);
          show();
        }, 900);
      };
      for (const m of NATURALS) options.append(h('button', { type: 'button', class: 'btn big', onclick: () => answer(pcOf(m)) }, nameOf(m)));
      add(ui.body, h('p', { class: 'place-ask' }, t('place.reading.ask')), paper, options, h('p', { class: 'small muted' }, t('place.reading.hint')));
      show();
      ui.partial = () => right / items.length;
      // letters name the note here, they do not play
      app.keys.enabled = false;
      const onKey = (e) => {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !(e.code in LETTER_PC)) return;
        e.preventDefault();
        answer(LETTER_PC[e.code]);
      };
      window.addEventListener('keydown', onKey);
      ui.onCleanup(() => window.removeEventListener('keydown', onKey));
      ui.onCleanup(app.input.on('on', (e) => answer(e.pitchClass)));
    },

    rhythm(ui) {
      const spb = 60 / 80;
      const need = 8;
      let phase = 'idle'; // idle → count → tap → over
      let taps = [];
      const dots = h('ol', { class: 'place-beats', 'aria-hidden': 'true' }, [0, 1, 2, 3].map(() => h('li')), Array.from({ length: need }, () => h('li', { class: 'tap' })));
      const live = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' });
      const left = h('span', { class: 'small' });
      const pad = h('button', { type: 'button', class: 'btn big place-tap', disabled: true }, icon('hand', 26), h('span', {}, t('place.rhythm.tap')), left);
      const startBtn = h('button', { type: 'button', class: 'btn primary big', onclick: () => start() }, icon('play'), t('place.rhythm.start'));
      const steady = () => {
        let good = 0;
        for (let k = 1; k < taps.length; k++) if (Math.abs((taps[k] - taps[k - 1]) / 1000 - spb) / spb <= 0.18) good++;
        return good;
      };
      ui.partial = () => steady() / (need - 1);
      const tap = (time) => {
        if (phase !== 'tap') return;
        taps.push(time);
        dots.children[3 + taps.length]?.classList.add('on');
        left.textContent = taps.length < need ? ` · ${t('place.rhythm.left', { n: need - taps.length })}` : '';
        if (taps.length < need) return;
        phase = 'over';
        pad.disabled = true;
        const good = steady();
        const ok = good / (need - 1) >= 0.5;
        live.textContent = '';
        ui.say(ok, `${ok ? '✓' : '✕'} ${t('place.rhythm.result', { n: good, total: need - 1 })}`);
        ui.later(() => ui.done(good / (need - 1)), 1300);
      };
      const start = () => {
        if (phase !== 'idle') return;
        app.synth.ensure();
        phase = 'count';
        startBtn.hidden = true;
        pad.disabled = false;
        pad.focus({ preventScroll: true });
        live.textContent = t('place.rhythm.listen');
        const lead = 0.3;
        const t0 = app.synth.time + lead;
        for (let k = 0; k < 4; k++) {
          app.synth.click(t0 + k * spb, k === 0);
          ui.later(() => dots.children[k].classList.add('on'), (lead + k * spb) * 1000);
        }
        // taps count from half a beat after the fourth click
        ui.later(() => {
          phase = 'tap';
          live.textContent = t('place.rhythm.go');
        }, (lead + 3.5 * spb) * 1000);
      };
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        tap(performance.now());
      });
      add(ui.body, h('p', { class: 'place-ask' }, t('place.rhythm.ask')), dots, live, pad, h('div', { class: 'row wrap', style: 'justify-content:center' }, startBtn));
      ui.count(1, 1);
      app.keys.enabled = false;
      const onKey = (e) => {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.code !== 'Space' && e.code !== 'Enter' && !/^Key[A-Z]$/.test(e.code)) return;
        const other = e.target instanceof HTMLElement && e.target !== pad && e.target.closest('button, a, input, select, textarea');
        if (other && (e.code === 'Space' || e.code === 'Enter')) return; // that control gets the key
        if (phase !== 'tap' && phase !== 'count') return;
        e.preventDefault();
        tap(performance.now());
      };
      window.addEventListener('keydown', onKey);
      ui.onCleanup(() => window.removeEventListener('keydown', onKey));
      ui.onCleanup(app.input.on('on', (e) => tap(performance.now(), e)));
    },

    phrase(ui) {
      const notes = [60, 64, 62, 65, 67];
      const played = [];
      let over = false;
      const svg = glyphs.staffSnippet({ clef: 'treble', notes, durations: 'q', scale: 1.5 });
      svg.setAttribute('aria-label', t('place.reading.treble'));
      add(ui.body, h('p', { class: 'place-ask' }, t('place.phrase.ask')), h('div', { class: 'place-paper' }, svg), keyboard(ui));
      ui.count(1, 1);
      const right = () => played.filter((pc, k) => pc === pcOf(notes[k])).length;
      ui.partial = () => right() / notes.length;
      ui.onCleanup(
        app.input.on('on', (e) => {
          if (over) return;
          played.push(e.pitchClass);
          const marks = played.map((pc, k) => (pc === pcOf(notes[k]) ? '✓' : '✕')).join(' ');
          if (played.length < notes.length) return ui.say(null, marks);
          over = true;
          const n = right();
          ui.say(n >= 3, `${marks} · ${t('place.phrase.result', { n, total: notes.length })}`);
          ui.later(() => ui.done(n / notes.length), 1300);
        }),
      );
    },

    chord(ui) {
      let fails = 0;
      let over = false;
      add(ui.body, h('p', { class: 'place-ask' }, t('place.chord.ask')), keyboard(ui, { latch: true }), h('p', { class: 'small muted' }, t('place.chord.latch'), ' ', t('place.chord.mic')));
      ui.count(1, 1);
      ui.partial = () => 0;
      ui.onCleanup(
        app.input.on('on', () => {
          if (over || app.input.held.size < 3) return;
          const pcs = new Set([...app.input.held.keys()].map(pcOf));
          const ok = pcs.size === 3 && [0, 4, 7].every((pc) => pcs.has(pc));
          if (ok) {
            over = true;
            ui.say(true, t('place.chord.right'));
            return ui.later(() => ui.done(1), 1100);
          }
          fails++;
          if (fails >= 2) {
            over = true;
            ui.say(false, t('place.wrong'));
            return ui.later(() => ui.done(0), 1100);
          }
          ui.say(false, t('place.chord.wrong'));
          ui.later(() => app.input.releaseAll('touch'), 500);
        }),
      );
    },
  };

  const order = PLACEMENT_SKILLS.filter((skill) => tasks[skill] && (glyphs?.staffSnippet || (skill !== 'reading' && skill !== 'phrase')));

  // ---- screens ----
  function intro() {
    endTask();
    fill(
      page,
      h('header', {}, h('h1', {}, t('place.title')), h('p', {}, t(kid ? 'place.lead.kid' : 'place.lead'))),
      h(
        'div',
        { class: 'card place-card' },
        h('ol', {}, order.map((skill) => h('li', {}, t(`place.${skill}.title`)))),
        h('p', { class: 'small muted' }, icon('info', 14), ' ', t('place.measure')),
        app.progress.placement ? h('p', { class: 'small muted' }, t('course.placement.done', { level: app.progress.placement.level })) : null,
        h('div', { class: 'place-actions' }, h('a', { class: 'btn', href: '#/kurs' }, icon('back', 16), t('common.cancel')), h('button', { type: 'button', class: 'btn primary big', onclick: () => run(0) }, t('place.begin'), icon('next', 18))),
      ),
    );
  }

  function run(n) {
    endTask();
    if (n >= order.length) return result();
    const skill = order[n];
    const timers = [];
    const body = h('div', { class: 'stack place-body' });
    const feedback = h('p', { class: 'place-feedback', role: 'status', 'aria-live': 'polite' });
    const counter = h('span', { class: 'small muted' });
    let finished = false;
    const ui = {
      body,
      partial: () => 0,
      onCleanup: (fn) => cleanups.push(fn),
      later: (fn, ms) => timers.push(setTimeout(fn, ms)),
      count: (i, total) => (counter.textContent = total > 1 ? t('place.count', { n: i, total }) : ''),
      say: (ok, text = '') => {
        feedback.textContent = text;
        feedback.className = `place-feedback${ok == null ? '' : ok ? ' good' : ' bad'}`;
      },
      done: (score) => {
        if (finished) return;
        finished = true;
        scores[skill] = Math.max(0, Math.min(1, score || 0));
        run(n + 1);
      },
    };
    cleanups.push(() => timers.forEach(clearTimeout));
    const title = h('h2', { tabindex: '-1' }, t(`place.${skill}.title`));
    fill(
      page,
      h('header', {}, h('h1', {}, t('place.title'))),
      h(
        'div',
        { class: 'card place-card' },
        h('div', { class: 'place-head' }, title, counter, h('span', { class: 'small muted' }, t('place.task', { n: n + 1, total: order.length })), h('ol', { class: 'place-progress', 'aria-hidden': 'true' }, order.map((_, k) => h('li', { class: k < n ? 'past' : k === n ? 'now' : '' })))),
        body,
        feedback,
        h(
          'div',
          { class: 'place-actions' },
          h('button', { type: 'button', class: 'btn ghost', onclick: () => navigate('#/kurs') }, icon('x', 16), t('place.cancel')),
          h('button', { type: 'button', class: 'btn', onclick: () => ui.done(ui.partial()) }, t('place.skipTask'), icon('next', 16)),
        ),
      ),
    );
    tasks[skill](ui);
    title.focus({ preventScroll: true });
    view.scrollTop = 0;
  }

  function result() {
    endTask();
    for (const skill of PLACEMENT_SKILLS) scores[skill] ??= 0;
    const res = evaluatePlacement(course, scores);
    app.updateProgress((p) => {
      p.placement = { at: Date.now(), level: res.level, startLesson: res.startLesson, skipped: res.skipped, scores: { ...scores } };
    });
    // recommend the first lesson that is neither skipped nor already done
    const fresh = index.order.find((id) => ['open', 'started'].includes(lessonState(index, app.progress, id).status));
    const start = index.lesson(fresh || res.startLesson);
    const track = start ? index.trackOf(start.id) : null;
    app.updateProgress((p) => {
      if (start) p.resume = { route: `#/lektion/${start.id}`, label: tx(start.title), at: Date.now() };
      if (track) p.courseTrack = track.id;
    });
    const heading = h('h2', { tabindex: '-1' }, t('place.result.title'));
    fill(
      page,
      h('header', {}, h('h1', {}, t('place.title'))),
      h(
        'div',
        { class: 'card place-card' },
        heading,
        h('p', { class: 'place-level' }, t('place.result.level', { n: res.level })),
        h('p', { class: 'lead' }, t(`place.result.${res.level}`)),
        res.skipped.length ? h('p', {}, t('place.result.skipped', { n: res.skipped.length })) : null,
        h('h4', {}, t('place.result.scores')),
        h(
          'ul',
          { class: 'place-scores' },
          PLACEMENT_SKILLS.map((skill) => {
            const pct = Math.round(scores[skill] * 100);
            return h('li', {}, h('span', {}, t(`place.skill.${skill}`)), h('span', { class: 'place-meter', 'aria-hidden': 'true' }, h('span', { style: `width:${pct}%` })), h('span', { class: 'small' }, t('place.percent', { n: pct })));
          }),
        ),
        h('p', { class: 'small muted' }, icon('info', 14), ' ', t('place.measure'), ' ', t('place.saved')),
        h(
          'div',
          { class: 'place-actions' },
          h('a', { class: 'btn', href: track ? `#/kurs?spar=${track.id}` : '#/kurs' }, t('place.result.course')),
          start ? h('a', { class: 'btn primary big', href: `#/lektion/${start.id}` }, t('place.result.start', { name: tx(start.title) }), icon('next', 18)) : null,
        ),
      ),
    );
    heading.focus({ preventScroll: true });
    view.scrollTop = 0;
  }

  intro();
  return () => endTask();
}
