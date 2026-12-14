// Routes #/utmaningar (every challenge) and #/utmaningar/<id> (one challenge).
// A challenge is a themed selection of songs that is open for a while each
// year. The songs stay in the catalogue; stars count towards the challenge
// while it is open. The rules live in core/badges.js.
import { app } from '../app.js';
import { h, icon, fill, loadCss, stars } from './dom.js';
import { t, tx, getLang } from '../i18n.js';
import { tn } from './habit-strings.js';
import { challengeProgress, sortChallenges, challengeWindow } from '../core/badges.js';
import { updateChallenges } from '../extras.js';
import { drawMilestone, shareDialog } from './share.js';
import { playHash, levelDots } from './home.js';

loadCss('src/ui/challenges.css');

const fmt = (options) => new Intl.DateTimeFormat(getLang(), options);
const dayText = (ts) => fmt({ day: 'numeric', month: 'long' }).format(new Date(ts));
const dateText = (ts) => fmt({ day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ts));
const gradeOf = (challenge, id) => challenge.grades.find((g) => g.id === id);
// A CSS custom property has to be set through the style attribute; only plain hex colours are let through.
const colorStyle = (challenge) => (/^#[0-9a-f]{3,8}$/i.test(challenge.color || '') ? `--ch:${challenge.color}` : null);
const leftText = (win) => (win.daysLeft <= 1 ? t('ch.left.last') : tn('ch.left', win.daysLeft));

/** ✓ Brons  ○ Silver  ○ Guld – with words, not only colour. */
function gradeChips(challenge, standing) {
  return h(
    'ul',
    { class: 'grade-chips' },
    standing.grades.map((g, i) => {
      const reached = g.reached && standing.grades.slice(0, i).every((x) => x.reached);
      return h('li', { class: `grade ${g.id}${reached ? ' reached' : ''}` }, h('span', { 'aria-hidden': 'true' }, reached ? '✓' : '○'), ' ', tx(gradeOf(challenge, g.id).title), h('span', { class: 'sr-only' }, reached ? ` – ${t('badge.earned')}` : ` – ${t('ch.have', { have: g.have, need: g.need })}`));
    }),
  );
}

function list(view) {
  const now = Date.now();
  const attempts = app.store.getAttempts(app.profile.id);
  const kid = app.isChild;
  const all = sortChallenges(app.content.challenges || [], now);
  const open = all.filter((x) => x.window.state === 'active');
  const upcoming = all.filter((x) => x.window.state === 'upcoming');

  const card = ({ challenge, window: win }) => {
    const active = win.state === 'active';
    const standing = challengeProgress(challenge, attempts, now);
    const saved = app.progress.challenges?.[challenge.id];
    const earlier = Object.keys(saved?.grades || {})
      .filter((key) => !key.startsWith(`${win.season}:`))
      .map((key) => {
        const [season, gradeId] = key.split(':');
        const grade = gradeOf(challenge, gradeId);
        return grade ? `${tx(grade.title)} ${season.slice(0, 4)}` : null;
      })
      .filter(Boolean);
    return h(
      'a',
      { class: `card challenge-card${active ? ' active' : ''}`, href: `#/utmaningar/${challenge.id}`, style: colorStyle(challenge) },
      h('span', { class: 'ch-icon', 'aria-hidden': 'true' }, icon(challenge.icon || 'trophy', 30)),
      h(
        'span',
        { class: 'grow' },
        h('strong', { class: 'ch-title' }, tx(challenge.title)),
        h('span', { class: 'muted small' }, active ? [icon('clock', 14), ' ', leftText(win), ' · '] : null, t('ch.window', { from: dayText(win.from), to: dayText(win.to) }), active ? null : ` · ${tn('ch.starts.in', win.startsIn)}`),
        h('span', { class: 'ch-desc' }, tx(challenge.description, kid)),
        active ? [gradeChips(challenge, standing), h('span', { class: 'small' }, icon('starOn', 14), ' ', t('ch.stars', { n: standing.stars, max: standing.maxStars }))] : null,
        earlier.length ? h('span', { class: 'small muted' }, t('ch.earlier', { list: earlier.join(', ') })) : null,
      ),
      h('span', { class: 'btn small' }, t('ch.open'), icon('next', 14)),
    );
  };

  fill(
    view,
    h(
      'div',
      { class: 'page challenges-page' },
      h('header', {}, h('h1', {}, icon('trophy', 28), ' ', t('ch.title')), h('p', {}, t(kid ? 'ch.lead.kid' : 'ch.lead'))),
      h('h2', {}, t('ch.now')),
      open.length ? h('div', { class: 'stack' }, open.map(card)) : h('div', { class: 'empty' }, t('ch.none.now')),
      upcoming.length ? [h('h2', {}, t('ch.upcoming')), h('div', { class: 'stack' }, upcoming.map(card))] : null,
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('ch.catalogue')),
      h('p', {}, h('a', { href: '#/framsteg' }, icon('back', 14), ' ', t('nav.progress'))),
    ),
  );
}

