// Route #/instrument: check that the app hears what is played, whatever the
// input is (MIDI, Bluetooth MIDI, microphone, on-screen piano, computer
// keyboard), and calibrate latency by playing along with a click.
import { app } from '../app.js';
import { h, icon, fill, loadCss } from './dom.js';
import { t, getLang } from '../i18n.js';
import { toast } from './toast.js';
import { Stage } from './stage.js';
import { label as noteLabel, octaveOf } from '../core/theory.js';
import { estimateLatency, clampLatency } from '../core/latency.js';
import './profile-strings.js';

const SOURCES = ['midi', 'mic', 'touch', 'keys'];
const SOURCE_ICON = { midi: 'plug', mic: 'mic', touch: 'piano', keys: 'keyboard' };
const LOG_SIZE = 10;
const CAL = { bpm: 96, countIn: 4, clicks: 12 };

/** Performance-clock time (ms) at which audio scheduled for `audioTime` is heard. */
function heardAt(ctx, audioTime) {
  const ts = ctx.getOutputTimestamp?.();
  if (ts && ts.contextTime > 0 && ts.performanceTime > 0) return ts.performanceTime + (audioTime - ts.contextTime) * 1000;
  return performance.now() + (audioTime - ctx.currentTime + (ctx.outputLatency || ctx.baseLatency || 0)) * 1000;
}

const noteName = (midi) => `${noteLabel(midi, app.settings.noteNames)}${app.settings.noteNames === 'solfege' ? ' ' : ''}${octaveOf(midi)}`;

