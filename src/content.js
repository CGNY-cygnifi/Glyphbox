// Loads content packs (songs, course, challenges). A pack is a folder under
// content/ with a pack.json manifest; see docs/CONTENT.md.
import { availableArrangements, ARRANGEMENT_LEVEL } from './core/score.js';

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

/**
 * @returns {Promise<{packs:object[], songs:Map<string,object>, course:object|null, challenges:object[]}>}
 */
export async function loadContent(base = 'content/') {
  const index = await getJson(`${base}packs.json`);
  const content = { packs: [], songs: new Map(), course: null, challenges: [] };
  for (const id of index.packs) {
    const dir = `${base}${id}/`;
    const pack = await getJson(`${dir}pack.json`);
    content.packs.push(pack);
    const [songFiles, course, challenges] = await Promise.all([
      Promise.all((pack.songs || []).map((file) => getJson(dir + file))),
      pack.course ? getJson(dir + pack.course).catch(() => null) : null,
      pack.challenges ? getJson(dir + pack.challenges).catch(() => []) : [],
    ]);
    for (const song of songFiles.flat()) {
      song.pack = pack.id;
      song.license = { composition: song.composition, ...pack.license, ...song.license };
      content.songs.set(song.id, song);
    }
    if (course) {
      if (!content.course) content.course = course;
      else content.course.units.push(...course.units);
    }
    content.challenges.push(...(challenges.challenges || challenges || []));
  }
  return content;
}

/** Arrangement of a song that best matches a student level (1–5). */
export function recommendArrangement(song, level = 1) {
  const list = availableArrangements(song).filter((a) => a !== 'comp');
  let best = list[0];
  for (const arr of list) {
    const need = (song.level || 1) + (ARRANGEMENT_LEVEL[arr] || 0);
    if (need <= level + 0.5) best = arr;
  }
  return best || 'original';
}
