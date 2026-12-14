// Route #/profil: who is playing, settings, guardian controls, the profile's
// data (export / restore / reset / delete) and the optional self-hosted sync.
//
// The exported helpers at the top are pure (no DOM) so they can be tested.
import { app } from '../app.js';
import { h, icon, add, fill, loadCss } from './dom.js';
import { t, tx, LANGS, getLang } from '../i18n.js';
import { toast, dialog } from './toast.js';
import { THEMES } from './stage.js';
import { WINDOWS } from '../core/matcher.js';
import { syncAttempts, validSyncId, newSyncId, normalizeSyncUrl, stripSyncSecrets } from '../core/syncclient.js';
import './profile-strings.js';

// ---- pure helpers -------------------------------------------------------------

/** XP needed for each step of the child reward ladder. */
export const RANKS = [0, 60, 150, 300, 600, 1000];

/**
 * Where a child stands on the reward ladder.
 * @returns {{index:number, at:number, next:number|null, left:number, progress:number}}
 *   progress = 0–1 of the way from this step to the next (1 on the top step)
 */
export function childRank(xp = 0) {
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) if (xp >= RANKS[i]) index = i;
  const at = RANKS[index];
  const next = index + 1 < RANKS.length ? RANKS[index + 1] : null;
  return { index, at, next, left: next == null ? 0 : next - xp, progress: next == null ? 1 : Math.min(1, (xp - at) / (next - at)) };
}

/** Totals shown on the profile card. */
export function profileStats(progress) {
  const days = Object.values(progress.days || {});
  return {
    xp: progress.xp || 0,
    stars: Object.values(progress.activities || {}).reduce((sum, a) => sum + (a.bestStars || 0), 0),
    sec: days.reduce((sum, d) => sum + (d.sec || 0), 0),
    days: days.filter((d) => (d.attempts || 0) > 0 || (d.sec || 0) > 0).length,
    badges: Object.keys(progress.badges || {}).length,
  };
}

/** The "question for a grown-up": a multiplication a small child cannot guess. */
export function gateQuestion(random = Math.random) {
  const pick = () => 6 + Math.floor(random() * 4); // 6–9
  const a = pick();
  const b = pick();
  return { a, b, answer: a * b };
}

export function checkGate(question, input) {
  return /^\d{1,3}$/.test(String(input).trim()) && Number(String(input).trim()) === question.answer;
}

const pad = (n) => String(n).padStart(2, '0');

