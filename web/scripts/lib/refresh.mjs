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
  {
    scope: 'bd',
    label: 'Nexonic BD',
    url: 'https://nexonic-technologies.github.io/nexonic-iptv/playlists/countries/bd.m3u',
  },
  {
    scope: 'bd',
    label: 'Open TV Atlas Bangla',
    url: 'https://iman-py.github.io/open-tv-atlas/playlists/ben/all.m3u',
  },
  {
    scope: 'bd',
    label: 'Doubo Bangla',
    url: 'https://raw.githubusercontent.com/streamline-iptv/iptv-playlists/dist/languages/ben.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV all-in-one',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/free_bd_iptv_all.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV music',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/entertainment/music.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV movies',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/entertainment/movies.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV cartoon',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/entertainment/cartoon.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV sports',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/sports.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-BD-IPTV weather',
    url: 'https://raw.githubusercontent.com/dhrubonai/Free-BD-IPTV/main/playlists/weather.m3u',
  },
  {
    scope: 'bd',
    label: 'iptv-org BD streams',
    url: 'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/bd.m3u',
  },
  {
    scope: 'bd',
    label: 'Free-TV India',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_india.m3u8',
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
  // More iptv-org slices (countries, languages, categories)
  { scope: 'global', label: 'iptv-org India', url: 'https://iptv-org.github.io/iptv/countries/in.m3u' },
  { scope: 'global', label: 'iptv-org Hindi', url: 'https://iptv-org.github.io/iptv/languages/hin.m3u' },
  { scope: 'global', label: 'iptv-org Urdu', url: 'https://iptv-org.github.io/iptv/languages/urd.m3u' },
  {
    scope: 'global',
    label: 'iptv-org animation',
    url: 'https://iptv-org.github.io/iptv/categories/animation.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org classic',
    url: 'https://iptv-org.github.io/iptv/categories/classic.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org comedy',
    url: 'https://iptv-org.github.io/iptv/categories/comedy.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org cooking',
    url: 'https://iptv-org.github.io/iptv/categories/cooking.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org culture',
    url: 'https://iptv-org.github.io/iptv/categories/culture.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org family',
    url: 'https://iptv-org.github.io/iptv/categories/family.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org general',
    url: 'https://iptv-org.github.io/iptv/categories/general.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org lifestyle',
    url: 'https://iptv-org.github.io/iptv/categories/lifestyle.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org outdoor',
    url: 'https://iptv-org.github.io/iptv/categories/outdoor.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org relax',
    url: 'https://iptv-org.github.io/iptv/categories/relax.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org religious',
    url: 'https://iptv-org.github.io/iptv/categories/religious.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org science',
    url: 'https://iptv-org.github.io/iptv/categories/science.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org series',
    url: 'https://iptv-org.github.io/iptv/categories/series.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org shop',
    url: 'https://iptv-org.github.io/iptv/categories/shop.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org travel',
    url: 'https://iptv-org.github.io/iptv/categories/travel.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org weather',
    url: 'https://iptv-org.github.io/iptv/categories/weather.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org auto',
    url: 'https://iptv-org.github.io/iptv/categories/auto.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org business',
    url: 'https://iptv-org.github.io/iptv/categories/business.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org education',
    url: 'https://iptv-org.github.io/iptv/categories/education.m3u',
  },
  {
    scope: 'global',
    label: 'iptv-org legislative',
    url: 'https://iptv-org.github.io/iptv/categories/legislative.m3u',
  },
  // More public collections
  {
    scope: 'global',
    label: 'Nexonic all',
    url: 'https://nexonic-technologies.github.io/nexonic-iptv/playlists/all.m3u',
  },
  {
    scope: 'global',
    label: 'Nexonic verified',
    url: 'https://nexonic-technologies.github.io/nexonic-iptv/playlists/verified.m3u',
  },
  {
    scope: 'global',
    label: 'Open TV Atlas English',
    url: 'https://iman-py.github.io/open-tv-atlas/playlists/eng/all.m3u',
  },
  {
    scope: 'global',
    label: 'Doubo all',
    url: 'https://raw.githubusercontent.com/streamline-iptv/iptv-playlists/dist/index.m3u',
  },
  {
    scope: 'global',
    label: 'Pluto TV all',
    url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/refs/heads/main/playlists/plutotv_all.m3u',
  },
  {
    scope: 'global',
    label: 'Samsung TV Plus all',
    url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/refs/heads/main/playlists/samsungtvplus_all.m3u',
  },
  {
    scope: 'global',
    label: 'Free-TV UK',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_uk.m3u8',
  },
  {
    scope: 'global',
    label: 'Free-TV USA',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_usa.m3u8',
  },
  {
    scope: 'global',
    label: 'Free-TV news',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_zz_news_en.m3u8',
  },
  {
    scope: 'global',
    label: 'Free-TV movies',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_zz_movies.m3u8',
  },
  {
    scope: 'global',
    label: 'Free-TV music',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_zz_music_en.m3u8',
  },
  {
    scope: 'global',
    label: 'Free-TV documentaries',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_zz_documentaries_en.m3u8',
  },
  // FAST channel collections
  { scope: 'global', label: 'LG Channels', url: 'https://apsattv.com/lg.m3u' },
  { scope: 'global', label: 'DistroTV', url: 'https://apsattv.com/distro.m3u' },
  { scope: 'global', label: 'Vidaa', url: 'https://apsattv.com/vidaa.m3u' },
  { scope: 'global', label: 'TCL Channel', url: 'https://apsattv.com/tcl.m3u' },
  { scope: 'global', label: 'Whale TV+', url: 'https://apsattv.com/whaletvplus_all.m3u' },
  { scope: 'global', label: 'Xiaomi TV+', url: 'https://apsattv.com/xiaomi.m3u' },
  { scope: 'global', label: 'Rakuten TV UK', url: 'https://apsattv.com/rakuten_uk.m3u' },
  { scope: 'global', label: 'Rakuten TV France', url: 'https://apsattv.com/rakuten_fr.m3u' },
  { scope: 'global', label: 'Klowd TV', url: 'https://apsattv.com/klowd.m3u' },
  { scope: 'global', label: 'Cineverse', url: 'https://apsattv.com/cineverse.m3u' },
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

/** A URL is dead after this many hard failures in a row (same rule as the scanner). */
export const DEAD_AFTER_FAILURES = 3;

/**
 * Parse the refresh failure memory file. Each line is `<url> <failures>` where
 * failures counts hard failures in a row (3 = dead); '#' comments are ignored.
 * Returns a Map of URL -> failure count.
 */
export function parseFailureMemory(text) {
  const counts = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const value = line.trim();
    if (!value || value.startsWith('#')) continue;
    const m = /^(https:\/\/\S+)\s+(\d+)$/.exec(value);
    if (!m) continue;
    const n = Math.min(DEAD_AFTER_FAILURES, Number(m[2]));
    if (n >= 1) counts.set(m[1], n);
  }
  return counts;
}

