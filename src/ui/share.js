// Pictures to share or print: milestone cards and certificates, drawn on a
// canvas. Nothing is uploaded anywhere – the picture is saved as a file,
// printed, or handed to the device's own share sheet.
import { h, icon, loadCss } from './dom.js';
import { dialog, toast } from './toast.js';
import { t } from '../i18n.js';
import './habit-strings.js';

loadCss('src/ui/progress.css');

const FONT = "'Segoe UI Variable Display', 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif";
const INK = '#eef0fb';
const MUTED = '#a6aed3';

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function background(ctx, w, h, accent) {
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0a0c17');
  bg.addColorStop(1, '#171c40');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w * 0.8, h * 0.12, 0, w * 0.8, h * 0.12, w * 0.7);
  glow.addColorStop(0, `${accent}55`);
  glow.addColorStop(1, `${accent}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The Tonfall mark: three falling bars over a line. */
function brandMark(ctx, x, y, size) {
  const u = size / 32;
  const bar = (bx, by, bh, color) => {
    ctx.fillStyle = color;
    roundRect(ctx, x + bx * u, y + by * u, 6 * u, bh * u, 3 * u);
    ctx.fill();
  };
  bar(4, 2, 15, '#6ea0ff');
  bar(13, 8, 12, '#b08cff');
  bar(22, 1, 10, '#ffb648');
  ctx.fillStyle = INK;
  roundRect(ctx, x + 2 * u, y + 25 * u, 28 * u, 4 * u, 2 * u);
  ctx.fill();
}

function star(ctx, cx, cy, r, filled) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 ? r * 0.44 : r;
    ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
  }
  ctx.closePath();
  if (filled) {
    ctx.fillStyle = '#ffd166';
    ctx.fill();
  } else {
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = r * 0.12;
    ctx.stroke();
  }
}

/** Draw wrapped text; returns the y position after the last line. */
function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 4) {
  const words = String(text || '').split(/\s+/);
  let line = '';
  let lines = 0;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = word;
      if (++lines >= maxLines - 1) break;
    } else line = next;
  }
  if (line) {
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}

/** Shrink the font until the text fits the width. */
function fitFont(ctx, text, weight, size, maxWidth, min = 28) {
  do {
    ctx.font = `${weight} ${size}px ${FONT}`;
    size -= 4;
  } while (ctx.measureText(text).width > maxWidth && size > min);
}

/**
 * A square card for a milestone: a streak, a badge, a challenge grade.
 * @param {{kicker?:string, title:string, detail?:string, name?:string, stars?:number|null, maxStars?:number, big?:string, accent?:string, date?:string}} o
 */
export function drawMilestone({ kicker = '', title, detail = '', name = '', stars = null, maxStars = 3, big = '', accent = '#ffb648', date = '' }) {
  const size = 1080;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  background(ctx, size, size, accent);
  brandMark(ctx, 80, 80, 84);
  ctx.fillStyle = INK;
  ctx.font = `700 54px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('Tonfall', 190, 124);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  let y = 380;
  if (big) {
    ctx.fillStyle = accent;
    ctx.font = `800 210px ${FONT}`;
    ctx.fillText(big, size / 2, y + 60);
    y += 170;
  } else if (stars != null) {
    const r = 62;
    const gap = 150;
    const x0 = size / 2 - ((maxStars - 1) * gap) / 2;
    for (let i = 0; i < maxStars; i++) star(ctx, x0 + i * gap, y - 20, r, i < stars);
    y += 130;
  }
  if (kicker) {
    ctx.fillStyle = accent;
    ctx.font = `700 40px ${FONT}`;
    ctx.fillText(kicker.toUpperCase(), size / 2, y);
    y += 86;
  }
  ctx.fillStyle = INK;
  fitFont(ctx, title, 800, 92, size - 160, 48);
  ctx.fillText(title, size / 2, y);
  y += 84;
  if (detail) {
    ctx.fillStyle = MUTED;
    ctx.font = `500 42px ${FONT}`;
    y = wrapText(ctx, detail, size / 2, y, size - 220, 58, 3);
  }
  ctx.fillStyle = INK;
  ctx.font = `600 44px ${FONT}`;
  if (name) ctx.fillText(name, size / 2, size - 150);
  ctx.fillStyle = MUTED;
  ctx.font = `500 34px ${FONT}`;
  if (date) ctx.fillText(date, size / 2, size - 92);
  return canvas;
}

/**
 * A certificate page (A4 landscape proportions).
 * @param {{heading:string, intro:string, name:string, track:string, outro:string, date:string, stars:number, maxStars:number, facts:string[], basis:string, id:string, accent?:string}} o
 */
