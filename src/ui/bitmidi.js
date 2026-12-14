// MIDI-sök (#/midisok): search BitMidi, download a file to this device and play it.
import { app } from '../app.js';
import { online, FULL_APP } from '../core/host.js';
import { t, tx, addStrings, getLang } from '../i18n.js';
import { h, icon, fill, loadCss } from './dom.js';
import { toast } from './toast.js';
import { searchMidi, downloadMidi, fromBitMidi, BITMIDI } from '../core/bitmidi.js';
import { playHash } from './home.js';

loadCss('src/ui/chart.css');

addStrings({
  sv: {
    'mid.title': 'Sök MIDI på nätet',
    'mid.lead': 'Sök bland MIDI-filer som folk delar på BitMidi. Hämta en fil så sparas den på den här enheten och kan spelas direkt, även utan nät.',
    'mid.rights': 'BitMidi anger inte vem som äger rättigheterna till filerna. Använd dem för egen övning.',
    'mid.search': 'Sök låt eller artist',
    'mid.go': 'Sök',
    'mid.searching': 'Söker …',
    'mid.none': 'Inga träffar för ”{q}”.',
    'mid.count': '{n} träffar',
    'mid.fail': 'Sökningen gick inte att göra. Kontrollera att enheten har nät och försök igen.',
    'mid.get': 'Hämta och spela',
    'mid.play': 'Spela',
    'mid.save': 'Spara fil',
    'mid.more': 'Visa fler',
    'mid.plays': '{n} spelningar',
    'mid.loading': 'Hämtar {title} …',
    'mid.ok': '{title} är hämtad och finns under Mina importer.',
    'mid.child': 'Sökningen på nätet visas inte i barnprofiler.',
    'mid.source': 'Källa: bitmidi.com. Bara det du söker på skickas dit.',
  },
  en: {
    'mid.title': 'Find MIDI online',
    'mid.lead': 'Search MIDI files people share on BitMidi. Download a file and it is saved on this device, ready to play, even offline.',
    'mid.rights': 'BitMidi does not say who owns the rights to the files. Use them for your own practice.',
    'mid.search': 'Search for a song or artist',
    'mid.go': 'Search',
    'mid.searching': 'Searching …',
    'mid.none': 'Nothing found for “{q}”.',
    'mid.count': '{n} results',
    'mid.fail': 'The search failed. Check that the device is online and try again.',
    'mid.get': 'Download and play',
    'mid.play': 'Play',
    'mid.save': 'Save file',
    'mid.more': 'Show more',
    'mid.plays': '{n} plays',
    'mid.loading': 'Downloading {title} …',
    'mid.ok': '{title} is downloaded and listed under My imports.',
    'mid.child': 'Online search is not shown in child profiles.',
    'mid.source': 'Source: bitmidi.com. Only what you search for is sent there.',
  },
});

