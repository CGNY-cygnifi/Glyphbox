// Routes #/trana (overview), #/trana/dagens (today's session) and
// #/trana/<trainer> (one short session). The exercises themselves are
// generated in core/training.js; this file shows them and listens.
import { app } from '../app.js';
import { h, icon, add, fill, clear, loadCss, stars } from './dom.js';
import { t, tx, getLang } from '../i18n.js';
import { streakText } from './habit-strings.js';
import { label as noteLabel, isBlack, octaveOf } from '../core/theory.js';
import { buildScore } from '../core/score.js';
import { dayKey } from '../core/storage.js';
import * as T from '../core/training.js';
import { streak, todayProgress } from '../core/habits.js';
import { staffSnippet } from './glyphs.js';

loadCss('src/ui/progress.css'); // the meter
loadCss('src/ui/training.css');

/** Rounds in a session that is part of "today's session". */
const SHORT = { cards: 6, keys: 6, rhythm: 3, ear: 5, echo: 3 };
const SYMBOL = { good: '✓', bad: '✕', warn: '!', info: '♪' };
// Colours for marks on the staff, which is drawn dark on a light card.
const COLOR = { good: '#0b7a43', bad: '#c22f2f', warn: '#8a5d00' };
const TIMING = { ontime: ['✓', 'good'], early: ['◂', 'warn'], late: ['▸', 'warn'], missed: ['○', 'bad'] };

const fullName = (midi) => `${noteLabel(midi, app.settings.noteNames)}${octaveOf(midi)}`;
const pcName = (pc, flats = false) => noteLabel(60 + pc, app.settings.noteNames, flats);
const snippet = (options, label) => {
  const svg = staffSnippet({ scale: 1.5 * (app.settings.noteSize || 1), ...options });
  svg.setAttribute('aria-label', label || t('tr.staff.label'));
  return svg;
};
const placeLabel = (place) => t(place === 'go' ? 'tr.place.go' : place === 'piano' ? 'tr.place.piano' : 'tr.place.both');
const minutes = (sec) => Math.max(0, Math.round(sec / 60));

function levelDots(state) {
  const el = h('span', { class: 'level', role: 'img', 'aria-label': t('tr.level.of', { n: state.current, max: state.levels }) });
  for (let n = 1; n <= state.levels; n++) el.append(h('i', { class: n <= state.unlocked ? 'on' : '' }));
  return el;
}

/** Audio time (for the synth) of a moment given in performance.now() milliseconds. */
function audioTime(perfMs) {
  const synth = app.synth;
  const out = synth.ctx ? synth.ctx.outputLatency || synth.ctx.baseLatency || 0 : 0;
  return synth.time + (perfMs - performance.now()) / 1000 - out;
}

/**
 * Play sounds at given moments (performance.now() milliseconds). Each sound is
 * handed to the synth only a short while ahead, so that leaving the session
 * silences what is left instead of letting a row of clicks play on.
 * @param {{at:number, play:(audioWhen:number) => void}[]} events
 */
function scheduleAhead(ui, events) {
  const queue = [...events].sort((a, b) => a.at - b.at);
  let id = 0;
  const stop = () => clearInterval(id);
  const pump = () => {
    // A hidden tab only gets a timer about once a second, so look further ahead there.
    const horizon = performance.now() + (document.hidden ? 1600 : 300);
    while (queue.length && queue[0].at <= horizon) {
      const event = queue.shift();
      event.play(audioTime(event.at));
    }
    if (!queue.length) stop();
  };
  id = setInterval(pump, 60);
  ui.onCleanup(stop);
  pump();
  return stop;
}

// ---- overview ---------------------------------------------------------------------

let chosenPlace = 'any';

function reasonText(s) {
  if (s.reason === 'notes' && s.detail?.midis?.length) return t('tr.reason.notes', { notes: s.detail.midis.map(fullName).join(', ') });
  if (s.reason === 'stale') return t('tr.reason.stale', { days: s.detail?.days ?? 3 });
  if (s.reason === 'levelup') return t('tr.reason.levelup', { n: s.detail?.level ?? s.level });
  return t(`tr.reason.${s.reason}`);
}

function overview(view, { navigate }) {
  const page = h('div', { class: 'page train-page' });
  const draw = () => {
    const progress = app.progress;
    const attempts = app.store.getAttempts(app.profile.id);
    const course = app.content.course;
    const cLevel = T.courseLevel(course, progress.lessons);
    const now = Date.now();
    const ranked = T.suggestTrainers({ progress, attempts, course, now, place: chosenPlace });
    const plan = T.dailyPlan({ progress, attempts, course, now, place: chosenPlace });
    const today = todayProgress(progress.days, app.settings.habit, now);
    const run = streak(progress.days, app.settings.habit, now);
    const kid = app.isChild;

    const placeSeg = h(
      'div',
      { class: 'seg', role: 'group', 'aria-label': t('tr.place') },
      [['any', t('common.all')], ['piano', t('tr.place.piano')], ['go', t('tr.place.go')]].map(([value, text]) =>
        h('button', { type: 'button', class: value === chosenPlace ? 'on' : '', 'aria-pressed': String(value === chosenPlace), onclick: () => ((chosenPlace = value), draw()) }, text),
      ),
    );

    const daily = h(
      'section',
      { class: 'card daily-card', 'aria-labelledby': 'daily-title' },
      h(
        'div',
        { class: 'daily-main' },
        h('h2', { id: 'daily-title' }, icon('target', 22), ' ', t('tr.daily')),
        h('p', { class: 'muted' }, t(kid ? 'tr.daily.kid' : 'tr.daily.sub', { min: plan.reduce((sum, s) => sum + s.minutes, 0) })),
        h(
          'ol',
          { class: 'daily-steps' },
          plan.map((s) => {
            const trainer = T.trainerById(s.id);
            return h('li', {}, icon(trainer.icon, 18), h('span', { class: 'grow' }, h('strong', {}, t(`tr.${s.id}`)), ' ', h('span', { class: 'muted small' }, `${t('common.level')} ${s.level}`)), h('span', { class: 'badge' }, reasonText(s)));
          }),
        ),
        h('div', { class: 'row wrap' }, h('a', { class: 'btn primary big', href: `#/trana/dagens${chosenPlace === 'any' ? '' : `?plats=${chosenPlace}`}` }, icon('play'), t('tr.daily.start'))),
      ),
      h(
        'div',
        { class: 'daily-side' },
        h('div', { class: 'meter', role: 'img', 'aria-label': t('tr.today.aria', { min: minutes(today.sec), goal: minutes(today.goalSec) }) }, h('i', { style: { width: `${Math.round(today.share * 100)}%` } })),
        h('p', { class: 'small' }, today.met ? `✓ ${t('tr.today.met', { min: minutes(today.sec) })}` : t('tr.today.left', { min: minutes(today.sec), goal: minutes(today.goalSec) })),
        h('p', { class: 'small muted' }, icon('flame', 16), ' ', streakText(run)),
        h('a', { class: 'small', href: '#/framsteg' }, t('tr.to.progress')),
      ),
    );

    const cards = ranked.map((s, index) => {
      const trainer = T.trainerById(s.id);
      const entry = progress.training[trainer.id];
      const state = T.levelState(trainer, entry, cLevel);
      // Highlight what the results point at; "new" is only a plain label.
      const suggested = index < 3 && s.reason !== 'keep' && s.reason !== 'new';
      return h(
        'a',
        { class: `card trainer-card${suggested ? ' suggested' : ''}`, href: `#/trana/${trainer.id}` },
        h('span', { class: 'trainer-icon', 'aria-hidden': 'true' }, icon(trainer.icon, 26)),
        h(
          'span',
          { class: 'grow' },
          h('strong', {}, t(`tr.${trainer.id}`)),
          h('span', { class: 'muted small trainer-desc' }, t(kid ? `tr.${trainer.id}.kid` : `tr.${trainer.id}.d`)),
          h(
            'span',
            { class: 'row wrap trainer-meta' },
            h('span', { class: 'badge' }, placeLabel(trainer.place)),
            trainer.kind === 'demo' ? h('span', { class: 'small muted' }, t('tr.demo.seen', { n: Object.keys(entry?.byLevel || {}).length, max: trainer.levels })) : [levelDots(state), h('span', { class: 'small muted' }, t('tr.level.of', { n: state.current, max: state.levels })), entry ? stars(state.stars[state.current] || 0, 3, 14) : null],
            h('span', { class: 'small muted' }, t('tr.minutes', { n: trainer.minutes })),
          ),
          suggested ? h('span', { class: 'badge rec' }, icon('bulb', 12), reasonText(s)) : s.reason === 'new' ? h('span', { class: 'badge' }, reasonText(s)) : null,
        ),
        icon('next', 18),
      );
    });

    fill(
      page,
      h('header', {}, h('h1', {}, t('tr.title')), h('p', {}, t(kid ? 'tr.lead.kid' : 'tr.lead'))),
      daily,
      h('div', { class: 'row between wrap' }, h('h2', {}, t('tr.all')), placeSeg),
      cards.length ? h('div', { class: 'trainer-grid' }, cards) : h('div', { class: 'empty' }, t('tr.none')),
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('tr.adaptive')),
    );
  };
  draw();
  fill(view, page);
  return null;
}