export function drawCertificate({ heading, intro, name, track, outro, date, facts = [], basis, id, accent = '#b08cff' }) {
  const w = 1754;
  const hgt = 1240;
  const canvas = makeCanvas(w, hgt);
  const ctx = canvas.getContext('2d');
  background(ctx, w, hgt, accent);
  // double frame
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 4;
  roundRect(ctx, 50, 50, w - 100, hgt - 100, 26);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 2;
  roundRect(ctx, 70, 70, w - 140, hgt - 140, 18);
  ctx.stroke();

  brandMark(ctx, w / 2 - 150, 120, 80);
  ctx.fillStyle = INK;
  ctx.textBaseline = 'middle';
  ctx.font = `700 56px ${FONT}`;
  ctx.fillText('Tonfall', w / 2 - 50, 162);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = accent;
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText(heading.toUpperCase(), w / 2, 330);
  ctx.fillStyle = MUTED;
  ctx.font = `500 38px ${FONT}`;
  ctx.fillText(intro, w / 2, 420);
  ctx.fillStyle = INK;
  fitFont(ctx, name, 800, 120, w - 360, 60);
  ctx.fillText(name, w / 2, 560);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 380, 600);
  ctx.lineTo(w / 2 + 380, 600);
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.font = `500 38px ${FONT}`;
  ctx.fillText(outro, w / 2, 680);
  ctx.fillStyle = INK;
  fitFont(ctx, track, 700, 76, w - 360, 44);
  ctx.fillText(track, w / 2, 780);

  ctx.fillStyle = INK;
  ctx.font = `600 36px ${FONT}`;
  ctx.fillText(facts.join('   ·   '), w / 2, 880);
  ctx.fillStyle = MUTED;
  ctx.font = `500 34px ${FONT}`;
  ctx.fillText(date, w / 2, 950);
  ctx.font = `400 26px ${FONT}`;
  let y = wrapText(ctx, basis, w / 2, 1040, w - 420, 36, 3);
  ctx.font = `400 22px ${FONT}`;
  ctx.fillStyle = 'rgba(166,174,211,0.75)';
  y = Math.min(y + 12, hgt - 100);
  ctx.fillText(id, w / 2, y);
  return canvas;
}

export const canvasBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

/** Save a blob or text as a file. */
export function download(content, filename, type = 'application/octet-stream') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: filename, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Can this device share a picture through its own share sheet? */
export function canShareFiles() {
  try {
    return Boolean(navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }));
  } catch {
    return false;
  }
}

/** Share through the device's share sheet. Returns "shared", "cancelled" or "unsupported". */
export async function shareCanvas(canvas, { filename, title, text }) {
  const blob = await canvasBlob(canvas);
  const file = new File([blob], filename, { type: 'image/png' });
  if (!navigator.canShare?.({ files: [file] })) return 'unsupported';
  try {
    await navigator.share({ files: [file], title, text });
    return 'shared';
  } catch {
    return 'cancelled';
  }
}

/** Print the picture on its own page. */
export function printCanvas(canvas) {
  const sheet = h('div', { class: 'print-sheet' }, h('img', { src: canvas.toDataURL('image/png'), alt: '' }));
  document.body.append(sheet);
  const done = () => {
    sheet.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  sheet.querySelector('img').decode().catch(() => {}).then(() => window.print());
}

/**
 * Show the picture with buttons to share, save and (optionally) print it.
 * @param {HTMLCanvasElement} canvas
 * @param {{label:string, filename:string, text?:string, print?:boolean, extra?:(close:Function) => (Node|null)[]}} o
 */
export function shareDialog(canvas, { label, filename, text = '', print = false, extra = null }) {
  canvas.classList.add('share-preview');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  return dialog(
    (close) => [
      h('h2', {}, label),
      canvas,
      h(
        'div',
        { class: 'row wrap' },
        canShareFiles()
          ? h(
              'button',
              {
                type: 'button',
                class: 'btn primary',
                onclick: async () => {
                  const result = await shareCanvas(canvas, { filename, title: label, text });
                  if (result === 'shared') close();
                },
              },
              icon('share', 16),
              t('share.share'),
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            class: canShareFiles() ? 'btn' : 'btn primary',
            onclick: async () => {
              download(await canvasBlob(canvas), filename, 'image/png');
              toast(t('share.saved'));
            },
          },
          icon('download', 16),
          t('share.save'),
        ),
        print ? h('button', { type: 'button', class: 'btn', onclick: () => printCanvas(canvas) }, icon('file', 16), t('share.print')) : null,
        extra ? extra(close) : null,
        h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('common.close')),
      ),
      h('p', { class: 'hint' }, icon('info', 14), ' ', t('share.local')),
    ],
    { label, wide: true },
  );
}
