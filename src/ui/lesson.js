// Route #/lektion/<id>: one lesson, shown as a row of short steps –
// explanation, demonstration, guided exercise, musical application and a
// final performance (the checkpoint). Also exports the lesson illustrations
// (keyboard, hand, staff, posture, rhythm) used by the placement test.
import { app } from '../app.js';
import { h, s, icon, clear, add, fill, loadCss, stars } from './dom.js';
import { t, tx } from '../i18n.js';
import { Player } from './player-core.js';
import { label as noteLabel, parsePitch, isBlack } from '../core/theory.js';
import { parseDuration } from '../core/notation.js';
import { indexCourse, lessonState, nextLesson, saveStep, completeLesson, buildStepScore, isCheckpoint, DEFAULT_MODE } from '../core/course.js';
import { requirementText } from './course-strings.js';

loadCss('src/ui/course.css');

const RH = '#ffb648';
const LH = '#6ea0ff';
const INK = '#15161f';

// ---- illustrations ----------------------------------------------------------------

export const midiOf = (pitch) => (typeof pitch === 'number' ? pitch : parsePitch(pitch).midi);
export const nameOf = (midi) => noteLabel(midi, app.settings.noteNames);
const txt = (x, y, text, attrs = {}) => {
  const el = s('text', { x, y, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 650, 'font-family': 'inherit', ...attrs });
  el.textContent = text;
  return el;
};

/**
 * A drawn keyboard with highlighted keys.
 * art: { from, to, mark, markL, fingers, fingersL, labels: 'marked'|'all'|'none', groups }
 * opts.interactive: keys can be pressed with touch/mouse (onDown/onUp get the MIDI pitch).
 * opts.latch: a press toggles the key, so a chord can be built with one finger or a mouse.
 */
