#!/usr/bin/env node
// Split the generated status.json (full catalog + sources) into files the site loads:
//   catalog.json            channel index for the grid (no URLs)
//   logos/<0-3>.json        logo URLs per id bucket (loaded lazily after first paint)
//   streams/<0-f>.json      source lists per first id hex digit (loaded on play)
// status.json itself stays in public/ so the next workflow run can read the previous
// state from the live site; the page never fetches it.
//
// Usage: node scripts/split-status.mjs [--in public/status.json] [--out-dir public]

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = { in: resolve(here, '../public/status.json'), outDir: resolve(here, '../public') };
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i] === '--in') args.in = resolve(process.cwd(), process.argv[++i]);
  else if (process.argv[i] === '--out-dir') args.outDir = resolve(process.cwd(), process.argv[++i]);
}

const RANK = { live: 0, unverified: 1, incompatible: 2, dead: 3 };

function fail(msg) {
  console.error(`split: ${msg}`);
  process.exit(1);
}

if (!existsSync(args.in)) fail(`missing ${args.in}. Run scripts/scan.mjs first.`);
let full;
try {
  full = JSON.parse(readFileSync(args.in, 'utf8'));
} catch (err) {
  fail(`cannot parse ${args.in}: ${err.message}`);
}
if (!Array.isArray(full.channels) || full.channels.length === 0) fail('status file has no channels');

const catalogChannels = [];
const streams = new Map();
const logos = new Map();

for (const ch of full.channels) {
  if (!Array.isArray(ch) || ch.length < 6 || !Array.isArray(ch[5]) || ch[5].length === 0) continue;
  const [id, name, group, country, logo, sources] = ch;
  if (typeof id !== 'string' || !/^[0-9a-f]{12}$/.test(id)) continue;
  let best = 'dead';
  let bestRank = 9;
  for (const s of sources) {
    const rank = RANK[s[1]] ?? 9;
    if (rank < bestRank) {
      bestRank = rank;
      best = s[1];
    }
  }
  catalogChannels.push([id, String(name || '').slice(0, 80), group || 'General', country || '', best, sources.length]);

  const streamKey = id[0];
  if (!streams.has(streamKey)) streams.set(streamKey, {});
  streams.get(streamKey)[id] = sources;

  if (typeof logo === 'string' && /^https:\/\//i.test(logo) && logo.length <= 300) {
    const bucket = String(Math.floor(parseInt(id[0], 16) / 4));
    if (!logos.has(bucket)) logos.set(bucket, {});
    logos.get(bucket)[id] = logo;
  }
}

const catalog = {
  version: full.version || 2,
  checkedAt: full.checkedAt || '',
  scannedAt: full.scannedAt || '',
  origin: full.origin || '',
  summary: full.summary || {},
  channels: catalogChannels,
};

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const text = JSON.stringify(value);
  writeFileSync(path, text);
  return text.length;
}

for (const sub of ['streams', 'logos']) {
  const dir = join(args.outDir, sub);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) if (f.endsWith('.json')) rmSync(join(dir, f));
  }
}

let streamsBytes = 0;
for (const key of [...streams.keys()].sort()) {
  streamsBytes += writeJson(join(args.outDir, 'streams', `${key}.json`), {
    version: catalog.version,
    checkedAt: catalog.checkedAt,
    streams: streams.get(key),
  });
}
let logosBytes = 0;
for (const key of [...logos.keys()].sort()) {
  logosBytes += writeJson(join(args.outDir, 'logos', `${key}.json`), {
    version: catalog.version,
    logos: logos.get(key),
  });
}
const catalogBytes = writeJson(join(args.outDir, 'catalog.json'), catalog);

console.log(
  JSON.stringify({
    channels: catalogChannels.length,
    streams: [...streams.values()].reduce((n, shard) => n + Object.keys(shard).length, 0),
    streamShards: streams.size,
    logoBuckets: logos.size,
    catalogKB: Math.round(catalogBytes / 1024),
    streamsKB: Math.round(streamsBytes / 1024),
    logosKB: Math.round(logosBytes / 1024),
  })
);
