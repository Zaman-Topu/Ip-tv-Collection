// M3U parsing and channel-name normalisation. Pure functions, no I/O.

const QUALITY_TAG =
  /[([{]\s*(?:geo|geo[- ]?blocked|backup|alt(?:ernate)?|mirror|source\s*\d+|hd|fhd|uhd|sd|hq|lq|4k|8k|\d{3,4}p)(?:\s*\d+)?\s*[)\]}]/gi;

/**
 * Split an #EXTINF line into attributes and the display name.
 * The display name starts after the first comma that is outside double quotes.
 */
export function parseExtinf(line) {
  let inQuotes = false;
  let comma = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) {
      comma = i;
      break;
    }
  }
  const head = comma === -1 ? line : line.slice(0, comma);
  const name = comma === -1 ? '' : line.slice(comma + 1).trim();
  const attrs = {};
  const re = /([A-Za-z0-9_-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(head)) !== null) attrs[m[1].toLowerCase()] = m[2].trim();
  return { name, attrs };
}

/** Parse M3U text into entries. Bad entries are skipped, never thrown. */
export function parseM3U(text) {
  const entries = [];
  let pending = null;
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      pending = parseExtinf(line);
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!pending) continue;
    entries.push({
      name: pending.name || pending.attrs['tvg-name'] || 'Unnamed',
      url: line,
      logo: pending.attrs['tvg-logo'] || '',
      rawGroup: pending.attrs['group-title'] || '',
      tvgId: pending.attrs['tvg-id'] || '',
      tvgCountry: pending.attrs['tvg-country'] || '',
    });
    pending = null;
  }
  return entries;
}

/** Remove quality / geo / backup tags from a display name. */
export function cleanName(name) {
  return String(name || '')
    .replace(QUALITY_TAG, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalised key used to group backup URLs of the same channel. */
export function channelKey(name) {
  const key = cleanName(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u0980-\u09FF\u0600-\u06FF]+/g, ' ')
    .trim();
  return key;
}

const COUNTRY_BAD = new Set(['', 'undefined', 'unknown', 'int', 'xx', '001', 'eu', 'un']);

/** Two-letter country code from tvg-country or the .xx suffix of tvg-id. */
export function countryFrom(tvgCountry, tvgId) {
  const direct = String(tvgCountry || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(direct) && !COUNTRY_BAD.has(direct.toLowerCase())) return direct;
  const m = /\.([A-Za-z]{2})(?:@|$)/.exec(String(tvgId || ''));
  if (m) {
    const code = m[1].toUpperCase();
    if (!COUNTRY_BAD.has(code.toLowerCase())) return code;
  }
  return '';
}