// ---- a keyboard to press ---------------------------------------------------------------

/**
 * A small on-screen keyboard made of real buttons. Pressing a key goes
 * through app.input like any other instrument, so MIDI, the computer keyboard
 * and touch all work the same way.
 */
function miniKeyboard({ lo, hi, names = 'c' }) {
  const whites = [];
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
  const el = h('div', { class: 'mini-kb', role: 'group', 'aria-label': t('tr.kb.label') });
  const keys = new Map();
  const order = [];
  const press = (midi) => app.input.noteOn(midi, { source: 'touch' });
  const release = (midi) => app.input.noteOff(midi, { source: 'touch' });
  const make = (midi, black, left, width) => {
    const cap = h('small', { class: 'cap', 'aria-hidden': 'true' });
    const name = !black && (names === 'all' || (names === 'c' && midi % 12 === 0)) ? h('span', { 'aria-hidden': 'true' }, names === 'all' ? pcName(midi % 12) : fullName(midi)) : null;
    const btn = h(
      'button',
      {
        type: 'button',
        class: `key ${black ? 'black' : 'white'}`,
        'aria-label': fullName(midi),
        tabindex: midi === 60 || (!keys.size && lo > 60) ? '0' : '-1',
        style: { left: `${left}%`, width: `${width}%` },
        onpointerdown: (e) => {
          e.preventDefault();
          btn.setPointerCapture?.(e.pointerId);
          press(midi);
        },
        onpointerup: () => release(midi),
        onpointercancel: () => release(midi),
        onkeydown: (e) => {
          if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            press(midi);
          } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
            e.preventDefault();
            const next = keys.get(order[order.indexOf(midi) + (e.code === 'ArrowRight' ? 1 : -1)]);
            if (next) {
              btn.tabIndex = -1;
              next.btn.tabIndex = 0;
              next.btn.focus();
            }
          }
        },
        onkeyup: (e) => (e.code === 'Enter' || e.code === 'Space') && release(midi),
        oncontextmenu: (e) => e.preventDefault(),
      },
      cap,
      name,
      h('b', { class: 'mark', 'aria-hidden': 'true' }),
    );
    keys.set(midi, { btn, cap });
    return btn;
  };
  const ww = 100 / whites.length;
  whites.forEach((midi, i) => el.append(make(midi, false, i * ww, ww)));
  for (let m = lo; m <= hi; m++) {
    if (!isBlack(m) || !whites.includes(m + 1)) continue;
    el.append(make(m, true, whites.indexOf(m + 1) * ww - ww * 0.3, ww * 0.6));
  }
  for (let m = lo; m <= hi; m++) if (keys.has(m)) order.push(m);
  for (const midi of order) el.append(keys.get(midi).btn); // DOM order = pitch order, for screen readers
  if (![...keys.values()].some((k) => k.btn.tabIndex === 0)) keys.get(order[0]).btn.tabIndex = 0;

  const offs = [
    app.input.on('on', (e) => keys.get(e.midi)?.btn.classList.add('down')),
    app.input.on('off', (e) => keys.get(e.midi)?.btn.classList.remove('down')),
  ];
  const timers = new Set();
  const flash = (midi, kind, ms = 700) => {
    const key = keys.get(midi);
    if (!key) return;
    key.btn.classList.add(kind);
    key.btn.querySelector('.mark').textContent = SYMBOL[kind] || '';
    const id = setTimeout(() => {
      timers.delete(id);
      key.btn.classList.remove(kind);
      key.btn.querySelector('.mark').textContent = '';
    }, ms);
    timers.add(id);
  };
  return {
    el,
    flash,
    /** Light a key the app is playing. */
    light: (midi, ms) => flash(midi, 'lit', ms),
    hint: (midi, on = true) => keys.get(midi)?.btn.classList.toggle('hint', on),
    clearHints: () => keys.forEach((k) => k.btn.classList.remove('hint')),
    /** Show which computer key plays which piano key. */
    setCaps(map) {
      for (const [midi, key] of keys) key.cap.textContent = map?.get(midi) || '';
    },
    destroy() {
      offs.forEach((off) => off());
      timers.forEach(clearTimeout);
    },
  };
}

/** Computer-key labels for the mini keyboard, when a computer keyboard is the likely input. */
function capsFor(kb) {
  const useKeys = !matchMedia('(pointer: coarse)').matches && !app.midi.devices.length;
  kb.setCaps(useKeys ? app.keys.labels(getLang() === 'sv') : null);
}

// ---- the exercises ---------------------------------------------------------------------

