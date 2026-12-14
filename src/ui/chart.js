// Topplistan (#/topplista): what is played most right now according to
// ListenBrainz, and a place to attach your own file to a hit. The chart is
// only titles and artists; see src/core/chart.js for why.
import { app } from '../app.js';
import { online, FULL_APP } from '../core/host.js';
import { t, tx, addStrings, getLang } from '../i18n.js';
import { h, icon, fill, loadCss } from './dom.js';
import { toast } from './toast.js';
import { loadChart, songForHit, attachToHit, CHART_RANGES, CHART_SOURCE } from '../core/chart.js';
import { playHash } from './home.js';

loadCss('src/ui/chart.css');

addStrings({
  sv: {
    'chart.title': 'Topplistan',
    'chart.lead': 'Det här spelas mest i världen just nu, enligt den öppna databasen ListenBrainz.',
    'chart.range': 'Period',
    'chart.range.week': 'Veckan',
    'chart.range.month': 'Månaden',
    'chart.range.year': 'Året',
    'chart.why.title': 'Var är noterna?',
    'chart.why': 'Nya hitlåtar är upphovsrättsskyddade, så Tonfall får inte dela ut deras noter. Har du en egen MIDI- eller MusicXML-fil till en låt kan du öppna den här. Filen stannar på den här enheten och sparas under låtens namn.',
    'chart.open': 'Öppna fil',
    'chart.play': 'Spela',
    'chart.change': 'Byt fil',
    'chart.mine': 'Din fil',
    'chart.listens': '{n} lyssningar',
    'chart.loading': 'Hämtar listan …',
    'chart.fail': 'Listan gick inte att hämta. Kontrollera att enheten har nät och försök igen.',
    'chart.retry': 'Försök igen',
    'chart.stale': 'Inget nät just nu. Listan hämtades {date}.',
    'chart.fetched': 'Hämtad {date}.',
    'chart.source': 'Källa: ListenBrainz, öppna data (CC0). Bara titlar och artister hämtas, och inget om dig skickas.',
    'chart.saved': '{title} är sparad och finns också under Mina importer.',
    'chart.child': 'Topplistan visas inte i barnprofiler.',
    'chart.find': 'Sök MIDI',
  },
  en: {
    'chart.title': 'The chart',
    'chart.lead': 'This is what the world plays most right now, according to the open database ListenBrainz.',
    'chart.range': 'Period',
    'chart.range.week': 'This week',
    'chart.range.month': 'This month',
    'chart.range.year': 'This year',
    'chart.why.title': 'Where are the notes?',
    'chart.why': 'New hits are protected by copyright, so Tonfall may not hand out their notes. If you have a MIDI or MusicXML file of your own for a song, open it here. The file stays on this device and is saved under the name of the song.',
    'chart.open': 'Open file',
    'chart.play': 'Play',
    'chart.change': 'Change file',
    'chart.mine': 'Your file',
    'chart.listens': '{n} listens',
    'chart.loading': 'Fetching the chart …',
    'chart.fail': 'The chart could not be fetched. Check that the device is online and try again.',
    'chart.retry': 'Try again',
    'chart.stale': 'Offline right now. The chart was fetched {date}.',
    'chart.fetched': 'Fetched {date}.',
    'chart.source': 'Source: ListenBrainz, open data (CC0). Only titles and artists are fetched, and nothing about you is sent.',
    'chart.saved': '{title} is saved and is also listed under My imports.',
    'chart.child': 'The chart is not shown in child profiles.',
    'chart.find': 'Find MIDI',
  },
});

