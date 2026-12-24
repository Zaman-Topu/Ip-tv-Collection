// Build the channel catalog: parse lists -> dedupe URLs -> group backups by channel.

import { createHash } from 'node:crypto';
import { canonicalGroup, CATEGORY_ORDER } from './categories.mjs';
import { channelKey, cleanName, countryFrom } from './m3u.mjs';
import { staticNote } from './check.mjs';

export const STATUS_VERSION = 2;

export const STATES = ['live', 'unverified', 'incompatible', 'dead'];
const RANK = { live: 0, unverified: 1, incompatible: 2, dead: 3 };

export function channelId(key) {
  return createHash('sha1').update(key).digest('hex').slice(0, 12);
}

/** Most frequent value in a Map<string, number>; ties keep insertion order. */
function topKey(map) {
  let best = '';
  let bestCount = -1;
  for (const [key, count] of map) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Group entries from every list into channels with backup URLs.
 * @param {{label: string, entries: {name: string, url: string, logo: string, rawGroup: string, tvgId: string, tvgCountry: string}[]}[]} lists
 *        Ordered by priority (custom first). The first list that has a channel sets its default display data.
 * @returns {{id: string, key: string, name: string, group: string, country: string, logo: string, urls: string[], rawGroups: string[], listLabels: string[]}[]}
 */
export function buildChannels(lists) {
  const byKey = new Map();
  for (const { entries } of lists) {
    for (const entry of entries) {
      const url = String(entry.url || '').trim();
      if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) continue;
      const clean = cleanName(entry.name) || entry.name || 'Unnamed';
      const key = channelKey(entry.name) || clean.toLowerCase();
      let ch = byKey.get(key);
      if (!ch) {
        ch = {
          id: channelId(key),
          key,
          names: new Map(),
          groups: new Map(),
          countries: new Map(),
          logos: new Map(),
          urls: [],
          urlSet: new Set(),
          rawGroups: new Set(),
        };
        byKey.set(key, ch);
      }
      if (!ch.urlSet.has(url)) {
        ch.urlSet.add(url);
        ch.urls.push(url);
      }
      ch.names.set(clean, (ch.names.get(clean) || 0) + 1);
      const group = canonicalGroup(entry.rawGroup);
      ch.groups.set(group, (ch.groups.get(group) || 0) + 1);
      const country = countryFrom(entry.tvgCountry, entry.tvgId);
      if (country) ch.countries.set(country, (ch.countries.get(country) || 0) + 1);
      const logo = String(entry.logo || '').trim();
      if (/^https:\/\//i.test(logo) && logo.length <= 500) {
        ch.logos.set(logo, (ch.logos.get(logo) || 0) + 1);
      }
      if (entry.rawGroup) ch.rawGroups.add(entry.rawGroup);
    }
  }

  const channels = [];
  for (const ch of byKey.values()) {
    // Display name: the most common cleaned name; if the first list (custom) has one clean match, prefer it.
    const name = topKey(ch.names) || ch.key;
    const group = topKey(ch.groups) || 'General';
    const country = topKey(ch.countries) || '';
    let logo = topKey(ch.logos) || '';
    if (logo.length > 500) logo = '';
    channels.push({
      id: ch.id,
      key: ch.key,
      name,
      group: CATEGORY_ORDER.includes(group) ? group : 'General',
      country,
      logo,
      urls: ch.urls,
      rawGroups: [...ch.rawGroups],
    });
  }
  channels.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key));
  return channels;
}

// Scan priority for a source: 0 = previously live or a new custom/ACTIVE/GEO link
// that has never been checked, 1 = other ACTIVE/GEO/custom links, 2 = everything else.
export function scanPriority(url, prevEntry, activeUrlSet) {
  if (prevEntry && prevEntry[1] === 'live') return 0;
  if (activeUrlSet.has(url)) return prevEntry ? 1 : 0;
  return 2;
}

/** Source tuple: [url, state, failures, checkedAt (unix seconds), note] */
export function sourceTuple(url, res) {
  // Browser-blocked links are incompatible even when they were never checked
  // (unchecked http links used to be carried as "unverified" and failed on play).
  const blocked = staticNote(url, true);
  if (blocked) return [url, 'incompatible', 0, res.checkedAt || 0, blocked];
  return [url, res.state, res.failures || 0, res.checkedAt || 0, res.note || ''];
}

export function sortSources(sources) {
  return sources
    .map((source, index) => ({ source, index }))
    .sort((a, b) => {
      const ra = RANK[a.source[1]] ?? 9;
      const rb = RANK[b.source[1]] ?? 9;
      if (ra !== rb) return ra - rb;
      const fa = a.source[2] || 0;
      const fb = b.source[2] || 0;
      if (fa !== fb) return fa - fb;
      return a.index - b.index;
    })
    .map((item) => item.source);
}

/** Build the status file object. Channels are stable, sorted by name. */
export function buildStatusFile(channels, sourcesByChannel, meta = {}) {
  const summary = { channels: channels.length, sources: 0, live: 0, unverified: 0, incompatible: 0, dead: 0 };
  const channelBest = { live: 0, unverified: 0, incompatible: 0, dead: 0 };
  const outChannels = [];
  for (const ch of channels) {
    const tuples = sortSources(sourcesByChannel.get(ch.id) || []);
    if (tuples.length === 0) continue;
    for (const s of tuples) {
      summary.sources += 1;
      if (s[1] in summary) summary[s[1]] += 1;
    }
    channelBest[tuples[0][1]] = (channelBest[tuples[0][1]] || 0) + 1;
    outChannels.push([ch.id, ch.name, ch.group, ch.country, ch.logo, tuples]);
  }
  return {
    version: STATUS_VERSION,
    checkedAt: meta.checkedAt || new Date().toISOString(),
    scannedAt: meta.scannedAt || new Date().toISOString(),
    origin: meta.origin || '',
    summary: { ...summary, channels: outChannels.length, byChannelState: channelBest },
    channels: outChannels,
  };
}

/** Read a previous status file into a url -> source map. Tolerates missing or bad files. */
export function previousSourceMap(prev) {
  const map = new Map();
  if (!prev || !Array.isArray(prev.channels)) return map;
  for (const ch of prev.channels) {
    if (!Array.isArray(ch) || !Array.isArray(ch[5])) continue;
    for (const s of ch[5]) {
      if (Array.isArray(s) && typeof s[0] === 'string' && typeof s[1] === 'string') map.set(s[0], s);
    }
  }
  return map;
}
