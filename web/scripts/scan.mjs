#!/usr/bin/env node
// BUG TV catalog + live-status scanner.
//
// Reads the M3U lists in the repository root, groups backup URLs per channel,
// checks every HTTP(S) source (manifest -> variant -> one segment, CORS, HTTPS)
// and writes web/public/status.json. The previous status file is read from the
// live site by the workflow (never committed). No dependencies; Node 20+.
//
// Usage:
//   node scripts/scan.mjs [--prev file] [--legacy file] [--out file]
//                         [--offline] [--limit N] [--concurrency N]
//                         [--timeout ms] [--sub-timeout ms] [--budget sec]
//                         [--origin url] [--quiet]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseM3U } from './lib/m3u.mjs';
import { buildChannels, buildStatusFile, previousSourceMap, scanPriority, sourceTuple } from './lib/catalog.mjs';
import { checkSource, runPool } from './lib/check.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

const CATALOG_LISTS = [
  { label: 'custom', file: 'custom_playlist.m3u' },
  { label: 'active', file: 'FINAL_IPTV_ACTIVE.m3u' },
  { label: 'geo', file: 'FINAL_IPTV_GEO.m3u' },
  { label: 'complete', file: 'FINAL_IPTV_COMPLETE.m3u' },
];
// Lists that only feed the scan priority (their URLs are already in COMPLETE).
const PRIORITY_FILES = ['custom_playlist.m3u', 'FINAL_IPTV_ACTIVE.m3u', 'FINAL_IPTV_GEO.m3u'];

function parseArgs(argv) {
  const args = {
    prev: '',
    legacy: resolve(repoRoot, 'channel_status.json'),
    out: resolve(here, '../public/status.json'),
    offline: false,
    limit: 0,
    concurrency: 160,
    timeout: 6000,
    subTimeout: 5000,
    budget: 0,
    origin: 'https://zaman-topu.is-a.dev',
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case '--prev': args.prev = next(); break;
      case '--legacy': args.legacy = next(); break;
      case '--out': args.out = next(); break;
      case '--offline': args.offline = true; break;
      case '--limit': args.limit = Number(next()) || 0; break;
      case '--concurrency': args.concurrency = Math.max(1, Number(next()) || 160); break;
      case '--timeout': args.timeout = Math.max(500, Number(next()) || 6000); break;
      case '--sub-timeout': args.subTimeout = Math.max(500, Number(next()) || 5000); break;
      case '--budget': args.budget = Math.max(0, Number(next()) || 0); break;
      case '--origin': args.origin = next(); break;
      case '--quiet': args.quiet = true; break;
      case '--help':
      case '-h':
        console.log('See the comment at the top of scripts/scan.mjs for usage.');
        process.exit(0);
        break;
      default:
        console.warn(`scan: unknown argument ${a}`);
    }
  }
  return args;
}

