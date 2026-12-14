// Course certificates.
//
// When a course track is finished the course runner stores
//   progress.certificates[trackId] = { at, stars, lessons }
// This module turns that into a certificate document that can be shown,
// printed, shared and exported.
//
// INTEGRATION POINT FOR FORMAL CERTIFICATION
// A Tonfall certificate is self-issued: it says what the app measured on this
// device, nothing more. The document is plain, versioned JSON
// (format "tonfall-certificate", version 1) so that a future partner – a music
// school, an examination board – can take it as evidence and add its own
// attestation. A partner integration registers a certifier:
//
//   registerCertifier({
//     id: 'example-board',
//     name: 'Example Music Board',
//     // receives the certificate, returns an attestation that is stored in
//     // certificate.attestations and shown next to the certificate
//     attest: async (certificate) => ({ reference: 'ABC-123', url: 'https://…', signature: '…' }),
//   });
//
// Nothing is registered by default and Tonfall itself never sends a certificate
// anywhere: attest() only runs when the student presses the partner's button.

export const CERTIFICATE_FORMAT = 'tonfall-certificate';
export const CERTIFICATE_VERSION = 1;

const text = (value, lang = 'sv') => (value && typeof value === 'object' ? value[lang] ?? value.sv ?? value.en ?? '' : String(value ?? ''));

/**
 * Find a track in the course. Works with a `tracks` list, with units that
 * carry a `track` id, and with a unit id used as the track id.
 * @returns {{id:string, title:object|string, lessons:{id:string, title?:object|string}[]}|null}
 */
export function findTrack(course, trackId) {
  if (!course) return null;
  const units = course.units || [];
  const declared = (course.tracks || []).find((t) => t.id === trackId);
  let members = units.filter((u) => u.track === trackId || (declared?.units || []).includes(u.id));
  if (!members.length) members = units.filter((u) => u.id === trackId);
  if (!declared && !members.length) return null;
  return {
    id: trackId,
    title: declared?.title || members[0]?.title || trackId,
    lessons: members.flatMap((u) => u.lessons || []).map((l) => ({ id: l.id, title: l.title })),
  };
}

/**
 * Build the certificate document for a finished track.
 * @param {object} profile  { id, name, kind }
 * @param {{id:string, title:object|string, lessons?:{id:string}[]}} track from findTrack()
 * @param {object} progress the profile's progress (certificates, lessons, days)
 * @returns {object|null} null when the track has no saved certificate
 */
export function buildCertificate(profile, track, progress, { now = Date.now(), appVersion = '' } = {}) {
  const saved = progress?.certificates?.[track?.id];
  if (!saved || !track) return null;
  const lessons = (track.lessons || []).map((l) => {
    const p = progress.lessons?.[l.id] || {};
    return { id: l.id, title: l.title ?? l.id, done: Boolean(p.done), stars: p.stars || 0, at: p.at || null };
  });
  const done = lessons.filter((l) => l.done).length;
  const stars = saved.stars ?? lessons.reduce((sum, l) => sum + l.stars, 0);
  const practiceSec = Object.values(progress.days || {}).reduce((sum, d) => sum + (d.sec || 0), 0);
  return {
    format: CERTIFICATE_FORMAT,
    version: CERTIFICATE_VERSION,
    id: `${profile.id}:${track.id}:${saved.at}`,
    issuedAt: new Date(now).toISOString(),
    issuer: { name: 'Tonfall', kind: 'self-issued', appVersion },
    holder: { profileId: profile.id, name: profile.name || '', kind: profile.kind || 'adult' },
    track: { id: track.id, title: track.title },
    result: {
      completedAt: new Date(saved.at).toISOString(),
      lessonsDone: saved.lessons ?? done,
      lessonsTotal: lessons.length || saved.lessons || 0,
      stars,
      maxStars: (lessons.length || saved.lessons || 0) * 3,
      practiceSec,
    },
    lessons,
    // What the certificate is based on, in plain words for a human reader.
    basis: 'Measured by the app on the holder\'s device: notes played and their timing. Technique and musical expression are not assessed.',
    attestations: [],
  };
}

/** Certificates for every finished track, newest first. */
export function listCertificates(profile, course, progress, options) {
  return Object.keys(progress?.certificates || {})
    .map((trackId) => buildCertificate(profile, findTrack(course, trackId) || { id: trackId, title: trackId, lessons: [] }, progress, options))
    .filter(Boolean)
    .sort((a, b) => b.result.completedAt.localeCompare(a.result.completedAt));
}

/** The certificate as a JSON file body. */
export function exportCertificate(certificate) {
  return JSON.stringify(certificate, null, 2);
}

/** Check that an object looks like a certificate this version can read. */
export function isCertificate(value) {
  return Boolean(value && value.format === CERTIFICATE_FORMAT && value.version === CERTIFICATE_VERSION && value.holder && value.track && value.result);
}

/** Short human-readable title of a track in a language. */
export const trackTitle = (certificate, lang) => text(certificate.track.title, lang);

// ---- certifiers (none by default) ------------------------------------------------------

const certifiers = new Map();

/** Register a certification partner. See the note at the top of this file. */
export function registerCertifier(certifier) {
  if (!certifier?.id || typeof certifier.attest !== 'function') throw new Error('A certifier needs an id and an attest() function');
  certifiers.set(certifier.id, { name: certifier.id, ...certifier });
  return () => certifiers.delete(certifier.id);
}

export const listCertifiers = () => [...certifiers.values()];

/** Ask a registered partner to attest a certificate. Returns a new certificate object. */
export async function attestCertificate(certificate, certifierId) {
  const certifier = certifiers.get(certifierId);
  if (!certifier) throw new Error(`Unknown certifier: ${certifierId}`);
  const attestation = await certifier.attest(certificate);
  return { ...certificate, attestations: [...certificate.attestations, { certifier: certifier.id, name: certifier.name, at: new Date().toISOString(), ...attestation }] };
}
