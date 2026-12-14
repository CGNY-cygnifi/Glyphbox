// Start page and song library: pick a song and the notes start falling.
import { app } from '../app.js';
import { h, icon, clear, add, fill, loadCss, stars } from './dom.js';
import { t, tx, addStrings, getLang } from '../i18n.js';
import { online } from '../core/host.js';
import { buildScore, availableArrangements, ARRANGEMENT_LEVEL } from '../core/score.js';
import { recommendArrangement } from '../content.js';
import { THEMES } from './stage.js';
import { toast, dialog } from './toast.js';
import { isBlack } from '../core/theory.js';
import { sortChallenges } from '../core/badges.js';

loadCss('src/ui/home.css');

addStrings({
  sv: {
    'home.hello': 'Vad vill du spela?',
    'home.hello.name': 'Hej {name}! Vad vill du spela?',
    'home.search': 'Sök titel eller kompositör',
    'home.resume': 'Fortsätt där du slutade',
    'home.free': 'Frispel',
    'home.challenge.sub': 'Utmaning · {n} dagar kvar',
    'home.challenge.last': 'Utmaning · sista dagen',
    'home.free.sub': 'Spela fritt och se tonerna lysa',
    'home.chart': 'Topplistan',
    'home.chart.sub': 'Mest spelat just nu',
    'home.midi': 'Sök MIDI på nätet',
    'home.midi.sub': 'Hämta låtar från BitMidi',
    'home.open': 'Öppna MIDI eller MusicXML',
    'home.open.sub': 'Dina egna filer stannar i enheten',
    'home.daily': 'Dagens pass',
    'home.daily.sub': 'Fem minuter som räcker',
    'home.course': 'Kursen',
    'home.course.sub': 'Från första tonen',
    'home.recent': 'Senast spelade',
    'home.all': 'Alla låtar',
    'home.favs': 'Favoriter',
    'home.level.any': 'Alla nivåer',
    'home.skill.any': 'Alla färdigheter',
    'home.sort.rec': 'Passar mig',
    'home.sort.az': 'A–Ö',
    'home.sort.level': 'Lättast först',
    'home.none': 'Inga låtar matchar. Prova att ta bort ett filter.',
    'home.listen': 'Lyssna på {title}',
    'home.fav.add': 'Lägg till favorit',
    'home.fav.remove': 'Ta bort favorit',
    'home.details': 'Arrangemang och detaljer',
    'home.count': '{n} låtar',
    'home.suggest': 'Föreslå en låt',
    'home.suggest.title': 'Föreslå musik till katalogen',
    'home.suggest.help': 'Katalogen tar bara med fria verk, egna stycken eller musik med verifierad licens. Förslaget sparas i din profil – skicka det gärna vidare till projektet.',
    'home.suggest.song': 'Titel',
    'home.suggest.by': 'Kompositör eller artist',
    'home.suggest.why': 'Kommentar eller länk till källa',
    'home.suggest.saved': 'Förslaget är sparat. Texten är kopierad.',
    'home.suggest.copy': 'Spara och kopiera',
    'home.drop': 'Släpp filen för att spela den',
    'home.import.fail': 'Filen gick inte att läsa.',
    'home.import.ok': '{title} är importerad.',
    'home.import.hands': 'Filen säger inte vilken hand som spelar vad – händerna är delade efter tonhöjd.',
    'song.rec': 'Passar dig',
    'song.play': 'Öva',
    'song.listen': 'Lyssna',
    'song.sheet': 'Noter',
    'song.guide': 'Lär dig steg för steg',
    'song.sections': 'Öva ett avsnitt',
    'song.arrangements': 'Arrangemang',
    'song.license': 'Källa och licens',
    'song.lic.composition': 'Komposition',
    'song.lic.arrangement': 'Arrangemang',
    'song.lic.notation': 'Notfil',
    'song.lic.audio': 'Ljud',
    'song.best': 'Bästa resultat',
    'song.remove': 'Ta bort importen',
    'skill.femfinger': 'Femfingerläge',
    'skill.fjardedelar': 'Fjärdedelar',
    'skill.handflytt': 'Handflytt',
    'skill.attondelar': 'Åttondelar',
    'skill.punkterat': 'Punkterade noter',
    'skill.tretakt': 'Tretakt',
    'skill.sexattondelstakt': '6/8-takt',
    'skill.sextondelar': 'Sextondelar',
    'skill.fortecken': 'Förtecken',
    'skill.ackord': 'Ackord',
    'skill.brutna-ackord': 'Brutna ackord',
    'skill.bada-hander': 'Båda händerna',
    'skill.vanster-hand': 'Vänster hand',
    'skill.handvaxling': 'Händerna turas om',
    'skill.svarta-tangenter': 'Svarta tangenter',
    'skill.pauser': 'Pauser',
    'skill.upptakt': 'Upptakt',
    'skill.legato': 'Legato',
    'skill.hopp': 'Hopp',
  },
  en: {
    'home.hello': 'What would you like to play?',
    'home.hello.name': 'Hi {name}! What would you like to play?',
    'home.search': 'Search title or composer',
    'home.resume': 'Continue where you left off',
    'home.free': 'Free play',
    'home.challenge.sub': 'Challenge · {n} days left',
    'home.challenge.last': 'Challenge · last day',
    'home.free.sub': 'Play freely and watch the notes glow',
    'home.chart': 'The chart',
    'home.chart.sub': 'Most played right now',
    'home.midi': 'Find MIDI online',
    'home.midi.sub': 'Download songs from BitMidi',
    'home.open': 'Open MIDI or MusicXML',
    'home.open.sub': 'Your own files stay on this device',
    'home.daily': 'Today’s session',
    'home.daily.sub': 'Five minutes is enough',
    'home.course': 'The course',
    'home.course.sub': 'From the very first note',
    'home.recent': 'Recently played',
    'home.all': 'All songs',
    'home.favs': 'Favourites',
    'home.level.any': 'All levels',
    'home.skill.any': 'All skills',
    'home.sort.rec': 'Fits me',
    'home.sort.az': 'A–Z',
    'home.sort.level': 'Easiest first',
    'home.none': 'No songs match. Try removing a filter.',
    'home.listen': 'Listen to {title}',
    'home.fav.add': 'Add favourite',
    'home.fav.remove': 'Remove favourite',
    'home.details': 'Arrangements and details',
    'home.count': '{n} songs',
    'home.suggest': 'Suggest a song',
    'home.suggest.title': 'Suggest music for the catalogue',
    'home.suggest.help': 'The catalogue only includes public-domain works, original pieces or music with a verified licence. The suggestion is saved in your profile – please pass it on to the project.',
    'home.suggest.song': 'Title',
    'home.suggest.by': 'Composer or artist',
    'home.suggest.why': 'Comment or link to a source',
    'home.suggest.saved': 'Suggestion saved. The text has been copied.',
    'home.suggest.copy': 'Save and copy',
    'home.drop': 'Drop the file to play it',
    'home.import.fail': 'The file could not be read.',
    'home.import.ok': '{title} was imported.',
    'home.import.hands': 'The file does not say which hand plays what – the hands were split by pitch.',
    'song.rec': 'Fits you',
    'song.play': 'Practise',
    'song.listen': 'Listen',
    'song.sheet': 'Sheet music',
    'song.guide': 'Learn it step by step',
    'song.sections': 'Practise a section',
    'song.arrangements': 'Arrangements',
    'song.license': 'Source and licence',
    'song.lic.composition': 'Composition',
    'song.lic.arrangement': 'Arrangement',
    'song.lic.notation': 'Notation file',
    'song.lic.audio': 'Audio',
    'song.best': 'Best result',
    'song.remove': 'Remove the import',
    'skill.femfinger': 'Five-finger position',
    'skill.fjardedelar': 'Quarter notes',
    'skill.handflytt': 'Moving the hand',
    'skill.attondelar': 'Eighth notes',
    'skill.punkterat': 'Dotted notes',
    'skill.tretakt': 'Triple time',
    'skill.sexattondelstakt': '6/8 time',
    'skill.sextondelar': 'Sixteenth notes',
    'skill.fortecken': 'Accidentals',
    'skill.ackord': 'Chords',
    'skill.brutna-ackord': 'Broken chords',
    'skill.bada-hander': 'Hands together',
    'skill.vanster-hand': 'Left hand',
    'skill.handvaxling': 'Alternating hands',
    'skill.svarta-tangenter': 'Black keys',
    'skill.pauser': 'Rests',
    'skill.upptakt': 'Pickup',
    'skill.legato': 'Legato',
    'skill.hopp': 'Leaps',
  },
});

