import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEAD_AFTER_FAILURES,
  REFRESH_SOURCES,
  appendDelta,
  balanceScopes,
  candidateFromEntry,
  checkCandidates,
  formatEntry,
  formatFailureMemory,
  parseFailureMemory,
  planCandidates,
} from '../scripts/lib/refresh.mjs';

const entry = (name, url, extra = {}) => ({
  name,
  url,
  logo: '',
  rawGroup: '',
  tvgId: '',
  tvgCountry: '',
  ...extra,
});

test('refresh source list: unique HTTPS playlists for BD and global', () => {
  const scopes = new Set(REFRESH_SOURCES.map((s) => s.scope));
  assert.deepEqual([...scopes].sort(), ['bd', 'global']);
  assert.equal(new Set(REFRESH_SOURCES.map((s) => s.url)).size, REFRESH_SOURCES.length);
  assert.ok(REFRESH_SOURCES.every((s) => s.url.startsWith('https://')));
  assert.ok(REFRESH_SOURCES.filter((s) => s.scope === 'bd').length >= 10);
  assert.ok(REFRESH_SOURCES.filter((s) => s.scope === 'global').length >= 10);
});

test('candidateFromEntry keeps only safe HTTPS entries and clean metadata', () => {
  const ok = candidateFromEntry(
    entry('Alpha TV (720p)', 'https://a.test/alpha.m3u8', {
      rawGroup: 'News',
      tvgId: 'AlphaTV.bd@SD',
      logo: 'https://a.test/logo.png',
    }),
    { scope: 'bd', source: 'test' }
  );
  assert.equal(ok.name, 'Alpha TV');
  assert.equal(ok.key, 'alpha tv');
  assert.equal(ok.group, 'News');
  assert.equal(ok.country, 'BD');
  assert.equal(ok.tvgId, 'AlphaTV.bd@SD');
  assert.equal(ok.logo, 'https://a.test/logo.png');
  assert.equal(ok.scope, 'bd');

  assert.equal(candidateFromEntry(entry('Beta', 'http://a.test/b.m3u8')), null);
  assert.equal(candidateFromEntry(entry('Beta', 'rtmp://a.test/live')), null);
  assert.equal(candidateFromEntry(entry('Beta', 'https://a.test/b.mpd')), null);
  assert.equal(candidateFromEntry(entry('Beta', 'https://a.test/b.mkv')), null);
  assert.equal(candidateFromEntry(entry('Adult XXX', 'https://a.test/c.m3u8')), null);
  assert.equal(candidateFromEntry(entry('Porn TV', 'https://a.test/c.m3u8', { rawGroup: 'Adult' })), null);
  assert.equal(candidateFromEntry(entry('[NO PUBLIC STREAM]', 'https://a.test/d.m3u8')), null);
  assert.equal(candidateFromEntry(entry('***', 'https://a.test/e.m3u8')), null);

  // Unsafe metadata is dropped or cleaned, never passed through raw.
  const dirty = candidateFromEntry(
    entry('Gamma TV', 'https://a.test/g.m3u8', {
      rawGroup: 'News',
      tvgId: 'bad id with "quotes"',
      logo: 'javascript:alert(1)',
    })
  );
  assert.equal(dirty.tvgId, '');
  assert.equal(dirty.logo, '');
  assert.equal(dirty.group, 'News');
});

test('planCandidates checks BD first, removes duplicates and caps channels', () => {
  const lists = [
    {
      label: 'global',
      scope: 'global',
      entries: [
        entry('Global News', 'https://a.test/g1.m3u8'),
        entry('Global News (Backup)', 'https://a.test/g2.m3u8'),
        entry('Global News (Backup 2)', 'https://a.test/g3.m3u8'),
        entry('Known', 'https://a.test/known.m3u8'),
        entry('Bad', 'http://a.test/bad.m3u8'),
        entry('XXX Porn', 'https://a.test/adult.m3u8'),
      ],
    },
    {
      label: 'bd',
      scope: 'bd',
      entries: [
        entry('BD One', 'https://a.test/bd1.m3u8', { rawGroup: 'News', tvgCountry: 'BD' }),
        entry('BD One (Backup)', 'https://a.test/bd1.m3u8'),
        entry('BD Two', 'https://a.test/bd2.m3u8', { rawGroup: 'News', tvgCountry: 'BD' }),
      ],
    },
  ];
  const out = planCandidates(lists, {
    knownUrls: new Set(['https://a.test/known.m3u8']),
    customCounts: new Map(),
    maxPerChannel: 2,
    channelLimit: 3,
  });
  assert.deepEqual(
    out.map((c) => c.url),
    ['https://a.test/bd1.m3u8', 'https://a.test/bd2.m3u8', 'https://a.test/g1.m3u8', 'https://a.test/g2.m3u8']
  );
  assert.equal(out[0].scope, 'bd');
  assert.equal(out[0].group, 'News');

  // A channel that already has 2 custom links gets only 1 more (limit 3).
  const capped = planCandidates(lists, {
    knownUrls: new Set(['https://a.test/known.m3u8']),
    customCounts: new Map([['global news', 2]]),
    maxPerChannel: 2,
    channelLimit: 3,
  });
  assert.deepEqual(capped.filter((c) => c.key === 'global news').map((c) => c.url), ['https://a.test/g1.m3u8']);

  // A channel at the limit gets nothing.
  const full = planCandidates(lists, {
    knownUrls: new Set(['https://a.test/known.m3u8']),
    customCounts: new Map([['global news', 3]]),
    maxPerChannel: 2,
    channelLimit: 3,
  });
  assert.equal(full.some((c) => c.key === 'global news'), false);
});

