// Weekly source refresh: pick new public BD/global links, test them with the
// project checker, and append only verified live streams to custom_playlist.m3u.
// Pure helpers are exported so tests can cover them without the network.

import { parseM3U, channelKey, cleanName, countryFrom } from './m3u.mjs';
import { canonicalGroup } from './categories.mjs';
import { checkSource, runPool, staticNote } from './check.mjs';

// Lists that already hold catalog URLs. Anything here is never appended again.
export const REPO_LISTS = [
  'custom_playlist.m3u',
  'FINAL_IPTV_ACTIVE.m3u',
  'FINAL_IPTV_GEO.m3u',
  'FINAL_IPTV_COMPLETE.m3u',
];

export const REFRESH_DEFAULTS = {
  concurrency: 60,
  timeoutMs: 12000,
  subTimeoutMs: 11000,
  budget: 1200,
  maxNew: 250,
  maxPerChannel: 2,
  channelLimit: 3,
  origin: 'https://zaman-topu.is-a.dev',
  fetchTimeoutMs: 30000,
};

// Public BD and global playlists. Verified to return M3U during setup.
// BD sources are listed first so new Bangla channels get checked first.
export const REFRESH_SOURCES = [
  // Bangladesh / Bangla
  { scope: 'bd', label: 'iptv-org BD', url: 'https://iptv-org.github.io/iptv/countries/bd.m3u' },
  { scope: 'bd', label: 'iptv-org Bangla', url: 'https://iptv-org.github.io/iptv/languages/ben.m3u' },
  {
    scope: 'bd',
    label: 'BDIX-IPTV master',
    url: 'https://raw.githubusercontent.com/saeidrahmanbd/BDIX-IPTV/main/IPTV-Playlist.m3u',
  },
  {
    scope: 'bd',
    label: 'BDIX-IPTV international',
    url: 'https://raw.githubusercontent.com/saeidrahmanbd/BDIX-IPTV/main/International-Playlist.m3u',
  },
  {
    scope: 'bd',
    label: 'bdlivetv24',
    url: 'https://raw.githubusercontent.com/bdlivetv24/Bangladesh-BDIX-IPTV-M3U/main/live_tv.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV all',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/bd_all_channels.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV news',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/bd_news.m3u',
  },
  { scope: 'bd', label: 'dearbulut BD', url: 'https://dearbulut.github.io/iptv/playlists/country/bd.m3u' },
  {
    scope: 'bd',
    label: 'Mrgify BDIX',
    url: 'https://raw.githubusercontent.com/abusaeeidx/Mrgify-BDIX-IPTV/main/playlist.m3u',
  },
  {
    scope: 'bd',
    label: 'Mrgify clean',
    url: 'https://raw.githubusercontent.com/ashik4u/mrgify-clean/main/playlist.m3u',
  },
  {
    scope: 'bd',
    label: 'ShamimHossainOfficial BDIX',
    url: 'https://raw.githubusercontent.com/ShamimHossainOfficial/IPTV/master/BDIX-IPTV.m3u8',
  },
  {
    scope: 'bd',
    label: 'bdiptv',
    url: 'https://raw.githubusercontent.com/Shadmanislam/bdiptv/master/BD%20IPTV.m3u',
  },
  {
    scope: 'bd',
    label: 'LiveTVCollector BD',
    url: 'https://raw.githubusercontent.com/bugsfreeweb/LiveTVCollector/main/LiveTV/Bangladesh/LiveTV.m3u',
  },
  // Global
  { scope: 'global', label: 'iptv-org all', url: 'https://iptv-org.github.io/iptv/index.m3u' },
  { scope: 'global', label: 'iptv-org news', url: 'https://iptv-org.github.io/iptv/categories/news.m3u' },
  { scope: 'global', label: 'iptv-org sports', url: 'https://iptv-org.github.io/iptv/categories/sports.m3u' },
  { scope: 'global', label: 'iptv-org movies', url: 'https://iptv-org.github.io/iptv/categories/movies.m3u' },
  { scope: 'global', label: 'iptv-org music', url: 'https://iptv-org.github.io/iptv/categories/music.m3u' },
  { scope: 'global', label: 'iptv-org kids', url: 'https://iptv-org.github.io/iptv/categories/kids.m3u' },
  {
    scope: 'global',
    label: 'iptv-org entertainment',
    url: 'https://iptv-org.github.io/iptv/categories/entertainment.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org documentary',
    url: 'https://iptv-org.github.io/iptv/categories/documentary.m3u',
  },
  { scope: 'global', label: 'dearbulut best', url: 'https://dearbulut.github.io/iptv/playlists/best.m3u' },
  { scope: 'global', label: 'dearbulut online', url: 'https://dearbulut.github.io/iptv/playlists/online.m3u' },
  {
    scope: 'global',
    label: 'Free-TV',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
  },
  {
    scope: 'global',
    label: 'LiveTVCollector India',
    url: 'https://raw.githubusercontent.com/bugsfreeweb/LiveTVCollector/main/LiveTV/India/LiveTV.m3u',
  },
];

