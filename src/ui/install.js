// "Install Tonfall" hint. On iPhone and iPad there is no install button, so the
// student is shown how to add the app to the home screen from the Share menu.
// On Android and desktop Chrome the browser's own install prompt is offered.
// Never shown inside the Claude artifact, in the installed app, or after it
// has been dismissed.
import { h } from './dom.js';
import { addStrings, t } from '../i18n.js';
import { inArtifact } from '../core/host.js';

addStrings({
  sv: {
    'install.title': 'Lägg Tonfall på hemskärmen',
    'install.ios': 'Tryck på Dela-knappen {share} och välj ”Lägg till på hemskärmen”. Då öppnas Tonfall som en egen app i helskärm och fungerar utan nät.',
    'install.android': 'Installera Tonfall som en app. Den öppnas i helskärm och fungerar utan nät.',
    'install.button': 'Installera',
    'install.later': 'Inte nu',
  },
  en: {
    'install.title': 'Put Tonfall on your home screen',
    'install.ios': 'Tap the Share button {share} and choose “Add to Home Screen”. Tonfall then opens as its own full-screen app and works offline.',
    'install.android': 'Install Tonfall as an app. It opens full screen and works offline.',
    'install.button': 'Install',
    'install.later': 'Not now',
  },
});

const KEY = 'tonfall-install-hint';

const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function dismissed() {
  try {
    return Number(localStorage.getItem(KEY) || 0) > Date.now();
  } catch {
    return false;
  }
}

function snooze(days) {
  try {
    localStorage.setItem(KEY, String(Date.now() + days * 864e5));
  } catch {}
}

function shareGlyph() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-label', 'Dela');
  svg.setAttribute('class', 'install-share');
  svg.innerHTML =
    '<path d="M12 3v12M8 7l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 10H5v11h14V10h-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg;
}

/** Text with {share} replaced by the Share glyph. */
function withGlyph(text) {
  const [before, after = ''] = text.split('{share}');
  return [before, shareGlyph(), after];
}

let deferred = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
  });
}

export function startInstallHint({ isReady = () => true } = {}) {
  if (inArtifact() || standalone() || dismissed()) return;
  let card = null;
  const close = (days) => {
    snooze(days);
    card?.remove();
    card = null;
  };
  const show = () => {
    if (card || standalone() || dismissed() || !isReady()) return;
    const ios = isIOS();
    if (!ios && !deferred) return;
    card = h(
      'aside',
      { class: 'install-hint', role: 'dialog', 'aria-label': t('install.title') },
      h('img', { src: 'assets/icon-180.png', alt: '', width: 44, height: 44 }),
      h(
        'div',
        { class: 'install-text' },
        h('strong', {}, t('install.title')),
        h('p', {}, ios ? withGlyph(t('install.ios')) : t('install.android')),
        h(
          'div',
          { class: 'row' },
          ios
            ? null
            : h(
                'button',
                {
                  class: 'btn primary small',
                  onclick: async () => {
                    const prompt = deferred;
                    deferred = null;
                    close(365);
                    try {
                      await prompt?.prompt();
                    } catch {}
                  },
                },
                t('install.button'),
              ),
          h('button', { class: 'btn small', onclick: () => close(14) }, t('install.later')),
        ),
      ),
    );
    document.body.append(card);
  };
  window.addEventListener('beforeinstallprompt', () => setTimeout(show, 0));
  window.addEventListener('appinstalled', () => close(3650));
  setTimeout(show, 2500);
  window.addEventListener('hashchange', () => setTimeout(show, 600));
}
