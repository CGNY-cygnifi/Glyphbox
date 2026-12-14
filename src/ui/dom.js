// Tiny DOM helpers. Text always goes in as text nodes, never as HTML.

/**
 * h('button', { class: 'btn', onclick: fn, 'aria-label': 'Play' }, 'Play')
 * Children may be nodes, strings, numbers, arrays, or null/false (skipped).
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'selected' || key === 'hidden') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

/** Append children the same way h() does (arrays are flattened, null is skipped). */
export function add(el, ...children) {
  return append(el, children);
}

/** Replace the content of an element. */
export function fill(el, ...children) {
  return append(clear(el), children);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Create an SVG element with attributes. */
export function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) if (child) el.append(child);
  return el;
}

// 24×24 stroke icons. Each entry: array of [tag, attrs]; "f" marks a filled shape.
const P = (d, f) => ['path', f ? { d, fill: 'currentColor', stroke: 'none' } : { d }];
const C = (cx, cy, r, f) => ['circle', f ? { cx, cy, r, fill: 'currentColor', stroke: 'none' } : { cx, cy, r }];
const R = (x, y, width, height, rx) => ['rect', { x, y, width, height, rx }];
const ICONS = {
  play: [P('M7 4.5v15l12.5-7.5z', true)],
  pause: [P('M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', true)],
  restart: [P('M4 4v5.5h5.5'), P('M4.6 9.5A8 8 0 1 1 4 12')],
  back: [P('M15 5l-7 7 7 7')],
  next: [P('M9 5l7 7-7 7')],
  up: [P('M5 15l7-7 7 7')],
  down: [P('M5 9l7 7 7-7')],
  loop: [P('M17 2.5l3.5 3.5-3.5 3.5'), P('M3.5 11V9.5A3.5 3.5 0 0 1 7 6h13.5'), P('M7 21.5L3.5 18 7 14.5'), P('M20.5 13v1.5A3.5 3.5 0 0 1 17 18H3.5')],
  metronome: [P('M9 3h6l4 18H5z'), P('M12 15l5-9'), P('M7.2 15h9.6')],
  sliders: [P('M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1'), C(15, 6, 2), C(9, 12, 2), C(17, 18, 2)],
  heart: [P('M12 20.5s-7.5-4.6-7.5-10.4A4.1 4.1 0 0 1 12 7.8a4.1 4.1 0 0 1 7.5 2.3c0 5.8-7.5 10.4-7.5 10.4z')],
  heartOn: [P('M12 20.5s-7.5-4.6-7.5-10.4A4.1 4.1 0 0 1 12 7.8a4.1 4.1 0 0 1 7.5 2.3c0 5.8-7.5 10.4-7.5 10.4z', true)],
  search: [C(11, 11, 6.5), P('M20 20l-4.3-4.3')],
  star: [P('M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1-5.4-3-5.4 3 1.1-6.1L3.2 9.6l6.1-.8z')],
  starOn: [P('M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1-5.4-3-5.4 3 1.1-6.1L3.2 9.6l6.1-.8z', true)],
  check: [P('M5 12.5l4.5 4.5L19 7.5')],
  x: [P('M6 6l12 12M18 6L6 18')],
  music: [P('M9 18V5.5l10-2V16'), C(6.5, 18, 2.5), C(16.5, 16, 2.5)],
  book: [P('M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z'), P('M5 20.5A2.5 2.5 0 0 0 7.5 21H19')],
  target: [C(12, 12, 9), C(12, 12, 5), C(12, 12, 1.2, true)],
  chart: [P('M4 20V11M10 20V4M16 20v-7M2.5 20h19')],
  user: [C(12, 8, 4), P('M4.5 20.5a7.5 7.5 0 0 1 15 0')],
  users: [C(9, 8.5, 3.5), P('M2.5 20a6.5 6.5 0 0 1 13 0'), P('M16 5.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6 6 0 0 1 3.5 5.8')],
  piano: [R(3, 5, 18, 14, 2), P('M9 5v8M15 5v8M3 13h18M12 13v6M7.5 13v6M16.5 13v6')],
  mic: [R(9, 3, 6, 11, 3), P('M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21')],
  plug: [P('M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21')],
  keyboard: [R(2.5, 6, 19, 12, 2), P('M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10')],
  volume: [P('M4 9.5v5h3.5l5 4v-13l-5 4z'), P('M16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11')],
  eye: [P('M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z'), C(12, 12, 3)],
  eyeOff: [P('M4 4l16 16M9.5 5.9A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.7M14.5 17.9c-.8.4-1.6.6-2.5.6-6 0-9.5-6.5-9.5-6.5a16 16 0 0 1 4-4.4')],
  lock: [R(5, 11, 14, 9.5, 2), P('M8 11V8a4 4 0 0 1 8 0v3')],
  download: [P('M12 3.5v12M7 10.5l5 5 5-5M4.5 20.5h15')],
  upload: [P('M12 16V4M7 9l5-5 5 5M4.5 20.5h15')],
  plus: [P('M12 5v14M5 12h14')],
  minus: [P('M5 12h14')],
  trophy: [P('M8 4h8v5a4 4 0 0 1-8 0zM8 5.5H4.5a3.5 3.5 0 0 0 3.6 4M16 5.5h3.5a3.5 3.5 0 0 1-3.6 4M12 13v4M8 20.5h8M9.5 17h5')],
  calendar: [R(3.5, 5, 17, 15.5, 2), P('M3.5 10h17M8 3v4M16 3v4')],
  flame: [P('M12 3c.5 3.5 5 5.5 5 10.5a5 5 0 0 1-10 0c0-1.800.7-3 1.700-4 .3 1.700 1 2.500 2 3 .3-3-.7-5.500 1.300-9.500z')],
  info: [C(12, 12, 9), P('M12 11v5.500M12 7.500v.200')],
  bulb: [P('M9 17.500h6M10 21h4M8.200 14.500a6 6 0 1 1 7.600 0c-.500.500-.800 1.200-.800 2H9c0-.800-.300-1.500-.800-2z')],
  ear: [P('M7 9.500a5 5 0 0 1 10 0c0 3.500-3.500 4-3.500 7.500a3 3 0 0 1-5.500 1.500'), P('M9.500 10a2.500 2.500 0 0 1 5 0c0 1.500-1.500 2-2 3')],
  clock: [C(12, 12, 9), P('M12 7v5.500l3.500 2')],
  home: [P('M3.500 11.500L12 4l8.500 7.500'), P('M6 10v10h12V10')],
  fullscreen: [P('M4 9.500V4h5.500M20 9.500V4h-5.500M4 14.500V20h5.500M20 14.500V20h-5.500')],
  trash: [P('M4 7h16M9.500 7V4h5v3M6.500 7l.800 13.500h9.400L17.500 7')],
  share: [C(6, 12, 2.500), C(17.500, 6, 2.500), C(17.500, 18, 2.500), P('M8.200 10.800l7-3.600M8.200 13.200l7 3.600')],
  more: [C(5.500, 12, 1.400, true), C(12, 12, 1.400, true), C(18.500, 12, 1.400, true)],
  bluetooth: [P('M7 7.500l10 9-5 4.500V3l5 4.500-10 9')],
  hand: [P('M8 12.500V6a1.500 1.500 0 0 1 3 0v5M11 11V4.500a1.500 1.500 0 0 1 3 0V11M14 11V6a1.500 1.500 0 0 1 3 0v8.500c0 3.500-2.500 6.500-6 6.500-2.500 0-4-1-5.500-3.500L3.500 14a1.500 1.500 0 0 1 2.500-1.500l2 2.500')],
  gift: [R(3.500, 9, 17, 4, 1), P('M5.500 13v7.500h13V13M12 9v11.500M12 9S9 9 7.500 7.500a2 2 0 0 1 3-2.500C12 6.500 12 9 12 9zm0 0s3 0 4.500-1.500a2 2 0 0 0-3-2.500C12 6.500 12 9 12 9z')],
  sparkles: [P('M12 3.500l1.800 4.700 4.700 1.800-4.700 1.800L12 16.500l-1.800-4.700L5.500 10l4.700-1.800z'), P('M18.500 15.500l.800 2 2 .800-2 .800-.800 2-.800-2-2-.800 2-.800z')],
  file: [P('M6.500 3h7L18.500 8v13h-12z'), P('M13.500 3v5h5')],
  wave: [P('M3 12h2.500M7.500 8v8M11 5v14M14.500 9v6M18 7v10M21 11v2')],
  flag: [P('M5.500 21V4M5.500 4.500h11l-2 4 2 4h-11')],
  refresh: [P('M20 11A8 8 0 0 0 5.500 7.500L4 9M4 4.500V9h4.500M4 13a8 8 0 0 0 14.500 3.500L20 15M20 19.500V15h-4.500')],
};

/** Inline SVG icon by name. */
export function icon(name, size = 20) {
  const svg = s('svg', {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    class: 'icon',
  });
  for (const [tag, attrs] of ICONS[name] || ICONS.info) svg.append(s(tag, attrs));
  return svg;
}

const loadedCss = new Set();
/** Load a stylesheet once (each view brings its own CSS). */
export function loadCss(href) {
  if (loadedCss.has(href)) return;
  loadedCss.add(href);
  document.head.append(h('link', { rel: 'stylesheet', href }));
}

/** Up to three stars as a small row, with an accessible label. */
export function stars(count, max = 3, size = 16) {
  const row = h('span', { class: 'stars', role: 'img', 'aria-label': `${count} / ${max} ★` });
  for (let i = 0; i < max; i++) {
    const el = icon(i < count ? 'starOn' : 'star', size);
    el.classList.add(i < count ? 'on' : 'off');
    row.append(el);
  }
  return row;
}