const ADULT = /\b(?:adult|xxx+|porn|erotic|hentai|nude|naked|hustler|brazzers|bangbros|onlyfans|playboy|milf|bdsm|fetish|swinger|sex)\b|18\+/i;
const PLACEHOLDER = /^(?:\[?no public stream\]?|unknown(?: channel)?|unnamed)$/i;

export function isAdult(value) {
  return ADULT.test(String(value || ''));
}

/** Replace control characters (newlines, tabs, NUL) with spaces. */
function stripControls(value) {
  let out = '';
  for (const ch of String(value ?? '')) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? ' ' : ch;
  }
  return out;
}

export function cleanDisplayName(value) {
  return cleanName(stripControls(value)).slice(0, 80).trim();
}

/** Safe attribute value for an #EXTINF line (no quotes, newlines or control chars). */
export function safeAttr(value) {
  return stripControls(value).replace(/"/g, "'").replace(/\s+/g, ' ').trim();
}

/** Only short HTTPS logo URLs are kept. */
export function safeLogo(value) {
  const logo = String(value || '').trim();
  if (!logo || logo.length > 500 || !/^https:\/\/[^\s"'<>\\]+$/i.test(logo)) return '';
  return logo;
}

/**
 * Turn one playlist entry into a safe candidate.
 * Returns null for known-bad links: non-HTTPS, browser-blocked formats, adult
 * content and placeholder names.
 */
export function candidateFromEntry(entry, { scope = 'global', source = '' } = {}) {
  const url = String(entry.url || '').trim();
  if (!url || url.length > 4096 || /\s/.test(url)) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (staticNote(url, true)) return null;
  if (isAdult(entry.name) || isAdult(entry.rawGroup)) return null;
  const name = cleanDisplayName(entry.name);
  if (!name || PLACEHOLDER.test(name) || !/[\p{L}\p{N}]/u.test(name)) return null;
  const key = channelKey(name) || name.toLowerCase();
  if (!key) return null;
  const rawId = String(entry.tvgId || '').trim();
  const tvgId = /^[A-Za-z0-9._@-]{1,64}$/.test(rawId) ? rawId : '';
  return {
    url,
    name,
    key,
    logo: safeLogo(entry.logo),
    group: canonicalGroup(entry.rawGroup),
    tvgId,
    country: countryFrom(entry.tvgCountry, rawId),
    scope: scope === 'bd' ? 'bd' : 'global',
    source: String(source || ''),
  };
}

/**
 * Build the candidate list for one refresh run.
 * BD lists go first. Known URLs, duplicates, adult entries and browser-blocked
 * links are skipped. A channel gets at most `maxPerChannel` new links, and
 * custom_playlist.m3u never holds more than `channelLimit` links per channel.
 */
export function planCandidates(lists, options = {}) {
  const knownUrls = options.knownUrls || new Set();
  const customCounts = options.customCounts || new Map();
  const maxPerChannel = options.maxPerChannel ?? REFRESH_DEFAULTS.maxPerChannel;
  const channelLimit = options.channelLimit ?? REFRESH_DEFAULTS.channelLimit;
  const seen = new Set(knownUrls);
  const planned = new Map();
  const candidates = [];
  const ordered = [...lists].sort((a, b) => (a.scope === 'bd' ? 0 : 1) - (b.scope === 'bd' ? 0 : 1));
  for (const list of ordered) {
    for (const entry of list.entries || []) {
      const url = String(entry.url || '').trim();
      if (seen.has(url)) continue;
      const cand = candidateFromEntry(entry, { scope: list.scope, source: list.label || '' });
      if (!cand) continue;
      seen.add(cand.url);
      const existing = customCounts.get(cand.key) || 0;
      const added = planned.get(cand.key) || 0;
      if (existing >= channelLimit || existing + added >= channelLimit || added >= maxPerChannel) continue;
      planned.set(cand.key, added + 1);
      candidates.push(cand);
    }
  }
  return candidates;
}

/** One M3U entry: #EXTINF line with safe attributes followed by the URL. */
export function formatEntry(candidate) {
  const attrs = [];
  const id = safeAttr(candidate.tvgId);
  if (id) attrs.push(`tvg-id="${id}"`);
  const logo = safeLogo(candidate.logo);
  if (logo) attrs.push(`tvg-logo="${logo}"`);
  const country = safeAttr(candidate.country).toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) attrs.push(`tvg-country="${country}"`);
  attrs.push(`group-title="${safeAttr(candidate.group || 'General')}"`);
  return `#EXTINF:-1 ${attrs.join(' ')},${cleanDisplayName(candidate.name)}\n${candidate.url}`;
}

/**
 * Text to append to custom_playlist.m3u. Existing entries are never rewritten;
 * the delta is appended as one block with a dated comment header.
 */
export function appendDelta(existingText, entries, { date = new Date().toISOString().slice(0, 10) } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  const header = `# Source refresh ${date}: verified live streams from public BD and global playlists (HTTPS + CORS checked).`;
  const body = entries.map(formatEntry).join('\n\n');
  const block = `${header}\n${body}\n`;
  let text = existingText || '';
  let prefix = '';
  if (text && !text.endsWith('\n')) prefix += '\n';
  if (text && !text.endsWith('\n\n')) prefix += '\n';
  return prefix + block;
}

/**
 * Test candidates with the project checker (or an injected `check` function in
 * tests). Only results with state `live` are accepted. Work stops at `deadline`
 * (epoch ms) or after `maxNew` live entries.
 */
export async function checkCandidates(candidates, options = {}) {
  const check = options.check || checkSource;
  const concurrency = Math.max(1, options.concurrency ?? REFRESH_DEFAULTS.concurrency);
  const maxNew = Math.max(0, options.maxNew ?? REFRESH_DEFAULTS.maxNew);
  const maxPerChannel = options.maxPerChannel ?? REFRESH_DEFAULTS.maxPerChannel;
  const channelLimit = options.channelLimit ?? REFRESH_DEFAULTS.channelLimit;
  const customCounts = options.customCounts || new Map();
  const deadline = options.deadline ?? Infinity;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const accepted = [];
  const added = new Map();
  let checked = 0;

  const started = await runPool(
    candidates,
    concurrency,
    async (candidate) => {
      if (accepted.length >= maxNew) return;
      checked += 1;
      let res = null;
      try {
        res = await check(candidate.url, null, {
          origin: options.origin || REFRESH_DEFAULTS.origin,
          timeoutMs: options.timeoutMs ?? REFRESH_DEFAULTS.timeoutMs,
          subTimeoutMs: options.subTimeoutMs ?? REFRESH_DEFAULTS.subTimeoutMs,
          httpsOnly: true,
          now,
        });
      } catch {
        res = null;
      }
      if (options.onProgress) {
        options.onProgress({ done: checked, live: accepted.length, total: candidates.length });
      }
      if (!res || res.state !== 'live') return;
      if (accepted.length >= maxNew) return;
      const existing = customCounts.get(candidate.key) || 0;
      const n = added.get(candidate.key) || 0;
      if (existing >= channelLimit || existing + n >= channelLimit || n >= maxPerChannel) return;
      added.set(candidate.key, n + 1);
      accepted.push({ ...candidate, note: res.note || '', checkedAt: res.checkedAt || now });
    },
    deadline
  );

  return {
    accepted,
    checked,
    budgetReached: deadline !== Infinity && started < candidates.length,
  };
}

/**
 * Fetch and parse one public playlist. Throws on HTTP errors, oversized files
 * and playlists with no entries; callers skip that source and continue.
 */
export async function fetchSource(source, { timeoutMs = REFRESH_DEFAULTS.fetchTimeoutMs } = {}) {
  const UA =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const res = await fetch(source.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': UA, Accept: '*/*' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > 12 * 1024 * 1024) throw new Error('playlist too large');
  const entries = parseM3U(text.replace(/^\uFEFF/, ''));
  if (entries.length === 0) throw new Error('no entries');
  return { label: source.label, scope: source.scope, entries };
}