function runCards(ui) {
  const cards = T.noteCards(ui.level, ui.rounds, ui.rand, { stats: app.progress.pitch });
  const pitches = {};
  const missed = [];
  let i = 0;
  let right = 0;
  let locked = false;
  app.keys.enabled = false; // letters answer the question here, they do not play notes
  ui.onCleanup(() => (app.keys.enabled = true));

  const staffBox = h('div', { class: 'train-staff' });
  const answers = h('div', { class: 'train-answers', role: 'group', 'aria-label': t('tr.answers') });
  fill(ui.body, staffBox, h('h2', { class: 'train-q' }, t('tr.noter.q')), answers, h('p', { class: 'hint' }, t(app.settings.noteNames === 'solfege' ? 'tr.keys.digits' : 'tr.keys.letters')));

  const show = () => {
    const card = cards[i];
    ui.setProgress(i, cards.length);
    fill(staffBox, snippet({ clef: card.clef, notes: [card.midi], scale: 1.9 * (app.settings.noteSize || 1) }));
    fill(
      answers,
      card.choices.map((pc, k) => h('button', { type: 'button', class: 'btn big answer', dataset: { pc }, onclick: () => answer(pc) }, pcName(pc), h('kbd', { 'aria-hidden': 'true' }, String(k + 1)))),
    );
    locked = false;
    ui.feedback();
  };
  const answer = (pc) => {
    if (locked) return;
    locked = true;
    const card = cards[i];
    const ok = pc === card.answer;
    (pitches[card.midi] ||= [0, 0])[ok ? 0 : 1]++;
    if (ok) right++;
    else missed.push(card.midi);
    for (const btn of answers.children) {
      const value = Number(btn.dataset.pc);
      btn.disabled = true;
      if (value === card.answer) btn.classList.add('good');
      else if (value === pc) btn.classList.add('bad');
    }
    fill(staffBox, snippet({ clef: card.clef, notes: [card.midi], labels: [pcName(card.answer)], colors: [COLOR[ok ? 'good' : 'bad']], scale: 1.9 * (app.settings.noteSize || 1) }, fullName(card.midi)));
    app.synth.play(card.midi, { dur: 0.7, velocity: 0.6, channel: 'piano' });
    ui.feedback(ok ? 'good' : 'bad', t(ok ? 'tr.right.name' : 'tr.wrong.was', { name: pcName(card.answer) }));
    ui.later(next, ok ? 800 : 2000);
  };
  const next = () => {
    i++;
    if (i < cards.length) return show();
    ui.finish({ accuracy: right / cards.length, right, total: cards.length, pitches, hard: [...new Set(missed)] });
  };
  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || locked) return;
    const card = cards[i];
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (digit && card.choices[digit[1] - 1] != null) return answer(card.choices[digit[1] - 1]);
    if (app.settings.noteNames === 'solfege') return;
    const letter = e.key.length === 1 ? e.key.toUpperCase() : '';
    const pc = card.choices.find((c) => !isBlack(c) && (pcName(c) === letter || (letter === 'B' && pcName(c) === 'H') || (letter === 'H' && pcName(c) === 'B')));
    if (pc != null) answer(pc);
  };
  window.addEventListener('keydown', onKey);
  ui.onCleanup(() => window.removeEventListener('keydown', onKey));
  show();
}

function runKeys(ui) {
  const targets = T.keyTargets(ui.level, ui.rounds, ui.rand, { stats: app.progress.pitch });
  // Two octaves at a time, chosen by the clef, so the keys stay wide enough to press.
  const rangeOf = (target) => (ui.level === 1 ? [60, 72] : target.clef === 'bass' ? [36, 60] : [60, 84]);
  let kb = null;
  let kbRange = '';
  ui.onCleanup(() => kb?.destroy());
  const pitches = {};
  const missed = [];
  let i = 0;
  let right = 0;
  let wrong = 0;
  let locked = false;

  const staffBox = h('div', { class: 'train-staff' });
  const name = h('p', { class: 'train-name' });
  const kbBox = h('div', { class: 'mini-kb-wrap' });
  fill(ui.body, staffBox, name, h('h2', { class: 'train-q' }, t('tr.tangent.q')), kbBox, h('p', { class: 'hint' }, t('tr.tangent.hint')));

  const show = () => {
    const target = targets[i];
    ui.setProgress(i, targets.length);
    wrong = 0;
    locked = false;
    const [lo, hi] = rangeOf(target);
    if (kbRange !== `${lo}-${hi}`) {
      kbRange = `${lo}-${hi}`;
      kb?.destroy();
      kb = miniKeyboard({ lo, hi, names: ui.level === 1 ? 'all' : 'c' });
      fill(kbBox, kb.el);
    }
    kb.clearHints();
    app.keys.setBase(target.midi - (((target.midi % 12) + 12) % 12));
    capsFor(kb);
    fill(staffBox, snippet({ clef: target.clef, notes: [target.midi], scale: 1.9 * (app.settings.noteSize || 1) }));
    name.textContent = target.named ? pcName(target.midi % 12) : '';
    ui.feedback();
  };
  const off = app.input.on('on', (e) => {
    if (locked) return;
    const target = targets[i];
    if (e.midi === target.midi) {
      locked = true;
      (pitches[target.midi] ||= [0, 0])[wrong ? 1 : 0]++;
      if (!wrong) right++;
      else missed.push(target.midi);
      kb.flash(e.midi, 'good');
      ui.feedback('good', t(wrong ? 'tr.tangent.found' : 'tr.right.name', { name: fullName(target.midi) }));
      ui.later(next, 750);
      return;
    }
    wrong++;
    kb.flash(e.midi, 'bad');
    const sameName = e.midi % 12 === target.midi % 12;
    const where = t(sameName ? 'tr.tangent.octave' : e.midi < target.midi ? 'tr.tangent.higher' : 'tr.tangent.lower');
    if (wrong >= 2) kb.hint(target.midi);
    ui.feedback('bad', `${t('tr.tangent.pressed', { name: fullName(e.midi) })} ${wrong >= 2 ? t('tr.tangent.shown') : where}`);
  });
  ui.onCleanup(off);
  const next = () => {
    i++;
    if (i < targets.length) return show();
    ui.finish({ accuracy: right / targets.length, right, total: targets.length, pitches, hard: [...new Set(missed)] });
  };
  show();
}

/** A big pad to tap on. Pointer, the space bar, Enter and any piano key all count. */
function tapPad(ui, onTap) {
  const pad = h('button', { type: 'button', class: 'tap-pad', 'aria-label': t('tr.tap.label') }, h('span', { class: 'tap-text' }, t('tr.tap')));
  const ripple = () => {
    pad.classList.remove('hit');
    void pad.offsetWidth; // restart the animation
    pad.classList.add('hit');
  };
  const tap = (time, source, sound) => {
    if (sound) app.synth.play(79, { dur: 0.07, velocity: 0.55, channel: 'piano' });
    ripple();
    onTap(time - (app.settings.latencyMs?.[source] || 0));
  };
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    tap(e.timeStamp || performance.now(), 'touch', true);
  });
  const onKey = (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code !== 'Space' && e.code !== 'Enter' && !/^Key[A-Z]$/.test(e.code)) return;
    const other = e.target instanceof HTMLElement && e.target !== pad && e.target.closest('button, a, input, select, textarea');
    if (other && (e.code === 'Space' || e.code === 'Enter')) return; // that control gets the key
    e.preventDefault();
    tap(e.timeStamp || performance.now(), 'keys', true);
  };
  window.addEventListener('keydown', onKey);
  app.keys.enabled = false;
  const off = app.input.on('on', (e) => tap(e.time, e.source, false));
  ui.onCleanup(() => {
    window.removeEventListener('keydown', onKey);
    off();
    app.keys.enabled = true;
  });
  return {
    el: pad,
    focus: () => pad.focus({ preventScroll: true }),
    beat: () => (pad.classList.remove('beat'), void pad.offsetWidth, pad.classList.add('beat')),
    say: (text) => (pad.querySelector('.tap-text').textContent = text),
  };
}

