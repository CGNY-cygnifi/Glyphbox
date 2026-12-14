// The player: one shared clock drives falling notes, staff cursor, audio and
// matching. Used full-screen for songs and embedded in lessons.
import { PlaybackClock } from '../core/clock.js';
import { TempoMatcher, WaitStepper, WINDOWS } from '../core/matcher.js';
import { summarizeTempo, summarizeWait, barRuns } from '../core/scoring.js';
import { barIndexAt, barNumber, pitchRange } from '../core/score.js';
import { Stage } from './stage.js';
import { app } from '../app.js';
import { h, icon, clear, fill, loadCss, stars } from './dom.js';
import { t, getLang } from '../i18n.js';
import './player-strings.js';

loadCss('src/ui/player.css');

const LOOKAHEAD = 0.16; // seconds of audio scheduled ahead
const KEYBOARDS = { 88: [21, 108], 76: [28, 103], 61: [36, 96], 49: [36, 84], 37: [48, 84], 25: [48, 72] };

export class Player {
  /**
   * @param {HTMLElement} root
   * @param {object} o
   * @param {object} o.score            built with buildScore()
   * @param {string} o.title
   * @param {string} [o.subtitle]
   * @param {'wait'|'tempo'|'listen'} [o.mode]
   * @param {'both'|'L'|'R'} [o.hands]
   * @param {number} [o.rate]           tempo multiplier
   * @param {{id:string, kind:string, songId?:string, arrangement?:string}} [o.activity] omit to not record attempts
   * @param {boolean} [o.compact]       embedded in a lesson: fewer controls
   * @param {boolean} [o.lockMode]      the lesson decides the mode
   * @param {HTMLElement[]} [o.extraTop] extra controls for the top bar (arrangement picker)
   * @param {(result:object, attempt:object|null) => void} [o.onFinish]
   * @param {() => void} [o.onExit]
   * @param {(result:object) => HTMLElement[]} [o.resultActions] extra buttons on the result card
   * @param {boolean} [o.accompaniment] force the generated accompaniment on or off (default: the student's setting)
   */
  constructor(root, o) {
    this.root = root;
    this.o = o;
    this.score = o.score;
    const s = app.settings;
    this.mode = o.mode || s.mode;
    this.hands = o.hands || 'both';
    if (!this.score.notes.some((n) => n.hand === 'L') || !this.score.notes.some((n) => n.hand === 'R')) this.hands = 'both';
    this.clock = new PlaybackClock({ bpm: this.score.tempo, rate: o.rate || 1 });
    this.state = 'ready';
    this.range = { from: 0, to: this.score.length, fromBar: 0, toBar: this.score.bars - 1, whole: true };
    this.loopOn = false;
    this.ramp = false;
    this.passes = [];
    this.counts = { good: 0, bad: 0 };
    this.playedMs = 0;
    this.sources = {};
    this.preroll = null;
    this.chase = null;
    this.holdSince = 0;
    this.view = o.compact ? o.view || 'both' : s.view;
    this._build();
    this._prepare();
    this._bind();
    this._frame = this._frame.bind(this);
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._frame);
  }

  // ---- setup ------------------------------------------------------------------

  _build() {
    const o = this.o;
    const seg = (cls, label, items, current, onPick) => {
      const el = h('div', { class: `seg ${cls}`, role: 'group', 'aria-label': label });
      for (const [value, text, title] of items) {
        el.append(
          h('button', { type: 'button', class: value === current ? 'on' : '', 'aria-pressed': String(value === current), title: title || text, dataset: { value }, onclick: () => onPick(value) }, text),
        );
      }
      return el;
    };
    this.el = {};
    const e = this.el;
    e.modes = seg('modes', t('player.mode'), [['listen', t('mode.listen'), t('mode.listen.help')], ['wait', t('mode.wait'), t('mode.wait.help')], ['tempo', t('mode.tempo'), t('mode.tempo.help')]], this.mode, (m) => this.setMode(m));
    const twoHands = this.score.notes.some((n) => n.hand === 'L') && this.score.notes.some((n) => n.hand === 'R');
    e.hands = seg('hands', t('player.hands'), [['L', t('hand.L')], ['both', t('hand.both')], ['R', t('hand.R')]], this.hands, (v) => this.setHands(v));
    e.hands.hidden = !twoHands;
    e.views = seg('views', t('player.view'), [['fall', t('player.view.fall')], ['both', t('player.view.both')], ['staff', t('player.view.staff')]], this.view, (v) => this.setView(v));
    e.input = h('button', { type: 'button', class: 'chip input-chip', onclick: () => this._toggleSheet('input') }, icon('piano', 16), h('span', {}));
    e.settings = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('player.settings'), title: t('player.settings'), onclick: () => this._toggleSheet('settings') }, icon('sliders'));
    e.top = h(
      'header',
      { class: 'player-top' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('common.back'), title: t('common.back'), onclick: () => this.exit() }, icon('back')),
      h('div', { class: 'player-title' }, h('strong', {}, o.title), o.subtitle ? h('span', {}, o.subtitle) : null),
      o.extraTop || null,
      o.lockMode ? null : e.modes,
      e.hands,
      e.views,
      e.input,
      e.settings,
    );
    e.staff = h('div', { class: 'player-staff', hidden: true });
    e.chords = h('div', { class: 'player-chords', hidden: true, 'aria-live': 'off' });
    e.canvas = h('canvas', { class: 'stage-canvas', tabindex: '0', 'aria-label': t('player.stage.label') });
    e.count = h('div', { class: 'countin', 'aria-hidden': 'true' });
    e.banner = h('div', { class: 'player-banner', role: 'status', 'aria-live': 'polite' });
    e.hud = h('div', { class: 'player-hud' });
    e.start = h('button', { type: 'button', class: 'btn primary big start-btn', onclick: () => this.play() }, icon('play'), h('span', {}, t('player.start')));
    e.stage = h('div', { class: 'player-stage' }, e.canvas, e.count, e.banner, e.hud, e.start);

    e.play = h('button', { type: 'button', class: 'icon-btn primary round', 'aria-label': t('player.play'), onclick: () => this.toggle() }, icon('play', 24));
    e.restart = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('player.restart'), title: `${t('player.restart')} (R)`, onclick: () => this.restart() }, icon('restart'));
    e.tempo = h('output', { class: 'tempo-value' });
    e.tempoBox = h(
      'div',
      { class: 'tempo-box', role: 'group', 'aria-label': t('player.tempo') },
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('player.slower'), onclick: () => this.setRate(this.clock.rate - 0.05) }, icon('minus', 16)),
      e.tempo,
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('player.faster'), onclick: () => this.setRate(this.clock.rate + 0.05) }, icon('plus', 16)),
    );
    e.metro = h('button', { type: 'button', class: 'icon-btn toggle', 'aria-label': t('player.metronome'), title: `${t('player.metronome')} (M)`, onclick: () => this._setting('metronome', !app.settings.metronome) }, icon('metronome'));
    e.loop = h('button', { type: 'button', class: 'icon-btn toggle', 'aria-label': t('player.loop'), title: `${t('player.loop')} (B)`, onclick: () => this.setLoop(!this.loopOn) }, icon('loop'));
    e.seek = h('input', { type: 'range', class: 'seek', min: '0', max: String(this.score.length), step: '0.01', value: '0', 'aria-label': t('player.position'), oninput: (ev) => this.seek(Number(ev.target.value), true) });
    e.pos = h('span', { class: 'pos' });
    e.sections = h('div', { class: 'sections', role: 'group', 'aria-label': t('player.sections') });
    e.full = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('player.fullscreen'), title: t('player.fullscreen'), onclick: () => this._fullscreen() }, icon('fullscreen'));
    e.bar = h('footer', { class: 'player-bar' }, e.restart, e.play, e.tempoBox, e.metro, e.loop, h('div', { class: 'seek-wrap' }, e.sections, e.seek), e.pos, o.compact ? null : e.full);
    e.sheet = h('div', { class: 'player-sheet', hidden: true });
    e.results = h('div', { class: 'results', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('result.title') });
    this.wrap = h('div', { class: `player${o.compact ? ' compact' : ''}` }, e.top, e.staff, e.chords, e.stage, e.bar, e.sheet, e.results);
    clear(this.root).append(this.wrap);

    this.stage = new Stage(e.canvas, {
      onDown: (midi) => app.input.noteOn(midi, { source: 'touch' }),
      onUp: (midi) => app.input.noteOff(midi, { source: 'touch' }),
    });
    this._buildSections();
    this._applySettings();
    this.setView(this.view, true);
  }

  _buildSections() {
    const e = this.el;
    clear(e.sections);
    const secs = this.score.sections;
    if (!secs.length) return;
    const first = this.score.firstBarNumber;
    const chip = (label, fromBar, toBar, whole) =>
      h('button', { type: 'button', class: 'chip small', dataset: { from: fromBar, to: toBar }, onclick: () => this.setRange(fromBar, toBar, whole) }, label);
    e.sections.append(chip(t('player.whole'), 0, this.score.bars - 1, true));
    for (const sec of secs) e.sections.append(chip(`${sec.name} ${sec.from}–${sec.to}`, sec.from - first, sec.to - first, false));
  }

  /** Decide which notes the student plays and build the matcher for the mode. */
  _prepare() {
    const score = this.score;
    const inHands = (n) => this.hands === 'both' || n.hand === this.hands;
    this.practiced = this.mode === 'listen' ? [] : score.notes.filter(inHands);
    this.inRange = this.practiced.filter((n) => n.start >= this.range.from - 1e-6 && n.start < this.range.to - 1e-6);
    const practicedIds = new Set(this.practiced.map((n) => n.id));
    this.stage.setScore(score, (n) => practicedIds.has(n.id));
    this.stage.setOptions({ dimOthers: this.mode !== 'listen' });
    this.stepper = new WaitStepper(this.inRange);
    this.matcher = new TempoMatcher(this.practiced, { secPerBeat: this.clock.secondsPerBeat, ...WINDOWS[app.settings.window] });
    // With the microphone on, the app's own parts stay silent while the student
    // plays: through loudspeakers the microphone would take them for the student
    // (measured, see docs/MIC.md). The click is fine. Headphone users can opt in.
    const micQuiet = () => Boolean(app.mic?.active) && !app.settings.micBacking && this.mode !== 'listen';
    this.tracks = [
      { notes: score.notes.filter((n) => !practicedIds.has(n.id)), channel: 'backing', on: () => this.mode === 'listen' || (app.settings.otherHand && !micQuiet()), i: 0 },
      { notes: score.backing, channel: 'backing', on: () => !micQuiet(), i: 0 },
      // o.accompaniment lets a lesson decide; otherwise the student's setting applies
      { notes: score.acc, channel: 'acc', on: () => (this.o.accompaniment ?? app.settings.accompaniment) && !micQuiet(), i: 0 },
    ];
    // keyboard range: the student's instrument if set, else fitted to the music
    const size = KEYBOARDS[app.settings.keyboardSize];
    const fit = pitchRange(score);
    if (size) this.stage.setRange(Math.min(size[0] + 2, fit.lo), Math.max(size[1] - 2, fit.hi));
    else this.stage.setRange(fit.lo, fit.hi);
    // computer keyboard: pick the octave that reaches the most notes
    const midis = (this.practiced.length ? this.practiced : score.notes).map((n) => n.midi);
    let best = 60;
    let bestCount = -1;
    for (let base = 24; base <= 96; base += 12) {
      const count = midis.filter((m) => m >= base && m <= base + 17).length;
      // on a tie the octave nearest middle C wins, so C4 lands on the A key
      if (count > bestCount || (count === bestCount && Math.abs(base - 60) < Math.abs(best - 60))) [best, bestCount] = [base, count];
    }
    app.keys.setBase(best);
    this._keyHints();
    this.passes = [];
    this.counts = { good: 0, bad: 0 };
    this.stage.pending.clear();
    this.stage.hints.clear();
    this.stage.loop = this.loopOn || !this.range.whole ? this.range : null;
    this.staff?.setPracticed(practicedIds);
    this.staff?.setRange(...this._staffRange());
    this.staff?.clearStates();
    this._toStart();
  }

  _keyHints() {
    const recent = performance.now() - (app.input.lastSeen.keys || -1e9) < 60000;
    const noOther = !app.input.lastSeen.midi && !app.input.lastSeen.touch && !app.input.lastSeen.mic;
    const show = recent || (noOther && !matchMedia('(pointer: coarse)').matches && !app.midi.devices.length);
    this.stage.setOptions({ keyHints: show ? app.keys.labels(getLang() === 'sv') : null });
  }

  _applySettings() {
    const s = app.settings;
    this.stage.setTheme(s.theme);
    this.stage.setOptions({ labels: s.labels, noteNames: s.noteNames, fingering: s.fingering, reduceMotion: s.reduceMotion, visibleBeats: s.fallBeats || 8 });
    if (this.matcher) Object.assign(this.matcher, WINDOWS[s.window]);
    this.el.metro.classList.toggle('on', s.metronome);
    this.el.metro.setAttribute('aria-pressed', String(s.metronome));
    this.staff?.setOptions({ fingering: s.fingering, noteNames: s.noteNames, names: ['notes', 'both'].includes(s.labels), scale: s.noteSize, follow: s.follow !== false });
    this._inputChip();
  }

  _setting(key, value) {
    app.setSettings({ [key]: value });
    this._applySettings();
  }

  _inputChip() {
    const seen = app.input.lastSeen;
    let source = Object.keys(seen).sort((a, b) => seen[b] - seen[a])[0];
    if (!source) source = app.mic?.active ? 'mic' : app.midi.devices.length ? 'midi' : matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys';
    const names = { midi: app.midi.devices[0]?.name || t('input.midi'), mic: t('input.mic'), touch: t('input.touch'), keys: t('input.keys') };
    const iconName = { midi: 'plug', mic: 'mic', touch: 'piano', keys: 'keyboard' }[source];
    clear(this.el.input).append(icon(iconName, 16), h('span', {}, names[source]));
    this.el.input.title = t('player.input.change');
    this.source = source;
  }

  _bind() {
    const hub = app.input;
    this._unsub = [
      hub.on('on', (e) => this._noteOn(e)),
      hub.on('off', (e) => this.stage.releaseKey(e.midi)),
      hub.on('uncertain', () => this._banner(t('player.uncertain'), 'warn')),
      hub.on('status', (e) => {
        if (e.source === 'midi' && e.change) this._banner(t(e.change === 'connected' ? 'player.midi.connected' : 'player.midi.lost', { name: e.port || 'MIDI' }), e.change === 'connected' ? 'good' : 'warn');
        if (e.source === 'keys') this._keyHints();
        this._inputChip();
      }),
    ];
    this._onKey = (e) => this._shortcut(e);
    window.addEventListener('keydown', this._onKey);
    this._onVis = () => document.hidden && this.state === 'playing' && this.pause();
    document.addEventListener('visibilitychange', this._onVis);
  }

  destroy() {
    this._gone = true;
    cancelAnimationFrame(this._raf);
    for (const off of this._unsub) off();
    window.removeEventListener('keydown', this._onKey);
    document.removeEventListener('visibilitychange', this._onVis);
    app.synth.stopAll(['backing', 'acc', 'click']);
    this.stage.destroy();
    this.staff?.destroy();
    this._wake?.release?.().catch(() => {});
    if (document.fullscreenElement === this.wrap) document.exitFullscreen?.();
  }

  // ---- transport ----------------------------------------------------------------

  get playing() {
    return this.state === 'playing';
  }

  /** Put the clock just before the range so the first notes glide in. */
  _toStart() {
    const lead = this.mode === 'tempo' ? 0 : Math.min(2, this.score.time.beatsPerBar);
    this.clock.pause();
    this.clock.seek(this.range.from - lead);
    this.preroll = null;
    this.chase = null;
    this.holdSince = 0;
    this._resetPointers(this.clock.beat);
    this.state = 'ready';
    this.playedMs = 0;
    this._ui();
  }

  _resetPointers(beat, mutedBefore = -Infinity) {
    for (const tr of this.tracks) {
      tr.i = 0;
      while (tr.i < tr.notes.length && tr.notes[tr.i].start < Math.max(beat, mutedBefore) - 1e-6) tr.i++;
    }
    const sc = this.score;
    const anchor = sc.pickup ? sc.barStarts[1] : 0;
    this.nextClick = anchor + Math.ceil((beat - anchor) / sc.time.pulse - 1e-6) * sc.time.pulse;
  }

  play() {
    if (this.state === 'done') return this.restart();
    if (this.playing) return;
    app.synth.ensure();
    if (this.mode === 'tempo' && app.settings.countIn) {
      this.preroll = this.clock.beat;
      this.clock.seek(this.clock.beat - this.score.time.beatsPerBar);
    }
    this._resetPointers(this.clock.beat, this.preroll ?? -Infinity);
    this.clock.start();
    this.state = 'playing';
    this._lastPlayAt = performance.now();
    navigator.wakeLock?.request?.('screen').then((w) => (this._wake = w)).catch(() => {});
    this._hideResults();
    this._ui();
  }

  pause() {
    if (!this.playing) return;
    this.playedMs += performance.now() - this._lastPlayAt;
    // while counting in, go back to where the music will resume
    if (this.preroll != null) {
      this.clock.seek(this.preroll);
      this.preroll = null;
    }
    this.clock.pause();
    this.state = 'paused';
    app.synth.stopAll(['backing', 'acc']);
    this._wake?.release?.().catch(() => {});
    this._ui();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  restart() {
    this._hideResults();
    app.synth.stopAll(['backing', 'acc']);
    this.matcher.reset();
    this.stepper.seek(this.range.from);
    this.stage.clearNoteStates();
    this.staff?.clearStates();
    this.stage.pending.clear();
    this.stage.hints.clear();
    this.passes = [];
    this.counts = { good: 0, bad: 0 };
    this._toStart();
    this.play();
  }

  /** Jump to a beat. Results from that point on are cleared. */
  seek(beat, fromSlider = false) {
    const was = this.playing;
    beat = Math.max(this.range.from - 2, Math.min(this.range.to, beat));
    app.synth.stopAll(['backing', 'acc']);
    if (was) this.playedMs += performance.now() - this._lastPlayAt;
    this.clock.pause();
    this.clock.seek(beat);
    this.preroll = null;
    this.chase = null;
    this.holdSince = 0;
    this.matcher.reset(beat);
    this.matcher.skipTo(beat);
    this.stepper.seek(beat);
    this.stage.clearNoteStates(beat);
    this.staff?.clearStates(beat);
    this.stage.pending.clear();
    this.stage.hints.clear();
    this._resetPointers(beat);
    if (this.state === 'done') this.state = 'paused';
    this._hideResults();
    if (was && !fromSlider) {
      this.state = 'paused';
      this.play();
    } else if (was) {
      this.clock.start();
      this._lastPlayAt = performance.now();
    }
    this._ui();
  }

  seekBars(delta) {
    const bar = barIndexAt(this.score, Math.max(0, this.clock.beat) + 1e-3);
    const target = Math.max(this.range.fromBar, Math.min(this.range.toBar, bar + delta));
    this.seek(this.score.barStarts[target]);
  }

  setRate(rate) {
    rate = Math.round(Math.max(0.3, Math.min(1.5, rate)) * 20) / 20;
    this.clock.setRate(rate);
    this.matcher.secPerBeat = this.clock.secondsPerBeat;
    this._ui();
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (!this.o.lockMode) app.setSettings({ mode });
    this._stopForChange();
  }

  setHands(hands) {
    this.hands = hands;
    this._stopForChange();
  }

  _stopForChange() {
    const playing = this.playing;
    this._savePartial();
    app.synth.stopAll(['backing', 'acc']);
    this._hideResults();
    this._prepare();
    for (const [name, value] of [['modes', this.mode], ['hands', this.hands]]) {
      for (const b of this.el[name].children) {
        b.classList.toggle('on', b.dataset.value === value);
        b.setAttribute('aria-pressed', String(b.dataset.value === value));
      }
    }
    if (playing) this.play();
  }

  /** Beats shaded in the staff: the practised section, or nothing for the whole piece. */
  _staffRange() {
    return this.range.whole ? [null, null] : [this.range.from, this.range.to];
  }

  /** Practise bars [fromBar, toBar] (bar indices). */
  setRange(fromBar, toBar, whole = false) {
    const sc = this.score;
    fromBar = Math.max(0, Math.min(sc.bars - 1, fromBar));
    toBar = Math.max(fromBar, Math.min(sc.bars - 1, toBar));
    this._savePartial();
    this.range = { from: sc.barStarts[fromBar], to: sc.barStarts[toBar + 1], fromBar, toBar, whole: whole || (fromBar === 0 && toBar === sc.bars - 1) };
    this.clock.setLoop(this.loopOn ? this.range.from : 0, this.loopOn ? this.range.to : 0);
    app.synth.stopAll(['backing', 'acc']);
    this._hideResults();
    this._prepare();
  }

  setLoop(on, ramp = this.ramp) {
    this.loopOn = on;
    this.ramp = ramp;
    this.clock.setLoop(on ? this.range.from : 0, on ? this.range.to : 0);
    this.stage.loop = on || !this.range.whole ? this.range : null;
    this._ui();
    if (on && this.range.whole && this.score.bars > 4) this._toggleSheet('loop', true);
  }

  async setView(view, initial = false) {
    this.view = view;
    if (!this.o.compact && !initial) app.setSettings({ view });
    for (const b of this.el.views.children) {
      b.classList.toggle('on', b.dataset.value === view);
      b.setAttribute('aria-pressed', String(b.dataset.value === view));
    }
    this.wrap.dataset.view = view;
    const wantStaff = view !== 'fall';
    this.el.staff.hidden = !wantStaff;
    if (wantStaff && !this.staff) {
      try {
        const { Staff } = await import('./staff.js');
        if (this._gone) return;
        // The view may have changed while the module loaded: always use this.view.
        if (!this.staff) {
          this.staff = new Staff(this.el.staff, this.score, {
            strip: this.view === 'both',
            fingering: app.settings.fingering,
            noteNames: app.settings.noteNames,
            names: ['notes', 'both'].includes(app.settings.labels),
            scale: app.settings.noteSize,
            follow: app.settings.follow !== false,
            onBar: (bar) => this.seek(this.score.barStarts[bar]),
          });
          this.staff.setPracticed(new Set(this.practiced.map((n) => n.id)));
          this.staff.setRange(...this._staffRange());
        }
      } catch (err) {
        console.error(err);
        this.el.staff.hidden = true;
        return;
      }
    }
    this.el.staff.hidden = this.view === 'fall';
    this.staff?.setLayout(this.view === 'both');
    this.stage.resize();
  }

  // ---- per-frame --------------------------------------------------------------

  _frame(ts) {
    this._raf = requestAnimationFrame(this._frame);
    const dt = Math.min(0.05, Math.max(0.001, (ts - this._last) / 1000));
    this._last = ts;
    if (this.playing) this._advance(dt);
    const beat = this.clock.beat;
    this.stage.draw(beat, dt, this.playing);
    this.staff?.setBeat(beat);
    this._hud(beat);
  }

  _advance(dt) {
    const tick = this.clock.tick();
    let beat = tick.beat;
    if (tick.wrapped) this._onWrap();

    if (this.preroll != null && beat >= this.preroll) this.preroll = null;

    if (this.mode === 'wait') {
      const g = this.stepper.current;
      if (g && beat >= g.start - 1e-6) {
        // hold the music at the note until it is played
        if (this.clock.running) this.clock.pause();
        if (Math.abs(this.clock.beat - g.start) > 1e-6) this.clock.seek(g.start);
        beat = g.start;
        this.chase = null;
        if (!this.holdSince) this.holdSince = performance.now();
        this.stage.pending = new Set(this.stepper.pendingMidis);
        this._maybeHint();
      } else {
        this.holdSince = 0;
        if (this.stage.pending.size) this.stage.pending = new Set();
        if (!this.clock.running) this.clock.start();
        if (this.chase != null) {
          // the student is ahead of the falling notes: catch up quickly
          if (beat < this.chase) {
            beat = Math.min(this.chase, beat + dt * this.clock.beatsPerSecond * 5);
            this.clock.seek(beat);
          } else this.chase = null;
        }
      }
    } else if (this.mode === 'tempo') {
      for (const n of this.matcher.advance(beat)) {
        if (n.start < this.range.from - 1e-6 || n.start >= this.range.to - 1e-6) continue;
        this.stage.setNoteState(n.id, 'missed');
        this.staff?.setNoteState(n.id, 'missed');
        this.counts.bad++;
      }
    }

    this._schedule(beat);

    if (this.clock.loop) return;
    let end = this.range.to;
    if (this.mode === 'wait' && this.stepper.done) {
      const last = this.inRange.at(-1);
      if (last) end = Math.min(end, last.start + Math.min(last.dur, 2) + 0.25);
    }
    if (beat >= end) this._finish(true);
  }

  _schedule(beat) {
    const synth = app.synth;
    if (!synth.ready) return;
    const bps = this.clock.beatsPerSecond;
    let horizon = beat + LOOKAHEAD * bps;
    if (this.mode === 'wait' && this.stepper.current) horizon = Math.min(horizon, this.stepper.current.start - 1e-6);
    if (this.clock.loop) horizon = Math.min(horizon, this.clock.loop.to - 1e-6);
    const out = synth.ctx.outputLatency || synth.ctx.baseLatency || 0;
    const when = (b) => Math.max(synth.time, synth.time + (b - beat) / bps - out);
    for (const tr of this.tracks) {
      while (tr.i < tr.notes.length && tr.notes[tr.i].start <= horizon) {
        const n = tr.notes[tr.i++];
        if (!tr.on() || n.start < beat - 0.5 || n.start >= this.range.to - 1e-6) continue;
        synth.play(n.midi, { when: when(n.start), dur: (n.dur / bps) * 0.96, velocity: n.velocity ?? 0.62, channel: tr.channel });
      }
    }
    const sc = this.score;
    const anchor = sc.pickup ? sc.barStarts[1] : 0;
    while (this.nextClick <= horizon) {
      const b = this.nextClick;
      this.nextClick += sc.time.pulse;
      const counting = this.preroll != null && b < this.preroll - 1e-6;
      if (!counting && (!app.settings.metronome || this.mode === 'listen')) continue;
      if (b < beat - 0.25) continue;
      const pos = (((b - anchor) % sc.time.beatsPerBar) + sc.time.beatsPerBar) % sc.time.beatsPerBar;
      synth.click(when(b), pos < 1e-6 || sc.time.beatsPerBar - pos < 1e-6);
    }
  }

  _maybeHint() {
    if (!app.settings.hints || this.stepper.hinted) return;
    const child = app.isChild;
    const waited = performance.now() - this.holdSince;
    if (this.stepper.groupWrong >= (child ? 1 : 2) || waited > (child ? 4000 : 7000)) {
      this.stepper.hint();
      this.stage.hints = new Set(this.stepper.pendingMidis);
    }
  }

  _onWrap() {
    const pass = this._summary(true);
    this.passes.push(pass);
    this._banner(t('player.pass', { n: this.passes.length, pct: Math.round((pass.quality || 0) * 100) }), pass.stars >= 2 ? 'good' : 'info');
    this.matcher.reset(this.range.from);
    this.stepper.seek(this.range.from);
    this.stage.clearNoteStates(this.range.from);
    this.staff?.clearStates(this.range.from);
    this.stage.hints.clear();
    this.counts = { good: 0, bad: 0 };
    this._resetPointers(this.range.from);
    if (this.ramp && pass.stars >= 2 && this.clock.rate < 1) this.setRate(this.clock.rate + 0.05);
  }

  // ---- input --------------------------------------------------------------------

  _noteOn(e) {
    this.sources[e.source] = (this.sources[e.source] || 0) + 1;
    if (this.source !== e.source) this._inputChip();
    // the first key press starts the exercise
    if (this.state === 'ready' && this.mode !== 'listen' && this.el.results.hidden) this.play();
    if (!this.playing || this.mode === 'listen') {
      this.stage.press(e.midi, null);
      return;
    }
    if (this.mode === 'wait') return this._waitNote(e);
    this._tempoNote(e);
  }

  /** Chord tones the microphone cannot hear one by one: shown as neither right nor wrong. */
  _unjudged(notes) {
    for (const n of notes || []) {
      this.stage.setNoteState(n.id, 'unjudged');
      this.staff?.setNoteState(n.id, 'unjudged');
    }
    if (notes?.length && !this._toldUnjudged) {
      this._toldUnjudged = true;
      this._banner(t('in.mic.chords'), 'info');
    }
  }

  _waitNote(e) {
    const g = this.stepper.current;
    const r = this.stepper.noteOn(e.midi, { single: e.source === 'mic' });
    if (r.type === 'hit') {
      this.stage.press(e.midi, true, r.note.hand);
      const state = r.status === 'clean' ? 'hit' : r.status;
      this.stage.setNoteState(r.note.id, state);
      this.staff?.setNoteState(r.note.id, state);
      this.stage.burst(e.midi, r.note.hand === 'L' ? this.stage.theme.L : this.stage.theme.R);
      this._unjudged(r.unjudged);
      if (r.status === 'clean') this.counts.good++;
      this.stage.hints.delete(e.midi);
      if (r.complete) {
        this.stage.mark(e.midi, '✓', 'good');
        this.stage.hints.clear();
        this.holdSince = 0;
        if (this.clock.beat < g.start - 1e-6) this.chase = g.start;
      }
    } else if (r.type === 'wrong') {
      this.stage.press(e.midi, false);
      this.stage.mark(e.midi, '✕', 'bad');
      this.counts.bad++;
    } else {
      this.stage.press(e.midi, r.type === 'repeat' ? true : null);
    }
  }

  _tempoNote(e) {
    const latency = app.settings.latencyMs[e.source] || 0;
    const beat = this.clock.beatAtTime((e.time - latency) / 1000);
    const accept = this.matcher.acceptBeats;
    if ((this.preroll != null && beat < this.preroll - accept) || beat < this.range.from - accept) {
      this.stage.press(e.midi, null); // counting in: nothing is judged yet
      return;
    }
    const r = this.matcher.noteOn(e.midi, beat, { single: e.source === 'mic' });
    if (r.type === 'hit') {
      this.stage.press(e.midi, true, r.note.hand);
      const state = r.timing === 'ontime' ? 'hit' : r.timing;
      this.stage.setNoteState(r.note.id, state);
      this.staff?.setNoteState(r.note.id, state);
      this.stage.burst(e.midi, r.note.hand === 'L' ? this.stage.theme.L : this.stage.theme.R, r.timing === 'ontime' ? 14 : 6);
      this._unjudged(r.unjudged);
      if (r.timing === 'ontime') this.stage.mark(e.midi, '✓', 'good');
      else this.stage.mark(e.midi, t(r.timing === 'early' ? 'fb.early' : 'fb.late'), 'warn');
      this.counts.good++;
    } else {
      this.stage.press(e.midi, false);
      this.stage.mark(e.midi, '✕', 'bad');
      this.counts.bad++;
    }
  }

  _shortcut(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) && e.target.type !== 'range') return;
    if (!this.el.results.hidden) {
      if (e.code === 'Escape') this._hideResults();
      return;
    }
    const act = {
      Space: () => tag !== 'BUTTON' && this.toggle(),
      KeyR: () => this.restart(),
      Home: () => this.restart(),
      KeyM: () => this._setting('metronome', !app.settings.metronome),
      KeyB: () => this.setLoop(!this.loopOn),
      KeyV: () => this.setView({ fall: 'both', both: 'staff', staff: 'fall' }[this.view]),
      ArrowLeft: () => this.seekBars(-1),
      ArrowRight: () => this.seekBars(1),
      ArrowUp: () => this.setRate(this.clock.rate + 0.05),
      ArrowDown: () => this.setRate(this.clock.rate - 0.05),
      Escape: () => (this.el.sheet.hidden ? this.exit() : this._toggleSheet(null)),
    }[e.code];
    if (!act) return;
    if (act() !== false) e.preventDefault();
  }

  // ---- results ----------------------------------------------------------------

  _summary(finished) {
    let r;
    if (this.mode === 'wait') {
      r = summarizeWait(this.score, this.inRange, this.stepper);
      if (finished) r.finished = this.stepper.done || r.finished;
    } else {
      r = summarizeTempo(this.score, this.inRange, this.matcher, { fromBeat: this.range.from, toBeat: finished ? this.range.to : this.clock.beat });
      r.finished = finished;
      if (!finished) r.stars = 0;
    }
    return r;
  }

  _attemptFields(result) {
    const a = this.o.activity;
    const source = Object.keys(this.sources).sort((x, y) => this.sources[y] - this.sources[x])[0] || this.source;
    const ranged = this.range.whole ? '' : `#${this.range.fromBar}-${this.range.toBar}`;
    return {
      activityId: a.id + ranged,
      kind: a.kind,
      songId: a.songId,
      arrangement: a.arrangement,
      mode: this.mode,
      hands: this.hands,
      rate: this.clock.rate,
      source,
      stars: result.stars,
      accuracy: result.mode === 'wait' ? result.quality || 0 : result.accuracy,
      durationSec: Math.round(this.playedMs / 1000),
      finished: Boolean(result.finished),
      stats: { unjudged: result.unjudged, total: result.total, played: result.played, ontime: result.ontime, early: result.early, late: result.late, missed: result.missed, wrong: result.wrong, clean: result.clean, corrected: result.corrected, helped: result.helped },
      weakBars: result.weakBars.map((b) => barNumber(this.score, b)),
      pitches: result.pitches,
    };
  }

  /** Leaving mid-way still counts as practice time. */
  _savePartial() {
    if (this.playing) this.playedMs += performance.now() - this._lastPlayAt;
    this._lastPlayAt = performance.now();
    if (!this.o.activity || this.mode === 'listen' || this.state === 'ready' || this.state === 'done') return;
    const result = this._summary(false);
    if (result.total < 4 || this.playedMs < 8000) return;
    result.stars = 0;
    result.finished = false;
    app.recordAttempt(this._attemptFields(result));
    this.playedMs = 0;
  }

  _finish() {
    if (this.playing) this.playedMs += performance.now() - this._lastPlayAt;
    this.clock.pause();
    this.state = 'done';
    this._wake?.release?.().catch(() => {});
    this._ui();
    if (this.mode === 'listen') {
      this.o.onFinish?.(null, null);
      this._toStart();
      return;
    }
    const result = this._summary(true);
    let attempt = null;
    if (this.o.activity && result.total > 0) attempt = app.recordAttempt(this._attemptFields(result)).attempt;
    this.playedMs = 0;
    this._showResults(result);
    this.o.onFinish?.(result, attempt);
  }

  _showResults(r) {
    const e = this.el;
    const sc = this.score;
    const line = (symbol, cls, label, n) => (n ? h('li', { class: cls }, h('span', { class: 'sym', 'aria-hidden': 'true' }, symbol), h('span', {}, label), h('b', {}, String(n))) : null);
    const lines =
      r.mode === 'wait'
        ? [line('✓', 'good', t('result.clean'), r.clean), line('↻', 'warn', t('result.corrected'), r.corrected), line('?', 'warn', t('result.helped'), r.helped), line('✕', 'bad', t('result.wrongKeys'), r.wrong), line('–', 'muted', t('result.unjudged'), r.unjudged)]
        : [line('✓', 'good', t('result.ontime'), r.ontime), line('◂', 'warn', t('result.early'), r.early), line('▸', 'warn', t('result.late'), r.late), line('○', 'bad', t('result.missed'), r.missed), line('✕', 'bad', t('result.wrongNotes'), r.wrong), line('–', 'muted', t('result.unjudged'), r.unjudged)];
    const headline = t(r.stars === 3 ? 'result.h3' : r.stars === 2 ? 'result.h2' : r.stars === 1 ? 'result.h1' : 'result.h0');
    const bars = h('div', { class: 'bar-map', role: 'group', 'aria-label': t('result.barmap') });
    for (const b of r.perBar) {
      const bad = b.missed + b.wrong + b.helped;
      const soso = b.early + b.late + b.corrected;
      const cls = r.weakBars.includes(b.bar) ? 'weak' : bad || soso ? 'ok' : 'clean';
      const sym = cls === 'weak' ? '✕' : cls === 'ok' ? '~' : '✓';
      bars.append(
        h('button', { type: 'button', class: `bar-cell ${cls}`, title: t('result.practiseBar', { n: barNumber(sc, b.bar) }), onclick: () => this.practiseBars(b.bar, b.bar) }, h('span', { 'aria-hidden': 'true' }, sym), h('small', {}, String(barNumber(sc, b.bar)))),
      );
    }
    const runs = barRuns(r.weakBars);
    const weak = runs.length
      ? h(
          'div',
          { class: 'weak' },
          h('p', {}, t('result.weak')),
          h(
            'div',
            { class: 'row wrap' },
            runs.map(([a, z]) =>
              h('button', { type: 'button', class: 'btn', onclick: () => this.practiseBars(a, z) }, icon('loop', 16), a === z ? t('common.bar', { n: barNumber(sc, a) }) : t('common.bars', { from: barNumber(sc, a), to: barNumber(sc, z) })),
            ),
          ),
        )
      : null;
    const trend =
      this.passes.length > 1
        ? h('p', { class: 'trend' }, t('result.trend'), ' ', this.passes.map((p) => `${Math.round((p.quality || 0) * 100)} %`).join(' → '))
        : null;
    clear(e.results).append(
      h(
        'div',
        { class: 'result-card' },
        h('div', { class: 'result-stars' }, stars(r.stars, 3, 44)),
        h('h2', {}, headline),
        h('p', { class: 'result-sub' }, t(r.mode === 'wait' ? 'result.sub.wait' : 'result.sub.tempo', { played: r.played, total: r.total, pct: Math.round(r.accuracy * 100) })),
        h('ul', { class: 'result-lines' }, lines),
        r.perBar.length > 1 ? bars : null,
        trend,
        weak,
        r.tips.length ? h('ul', { class: 'tips' }, r.tips.map((key) => h('li', {}, icon('bulb', 16), t(key)))) : null,
        h('p', { class: 'measure-note' }, icon('info', 14), t('result.measures')),
        h(
          'div',
          { class: 'row wrap result-actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => this.restart() }, icon('restart', 16), t('common.again')),
          r.mode === 'wait' && r.stars >= 2 && !this.o.lockMode
            ? h('button', { type: 'button', class: 'btn', onclick: () => (this.setMode('tempo'), this.play()) }, icon('metronome', 16), t('result.tryTempo'))
            : null,
          this.o.resultActions?.(r) || null,
          h('button', { type: 'button', class: 'btn primary', onclick: () => (this.o.onDone ? this.o.onDone(r) : this.exit()) }, t(this.o.doneLabel || 'common.done')),
        ),
      ),
    );
    e.results.hidden = false;
    e.results.querySelector('.btn.primary')?.focus();
  }

  _hideResults() {
    this.el.results.hidden = true;
  }

  /** Loop a few weak bars slowly, speeding up as they get better. */
  practiseBars(fromBar, toBar) {
    this._hideResults();
    this.loopOn = true;
    this.ramp = true;
    this.setRange(fromBar, toBar);
    if (this.clock.rate > 0.75) this.setRate(0.7);
    this.setLoop(true, true);
    this._toggleSheet(null);
    this.play();
  }

  exit() {
    this._savePartial();
    this.o.onExit?.();
  }

  // ---- small UI pieces -------------------------------------------------------------

  _banner(text, kind = 'info') {
    const b = this.el.banner;
    b.textContent = text;
    b.className = `player-banner show ${kind}`;
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => (b.className = 'player-banner'), 2600);
  }

  _fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else this.wrap.requestFullscreen?.().catch(() => {});
  }

  _ui() {
    const e = this.el;
    clear(e.play).append(icon(this.playing ? 'pause' : 'play', 24));
    e.play.setAttribute('aria-label', t(this.playing ? 'player.pause' : 'player.play'));
    e.tempo.textContent = `${Math.round(this.clock.rate * 100)} % · ${Math.round(this.score.tempo * this.clock.rate)} bpm`;
    e.loop.classList.toggle('on', this.loopOn);
    e.loop.setAttribute('aria-pressed', String(this.loopOn));
    e.start.hidden = this.state !== 'ready';
    clear(e.start).append(icon('play'), h('span', {}, t(this.mode === 'listen' ? 'player.start.listen' : this.mode === 'wait' ? 'player.start.wait' : 'player.start.tempo')));
    this.wrap.dataset.state = this.state;
    this.wrap.dataset.mode = this.mode;
    for (const c of e.sections.children) {
      const on = Number(c.dataset.from) === this.range.fromBar && Number(c.dataset.to) === this.range.toBar;
      c.classList.toggle('on', on);
      c.setAttribute('aria-pressed', String(on));
    }
  }

  _hud(beat) {
    const e = this.el;
    const sc = this.score;
    if (document.activeElement !== e.seek) e.seek.value = String(Math.max(0, beat));
    const bar = barIndexAt(sc, Math.max(0, beat));
    const posText = `${t('player.bar')} ${barNumber(sc, bar)}/${sc.bars - 1 + sc.firstBarNumber}`;
    if (e.pos.textContent !== posText) e.pos.textContent = posText;
    // count-in numbers
    let count = '';
    if (this.playing && this.preroll != null && beat < this.preroll) count = String(Math.ceil((this.preroll - beat) / sc.time.pulse - 1e-6));
    if (e.count.textContent !== count) {
      e.count.textContent = count;
      e.count.classList.toggle('show', Boolean(count));
    }
    const hud = this.mode === 'listen' ? '' : `✓ ${this.counts.good}   ✕ ${this.counts.bad}`;
    if (e.hud.textContent !== hud) e.hud.textContent = hud;
    // chord ribbon
    if (sc.chords.length && (this.view !== 'staff' || sc.arrangement === 'comp')) {
      let i = sc.chords.findIndex((c) => c.start + c.dur > beat + 1e-6);
      if (i < 0) i = sc.chords.length - 1;
      if (this._chordIndex !== i) {
        this._chordIndex = i;
        e.chords.hidden = false;
        fill(e.chords, sc.chords.slice(i, i + 5).map((c, k) => h('span', { class: k === 0 ? 'chord now' : 'chord' }, c.symbol)));
      }
    } else if (!e.chords.hidden) e.chords.hidden = true;
  }

  _toggleSheet(name, force = false) {
    const e = this.el;
    if (!name || (!force && this._sheet === name && !e.sheet.hidden)) {
      e.sheet.hidden = true;
      this._sheet = null;
      return;
    }
    this._sheet = name;
    clear(e.sheet);
    const close = h('button', { type: 'button', class: 'icon-btn small close', 'aria-label': t('common.close'), onclick: () => this._toggleSheet(null) }, icon('x', 16));
    if (name === 'settings') e.sheet.append(close, this._settingsSheet());
    else if (name === 'loop') e.sheet.append(close, this._loopSheet());
    else e.sheet.append(close, this._inputSheet());
    e.sheet.hidden = false;
  }

  _loopSheet() {
    const sc = this.score;
    const first = sc.firstBarNumber;
    const last = sc.bars - 1 + first;
    const num = (value, onchange) => h('input', { type: 'number', min: String(first), max: String(last), value: String(value), class: 'num', onchange });
    const from = num(this.range.fromBar + first, () => apply());
    const to = num(this.range.toBar + first, () => apply());
    const apply = () => {
      const a = Math.max(first, Math.min(last, Number(from.value) || first));
      const z = Math.max(a, Math.min(last, Number(to.value) || a));
      this.setRange(a - first, z - first);
      this.setLoop(true);
    };
    return h(
      'div',
      { class: 'sheet-body' },
      h('h3', {}, t('player.loop')),
      h('label', { class: 'field inline' }, t('player.loop.from'), from),
      h('label', { class: 'field inline' }, t('player.loop.to'), to),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: this.ramp, onchange: (ev) => (this.ramp = ev.target.checked) }), h('span', {}, t('player.loop.ramp'))),
      h('p', { class: 'hint' }, t('player.loop.help')),
      h('button', { type: 'button', class: 'btn', onclick: () => (this.setLoop(false), this.setRange(0, sc.bars - 1, true), this._toggleSheet(null)) }, t('player.loop.off')),
    );
  }

  _settingsSheet() {
    const s = app.settings;
    const check = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: Boolean(s[key]), onchange: (ev) => this._setting(key, ev.target.checked) }), h('span', {}, label));
    const select = (key, label, options) =>
      h('label', { class: 'field' }, h('span', {}, label), h('select', { onchange: (ev) => this._setting(key, ev.target.value) }, options.map(([v, text]) => h('option', { value: v, selected: String(s[key]) === String(v) }, text))));
    const vol = (channel, label) =>
      h(
        'label',
        { class: 'field' },
        h('span', {}, label),
        h('input', {
          type: 'range',
          min: '0',
          max: '1',
          step: '0.05',
          value: String(s.volumes[channel]),
          oninput: (ev) => {
            app.setSettings({ volumes: { ...app.settings.volumes, [channel]: Number(ev.target.value) } });
          },
        }),
      );
    return h(
      'div',
      { class: 'sheet-body' },
      h('h3', {}, t('player.settings')),
      check('countIn', t('set.countIn')),
      check('otherHand', t('set.otherHand')),
      check('accompaniment', t('set.accompaniment')),
      check('fingering', t('set.fingering')),
      check('hints', t('set.hints')),
      check('follow', t('set.follow')),
      check('micBacking', t('set.micBacking')),
      select('labels', t('set.labels'), [['none', t('set.labels.none')], ['keys', t('set.labels.keys')], ['notes', t('set.labels.notes')], ['both', t('set.labels.both')]]),
      select('noteNames', t('set.noteNames'), [['intl', 'C D E F G A B'], ['sv', 'C D E F G A H'], ['solfege', 'do re mi']]),
      select('window', t('set.window'), [['relaxed', t('set.window.relaxed')], ['normal', t('set.window.normal')], ['strict', t('set.window.strict')]]),
      select('fallBeats', t('set.fall'), [[12, t('set.fall.slow')], [8, t('set.fall.normal')], [5, t('set.fall.fast')]]),
      select('theme', t('set.theme'), [['aurora', 'Norrsken'], ['skog', 'Skog'], ['neon', 'Neon'], ['klassisk', t('set.theme.classic')]]),
      select('keyboardSize', t('set.keyboard'), [['auto', t('set.keyboard.auto')], [88, '88'], [76, '76'], [61, '61'], [49, '49'], [37, '37'], [25, '25']]),
      h('h4', {}, t('set.volume')),
      vol('piano', t('set.vol.piano')),
      vol('backing', t('set.vol.backing')),
      vol('acc', t('set.vol.acc')),
      vol('click', t('set.vol.click')),
    );
  }

  _inputSheet() {
    const midi = app.midi;
    const row = (iconName, title, detail, action) => h('div', { class: 'input-row' }, icon(iconName), h('div', {}, h('strong', {}, title), h('small', {}, detail)), action || null);
    const midiDetail = !midi.supported ? t('in.midi.unsupported') : midi.state === 'denied' ? t('in.midi.denied') : midi.devices.length ? midi.devices.map((d) => d.name).join(', ') : midi.state === 'ready' ? t('in.midi.none') : t('in.midi.idle');
    const micOn = Boolean(app.mic?.active);
    return h(
      'div',
      { class: 'sheet-body' },
      h('h3', {}, t('in.title')),
      row(
        'plug',
        t('input.midi'),
        midiDetail,
        midi.supported && midi.state !== 'ready'
          ? h('button', { type: 'button', class: 'btn small', onclick: async () => (await midi.enable(), this._toggleSheet('input', true)) }, t('in.connect'))
          : null,
      ),
      row(
        'mic',
        t('input.mic'),
        micOn ? t('in.mic.on') : t('in.mic.off'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn small',
            onclick: async () => {
              if (micOn) app.disableMic();
              else {
                const state = await app.enableMic().catch(() => 'error');
                if (state !== 'ready') this._banner(t(state === 'denied' ? 'in.mic.denied' : 'in.mic.error'), 'warn');
                else if (!app.settings.micBacking) this._banner(t('in.mic.tip'), 'info');
              }
              this._inputChip();
              this._toggleSheet('input', true);
            },
          },
          micOn ? t('in.turnOff') : t('in.turnOn'),
        ),
      ),
      row('piano', t('input.touch'), t('in.touch.help')),
      row('keyboard', t('input.keys'), t('in.keys.help')),
      h('a', { class: 'btn', href: '#/instrument' }, icon('wave', 16), t('in.test')),
    );
  }
}
