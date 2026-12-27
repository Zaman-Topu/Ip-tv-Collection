#!/usr/bin/env node
// Weekly source refresh: fetch public BD/global M3U playlists, test every new
// HTTPS link with the project checker, and append only verified live streams
// (manifest + variant + segment + CORS) to custom_playlist.m3u.
//
// Usage:
//   node scripts/refresh-sources.mjs [--custom file] [--concurrency N]
//     [--timeout ms] [--sub-timeout ms] [--budget sec] [--max-new N]
//     [--max-per-channel N] [--channel-limit N] [--origin url]
//     [--dead-file file] [--dry-run] [--quiet]

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseM3U, channelKey } from './lib/m3u.mjs';
import { runPool } from './lib/check.mjs';
import {
  REFRESH_DEFAULTS,
  REFRESH_SOURCES,
  REPO_LISTS,
  DEAD_AFTER_FAILURES,
  appendDelta,
  balanceScopes,
  checkCandidates,
  fetchSource,
  formatFailureMemory,
  parseFailureMemory,
  planCandidates,
} from './lib/refresh.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

function parseArgs(argv) {
  const args = {
    custom: resolve(repoRoot, 'custom_playlist.m3u'),
    concurrency: REFRESH_DEFAULTS.concurrency,
    timeout: REFRESH_DEFAULTS.timeoutMs,
    subTimeout: REFRESH_DEFAULTS.subTimeoutMs,
    budget: REFRESH_DEFAULTS.budget,
    maxNew: REFRESH_DEFAULTS.maxNew,
    maxPerChannel: REFRESH_DEFAULTS.maxPerChannel,
    channelLimit: REFRESH_DEFAULTS.channelLimit,
    origin: REFRESH_DEFAULTS.origin,
    deadFile: resolve(repoRoot, 'refresh_dead_urls.txt'),
    dryRun: false,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case '--custom': {
        const value = next();
        args.custom = isAbsolute(value) ? value : resolve(process.cwd(), value);
        break;
      }
      case '--concurrency':
        args.concurrency = Math.max(1, Number(next()) || REFRESH_DEFAULTS.concurrency);
        break;
      case '--timeout':
        args.timeout = Math.max(500, Number(next()) || REFRESH_DEFAULTS.timeoutMs);
        break;
      case '--sub-timeout':
        args.subTimeout = Math.max(500, Number(next()) || REFRESH_DEFAULTS.subTimeoutMs);
        break;
      case '--budget':
        args.budget = Math.max(0, Number(next()) || 0);
        break;
      case '--max-new':
        args.maxNew = Math.max(1, Number(next()) || REFRESH_DEFAULTS.maxNew);
        break;
      case '--max-per-channel':
        args.maxPerChannel = Math.max(1, Number(next()) || REFRESH_DEFAULTS.maxPerChannel);
        break;
      case '--channel-limit':
        args.channelLimit = Math.max(1, Number(next()) || REFRESH_DEFAULTS.channelLimit);
        break;
      case '--origin':
        args.origin = next();
        break;
      case '--dead-file': {
        const value = next();
        args.deadFile = isAbsolute(value) ? value : resolve(process.cwd(), value);
        break;
      }
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--quiet':
        args.quiet = true;
        break;
      case '--help':
      case '-h':
        console.log('See the comment at the top of scripts/refresh-sources.mjs for usage.');
        process.exit(0);
        break;
      default:
        console.warn(`refresh: unknown argument ${a}`);
    }
  }
  return args;
}