const msText = (ms) => `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${Math.abs(Math.round(ms))} ms`;

function runPulse(ui) {
  const plan = T.pulsePlan(ui.level, ui.rand);
  const spb = 60 / plan.bpm;
  const total = plan.countIn + plan.beats;
  let t0 = 0;
  let running = false;
  let taps = [];
  let stop = null;
  const status = h('p', { class: 'train-status', 'aria-live': 'polite' }, t('tr.puls.ready'));
  const dots = h('div', { class: 'beat-dots', 'aria-hidden': 'true' });
  const pad = tapPad(ui, (time) => {
    if (!running) return;
    const beat = (time - t0) / 1000 / spb - plan.countIn;
    if (beat > -0.6) taps.push(beat);
  });
  const startBtn = h('button', { type: 'button', class: 'btn primary big', onclick: () => begin() }, icon('play'), t('common.start'));
  const lines = h('div', { class: 'train-lines' });
  fill(
    ui.body,
    h('h2', { class: 'train-q' }, t('tr.puls.q')),
    h('p', { class: 'muted' }, t(plan.silentFrom != null ? 'tr.puls.silent' : 'tr.puls.help', { bpm: plan.bpm, n: plan.beats })),
    status,
    pad.el,
    dots,
    h('div', { class: 'row wrap centre' }, startBtn),
    lines,
  );
  for (let b = 0; b < total; b++) dots.append(h('i', { class: b < plan.countIn ? 'count' : plan.silentFrom != null && b - plan.countIn >= plan.silentFrom ? 'silent' : '' }));

  const begin = () => {
    if (running) return;
    app.synth.ensure();
    running = true;
    taps = [];
    startBtn.hidden = true;
    pad.focus();
    clear(lines);
    for (const dot of dots.children) dot.classList.remove('now', 'done');
    t0 = performance.now() + 700;
    const clicks = [];
    for (let b = 0; b < total; b++) {
      const audible = b < plan.countIn || plan.silentFrom == null || b - plan.countIn < plan.silentFrom;
      if (audible) clicks.push({ at: t0 + b * spb * 1000, play: (when) => app.synth.click(when, b % 4 === 0) });
    }
    scheduleAhead(ui, clicks);
    let shown = -1;
    stop = ui.frame(() => {
      const pos = (performance.now() - t0) / 1000 / spb;
      const index = Math.floor(pos);
      if (index !== shown && index >= 0 && index < total) {
        shown = index;
        for (const [k, dot] of [...dots.children].entries()) {
          dot.classList.toggle('now', k === index);
          dot.classList.toggle('done', k < index);
        }
        const audible = index < plan.countIn || plan.silentFrom == null || index - plan.countIn < plan.silentFrom;
        if (audible) pad.beat();
        if (index < plan.countIn) {
          status.textContent = t('tr.countin', { n: plan.countIn - index });
          pad.say(String(plan.countIn - index));
        } else {
          status.textContent = t(audible ? 'tr.puls.go' : 'tr.puls.keep');
          pad.say(t('tr.tap'));
        }
      }
      if (pos > total + 0.45) end();
    });
  };
  const end = () => {
    stop?.();
    running = false;
    const onsets = Array.from({ length: plan.beats }, (_, b) => b);
    const judged = T.judgeRhythm(onsets, taps, { tol: Math.min(0.45, 0.28 / spb), tight: Math.min(0.2, 0.085 / spb) });
    for (const [k, r] of judged.results.entries()) {
      const dot = dots.children[plan.countIn + k];
      dot.className = `${dot.className} ${TIMING[r.status][1]}`;
      dot.textContent = TIMING[r.status][0];
    }
    const meanMs = judged.meanDelta * spb * 1000;
    const spreadMs = judged.spread * spb * 1000;
    const drift = Math.abs(meanMs) < 30 ? t('tr.puls.centre') : t(meanMs < 0 ? 'tr.puls.rush' : 'tr.puls.drag', { ms: Math.abs(Math.round(meanMs)) });
    const detail = [
      `✓ ${t('tr.time.ontime')}: ${judged.ontime}`,
      judged.early ? `◂ ${t('tr.time.early')}: ${judged.early}` : null,
      judged.late ? `▸ ${t('tr.time.late')}: ${judged.late}` : null,
      judged.missed ? `○ ${t('tr.time.missed')}: ${judged.missed}` : null,
      judged.extra ? `+ ${t('tr.time.extra')}: ${judged.extra}` : null,
      taps.length ? drift : null,
      taps.length >= 3 ? t(spreadMs < 35 ? 'tr.puls.even' : 'tr.puls.uneven', { ms: Math.round(spreadMs) }) : null,
    ].filter(Boolean);
    status.textContent = t('tr.puls.done');
    pad.say(t('tr.tap'));
    ui.later(() => ui.finish({ accuracy: judged.accuracy, right: judged.ontime, total: plan.beats, unit: 'tr.unit.beats', lines: detail, keep: dots }), 900);
  };
}