export function keysArt(art, { interactive = false, latch = false, onDown, onUp } = {}) {
  let lo = midiOf(art.from || 'C4');
  let hi = midiOf(art.to || 'C5');
  if (isBlack(lo)) lo--;
  if (isBlack(hi)) hi++;
  const right = new Map((art.mark || []).map((p, i) => [midiOf(p), art.fingers?.[i] ?? null]));
  const left = new Map((art.markL || []).map((p, i) => [midiOf(p), art.fingersL?.[i] ?? null]));
  const labels = art.labels || 'marked';
  const W = 36;
  const H = 122;
  const BW = 22;
  const BH = 76;
  const top = art.groups || right.size || left.size ? 30 : 6;
  const whites = [];
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
  const xOf = new Map(whites.map((m, i) => [m, 1 + i * W]));
  const width = whites.length * W + 2;
  const svg = s('svg', { viewBox: `0 0 ${width} ${top + H + 4}`, class: `art-keys${interactive ? ' interactive' : ''}`, role: interactive ? 'group' : 'img', style: `max-width:${Math.min(760, Math.max(240, whites.length * 46))}px` });
  const marked = [...left.keys(), ...right.keys()].sort((a, b) => a - b);
  svg.setAttribute('aria-label', marked.length ? t('lesson.art.keys.marked', { names: marked.map((m) => `${nameOf(m)}${left.has(m) ? ` (${t('hand.L')})` : right.size && left.size ? ` (${t('hand.R')})` : ''}`).join(', ') }) : t('lesson.art.keys'));

  const press = (el, midi) => {
    if (!interactive) return;
    el.style.cursor = 'pointer';
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (latch) return void (el.classList.toggle('down') ? onDown : onUp)?.(midi);
      el.setPointerCapture?.(e.pointerId);
      el.classList.add('down');
      onDown?.(midi);
    });
    const up = () => {
      if (latch || !el.classList.contains('down')) return;
      el.classList.remove('down');
      onUp?.(midi);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  };
  const badge = (cx, cy, midi, dark) => {
    const isLeft = left.has(midi);
    const finger = isLeft ? left.get(midi) : right.get(midi);
    const g = s('g', { 'pointer-events': 'none' });
    // the finger number sits above the key, the note name on it
    if (finger) g.append(s('circle', { cx, cy: top - 15, r: 10.5, fill: isLeft ? LH : RH }), txt(cx, top - 10.5, String(finger), { fill: INK, 'font-size': 13, 'font-weight': 750 }));
    else g.append(s('path', { d: `M${cx - 6} ${top - 17}h12l-6 9z`, fill: isLeft ? LH : RH }));
    // left-hand keys carry a stripe as well as the colour
    if (isLeft) g.append(s('rect', { x: cx - 1.5, y: cy - 24, width: 3, height: 16, rx: 1.5, fill: dark ? '#fff' : INK, opacity: 0.75 }));
    return g;
  };

  for (const m of whites) {
    const x = xOf.get(m);
    const on = left.has(m) || right.has(m);
    const key = s('rect', { x, y: top, width: W - 2, height: H, rx: 5, fill: on ? (left.has(m) ? LH : RH) : '#f8f6ef', stroke: '#2a2d44', 'stroke-width': 1.2, class: 'key white', 'data-midi': m });
    press(key, m);
    svg.append(key);
    if (labels === 'all' || (labels === 'marked' && on)) svg.append(txt(x + W / 2 - 1, top + H - 12, nameOf(m), { fill: INK, 'pointer-events': 'none' }));
    if (on) svg.append(badge(x + W / 2 - 1, top + H - 30, m, false));
  }
  const blacks = [];
  for (let m = lo; m <= hi; m++) {
    if (!isBlack(m) || !xOf.has(m - 1)) continue;
    const x = xOf.get(m - 1) + W - 1 - BW / 2;
    blacks.push({ m, x });
    const on = left.has(m) || right.has(m);
    const key = s('rect', { x, y: top, width: BW, height: BH, rx: 3.5, fill: on ? (left.has(m) ? LH : RH) : '#191b2c', stroke: '#0b0c16', 'stroke-width': 1, class: 'key black', 'data-midi': m });
    press(key, m);
    svg.append(key);
    if (on) {
      svg.append(badge(x + BW / 2, top + BH - 16, m, false));
      if (labels !== 'none') svg.append(txt(x + BW / 2, top + BH - 8, nameOf(m), { fill: INK, 'font-size': nameOf(m).length > 2 ? 8 : 10.5, 'pointer-events': 'none' }));
    }
  }
  if (art.groups) {
    // brackets over the groups of two and three black keys
    let group = [];
    const flush = () => {
      if (group.length === 2 || group.length === 3) {
        const x1 = group[0].x - 2;
        const x2 = group.at(-1).x + BW + 2;
        const y = top - 5;
        svg.append(
          s('path', { d: `M${x1} ${y + 3}v-4h${x2 - x1}v4`, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.85 }),
          txt((x1 + x2) / 2, y - 7, String(group.length), { fill: 'currentColor', 'font-size': 14, 'font-weight': 750 }),
        );
      }
      group = [];
    };
    for (const b of blacks) {
      if (group.length && b.m - group.at(-1).m > 2) flush();
      group.push(b);
    }
    flush();
  }
  return svg;
}

/** A hand seen from above with the finger numbers. art: { hand: 'R'|'L'|'both', mark, numbers } */
function oneHand(hand, mark = [], numbers = true) {
  const mirror = hand === 'L';
  const X = (x) => (mirror ? 200 - x : x);
  // right hand: thumb to the left, as you see your own hand on the keys
  const fingers = [
    { n: 1, from: [70, 152], to: [28, 112] },
    { n: 2, from: [78, 122], to: [66, 46] },
    { n: 3, from: [100, 116], to: [100, 28] },
    { n: 4, from: [122, 120], to: [134, 44] },
    { n: 5, from: [140, 130], to: [162, 76] },
  ];
  const name = t(`lesson.art.hand.${hand}`);
  const svg = s('svg', { viewBox: '0 0 200 232', class: 'art-hand', role: 'img', 'aria-label': t('lesson.art.hand.label', { hand: name }) });
  const skin = '#e6e1f5';
  const g = s('g', { stroke: skin, 'stroke-width': 21, 'stroke-linecap': 'round' });
  for (const f of fingers) g.append(s('line', { x1: X(f.from[0]), y1: f.from[1], x2: X(f.to[0]), y2: f.to[1] }));
  svg.append(g, s('rect', { x: X(150) < X(62) ? X(150) : X(62), y: 108, width: 88, height: 84, rx: 30, fill: skin }));
  for (const f of fingers) {
    const on = mark.includes(f.n);
    const cx = X(f.to[0]);
    const cy = f.to[1];
    svg.append(s('circle', { cx, cy, r: on ? 14 : 11.5, fill: on ? (hand === 'L' ? LH : RH) : '#23264a', stroke: on ? INK : 'none', 'stroke-width': 2 }));
    svg.append(txt(cx, cy + 5, numbers ? String(f.n) : on ? '?' : '', { fill: on ? INK : '#fff', 'font-size': 14, 'font-weight': 750 }));
  }
  svg.append(txt(100, 222, name, { fill: 'currentColor', 'font-size': 14 }));
  return svg;
}