/** Known URLs and custom-playlist channel counts from every catalog list. */
function loadExisting(customPath) {
  const knownUrls = new Set();
  const customCounts = new Map();
  let existingCustom = '';
  const files = [customPath, ...REPO_LISTS.slice(1).map((file) => resolve(repoRoot, file))];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    if (i === 0) existingCustom = text;
    for (const entry of parseM3U(text)) {
      knownUrls.add(entry.url);
      if (i === 0) {
        const key = channelKey(entry.name);
        if (key) customCounts.set(key, (customCounts.get(key) || 0) + 1);
      }
    }
  }
  return { knownUrls, customCounts, existingCustom };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = (...parts) => {
    if (!args.quiet) console.log(...parts);
  };
  const startedAt = Date.now();
  const existing = loadExisting(args.custom);
  // URLs found dead in earlier passes are not tested again. The same file keeps
  // the failure count (1-2) of links that only failed once or twice so far.
  const deadText = existsSync(args.deadFile) ? readFileSync(args.deadFile, 'utf8') : '';
  const failureCounts = parseFailureMemory(deadText);
  const deadUrls = [...failureCounts].filter(([, n]) => n >= DEAD_AFTER_FAILURES).map(([url]) => url);
  for (const url of deadUrls) existing.knownUrls.add(url);
  log(
    `refresh: ${existing.knownUrls.size} known URLs (${deadUrls.length} remembered dead), ` +
      `${existing.customCounts.size} channels in custom_playlist.m3u`
  );

  // Fetch every public playlist; one dead source never stops the run.
  const lists = Array.from({ length: REFRESH_SOURCES.length }, () => null);
  let failed = 0;
  await runPool(REFRESH_SOURCES, 8, async (source, index) => {
    try {
      lists[index] = await fetchSource(source);
    } catch (err) {
      failed += 1;
      log(`refresh: source skipped (${source.label}): ${err.message}`);
    }
  });
  const okLists = lists.filter(Boolean);

  const planned = planCandidates(okLists, {
    knownUrls: existing.knownUrls,
    customCounts: existing.customCounts,
    maxPerChannel: args.maxPerChannel,
    channelLimit: args.channelLimit,
  });
  const candidates = balanceScopes(planned);
  const plannedBd = planned.filter((c) => c.scope === 'bd').length;
  log(
    `refresh: ${okLists.length}/${REFRESH_SOURCES.length} playlists fetched (${failed} failed), ` +
      `${candidates.length} new HTTPS candidates (${plannedBd} BD, ${candidates.length - plannedBd} global)`
  );

  const deadline = args.budget > 0 ? startedAt + args.budget * 1000 : Infinity;
  let lastLog = 0;
  const outcome = await checkCandidates(candidates, {
    concurrency: args.concurrency,
    timeoutMs: args.timeout,
    subTimeoutMs: args.subTimeout,
    deadline,
    maxNew: args.maxNew,
    maxPerChannel: args.maxPerChannel,
    channelLimit: args.channelLimit,
    customCounts: existing.customCounts,
    failureCounts,
    origin: args.origin,
    onProgress: ({ done, live, total }) => {
      if (done - lastLog >= 100) {
        lastLog = done;
        log(
          `refresh: checked ${done}/${total}, live accepted ${live} in ${((Date.now() - startedAt) / 1000).toFixed(0)}s`
        );
      }
    },
  });

  let appended = 0;
  if (outcome.accepted.length > 0 && !args.dryRun) {
    const delta = appendDelta(existing.existingCustom, outcome.accepted);
    if (delta) {
      appendFileSync(args.custom, delta);
      appended = outcome.accepted.length;
    }
  }

  const deadBefore = new Set(deadUrls);
  if (!args.dryRun && outcome.failures.size > 0) {
    const beforeText = formatFailureMemory(failureCounts);
    for (const [url, n] of outcome.failures) {
      if (n <= 0) failureCounts.delete(url);
      else failureCounts.set(url, Math.min(DEAD_AFTER_FAILURES, n));
    }
    const afterText = formatFailureMemory(failureCounts);
    if (afterText !== beforeText) writeFileSync(args.deadFile, afterText);
  }
  const deadNow = [...failureCounts].filter(([, n]) => n >= DEAD_AFTER_FAILURES).map(([url]) => url);
  const deadAdded = deadNow.filter((url) => !deadBefore.has(url)).length;
  if (!args.dryRun && deadAdded > 0) {
    log(`refresh: remembered ${deadAdded} new dead URLs in ${args.deadFile} (${deadNow.length} total)`);
  }

  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (appended > 0) {
    log(`refresh: appended ${appended} verified live streams to ${args.custom}`);
  } else if (outcome.accepted.length > 0) {
    log(`refresh: dry run: ${outcome.accepted.length} verified live streams would be appended`);
  } else {
    log('refresh: no new verified live streams found');
  }
  const byScope = { bd: 0, global: 0 };
  for (const cand of outcome.accepted) byScope[cand.scope] += 1;
  console.log(
    JSON.stringify({
      mode: 'refresh',
      seconds: Number(seconds),
      sources: { ok: okLists.length, failed },
      candidates: candidates.length,
      checked: outcome.checked,
      live: outcome.accepted.length,
      appended,
      dead: outcome.dead.length,
      deadAdded,
      deadRemembered: deadNow.length,
      dryRun: args.dryRun,
      budgetReached: outcome.budgetReached,
      byScope,
    })
  );
}

main().catch((err) => {
  console.error('refresh: fatal', err);
  process.exit(1);
});
