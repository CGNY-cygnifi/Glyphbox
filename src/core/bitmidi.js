// Search for MIDI files on BitMidi (https://bitmidi.com), a site where people
// share MIDI files. The search runs in the browser (BitMidi allows that), and
// a file the student picks is downloaded to their own device. BitMidi does not
// say who owns the rights to a file: it is the student's own responsibility,
// like any other file they open.

export const BITMIDI = 'https://bitmidi.com';
/** Larger files than this are not MIDI files worth playing. */
export const MAX_MIDI_BYTES = 2 * 1024 * 1024;

export const searchUrl = (query, page = 0) =>
  `${BITMIDI}/api/midi/search?q=${encodeURIComponent(String(query).trim().slice(0, 120))}&page=${Math.max(0, Math.floor(Number(page) || 0))}`;

const clean = (value, max = 160) =>
  String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** "Beatles_-_Let_It_Be.mid" → "Beatles - Let It Be" */
export function titleFromName(name) {
  const plain = clean(name)
    .replace(/\.(mid|midi|kar)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/(\S)-(\S)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  return plain || 'MIDI';
}

/** Tidy BitMidi's answer. Only files on BitMidi's own upload path are kept. */
export function parseSearch(json) {
  const result = json && typeof json === 'object' ? json.result || {} : {};
  const rows = Array.isArray(result.results) ? result.results : [];
  const results = [];
  for (const row of rows) {
    const download = String(row?.downloadUrl || '');
    const page = String(row?.url || '');
    if (!/^\/uploads\/\d+\.(mid|midi|kar)$/i.test(download)) continue;
    const name = clean(row.name);
    results.push({
      id: Number(row.id) || 0,
      name,
      title: titleFromName(name),
      plays: Math.max(0, Math.round(Number(row.plays) || 0)),
      page: /^\/[a-z0-9-]+$/i.test(page) ? BITMIDI + page : BITMIDI,
      download: BITMIDI + download,
    });
  }
  return {
    total: Math.max(0, Number(result.total) || 0),
    pages: Math.max(0, Number(result.pageTotal) || 0),
    page: Math.max(0, Number(result.query?.page) || 0),
    results,
  };
}

export async function searchMidi(query, { page = 0, fetch = globalThis.fetch } = {}) {
  if (!String(query).trim()) return { total: 0, pages: 0, page: 0, results: [] };
  const res = await fetch(searchUrl(query, page), { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseSearch(await res.json());
}

/** Download a file from a search result. Checks that it really is a MIDI file. */
export async function downloadMidi(entry, { fetch = globalThis.fetch } = {}) {
  if (!String(entry?.download || '').startsWith(`${BITMIDI}/uploads/`)) throw new Error('Not a BitMidi file');
  const res = await fetch(entry.download);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_MIDI_BYTES) throw new Error('The file is too large');
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'MThd') throw new Error('Not a MIDI file');
  return bytes;
}

/** Name the imported song after the search result and say where it came from. */
export function fromBitMidi(song, entry) {
  return {
    ...song,
    title: { sv: entry.title, en: entry.title },
    composition: { ...song.composition, source: entry.page },
    bitmidi: { id: entry.id, page: entry.page },
  };
}