function runRhythm(ui) {
  const rounds = ui.rounds;
  const scores = [];
  let round = 0;
  let pattern = null;
  let t0 = 0;
  let phase = 'idle';
  let taps = [];
  let stop = null;
  const staffBox = h('div', { class: 'train-staff wide' });
  const status = h('p', { class: 'train-status', 'aria-live': 'polite' });
  const actions = h('div', { class: 'row wrap centre' });
  const pad = tapPad(ui, (time) => {
    if (phase !== 'answer' && phase !== 'listen') return;
    const spb = 60 / pattern.bpm;
    const beat = (time - t0) / 1000 / spb - 4 - pattern.beats;
    if (beat > -0.6) taps.push(beat);
  });
  fill(ui.body, h('h2', { class: 'train-q' }, t('tr.rytm.q')), h('p', { class: 'muted' }, t('tr.rytm.help')), staffBox, status, pad.el, actions);

  const drawPattern = (judged) => {
    let k = 0;
    const marks = pattern.items.map((item) => (item.rest ? null : judged ? judged.results[k++] : (k++, null)));
    fill(
      staffBox,
      snippet(
        {
          notes: pattern.items.map((item) => (item.rest ? null : 71)),
          durations: pattern.items.map((item) => item.d),
          time: pattern.time,
          labels: judged ? marks.map((m) => (m ? TIMING[m.status][0] : null)) : null,
          colors: judged ? marks.map((m) => (m ? COLOR[TIMING[m.status][1]] : null)) : null,
          scale: 1.3 * (app.settings.noteSize || 1),
        },
        t('tr.rytm.staff'),
      ),
    );
  };
  const setup = () => {
    pattern = T.rhythmPattern(ui.level, ui.rand);
    phase = 'idle';
    ui.setProgress(round, rounds);
    drawPattern(null);
    status.textContent = t('tr.rytm.ready');
    pad.say(t('tr.tap'));
    fill(actions, h('button', { type: 'button', class: 'btn primary big', onclick: play }, icon('play'), t('tr.rytm.play')));
    ui.feedback();
  };
  const play = () => {
    if (phase !== 'idle') return;
    app.synth.ensure();
    const spb = 60 / pattern.bpm;
    const L = pattern.beats;
    taps = [];
    phase = 'count';
    clear(actions);
    pad.focus();
    t0 = performance.now() + 600;
    const sounds = [];
    for (let b = 0; b < 4 + 2 * L; b++) sounds.push({ at: t0 + b * spb * 1000, play: (when) => app.synth.click(when, b % 4 === 0) });
    for (const onset of pattern.onsets) sounds.push({ at: t0 + (4 + onset) * spb * 1000, play: (when) => app.synth.play(76, { when, dur: 0.14, velocity: 0.75, channel: 'backing' }) });
    scheduleAhead(ui, sounds);
    let shown = -1;
    stop = ui.frame(() => {
      const pos = (performance.now() - t0) / 1000 / spb;
      const index = Math.floor(pos);
      if (index !== shown && index >= 0) {
        shown = index;
        pad.beat();
        if (index < 4) {
          phase = 'count';
          status.textContent = t('tr.countin', { n: 4 - index });
          pad.say(String(4 - index));
        } else if (index < 4 + L) {
          phase = 'listen';
          status.textContent = `${t('tr.rytm.listen')}${index >= 4 + L - 2 ? ` – ${t('tr.rytm.soon')}` : ''}`;
          pad.say(t('tr.rytm.listen.short'));
        } else if (index < 4 + 2 * L) {
          phase = 'answer';
          status.textContent = t('tr.rytm.go');
          pad.say(t('tr.tap'));
        }
      }
      if (pos > 4 + 2 * L + 0.45) judge();
    });
  };
  const judge = () => {
    stop?.();
    phase = 'done';
    const spb = 60 / pattern.bpm;
    const judged = T.judgeRhythm(pattern.onsets, taps, { tol: Math.min(0.24, 0.22 / spb), tight: Math.min(0.2, 0.09 / spb) });
    scores.push(judged.accuracy);
    drawPattern(judged);
    const good = judged.accuracy >= 0.75;
    const parts = [
      `✓ ${judged.ontime}`,
      judged.early ? `◂ ${t('tr.time.early')} ${judged.early}` : null,
      judged.late ? `▸ ${t('tr.time.late')} ${judged.late}` : null,
      judged.missed ? `○ ${t('tr.time.missed')} ${judged.missed}` : null,
      judged.extra ? `+ ${t('tr.time.extra')} ${judged.extra}` : null,
    ].filter(Boolean);
    status.textContent = parts.join('   ');
    ui.feedback(good ? 'good' : judged.accuracy >= 0.5 ? 'warn' : 'bad', t(good ? 'tr.rytm.good' : judged.accuracy >= 0.5 ? 'tr.rytm.close' : 'tr.rytm.again'));
    round++;
    const last = round >= rounds;
    const nextBtn = h('button', { type: 'button', class: 'btn primary big', onclick: () => (last ? done() : setup()) }, t(last ? 'tr.see.result' : 'common.next'), icon('next'));
    fill(actions, nextBtn);
    nextBtn.focus();
  };
  const done = () => {
    const accuracy = scores.reduce((a, b) => a + b, 0) / scores.length;
    ui.finish({ accuracy, right: scores.filter((s) => s >= 0.75).length, total: scores.length, unit: 'tr.unit.rhythms' });
  };
  setup();
}

function runEar(ui) {
  const rounds = ui.rounds;
  let round = 0;
  let right = 0;
  let q = null;
  let locked = false;
  const missed = {};
  app.keys.enabled = false;
  ui.onCleanup(() => (app.keys.enabled = true));
  const staffBox = h('div', { class: 'train-staff' });
  const answers = h('div', { class: 'train-answers', role: 'group', 'aria-label': t('tr.answers') });
  const listen = h('button', { type: 'button', class: 'btn big listen-btn', onclick: () => play() }, icon('volume'), t('tr.gehor.listen'));
  const question = h('h2', { class: 'train-q' });
  fill(ui.body, question, h('div', { class: 'row centre' }, listen), staffBox, answers, h('p', { class: 'hint' }, t('tr.gehor.hint')));

  const play = () => {
    app.synth.ensure();
    const now = app.synth.time + 0.05;
    app.synth.play(q.notes[0], { when: now, dur: 0.75, velocity: 0.7, channel: 'backing' });
    app.synth.play(q.notes[1], { when: now + 0.85, dur: 0.95, velocity: 0.7, channel: 'backing' });
  };
  const show = () => {
    q = T.earQuestion(ui.level, ui.rand);
    locked = false;
    ui.setProgress(round, rounds);
    question.textContent = t(q.type === 'direction' ? 'tr.gehor.q.dir' : 'tr.gehor.q.int');
    fill(staffBox, h('div', { class: 'ear-wait', 'aria-hidden': 'true' }, icon('ear', 44)));
    fill(
      answers,
      q.choices.map((id, k) => h('button', { type: 'button', class: 'btn big answer', dataset: { id }, onclick: () => answer(id) }, t(`ear.${id}`), h('kbd', { 'aria-hidden': 'true' }, String(k + 1)))),
    );
    ui.feedback();
    if (app.synth.ready) ui.later(play, 250);
  };
  const answer = (id) => {
    if (locked) return;
    locked = true;
    const ok = id === q.answer;
    if (ok) right++;
    else missed[q.answer] = (missed[q.answer] || 0) + 1;
    for (const btn of answers.children) {
      btn.disabled = true;
      if (btn.dataset.id === q.answer) btn.classList.add('good');
      else if (btn.dataset.id === id) btn.classList.add('bad');
    }
    const [a, b] = q.notes;
    const clef = Math.min(a, b) < 55 ? (Math.max(a, b) > 64 ? 'grand' : 'bass') : 'treble';
    fill(staffBox, snippet({ clef, notes: [a, b], durations: 'h', labels: [fullName(a), fullName(b)], colors: [null, COLOR[ok ? 'good' : 'bad']] }, `${fullName(a)}, ${fullName(b)}`));
    play();
    ui.feedback(ok ? 'good' : 'bad', t(ok ? 'tr.right.name' : 'tr.wrong.was', { name: t(`ear.${q.answer}`) }));
    ui.later(next, ok ? 1900 : 2900);
  };
  const next = () => {
    round++;
    if (round < rounds) return show();
    const worst = Object.entries(missed).sort((x, y) => y[1] - x[1]).map(([id]) => t(`ear.${id}`));
    ui.finish({ accuracy: right / rounds, right, total: rounds, lines: worst.length ? [t('tr.gehor.hard', { list: worst.slice(0, 3).join(', ') })] : [] });
  };
  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (digit && q.choices[digit[1] - 1]) return answer(q.choices[digit[1] - 1]);
    if (e.code === 'KeyL') play();
  };
  window.addEventListener('keydown', onKey);
  ui.onCleanup(() => window.removeEventListener('keydown', onKey));
  show();
}