function handArt(art) {
  const hands = art.hand === 'both' ? ['L', 'R'] : [art.hand || 'R'];
  return h('div', { class: 'art-hands' }, hands.map((hand) => oneHand(hand, art.mark || [], art.numbers !== false)));
}

function postureArt() {
  const svg = s('svg', { viewBox: '0 0 340 230', class: 'art-posture', role: 'img', 'aria-label': t('lesson.art.posture') });
  const line = (d, extra = {}) => s('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...extra });
  const guide = (d) => s('path', { d, fill: 'none', stroke: RH, 'stroke-width': 2, 'stroke-dasharray': '2 6', 'stroke-linecap': 'round' });
  svg.append(
    line('M18 204H322', { 'stroke-width': 2, opacity: 0.45 }), // floor
    // piano
    s('rect', { x: 226, y: 74, width: 80, height: 130, rx: 8, fill: 'none', stroke: 'currentColor', 'stroke-width': 4, opacity: 0.8 }),
    s('rect', { x: 188, y: 118, width: 42, height: 10, rx: 3, fill: '#f8f6ef', stroke: INK, 'stroke-width': 1.5 }),
    // bench
    line('M84 152H150M92 152V204M142 152V204', { 'stroke-width': 4, opacity: 0.8 }),
    // person
    s('circle', { cx: 126, cy: 50, r: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 5 }),
    line('M122 70L114 146'), // back
    line('M114 146L172 150L176 200L198 201'), // leg and foot
    line('M122 84L134 122L196 120'), // arm
    // guides
    guide('M104 60L96 150'),
    guide('M134 106H200'),
    guide('M168 216H206'),
  );
  svg.append(
    txt(52, 104, t('lesson.art.posture.back'), { fill: RH, 'font-size': 12.5 }),
    txt(150, 68, t('lesson.art.posture.arm'), { fill: RH, 'font-size': 12.5, 'text-anchor': 'start' }),
    txt(250, 222, t('lesson.art.posture.feet'), { fill: RH, 'font-size': 12.5 }),
  );
  return svg;
}

function staffArt(art, glyphs) {
  const notes = (art.notes || []).map((entry) => (entry == null ? null : Array.isArray(entry) ? entry.map(midiOf) : midiOf(entry)));
  const names = notes.map((n) => (n == null ? t('lesson.art.rest') : Array.isArray(n) ? n.map(nameOf).join('+') : nameOf(n)));
  const labels = Array.isArray(art.labels) ? art.labels.map((l) => tx(l)) : art.labels === 'names' ? names : null;
  if (!glyphs?.staffSnippet) return h('p', { class: 'art-fallback' }, names.join(' – '));
  const svg = glyphs.staffSnippet({ clef: art.clef || 'treble', notes, fifths: art.fifths || 0, time: art.time || null, durations: art.durations || 'q', labels, scale: (art.scale || 1.25) * (app.settings.noteSize || 1) });
  svg.setAttribute('aria-label', t('lesson.art.staff', { names: (labels || names).join(', ') }));
  return h('div', { class: 'art-paper' }, svg);
}

/** Rhythm as blocks on a beat ruler. art: { time, pattern: ['q','rq','h',…], labels } */
function beatsArt(art) {
  const [num, den] = String(art.time || '4/4').split('/').map(Number);
  const perBar = (num * 4) / den;
  const U = 46;
  const items = [];
  let pos = 0;
  for (const token of art.pattern || []) {
    const rest = String(token).startsWith('r');
    const beats = parseDuration(String(token).replace(/^r/, ''));
    items.push({ pos, beats, rest });
    pos += beats;
  }
  const total = Math.max(perBar, Math.ceil(pos / perBar - 1e-6) * perBar);
  const width = total * U + 12;
  const said = items.map((it) => `${it.rest ? `${t('lesson.art.rest')} ` : ''}${it.beats}`).join(', ');
  const svg = s('svg', { viewBox: `0 0 ${width} 92`, class: 'art-beats', role: 'img', 'aria-label': t('lesson.art.beats', { text: said }), style: `max-width:${Math.min(760, width * 1.5)}px` });
  items.forEach((it, i) => {
    const x = 6 + it.pos * U + 2;
    const w = it.beats * U - 4;
    svg.append(
      s('rect', { x, y: 8, width: w, height: 34, rx: 9, fill: it.rest ? 'none' : RH, stroke: it.rest ? 'currentColor' : 'none', 'stroke-width': 1.6, 'stroke-dasharray': it.rest ? '4 4' : null, opacity: it.rest ? 0.7 : 1 }),
    );
    const lab = art.labels?.[i] ? tx(art.labels[i]) : it.rest ? t('lesson.art.rest') : '';
    if (lab && w > 26) svg.append(txt(x + w / 2, 30, lab, { fill: it.rest ? 'currentColor' : INK, 'font-size': w < 44 ? 10 : 12.5 }));
  });
  // ruler: one number per beat, restarting in each bar
  const beatLen = den === 8 && num % 3 === 0 && num > 3 ? 1.5 : 4 / den;
  for (let b = 0, n = 0; b < total - 1e-6; b += beatLen, n++) {
    const inBar = Math.round((b % perBar) / beatLen);
    const x = 6 + b * U;
    const first = inBar === 0;
    svg.append(s('line', { x1: x, x2: x, y1: first ? 2 : 46, y2: first ? 70 : 58, stroke: 'currentColor', 'stroke-width': first ? 2 : 1.2, opacity: first ? 0.8 : 0.45 }));
    svg.append(txt(x + (beatLen * U) / 2, 76, String(inBar + 1), { fill: 'currentColor', 'font-size': first ? 16 : 14, 'font-weight': first ? 800 : 600, opacity: first ? 1 : 0.75 }));
  }
  svg.append(s('line', { x1: 6 + total * U, x2: 6 + total * U, y1: 2, y2: 70, stroke: 'currentColor', 'stroke-width': 2, opacity: 0.8 }));
  return svg;
}

/** Any illustration from course.json as a <figure>. */
export function renderArt(art, glyphs) {
  if (!art) return null;
  const body = art.kind === 'keys' ? keysArt(art) : art.kind === 'hand' ? handArt(art) : art.kind === 'posture' ? postureArt() : art.kind === 'staff' ? staffArt(art, glyphs) : art.kind === 'beats' ? beatsArt(art) : null;
  if (!body) return null;
  return h('figure', { class: `art art-${art.kind}` }, body, art.caption ? h('figcaption', {}, tx(art.caption, app.isChild)) : null);
}

// ---- the player inside a lesson -----------------------------------------------------

/**
 * The player as a lesson uses it:
 * - the lesson decides whether the generated accompaniment plays, not the setting
 * - the computer keyboard starts in the octave nearest middle C that reaches the
 *   notes, so that A S D F G is C D E F G whenever the music allows it
 */
class LessonPlayer extends Player {
  _prepare() {
    super._prepare();
    const force = this.o.accompaniment;
    if (force != null) for (const track of this.tracks || []) if (track.channel === 'acc') track.on = () => force;
    const midis = (this.practiced.length ? this.practiced : this.score.notes).map((n) => n.midi);
    const reach = (base) => midis.filter((m) => m >= base && m <= base + 17).length;
    let best = app.keys.base;
    for (let base = 24; base <= 96; base += 12) {
      if (reach(base) > reach(best) || (reach(base) === reach(best) && Math.abs(base - 60) < Math.abs(best - 60))) best = base;
    }
    if (best !== app.keys.base) {
      app.keys.setBase(best);
      this._keyHints();
    }
  }
}

const MODE_ICON = { listen: 'ear', wait: 'hand', tempo: 'metronome' };
const STEP_ICON = { explain: 'book', demo: 'eye', exercise: 'piano', apply: 'music', perform: 'flag', quiz: 'bulb' };
const paragraphs = (text) => String(text).split(/\n{2,}/).map((p) => h('p', {}, p));

// ---- view -----------------------------------------------------------------------------

export default async function mount(view, { params, query, navigate }) {
  const course = app.content.course;
  const page = h('div', { class: 'page lesson-page' });
  clear(view).append(page);
  const toCourse = () => h('a', { class: 'btn', href: '#/kurs' }, icon('back', 16), t('lesson.back'));
  if (!course?.units?.length) {
    add(page, h('div', { class: 'empty' }, t('course.missing'), h('br'), toCourse()));
    return null;
  }
  const index = indexCourse(course);
  const lesson = index.lesson(params.id);
  if (!lesson) {
    add(page, h('div', { class: 'empty' }, t('lesson.notfound'), h('br'), toCourse()));
    return null;
  }
  const kid = app.isChild;
  const before = lessonState(index, app.progress, lesson.id);
  if (before.status === 'locked') {
    add(
      page,
      h(
        'div',
        { class: 'card lesson-locked' },
        h('h1', {}, icon('lock', 26), ' ', t('lesson.locked.title')),
        h('p', { class: 'lead' }, tx(lesson.title)),
        h('p', {}, t('course.requires')),
        h('ul', {}, before.missing.map((m) => h('li', {}, requirementText(index, m)))),
        toCourse(),
      ),
    );
    return null;
  }

  const glyphs = await import('./glyphs.js').catch(() => null);
  const steps = lesson.steps;
  const wasDone = before.status === 'done';
  const wasPassed = wasDone || before.status === 'skipped'; // every step is open
  const unit = index.unitOf(lesson.id);
  const track = index.trackOf(lesson.id);

  let current = -1;
  let player = null;
  let raf = 0;
  let reached = wasPassed ? steps.length - 1 : Math.min(before.step || 0, steps.length - 1);
  let bestNow = 0; // best performance in this visit
  let finished = null; // result of completeLesson once the lesson is complete
  // steps passed on an earlier visit show as done; a checkpoint only once it has been played
  const done = steps.map((st, i) => wasDone || (i < (before.step || 0) && st.type !== 'perform'));

  const head = h('div', { class: 'lesson-title' });
  const dots = h('ol', { class: 'step-dots', 'aria-label': t('lesson.steps') });
  const body = h('div', { class: 'lesson-body' });
  const status = h('span', { class: 'lesson-status', role: 'status', 'aria-live': 'polite' });
  const prevBtn = h('button', { type: 'button', class: 'btn', title: 'Page Up', onclick: () => go(current - 1) }, icon('back', 16), t('lesson.prev'));
  const nextBtn = h('button', { type: 'button', class: 'btn primary', title: 'Page Down', onclick: () => next() });
  const foot = h('footer', { class: 'lesson-foot' }, prevBtn, status, nextBtn);
  add(
    page,
    h('header', { class: 'lesson-head' }, h('a', { class: 'icon-btn', href: '#/kurs', 'aria-label': t('lesson.back'), title: t('lesson.back') }, icon('back')), head, dots),
    body,
    foot,
  );

  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    player?.destroy();
    player = null;
  };

  const save = (i) =>
    app.updateProgress((p) => {
      if (!finished) saveStep(p, lesson.id, i);
      p.resume = { route: `#/lektion/${lesson.id}`, label: tx(lesson.title), at: Date.now() };
    });

  function drawChrome() {
    const step = steps[current];
    fill(
      head,
      h('span', { class: 'lesson-crumb' }, [track ? tx(track.title) : null, unit ? tx(unit.title) : null].filter(Boolean).join(' · ')),
      h('h1', {}, tx(lesson.title)),
      h('span', { class: 'lesson-count' }, icon(STEP_ICON[step.type] || 'book', 15), ' ', t('lesson.step', { n: current + 1, total: steps.length }), ' · ', t(`lesson.type.${step.type}`)),
    );
    fill(
      dots,
      steps.map((st, i) => {
        const open = i <= reached;
        const label = `${t('lesson.step', { n: i + 1, total: steps.length })}: ${tx(st.title) || t(`lesson.type.${st.type}`)}${done[i] ? ' ✓' : ''}`;
        return h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: `step-dot${i === current ? ' now' : ''}${done[i] ? ' done' : ''}${st.type === 'perform' ? ' check' : ''}`, disabled: !open, 'aria-current': i === current ? 'step' : null, 'aria-label': label, title: label, onclick: () => go(i) },
            done[i] ? '✓' : st.type === 'perform' ? '★' : String(i + 1),
          ),
        );
      }),
    );
    drawFoot();
  }

  function drawFoot() {
    const step = steps[current];
    const last = current === steps.length - 1;
    prevBtn.disabled = current <= 0;
    const mustPass = step.type === 'perform' && !done[current] && !wasDone && !finished;
    const skippable = !done[current] && ['demo', 'exercise', 'apply', 'quiz'].includes(step.type);
    nextBtn.disabled = mustPass;
    nextBtn.classList.toggle('primary', !skippable);
    fill(nextBtn, last ? t('lesson.finish') : skippable ? t('lesson.skip') : t('lesson.next'), icon(last ? 'check' : 'next', 16));
    status.textContent = mustPass ? t('lesson.pass.gate', { n: step.pass || 1 }) : done[current] && step.type !== 'explain' ? '✓' : '';
  }

  function markDone(i) {
    if (done[i]) return;
    done[i] = true;
    reached = Math.max(reached, Math.min(steps.length - 1, i + 1));
    drawChrome();
  }

  function complete(starsNow) {
    bestNow = Math.max(bestNow, starsNow || 0);
    let result;
    app.updateProgress((p) => {
      result = completeLesson(index, p, lesson.id, bestNow);
      const upNext = index.next(lesson.id);
      const open = upNext && lessonState(index, p, upNext.id).status !== 'locked' ? upNext : null;
      p.resume = open ? { route: `#/lektion/${open.id}`, label: tx(open.title), at: Date.now() } : { route: '#/kurs', label: t('course.title'), at: Date.now() };
    });
    finished = { ...(finished || {}), ...result, unlocked: [...new Set([...(finished?.unlocked || []), ...result.unlocked])], trackDone: finished?.trackDone || result.trackDone };
    return finished;
  }

  function go(i) {
    if (i < 0 || i >= steps.length || i > reached) return;
    stop();
    foot.hidden = false;
    current = i;
    reached = Math.max(reached, i);
    save(i);
    const step = steps[i];
    clear(body);
    body.className = `lesson-body step-${step.type}`;
    drawChrome();
    if (step.type === 'explain') drawExplain(step, i);
    else if (step.type === 'quiz') drawQuiz(step, i);
    else drawPlay(step, i);
    body.querySelector('h2')?.focus({ preventScroll: true });
    view.scrollTop = 0;
  }

  function next() {
    const step = steps[current];
    if (step.type === 'explain') done[current] = true;
    if (current < steps.length - 1) {
      reached = Math.max(reached, current + 1);
      return go(current + 1);
    }
    // last step: lessons without a checkpoint are complete once walked through
    if (!finished) complete(0);
    drawDone();
  }

  const stepHeading = (step) => h('h2', { tabindex: '-1' }, tx(step.title) || t(`lesson.type.${step.type}`));
  const tip = (step) => (step.tip ? h('p', { class: 'lesson-tip' }, icon('bulb', 18), h('span', {}, h('strong', {}, `${t('lesson.tip')}: `), tx(step.tip, kid))) : null);

  function drawExplain(step, i) {
    add(body, h('div', { class: 'step-text' }, stepHeading(step), paragraphs(tx(step.text, kid)), tip(step)), renderArt(step.art, glyphs));
    if (i === 0) add(body, h('p', { class: 'lesson-goal' }, icon('target', 16), h('span', {}, h('strong', {}, `${t('lesson.goal')}: `), tx(lesson.goal, kid))));
    done[i] = true;
  }

  function drawQuiz(step, i) {
    const feedback = h('p', { class: 'quiz-feedback', role: 'status', 'aria-live': 'polite' });
    const options = h('div', { class: 'quiz-options', role: 'group', 'aria-label': t('lesson.quiz.pick') });
    step.options.forEach((option, k) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'btn big quiz-option',
          onclick: () => {
            const right = k === step.answer;
            for (const b of options.children) b.classList.remove('wrong');
            btn.classList.add(right ? 'right' : 'wrong');
            btn.setAttribute('aria-pressed', 'true');
            fill(feedback, h('strong', {}, t(right ? 'lesson.quiz.right' : 'lesson.quiz.wrong')), right && step.why ? ` ${tx(step.why, kid)}` : '');
            feedback.className = `quiz-feedback ${right ? 'good' : 'bad'}`;
            if (right) {
              for (const b of options.children) b.disabled = b !== btn;
              markDone(i);
              nextBtn.focus();
            }
          },
        },
        h('span', { class: 'quiz-mark', 'aria-hidden': 'true' }),
        typeof option === 'string' ? option : tx(option, kid),
      );
      options.append(btn);
    });
    add(body, h('div', { class: 'step-text' }, stepHeading(step), h('p', { class: 'quiz-question' }, tx(step.question, kid))), renderArt(step.art, glyphs), options, feedback);
  }

  function drawPlay(step, i) {
    const mode = step.mode || DEFAULT_MODE[step.type];
    const need = step.pass || 1;
    let built;
    try {
      built = buildStepScore(step.music, (id) => app.content.songs.get(id) || app.song(id));
    } catch (err) {
      console.error(err);
      add(body, h('div', { class: 'empty' }, t('common.soon')));
      done[i] = true;
      drawFoot();
      return;
    }
    const { score, range, song } = built;
    const caption = step.captions?.length ? h('p', { class: 'demo-caption', role: 'status', 'aria-live': 'polite', 'aria-label': t('lesson.demo.caption') }) : null;
    const holder = h('div', { class: 'lesson-player' });
    const best = lessonState(index, app.progress, lesson.id).stars;
    add(
      body,
      h(
        'div',
        { class: 'step-text' },
        stepHeading(step),
        step.text ? paragraphs(tx(step.text, kid)) : null,
        h(
          'p',
          { class: 'step-meta' },
          h('span', { class: 'badge' }, icon(MODE_ICON[mode], 13), t(`lesson.mode.${mode}`)),
          song ? h('span', { class: 'badge' }, icon('music', 13), tx(song.title), step.music.bars ? `, ${t('common.bars', { from: step.music.bars[0], to: step.music.bars[1] })}` : '') : null,
          step.type === 'perform' && best ? h('span', { class: 'badge rec' }, t('lesson.pass.best', { n: best })) : null,
        ),
        tip(step),
      ),
      caption,
      holder,
    );

    const opts = {
      score,
      title: tx(step.title) || t(`lesson.type.${step.type}`),
      subtitle: song ? tx(song.title) : tx(lesson.title),
      mode,
      hands: step.hands,
      rate: step.rate || 1,
      compact: true,
      lockMode: true,
      view: step.view || 'fall',
      accompaniment: step.accompaniment ?? (step.type === 'apply' ? true : undefined),
      activity: step.type === 'demo' ? undefined : { id: `lesson:${lesson.id}:${i + 1}`, kind: 'lesson', songId: song?.id, arrangement: score.arrangement },
      doneLabel: 'lesson.next',
      onExit: () => navigate('#/kurs'),
      onFinish: (result) => {
        if (!result) return markDone(i); // a demonstration was heard to the end
        if (step.type === 'perform') {
          bestNow = Math.max(bestNow, result.stars || 0);
          if (result.stars >= need) {
            complete(result.stars);
            markDone(i);
          } else drawFoot();
        } else if (result.finished !== false) markDone(i);
      },
      // runs while the result card is built, before its main button gets its label
      resultActions: (r) => {
        if (step.type !== 'perform') {
          opts.doneLabel = i === steps.length - 1 ? 'lesson.finish' : 'lesson.next';
          return null;
        }
        const ok = r.stars >= need;
        opts.doneLabel = ok ? 'lesson.finish' : 'lesson.tryAgain';
        return [h('p', { class: `pass-note ${ok ? 'ok' : 'need'}` }, ok ? t('lesson.pass.ok', { have: r.stars }) : t('lesson.pass.need', { n: need, have: r.stars }))];
      },
      onDone: (r) => {
        if (step.type === 'perform' && r.stars < need) return player?.restart();
        next();
      },
    };
    player = new LessonPlayer(holder, opts);
    if (range) player.setRange(range.fromBar, range.toBar);

    if (caption) {
      const list = [...step.captions].sort((a, b) => a.at - b.at);
      let shown = null;
      const tick = () => {
        raf = requestAnimationFrame(tick);
        if (!player) return;
        const beat = player.clock.beat;
        let now = list[0];
        for (const c of list) if (c.at <= beat + 1e-3) now = c;
        if (player.state === 'ready') now = list[0];
        if (now !== shown) {
          shown = now;
          caption.textContent = tx(now.text, kid);
        }
      };
      tick();
    }
  }

  function drawDone() {
    stop();
    current = steps.length - 1;
    const state = lessonState(index, app.progress, lesson.id);
    const checkpoint = isCheckpoint(lesson);
    const upNext = index.next(lesson.id);
    const nextOpen = upNext && lessonState(index, app.progress, upNext.id).status !== 'locked' ? upNext : null;
    const other = nextOpen ? null : nextLesson(index, app.progress, track?.id);
    const target = nextOpen || (other && other !== lesson.id ? index.lesson(other) : null);
    const performAt = steps.findIndex((st) => st.type === 'perform');
    const cert = finished?.trackDone ? index.track(finished.trackDone) : null;
    body.className = 'lesson-body step-done';
    foot.hidden = true;
    fill(
      body,
      h(
        'div',
        { class: 'card lesson-done' },
        checkpoint ? h('div', { class: 'done-stars' }, stars(bestNow || state.stars, 3, 46)) : h('div', { class: 'done-check', 'aria-hidden': 'true' }, icon('check', 46)),
        h('h2', { tabindex: '-1' }, t(kid ? 'lesson.done.title.kid' : 'lesson.done.title')),
        h('p', { class: 'lead' }, tx(lesson.title)),
        checkpoint
          ? h('p', {}, bestNow ? t('lesson.done.stars', { n: bestNow }) : '', bestNow && state.stars > bestNow ? ' ' : '', state.stars > bestNow || !bestNow ? t('lesson.done.best', { n: state.stars }) : '')
          : h('p', { class: 'muted' }, t('lesson.done.nostars')),
        cert ? h('p', { class: 'done-cert' }, icon('trophy', 20), t('lesson.done.cert', { name: tx(cert.title) })) : null,
        finished?.unlocked?.length
          ? h('div', { class: 'done-unlocked' }, h('p', {}, icon('sparkles', 16), ' ', t('lesson.done.unlocked')), h('ul', {}, finished.unlocked.slice(0, 6).map((id) => h('li', {}, h('a', { href: `#/lektion/${id}` }, tx(index.lesson(id).title))))))
          : null,
        h(
          'div',
          { class: 'row wrap done-actions' },
          target ? h('a', { class: 'btn primary big', href: `#/lektion/${target.id}` }, t('lesson.done.next'), ': ', tx(target.title), icon('next', 18)) : null,
          checkpoint && state.stars < 3 && performAt >= 0
            ? h('button', { type: 'button', class: 'btn', onclick: () => ((reached = steps.length - 1), go(performAt)) }, icon('restart', 16), t('lesson.done.replay'))
            : null,
          h('a', { class: `btn${target ? '' : ' primary'}`, href: '#/kurs' }, t('lesson.done.tocourse')),
        ),
        lesson.more?.length
          ? h(
              'div',
              { class: 'done-more' },
              h('h4', {}, t('lesson.done.more')),
              h(
                'div',
                { class: 'row wrap' },
                lesson.more.map((m) => {
                  const id = m.song || m;
                  const sg = app.song(id);
                  if (!sg || !app.songs().some((x) => x.id === id)) return null;
                  const arr = m.arrangement ? `?arr=${m.arrangement}` : '';
                  return h('a', { class: 'chip', href: `#/spela/${encodeURIComponent(id)}${arr}` }, icon('music', 14), tx(sg.title), m.arrangement ? ` · ${t(`arr.${m.arrangement}`)}` : '');
                }),
              ),
            )
          : null,
        h('p', { class: 'measure-note small muted' }, icon('info', 14), ' ', t('lesson.measure')),
      ),
    );
    drawChromeDone();
    body.querySelector('h2')?.focus({ preventScroll: true });
    view.scrollTop = 0;
  }

  function drawChromeDone() {
    for (const b of dots.querySelectorAll('button')) {
      b.classList.remove('now');
      b.removeAttribute('aria-current');
      b.disabled = false;
    }
    reached = steps.length - 1;
  }

  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || foot.hidden) return;
    if (e.code === 'PageDown' && !nextBtn.disabled) {
      e.preventDefault();
      next();
    } else if (e.code === 'PageUp' && current > 0) {
      e.preventDefault();
      go(current - 1);
    }
  };
  window.addEventListener('keydown', onKey);

  // start where the student stopped, or at ?steg=n
  const wanted = Number(query.steg) ? Number(query.steg) - 1 : before.status === 'started' ? before.step : 0;
  go(Math.max(0, Math.min(reached, wanted, steps.length - 1)));

  return () => {
    window.removeEventListener('keydown', onKey);
    stop();
  };
}
