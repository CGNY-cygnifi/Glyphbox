// Entry point: boots the app, draws the navigation and routes between views.
import { app } from './app.js';
import { loadContent } from './content.js';
import { h, icon, clear, fill } from './ui/dom.js';
import { t } from './i18n.js';
import { inArtifact } from './core/host.js';

const routes = [
  { path: '', nav: 'play', load: () => import('./ui/home.js') },
  { path: 'spela/:id', nav: 'play', immersive: true, load: () => import('./ui/player.js') },
  { path: 'fri', nav: 'play', immersive: true, load: () => import('./ui/freeplay.js') },
  { path: 'topplista', nav: 'play', load: () => import('./ui/chart.js') },
  { path: 'midisok', nav: 'play', load: () => import('./ui/bitmidi.js') },
  { path: 'kurs', nav: 'course', load: () => import('./ui/course.js') },
  { path: 'lektion/:id', nav: 'course', load: () => import('./ui/lesson.js') },
  { path: 'nivatest', nav: 'course', load: () => import('./ui/placement.js') },
  { path: 'trana', nav: 'train', load: () => import('./ui/training.js') },
  { path: 'trana/:id', nav: 'train', load: () => import('./ui/training.js') },
  { path: 'framsteg', nav: 'progress', load: () => import('./ui/progress.js') },
  { path: 'utmaningar', nav: 'progress', load: () => import('./ui/challenges.js') },
  { path: 'utmaningar/:id', nav: 'progress', load: () => import('./ui/challenges.js') },
  { path: 'profil', nav: 'profile', load: () => import('./ui/profile.js') },
  { path: 'instrument', nav: 'profile', load: () => import('./ui/instrument.js') },
];

const NAV = [
  ['play', '#/', 'music', 'nav.play'],
  ['course', '#/kurs', 'book', 'nav.course'],
  ['train', '#/trana', 'target', 'nav.train'],
  ['progress', '#/framsteg', 'chart', 'nav.progress'],
];

const COLORS = ['#8ea6ff', '#ffb648', '#5fe39a', '#ff9a8b', '#b08cff', '#4de3ff'];
export const avatarColor = (profile) => COLORS[(profile.color || 0) % COLORS.length];

const view = document.getElementById('view');
const nav = document.getElementById('nav');
let cleanup = null;
let current = null;
let previousHash = '#/';
let token = 0;

function brandMark() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<rect x="4" y="2" width="6" height="15" rx="3" fill="#6ea0ff"/><rect x="13" y="8" width="6" height="12" rx="3" fill="#b08cff"/><rect x="22" y="1" width="6" height="10" rx="3" fill="#ffb648"/><rect x="2" y="25" width="28" height="4" rx="2" fill="#eef0fb"/>';
  return svg;
}

function drawNav(active) {
  const p = app.profile;
  fill(
    nav,
    h('a', { class: 'brand', href: '#/' }, brandMark(), 'Tonfall'),
    NAV.map(([id, href, ic, key]) => h('a', { class: 'item', href, 'aria-current': id === active ? 'page' : null }, icon(ic, 22), h('span', {}, t(key)))),
    h('div', { class: 'spacer' }),
    h(
      'a',
      { class: 'who', href: '#/profil', 'aria-current': active === 'profile' ? 'page' : null, title: t('nav.profile') },
      h('span', { class: 'avatar', style: { background: avatarColor(p) } }, (p.name || '♪').trim().charAt(0).toUpperCase() || '♪'),
      h('span', {}, p.name || t('nav.profile')),
    ),
  );
}

function parse(hash) {
  const [pathPart, queryPart = ''] = hash.replace(/^#\/?/, '').split('?');
  const segments = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
  const query = Object.fromEntries(new URLSearchParams(queryPart));
  for (const route of routes) {
    const parts = route.path.split('/').filter(Boolean);
    if (parts.length !== segments.length) continue;
    const params = {};
    if (parts.every((part, i) => (part.startsWith(':') ? ((params[part.slice(1)] = segments[i]), true) : part === segments[i]))) {
      return { route, params, query };
    }
  }
  return null;
}

export function navigate(hash, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
  if (replace) render();
}

/** Go back to the previous view inside the app (or home). */
export function back(fallback = '#/') {
  navigate(previousHash && previousHash !== location.hash ? previousHash : fallback);
}

async function render() {
  const my = ++token;
  const match = parse(location.hash) || parse('#/');
  if (current && current.hash !== location.hash && !current.route.immersive) previousHash = current.hash;
  cleanup?.();
  cleanup = null;
  app.input.releaseAll();
  document.body.classList.toggle('immersive', Boolean(match.route.immersive));
  drawNav(match.route.nav);
  clear(view);
  view.scrollTop = 0;
  current = { ...match, hash: location.hash || '#/' };
  try {
    const mod = await match.route.load();
    if (my !== token) return;
    const result = await mod.default(view, { params: match.params, query: match.query, navigate, back });
    if (my !== token) return result?.();
    cleanup = typeof result === 'function' ? result : null;
  } catch (err) {
    console.error(err);
    if (my !== token) return;
    clear(view).append(h('div', { class: 'page' }, h('div', { class: 'empty' }, t('common.soon'), h('br'), h('a', { href: '#/' }, t('common.back')))));
  }
  view.focus({ preventScroll: true });
}

/** Started from the home-screen icon (installed web app), not a browser tab. */
function launchedAsApp() {
  if (inArtifact()) return false;
  const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
  return standalone || new URLSearchParams(location.search).get('source') === 'app';
}

async function boot() {
  app.init();
  drawNav('play');
  try {
    app.content = await loadContent();
  } catch (err) {
    console.error(err);
  }
  window.addEventListener('hashchange', render);
  app.on('profile', () => drawNav(current?.route.nav));
  app.on('settings', (patch) => 'lang' in patch && render());
  // Opened from the home screen: go straight to the piano.
  if (launchedAsApp()) history.replaceState(null, '', '#/fri');
  await render();
  // The welcome questions wait until the student leaves the piano.
  let onboarding = false;
  const maybeOnboard = async () => {
    if (onboarding || app.profile.onboarding.done || current?.route.immersive) return;
    onboarding = true;
    const { showOnboarding } = await import('./ui/onboarding.js');
    showOnboarding({ navigate });
  };
  window.addEventListener('hashchange', () => setTimeout(maybeOnboard, 0));
  maybeOnboard();
  // On iPhone: show how to add Tonfall to the home screen (web only).
  import('./ui/install.js')
    .then((m) => m.startInstallHint({ isReady: () => app.profile.onboarding.done }))
    .catch(() => {});
  // Reminders, badges and other things that live outside the views.
  import('./extras.js').then((m) => m.startExtras(app)).catch((err) => console.warn('extras', err));
  // Offline support. Service workers need https or a loopback address.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.hostname.endsWith('.localhost');
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || local) && !inArtifact()) {
    navigator.serviceWorker
      .register('sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then(async (registration) => {
        // Fetch the whole app in the background so every part works offline.
        const manifest = await fetch('precache.json').then((r) => (r.ok ? r.json() : null));
        if (!manifest || localStorage.getItem('tonfall-precache') === manifest.version) return;
        registration.active?.postMessage({ type: 'precache', urls: manifest.files });
        localStorage.setItem('tonfall-precache', manifest.version);
      })
      .catch(() => {});
  }
}

boot();