function runEcho(ui) {
  const rounds = ui.rounds;
  const kb = miniKeyboard({ lo: 60, hi: 72, names: 'c' });
  ui.onCleanup(() => kb.destroy());
  const kbBox = h('div', { class: 'mini-kb-wrap' }, kb.el);
  app.keys.setBase(60);
  capsFor(kb);
  const scores = [];
  const pitches = {};
  let round = 0;
  let melody = null;
  let index = 0;
  let firstTry = [];
  let wrong = 0;
  let phase = 'idle';
  const status = h('p', { class: 'train-status', 'aria-live': 'polite' });
  const trail = h('div', { class: 'echo-trail', 'aria-hidden': 'true' });
  const actions = h('div', { class: 'row wrap centre' });
  fill(ui.body, h('h2', { class: 'train-q' }, t('tr.harma.q')), h('p', { class: 'muted' }, t(ui.level <= 2 ? 'tr.harma.help' : 'tr.harma.help.ear')), status, trail, kbBox, actions);

  const drawTrail = () =>
    fill(
      trail,
      melody.notes.map((_, k) => h('i', { class: k < index ? (firstTry[k] ? 'good' : 'warn') : k === index && phase === 'answer' ? 'now' : '' }, k < index ? (firstTry[k] ? '✓' : '~') : '')),
    );
  const listen = () => {
    if (phase === 'listen') return;
    app.synth.ensure();
    phase = 'listen';
    status.textContent = t('tr.harma.listen');
    kb.clearHints();
    const spb = 60 / melody.bpm;
    const start = app.synth.time + 0.15;
    melody.notes.forEach((midi, k) => {
      app.synth.play(midi, { when: start + k * spb, dur: spb * 0.9, velocity: 0.7, channel: 'backing' });
      if (ui.level <= 2) ui.later(() => kb.light(midi, spb * 800), 150 + k * spb * 1000);
    });
    ui.later(
      () => {
        phase = 'answer';
        status.textContent = t('tr.harma.go');
        kb.hint(melody.notes[index]);
        drawTrail();
      },
      150 + melody.notes.length * spb * 1000,
    );
  };
  const setup = () => {
    melody = T.echoMelody(ui.level, ui.rand);
    index = 0;
    wrong = 0;
    firstTry = melody.notes.map(() => true);
    phase = 'idle';
    ui.setProgress(round, rounds);
    ui.feedback();
    drawTrail();
    status.textContent = t('tr.harma.ready');
    fill(actions, h('button', { type: 'button', class: 'btn primary big', onclick: () => (fill(actions, h('button', { type: 'button', class: 'btn', onclick: listen }, icon('volume', 16), t('tr.harma.again'))), listen()) }, icon('play'), t('tr.gehor.listen')));
  };
  const off = app.input.on('on', (e) => {
    if (phase !== 'answer') return;
    const want = melody.notes[index];
    if (e.midi !== want) {
      wrong++;
      firstTry[index] = false;
      kb.flash(e.midi, 'bad');
      if (wrong >= 3) kb.hint(want);
      ui.feedback('bad', t(wrong >= 3 ? 'tr.tangent.shown' : e.midi < want ? 'tr.tangent.higher' : 'tr.tangent.lower'));
      return;
    }
    (pitches[want] ||= [0, 0])[firstTry[index] ? 0 : 1]++;
    kb.flash(want, 'good');
    kb.clearHints();
    index++;
    wrong = 0;
    ui.feedback();
    drawTrail();
    if (index < melody.notes.length) return;
    phase = 'done';
    const ok = firstTry.filter(Boolean).length;
    scores.push(ok / melody.notes.length);
    ui.feedback(ok === melody.notes.length ? 'good' : 'warn', t(ok === melody.notes.length ? 'tr.harma.perfect' : 'tr.harma.some', { n: ok, total: melody.notes.length }));
    round++;
    const last = round >= rounds;
    const nextBtn = h('button', { type: 'button', class: 'btn primary big', onclick: () => (last ? done() : setup()) }, t(last ? 'tr.see.result' : 'common.next'), icon('next'));
    fill(actions, nextBtn);
  });
  ui.onCleanup(off);
  const done = () => {
    const accuracy = scores.reduce((a, b) => a + b, 0) / scores.length;
    ui.finish({ accuracy, right: scores.filter((s) => s === 1).length, total: scores.length, unit: 'tr.unit.melodies', pitches });
  };
  setup();
}

/** Warm-ups, sight-reading and demonstrations use the real player. */
async function runPlayer(ui, { song, title, subtitle, mode, hands, view, again, intro }) {
  const { Player } = await import('./player-core.js');
  if (ui.gone) return;
  const score = buildScore(song, { arrangement: 'original' });
  const holder = h('div', { class: 'train-player' });
  ui.wide();
  fill(ui.body, intro || null, holder);
  const player = new Player(holder, {
    score,
    title,
    subtitle: subtitle ?? `${t('common.level')} ${ui.level}`,
    mode,
    hands,
    view,
    compact: true,
    lockMode: true, // a training session never changes the mode the student has chosen for songs
    activity: { id: `train:${ui.trainer.id}`, kind: 'training' },
    onFinish: (result) => {
      if (!result) return ui.watched?.();
      ui.saveLevel(result.quality ?? result.accuracy ?? 0, result.stars);
    },
    onExit: () => ui.leave(),
    resultActions: again ? () => [h('button', { type: 'button', class: 'btn', onclick: () => ui.restart() }, icon('refresh', 16), t(again))] : null,
    onDone: () => (ui.onDone ? ui.onDone() : ui.leave()),
    doneLabel: ui.onDone ? 'common.next' : 'common.done',
  });
  ui.onCleanup(() => player.destroy());
  return player;
}

function runWarmup(ui) {
  const song = T.warmup(ui.trainer.id, ui.level);
  return runPlayer(ui, {
    song,
    title: t(`tr.${ui.trainer.id}`),
    mode: 'wait',
    view: 'both',
    hands: song.rh && song.lh ? 'both' : undefined,
    intro: h('p', { class: 'muted train-intro' }, t('tr.warmup.help')),
  });
}

function runSight(ui) {
  const song = T.sightPhrase(ui.level, ui.rand);
  return runPlayer(ui, {
    song,
    title: t('tr.avista'),
    mode: 'wait',
    view: 'both',
    again: 'tr.avista.new',
    intro: h('p', { class: 'muted train-intro' }, t('tr.avista.help')),
  });
}