/** Student level 1–5 estimated from the placement answer and earned stars. */
export function studentLevel() {
  const base = { new: 1, some: 2, returning: 3, advanced: 4 }[app.profile.onboarding.experience] || 1;
  const earned = Object.values(app.progress.activities).reduce((sum, a) => sum + (a.bestStars || 0), 0);
  return Math.min(5, base + Math.floor(earned / 18));
}

/** Best stars for a song across its arrangements. */
export function songStars(progress, songId) {
  let best = 0;
  for (const [id, a] of Object.entries(progress.activities)) {
    if (id.startsWith(`song:${songId}:`) && !id.includes('#')) best = Math.max(best, a.bestStars || 0);
  }
  return best;
}

export function levelDots(level) {
  const el = h('span', { class: 'level', role: 'img', 'aria-label': `${t('common.level')} ${level}` });
  for (let i = 1; i <= 5; i++) el.append(h('i', { class: i <= level ? 'on' : '' }));
  return el;
}

const thumbCache = new Map();
/** A tiny picture of the song's first bars as falling notes. */
function drawThumb(canvas, song) {
  let notes = thumbCache.get(song.id);
  if (!notes) {
    try {
      const score = buildScore(song, { arrangement: availableArrangements(song).filter((a) => a !== 'comp').at(-1) });
      const span = Math.min(score.length, score.time.beatsPerBar * 4 + score.pickup);
      notes = { list: score.notes.filter((n) => n.start < span), span };
    } catch {
      notes = { list: [], span: 1 };
    }
    thumbCache.set(song.id, notes);
  }
  const theme = THEMES[app.settings.theme] || THEMES.aurora;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = (canvas.width = 280 * dpr);
  const hgt = (canvas.height = 120 * dpr);
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, hgt);
  g.addColorStop(0, theme.bg[0]);
  g.addColorStop(1, theme.bg[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, hgt);
  if (!notes.list.length) return;
  let lo = Math.min(...notes.list.map((n) => n.midi)) - 2;
  let hi = Math.max(...notes.list.map((n) => n.midi)) + 2;
  while (hi - lo < 18) {
    lo--;
    hi++;
  }
  const kw = w / (hi - lo + 1);
  const ppb = (hgt - 8 * dpr) / notes.span;
  for (const n of notes.list) {
    const color = n.hand === 'L' ? theme.L : theme.R;
    const x = (n.midi - lo) * kw + kw * 0.12;
    const yBottom = hgt - 6 * dpr - n.start * ppb;
    const hh = Math.max(3 * dpr, n.dur * ppb - 2 * dpr);
    ctx.shadowColor = color;
    ctx.shadowBlur = theme.glow ? 8 * dpr : 0;
    ctx.fillStyle = color;
    ctx.globalAlpha = isBlack(n.midi) ? 0.75 : 1;
    ctx.beginPath();
    ctx.roundRect?.(x, yBottom - hh, kw * 0.76, hh, 2.5 * dpr);
    if (!ctx.roundRect) ctx.rect(x, yBottom - hh, kw * 0.76, hh);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  const line = ctx.createLinearGradient(0, 0, w, 0);
  line.addColorStop(0, theme.L);
  line.addColorStop(1, theme.R);
  ctx.fillStyle = line;
  ctx.fillRect(0, hgt - 5 * dpr, w, 2 * dpr);
}

export function playHash(song, { arr, mode, view, from, to, guide } = {}) {
  const q = new URLSearchParams();
  if (arr) q.set('arr', arr);
  if (mode) q.set('mode', mode);
  if (view) q.set('view', view);
  if (from != null) q.set('from', from);
  if (to != null) q.set('to', to);
  if (guide) q.set('guide', '1');
  const qs = q.toString();
  return `#/spela/${encodeURIComponent(song.id)}${qs ? `?${qs}` : ''}`;
}

/** Arrangement to open: the one used last time, else the recommended one. */
export function preferredArrangement(song) {
  const acts = app.progress.activities;
  let last = null;
  for (const arr of availableArrangements(song)) {
    const a = acts[`song:${song.id}:${arr}`];
    if (a && (!last || a.lastAt > last.at)) last = { arr, at: a.lastAt };
  }
  return last ? last.arr : recommendArrangement(song, studentLevel());
}

export function songDetails(song, navigate) {
  const level = studentLevel();
  const rec = recommendArrangement(song, level);
  const acts = app.progress.activities;
  const lic = song.license || {};
  const licRow = (key) => {
    const l = lic[key];
    if (!l) return null;
    return h('li', {}, h('span', {}, t(`song.lic.${key}`)), h('span', {}, [l.author, l.license, l.source].filter(Boolean).join(' · ')));
  };
  dialog(
    (close) => {
      const go = (opts) => {
        close();
        navigate(playHash(song, opts));
      };
      const sections = (() => {
        try {
          return buildScore(song, { arrangement: rec }).sections;
        } catch {
          return [];
        }
      })();
      return [
        h('div', { class: 'row between' }, h('div', {}, h('h2', {}, tx(song.title)), h('p', { class: 'muted' }, song.composer)), h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('common.close'), onclick: close }, icon('x'))),
        h('div', { class: 'row wrap' }, levelDots(song.level || 1), h('span', { class: 'badge' }, t(`genre.${song.genre}`)), (song.skills || []).map((s) => h('span', { class: 'badge' }, t(`skill.${s}`)))),
        h('h4', {}, t('song.arrangements')),
        h(
          'div',
          { class: 'stack arr-list' },
          availableArrangements(song).map((arr) => {
            const a = acts[`song:${song.id}:${arr}`];
            return h(
              'div',
              { class: 'arr-row' },
              h('div', { class: 'grow' }, h('strong', {}, t(`arr.${arr}`)), ' ', arr === rec ? h('span', { class: 'badge rec' }, icon('check', 12), t('song.rec')) : null, h('div', { class: 'row small muted' }, levelDots(Math.min(5, (song.level || 1) + (ARRANGEMENT_LEVEL[arr] || 0))), a ? stars(a.bestStars, 3, 14) : null)),
              h('button', { type: 'button', class: 'btn small', onclick: () => go({ arr, mode: 'listen' }) }, icon('play', 14), t('song.listen')),
              h('button', { type: 'button', class: 'btn small primary', onclick: () => go({ arr }) }, t('song.play')),
            );
          }),
        ),
        h(
          'div',
          { class: 'row wrap' },
          h('button', { type: 'button', class: 'btn primary', onclick: () => go({ arr: preferredArrangement(song), guide: 1 }) }, icon('flag', 16), t('song.guide')),
          h('button', { type: 'button', class: 'btn', onclick: () => go({ arr: preferredArrangement(song), view: 'staff' }) }, icon('file', 16), t('song.sheet')),
        ),
        sections.length
          ? [h('h4', {}, t('song.sections')), h('div', { class: 'row wrap' }, sections.map((s) => h('button', { type: 'button', class: 'chip', onclick: () => go({ arr: preferredArrangement(song), from: s.from, to: s.to }) }, `${s.name} · ${t('common.bars', { from: s.from, to: s.to })}`)))]
          : null,
        h('h4', {}, t('song.license')),
        h('ul', { class: 'lic' }, ['composition', 'arrangement', 'notation', 'audio'].map(licRow)),
        song.pack === 'import'
          ? h('button', { type: 'button', class: 'btn danger', onclick: () => (app.store.removeImport(app.profile.id, song.id), close(), navigate('#/', { replace: true })) }, icon('trash', 16), t('song.remove'))
          : null,
      ];
    },
    { label: tx(song.title) },
  );
}