/** Serialize failure counts (sorted by URL) for a stable, diff-friendly file. */
export function formatFailureMemory(counts) {
  const lines = [...counts.entries()]
    .filter(([url, n]) => typeof url === 'string' && url.startsWith('https://') && !/\s/.test(url) && n >= 1)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([url, n]) => `${url} ${Math.min(DEAD_AFTER_FAILURES, n)}`);
  if (lines.length === 0) return '';
  return (
    '# Source refresh failure memory: "<url> <failures>". 3 = dead, skipped by later passes.\n' +
    `${lines.join('\n')}\n`
  );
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

/**
 * Mix BD and global candidates so one scope cannot fill the whole run.
 * Keeps BD first: for every `bdPerGlobal` BD links, one global link follows.
 */
export function balanceScopes(candidates, bdPerGlobal = 2) {
  const bd = candidates.filter((c) => c.scope === 'bd');
  const global = candidates.filter((c) => c.scope !== 'bd');
  const out = [];
  let b = 0;
  let g = 0;
  while (b < bd.length || g < global.length) {
    for (let i = 0; i < bdPerGlobal && b < bd.length; i += 1) out.push(bd[b++]);
    if (g < global.length) out.push(global[g++]);
  }
  return out;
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
 * (epoch ms) or after `maxNew` live entries. `failures` holds failure-count
 * updates keyed by URL (0 = clear the old count).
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
  const dead = [];
  const failures = new Map();
  const prevFailures = options.failureCounts || new Map();
  const added = new Map();
  let checked = 0;

  const started = await runPool(
    candidates,
    concurrency,
    async (candidate) => {
      if (accepted.length >= maxNew) return;
      checked += 1;
      let res = null;
      // Carry earlier hard failures so 3 failures in a row mark the URL dead.
      const prevCount = prevFailures.get(candidate.url) || 0;
      const prev = prevCount > 0 ? { state: 'unverified', failures: prevCount, checkedAt: 0, note: '' } : null;
      try {
        res = await check(candidate.url, prev, {
          origin: options.origin || REFRESH_DEFAULTS.origin,
          timeoutMs: options.timeoutMs ?? REFRESH_DEFAULTS.timeoutMs,
          subTimeoutMs: options.subTimeoutMs ?? REFRESH_DEFAULTS.subTimeoutMs,
          httpsOnly: true,
          now,
        });
      } catch {
        res = null;
      }
      if (res) {
        if (res.state === 'dead') {
          dead.push(candidate.url);
          failures.set(candidate.url, DEAD_AFTER_FAILURES);
        } else if (res.state === 'live' || res.state === 'incompatible') {
          if (prevCount > 0) failures.set(candidate.url, 0);
        } else {
          const n = Math.min(DEAD_AFTER_FAILURES, res.failures || prevCount || 0);
          if (n > 0) failures.set(candidate.url, n);
        }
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
    dead,
    failures,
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
