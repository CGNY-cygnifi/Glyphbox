// What the world listens to right now, from ListenBrainz: an open database
// (the data is CC0) run by the MetaBrainz Foundation. Only titles and artists
// come from there. The notes do not: new hits are protected, so nothing is
// downloaded for them. The student attaches a file of their own to a hit.

export const CHART_RANGES = ['week', 'month', 'year'];
export const CHART_SOURCE = 'https://listenbrainz.org/';
const API = 'https://api.listenbrainz.org/1/stats/sitewide/recordings';
/** A saved chart is used for this long before it is fetched again. */
export const CHART_MAX_AGE = 6 * 60 * 60 * 1000;
/** How many hits the chart shows. */
export const CHART_LENGTH = 50;

export const chartUrl = (range = 'week', count = 50) => `${API}?range=${CHART_RANGES.includes(range) ? range : 'week'}&count=${count}`;

/** Text from the network: one line, no control characters, never very long. */
function clean(value, max = 160) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** "artist|title" without case, accents or punctuation: how a hit is recognised again. */
export function chartKey(artist, title) {
  const plain = (value) =>
    clean(value)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  return `${plain(artist)}|${plain(title)}`;
}

/**
 * Tidy the answer from ListenBrainz. Rows without a title or an artist are
 * dropped, and the same song listed twice (two releases) is counted once.
 * @returns {{range:string, from:number, to:number, updated:number,
 *   entries:{rank:number, key:string, title:string, artist:string, release:string, listens:number, mbid:string}[]}}
 */
export function parseChart(json) {
  const payload = json && typeof json === 'object' ? json.payload || {} : {};
  const rows = Array.isArray(payload.recordings) ? payload.recordings : [];
  const byKey = new Map();
  for (const row of rows) {
    const title = clean(row?.track_name);
    const artist = clean(row?.artist_name);
    if (!title || !artist) continue;
    const key = chartKey(artist, title);
    const listens = Math.max(0, Math.round(Number(row.listen_count) || 0));
    const known = byKey.get(key);
    if (known) {
      known.listens += listens;
      continue;
    }
    const mbid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.recording_mbid || '') ? row.recording_mbid : '';
    byKey.set(key, { rank: 0, key, title, artist, release: clean(row.release_name), listens, mbid });
  }
  const entries = [...byKey.values()].sort((a, b) => b.listens - a.listens);
  entries.forEach((entry, i) => (entry.rank = i + 1));
  const time = (seconds) => (Number(seconds) > 0 ? Number(seconds) * 1000 : 0);
  return { range: CHART_RANGES.includes(payload.range) ? payload.range : 'week', from: time(payload.from_ts), to: time(payload.to_ts), updated: time(payload.last_updated), entries };
}

/**
 * The chart for a range. A saved copy younger than six hours is used as it
 * is. When the network fails, an older copy is better than nothing: it comes
 * back with stale: true. Without any copy the error is thrown.
 * @param {{range?:string, fetch?:typeof fetch, storage?:{getItem:Function, setItem:Function}|null, now?:() => number, force?:boolean}} [o]
 */
export async function loadChart({ range = 'week', fetch = globalThis.fetch, storage = globalThis.localStorage, now = Date.now, force = false } = {}) {
  const name = `tonfall-chart:${CHART_RANGES.includes(range) ? range : 'week'}`;
  let saved = null;
  try {
    saved = JSON.parse(storage?.getItem(name) || 'null');
  } catch {
    /* a broken copy is the same as none */
  }
  if (saved && !Array.isArray(saved.entries)) saved = null;
  if (saved && !force && now() - saved.fetched < CHART_MAX_AGE) return { ...saved, stale: false };
  try {
    // Twice as many rows as are shown: the same song is often listed under several releases.
    const res = await fetch(chartUrl(range, CHART_LENGTH * 2), { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const chart = { ...parseChart(await res.json()), fetched: now() };
    chart.entries = chart.entries.slice(0, CHART_LENGTH);
    if (!chart.entries.length) throw new Error('The chart is empty');
    try {
      storage?.setItem(name, JSON.stringify(chart));
    } catch {
      /* no room to save it: it is still shown */
    }
    return { ...chart, stale: false };
  } catch (error) {
    if (saved) return { ...saved, stale: true };
    throw error;
  }
}

/** The student's own song for a hit, if they have attached one. */
export function songForHit(entry, songs) {
  return songs.find((song) => song.chart?.key === entry.key) || null;
}

/**
 * Make an imported song the student's file for a chart hit: it takes the
 * hit's title and artist. What the file says about rights is left as it is
 * (unknown, the student's own responsibility).
 */
export function attachToHit(song, entry) {
  return {
    ...song,
    title: { sv: entry.title, en: entry.title },
    composer: entry.artist,
    chart: { key: entry.key, mbid: entry.mbid, title: entry.title, artist: entry.artist },
  };
}
