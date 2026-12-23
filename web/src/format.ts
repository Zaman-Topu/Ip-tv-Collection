// Formatting and label helpers (Intl based, no hardcoded date formats).

import type { SourceState } from './types';

export const CATEGORY_ORDER = [
  'News',
  'Sports',
  'Entertainment',
  'Movies',
  'Series',
  'Kids',
  'Music',
  'Documentary',
  'Religious',
  'Lifestyle',
  'Learning',
  'General',
  'Other',
];

export const STATE_LABEL: Record<SourceState, string> = {
  live: 'Live',
  unverified: 'Unverified',
  incompatible: 'Unsupported',
  dead: 'Dead',
};

export const STATE_RANK: Record<SourceState, number> = {
  live: 0,
  unverified: 1,
  incompatible: 2,
  dead: 3,
};

export const numberFormat = new Intl.NumberFormat('en');

/** Lowercase, accent-free text for search matching. */
export function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function monogram(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

let regionNames: Intl.DisplayNames | null | undefined;
export function countryName(code: string): string {
  if (!code) return '';
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
    } catch {
      regionNames = null;
    }
  }
  try {
    const name = regionNames?.of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}

export interface CheckedText {
  /** e.g. "23 Dec, 15:30" */
  stamp: string;
  /** e.g. "12 min ago" */
  relative: string;
  /** full stamp for the title attribute */
  full: string;
}

let stampFormat: Intl.DateTimeFormat | undefined;
let fullFormat: Intl.DateTimeFormat | undefined;
let relativeFormat: Intl.RelativeTimeFormat | undefined;

export function formatChecked(iso: string, now = Date.now()): CheckedText {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { stamp: 'unknown', relative: 'unknown', full: 'unknown' };
  stampFormat ??= new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  fullFormat ??= new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  relativeFormat ??= new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

  const diffSec = Math.round((date.getTime() - now) / 1000);
  const abs = Math.abs(diffSec);
  let relative: string;
  if (abs < 60) relative = relativeFormat.format(Math.round(diffSec / 60), 'minute');
  else if (abs < 3600) relative = relativeFormat.format(Math.round(diffSec / 60), 'minute');
  else if (abs < 86400) relative = relativeFormat.format(Math.round(diffSec / 3600), 'hour');
  else relative = relativeFormat.format(Math.round(diffSec / 86400), 'day');

  return { stamp: stampFormat.format(date), relative, full: fullFormat.format(date) };
}

/** Human wording for a source note code from the scanner. */
export function noteLabel(note: string): string {
  if (!note) return 'Ready to play';
  const fixed: Record<string, string> = {
    http: 'HTTP stream (blocked on an HTTPS page)',
    scheme: 'Protocol not supported by browsers',
    dash: 'DASH stream (browsers need HLS)',
    format: 'Video format not supported here',
    encrypted: 'Encrypted / DRM stream',
    cors: 'The stream server blocks other sites (no CORS)',
    'cors-variant': 'The stream server blocks other sites (no CORS)',
    'cors-segment': 'The video parts block other sites (no CORS)',
    timeout: 'Timed out from the checker network',
    network: 'Network error from the checker',
    tls: 'Certificate error',
    invalid: 'Not a playable stream',
    html: 'Returned a web page, not a stream',
    direct: 'Direct video file',
    'aes-128': 'AES-128 encrypted HLS',
    legacy: 'Old status check',
    'legacy-geo': 'Old status check (geo)',
    'unchecked': 'Not checked yet',
    'no-segment': 'Playlist has no video parts',
  };
  if (fixed[note]) return fixed[note];
  if (/^segment-(http-)?\d+$/.test(note)) return `Video part failed (${note.replace('segment-', '')})`;
  if (/^(http-)?\d{3}$/.test(note)) return `Stream server answered ${note.replace('http-', '')}`;
  if (note === '5xx' || note === 'segment-5xx') return 'Stream server error';
  if (note.startsWith('variant-')) return 'Stream variant failed';
  return note;
}