function detail(view, challenge) {
  const now = Date.now();
  const kid = app.isChild;
  const win = challengeWindow(challenge, now);
  const active = win.state === 'active';
  const standing = challengeProgress(challenge, app.store.getAttempts(app.profile.id), now);
  const saved = app.progress.challenges?.[challenge.id];
  const visible = new Map(app.songs().map((song) => [song.id, song]));
  const songs = standing.songs.filter((s) => visible.has(s.id));
  const hiddenCount = standing.songs.length - songs.length;
  const usesCount = (kind) => challenge.grades.some((g) => (g.count || 'any') === kind);
  const columns = ['any', 'hands', 'tempo'].filter(usesCount);

  const share = (grade, index) =>
    shareDialog(
      drawMilestone({
        kicker: tx(challenge.title),
        title: tx(grade.title),
        detail: t('ch.share.detail', { stars: standing.stars, songs: standing.songs.filter((s) => s.any).length }),
        stars: index + 1,
        maxStars: challenge.grades.length,
        name: app.profile.name,
        date: dateText(saved?.grades?.[`${win.season}:${grade.id}`] || now),
        accent: challenge.color || '#ffb648',
      }),
      { label: `${tx(challenge.title)} – ${tx(grade.title)}`, filename: `tonfall-${challenge.id}-${grade.id}.png`, text: `${tx(challenge.title)}: ${tx(grade.title)} – Tonfall` },
    );

  let ladder = true;
  const grades = standing.grades.map((g, i) => {
    const grade = gradeOf(challenge, g.id);
    ladder = ladder && g.reached;
    const reached = ladder;
    const at = saved?.grades?.[`${win.season}:${g.id}`];
    return h(
      'li',
      { class: `grade-row ${g.id}${reached ? ' reached' : ''}` },
      h('span', { class: 'grade-mark', 'aria-hidden': 'true' }, reached ? '✓' : String(i + 1)),
      h(
        'span',
        { class: 'grow' },
        h('strong', {}, tx(grade.title)),
        h('span', { class: 'small muted' }, t(`ch.req.${g.count}`, { need: g.need })),
        h('span', { class: 'row' }, h('span', { class: 'meter', role: 'img', 'aria-label': t('ch.have', { have: g.have, need: g.need }) }, h('i', { style: { width: `${Math.round((100 * g.have) / g.need)}%` } })), h('span', { class: 'small' }, t('ch.have', { have: g.have, need: g.need }))),
      ),
      reached
        ? h('span', { class: 'grade-done' }, h('span', { class: 'small' }, `✓ ${at ? t('ch.reached', { date: dayText(at) }) : t('badge.earned')}`), h('button', { type: 'button', class: 'btn small', onclick: () => share(grade, i) }, icon('share', 14), t('ch.share', { grade: tx(grade.title) })))
        : null,
    );
  });

  const songRow = (s) => {
    const song = visible.get(s.id);
    return h(
      'li',
      { class: 'ch-song' },
      h('span', { class: 'grow' }, h('strong', {}, tx(song.title)), h('span', { class: 'row small muted' }, levelDots(song.level || 1), s.plays ? tn('ch.plays', s.plays) : t('ch.plays.none'))),
      h(
        'span',
        { class: 'ch-cols' },
        columns.map((kind) => {
          const row = stars(s[kind], 3, 16);
          row.setAttribute('aria-label', t('ch.col.aria', { label: t(`ch.col.${kind}`), n: s[kind] }));
          return h('span', { class: 'ch-col' }, h('small', { class: 'muted', 'aria-hidden': 'true' }, t(`ch.col.${kind}`)), row);
        }),
      ),
      h('a', { class: 'btn small primary', href: playHash(song), 'aria-label': `${t('ch.play')}: ${tx(song.title)}` }, icon('play', 14), t('ch.play')),
    );
  };

  fill(
    view,
    h(
      'div',
      { class: 'page challenges-page', style: colorStyle(challenge) },
      h('p', {}, h('a', { href: '#/utmaningar' }, icon('back', 14), ' ', t('ch.back'))),
      h(
        'header',
        { class: 'ch-head card' },
        h('span', { class: 'ch-icon big', 'aria-hidden': 'true' }, icon(challenge.icon || 'trophy', 44)),
        h(
          'div',
          { class: 'grow' },
          h('h1', {}, tx(challenge.title)),
          h('p', {}, tx(challenge.description, kid)),
          h('p', { class: 'small' }, icon('calendar', 14), ' ', t('ch.window', { from: dayText(win.from), to: dayText(win.to) }), active ? [' · ', h('strong', {}, leftText(win))] : null),
          active ? h('p', { class: 'small' }, icon('starOn', 14), ' ', t('ch.stars', { n: standing.stars, max: standing.maxStars })) : h('p', { class: 'ch-closed' }, icon('info', 14), ' ', t('ch.closed', { date: dayText(win.from) })),
        ),
      ),
      h('section', { class: 'card', 'aria-labelledby': 'ch-grades' }, h('h2', { id: 'ch-grades' }, t('ch.grades')), h('ol', { class: 'grade-list' }, grades), h('p', { class: 'hint' }, icon('info', 14), ' ', t('ch.ladder'))),
      h(
        'section',
        { class: 'card', 'aria-labelledby': 'ch-songs' },
        h('h2', { id: 'ch-songs' }, t('ch.songs')),
        h('ul', { class: 'ch-songs' }, songs.map(songRow)),
        hiddenCount ? h('p', { class: 'small muted' }, t('ch.hidden', { n: hiddenCount })) : null,
        h('p', { class: 'hint' }, icon('info', 14), ' ', t('ch.measure')),
        h('p', { class: 'hint' }, t('ch.catalogue')),
      ),
    ),
  );
}

export default function mount(view, { params, navigate }) {
  // Make sure the saved standing is up to date (grades reached before this page existed, or on another device).
  updateChallenges(app);
  if (!params.id) return list(view);
  const challenge = (app.content.challenges || []).find((c) => c.id === params.id);
  if (!challenge) {
    navigate('#/utmaningar', { replace: true });
    return null;
  }
  detail(view, challenge);
  return null;
}
