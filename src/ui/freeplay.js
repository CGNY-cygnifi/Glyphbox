// Route #/fri: free play. What is played rises from the keys as coloured
// trails, chords are named, and a take can be recorded, played back as falling
// notes, saved to the profile's own library or exported as a MIDI file.
//
// The exported helpers at the top are pure (no DOM) so they can be tested.
import { app } from '../app.js';
import { h, icon, fill, loadCss } from './dom.js';
import { t, getLang } from '../i18n.js';
import { toast, dialog } from './toast.js';
import { Stage, THEMES } from './stage.js';
import { detectChord, label as noteLabel, octaveOf } from '../core/theory.js';
import { buildScore, timeInfo } from '../core/score.js';
import './profile-strings.js';

// ---- pure helpers -------------------------------------------------------------

/** Notes below this pitch are stored as left hand. */
export const SPLIT = 60;

/** Shortest saved note in beats, so a quick tap is still visible as a falling note. */
const MIN_DUR = 0.125;
const round4 = (x) => Math.round(x * 10000) / 10000;

/**
 * Turn a recorded take into score notes.
 * @param {{origin:number, bpm:number, time?:string, notes:Array<{midi:number, on:number, off:number|null, velocity?:number}>}} take
 *   times in milliseconds; origin is beat 0 (the first metronome click, or the first note)
 * @param {{quantize?:boolean, grid?:number, end?:number}} [opts] grid in beats (0.25 = sixteenth)
 * @returns {Array<{midi:number, start:number, dur:number, hand:'L'|'R', velocity:number}>} start/dur in quarter-note beats
 */