test('balanceScopes keeps BD first and gives global a share', () => {
  const bd = [1, 2, 3, 4].map((n) => ({ scope: 'bd', url: `https://a.test/bd${n}.m3u8` }));
  const gl = [1, 2].map((n) => ({ scope: 'global', url: `https://a.test/g${n}.m3u8` }));
  assert.deepEqual(
    balanceScopes([...bd, ...gl], 2).map((c) => c.url),
    [
      'https://a.test/bd1.m3u8',
      'https://a.test/bd2.m3u8',
      'https://a.test/g1.m3u8',
      'https://a.test/bd3.m3u8',
      'https://a.test/bd4.m3u8',
      'https://a.test/g2.m3u8',
    ]
  );
  assert.equal(balanceScopes([...bd, ...gl], 2).length, 6);
});

test('formatEntry and appendDelta append one block and keep old text intact', () => {
  const cand = candidateFromEntry(
    entry('Delta TV', 'https://a.test/d.m3u8', {
      rawGroup: 'Sports',
      tvgCountry: 'BD',
      tvgId: 'DeltaTV.bd@SD',
      logo: 'https://a.test/d.png',
    }),
    { scope: 'bd', source: 'test' }
  );
  const line =
    '#EXTINF:-1 tvg-id="DeltaTV.bd@SD" tvg-logo="https://a.test/d.png" tvg-country="BD" group-title="Sports",Delta TV\n' +
    'https://a.test/d.m3u8';
  assert.equal(formatEntry(cand), line);

  const existing = '#EXTM3U\n#EXTINF:-1,Old\nhttps://a.test/old.m3u8\n';
  const delta = appendDelta(existing, [cand], { date: '2026-12-28' });
  assert.equal(
    delta,
    '\n# Source refresh 2026-12-28: verified live streams from public BD and global playlists (HTTPS + CORS checked).\n' +
      line +
      '\n'
  );
  assert.ok((existing + delta).startsWith(existing));
  assert.equal(appendDelta(existing, [], { date: '2026-12-28' }), '');

  // A file without a trailing newline still gets a clean blank line.
  const noNewline = '#EXTM3U\n#EXTINF:-1,Old\nhttps://a.test/old.m3u8';
  assert.ok(appendDelta(noNewline, [cand], { date: '2026-12-28' }).startsWith('\n\n# Source refresh'));
});

test('checkCandidates accepts only live results and enforces caps and budget', async () => {
  const candidates = [
    { key: 'a', url: 'https://a.test/1.m3u8', scope: 'bd' },
    { key: 'a', url: 'https://a.test/2.m3u8', scope: 'bd' },
    { key: 'a', url: 'https://a.test/3.m3u8', scope: 'bd' },
    { key: 'b', url: 'https://a.test/4.m3u8', scope: 'global' },
    { key: 'c', url: 'https://a.test/5.m3u8', scope: 'global' },
    { key: 'd', url: 'https://a.test/6.m3u8', scope: 'global' },
  ];
  const states = {
    'https://a.test/1.m3u8': 'live',
    'https://a.test/2.m3u8': 'live',
    'https://a.test/3.m3u8': 'live',
    'https://a.test/4.m3u8': 'unverified',
    'https://a.test/5.m3u8': 'incompatible',
    'https://a.test/6.m3u8': 'live',
  };
  const calls = [];
  const check = async (url) => {
    calls.push(url);
    return { state: states[url], failures: 0, checkedAt: 1, note: '' };
  };
  const out = await checkCandidates(candidates, {
    check,
    concurrency: 1,
    maxNew: 3,
    maxPerChannel: 2,
    channelLimit: 3,
    customCounts: new Map([['c', 2]]),
    now: 100,
  });
  // a: two live accepted, third over the per-run cap; b unverified; c at channel
  // limit; d live -> reaches maxNew 3.
  assert.deepEqual(
    out.accepted.map((c) => c.url),
    ['https://a.test/1.m3u8', 'https://a.test/2.m3u8', 'https://a.test/6.m3u8']
  );
  assert.equal(out.checked, 6);
  assert.equal(out.budgetReached, false);
  assert.equal(calls.length, 6);

  // A thrown checker error never crashes the run or accepts a link.
  const boom = await checkCandidates([{ key: 'x', url: 'https://a.test/x.m3u8' }], {
    check: async () => {
      throw new Error('boom');
    },
    concurrency: 1,
    now: 100,
  });
  assert.equal(boom.accepted.length, 0);
  assert.equal(boom.checked, 1);

  // Deadline in the past: no checks start and the run reports the budget hit.
  let started = 0;
  const late = await checkCandidates(candidates, {
    check: async () => {
      started += 1;
      return { state: 'live', failures: 0, checkedAt: 1, note: '' };
    },
    concurrency: 1,
    deadline: Date.now() - 1,
    now: 100,
  });
  assert.equal(started, 0);
  assert.equal(late.accepted.length, 0);
  assert.equal(late.budgetReached, true);
});

