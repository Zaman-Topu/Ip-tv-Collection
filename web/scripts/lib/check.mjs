// One source check: manifest -> variant -> one segment, with CORS and HTTPS rules.
// States: live | unverified | incompatible | dead
//   live         manifest, variant and segment answered 2xx with CORS (or a direct MP4/WebM)
//   unverified   timeout, 401/403/408/429/451, segment auth errors, or 1-2 hard failures
//   incompatible reachable but the browser cannot play it (http, CORS, DASH, DRM, raw TS, mkv)
//   dead         three hard failures in a row (failure count carried in the status file)

export const STATE_RANK = { live: 0, unverified: 1, incompatible: 2, dead: 3 };

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SOFT_STATUS = new Set([401, 403, 408, 429, 451]);
const NON_PLAYABLE_FORMATS = new Set([
  'mkv', 'avi', 'mov', 'flv', 'ts', 'wmv', '3gp', 'mpg', 'mpeg', 'ogv', 'vob', 'divx', 'rmvb',
]);
const DIRECT_FORMATS = new Set(['mp4', 'm4v', 'webm']);

const MAX_MANIFEST_BYTES = 131072;

export function extensionOf(pathname) {
  const last = pathname.split('/').pop() || '';
  const dot = last.lastIndexOf('.');
  if (dot < 1) return '';
  return last.slice(dot + 1).toLowerCase();
}

/**
 * Browser-blocked sources that need no network check: http on an HTTPS page,
 * non-HTTP(S) protocols, DASH, and container formats browsers cannot play.
 * Returns the note code ('' when the URL can be checked normally).
 */
export function staticNote(rawUrl, httpsOnly = true) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'scheme';
  if (url.protocol === 'http:' && httpsOnly) return 'http';
  const ext = extensionOf(url.pathname);
  if (ext === 'mpd') return 'dash';
  if (NON_PLAYABLE_FORMATS.has(ext)) return 'format';
  return '';
}

export function corsAllows(res, origin) {
  const value = res.headers.get('access-control-allow-origin');
  if (!value) return false;
  const v = value.trim();
  if (v === '*') return true;
  return v.split(',').some((part) => part.trim() === origin);
}

/** Pick the lowest-bandwidth variant from a master playlist (fastest to check). */
export function pickVariant(text, baseUrl) {
  const lines = text.split(/\r?\n/);
  let best = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    let uri = '';
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith('#')) continue;
      uri = next;
      break;
    }
    if (!uri) continue;
    const bw = Number(/BANDWIDTH=(\d+)/.exec(line)?.[1] || Number.MAX_SAFE_INTEGER);
    let resolved;
    try {
      resolved = new URL(uri, baseUrl).toString();
    } catch {
      continue;
    }
    if (!best || bw < best.bw) best = { bw, url: resolved };
  }
  return best ? best.url : null;
}

/** First media segment (or init map) of a media playlist. */
export function firstSegment(text, baseUrl) {
  const lines = text.split(/\r?\n/);
  let mapUri = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-MAP')) {
      const m = /URI="([^"]+)"/.exec(line);
      if (m && !mapUri) mapUri = m[1];
      continue;
    }
    if (line.startsWith('#')) continue;
    try {
      return new URL(line, baseUrl).toString();
    } catch {
      return null;
    }
  }
  if (mapUri) {
    try {
      return new URL(mapUri, baseUrl).toString();
    } catch {
      return null;
    }
  }
  return null;
}

async function readLimited(res, limit) {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      const room = limit - total;
      if (value.length >= room) {
        chunks.push(value.subarray(0, room));
        total += room;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.length;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function fetchBytes(url, timeoutMs, origin, extraHeaders) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': UA,
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: origin,
      ...extraHeaders,
    },
  });
  const bytes = await readLimited(res, MAX_MANIFEST_BYTES);
  return { res, bytes, text: new TextDecoder('utf-8').decode(bytes) };
}

function looksBinaryStream(bytes, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (/^(video|audio)\//.test(ct)) return true;
  if (bytes.length >= 2 && bytes[0] === 0x47 && (bytes.length < 189 || bytes[188] === 0x47)) return true;
  if (bytes.length >= 8) {
    const tag = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (tag === 'ftyp' || tag === 'styp' || tag === 'moof' || tag === 'moov') return true;
  }
  return false;
}

/** Classify a fetch error into a soft (unverified) or hard (failure) result. */
function errorClass(err) {
  const name = err && err.name;
  if (name === 'TimeoutError' || name === 'AbortError') return { soft: true, note: 'timeout' };
  const code = String((err && err.cause && err.cause.code) || (err && err.code) || '');
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL/i.test(code)) {
    return { soft: false, note: 'tls' };
  }
  return { soft: false, note: 'network' };
}

function statusClass(status) {
  if (SOFT_STATUS.has(status)) return { soft: true, note: String(status) };
  if (status >= 500) return { soft: false, note: '5xx' };
  return { soft: false, note: `http-${status}` };
}

/**
 * Check one source URL.
 * @param {string} rawUrl
 * @param {{state: string, failures: number, checkedAt: number, note: string} | null} prev
 * @param {{origin?: string, timeoutMs?: number, subTimeoutMs?: number, httpsOnly?: boolean, now?: number}} [opts]
 * @returns {Promise<{state: 'live'|'unverified'|'incompatible'|'dead', failures: number, checkedAt: number, note: string}>}
 */