/** File name for a profile export: tonfall-<name>-YYYY-MM-DD.json */
export function exportFileName(profile, date = new Date()) {
  const slug = String(profile.name || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return `tonfall-${slug || 'profil'}-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * Read and tidy an export file before it is restored. A file is data from
 * outside the app, so everything the app later trusts is checked here.
 * Throws when the text is not a Tonfall profile export.
 */
export function parseBundle(text) {
  let bundle;
  try {
    bundle = JSON.parse(text);
  } catch {
    throw new Error('format');
  }
  if (!isObject(bundle) || bundle.format !== 'tonfall-profile' || !isObject(bundle.profile)) throw new Error('format');
  const p = bundle.profile;
  if (typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(p.id)) throw new Error('format');
  p.name = typeof p.name === 'string' ? p.name.trim().slice(0, 24) : '';
  p.kind = p.kind === 'child' ? 'child' : 'adult';
  p.color = Number.isInteger(p.color) && p.color >= 0 ? p.color : 0;
  p.createdAt = Number(p.createdAt) || 0;
  p.settings = isObject(p.settings) ? p.settings : {};
  p.onboarding = isObject(p.onboarding) ? p.onboarding : { done: true, experience: '', goal: '', instrument: '', input: '' };
  const g = isObject(p.guardian) ? p.guardian : {};
  p.guardian = {
    maxLevel: Number.isInteger(g.maxLevel) && g.maxLevel >= 0 && g.maxLevel <= 5 ? g.maxLevel : 0,
    hidden: Array.isArray(g.hidden) ? g.hidden.filter((x) => typeof x === 'string') : [],
    genres: Array.isArray(g.genres) ? g.genres.filter((x) => typeof x === 'string') : [],
  };
  const s = isObject(p.sync) ? p.sync : {};
  p.sync = { url: normalizeSyncUrl(s.url), id: validSyncId(s.id) ? s.id : '', token: '', lastAt: 0 };
  bundle.progress = isObject(bundle.progress) ? bundle.progress : {};
  // Links stored in progress are opened by the app: only in-app routes are kept.
  const resume = bundle.progress.resume;
  if (!isObject(resume) || typeof resume.route !== 'string' || !resume.route.startsWith('#/')) bundle.progress.resume = null;
  bundle.attempts = (Array.isArray(bundle.attempts) ? bundle.attempts : []).filter((a) => isObject(a) && typeof a.id === 'string' && a.id && Number.isFinite(a.at));
  bundle.imports = (Array.isArray(bundle.imports) ? bundle.imports : []).filter((song) => isObject(song) && typeof song.id === 'string' && song.id);
  return bundle;
}

/** Why a song is (not) shown for a profile: 'shown' | 'hidden' | 'level' | 'genre'. */
export function songVisibility(song, guardian) {
  if (guardian.hidden.includes(song.id)) return 'hidden';
  if (guardian.maxLevel && (song.level || 1) > guardian.maxLevel) return 'level';
  if (guardian.genres.includes(song.genre)) return 'genre';
  return 'shown';
}

// ---- view ---------------------------------------------------------------------

const GATE_MS = 10 * 60 * 1000;
const TABS = ['me', 'settings', 'guardian', 'data', 'about'];
const GATED = new Set(['guardian', 'data']);
let tab = 'me';
let adultOkUntil = 0;

const adultOk = () => !app.isChild || Date.now() < adultOkUntil;
const displayName = (p) => p.name || t('pf.noName');

function duration(sec) {
  const min = Math.round(sec / 60);
  return min < 60 ? t('pf.stat.min', { n: min }) : t('pf.stat.hours', { h: Math.floor(min / 60), m: min % 60 });
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Ask the grown-up question (child profiles only), then run `then`. */
function requireAdult(then) {
  if (adultOk()) return then();
  let q = gateQuestion();
  dialog(
    (close) => {
      const question = h('p', { class: 'pf-gate-q', id: 'pf-gate-q' }, t('pf.gate.question', q));
      const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '3', class: 'input', 'aria-labelledby': 'pf-gate-q', autofocus: true });
      const message = h('p', { class: 'hint', role: 'status' });
      const submit = (e) => {
        e.preventDefault();
        if (checkGate(q, input.value)) {
          adultOkUntil = Date.now() + GATE_MS;
          close();
          then();
          return;
        }
        q = gateQuestion();
        question.textContent = t('pf.gate.question', q);
        input.value = '';
        message.textContent = `✕ ${t('pf.gate.wrong')}`;
        input.focus();
      };
      return [
        h('h2', {}, icon('lock', 20), ' ', t('pf.gate.title')),
        h('p', { class: 'lead' }, t('pf.gate.lead')),
        h(
          'form',
          { class: 'stack', onsubmit: submit },
          question,
          input,
          message,
          h('div', { class: 'row wrap' }, h('button', { type: 'submit', class: 'btn primary' }, t('pf.gate.open')), h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('common.cancel'))),
        ),
        h('p', { class: 'hint' }, icon('info', 14), ' ', t('pf.gate.note')),
      ];
    },
    { label: t('pf.gate.title') },
  );
}

const seg = (label, options, value, onPick) =>
  h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': label },
    options.map(([v, text]) => h('button', { type: 'button', class: v === value ? 'on' : '', 'aria-pressed': String(v === value), onclick: () => onPick(v) }, text)),
  );

const row = (label, control, help) =>
  h('div', { class: 'pf-row' }, h('div', { class: 'pf-row-text' }, h('span', { class: 'pf-row-label' }, label), help ? h('small', { class: 'hint' }, help) : null), h('div', { class: 'pf-row-ctl' }, control));

export default async function mount(view, { navigate, query }) {
  loadCss('src/ui/profile.css');
  // main.js owns the avatar palette; it is already loaded when a view mounts.
  const { avatarColor } = await import('../main.js');
  if (TABS.includes(query?.tab)) tab = query.tab;
  if (GATED.has(tab) && !adultOk()) tab = 'me';

  const page = h('div', { class: 'page profile' });
  view.append(page);
  let alive = true;

  const avatar = (p, big) => h('span', { class: `avatar${big ? ' big' : ''}`, style: { background: avatarColor(p) }, 'aria-hidden': 'true' }, (p.name || '♪').trim().charAt(0).toUpperCase() || '♪');
  const kindBadge = (p) => h('span', { class: 'badge' }, icon(p.kind === 'child' ? 'sparkles' : 'user', 12), t(`pf.kind.${p.kind === 'child' ? 'child' : 'adult'}`));

  async function welcome() {
    if (app.profile.onboarding.done) return;
    const { showOnboarding } = await import('./onboarding.js');
    if (alive) showOnboarding({ navigate });
  }

  function switchTo(id) {
    app.switchProfile(id);
    toast(t('pf.switched', { name: displayName(app.profile) }));
    if (GATED.has(tab) && !adultOk()) tab = 'me';
    draw();
    welcome();
  }

  // ---- profile dialog (new / edit) ----------------------------------------------

  function profileDialog(existing) {
    const draft = existing ? { name: existing.name, kind: existing.kind, color: existing.color || 0 } : { name: '', kind: 'adult', color: app.store.listProfiles().length % 6 };
    dialog(
      (close) => {
        const body = h('div', { class: 'stack' });
        const name = h('input', { type: 'text', maxlength: '24', autocomplete: 'off', value: draft.name, autofocus: true, oninput: (e) => (draft.name = e.target.value) });
        const save = (e) => {
          e.preventDefault();
          draft.name = draft.name.trim().slice(0, 24);
          if (existing) {
            Object.assign(existing, draft);
            app.store.saveProfile(existing);
            if (existing.id === app.profile.id) {
              Object.assign(app.profile, draft);
              app.saveProfile();
              app.applySettings();
            }
            close();
            toast(t('pf.saved'));
            draw();
            return;
          }
          const created = app.store.createProfile({ ...draft, lang: getLang() });
          close();
          toast(t('pf.created', { name: displayName(created) }));
          switchTo(created.id);
        };
        const pickKind = (kind) => {
          const apply = () => {
            draft.kind = kind;
            drawBody();
          };
          // Turning a child profile into an adult one lifts its limits: adults only.
          if (existing?.kind === 'child' && kind === 'adult') requireAdult(apply);
          else apply();
        };
        function drawBody() {
          fill(
            body,
            h('label', { class: 'field' }, t('pf.name'), name),
            h('div', { class: 'field' }, h('span', {}, t('pf.kind')), seg(t('pf.kind'), [['adult', t('pf.kind.adult')], ['child', t('pf.kind.child')]], draft.kind, pickKind), h('small', { class: 'hint' }, t('pf.kind.help'))),
            h(
              'div',
              { class: 'field' },
              h('span', {}, t('pf.color')),
              h(
                'div',
                { class: 'pf-swatches', role: 'group', 'aria-label': t('pf.color') },
                [0, 1, 2, 3, 4, 5].map((i) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'pf-swatch',
                      style: { background: avatarColor({ color: i }) },
                      'aria-label': t('pf.color.n', { n: i + 1 }),
                      'aria-pressed': String(draft.color === i),
                      onclick: () => ((draft.color = i), drawBody()),
                    },
                    draft.color === i ? icon('check', 18) : null,
                  ),
                ),
              ),
            ),
          );
        }
        drawBody();
        return [
          h('h2', {}, t(existing ? 'pf.edit.title' : 'pf.new.title')),
          h(
            'form',
            { class: 'stack', onsubmit: save },
            body,
            h('div', { class: 'row wrap' }, h('button', { type: 'submit', class: 'btn primary' }, t(existing ? 'common.save' : 'pf.create')), h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('common.cancel'))),
          ),
        ];
      },
      { label: t(existing ? 'pf.edit.title' : 'pf.new.title') },
    );
  }

  // ---- tab: profiles --------------------------------------------------------------

  function statTiles(stats) {
    const tile = (ic, value, label) => h('div', { class: 'pf-stat' }, icon(ic, 18), h('strong', {}, value), h('span', {}, label));
    return h('div', { class: 'pf-stats' }, tile('sparkles', String(stats.xp), t('pf.stat.xp')), tile('starOn', String(stats.stars), t('pf.stat.stars')), tile('clock', duration(stats.sec), t('pf.stat.time')), tile('calendar', String(stats.days), t('pf.stat.days')));
  }

  function rewards(stats) {
    const rank = childRank(stats.xp);
    const names = RANKS.map((_, i) => t(`pf.rank.${i}`));
    const icons = ['music', 'search', 'up', 'sparkles', 'flame', 'trophy'];
    return h(
      'section',
      { class: 'card pf-rewards stack' },
      h('h2', {}, icon('gift', 20), ' ', t('pf.rewards')),
      h('p', { class: 'pf-rank-now' }, t('pf.rank', { rank: names[rank.index] })),
      h(
        'div',
        { class: 'pf-meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(rank.progress * 100)), 'aria-label': rank.next == null ? t('pf.rank.top') : t('pf.rank.next', { n: rank.left, rank: names[rank.index + 1] }) },
        h('i', { style: { width: `${Math.round(rank.progress * 100)}%` } }),
      ),
      h('p', { class: 'hint' }, rank.next == null ? t('pf.rank.top') : t('pf.rank.next', { n: rank.left, rank: names[rank.index + 1] })),
      h(
        'ol',
        { class: 'pf-ranks' },
        RANKS.map((xp, i) =>
          h(
            'li',
            { class: i <= rank.index ? 'on' : '', 'aria-current': i === rank.index ? 'step' : null },
            h('span', { class: 'pf-rank-icon' }, icon(i <= rank.index ? icons[i] : 'lock', 20)),
            h('strong', {}, names[i]),
            h('small', {}, `${xp} XP · ${i <= rank.index ? `✓ ${t('pf.rank.reached')}` : t('pf.rank.locked')}`),
          ),
        ),
      ),
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('pf.rewards.how')),
    );
  }

  function mePanel() {
    const p = app.profile;
    const stats = profileStats(app.progress);
    const others = app.store.listProfiles().filter((x) => x.id !== p.id);
    return [
      h(
        'section',
        { class: 'card pf-hero' },
        avatar(p, true),
        h(
          'div',
          { class: 'grow stack' },
          h('div', { class: 'row wrap' }, h('h2', {}, displayName(p)), kindBadge(p), h('span', { class: 'badge rec' }, icon('check', 12), t('pf.active'))),
          statTiles(stats),
          h(
            'div',
            { class: 'row wrap' },
            h('button', { type: 'button', class: 'btn', onclick: () => profileDialog(p) }, icon('user', 16), t('pf.edit')),
            h('a', { class: 'btn ghost', href: '#/framsteg' }, icon('chart', 16), t('pf.progress.link')),
            stats.badges ? h('span', { class: 'badge' }, icon('trophy', 12), t('pf.badges', { n: stats.badges })) : null,
          ),
        ),
      ),
      p.kind === 'child' ? rewards(stats) : null,
      h(
        'section',
        { class: 'stack' },
        h('div', { class: 'row between wrap' }, h('h2', {}, t('pf.others')), h('button', { type: 'button', class: 'btn primary', onclick: () => profileDialog(null) }, icon('plus', 16), t('pf.new'))),
        others.length
          ? h(
              'ul',
              { class: 'pf-people' },
              others.map((o) =>
                h(
                  'li',
                  { class: 'card' },
                  avatar(o),
                  h('div', { class: 'grow' }, h('strong', {}, displayName(o)), h('div', { class: 'row wrap small muted' }, kindBadge(o), `${profileStats(app.store.getProgress(o.id)).xp} XP`)),
                  h('button', { type: 'button', class: 'btn small', onclick: () => switchTo(o.id) }, icon('users', 14), t('pf.switch', { name: displayName(o) })),
                ),
              ),
            )
          : h('p', { class: 'empty' }, t('pf.others.none')),
      ),
    ];
  }

  // ---- tab: settings --------------------------------------------------------------

  function settingsPanel() {
    const s = app.settings;
    /** Save a setting. Language changes re-render the whole view (see main.js). */
    const set = (patch, redraw = true) => {
      app.setSettings(patch);
      if (redraw && !('lang' in patch) && alive) draw();
    };
    const check = (key, label, help) =>
      h('label', { class: 'check pf-check' }, h('input', { type: 'checkbox', checked: Boolean(s[key]), onchange: (e) => set({ [key]: e.target.checked }, false) }), h('span', {}, label, help ? h('small', { class: 'hint' }, help) : null));
    const select = (key, label, options, cast = String) =>
      h('select', { class: 'input', 'aria-label': label, onchange: (e) => set({ [key]: cast(e.target.value) }, false) }, options.map(([v, text]) => h('option', { value: String(v), selected: String(s[key] ?? options[0][0]) === String(v) }, text)));
    const preview = {
      piano: () => app.synth.play(60, { dur: 0.7, velocity: 0.8, channel: 'piano' }),
      backing: () => app.synth.play(67, { dur: 0.7, velocity: 0.7, channel: 'backing' }),
      acc: () => [48, 55, 64].forEach((m) => app.synth.play(m, { dur: 0.9, velocity: 0.6, channel: 'acc' })),
      click: () => app.synth.click(0, true),
    };
    const volume = (channel) => {
      const label = t(`pf.set.vol.${channel}`);
      const out = h('output', {}, `${Math.round(s.volumes[channel] * 100)} %`);
      return h(
        'div',
        { class: 'pf-vol' },
        h('span', { class: 'pf-row-label' }, label),
        h('input', {
          type: 'range',
          min: '0',
          max: '1',
          step: '0.05',
          value: String(s.volumes[channel]),
          'aria-label': label,
          oninput: (e) => {
            const value = Number(e.target.value);
            set({ volumes: { ...app.settings.volumes, [channel]: value } }, false);
            out.textContent = `${Math.round(value * 100)} %`;
          },
        }),
        out,
        h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('pf.set.try', { name: label }), title: t('pf.set.try', { name: label }), onclick: () => (app.synth.ensure(), preview[channel]()) }, icon('volume', 16)),
      );
    };
    const sizeOut = h('output', {}, `${Math.round((s.noteSize || 1) * 100)} %`);
    const win = WINDOWS[s.window] || WINDOWS.normal;
    return [
      h(
        'section',
        { class: 'card stack' },
        h('h2', {}, t('pf.set.look')),
        row(t('pf.set.lang'), seg(t('pf.set.lang'), Object.entries(LANGS), s.lang, (lang) => set({ lang }))),
        row(t('pf.set.noteNames'), seg(t('pf.set.noteNames'), [['intl', 'C D E F G A B'], ['sv', 'C D E F G A H'], ['solfege', 'do re mi']], s.noteNames, (noteNames) => set({ noteNames }))),
        row(t('pf.set.labels'), select('labels', t('pf.set.labels'), [['none', t('pf.set.labels.none')], ['keys', t('pf.set.labels.keys')], ['notes', t('pf.set.labels.notes')], ['both', t('pf.set.labels.both')]])),
        h(
          'div',
          { class: 'stack' },
          h('span', { class: 'pf-row-label' }, t('pf.set.theme')),
          h(
            'div',
            { class: 'pf-themes', role: 'group', 'aria-label': t('pf.set.theme') },
            Object.entries(THEMES).map(([id, th]) =>
              h(
                'button',
                { type: 'button', class: 'pf-theme', 'aria-pressed': String(s.theme === id), onclick: () => set({ theme: id }) },
                h('span', { class: 'pf-theme-art', style: { background: `linear-gradient(${th.bg[0]}, ${th.bg[1]})` }, 'aria-hidden': 'true' }, h('i', { style: { background: th.L } }), h('i', { style: { background: th.R } }), h('i', { style: { background: th.L } }), h('i', { style: { background: th.R } })),
                h('span', {}, s.theme === id ? icon('check', 14) : null, t(`pf.theme.${id}`)),
              ),
            ),
          ),
        ),
        h(
          'div',
          { class: 'pf-vol' },
          h('span', { class: 'pf-row-label' }, t('pf.set.noteSize')),
          h('input', {
            type: 'range',
            min: '0.8',
            max: '1.6',
            step: '0.1',
            value: String(s.noteSize || 1),
            'aria-label': t('pf.set.noteSize'),
            oninput: (e) => {
              set({ noteSize: Number(e.target.value) }, false);
              sizeOut.textContent = `${Math.round(Number(e.target.value) * 100)} %`;
            },
          }),
          sizeOut,
          h('span', { class: 'pf-note-preview', 'aria-hidden': 'true' }, '♪'),
        ),
        check('contrast', t('pf.set.contrast'), t('pf.set.contrast.help')),
        check('reduceMotion', t('pf.set.motion'), t('pf.set.motion.help')),
      ),
      h(
        'section',
        { class: 'card stack' },
        h('h2', {}, t('pf.set.play')),
        check('fingering', t('pf.set.fingering')),
        check('hints', t('pf.set.hints')),
        check('countIn', t('pf.set.countIn')),
        check('otherHand', t('pf.set.otherHand')),
        check('accompaniment', t('pf.set.accompaniment')),
        check('metronome', t('pf.set.metronome')),
        row(
          t('pf.set.window'),
          seg(t('pf.set.window'), [['relaxed', t('pf.set.window.relaxed')], ['normal', t('pf.set.window.normal')], ['strict', t('pf.set.window.strict')]], s.window, (window) => set({ window })),
          t('pf.set.window.help', { accept: win.acceptMs, good: win.goodMs }),
        ),
        row(t('pf.set.fall'), select('fallBeats', t('pf.set.fall'), [[8, t('pf.set.fall.normal')], [12, t('pf.set.fall.slow')], [5, t('pf.set.fall.fast')]], Number)),
        row(t('pf.set.keyboard'), select('keyboardSize', t('pf.set.keyboard'), [['auto', t('pf.set.keyboard.auto')], [88, '88'], [76, '76'], [61, '61'], [49, '49'], [37, '37'], [25, '25']], (v) => (v === 'auto' ? v : Number(v)))),
        row(t('pf.set.input'), select('input', t('pf.set.input'), [['auto', t('pf.set.input.auto')], ['midi', t('input.midi')], ['mic', t('input.mic')], ['touch', t('input.touch')]])),
        h('div', { class: 'row wrap' }, h('a', { class: 'btn', href: '#/instrument' }, icon('wave', 16), t('pf.set.instrument'))),
      ),
      h('section', { class: 'card stack' }, h('h2', {}, t('pf.set.sound')), volume('piano'), volume('backing'), volume('acc'), volume('click')),
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('pf.set.saved')),
    ];
  }

  // ---- tab: guardian --------------------------------------------------------------

  function guardianPanel() {
    const p = app.profile;
    const g = p.guardian;
    const all = app.songs({ includeHidden: true }).sort((a, b) => tx(a.title).localeCompare(tx(b.title), getLang()));
    const genres = [...new Set(all.map((song) => song.genre).filter(Boolean))];
    const count = h('p', { class: 'hint', role: 'status' });
    const list = h('ul', { class: 'pf-songs' });
    let q = '';
    const save = () => {
      app.saveProfile();
      drawList();
    };
    function drawList() {
      count.textContent = t('pf.guard.count', { shown: app.songs().length, total: all.length });
      const needle = q.trim().toLowerCase();
      const hits = all.filter((song) => !needle || tx(song.title).toLowerCase().includes(needle) || String(song.composer || '').toLowerCase().includes(needle));
      const LIMIT = 80;
      fill(
        list,
        hits.slice(0, LIMIT).map((song) => {
          const state = songVisibility(song, g);
          const hidden = g.hidden.includes(song.id);
          const status = { shown: `✓ ${t('pf.guard.visible')}`, hidden: `✕ ${t('pf.guard.hidden')}`, level: `✕ ${t('pf.guard.byLevel')}`, genre: `✕ ${t('pf.guard.byGenre')}` }[state];
          return h(
            'li',
            { class: state === 'shown' ? '' : 'off' },
            h('div', { class: 'grow' }, h('strong', {}, tx(song.title)), h('small', { class: 'muted' }, [song.composer, `${t('common.level')} ${song.level || 1}`, t(`genre.${song.genre}`)].filter(Boolean).join(' · '))),
            h('span', { class: `pf-state ${state === 'shown' ? 'ok' : 'no'}` }, status),
            h(
              'button',
              {
                type: 'button',
                class: 'btn small',
                'aria-label': `${t(hidden ? 'pf.guard.show' : 'pf.guard.hide')}: ${tx(song.title)}`,
                onclick: () => {
                  g.hidden = hidden ? g.hidden.filter((id) => id !== song.id) : [...g.hidden, song.id];
                  save();
                },
              },
              icon(hidden ? 'eye' : 'eyeOff', 14),
              t(hidden ? 'pf.guard.show' : 'pf.guard.hide'),
            ),
          );
        }),
        hits.length ? null : h('li', { class: 'muted' }, t('pf.guard.none')),
        hits.length > LIMIT ? h('li', { class: 'muted' }, t('pf.guard.more', { n: LIMIT })) : null,
      );
    }
    drawList();
    return [
      h(
        'section',
        { class: 'card stack' },
        h('h2', {}, icon('lock', 20), ' ', t('pf.guard.title')),
        h('p', { class: 'lead' }, t('pf.guard.lead', { name: displayName(p) })),
        count,
        row(
          t('pf.guard.level'),
          h(
            'select',
            { class: 'input', 'aria-label': t('pf.guard.level'), onchange: (e) => ((g.maxLevel = Number(e.target.value)), save()) },
            [0, 1, 2, 3, 4, 5].map((n) => h('option', { value: String(n), selected: g.maxLevel === n }, n ? t('pf.guard.level.n', { n }) : t('pf.guard.level.any'))),
          ),
        ),
        h(
          'fieldset',
          { class: 'pf-genres' },
          h('legend', { class: 'pf-row-label' }, t('pf.guard.genres')),
          genres.map((genre) =>
            h(
              'label',
              { class: 'check' },
              h('input', {
                type: 'checkbox',
                checked: !g.genres.includes(genre),
                onchange: (e) => {
                  g.genres = e.target.checked ? g.genres.filter((x) => x !== genre) : [...g.genres.filter((x) => x !== genre), genre];
                  save();
                },
              }),
              t(`genre.${genre}`),
            ),
          ),
        ),
      ),
      h(
        'section',
        { class: 'card stack' },
        h(
          'div',
          { class: 'row between wrap' },
          h('h2', {}, t('pf.guard.songs')),
          h(
            'button',
            {
              type: 'button',
              class: 'btn small',
              onclick: () => {
                g.hidden = [];
                g.genres = [];
                g.maxLevel = 0;
                app.saveProfile();
                toast(t('pf.guard.restored'));
                draw();
              },
            },
            icon('eye', 14),
            t('pf.guard.restore'),
          ),
        ),
        h('label', { class: 'field' }, t('pf.guard.search'), h('input', { type: 'text', autocomplete: 'off', oninput: (e) => ((q = e.target.value), drawList()) })),
        list,
      ),
    ];
  }

  // ---- tab: data and sync ---------------------------------------------------------

  function confirmDelete(p) {
    const name = displayName(p);
    const word = p.name ? p.name : t('pf.data.delete.word');
    dialog(
      (close) => {
        const go = h('button', { type: 'submit', class: 'btn danger', disabled: true }, icon('trash', 16), t('pf.data.delete.do'));
        const input = h('input', { type: 'text', autocomplete: 'off', autofocus: true, oninput: (e) => (go.disabled = e.target.value.trim().toLowerCase() !== word.trim().toLowerCase()) });
        const submit = (e) => {
          e.preventDefault();
          if (go.disabled) return;
          app.store.deleteProfile(p.id);
          if (!app.store.activeId) app.store.createProfile({ lang: getLang() });
          app.loadProfile();
          close();
          toast(t('pf.data.deleted', { name }));
          tab = 'me';
          draw();
          welcome();
        };
        return [
          h('h2', {}, icon('trash', 20), ' ', t('pf.data.delete.title', { name })),
          h('p', {}, t('pf.data.delete.body')),
          h(
            'form',
            { class: 'stack', onsubmit: submit },
            h('label', { class: 'field' }, t('pf.data.delete.type', { word }), input),
            h('div', { class: 'row wrap' }, go, h('button', { type: 'button', class: 'btn', onclick: close }, t('common.cancel'))),
          ),
        ];
      },
      { label: t('pf.data.delete.title', { name }) },
    );
  }

  function confirmReset(p) {
    const name = displayName(p);
    const box = dialog(
      (close) => [
        h('h2', {}, t('pf.data.reset.title', { name })),
        h('p', {}, t('pf.data.reset.body')),
        p.sync?.url && p.sync?.id ? h('p', { class: 'hint' }, '⚠ ', t('pf.data.reset.sync')) : null,
        h(
          'div',
          { class: 'row wrap' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn danger',
              onclick: () => {
                app.store.resetProfile(p.id);
                app.updateProgress(() => {});
                close();
                toast(t('pf.data.reset.done'));
                draw();
              },
            },
            icon('restart', 16),
            t('pf.data.reset.do'),
          ),
          h('button', { type: 'button', class: 'btn', autofocus: true, onclick: close }, t('common.cancel')),
        ),
      ],
      { label: t('pf.data.reset.title', { name }) },
    );
    box.el.querySelector('[autofocus]')?.focus(); // the safe choice, not the first button
  }

  async function restoreFrom(file) {
    let bundle;
    try {
      if (file.size > 30 * 1024 * 1024) throw new Error('format');
      bundle = parseBundle(await file.text());
    } catch {
      toast(`✕ ${t('pf.data.restore.fail')}`);
      return;
    }
    const existed = app.store.listProfiles().some((x) => x.id === bundle.profile.id);
    const id = app.store.importProfile(bundle);
    const restored = app.store.getProfile(id);
    if (!alive) return;
    if (id === app.profile.id) app.updateProgress(() => {});
    draw();
    if (existed || id === app.profile.id) {
      toast(`✓ ${t('pf.data.merged', { name: displayName(restored) })}`);
      return;
    }
    dialog(
      (close) => [
        h('h2', {}, icon('check', 20), ' ', t('pf.data.restored', { name: displayName(restored) })),
        h(
          'div',
          { class: 'row wrap' },
          h('button', { type: 'button', class: 'btn primary', onclick: () => (close(), (tab = 'me'), switchTo(id)) }, icon('users', 16), t('pf.data.restore.switch')),
          h('button', { type: 'button', class: 'btn', onclick: close }, t('common.close')),
        ),
      ],
      { label: t('pf.data.restored', { name: displayName(restored) }) },
    );
  }

  function syncCard() {
    const p = app.profile;
    const cfg = p.sync;
    const status = h('p', { class: 'pf-sync-status', role: 'status', 'aria-live': 'polite' });
    const lastLine = () => (cfg.lastAt ? t('pf.sync.last', { when: new Date(cfg.lastAt).toLocaleString(getLang()) }) : t('pf.sync.never'));
    status.textContent = lastLine();
    const save = () => app.saveProfile();
    const url = h('input', {
      type: 'url',
      inputmode: 'url',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: t('pf.sync.url.ph'),
      value: cfg.url,
      onchange: (e) => {
        const clean = normalizeSyncUrl(e.target.value);
        e.target.setAttribute('aria-invalid', String(Boolean(e.target.value.trim()) && !clean));
        cfg.url = clean;
        if (clean) e.target.value = clean;
        save();
      },
    });
    const id = h('input', {
      type: 'text',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: '64',
      value: cfg.id,
      onchange: (e) => {
        const value = e.target.value.trim();
        e.target.setAttribute('aria-invalid', String(Boolean(value) && !validSyncId(value)));
        cfg.id = validSyncId(value) ? value : '';
        save();
      },
    });
    const token = h('input', { type: 'password', autocomplete: 'new-password', value: cfg.token, onchange: (e) => ((cfg.token = e.target.value), save()) });
    const run = h('button', { type: 'button', class: 'btn primary' }, icon('refresh', 16), t('pf.sync.now'));
    run.addEventListener('click', async () => {
      run.disabled = true;
      status.textContent = t('pf.sync.busy');
      const result = await syncAttempts({ store: app.store, profileId: p.id, url: cfg.url, syncId: cfg.id, token: cfg.token });
      run.disabled = false;
      if (!result.ok) {
        status.textContent = `✕ ${t(`pf.sync.err.${result.error}`)}`;
        return;
      }
      cfg.lastAt = Date.now();
      // The profile may have been switched while the request was on its way.
      if (app.profile.id === p.id) {
        save();
        if (result.received) app.updateProgress(() => {});
      } else app.store.saveProfile(p);
      status.textContent = `✓ ${result.uploaded || result.received ? t('pf.sync.ok', { up: result.uploaded, down: result.received }) : t('pf.sync.ok.none')} ${lastLine()}`;
    });
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, icon('refresh', 20), ' ', t('pf.sync.title')),
      h('p', { class: 'lead' }, t('pf.sync.lead')),
      h('label', { class: 'field' }, t('pf.sync.url'), url),
      h(
        'label',
        { class: 'field' },
        t('pf.sync.id'),
        h('div', { class: 'row wrap' }, h('span', { class: 'grow' }, id), h('button', { type: 'button', class: 'btn small', onclick: () => ((cfg.id = newSyncId()), (id.value = cfg.id), id.setAttribute('aria-invalid', 'false'), save()) }, icon('plus', 14), t('pf.sync.newId'))),
        h('small', { class: 'hint' }, t('pf.sync.id.help')),
      ),
      h('label', { class: 'field' }, t('pf.sync.token'), token, h('small', { class: 'hint' }, t('pf.sync.token.help'))),
      h(
        'div',
        { class: 'row wrap' },
        run,
        h(
          'button',
          {
            type: 'button',
            class: 'btn ghost',
            onclick: () => {
              Object.assign(cfg, { url: '', id: '', token: '', lastAt: 0 });
              save();
              toast(t('pf.sync.offDone'));
              draw();
            },
          },
          t('pf.sync.off'),
        ),
      ),
      status,
    );
  }

  function dataPanel() {
    const p = app.profile;
    const bundle = app.store.exportProfile(p.id);
    const kb = Math.max(1, Math.round(JSON.stringify(bundle).length / 1024));
    const fileInput = h('input', {
      type: 'file',
      accept: '.json,application/json',
      hidden: true,
      onchange: (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (file) restoreFrom(file);
      },
    });
    const action = (button, help) => h('div', { class: 'pf-action' }, button, h('small', { class: 'hint' }, help));
    return [
      h(
        'section',
        { class: 'card stack' },
        h('h2', {}, t('pf.data.title')),
        h('p', { class: 'lead' }, t('pf.data.lead')),
        h(
          'dl',
          { class: 'pf-facts' },
          h('div', {}, h('dt', {}, t('pf.data.attempts')), h('dd', {}, String(bundle.attempts.length))),
          h('div', {}, h('dt', {}, t('pf.data.imports')), h('dd', {}, String(bundle.imports.length))),
          h('div', {}, h('dt', {}, t('pf.data.size')), h('dd', {}, t('pf.data.kb', { n: kb }))),
        ),
        action(
          h(
            'button',
            {
              type: 'button',
              class: 'btn',
              onclick: () => {
                const file = exportFileName(p);
                download(file, JSON.stringify(stripSyncSecrets(app.store.exportProfile(p.id)), null, 1), 'application/json');
                toast(`✓ ${t('pf.data.exported', { file })}`);
              },
            },
            icon('download', 16),
            t('pf.data.export'),
          ),
          t('pf.data.export.help'),
        ),
        action(h('button', { type: 'button', class: 'btn', onclick: () => fileInput.click() }, icon('upload', 16), t('pf.data.restore')), t('pf.data.restore.help')),
        fileInput,
        action(h('button', { type: 'button', class: 'btn danger', onclick: () => confirmReset(p) }, icon('restart', 16), t('pf.data.reset')), t('pf.data.reset.help')),
        action(h('button', { type: 'button', class: 'btn danger', onclick: () => confirmDelete(p) }, icon('trash', 16), t('pf.data.delete')), t('pf.data.delete.help')),
      ),
      syncCard(),
    ];
  }

  // ---- tab: about -----------------------------------------------------------------

  function aboutPanel() {
    const songs = [...app.content.songs.values()];
    return [
      h(
        'section',
        { class: 'card stack' },
        h('h2', {}, t('pf.about.title')),
        h('p', { class: 'pf-tagline' }, t('app.tagline')),
        h(
          'ul',
          { class: 'pf-about' },
          h('li', {}, icon('gift', 18), h('span', {}, t('pf.about.free'))),
          h('li', {}, icon('file', 18), h('span', {}, t('pf.about.code'))),
          h('li', {}, icon('music', 18), h('span', {}, t('pf.about.content'))),
          h('li', {}, icon('lock', 18), h('span', {}, t('pf.about.local'))),
          h('li', {}, icon('info', 18), h('span', {}, t('pf.about.measure'))),
        ),
      ),
      app.content.packs.length
        ? h(
            'section',
            { class: 'card stack' },
            h('h2', {}, t('pf.about.packs')),
            h(
              'ul',
              { class: 'pf-packs' },
              app.content.packs.map((pack) => h('li', {}, t('pf.about.pack', { title: tx(pack.title) || pack.id, version: pack.version || '–', songs: songs.filter((song) => song.pack === pack.id).length }))),
            ),
          )
        : null,
    ];
  }

  // ---- frame ----------------------------------------------------------------------

  function tabBar() {
    const open = (id) => {
      const go = () => {
        tab = id;
        draw();
        page.querySelector('[role="tab"][aria-selected="true"]')?.focus();
      };
      if (GATED.has(id)) requireAdult(go);
      else go();
    };
    const bar = h(
      'div',
      { class: 'pf-tabs', role: 'tablist', 'aria-label': t('pf.tabs') },
      TABS.map((id) => {
        const locked = GATED.has(id) && !adultOk();
        return h(
          'button',
          { type: 'button', role: 'tab', id: `pf-tab-${id}`, class: 'chip', 'aria-selected': String(tab === id), 'aria-controls': 'pf-panel', tabindex: tab === id ? '0' : '-1', onclick: () => open(id) },
          locked ? icon('lock', 14) : null,
          t(`pf.tab.${id}`),
          locked ? h('span', { class: 'sr-only' }, ` (${t('pf.locked')})`) : null,
        );
      }),
    );
    bar.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const tabs = [...bar.querySelectorAll('[role="tab"]')];
      const next = tabs[(tabs.indexOf(document.activeElement) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next?.focus();
      e.preventDefault();
    });
    return bar;
  }

  function draw() {
    if (!alive) return;
    const panels = { me: mePanel, settings: settingsPanel, guardian: guardianPanel, data: dataPanel, about: aboutPanel };
    fill(
      page,
      h('header', { class: 'stack' }, h('h1', {}, t('pf.title')), h('p', {}, t(app.isChild ? 'pf.lead.kid' : 'pf.lead'))),
      tabBar(),
      h('div', { class: 'pf-panel stack', id: 'pf-panel', role: 'tabpanel', 'aria-labelledby': `pf-tab-${tab}` }, panels[tab]()),
    );
  }

  draw();
  return () => {
    alive = false;
  };
}