async function runDemo(ui) {
  const demo = T.DEMOS[ui.level - 1];
  const kid = app.isChild;
  const caption = h('p', { class: 'demo-caption', 'aria-live': 'polite' }, tx(demo.captions[0].text, kid));
  const list = h(
    'ol',
    { class: 'demo-transcript' },
    demo.captions.map((c) => h('li', {}, tx(c.text, kid))),
  );
  const menu = h(
    'nav',
    { class: 'demo-menu', 'aria-label': t('tr.teknik.all') },
    T.DEMOS.map((d, k) => h('a', { class: `chip${k === ui.level - 1 ? ' on' : ''}`, href: `#/trana/teknik?niva=${k + 1}`, 'aria-current': k === ui.level - 1 ? 'true' : null }, tx(d.title))),
  );
  const tryBtn = h('button', { type: 'button', class: 'btn' }, icon('hand', 16), t('tr.teknik.try'));
  const intro = h(
    'div',
    { class: 'demo-intro' },
    menu,
    h('h2', {}, tx(demo.title)),
    caption,
    h('div', { class: 'row wrap' }, tryBtn),
    h('p', { class: 'hint' }, icon('info', 14), ' ', t('tr.teknik.note')),
  );
  let seen = false;
  ui.watched = () => {
    if (seen) return;
    seen = true;
    ui.saveLevel(0, 0);
  };
  const player = await runPlayer(ui, { song: demo.song, title: tx(demo.title), subtitle: t('tr.teknik'), mode: 'listen', view: 'fall', intro });
  if (!player) return;
  add(ui.body, h('h3', { class: 'demo-h' }, t('tr.teknik.text')), list);
  tryBtn.onclick = () => {
    player.setMode('wait');
    player.restart();
  };
  let current = demo.captions[0];
  ui.frame(() => {
    const now = T.captionAt(demo, player.clock.beat) || demo.captions[0];
    if (now === current) return;
    current = now;
    caption.textContent = tx(now.text, kid);
    [...list.children].forEach((li, k) => li.classList.toggle('now', demo.captions[k] === now));
  });
}

const RUNNERS = { cards: runCards, keys: runKeys, pulse: runPulse, rhythm: runRhythm, ear: runEar, echo: runEcho, warmup: runWarmup, sight: runSight, demo: runDemo };

// ---- one session ------------------------------------------------------------------------

/**
 * @param {HTMLElement} view
 * @param {object} trainer one of T.TRAINERS
 * @param {{navigate:Function, query:object}} ctx
 * @param {{level?:number, short?:boolean, onDone?:() => void, step?:string, live:{stop:Function|null}}} opts
 */
function runSession(view, trainer, ctx, opts) {
  const { navigate, query } = ctx;
  const cLevel = T.courseLevel(app.content.course, app.progress.lessons);
  const state = T.levelState(trainer, app.progress.training[trainer.id], cLevel);
  const wanted = Math.round(Number(opts.level ?? query.niva)) || state.current;
  const level = Math.max(1, Math.min(state.unlocked, wanted));
  const cleanups = [];
  const timers = new Set();
  // Practice time is the time the student is active: a pause of more than
  // 20 seconds between two actions is not counted.
  let activeMs = 0;
  let lastActive = performance.now();
  const touch = () => {
    const now = performance.now();
    activeMs += Math.min(now - lastActive, 20000);
    lastActive = now;
  };
  window.addEventListener('pointerdown', touch, true);
  window.addEventListener('keydown', touch, true);
  cleanups.push(() => {
    window.removeEventListener('pointerdown', touch, true);
    window.removeEventListener('keydown', touch, true);
  }, app.input.on('on', touch));
  const seed = query.seed ? T.hashSeed(query.seed) : (Date.now() ^ Math.floor(Math.random() * 2 ** 31)) >>> 0;

  const bar = h('div', { class: 'train-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-label': t('tr.progress') }, h('i'));
  const body = h('section', { class: 'card train-body' });
  const feedback = h('p', { class: 'train-feedback', role: 'status', 'aria-live': 'polite' });
  const levels = h('div', { class: 'train-levels', role: 'group', 'aria-label': t('common.level') });
  const drawLevels = (unlocked) =>
    fill(
      levels,
      trainer.kind === 'demo'
        ? null
        : Array.from({ length: trainer.levels }, (_, k) => {
          const n = k + 1;
          const locked = n > unlocked;
          return h(
            'button',
            {
              type: 'button',
              class: `chip small${n === level ? ' on' : ''}`,
              disabled: locked,
              'aria-pressed': String(n === level),
              'aria-label': locked ? t('tr.level.locked', { n, prev: n - 1 }) : `${t('common.level')} ${n}`,
              title: locked ? t('tr.level.locked', { n, prev: n - 1 }) : `${t('common.level')} ${n}`,
              onclick: () => navigate(`#/trana/${trainer.id}?niva=${n}`, { replace: true }),
            },
            locked ? icon('lock', 12) : null,
            String(n),
          );
        }),
    );
  drawLevels(state.unlocked);
  const page = h(
    'div',
    { class: `page train-session kind-${trainer.kind}` },
    h(
      'header',
      { class: 'train-head' },
      h('a', { class: 'icon-btn', href: '#/trana', 'aria-label': t('common.back'), title: t('common.back') }, icon('back')),
      h('div', { class: 'grow' }, h('h1', {}, t(`tr.${trainer.id}`)), h('p', { class: 'muted small' }, opts.step ? `${opts.step} · ` : '', trainer.kind === 'demo' ? t('tr.teknik.sub') : t(`tr.${trainer.id}.lv${level}`))),
      levels,
    ),
    bar,
    body,
    feedback,
  );

  const ui = {
    trainer,
    level,
    body,
    rand: T.rng(seed),
    rounds: opts.short ? SHORT[trainer.kind] || trainer.rounds : trainer.rounds,
    gone: false,
    onDone: opts.onDone || null,
    feedback(kind, text) {
      feedback.className = `train-feedback ${kind || ''}`;
      if (!text) return clear(feedback);
      fill(feedback, h('span', { class: 'sym', 'aria-hidden': 'true' }, SYMBOL[kind] || ''), ' ', text);
    },
    setProgress(i, n) {
      bar.setAttribute('aria-valuemax', String(n));
      bar.setAttribute('aria-valuenow', String(i));
      bar.firstChild.style.width = `${(100 * i) / n}%`;
    },
    later(fn, ms) {
      const id = setTimeout(() => {
        timers.delete(id);
        if (!ui.gone) fn();
      }, ms);
      timers.add(id);
    },
    /**
     * Call fn about 30 times a second until the returned function is called.
     * A timer, not requestAnimationFrame: the count-in and the end of a round
     * must go on even when the browser has stopped drawing the window.
     */
    frame(fn) {
      const id = setInterval(() => !ui.gone && fn(), 33);
      const stop = () => clearInterval(id);
      cleanups.push(stop);
      return stop;
    },
    onCleanup: (fn) => cleanups.push(fn),
    wide() {
      page.classList.add('wide');
      bar.hidden = true;
    },
    leave: () => navigate('#/trana'),
    restart() {
      stop();
      runSession(view, trainer, ctx, { ...opts, level });
    },
    /** Save the level result (the attempt itself is saved separately). Returns what changed. */
    saveLevel(accuracy, starsN) {
      const before = T.levelState(trainer, app.progress.training[trainer.id], cLevel);
      app.updateProgress((p) => {
        p.training[trainer.id] = T.applyResult(p.training[trainer.id], level, { accuracy, stars: starsN, at: Date.now() });
      });
      const after = T.levelState(trainer, app.progress.training[trainer.id], cLevel);
      drawLevels(after.unlocked);
      return { unlocked: after.unlocked > before.unlocked ? after.unlocked : null, state: after };
    },
    finish(result) {
      const accuracy = Math.max(0, Math.min(1, result.accuracy || 0));
      const starsN = T.starsForAccuracy(accuracy);
      touch();
      const durationSec = Math.max(1, Math.min(900, Math.round(activeMs / 1000)));
      const seen = app.input.lastSeen;
      const source = Object.keys(seen).sort((a, b) => seen[b] - seen[a])[0] || 'touch';
      const change = ui.saveLevel(accuracy, starsN);
      app.recordAttempt({ activityId: `train:${trainer.id}`, kind: 'training', trainer: trainer.id, level, stars: starsN, accuracy, durationSec, finished: true, source, pitches: result.pitches || {} });
      showResult({ ...result, accuracy, stars: starsN, change });
    },
  };

  const showResult = (r) => {
    ui.setProgress(1, 1);
    ui.feedback();
    const canNext = level < r.change.state.unlocked && level < trainer.levels;
    const primary = ui.onDone
      ? h('button', { type: 'button', class: 'btn primary big', onclick: () => ui.onDone() }, t('common.next'), icon('next'))
      : h('a', { class: 'btn primary big', href: '#/trana' }, t('common.done'));
    fill(
      body,
      h(
        'div',
        { class: 'train-result' },
        h('div', { class: 'result-stars' }, stars(r.stars, 3, 44)),
        h('h2', {}, t(`tr.res.${r.stars}`)),
        h('p', { class: 'lead' }, t(r.unit || 'tr.unit.right', { n: r.right, total: r.total }), ' · ', `${Math.round(r.accuracy * 100)} %`),
        r.keep || null,
        r.lines?.length ? h('ul', { class: 'train-lines' }, r.lines.map((line) => h('li', {}, line))) : null,
        r.hard?.length ? h('p', {}, icon('bulb', 16), ' ', t('tr.hard', { notes: r.hard.map(fullName).join(', ') })) : null,
        r.change.unlocked ? h('p', { class: 'unlocked' }, icon('sparkles', 18), ' ', t('tr.unlocked', { n: r.change.unlocked })) : r.stars < 2 && level < trainer.levels && trainer.unlock !== 'open' ? h('p', { class: 'muted small' }, t('tr.unlock.rule')) : null,
        h('p', { class: 'measure-note hint' }, icon('info', 14), ' ', t(`tr.measures.${trainer.kind}`)),
        h(
          'div',
          { class: 'row wrap centre' },
          h('button', { type: 'button', class: 'btn', onclick: () => ui.restart() }, icon('restart', 16), t('tr.again')),
          canNext && !ui.onDone ? h('button', { type: 'button', class: 'btn', onclick: () => navigate(`#/trana/${trainer.id}?niva=${level + 1}`, { replace: true }) }, icon('up', 16), t('tr.next.level')) : null,
          primary,
        ),
      ),
    );
    body.querySelector('.btn.primary')?.focus();
  };

  const stop = () => {
    ui.gone = true;
    timers.forEach(clearTimeout);
    timers.clear();
    while (cleanups.length) cleanups.pop()();
    app.keys.enabled = true;
    app.synth.stopAll(['backing', 'click']);
  };
  opts.live.stop = stop;
  fill(view, page);
  view.scrollTop = 0;
  Promise.resolve(RUNNERS[trainer.kind](ui)).catch((err) => {
    console.error(err);
    fill(body, h('div', { class: 'empty' }, t('common.soon'), h('br'), h('a', { href: '#/trana' }, t('common.back'))));
  });
}

