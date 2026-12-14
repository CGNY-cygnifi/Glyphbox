// Client for the optional self-hosted sync (see server/sync.mjs).
//
// Sync only moves attempts. Every attempt has a stable id, the server stores
// each id once and Store.addAttempts ignores ids it already has, so syncing
// the same data any number of times never counts progress twice. Nothing here
// keeps "already sent" bookkeeping: the request simply says which ids this
// device knows, which makes a retry after a lost connection harmless.

import { uuid as randomId } from './uuid.js';

const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
/** Attempts per request, far below the server's body limit. */
export const BATCH = 400;

/** A sync id the server accepts (8–64 of A–Z a–z 0–9 _ -). */
export function validSyncId(id) {
  return ID_PATTERN.test(String(id || ''));
}

/** Create a fresh sync id. Anyone who knows the id can read its attempts, so it is long and random. */
export function newSyncId(uuid = () => randomId()) {
  return `tf-${uuid().replace(/[^A-Za-z0-9]/g, '').slice(0, 28)}`;
}

/**
 * Tidy what the user typed as server address. Returns '' when it is not an
 * http(s) address. A pasted ".../api/sync/..." is cut back to the server root.
 */
export function normalizeSyncUrl(input) {
  let text = String(input || '').trim();
  if (!text) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  const path = url.pathname.replace(/\/api\/sync(\/.*)?$/, '').replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** Full address of the sync endpoint for one sync id. */
export function syncEndpoint(baseUrl, syncId) {
  return `${normalizeSyncUrl(baseUrl)}/api/sync/${encodeURIComponent(syncId)}`;
}

/**
 * A copy of a profile export (Store.exportProfile) without the sync token, so
 * a file that is handed to someone else never carries the server secret.
 */
export function stripSyncSecrets(bundle) {
  const copy = JSON.parse(JSON.stringify(bundle));
  if (copy?.profile?.sync) copy.profile.sync.token = '';
  return copy;
}

function failure(error, extra = {}) {
  return { ok: false, error, sent: 0, uploaded: 0, received: 0, ...extra };
}

/**
 * Sync one profile's attempts with the server.
 *
 * @param {object} o
 * @param {import('./storage.js').Store} o.store
 * @param {string} o.profileId
 * @param {string} o.url      server address, e.g. http://192.168.1.20:8170
 * @param {string} o.syncId
 * @param {string} [o.token]  optional bearer token (TONFALL_SYNC_TOKEN on the server)
 * @param {typeof fetch} [o.fetch]
 * @param {number} [o.batch]
 * @param {number} [o.timeoutMs]
 * @returns {Promise<{ok:boolean, error?:string, status?:number, sent:number, uploaded:number, received:number, total?:number}>}
 *   sent = attempts this device offered, uploaded = how many of them were new
 *   to the server, received = attempts that were new to this device.
 *   error: 'config' | 'network' | 'unauthorized' | 'closed' | 'syncId' | 'too-large' | 'server'
 *   ('closed': the server has no token, so it only syncs with the machine it runs on)
 */
export async function syncAttempts({ store, profileId, url, syncId, token = '', fetch = globalThis.fetch, batch = BATCH, timeoutMs = 15000 }) {
  const base = normalizeSyncUrl(url);
  if (!base || !validSyncId(syncId) || typeof fetch !== 'function') return failure('config');
  const endpoint = syncEndpoint(base, syncId);
  const local = store.getAttempts(profileId);
  const known = local.map((a) => a.id);
  const knownSet = new Set(known);
  const incoming = new Map();
  let uploaded = 0;

  // Always at least one request, so a device with nothing to send still downloads.
  const chunks = [];
  for (let i = 0; i < local.length; i += batch) chunks.push(local.slice(i, i + batch));
  if (!chunks.length) chunks.push([]);

  for (const attempts of chunks) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const abort = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = abort ? setTimeout(() => abort.abort(), timeoutMs) : null;
    let res;
    let body;
    try {
      res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ known, attempts }), signal: abort?.signal });
      body = await res.json().catch(() => null);
    } catch {
      return failure('network', { uploaded });
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!res.ok || !body?.ok) {
      const error =
        res.status === 401 ? 'unauthorized'
        : res.status === 413 ? 'too-large'
        : body?.error === 'closed' ? 'closed'
        : body?.error === 'syncId' ? 'syncId'
        : 'server';
      return failure(error, { status: res.status, uploaded });
    }
    uploaded += Number(body.added) || 0;
    for (const a of body.attempts || []) {
      if (!a || typeof a.id !== 'string' || !a.id || knownSet.has(a.id)) continue;
      knownSet.add(a.id);
      known.push(a.id); // later batches need not download it again
      incoming.set(a.id, a);
    }
  }

  const received = incoming.size ? store.addAttempts(profileId, [...incoming.values()]) : 0;
  return { ok: true, sent: local.length, uploaded, received, total: store.getAttempts(profileId).length };
}