export default function mount(view, { query, navigate }) {
  const page = h('div', { class: 'page chart-page' });
  view.append(page);
  const back = h('p', {}, h('a', { href: '#/' }, icon('back', 14), ' ', t('nav.play')));
  if (!online()) {
    fill(page, h('div', { class: 'empty' }, t('host.offline'), h('br'), h('a', { href: FULL_APP, target: '_blank', rel: 'noopener noreferrer' }, FULL_APP)), back);
    return null;
  }
  if (app.isChild) {
    fill(page, h('header', {}, h('h1', {}, icon('search', 28), ' ', t('mid.title'))), h('div', { class: 'empty' }, t('mid.child')), back);
    return null;
  }

  let alive = true;
  let request = 0;
  let q = (query?.q || '').slice(0, 120);
  let results = [];
  let next = 0;
  let pages = 0;
  const number = new Intl.NumberFormat(getLang());
  const mine = (entry) => app.store.getImports(app.profile.id).find((s) => s.bitmidi?.id === entry.id) || null;

  const input = h('input', { type: 'search', class: 'input grow', value: q, placeholder: t('mid.search'), 'aria-label': t('mid.search'), autocomplete: 'off', enterkeyhint: 'search' });
  const form = h(
    'form',
    { class: 'row', role: 'search', onsubmit: (e) => (e.preventDefault(), search(input.value)) },
    input,
    h('button', { type: 'submit', class: 'btn primary' }, icon('search', 16), t('mid.go')),
  );
  const status = h('p', { class: 'muted small chart-status', role: 'status' });
  const list = h('ol', { class: 'chart-list' });
  const more = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => load(q, next, true) }, t('mid.more'));

  async function get(entry, button) {
    const own = mine(entry);
    if (own) return navigate(playHash(own, { mode: 'listen' }));
    button.disabled = true;
    toast(t('mid.loading', { title: entry.title }));
    try {
      const bytes = await downloadMidi(entry);
      const { importBytes } = await import('../core/importer.js');
      const song = fromBitMidi(await importBytes(bytes, entry.name), entry);
      app.store.saveImport(app.profile.id, song);
      toast(t('mid.ok', { title: tx(song.title) }));
      if (song.importInfo?.hands === 'pitch') toast(t('home.import.hands'));
      if (alive) navigate(playHash(song, { mode: 'listen' }));
    } catch (err) {
      console.error(err);
      toast(`${t('home.import.fail')}${err?.message ? ` (${err.message})` : ''}`);
      button.disabled = false;
    }
  }

  async function save(entry, button) {
    button.disabled = true;
    try {
      const bytes = await downloadMidi(entry);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/midi' }));
      const a = h('a', { href: url, download: /\.(mid|midi|kar)$/i.test(entry.name) ? entry.name : `${entry.title}.mid` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      console.error(err);
      toast(`${t('home.import.fail')}${err?.message ? ` (${err.message})` : ''}`);
    }
    button.disabled = false;
  }

  function row(entry, i) {
    const own = mine(entry);
    const getButton = h('button', { type: 'button', class: `btn small${own ? ' primary' : ''}`, 'aria-label': `${t(own ? 'mid.play' : 'mid.get')}: ${entry.title}` }, icon(own ? 'play' : 'download', 14), t(own ? 'mid.play' : 'mid.get'));
    getButton.onclick = () => get(entry, getButton);
    const saveButton = h('button', { type: 'button', class: 'btn small ghost', 'aria-label': `${t('mid.save')}: ${entry.title}` }, t('mid.save'));
    saveButton.onclick = () => save(entry, saveButton);
    return h(
      'li',
      { class: `chart-row${own ? ' has-file' : ''}` },
      h('span', { class: 'chart-rank', 'aria-hidden': 'true' }, String(i + 1)),
      h('span', { class: 'chart-text' }, h('strong', {}, entry.title), h('small', { class: 'muted' }, h('a', { href: entry.page, target: '_blank', rel: 'noopener noreferrer' }, entry.name))),
      h('small', { class: 'muted chart-listens' }, t('mid.plays', { n: number.format(entry.plays) })),
      h('span', { class: 'row chart-actions' }, getButton, saveButton),
    );
  }

  function draw() {
    fill(list, results.map(row));
    more.hidden = next >= pages;
  }

  async function load(value, pageNo, append) {
    const my = ++request;
    status.textContent = t('mid.searching');
    more.hidden = true;
    try {
      const found = await searchMidi(value, { page: pageNo });
      if (!alive || my !== request) return;
      results = append ? [...results, ...found.results] : found.results;
      next = pageNo + 1;
      pages = found.pages;
      status.textContent = results.length ? t('mid.count', { n: number.format(found.total) }) : t('mid.none', { q: value });
      draw();
    } catch (err) {
      console.warn('bitmidi', err);
      if (!alive || my !== request) return;
      status.textContent = t('mid.fail');
    }
  }

  function search(value) {
    q = String(value).trim().slice(0, 120);
    history.replaceState(null, '', q ? `#/midisok?q=${encodeURIComponent(q)}` : '#/midisok');
    results = [];
    fill(list);
    if (q) load(q, 0, false);
    else status.textContent = '';
  }

  fill(
    page,
    h('header', {}, h('h1', {}, icon('search', 28), ' ', t('mid.title')), h('p', {}, t('mid.lead'))),
    h('div', { class: 'card chart-why' }, h('strong', {}, icon('info', 16), ' ', t('mid.rights'))),
    form,
    status,
    list,
    more,
    h('p', { class: 'muted small' }, t('mid.source'), ' ', h('a', { href: BITMIDI, target: '_blank', rel: 'noopener noreferrer' }, 'bitmidi.com')),
    back,
  );
  if (q) search(q);
  else input.focus();
  return () => {
    alive = false;
  };
}