export function takeToNotes(take, { quantize = false, grid = 0.25, end = null } = {}) {
  const perMs = take.bpm / 60000;
  const beatsPerBar = timeInfo(take.time || '4/4').beatsPerBar;
  let notes = take.notes
    .filter((n) => Number.isFinite(n.on))
    .map((n) => {
      const off = n.off ?? end ?? n.on + 400;
      return { midi: n.midi, start: (n.on - take.origin) * perMs, dur: Math.max(0, off - n.on) * perMs, velocity: n.velocity ?? 0.8 };
    });
  if (!notes.length) return [];
  // Leading silence is dropped in whole bars, so the take keeps its place in the bar.
  const first = Math.min(...notes.map((n) => n.start));
  const shift = first > 0 ? Math.floor(first / beatsPerBar + 1e-6) * beatsPerBar : first;
  notes = notes.map((n) => {
    let start = Math.max(0, n.start - shift);
    let dur = n.dur;
    if (quantize) {
      start = Math.round(start / grid) * grid;
      dur = Math.max(grid, Math.round(dur / grid) * grid);
    } else {
      start = round4(start);
      dur = Math.max(MIN_DUR, round4(dur));
    }
    return { midi: n.midi, start, dur, hand: n.midi < SPLIT ? 'L' : 'R', velocity: Math.round(Math.max(0.1, Math.min(1, n.velocity)) * 100) / 100 };
  });
  // Quantising can put two strikes of one key on the same spot: keep the longer one.
  const seen = new Map();
  for (const n of notes) {
    const key = `${n.midi}@${n.start}`;
    if (!seen.has(key) || seen.get(key).dur < n.dur) seen.set(key, n);
  }
  return [...seen.values()].sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** Rough level 1–5 for a recording: both hands busy, many notes per beat and a wide range count up. */
export function estimateLevel(notes) {
  if (!notes.length) return 1;
  const length = Math.max(...notes.map((n) => n.start + n.dur), 1);
  const span = Math.max(...notes.map((n) => n.midi)) - Math.min(...notes.map((n) => n.midi));
  const hand = (id) => notes.filter((n) => n.hand === id).length;
  let level = 1;
  if (hand('L') >= 4 && hand('R') >= 4) level++;
  if (notes.length / length > 2) level++;
  if (notes.length / length > 3.5) level++;
  if (span > 24) level++;
  return Math.min(5, level);
}

/**
 * A song for the profile's own library (same shape as an imported song).
 * @param {{id:string, title:string, author:string, notes:object[], bpm:number, time:string, at:number,
 *          text:{composer:string, license:string, source:string}}} o
 */
export function songFromTake({ id, title, author, notes, bpm, time, at, text }) {
  const who = author || text.composer;
  const own = { author: who, license: text.license, source: text.source };
  return {
    id,
    pack: 'import',
    genre: 'import',
    title,
    composer: who,
    level: estimateLevel(notes),
    skills: [],
    tempo: Math.round(bpm),
    time,
    key: 'C',
    notes: notes.map(({ midi, start, dur, hand }) => ({ midi, start, dur, hand })),
    sections: [],
    createdAt: at,
    composition: own,
    license: { composition: own, arrangement: { author: who, license: text.license }, notation: { author: who, license: text.license }, audio: { author: 'Tonfall', license: '–' } },
  };
}

/** 83500 ms -> "1:23" */
export function clock(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/** File-name friendly version of a title. */
export function slug(title) {
  return (
    String(title)
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'tonfall'
  );
}

// ---- view ---------------------------------------------------------------------

const LOOKAHEAD = 0.16; // seconds of audio scheduled ahead
const LEAD_BEATS = 2; // playback: the first notes get this long to fall

export default function mount(view, { navigate, back }) {
  loadCss('src/ui/freeplay.css');
  const unsub = [];
  const synth = app.synth;
  const outLatency = () => (synth.ctx ? synth.ctx.outputLatency || synth.ctx.baseLatency || 0 : 0);
  /** The same per-input adjustment the player uses when it judges timing. */
  const latencyOf = (source) => app.settings.latencyMs[source] || 0;

  let bpm = 100;
  let time = '4/4';
  let metroOn = false;
  let metro = null; // { next: audio time of the next click, index }
  let rec = null; // the take being recorded
  let take = null; // the finished take
  let playing = null; // playback state
  let played = false; // hides the hint after the first note
  let uncertainUntil = 0;

  // ---- stage ----------------------------------------------------------------------

  const canvas = h('canvas', { class: 'fp-canvas', tabindex: '0', 'aria-label': t('fp.stage') });
  const stage = new Stage(canvas, {
    onDown: (midi) => app.input.noteOn(midi, { source: 'touch' }),
    onUp: (midi) => app.input.noteOff(midi, { source: 'touch' }),
  });
  const s = app.settings;
  let theme = s.theme;
  stage.setTheme(theme);
  stage.setOptions({ labels: s.labels, noteNames: s.noteNames, trails: true, reduceMotion: s.reduceMotion, fingering: false, dimOthers: false });
  // Phones and tablets: the piano fills the screen and the controls fold away.
  const full = matchMedia('(pointer: coarse)').matches || window.innerHeight < 560;
  const fitOctaves = (w) => Math.max(2, Math.min(5, Math.round(w / 260)));
  const kbShare = () => (window.innerWidth > window.innerHeight ? 0.8 : 0.62);
  if (full) stage.setOptions({ kbShare: kbShare() });
  const startWidth = view.clientWidth || window.innerWidth;
  let octaves = fitOctaves(startWidth);
  let low = 60 - 12 * Math.floor(octaves / 2);
  const applyRange = () => {
    low = Math.max(24, Math.min(108 - 12 * octaves, low));
    stage.setRange(low + 2, low + 12 * octaves - 2);
  };
  const keyHints = () => {
    const coarse = matchMedia('(pointer: coarse)').matches && !app.input.lastSeen.keys;
    stage.setOptions({ keyHints: coarse ? null : app.keys.labels(getLang() === 'sv') });
  };
  app.keys.setBase(60);
  applyRange();
  keyHints();

  // ---- elements --------------------------------------------------------------------

  const chordEl = h('strong', { class: 'fp-chord-symbol', 'aria-live': 'polite' });
  const heldEl = h('span', { class: 'fp-chord-notes' });
  const hint = h('p', { class: 'fp-hint' }, t(app.isChild ? 'fp.hint.kid' : 'fp.hint'));
  const banner = h('p', { class: 'fp-banner', role: 'status', 'aria-live': 'polite', hidden: true });
  const recBtn = h('button', { type: 'button', class: 'btn fp-rec', onclick: () => (rec ? stopRecording() : startRecording()) });
  const playBtn = h('button', { type: 'button', class: 'btn', onclick: () => (playing ? stopPlayback() : startPlayback()) });
  const metroBtn = h('button', { type: 'button', class: 'icon-btn toggle', 'aria-label': t('fp.metronome'), title: `${t('fp.metronome')} (M)`, onclick: () => setMetronome(!metroOn) }, icon('metronome'));
  const tempoOut = h('output', { class: 'fp-tempo-value' });
  const takeBox = h('div', { class: 'fp-take', hidden: true });

  function drawChord() {
    const held = [...app.input.held.keys()].sort((a, b) => a - b);
    const symbol = detectChord(held);
    chordEl.textContent = symbol || '';
    heldEl.textContent = held.length ? held.map((m) => noteLabel(m, s.noteNames)).join(' ') : played ? '' : t('fp.chord.none');
    chordEl.hidden = !symbol;
  }

  function drawTransport() {
    fill(recBtn, h('span', { class: `fp-dot${rec ? ' on' : ''}`, 'aria-hidden': 'true' }), rec ? t('fp.stop') : t('fp.record'));
    recBtn.setAttribute('aria-pressed', String(Boolean(rec)));
    recBtn.classList.toggle('on', Boolean(rec));
    fill(playBtn, icon(playing ? 'pause' : 'play', 16), playing ? t('fp.stopPlay') : t('fp.play'));
    playBtn.disabled = !take || Boolean(rec);
    metroBtn.classList.toggle('on', metroOn);
    metroBtn.setAttribute('aria-pressed', String(metroOn));
    tempoOut.textContent = String(bpm);
    tempoOut.setAttribute('aria-label', t('fp.bpm', { n: bpm }));
    playBtn.title = take ? '' : t('fp.take.none');
    // Rebuilt only when the take changes, so focus stays on its buttons while the transport redraws.
    if (takeBox.take !== take) {
      takeBox.take = take;
      takeBox.hidden = !take;
      fill(
        takeBox,
        take
          ? [
              h('span', { class: 'fp-take-info', role: 'status' }, `✓ ${t(take.raw.length === 1 ? 'fp.take.one' : 'fp.take', { notes: take.raw.length, time: clock(take.lengthMs) })}`),
              h('button', { type: 'button', class: 'btn small primary', onclick: saveDialog }, icon('heart', 14), t('fp.save')),
              h('button', { type: 'button', class: 'btn small', onclick: exportMidi }, icon('download', 14), t('fp.export')),
              h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('fp.discard'), title: t('fp.discard'), onclick: discard }, icon('trash', 16)),
            ]
          : null,
      );
    }
  }

  function showBanner(text) {
    banner.hidden = !text;
    if (banner.textContent !== text) banner.textContent = text;
  }

  // ---- metronome -------------------------------------------------------------------

  function restartMetronome(delay = 0.12) {
    if (!synth.ensure()) return null;
    metro = { next: synth.time + delay, index: 0 };
    return metro.next;
  }

  function setMetronome(on) {
    metroOn = on;
    if (on) restartMetronome();
    else {
      metro = null;
      synth.stopAll(['click']);
    }
    drawTransport();
  }

  function setTempo(value) {
    bpm = Math.max(40, Math.min(208, Math.round(value)));
    drawTransport();
  }

  function tickMetronome() {
    if (!metroOn || !metro || !synth.ready) return;
    const perBar = Math.round(timeInfo(time).beatsPerBar);
    while (metro.next < synth.time + LOOKAHEAD) {
      synth.click(metro.next, metro.index % perBar === 0);
      metro.index++;
      metro.next += 60 / bpm;
    }
  }

  // ---- recording -------------------------------------------------------------------

  function startRecording() {
    stopPlayback();
    synth.ensure();
    rec = { notes: [], origin: null, startedAt: performance.now(), bpm, time, metronome: metroOn };
    if (metroOn) {
      // The click restarts so that the recording begins on a downbeat.
      const first = restartMetronome(0.25);
      if (first != null) rec.origin = performance.now() + (first - synth.time + outLatency()) * 1000;
    }
    drawTransport();
  }

  function stopRecording() {
    if (!rec) return;
    const end = performance.now();
    const done = rec;
    rec = null;
    for (const n of done.notes) if (n.off == null) n.off = end;
    if (!done.notes.length) {
      toast(t('fp.take.empty'));
    } else {
      if (done.origin == null) done.origin = done.notes[0].on;
      const lastOff = Math.max(...done.notes.map((n) => n.off));
      take = { ...done, raw: done.notes, lengthMs: lastOff - Math.min(done.origin, done.notes[0].on) };
      // full-screen piano: show the finished take (play back, save)
      if (full) setTools(true);
    }
    showBanner('');
    drawTransport();
  }

  function discard() {
    const box = dialog(
      (close) => [
        h('h2', {}, t('fp.discard.confirm')),
        h(
          'div',
          { class: 'row wrap' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn danger',
              onclick: () => {
                stopPlayback();
                take = null;
                close();
                drawTransport();
              },
            },
            icon('trash', 16),
            t('fp.discard.yes'),
          ),
          h('button', { type: 'button', class: 'btn', autofocus: true, onclick: close }, t('common.cancel')),
        ),
      ],
      { label: t('fp.discard.confirm') },
    );
    box.el.querySelector('[autofocus]')?.focus(); // the safe choice, not the first button
  }

  const takeNotes = (quantize) => takeToNotes({ origin: take.origin, bpm: take.bpm, time: take.time, notes: take.raw }, { quantize });
  const strings = () => ({ composer: t('fp.composer'), license: t('fp.license'), source: t('fp.source') });

  // ---- playback --------------------------------------------------------------------

  function startPlayback() {
    if (!take || rec) return;
    stopPlayback();
    if (!synth.ensure()) return;
    const notes = takeNotes(false);
    const score = buildScore({ id: 'take', notes, tempo: take.bpm, time: take.time, key: 'C' });
    stage.setScore(score, () => false);
    stage.setOptions({ dimOthers: false });
    playing = { score, bps: take.bpm / 60, startedAt: performance.now(), next: 0, end: score.notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0) + 1 };
    drawTransport();
  }

  function stopPlayback() {
    if (!playing) return;
    playing = null;
    synth.stopAll(['backing']);
    stage.setScore(null);
    showBanner('');
    drawTransport();
  }

  function playbackBeat(now) {
    return ((now - playing.startedAt) / 1000) * playing.bps - LEAD_BEATS;
  }

  function tickPlayback(beat) {
    if (!synth.ready) return;
    const { score, bps } = playing;
    const horizon = beat + LOOKAHEAD * bps;
    const out = outLatency();
    while (playing.next < score.notes.length && score.notes[playing.next].start <= horizon) {
      const n = score.notes[playing.next++];
      if (n.start < beat - 0.5) continue;
      synth.play(n.midi, { when: Math.max(synth.time, synth.time + (n.start - beat) / bps - out), dur: (n.dur / bps) * 0.96, velocity: n.velocity ?? 0.7, channel: 'backing' });
    }
  }

  // ---- save / export ---------------------------------------------------------------

  function saveDialog() {
    if (!take) return;
    stopPlayback();
    const stamp = new Date().toLocaleString(getLang(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    let quantize = Boolean(take.metronome);
    dialog(
      (close) => {
        const box = h('div', { class: 'stack' });
        const title = h('input', { type: 'text', maxlength: '60', autocomplete: 'off', value: t('fp.save.default', { date: stamp }), autofocus: true });
        const save = (e) => {
          e.preventDefault();
          const name = title.value.trim() || t('fp.save.default', { date: stamp });
          const song = songFromTake({
            id: `egen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            title: name,
            author: app.profile.name,
            notes: takeNotes(quantize),
            bpm: take.bpm,
            time: take.time,
            at: Date.now(),
            text: strings(),
          });
          app.store.saveImport(app.profile.id, song);
          take.saved = true;
          fill(
            box,
            h('p', { class: 'fp-saved', role: 'status' }, `✓ ${t('fp.saved', { title: name })}`),
            h(
              'div',
              { class: 'row wrap' },
              h('button', { type: 'button', class: 'btn primary', autofocus: true, onclick: () => (close(), navigate(`#/spela/${encodeURIComponent(song.id)}?mode=listen`)) }, icon('play', 16), t('fp.saved.open')),
              h('button', { type: 'button', class: 'btn', onclick: close }, t('common.close')),
            ),
          );
          box.querySelector('button')?.focus();
        };
        fill(
          box,
          h(
            'form',
            { class: 'stack', onsubmit: save },
            h('label', { class: 'field' }, t('fp.save.name'), title),
            h(
              'label',
              { class: 'check' },
              h('input', { type: 'checkbox', checked: quantize, onchange: (e) => (quantize = e.target.checked) }),
              h('span', {}, t('fp.save.quantize'), h('br'), h('small', { class: 'hint' }, t('fp.save.quantize.help'))),
            ),
            h('p', { class: 'hint' }, icon('info', 14), ' ', t('fp.save.split')),
            h('div', { class: 'row wrap' }, h('button', { type: 'submit', class: 'btn primary' }, icon('heart', 16), t('fp.save.do')), h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('common.cancel'))),
          ),
        );
        return [h('h2', {}, t('fp.save.title')), box];
      },
      { label: t('fp.save.title') },
    );
  }

  async function exportMidi() {
    if (!take) return;
    let encodeMidi;
    try {
      ({ encodeMidi } = await import('../core/midifile.js'));
    } catch {
      toast(t('fp.export.missing'));
      return;
    }
    const title = t('fp.save.default', { date: new Date().toLocaleDateString(getLang()) });
    const bytes = encodeMidi({ tempo: take.bpm, time: take.time, notes: takeNotes(false), title });
    const file = `${slug(title)}.mid`;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/midi' }));
    const a = h('a', { href: url, download: file, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    take.saved = true;
    toast(`✓ ${t('fp.exported', { file })}`);
  }

  /** Leaving must not silently throw away a recording. */
  function leave() {
    if (rec) stopRecording();
    if (!take || take.saved) return back('#/');
    dialog(
      (close) => [
        h('h2', {}, t('fp.leave.title')),
        h('p', {}, t('fp.leave.body')),
        h(
          'div',
          { class: 'row wrap' },
          h('button', { type: 'button', class: 'btn primary', onclick: () => (close(), saveDialog()) }, icon('heart', 16), t('fp.save')),
          h('button', { type: 'button', class: 'btn', onclick: close }, t('fp.leave.stay')),
          h('button', { type: 'button', class: 'btn danger', onclick: () => (close(), back('#/')) }, t('fp.leave.go')),
        ),
      ],
      { label: t('fp.leave.title') },
    );
  }

  // ---- page ------------------------------------------------------------------------

  const themeSelect = h(
    'select',
    {
      class: 'fp-select',
      'aria-label': t('fp.theme'),
      onchange: (e) => {
        theme = e.target.value;
        stage.setTheme(theme);
        app.setSettings({ theme });
      },
    },
    Object.keys(THEMES).map((id) => h('option', { value: id, selected: id === theme }, t(`pf.theme.${id}`))),
  );
  const timeSelect = h('select', { class: 'fp-select', 'aria-label': t('fp.time'), onchange: (e) => ((time = e.target.value), metroOn && restartMetronome()) }, ['4/4', '3/4', '2/4'].map((v) => h('option', { value: v, selected: v === time }, v)));
  const rangeBtn = (label, ic, fn) => h('button', { type: 'button', class: 'icon-btn small', 'aria-label': label, title: label, onclick: () => (fn(), applyRange()) }, icon(ic, 16));

  let toolsOpen = false;
  const toolsBtn = h('button', { type: 'button', class: 'icon-btn fp-tools-btn', 'aria-label': t('fp.tools'), 'aria-expanded': 'false', onclick: () => setTools(!toolsOpen) }, icon('sliders'));
  function setTools(open) {
    toolsOpen = open;
    wrap.classList.toggle('tools-open', open);
    toolsBtn.setAttribute('aria-expanded', String(open));
  }

  const wrap = h(
    'div',
    { class: `freeplay${full ? ' fp-full' : ''}` },
    h(
      'header',
      { class: 'fp-top' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('fp.back'), title: `${t('fp.back')} (Esc)`, onclick: leave }, icon('back')),
      h('h1', { class: 'fp-title' }, t('fp.title')),
      h('div', { class: 'fp-chord', role: 'group', 'aria-label': t('fp.chord') }, chordEl, heldEl),
      h('div', { class: 'fp-top-tools' }, full ? toolsBtn : themeSelect),
    ),
    h('div', { class: 'fp-stage' }, canvas, hint, banner),
    h(
      'footer',
      { class: 'fp-bar' },
      takeBox,
      h('div', { class: 'row' }, recBtn, playBtn),
      full ? h('div', { class: 'row' }, themeSelect) : null,
      h(
        'div',
        { class: 'fp-tempo row', role: 'group', 'aria-label': t('fp.tempo') },
        metroBtn,
        h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('fp.slower'), onclick: () => setTempo(bpm - 4) }, icon('minus', 16)),
        tempoOut,
        h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('fp.faster'), onclick: () => setTempo(bpm + 4) }, icon('plus', 16)),
        timeSelect,
      ),
      h(
        'div',
        { class: 'fp-range row', role: 'group', 'aria-label': t('fp.range') },
        rangeBtn(t('fp.range.down'), 'back', () => (low -= 12)),
        rangeBtn(t('fp.range.less'), 'minus', () => (octaves = Math.max(2, octaves - 1))),
        icon('piano', 18),
        rangeBtn(t('fp.range.more'), 'plus', () => (octaves = Math.min(7, octaves + 1))),
        rangeBtn(t('fp.range.up'), 'next', () => (low += 12)),
      ),
    ),
    h('p', { class: 'fp-keys sr-only' }, t('fp.keys.help')),
  );
  view.append(wrap);
  canvas.title = t('fp.keys.help');
  if (full) {
    hint.hidden = true;
    // Playing closes the menu again.
    canvas.addEventListener('pointerdown', () => toolsOpen && setTools(false));
    // Turning the phone: keep the keys a comfortable size.
    let lastW = startWidth;
    const onResize = () => {
      stage.setOptions({ kbShare: kbShare() });
      const w = view.clientWidth || window.innerWidth;
      if (Math.abs(w - lastW) > 80) {
        const mid = low + 6 * octaves;
        octaves = fitOctaves(w);
        low = Math.round((mid - 6 * octaves) / 12) * 12;
        applyRange();
        lastW = w;
      }
    };
    window.addEventListener('resize', onResize);
    unsub.push(() => window.removeEventListener('resize', onResize));
  }

  // ---- input -----------------------------------------------------------------------

  const hub = app.input;
  unsub.push(
    hub.on('on', (e) => {
      const top = low + 12 * octaves;
      if (e.midi < low || e.midi > top) {
        // a real instrument reaches further than the keyboard on screen: follow it
        if (e.midi < low) low -= 12 * Math.ceil((low - e.midi) / 12);
        else low += 12 * Math.ceil((e.midi - top) / 12);
        applyRange();
      }
      const hand = e.midi < SPLIT ? 'L' : 'R';
      stage.press(e.midi, null, hand);
      stage.burst(e.midi, hand === 'L' ? stage.theme.L : stage.theme.R, 5);
      if (!played) {
        played = true;
        hint.hidden = true;
      }
      if (rec) rec.notes.push({ midi: e.midi, on: e.time - latencyOf(e.source), off: null, velocity: e.velocity });
      drawChord();
    }),
    hub.on('off', (e) => {
      stage.releaseKey(e.midi);
      if (rec) {
        for (let i = rec.notes.length - 1; i >= 0; i--) {
          if (rec.notes[i].midi === e.midi && rec.notes[i].off == null) {
            rec.notes[i].off = e.time - latencyOf(e.source);
            break;
          }
        }
      }
      drawChord();
    }),
    hub.on('status', (e) => e.source === 'keys' && keyHints()),
    hub.on('uncertain', () => {
      uncertainUntil = performance.now() + 2500;
    }),
  );

  const onKey = (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.overlay')) return;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(e.target?.tagName || '') && e.code !== 'Escape') return;
    if (e.code === 'Space') rec ? stopRecording() : startRecording();
    else if (e.code === 'Enter') playing ? stopPlayback() : startPlayback();
    else if (e.code === 'KeyM') setMetronome(!metroOn);
    else if (e.code === 'Escape') leave();
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', onKey);

  drawChord();
  drawTransport();

  // Sound and status run on a timer, so they keep time even when the browser skips animation frames.
  const pump = setInterval(() => {
    const now = performance.now();
    tickMetronome();
    if (playing) {
      const beat = playbackBeat(now);
      tickPlayback(beat);
      if (beat > playing.end) stopPlayback();
    }
    if (rec) showBanner(rec.notes.length ? `● ${t('fp.recording', { time: clock(now - rec.startedAt) })}` : `● ${t('fp.rec.wait')}`);
    else if (playing) showBanner(`▶ ${t('fp.playing', { time: clock(Math.max(0, playbackBeat(now) / playing.bps) * 1000) })}`);
    else if (now < uncertainUntil) showBanner(`⚠ ${t('fp.uncertain')}`);
    else if (!banner.hidden) showBanner('');
  }, 25);

  let raf = 0;
  let prev = performance.now();
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    stage.draw(playing ? playbackBeat(now) : 0, dt, Boolean(playing));
  };
  raf = requestAnimationFrame(frame);

  return () => {
    clearInterval(pump);
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey);
    for (const off of unsub) off?.();
    synth.stopAll(['backing', 'click']);
    stage.destroy();
  };
}