function abs(path) {
  if (!path) return '';
  return isAbsolute(path) ? path : resolve(process.cwd(), path);
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function readJson(path) {
  if (!path || !existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.warn(`scan: could not read JSON ${path}: ${err.message}`);
    return null;
  }
}

const LEGACY = {
  active: { state: 'unverified', failures: 0, note: 'legacy' },
  isp_bdix: { state: 'unverified', failures: 0, note: 'legacy' },
  blocked: { state: 'unverified', failures: 0, note: 'legacy-geo' },
  down: { state: 'dead', failures: 3, note: 'legacy' },
};

function offlineSeed(url, prevEntry, legacyMap) {
  if (prevEntry) {
    return sourceTuple(url, {
      state: prevEntry[1],
      failures: prevEntry[2] || 0,
      checkedAt: prevEntry[3] || 0,
      note: prevEntry[4] || '',
    });
  }
  const legacy = legacyMap[url];
  const mapped = LEGACY[legacy] || { state: 'unverified', failures: 0, note: 'unchecked' };
  return sourceTuple(url, { ...mapped, checkedAt: 0 });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = (...parts) => {
    if (!args.quiet) console.log(...parts);
  };
  const startedAt = Date.now();
  const nowSec = Math.floor(startedAt / 1000);

  // 1. Parse every catalog list.
  const lists = [];
  for (const { label, file } of CATALOG_LISTS) {
    const path = resolve(repoRoot, file);
    const text = readText(path);
    if (!text) {
      log(`scan: list not found or empty: ${file}`);
      continue;
    }
    const entries = parseM3U(text);
    lists.push({ label, entries });
    log(`scan: ${file}: ${entries.length} entries`);
  }
  const channels = buildChannels(lists);
  if (channels.length === 0) {
    console.error('scan: no channels found in the catalog lists');
    process.exit(1);
  }

  // Priority set: URLs that the repository lists as active/geo/custom.
  const priorityUrls = new Set();
  for (const file of PRIORITY_FILES) {
    for (const entry of parseM3U(readText(resolve(repoRoot, file)))) priorityUrls.add(entry.url);
  }

  const prevJson = readJson(abs(args.prev));
  const prevMap = previousSourceMap(prevJson);
  const legacyJson = readJson(abs(args.legacy)) || {};
  const legacyMap = legacyJson && typeof legacyJson === 'object' ? legacyJson : {};
  log(`scan: ${channels.length} channels, ${channels.reduce((n, c) => n + c.urls.length, 0)} sources, ${prevMap.size} previous states`);

  // 2. Tasks: every unique source, ordered live-priority -> catalog lists -> the rest.
  // Within a priority, sources that were checked longest ago go first, so short
  // (budgeted) runs rotate through the whole catalog instead of re-checking the
  // same head every time.
  const tasks = [];
  channels.forEach((ch, chIndex) => {
    ch.urls.forEach((url, urlIndex) => {
      const prevEntry = prevMap.get(url) || null;
      tasks.push({ url, chIndex, urlIndex, prevEntry, priority: scanPriority(url, prevEntry, priorityUrls) });
    });
  });
  const lastChecked = (task) => (task.prevEntry ? task.prevEntry[3] || 0 : 0);
  tasks.sort((a, b) => a.priority - b.priority || lastChecked(a) - lastChecked(b));

  const resultsByChannel = new Map(channels.map((ch) => [ch.id, Array.from({ length: ch.urls.length })]));

  if (args.offline) {
    for (const task of tasks) {
      resultsByChannel.get(channels[task.chIndex].id)[task.urlIndex] = offlineSeed(task.url, task.prevEntry, legacyMap);
    }
  } else {
    const toCheck = args.limit > 0 ? tasks.slice(0, args.limit) : tasks;
    const carried = tasks.slice(toCheck.length);
    const deadline = args.budget > 0 ? startedAt + args.budget * 1000 : Infinity;
    let done = 0;
    let lastLog = 0;

    const completed = await runPool(
      toCheck,
      args.concurrency,
      async (task) => {
        const prev = task.prevEntry
          ? { state: task.prevEntry[1], failures: task.prevEntry[2] || 0, checkedAt: task.prevEntry[3] || 0, note: task.prevEntry[4] || '' }
          : null;
        let res;
        try {
          res = await checkSource(task.url, prev, {
            origin: args.origin,
            timeoutMs: args.timeout,
            subTimeoutMs: args.subTimeout,
            httpsOnly: true,
            now: nowSec,
          });
        } catch (err) {
          res = { state: 'unverified', failures: prev ? prev.failures : 0, checkedAt: nowSec, note: 'error' };
          if (!args.quiet) console.warn(`scan: unexpected error for ${task.url.slice(0, 80)}: ${err.message}`);
        }
        resultsByChannel.get(channels[task.chIndex].id)[task.urlIndex] = sourceTuple(task.url, res);
        done += 1;
        if (!args.quiet && done - lastLog >= 250) {
          lastLog = done;
          log(`scan: ${done}/${toCheck.length} checked in ${((Date.now() - startedAt) / 1000).toFixed(0)}s`);
        }
      },
      deadline
    );

    // Sources that were not reached (deadline hit or --limit): keep the previous state.
    for (const task of toCheck.slice(completed).concat(carried)) {
      resultsByChannel.get(channels[task.chIndex].id)[task.urlIndex] = offlineSeed(task.url, task.prevEntry, {});
    }
    if (completed < toCheck.length) {
      log(`scan: time budget reached after ${completed}/${toCheck.length}; ${toCheck.length - completed + carried.length} sources kept their previous state`);
    }
  }

  // 3. Write status.json.
  const finishedAt = new Date();
  const file = buildStatusFile(channels, resultsByChannel, {
    checkedAt: finishedAt.toISOString(),
    scannedAt: new Date(startedAt).toISOString(),
    origin: args.origin,
  });
  const outPath = abs(args.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(file));
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  log(`scan: wrote ${outPath} (${(JSON.stringify(file).length / 1024 / 1024).toFixed(2)} MB) in ${seconds}s`);
  console.log(
    JSON.stringify({
      mode: args.offline ? 'offline' : 'online',
      seconds: Number(seconds),
      summary: file.summary,
    })
  );
}

main().catch((err) => {
  console.error('scan: fatal', err);
  process.exit(1);
});