test('failure memory remembers dead URLs after 3 hard failures and skips them later', async () => {
  const url = 'https://a.test/dead.m3u8';
  // Hard failures add up across passes; after 3 the URL is dead.
  const prevs = [];
  const check = async (_url, prev) => {
    prevs.push(prev);
    const failures = (prev?.failures || 0) + 1;
    return { state: failures >= DEAD_AFTER_FAILURES ? 'dead' : 'unverified', failures, checkedAt: 1, note: 'http-404' };
  };
  const counts = new Map();
  for (let pass = 1; pass <= DEAD_AFTER_FAILURES; pass += 1) {
    const out = await checkCandidates([{ key: 'a', url, scope: 'bd' }], {
      check,
      failureCounts: counts,
      concurrency: 1,
      now: 100,
    });
    for (const [u, n] of out.failures) {
      if (n <= 0) counts.delete(u);
      else counts.set(u, n);
    }
    if (pass < DEAD_AFTER_FAILURES) {
      assert.deepEqual(out.dead, []);
      assert.equal(counts.get(url), pass);
    } else {
      assert.deepEqual(out.dead, [url]);
      assert.equal(counts.get(url), DEAD_AFTER_FAILURES);
    }
  }
  assert.deepEqual(
    prevs.map((p) => p?.failures ?? 0),
    [0, 1, 2]
  );

  // Serialize, parse, and skip dead URLs when building later candidate lists.
  const text = formatFailureMemory(counts);
  assert.ok(text.startsWith('#') && text.includes(`${url} ${DEAD_AFTER_FAILURES}`));
  const parsed = parseFailureMemory(text);
  assert.equal(parsed.get(url), DEAD_AFTER_FAILURES);
  const dead = new Set([...parsed].filter(([, n]) => n >= DEAD_AFTER_FAILURES).map(([u]) => u));
  const planned = planCandidates(
    [
      {
        label: 'test',
        scope: 'global',
        entries: [entry('Dead One', url), entry('Fresh One', 'https://a.test/fresh.m3u8')],
      },
    ],
    { knownUrls: dead, customCounts: new Map() }
  );
  assert.deepEqual(planned.map((c) => c.url), ['https://a.test/fresh.m3u8']);

  // Live or incompatible links clear their old count; soft failures keep it.
  const cleared = await checkCandidates(
    [
      { key: 'a', url: 'https://a.test/live.m3u8' },
      { key: 'b', url: 'https://a.test/bad.m3u8' },
      { key: 'c', url: 'https://a.test/soft.m3u8' },
    ],
    {
      check: async (u, prev) =>
        u.includes('live')
          ? { state: 'live', failures: 0, checkedAt: 1, note: '' }
          : u.includes('bad')
            ? { state: 'incompatible', failures: 0, checkedAt: 1, note: 'cors' }
            : { state: 'unverified', failures: prev?.failures ?? 0, checkedAt: 1, note: 'timeout' },
      failureCounts: new Map([
        ['https://a.test/live.m3u8', 2],
        ['https://a.test/bad.m3u8', 1],
        ['https://a.test/soft.m3u8', 2],
      ]),
      concurrency: 1,
      now: 100,
    }
  );
  assert.equal(cleared.failures.get('https://a.test/live.m3u8'), 0);
  assert.equal(cleared.failures.get('https://a.test/bad.m3u8'), 0);
  assert.equal(cleared.failures.get('https://a.test/soft.m3u8'), 2);
  assert.deepEqual(cleared.dead, []);

  // Parsing ignores comments and bad lines; formatting sorts URLs and drops zero counts.
  const parsedBad = parseFailureMemory('# c\n\nhttp://insecure.test/x.m3u8 3\nhttps://a.test/ok.m3u8 2\njunk\nhttps://a.test/z.m3u8 9\n');
  assert.deepEqual([...parsedBad], [
    ['https://a.test/ok.m3u8', 2],
    ['https://a.test/z.m3u8', 3],
  ]);
  const formatted = formatFailureMemory(
    new Map([
      ['https://a.test/z.m3u8', 1],
      ['https://a.test/a.m3u8', 3],
      ['https://a.test/gone.m3u8', 0],
    ])
  );
  assert.ok(formatted.indexOf('https://a.test/a.m3u8 3') < formatted.indexOf('https://a.test/z.m3u8 1'));
  assert.equal(formatted.includes('gone'), false);
  assert.equal(formatFailureMemory(new Map()), '');
});