async function importFiles(files, navigate) {
  let last = null;
  for (const file of files) {
    try {
      const { importFile } = await import('../core/importer.js');
      const song = await importFile(file);
      app.store.saveImport(app.profile.id, song);
      last = song;
      toast(t('home.import.ok', { title: tx(song.title) }));
      // the file did not say which hand plays what: tell the student it is a guess
      if (song.importInfo?.hands === 'pitch') toast(t('home.import.hands'));
    } catch (err) {
      console.error(err);
      toast(`${t('home.import.fail')}${err?.message ? ` (${file.name}: ${err.message})` : ''}`);
    }
  }
  if (last) navigate(playHash(last, { mode: 'listen' }));
}

function suggestDialog() {
  dialog(
    (close) => {
      const title = h('input', { type: 'text', autofocus: true, maxlength: '120' });
      const by = h('input', { type: 'text', maxlength: '120' });
      const why = h('textarea', { rows: '3', maxlength: '600' });
      const save = async () => {
        if (!title.value.trim()) return title.focus();
        const s = { title: title.value.trim(), by: by.value.trim(), note: why.value.trim(), at: Date.now() };
        app.updateProgress((p) => p.suggestions.push(s));
        const text = `Tonfall – låtförslag / song suggestion\nTitel: ${s.title}\nUpphov: ${s.by}\nKommentar: ${s.note}`;
        await navigator.clipboard?.writeText(text).catch(() => {});
        toast(t('home.suggest.saved'));
        close();
      };
      return [
        h('h2', {}, t('home.suggest.title')),
        h('p', { class: 'hint' }, t('home.suggest.help')),
        h('label', { class: 'field' }, t('home.suggest.song'), title),
        h('label', { class: 'field' }, t('home.suggest.by'), by),
        h('label', { class: 'field' }, t('home.suggest.why'), why),
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { type: 'button', class: 'btn', onclick: close }, t('common.cancel')), h('button', { type: 'button', class: 'btn primary', onclick: save }, t('home.suggest.copy'))),
      ];
    },
    { label: t('home.suggest.title') },
  );
}

