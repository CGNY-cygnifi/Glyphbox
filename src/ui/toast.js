import { h } from './dom.js';

/** Show a short message at the bottom of the screen. */
export function toast(text, ms = 2800) {
  const area = document.getElementById('toasts');
  if (!area) return;
  const el = h('div', { class: 'toast' }, text);
  area.append(el);
  setTimeout(() => el.remove(), ms);
}

/**
 * Modal dialog. Returns { el, close }. Closes on Escape and on backdrop click.
 * @param {(close: () => void) => (Node|string|null)[]} build children of the dialog
 */
export function dialog(build, { label = '', wide = false, onClose } = {}) {
  const previous = document.activeElement;
  const close = () => {
    overlay.remove();
    window.removeEventListener('keydown', onKey, true);
    onClose?.();
    previous?.focus?.();
  };
  const focusable = () => [...box.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && !el.hidden && el.offsetParent !== null);
  const onKey = (e) => {
    if (e.code === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.code === 'Tab') {
      // Keep the keyboard inside the dialog while it is open.
      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!box.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  const box = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': label, style: wide ? { width: 'min(760px, 100%)' } : null }, build(close));
  const overlay = h('div', { class: 'overlay', onpointerdown: (e) => e.target === overlay && close() }, box);
  document.body.append(overlay);
  window.addEventListener('keydown', onKey, true);
  (box.querySelector('[autofocus]') || box.querySelector('input, select, textarea, button') || box).focus?.();
  return { el: box, close };
}