export default function mount(view) {
  const page = h('div', { class: 'page chart-page' });
  view.append(page);
  const back = h('p', {}, h('a', { href: '#/' }, icon('back', 14), ' ', t('nav.play')));
  if (!online()) {
    fill(page, h('div', { class: 'empty' }, t('host.offline'), h('br'), h('a', { href: FULL_APP, target: '_blank', rel: 'noopener noreferrer' }, FULL_APP)), back);
    return null;
  }
  if (app.isChild) {
    fill(page, h('header', {}, h('h1', {}, icon('flame', 28), ' ', t('chart.title'))), h('div', { class: 'empty' }, t('chart.child')), back);
    return null;
  }

  let range = 'week';
  let alive = true;
  let request = 0;
  let pending = null; // the hit the file dialog was opened for
  const number = new Intl.NumberFormat(getLang());
  const date = (ms) => new Intl.DateTimeFormat(getLang(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

  const fileInput = h('input', {
    type: 'file',
    accept: '.mid,.midi,.xml,.musicxml,.mxl',
    hidden: true,
    onchange: async (e) => {
      const file = e.target.files[0];
      const entry = pending;
      e.target.value = '';
      pending = null;
      if (!file || !entry) return;
      try {
        const { importFile } = await import('../core/importer.js');
        const song = attachToHit(await importFile(file), entry);
        // One file per hit: an earlier file for the same hit is replaced.
        const before = songForHit(entry, app.store.getImports(app.profile.id));
        if (before && before.id !== song.id) app.store.removeImport(app.profile.id, before.id);
        app.store.saveImport(app.profile.id, song);
        toast(t('chart.saved', { title: tx(song.title) }));
        if (song.importInfo?.hands === 'pitch') toast(t('home.import.hands'));
        if (alive && chart) drawList(chart);
      } catch (err) {
        console.error(err);
        toast(`${t('home.import.fail')}${err?.message ? ` (${file.name}: ${err.message})` : ''}`);
      }
    },
  });
  const pick = (entry) => {
    pending = entry;
    fileInput.click();
  };

  const seg = h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': t('chart.range') },
    CHART_RANGES.map((value) => h('button', { type: 'button', dataset: { range: value }, onclick: () => show(value) }, t(`chart.range.${value}`))),
  );
  const status = h('p', { class: 'muted small chart-status', role: 'status' });
  const list = h('ol', { class: 'chart-list' });
  let chart = null;

  function row(entry) {
    const mine = songForHit(entry, app.store.getImports(app.profile.id));
    return h(
      'li',
      { class: `chart-row${mine ? ' has-file' : ''}` },
      h('span', { class: 'chart-rank', 'aria-hidden': 'true' }, String(entry.rank)),
      h(
        'span',
        { class: 'chart-text' },
        h('strong', {}, entry.title),
        h('small', { class: 'muted' }, [entry.artist, entry.release].filter(Boolean).join(' · ')),
      ),
      h('small', { class: 'muted chart-listens' }, t('chart.listens', { n: number.format(entry.listens) })),
      mine
        ? h(
            'span',
            { class: 'row chart-actions' },
            h('a', { class: 'btn small primary', href: playHash(mine), 'aria-label': `${t('chart.play')}: ${entry.title}` }, icon('play', 14), t('chart.play')),
            h('button', { type: 'button', class: 'btn small ghost', onclick: () => pick(entry), 'aria-label': `${t('chart.change')}: ${entry.title}` }, t('chart.change')),
          )
        : h(
            'span',
            { class: 'row chart-actions' },
            !online() ? null : h('a', { class: 'btn small', href: `#/midisok?q=${encodeURIComponent(`${entry.artist} ${entry.title}`.slice(0, 120))}`, 'aria-label': `${t('chart.find')}: ${entry.title}` }, icon('search', 14), t('chart.find')),
            h('button', { type: 'button', class: 'btn small ghost', onclick: () => pick(entry), 'aria-label': `${t('chart.open')}: ${entry.title}` }, icon('upload', 14), t('chart.open')),
          ),
    );
  }

  function drawList(data) {
    fill(list, data.entries.map(row));
    status.textContent = t(data.stale ? 'chart.stale' : 'chart.fetched', { date: date(data.fetched) });
  }

  async function show(value, force = false) {
    range = value;
    const my = ++request;
    for (const button of seg.children) {
      const on = button.dataset.range === range;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    }
    fill(list);
    status.textContent = t('chart.loading');
    try {
      const data = await loadChart({ range, force });
      if (!alive || my !== request) return;
      chart = data;
      drawList(data);
    } catch (err) {
      console.warn('chart', err);
      if (!alive || my !== request) return;
      chart = null;
      status.textContent = '';
      fill(list, h('li', { class: 'empty' }, t('chart.fail'), h('br'), h('button', { type: 'button', class: 'btn small', onclick: () => show(range, true) }, icon('refresh', 14), t('chart.retry'))));
    }
  }

  fill(
    page,
    h('header', {}, h('h1', {}, icon('flame', 28), ' ', t('chart.title')), h('p', {}, t('chart.lead'))),
    h('div', { class: 'card chart-why' }, h('strong', {}, icon('info', 16), ' ', t('chart.why.title')), h('p', {}, t('chart.why'))),
    h('div', { class: 'row between wrap' }, seg, status),
    list,
    h('p', { class: 'muted small' }, t('chart.source'), ' ', h('a', { href: CHART_SOURCE, target: '_blank', rel: 'noopener noreferrer' }, 'listenbrainz.org')),
    back,
    fileInput,
  );
  show(range);
  return () => {
    alive = false;
  };
}