export async function checkSource(rawUrl, prev, opts = {}) {
  const origin = opts.origin || 'https://zaman-topu.is-a.dev';
  const timeoutMs = opts.timeoutMs ?? 6000;
  const subTimeoutMs = opts.subTimeoutMs ?? 5000;
  const httpsOnly = opts.httpsOnly !== false;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const prevFailures = prev ? prev.failures || 0 : 0;

  const result = (state, failures, note) => ({ state, failures, checkedAt: now, note });
  const ok = (state, note) => result(state, 0, note);
  const soft = (note) => result(prev && prev.state === 'dead' ? 'dead' : 'unverified', prevFailures, note);
  const hard = (note) => {
    const failures = prevFailures + 1;
    return result(failures >= 3 ? 'dead' : 'unverified', failures, note);
  };
  const failWith = (cls, prefix = '') => (cls.soft ? soft(prefix + cls.note) : hard(prefix + cls.note));

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return hard('invalid');
  }

  const blocked = staticNote(rawUrl, httpsOnly);
  if (blocked) return ok('incompatible', blocked);

  const ext = extensionOf(url.pathname);

  if (DIRECT_FORMATS.has(ext)) {
    try {
      const res = await fetch(url.toString(), {
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': UA, Range: 'bytes=0-2047', Accept: '*/*' },
      });
      await res.body?.cancel().catch(() => {});
      if (res.ok) {
        if (httpsOnly && (res.url || '').startsWith('http:')) return ok('incompatible', 'http');
        return ok('live', 'direct');
      }
      return failWith(statusClass(res.status));
    } catch (err) {
      return failWith(errorClass(err));
    }
  }

  // HLS manifest (or an endpoint that redirects to one).
  let first;
  try {
    first = await fetchBytes(url.toString(), timeoutMs, origin);
  } catch (err) {
    return failWith(errorClass(err));
  }
  if (!first.res.ok) return failWith(statusClass(first.res.status));
  const manifestUrl = first.res.url || url.toString();
  if (httpsOnly && manifestUrl.startsWith('http:')) return ok('incompatible', 'http');

  const manifestCors = corsAllows(first.res, origin);
  const manifestText = first.text.replace(/^\uFEFF/, '').trimStart();

  if (!manifestText.startsWith('#EXTM3U')) {
    if (looksBinaryStream(first.bytes, first.res.headers.get('content-type'))) {
      return ok('incompatible', 'format');
    }
    const ct = String(first.res.headers.get('content-type') || '').toLowerCase();
    return hard(ct.includes('html') || manifestText.startsWith('<') ? 'html' : 'invalid');
  }

  if (/#EXT-X-SESSION-KEY|#EXT-X-KEY:[^\n]*METHOD=SAMPLE-AES/i.test(manifestText)) {
    return ok('incompatible', 'encrypted');
  }

  let mediaText = manifestText;
  let mediaUrl = manifestUrl;
  let corsOk = manifestCors;
  let corsNote = 'cors';

  if (/#EXT-X-STREAM-INF/i.test(manifestText)) {
    const variantUrl = pickVariant(manifestText, manifestUrl);
    if (!variantUrl) return hard('invalid');
    let variant;
    try {
      variant = await fetchBytes(variantUrl, subTimeoutMs, origin);
    } catch (err) {
      return failWith(errorClass(err), 'variant-');
    }
    if (!variant.res.ok) return failWith(statusClass(variant.res.status), 'variant-');
    const finalVariantUrl = variant.res.url || variantUrl;
    if (httpsOnly && finalVariantUrl.startsWith('http:')) return ok('incompatible', 'http');
    if (!corsAllows(variant.res, origin)) {
      if (corsOk) corsNote = 'cors-variant';
      corsOk = false;
    }
    const variantText = variant.text.replace(/^\uFEFF/, '').trimStart();
    if (!variantText.startsWith('#EXTM3U')) return hard('variant-invalid');
    if (/#EXT-X-SESSION-KEY|#EXT-X-KEY:[^\n]*METHOD=SAMPLE-AES/i.test(variantText)) {
      return ok('incompatible', 'encrypted');
    }
    if (/#EXT-X-STREAM-INF/i.test(variantText)) return hard('variant-nested');
    mediaText = variantText;
    mediaUrl = finalVariantUrl;
  }

  const segmentUrl = firstSegment(mediaText, mediaUrl);
  if (!segmentUrl) return hard('no-segment');

  let segment;
  try {
    segment = await fetchBytes(segmentUrl, subTimeoutMs, origin, { Range: 'bytes=0-2047' });
  } catch (err) {
    return failWith(errorClass(err), 'segment-');
  }
  if (!segment.res.ok) return failWith(statusClass(segment.res.status), 'segment-');
  if (segment.bytes.length === 0) return hard('segment-empty');
  if (!corsAllows(segment.res, origin)) {
    if (corsOk) corsNote = 'cors-segment';
    corsOk = false;
  }

  if (!corsOk) return ok('incompatible', corsNote);

  const aes128 = /#EXT-X-KEY:[^\n]*METHOD=AES-128/i.test(mediaText);
  return ok('live', aes128 ? 'aes-128' : '');
}

/** Run `worker` over `items` with at most `limit` in flight; stops starting new work after `deadline`. */
export async function runPool(items, limit, worker, deadline = Infinity) {
  let next = 0;
  const size = Math.max(1, Math.min(limit, items.length));
  const runners = Array.from({ length: size }, async () => {
    for (;;) {
      if (Date.now() >= deadline) return;
      const index = next;
      next += 1;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return next;
}