export default function mount(view, { back }) {
  loadCss('src/ui/instrument.css');
  let alive = true;
  const unsub = [];
  const counts = { midi: 0, mic: 0, touch: 0, keys: 0 };
  const last = {};
  let log = [];
  let total = 0;
  let midiAlert = null; // { text, kind } after a device was lost or came back
  let ble = app.ble || null;
  let bleNote = '';
  let micNote = ''; // 'starting' | 'missing' | ''
  let micFrame = null;
  let micDevices = [];
  let micCal = ''; // '' | 'busy' | 'quiet' | 'noisy'
  let uncertainUntil = 0;
  let cal = null; // running calibration
  let calResult = null;

  // ---- what the app receives -------------------------------------------------------

  const canvas = h('canvas', { class: 'it-canvas', tabindex: '0', 'aria-label': t('it.heard.keyboard') });
  const heardStatus = h('p', { class: 'it-heard-status', role: 'status', 'aria-live': 'polite' });
  const logList = h('ol', { class: 'it-log', 'aria-label': t('it.heard.last') });
  const pedal = h('span', { class: 'badge' });
  const uncertain = h('p', { class: 'it-warn', role: 'alert', hidden: true }, icon('info', 16), ' ', t('it.mic.uncertain'));
  const stage = new Stage(canvas, {
    onDown: (midi) => app.input.noteOn(midi, { source: 'touch' }),
    onUp: (midi) => app.input.noteOff(midi, { source: 'touch' }),
  });
  // Two octaves on a phone, so the keys on screen stay wide enough for a finger.
  let range = (view.clientWidth || window.innerWidth) < 560 ? [60, 84] : [48, 84];
  const applyRange = () => stage.setRange(range[0] + 2, range[1] - 2);
  const keyHints = () => stage.setOptions({ keyHints: matchMedia('(pointer: coarse)').matches && !counts.keys ? null : app.keys.labels(getLang() === 'sv') });
  stage.setTheme(app.settings.theme);
  stage.setOptions({ labels: 'keys', noteNames: app.settings.noteNames, trails: true, reduceMotion: app.settings.reduceMotion });
  app.keys.setBase(60);
  applyRange();
  keyHints();

  function drawPedal() {
    fill(pedal, app.input.sustain ? `● ${t('it.pedal.on')}` : `○ ${t('it.pedal.off')}`);
  }

  const countText = (n) => t(n === 1 ? 'it.heard.one' : 'it.heard.count', { n });
  let statusAt = 0;
  let statusTimer = 0;
  function drawHeard(force) {
    fill(
      logList,
      log.map((e) =>
        h(
          'li',
          {},
          h('strong', {}, noteName(e.midi)),
          h('span', { class: 'it-log-src' }, icon(SOURCE_ICON[e.source] || 'music', 14), t('it.heard.from', { source: t(`input.${e.source}`) })),
          e.source === 'mic' ? null : h('span', { class: 'muted' }, t('it.heard.vel', { n: Math.round(e.velocity * 100) })),
        ),
      ),
    );
    // The spoken status is updated at most once a second, so fast playing is not read out note by note.
    const wait = force ? 0 : statusAt + 1000 - performance.now();
    clearTimeout(statusTimer);
    if (wait > 0) statusTimer = setTimeout(drawStatus, wait);
    else drawStatus();
  }

  function drawStatus() {
    if (!alive) return;
    statusAt = performance.now();
    heardStatus.textContent = total ? `✓ ${countText(total)} – ${noteName(log[0].midi)} ${t('it.heard.from', { source: t(`input.${log[0].source}`) })}` : t('it.heard.none');
  }

  function receive(e) {
    if (e.midi < range[0] || e.midi > range[1]) {
      while (e.midi < range[0] && range[0] > 21) range[0] = Math.max(21, range[0] - 12);
      while (e.midi > range[1] && range[1] < 108) range[1] = Math.min(108, range[1] + 12);
      applyRange();
    }
    stage.press(e.midi, null, e.midi < 60 ? 'L' : 'R');
    const first = !counts[e.source];
    counts[e.source] = (counts[e.source] || 0) + 1;
    last[e.source] = e.midi;
    total++;
    log = [{ midi: e.midi, source: e.source, velocity: e.velocity }, ...log].slice(0, LOG_SIZE);
    drawHeard(false);
    if (first) {
      if (e.source === 'keys') keyHints();
      drawSources();
    } else updateReceived(e.source);
    if (cal) calTap(e);
  }

  // ---- sources -------------------------------------------------------------------

  const sourcesBox = h('div', { class: 'it-sources' });
  const receivedEls = {};

  function receivedText(source) {
    return counts[source] ? `✓ ${countText(counts[source])} – ${noteName(last[source])}` : '';
  }

  function updateReceived(source) {
    if (receivedEls[source]) receivedEls[source].textContent = receivedText(source);
  }

  /** One input as a card: icon, title, status (symbol + word), explanation, controls. */
  function card(source, iconName, title, status, body) {
    const word = { ok: `✓ ${t('it.status.ok')}`, off: `– ${t('it.status.off')}`, wait: `… ${t('it.status.wait')}`, problem: `⚠ ${t('it.status.problem')}`, unsupported: `✕ ${t('it.status.unsupported')}` }[status];
    const received = SOURCES.includes(source) ? (receivedEls[source] = h('p', { class: 'it-received' }, receivedText(source))) : null;
    const canPrefer = source === 'midi' || source === 'mic' || source === 'touch';
    const preferred = app.settings.input === source;
    return h(
      'article',
      { class: `card it-source ${status}` },
      h('header', { class: 'row' }, h('span', { class: 'it-source-icon' }, icon(iconName, 22)), h('h3', { class: 'grow' }, title), h('span', { class: `it-status ${status}` }, word)),
      body,
      received,
      canPrefer && status === 'ok'
        ? preferred
          ? h('span', { class: 'badge rec' }, icon('check', 12), t('it.preferred'))
          : h('button', { type: 'button', class: 'btn small', onclick: () => (app.setSettings({ input: source }), drawSources()) }, t('it.prefer'))
        : null,
    );
  }

  function midiCard() {
    const midi = app.midi;
    const alert = midiAlert ? h('p', { class: `it-warn ${midiAlert.kind}`, role: 'alert' }, midiAlert.kind === 'good' ? '✓ ' : '⚠ ', midiAlert.text) : null;
    if (!midi.supported) return card('midi', 'plug', t('it.midi.title'), 'unsupported', h('p', { class: 'hint' }, t('it.midi.unsupported')));
    if (midi.state === 'denied') return card('midi', 'plug', t('it.midi.title'), 'problem', h('p', { class: 'it-warn' }, t('it.midi.denied')));
    if (midi.state !== 'ready') {
      return card('midi', 'plug', t('it.midi.title'), 'off', [
        h('p', { class: 'hint' }, t('it.midi.idle')),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: async () => (await midi.enable(), alive && drawSources()) }, icon('plug', 16), t('it.midi.connect'))),
      ]);
    }
    if (!midi.devices.length) return card('midi', 'plug', t('it.midi.title'), 'wait', [alert, h('p', { class: 'hint' }, t('it.midi.none'))]);
    const names = midi.devices.length === 1 ? t('it.midi.one', { name: midi.devices[0].name }) : t('it.midi.n', { n: midi.devices.length });
    return card('midi', 'plug', t('it.midi.title'), 'ok', [
      alert,
      h('p', {}, names),
      midi.devices.length > 1
        ? h(
            'label',
            { class: 'field' },
            t('it.midi.devices'),
            h(
              'select',
              { onchange: (e) => app.setSettings({ midiDevice: e.target.value }) },
              h('option', { value: '', selected: !midi.selected }, t('it.midi.all')),
              midi.devices.map((d) => h('option', { value: d.id, selected: midi.selected === d.id }, [d.manufacturer, d.name].filter(Boolean).join(' '))),
            ),
          )
        : null,
    ]);
  }

  async function bleConnect() {
    bleNote = '';
    if (!ble) {
      try {
        const { BleMidiInput } = await import('../input/ble.js');
        ble = app.ble = new BleMidiInput(app.input);
      } catch {
        bleNote = 'missing';
        return drawSources();
      }
    }
    watchBle();
    drawSources();
    try {
      await ble.connect();
    } catch (err) {
      // Closing the device chooser is not an error worth reporting.
      if (err?.name !== 'NotFoundError' && err?.name !== 'AbortError') bleNote = 'fail';
    }
    if (alive) drawSources();
  }

  let bleWatched = false;
  function watchBle() {
    if (!ble || bleWatched || typeof ble.on !== 'function') return;
    bleWatched = true;
    unsub.push(ble.on('change', () => alive && drawSources()));
  }

  function bleCard() {
    const supported = ble ? ble.supported !== false : typeof navigator !== 'undefined' && 'bluetooth' in navigator;
    if (!supported) return card('ble', 'bluetooth', t('it.ble.title'), 'unsupported', h('p', { class: 'hint' }, t('it.ble.unsupported')));
    const state = ble?.state || 'off';
    const name = ble?.name || 'Bluetooth';
    const note = bleNote ? h('p', { class: 'it-warn', role: 'alert' }, '⚠ ', t(`it.ble.${bleNote}`)) : null;
    if (state === 'connected') {
      return card('ble', 'bluetooth', t('it.ble.title'), 'ok', [h('p', {}, t('it.ble.connected', { name })), h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => (ble.disconnect(), drawSources()) }, t('it.ble.disconnect')))]);
    }
    if (state === 'connecting') return card('ble', 'bluetooth', t('it.ble.title'), 'wait', h('p', { class: 'hint', role: 'status' }, t('it.ble.connecting')));
    return card('ble', 'bluetooth', t('it.ble.title'), state === 'lost' ? 'problem' : 'off', [
      state === 'lost' ? h('p', { class: 'it-warn', role: 'alert' }, '⚠ ', t('it.ble.lost', { name })) : h('p', { class: 'hint' }, t('it.ble.idle')),
      note,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: bleConnect }, icon('bluetooth', 16), t('it.ble.connect'))),
    ]);
  }

  // The microphone meter is updated in place (many times a second), not by redrawing the card.
  const meter = h('div', { class: 'it-meter', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, h('i', { class: 'it-meter-fill' }), h('b', { class: 'it-meter-floor' }));
  const meterText = h('span', { class: 'it-meter-text' });
  const hears = h('p', { class: 'it-hears' });
  const micHint = h('p', { class: 'it-warn', hidden: true }, '⚠ ', t('it.mic.low'));
  const levelPct = (rms) => (rms > 0 ? Math.max(0, Math.min(100, Math.round(((20 * Math.log10(rms) + 60) / 60) * 100))) : 0);

  function drawMeter() {
    const mic = app.mic;
    const f = micFrame;
    const pct = levelPct(f?.rms ?? mic?.level ?? 0);
    const floor = levelPct(mic?.noiseFloor ?? 0);
    meter.firstChild.style.width = `${pct}%`;
    meter.lastChild.style.left = `${floor}%`;
    meter.setAttribute('aria-valuenow', String(pct));
    meter.setAttribute('aria-label', `${t('it.mic.level.label', { n: pct })}, ${t('it.mic.noise.label', { n: floor })}`);
    meterText.textContent = `${t('it.mic.level')} ${pct} · ${t('it.mic.noise')} ${floor}`;
    if (f && f.midi != null) {
      hears.textContent = `${t('it.mic.hears', { note: noteName(Math.round(f.midi)) })}${f.clarity != null ? ` (${t('it.mic.clarity', { n: Math.round(f.clarity * 100) })})` : ''}`;
      micHint.hidden = !(f.rms < 0.006 || (mic?.noiseFloor > 0 && f.rms < mic.noiseFloor * 2));
    } else {
      hears.textContent = t('it.mic.hears.none');
    }
  }

  let micWatched = null;
  function watchMic() {
    const mic = app.mic;
    if (!mic || micWatched === mic || typeof mic.on !== 'function') return;
    micWatched = mic;
    unsub.push(mic.on('frame', (f) => (micFrame = f)));
    unsub.push(mic.on('state', () => alive && drawSources()));
    Promise.resolve(mic.devices?.())
      .then((list) => {
        micDevices = Array.isArray(list) ? list : [];
        if (alive && micDevices.length > 1) drawSources();
      })
      .catch(() => {});
  }

  async function micOn(deviceId) {
    micNote = 'starting';
    drawSources();
    let state;
    try {
      if (deviceId !== undefined && app.mic) {
        app.mic.disable();
        state = await app.mic.enable({ deviceId });
      } else state = await app.enableMic();
    } catch {
      state = app.mic ? 'error' : 'missing';
    }
    micNote = state === 'missing' ? 'missing' : '';
    if (!alive) return;
    watchMic();
    drawSources();
  }

  async function micCalibrate() {
    micCal = 'busy';
    drawSources();
    let floor = 0;
    try {
      floor = await app.mic.calibrate(1500);
    } catch {
      floor = app.mic?.noiseFloor || 0;
    }
    micCal = floor > 0.02 ? 'noisy' : 'quiet';
    if (alive) drawSources();
  }

  function micCard() {
    const mic = app.mic;
    const state = micNote || mic?.state || 'off';
    const title = t('it.mic.title');
    const privacy = h('p', { class: 'hint' }, icon('lock', 14), ' ', t('it.mic.idle'));
    const onButton = h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: () => micOn() }, icon('mic', 16), t('it.mic.on')));
    if (state === 'starting') return card('mic', 'mic', title, 'wait', h('p', { class: 'hint', role: 'status' }, t('it.mic.starting')));
    if (state === 'missing') return card('mic', 'mic', title, 'unsupported', h('p', { class: 'it-warn', role: 'alert' }, '⚠ ', t('it.mic.missing')));
    if (state === 'unsupported') return card('mic', 'mic', title, 'unsupported', h('p', { class: 'hint' }, t('it.mic.unsupported')));
    if (state === 'denied') return card('mic', 'mic', title, 'problem', [h('p', { class: 'it-warn', role: 'alert' }, '⚠ ', t('it.mic.denied')), onButton]);
    if (state === 'error') return card('mic', 'mic', title, 'problem', [h('p', { class: 'it-warn', role: 'alert' }, '⚠ ', t('it.mic.error')), onButton]);
    if (state !== 'ready') return card('mic', 'mic', title, 'off', [privacy, onButton]);
    drawMeter();
    return card('mic', 'mic', title, 'ok', [
      h('p', { role: 'status' }, t('it.mic.ready')),
      meter,
      h('div', { class: 'row between wrap small' }, meterText, hears),
      micHint,
      micDevices.length > 1
        ? h(
            'label',
            { class: 'field' },
            t('it.mic.device'),
            h('select', { onchange: (e) => micOn(e.target.value) }, h('option', { value: '' }, t('it.mic.default')), micDevices.map((d) => h('option', { value: d.id, selected: mic.deviceId === d.id }, d.label || t('it.mic.device')))),
          )
        : null,
      micCal === 'busy'
        ? h('p', { class: 'hint', role: 'status' }, t('it.mic.calibrating'))
        : micCal
          ? h('p', { class: micCal === 'noisy' ? 'it-warn' : 'it-good', role: 'status' }, micCal === 'noisy' ? `⚠ ${t('it.mic.noisy')}` : `✓ ${t('it.mic.quiet')}`)
          : null,
      h(
        'div',
        { class: 'row wrap' },
        h('button', { type: 'button', class: 'btn small', disabled: micCal === 'busy', onclick: micCalibrate }, icon('wave', 14), t('it.mic.calibrate')),
        h('button', { type: 'button', class: 'btn small ghost', onclick: () => (app.disableMic(), (micFrame = null), drawSources()) }, t('it.mic.off')),
      ),
      h('ul', { class: 'it-notes hint' }, h('li', {}, t('it.mic.single')), h('li', {}, t('it.mic.own'))),
    ]);
  }

  function drawSources() {
    if (!alive) return;
    fill(
      sourcesBox,
      midiCard(),
      bleCard(),
      micCard(),
      card('touch', 'piano', t('it.touch.title'), 'ok', h('p', { class: 'hint' }, t('it.touch.help'))),
      card('keys', 'keyboard', t('it.keys.title'), 'ok', [h('p', { class: 'hint' }, t('it.keys.help')), h('p', { class: 'small' }, t('it.keys.octave', { note: noteName(app.keys.base) }))]),
    );
  }

  // ---- latency ------------------------------------------------------------------

  const latBox = h('div', { class: 'stack' });

  function saveLatency(source, ms) {
    app.setSettings({ latencyMs: { ...app.settings.latencyMs, [source]: clampLatency(ms) } });
  }

  function calStart() {
    const ctx = app.synth.ensure();
    if (!ctx) return;
    const interval = 60 / CAL.bpm;
    const first = ctx.currentTime + 0.35;
    const audioTimes = Array.from({ length: CAL.countIn + CAL.clicks }, (_, i) => first + i * interval);
    audioTimes.forEach((when, i) => app.synth.click(when, i < CAL.countIn));
    calResult = null;
    cal = { ctx, audioTimes, taps: [], interval: interval * 1000, view: calView() };
    cal.timer = setTimeout(calFinish, (audioTimes.at(-1) - ctx.currentTime + interval * 0.6) * 1000);
    cal.tick = setInterval(calTick, 100);
    drawLatency();
    calTick();
    cal.view.stop.focus();
  }

  /** Built once per run: rebuilding it on every tick would steal focus and make screen readers repeat the text. */
  function calView() {
    const text = h('p', { class: 'it-cal-text', role: 'status' });
    const count = h('span', { class: 'it-cal-count', 'aria-hidden': 'true' });
    const dots = Array.from({ length: CAL.clicks }, () => h('i'));
    const dotBox = h('div', { class: 'it-dots', role: 'img' }, dots);
    const stop = h('button', { type: 'button', class: 'btn', onclick: () => (calStop(), drawLatency(), startBtn()?.focus()) }, t('it.lat.stop'));
    return { el: h('div', { class: 'it-cal stack' }, text, h('div', { class: 'row' }, dotBox, count), h('div', { class: 'row' }, stop)), text, count, dots, dotBox, stop };
  }

  function calTick() {
    if (!cal) return;
    const index = Math.floor(((cal.ctx.currentTime - cal.audioTimes[0]) * 1000) / cal.interval);
    const done = Math.max(0, Math.min(CAL.clicks, index - CAL.countIn + 1));
    const text = t(index < CAL.countIn ? 'it.lat.countin' : 'it.lat.go');
    const { view } = cal;
    if (view.text.textContent !== text) view.text.textContent = text;
    if (view.done === done) return;
    view.done = done;
    view.count.textContent = done ? t('it.lat.count', { done, total: CAL.clicks }) : '';
    view.dots.forEach((dot, i) => dot.classList.toggle('on', i < done));
    view.dotBox.setAttribute('aria-label', t('it.lat.progress', { done, total: CAL.clicks }));
  }

  const startBtn = () => latBox.querySelector('.it-cal-start');

  function calStop() {
    if (!cal) return;
    clearTimeout(cal.timer);
    clearInterval(cal.tick);
    app.synth.stopAll(['click']);
    cal = null;
  }

  function calTap(e) {
    cal.taps.push({ time: e.time, source: e.source });
  }

  function calFinish() {
    const run = cal;
    calStop();
    if (!alive) return;
    // Map the audio clock to the performance clock now that the context has been running.
    const clicks = run.audioTimes.slice(CAL.countIn).map((when) => heardAt(run.ctx, when));
    const bySource = {};
    for (const tap of run.taps) (bySource[tap.source] ||= []).push(tap.time);
    const source = Object.keys(bySource).sort((a, b) => bySource[b].length - bySource[a].length)[0];
    if (!source) calResult = { none: true };
    else calResult = { source, total: CAL.clicks, ...estimateLatency(clicks, bySource[source], { maxOffset: Math.min(300, run.interval / 2 - 20) }) };
    drawLatency();
    (latBox.querySelector('.it-cal-result button') || startBtn())?.focus();
  }

  function drawLatency() {
    if (!alive) return;
    const lat = app.settings.latencyMs;
    const rows = h(
      'ul',
      { class: 'it-lat-list', 'aria-label': t('it.lat.current') },
      SOURCES.map((source) => {
        const name = t(`input.${source}`);
        return h(
          'li',
          {},
          h('span', { class: 'grow row' }, icon(SOURCE_ICON[source], 16), name),
          h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('it.lat.less', { source: name }), onclick: () => (saveLatency(source, (lat[source] || 0) - 5), drawLatency()) }, icon('minus', 14)),
          h('output', {}, t('it.lat.ms', { n: lat[source] || 0 })),
          h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('it.lat.more', { source: name }), onclick: () => (saveLatency(source, (lat[source] || 0) + 5), drawLatency()) }, icon('plus', 14)),
        );
      }),
    );
    let result = null;
    const r = calResult;
    if (r && !cal) {
      if (r.none) result = h('p', { class: 'it-warn', role: 'status' }, '⚠ ', t('it.lat.none'));
      else if (!r.ok) result = h('p', { class: 'it-warn', role: 'status' }, '⚠ ', t(r.reason === 'few' ? 'it.lat.few' : 'it.lat.unsteady', { used: r.used, total: r.total, spread: r.spreadMs }));
      else {
        const name = t(`input.${r.source}`);
        result = h(
          'div',
          { class: 'stack it-cal-result' },
          h('p', { class: 'it-good', role: 'status' }, '✓ ', t('it.lat.result', { source: name, ms: r.latencyMs, spread: r.spreadMs, used: r.used })),
          h(
            'div',
            { class: 'row wrap' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn primary',
                onclick: () => {
                  saveLatency(r.source, r.latencyMs);
                  toast(`✓ ${t('it.lat.saved', { source: name, ms: r.latencyMs })}`);
                  calResult = null;
                  drawLatency();
                },
              },
              t('it.lat.save', { ms: r.latencyMs }),
            ),
          ),
        );
      }
    }
    fill(
      latBox,
      h('p', { class: 'lead' }, t('it.lat.lead')),
      cal ? cal.view.el : h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn it-cal-start', onclick: calStart }, icon('metronome', 16), t('it.lat.start'))),
      result,
      h('h4', {}, t('it.lat.current')),
      rows,
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('it.lat.note')),
    );
  }

  // ---- page -----------------------------------------------------------------------

  const page = h(
    'div',
    { class: 'page instrument' },
    h('header', { class: 'stack' }, h('h1', {}, t('it.title')), h('p', {}, t(app.isChild ? 'it.lead.kid' : 'it.lead'))),
    h(
      'section',
      { class: 'card stack it-heard' },
      h('div', { class: 'row between wrap' }, h('h2', {}, t('it.heard')), pedal),
      h('div', { class: 'it-stage' }, canvas),
      heardStatus,
      uncertain,
      h(
        'div',
        { class: 'row between wrap' },
        h('h4', {}, t('it.heard.last')),
        h(
          'button',
          {
            type: 'button',
            class: 'btn small ghost',
            onclick: () => {
              log = [];
              total = 0;
              for (const key of Object.keys(counts)) counts[key] = 0;
              drawHeard(true);
              drawSources();
            },
          },
          t('it.heard.clear'),
        ),
      ),
      logList,
    ),
    h('section', { class: 'stack' }, h('h2', {}, t('it.sources')), sourcesBox),
    h('section', { class: 'card stack' }, h('h2', {}, icon('clock', 20), ' ', t('it.lat.title')), latBox),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: () => back('#/profil') }, icon('check', 16), t('it.done'))),
  );
  view.append(page);

  const hub = app.input;
  unsub.push(
    hub.on('on', receive),
    hub.on('off', (e) => stage.releaseKey(e.midi)),
    hub.on('sustain', drawPedal),
    hub.on('uncertain', () => {
      uncertainUntil = performance.now() + 4000;
      uncertain.hidden = false;
    }),
    hub.on('status', (e) => {
      if (e.source === 'midi') {
        if (e.change === 'disconnected') midiAlert = { kind: 'warn', text: t('it.midi.lost', { name: e.port || 'MIDI' }) };
        else if (e.change === 'connected') midiAlert = { kind: 'good', text: t(midiAlert?.kind === 'warn' ? 'it.midi.back' : 'it.midi.found', { name: e.port || 'MIDI' }) };
        drawSources();
      } else if (e.source === 'keys') {
        keyHints();
        drawSources();
      }
    }),
  );

  watchBle();
  watchMic();
  drawPedal();
  drawHeard(true);
  drawSources();
  drawLatency();

  let raf = 0;
  let prev = performance.now();
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    stage.draw(0, Math.min(0.05, (now - prev) / 1000), false);
    prev = now;
    if (app.mic?.active) drawMeter();
    if (uncertainUntil && now > uncertainUntil) {
      uncertainUntil = 0;
      uncertain.hidden = true;
    }
  };
  raf = requestAnimationFrame(frame);

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    clearTimeout(statusTimer);
    calStop();
    for (const off of unsub) off?.();
    stage.destroy();
  };
}