// ---- today's session -----------------------------------------------------------------

function dailyPlanFor(place) {
  const key = `tonfall:dagens:${app.profile.id}:${dayKey(Date.now())}:${place}`;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (Array.isArray(saved) && saved.every((s) => T.trainerById(s.id))) return saved;
  } catch {
    // start a new plan
  }
  const plan = T.dailyPlan({ progress: app.progress, attempts: app.store.getAttempts(app.profile.id), course: app.content.course, now: Date.now(), place });
  try {
    sessionStorage.setItem(key, JSON.stringify(plan));
  } catch {
    // private mode: the plan is simply made again
  }
  return plan;
}

function daily(view, ctx, live) {
  const place = ['go', 'piano'].includes(ctx.query.plats) ? ctx.query.plats : 'any';
  const plan = dailyPlanFor(place);
  const step = Math.max(0, Math.round(Number(ctx.query.steg)) || 0);
  const suffix = place === 'any' ? '' : `&plats=${place}`;
  if (step < plan.length) {
    const s = plan[step];
    runSession(view, T.trainerById(s.id), ctx, {
      level: s.level,
      short: true,
      step: t('tr.daily.step', { n: step + 1, total: plan.length }),
      onDone: () => ctx.navigate(`#/trana/dagens?steg=${step + 1}${suffix}`),
      live,
    });
    return;
  }
  const now = Date.now();
  const today = todayProgress(app.progress.days, app.settings.habit, now);
  const run = streak(app.progress.days, app.settings.habit, now);
  fill(
    view,
    h(
      'div',
      { class: 'page train-session' },
      h(
        'section',
        { class: 'card train-body train-result' },
        h('div', { class: 'done-mark', 'aria-hidden': 'true' }, icon('check', 56)),
        h('h1', {}, t('tr.daily.done')),
        h('p', { class: 'lead' }, today.met ? t('tr.today.met', { min: minutes(today.sec) }) : t('tr.today.left', { min: minutes(today.sec), goal: minutes(today.goalSec) })),
        h('p', {}, icon('flame', 18), ' ', streakText(run)),
        h('div', { class: 'row wrap centre' }, h('a', { class: 'btn', href: '#/framsteg' }, icon('chart', 16), t('nav.progress')), h('a', { class: 'btn', href: '#/trana' }, t('tr.more')), h('a', { class: 'btn primary big', href: '#/' }, icon('music'), t('tr.play.song'))),
      ),
    ),
  );
}

export default function mount(view, ctx) {
  const live = { stop: null };
  const id = ctx.params.id;
  if (!id) overview(view, ctx);
  else if (id === 'dagens') daily(view, ctx, live);
  else {
    const trainer = T.trainerById(id);
    if (!trainer) {
      ctx.navigate('#/trana', { replace: true });
      return null;
    }
    runSession(view, trainer, ctx, { live });
  }
  return () => live.stop?.();
}