export default function mount(view, { navigate }) {
  const state = { q: '', genre: 'all', level: 0, skill: '', favs: false, sort: 'rec' };
  const grid = h('div', { class: 'song-grid' });
  const count = h('span', { class: 'muted small' });
  const recentRow = h('div', { class: 'song-row' });
  const recentBox = h('section', { class: 'stack', hidden: true }, h('h2', {}, t('home.recent')), recentRow);

  const card = (song, compact = false) => {
    const progress = app.progress;
    const title = tx(song.title);
    const fav = progress.favorites.includes(song.id);
    const best = songStars(progress, song.id);
    const canvas = h('canvas', { class: 'thumb', 'aria-hidden': 'true' });
    requestAnimationFrame(() => drawThumb(canvas, song));
    const favBtn = h(
      'button',
      {
        type: 'button',
        class: `icon-btn small fav${fav ? ' on' : ''}`,
        'aria-pressed': String(fav),
        'aria-label': t(fav ? 'home.fav.remove' : 'home.fav.add'),
        title: t(fav ? 'home.fav.remove' : 'home.fav.add'),
        onclick: () => {
          app.updateProgress((p) => {
            p.favorites = p.favorites.includes(song.id) ? p.favorites.filter((id) => id !== song.id) : [...p.favorites, song.id];
          });
          draw();
        },
      },
      icon(fav ? 'heartOn' : 'heart', 18),
    );
    return h(
      'article',
      { class: `song-card${compact ? ' compact' : ''}` },
      h(
        'a',
        { class: 'song-main', href: playHash(song, { arr: preferredArrangement(song) }) },
        canvas,
        h('span', { class: 'song-play', 'aria-hidden': 'true' }, icon('play', 22)),
        h('span', { class: 'song-info' }, h('strong', {}, title), h('span', {}, song.composer)),
      ),
      h(
        'div',
        { class: 'song-meta' },
        levelDots(song.level || 1),
        best ? stars(best, 3, 14) : h('span', { class: 'badge' }, t(`genre.${song.genre}`)),
        h('span', { class: 'grow' }),
        h('a', { class: 'icon-btn small', href: playHash(song, { arr: preferredArrangement(song), mode: 'listen' }), 'aria-label': t('home.listen', { title }), title: t('song.listen') }, icon('volume', 18)),
        favBtn,
        h('button', { type: 'button', class: 'icon-btn small', 'aria-label': `${t('home.details')}: ${title}`, title: t('home.details'), onclick: () => songDetails(song, navigate) }, icon('more', 18)),
      ),
    );
  };

  function draw() {
    const progress = app.progress;
    const level = studentLevel();
    const all = app.songs();
    const q = state.q.trim().toLowerCase();
    let list = all.filter((s) => {
      if (state.genre !== 'all' && s.genre !== state.genre) return false;
      if (state.level && (s.level || 1) !== state.level) return false;
      if (state.skill && !(s.skills || []).includes(state.skill)) return false;
      if (state.favs && !progress.favorites.includes(s.id)) return false;
      if (!q) return true;
      return [s.title?.sv, s.title?.en, typeof s.title === 'string' ? s.title : '', s.composer].join(' ').toLowerCase().includes(q);
    });
    const collator = new Intl.Collator(getLang());
    if (state.sort === 'az') list.sort((a, b) => collator.compare(tx(a.title), tx(b.title)));
    else if (state.sort === 'level') list.sort((a, b) => (a.level || 1) - (b.level || 1) || collator.compare(tx(a.title), tx(b.title)));
    else list.sort((a, b) => Math.abs((a.level || 1) - level) - Math.abs((b.level || 1) - level) || (a.level || 1) - (b.level || 1));
    clear(grid);
    if (!list.length) grid.append(h('div', { class: 'empty' }, t('home.none')));
    else add(grid, list.map((s) => card(s)));
    count.textContent = t('home.count', { n: list.length });

    const recents = progress.recents.map((id) => all.find((s) => s.id === id)).filter(Boolean).slice(0, 6);
    recentBox.hidden = !recents.length || Boolean(q);
    fill(recentRow, recents.map((s) => card(s, true)));
  }

  const songs = app.songs();
  const genres = [...new Set(songs.map((s) => s.genre))];
  const skills = [...new Set(songs.flatMap((s) => s.skills || []))];
  const genreChips = h('div', { class: 'row wrap', role: 'group', 'aria-label': 'Genre' });
  const setGenre = (g) => {
    state.genre = g;
    for (const c of genreChips.children) c.setAttribute('aria-pressed', String(c.dataset.g === g));
    draw();
  };
  add(
    genreChips,
    h('button', { type: 'button', class: 'chip', dataset: { g: 'all' }, 'aria-pressed': 'true', onclick: () => setGenre('all') }, t('common.all')),
    genres.map((g) => h('button', { type: 'button', class: 'chip', dataset: { g }, 'aria-pressed': 'false', onclick: () => setGenre(g) }, t(`genre.${g}`))),
    h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: (e) => ((state.favs = !state.favs), e.currentTarget.setAttribute('aria-pressed', String(state.favs)), draw()) }, icon('heart', 14), t('home.favs')),
  );
  const select = (key, options, cast = String) =>
    h('select', { class: 'input', 'aria-label': options[0][1], onchange: (e) => ((state[key] = cast(e.target.value)), draw()) }, options.map(([v, text]) => h('option', { value: v }, text)));

  const p = app.profile;
  const progress = app.progress;
  const fileInput = h('input', { type: 'file', accept: '.mid,.midi,.xml,.musicxml,.mxl', multiple: true, hidden: true, onchange: (e) => importFiles([...e.target.files], navigate) });
  // a themed challenge that is open right now gets a card of its own
  const challenge = sortChallenges(app.content.challenges || []).find((x) => x.window.state === 'active');
  const quick = (href, ic, title, sub, onclick) =>
    h(href ? 'a' : 'button', { class: 'quick', href, type: href ? null : 'button', onclick }, h('span', { class: 'quick-icon' }, icon(ic, 22)), h('span', {}, h('strong', {}, title), h('small', {}, sub)));

  const page = h(
    'div',
    { class: 'page home' },
    h(
      'header',
      { class: 'home-head' },
      h('h1', {}, p.name ? t('home.hello.name', { name: p.name }) : t('home.hello')),
      h('label', { class: 'search' }, icon('search', 20), h('span', { class: 'sr-only' }, t('home.search')), h('input', { type: 'search', placeholder: t('home.search'), autocomplete: 'off', oninput: (e) => ((state.q = e.target.value), draw()) })),
    ),
    h(
      'div',
      { class: 'quick-row' },
      progress.resume ? quick(progress.resume.route, 'play', t('home.resume'), progress.resume.label) : null,
      quick('#/kurs', 'book', t('home.course'), t('home.course.sub')),
      quick('#/trana', 'target', t('home.daily'), t('home.daily.sub')),
      quick('#/fri', 'sparkles', t('home.free'), t('home.free.sub')),
      app.isChild || !online() ? null : quick('#/topplista', 'flame', t('home.chart'), t('home.chart.sub')),
      app.isChild || !online() ? null : quick('#/midisok', 'search', t('home.midi'), t('home.midi.sub')),
      challenge ? quick(`#/utmaningar/${challenge.challenge.id}`, challenge.challenge.icon || 'trophy', tx(challenge.challenge.title), challenge.window.daysLeft > 1 ? t('home.challenge.sub', { n: challenge.window.daysLeft }) : t('home.challenge.last')) : null,
      quick(null, 'upload', t('home.open'), t('home.open.sub'), () => fileInput.click()),
      fileInput,
    ),
    recentBox,
    h(
      'section',
      { class: 'stack' },
      h('div', { class: 'row between wrap' }, h('h2', {}, t('home.all')), count),
      genreChips,
      h(
        'div',
        { class: 'row wrap filters' },
        select('level', [[0, t('home.level.any')], ...[1, 2, 3, 4, 5].map((n) => [n, `${t('common.level')} ${n}`])], Number),
        select('skill', [['', t('home.skill.any')], ...skills.map((s) => [s, t(`skill.${s}`)])]),
        select('sort', [['rec', t('home.sort.rec')], ['az', t('home.sort.az')], ['level', t('home.sort.level')]]),
      ),
      grid,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: suggestDialog }, icon('plus', 16), t('home.suggest'))),
    ),
    h('div', { class: 'drop-hint', 'aria-hidden': 'true' }, icon('upload', 40), t('home.drop')),
  );
  view.append(page);
  draw();

  // drag a MIDI or MusicXML file anywhere onto the page
  const over = (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    page.classList.add('dropping');
  };
  const leave = () => page.classList.remove('dropping');
  const drop = (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    leave();
    importFiles([...e.dataTransfer.files], navigate);
  };
  window.addEventListener('dragover', over);
  window.addEventListener('dragleave', leave);
  window.addEventListener('drop', drop);
  return () => {
    window.removeEventListener('dragover', over);
    window.removeEventListener('dragleave', leave);
    window.removeEventListener('drop', drop);
  };
}
