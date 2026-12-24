import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { parseM3U, parseExtinf, channelKey, cleanName, countryFrom } from '../scripts/lib/m3u.mjs';
import { canonicalGroup, CATEGORY_ORDER } from '../scripts/lib/categories.mjs';
import { buildChannels, buildStatusFile, previousSourceMap, scanPriority, sortSources, sourceTuple } from '../scripts/lib/catalog.mjs';
import { checkSource, corsAllows, firstSegment, pickVariant, runPool, staticNote } from '../scripts/lib/check.mjs';

// ---------- parser / normalisation ----------

test('parseExtinf keeps commas inside quotes and names with commas', () => {
  const { name, attrs } = parseExtinf(
    '#EXTINF:-1 tvg-id="x.bd@SD" tvg-logo="https://a.test/b.png" group-title="News, Local",Channel "One", (720p)'
  );
  assert.equal(attrs['tvg-id'], 'x.bd@SD');
  assert.equal(attrs['group-title'], 'News, Local');
  assert.equal(name, 'Channel "One", (720p)');
});

test('parseM3U reads entries, skips comments and dangling extinf', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="a.in@SD" group-title="News",A News (720p)',
    'https://a.test/a.m3u8',
    '#EXTINF:-1 group-title="Sports",B Sports',
    '#EXTVLCOPT:http-user-agent=x',
    'https://a.test/b.m3u8',
    '#EXTINF:-1,No URL',
  ].join('\n');
  const entries = parseM3U(text);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map((e) => e.name), ['A News (720p)', 'B Sports']);
  assert.equal(entries[0].rawGroup, 'News');
  assert.equal(entries[1].url, 'https://a.test/b.m3u8');
});

test('channelKey groups quality/geo/backup variants', () => {
  assert.equal(channelKey('Aamar Bangla (720p)'), 'aamar bangla');
  assert.equal(channelKey('Aamar Bangla (Geo)'), 'aamar bangla');
  assert.equal(channelKey('Aamar  Bangla [Backup 2]'), 'aamar bangla');
  assert.equal(channelKey('Café TV (1080p)'), 'cafe tv');
  assert.notEqual(channelKey('ATN Bangla'), channelKey('ATN News'));
  assert.equal(cleanName('Star Jalsha (1080p)'), 'Star Jalsha');
});

test('countryFrom reads tvg-country then tvg-id suffix', () => {
  assert.equal(countryFrom('', 'SomoyTV.bd@SD'), 'BD');
  assert.equal(countryFrom('in', 'x@SD'), 'IN');
  assert.equal(countryFrom('', 'undefined@SD'), '');
  assert.equal(countryFrom('', ''), '');
});

test('canonicalGroup maps raw groups to known categories', () => {
  const cases = {
    News: ['News', 'INDIA | NEWS', 'Noticias', 'খবর'],
    Sports: ['Sports', 'Deportes', 'INDIA | SPORTS'],
    Movies: ['Movies', 'Películas', 'VOD Italy', 'Drive 3 (Movie)'],
    Series: ['Series', 'Novelas', 'Serien-Marathon'],
    Kids: ['Kids', 'Animation;Kids', 'Cartoon'],
    Music: ['Music', 'Música', 'FM Radio'],
    Documentary: ['Documentary', 'Dokus + Wissen', 'True Crime'],
    Religious: ['Religious', 'Islamic', 'Quran'],
    Lifestyle: ['Lifestyle', 'Cooking', 'Travel'],
    Learning: ['Education', 'Legislative', 'Business'],
    Entertainment: ['Entertainment', 'Comedy', 'Reality', 'Retro'],
    General: ['General', 'Undefined', '', 'Italy', 'India', 'ShamimHossainOfficial'],
  };
  for (const [expected, raws] of Object.entries(cases)) {
    for (const raw of raws) assert.equal(canonicalGroup(raw), expected, `raw="${raw}"`);
  }
  for (const raw of Object.values(cases).flat()) assert.ok(CATEGORY_ORDER.includes(canonicalGroup(raw)));
});

// ---------- catalog ----------

function entry(name, url, extra = {}) {
  return { name, url, logo: '', rawGroup: '', tvgId: '', tvgCountry: '', ...extra };
}

test('buildChannels groups backups across lists and keeps every URL once', () => {
  const channels = buildChannels([
    {
      label: 'custom',
      entries: [
        entry('Alpha TV (720p)', 'https://a.test/alpha-custom.m3u8', { rawGroup: 'News', tvgId: 'alpha.bd@SD', logo: 'https://a.test/logo.png' }),
      ],
    },
    {
      label: 'complete',
      entries: [
        entry('Alpha TV', 'https://a.test/alpha-custom.m3u8', { rawGroup: 'News' }),
        entry('Alpha TV (Geo)', 'https://a.test/alpha-backup.m3u8', { rawGroup: 'General' }),
        entry('Beta TV', 'https://a.test/beta.m3u8', { rawGroup: 'Sports' }),
        entry('Beta TV', 'https://a.test/beta.m3u8', { rawGroup: 'Sports' }),
        entry('Gamma', 'not a url', { rawGroup: 'Music' }),
      ],
    },
  ]);
  assert.equal(channels.length, 2);
  const alpha = channels.find((c) => c.name === 'Alpha TV');
  assert.deepEqual(alpha.urls, ['https://a.test/alpha-custom.m3u8', 'https://a.test/alpha-backup.m3u8']);
  assert.equal(alpha.group, 'News');
  assert.equal(alpha.country, 'BD');
  assert.equal(alpha.logo, 'https://a.test/logo.png');
  assert.match(alpha.id, /^[0-9a-f]{12}$/);
  const beta = channels.find((c) => c.name === 'Beta TV');
  assert.equal(beta.urls.length, 1);
  assert.equal(beta.group, 'Sports');
});

test('status file sorts sources live first and keeps dead ones', () => {
  const channels = buildChannels([
    {
      label: 'complete',
      entries: [
        entry('One', 'https://a.test/1-dead.m3u8'),
        entry('One', 'https://a.test/1-live.m3u8'),
        entry('Two', 'https://a.test/2-incompat.m3u8'),
      ],
    },
  ]);
  const one = channels.find((c) => c.name === 'One');
  const two = channels.find((c) => c.name === 'Two');
  const byChannel = new Map([
    [
      one.id,
      [
        sourceTuple('https://a.test/1-dead.m3u8', { state: 'dead', failures: 3, checkedAt: 100, note: '404' }),
        sourceTuple('https://a.test/1-live.m3u8', { state: 'live', failures: 0, checkedAt: 100, note: '' }),
      ],
    ],
    [two.id, [sourceTuple('https://a.test/2-incompat.m3u8', { state: 'incompatible', failures: 0, checkedAt: 100, note: 'http' })]],
  ]);
  const file = buildStatusFile(channels, byChannel, { checkedAt: '2026-12-23T00:00:00.000Z' });
  assert.equal(file.version, 2);
  assert.equal(file.summary.channels, 2);
  assert.equal(file.summary.sources, 3);
  assert.equal(file.summary.live, 1);
  assert.equal(file.summary.dead, 1);
  assert.equal(file.summary.incompatible, 1);
  const oneOut = file.channels.find((c) => c[1] === 'One');
  assert.deepEqual(oneOut[5].map((s) => s[1]), ['live', 'dead']);
  oneOut[5].forEach((s) => assert.equal(s[0].startsWith('https://'), true));
  // Round trip through the previous map.
  const prev = previousSourceMap(JSON.parse(JSON.stringify(file)));
  assert.equal(prev.size, 3);
  assert.equal(prev.get('https://a.test/1-dead.m3u8')[1], 'dead');
  assert.equal(previousSourceMap(null).size, 0);
  assert.equal(sortSources([[ 'u', 'dead', 3 ], ['v', 'live', 0 ]])[0][1], 'live');
});

// ---------- network checks against a local fixture server ----------

const CORS = { 'access-control-allow-origin': '*' };
let server;
let base;
let sockets = new Set();

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const m3u8 = (body, headers = CORS) => {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', ...headers });
      res.end(body);
    };
    if (p === '/live/master.m3u8') {
      return m3u8(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhigh/index.m3u8\n'
      );
    }
    if (p === '/live/low/index.m3u8') {
      return m3u8('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:6,\nseg1.ts\n#EXTINF:6,\nseg2.ts\n');
    }
    if (p.startsWith('/live/') && p.endsWith('.ts')) {
      res.writeHead(200, { 'content-type': 'video/mp2t', ...CORS });
      return res.end(Buffer.alloc(300, 0x47));
    }
    if (p === '/nocors.m3u8') {
      return m3u8('#EXTM3U\n#EXTINF:6,\n/nocors-seg.ts\n', {});
    }
    if (p === '/nocors-seg.ts') {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.alloc(200, 0x47));
    }
    if (p === '/cors-seg.m3u8') {
      return m3u8('#EXTM3U\n#EXTINF:6,\n/cors-seg.ts\n');
    }
    if (p === '/cors-seg.ts') {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.alloc(200, 0x47));
    }
    if (p === '/aes.m3u8') {
      return m3u8('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:6,\n/live/seg1.ts\n');
    }
    if (p === '/drm.m3u8') {
      return m3u8('#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n#EXT-X-STREAM-INF:BANDWIDTH=100\n/live/low/index.m3u8\n');
    }
    if (p === '/forbidden.m3u8') {
      res.writeHead(403, CORS);
      return res.end('no');
    }
    if (p === '/oops.m3u8') {
      res.writeHead(502, CORS);
      return res.end('bad gateway');
    }
    if (p === '/slow.m3u8') {
      sockets.add(res);
      return; // never answer
    }
    if (p === '/html.m3u8') {
      res.writeHead(200, { 'content-type': 'text/html', ...CORS });
      return res.end('<!doctype html><title>Login</title>');
    }
    if (p === '/rawts/playlist.m3u8') {
      res.writeHead(200, { 'content-type': 'video/mp2t', ...CORS });
      return res.end(Buffer.alloc(400, 0x47));
    }
    if (p === '/video.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(Buffer.alloc(2048, 0));
    }
    if (p.endsWith('.mpd')) {
      res.writeHead(200, CORS);
      return res.end('<MPD/>');
    }
    res.writeHead(404, CORS);
    res.end('missing');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  for (const res of sockets) res.destroy();
  await new Promise((resolve) => server.close(resolve));
});

const OPTS = { httpsOnly: false, origin: 'https://zaman-topu.github.io', timeoutMs: 900, subTimeoutMs: 900, now: 1700000000 };

test('pure helpers: CORS, variant pick, first segment', () => {
  assert.equal(corsAllows({ headers: new Headers({ 'access-control-allow-origin': '*' }) }, 'https://x.test'), true);
  assert.equal(corsAllows({ headers: new Headers({ 'access-control-allow-origin': 'https://x.test' }) }, 'https://x.test'), true);
  assert.equal(corsAllows({ headers: new Headers({}) }, 'https://x.test'), false);
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=90000\nsmall.m3u8\n';
  assert.equal(pickVariant(master, 'https://a.test/x/master.m3u8'), 'https://a.test/x/small.m3u8');
  const media = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nseg.ts\n';
  assert.equal(firstSegment(media, 'https://a.test/x/m.m3u8'), 'https://a.test/x/seg.ts');
  assert.equal(firstSegment('#EXTM3U\n#EXT-X-ENDLIST\n', 'https://a.test/'), null);
});

test('scanPriority checks new custom links early and rotates old states', () => {
  const active = new Set(['https://a.test/new.m3u8', 'https://a.test/was-unverified.m3u8']);
  assert.equal(scanPriority('https://a.test/live.m3u8', ['u', 'live', 0, 10, ''], active), 0);
  assert.equal(scanPriority('https://a.test/new.m3u8', null, active), 0);
  assert.equal(scanPriority('https://a.test/was-unverified.m3u8', ['u', 'unverified', 0, 10, ''], active), 1);
  assert.equal(scanPriority('https://a.test/other.m3u8', null, active), 2);
});

test('unchecked browser-blocked links are incompatible, not unverified', () => {
  assert.equal(staticNote('http://a.test/live.m3u8'), 'http');
  assert.equal(staticNote('HTTP://a.test/live.m3u8'), 'http');
  assert.equal(staticNote('rtmp://a.test/live'), 'scheme');
  assert.equal(staticNote('https://a.test/live.mpd'), 'dash');
  assert.equal(staticNote('https://a.test/movie.mkv'), 'format');
  assert.equal(staticNote('https://a.test/live.m3u8'), '');
  assert.equal(staticNote('https://a.test/video.mp4'), '');
  assert.equal(staticNote('not a url'), '');
  // An unchecked http link seeded from an old status never stays "unverified".
  const tuple = sourceTuple('http://a.test/old.m3u8', { state: 'unverified', failures: 0, checkedAt: 0, note: 'unchecked' });
  assert.deepEqual(tuple, ['http://a.test/old.m3u8', 'incompatible', 0, 0, 'http']);
});

test('live HLS with CORS (master -> variant -> segment) is live', async () => {
  const res = await checkSource(`${base}/live/master.m3u8`, null, OPTS);
  assert.equal(res.state, 'live');
  assert.equal(res.failures, 0);
  assert.equal(res.checkedAt, 1700000000);
});

test('AES-128 HLS still counts as live', async () => {
  const res = await checkSource(`${base}/aes.m3u8`, null, OPTS);
  assert.equal(res.state, 'live');
  assert.equal(res.note, 'aes-128');
});

test('CORS rules: missing on manifest or segment -> incompatible', async () => {
  const noCors = await checkSource(`${base}/nocors.m3u8`, null, OPTS);
  assert.equal(noCors.state, 'incompatible');
  assert.equal(noCors.note, 'cors');
  const seg = await checkSource(`${base}/cors-seg.m3u8`, null, OPTS);
  assert.equal(seg.state, 'incompatible');
  assert.equal(seg.note, 'cors-segment');
});

test('DRM and non-HLS formats are incompatible, not dead', async () => {
  assert.deepEqual(
    [(await checkSource(`${base}/drm.m3u8`, null, OPTS)).state, (await checkSource(`${base}/drm.m3u8`, null, OPTS)).note],
    ['incompatible', 'encrypted']
  );
  const raw = await checkSource(`${base}/rawts/playlist.m3u8`, null, OPTS);
  assert.deepEqual([raw.state, raw.note], ['incompatible', 'format']);
  const dash = await checkSource(`${base}/x.mpd`, null, OPTS);
  assert.deepEqual([dash.state, dash.note], ['incompatible', 'dash']);
  const rtmp = await checkSource('rtmp://example.test/live', null, OPTS);
  assert.deepEqual([rtmp.state, rtmp.note], ['incompatible', 'scheme']);
  const plainHttp = await checkSource('http://example.test/live.m3u8', null, { ...OPTS, httpsOnly: true });
  assert.deepEqual([plainHttp.state, plainHttp.note], ['incompatible', 'http']);
  const noPublic = await checkSource('[NO PUBLIC STREAM]', null, OPTS);
  assert.deepEqual([noPublic.state, noPublic.failures, noPublic.note], ['unverified', 1, 'invalid']);
});

test('direct MP4 is live; HTML page is a hard failure', async () => {
  const mp4 = await checkSource(`${base}/video.mp4`, null, OPTS);
  assert.deepEqual([mp4.state, mp4.note], ['live', 'direct']);
  const html = await checkSource(`${base}/html.m3u8`, null, OPTS);
  assert.deepEqual([html.state, html.failures, html.note], ['unverified', 1, 'html']);
});

test('403 and timeout are unverified and never increment failures', async () => {
  const prev = { state: 'unverified', failures: 1, checkedAt: 1, note: '' };
  const forbidden = await checkSource(`${base}/forbidden.m3u8`, prev, OPTS);
  assert.deepEqual([forbidden.state, forbidden.failures, forbidden.note], ['unverified', 1, '403']);
  const slow = await checkSource(`${base}/slow.m3u8`, prev, OPTS);
  assert.deepEqual([slow.state, slow.failures, slow.note], ['unverified', 1, 'timeout']);
});

test('three hard failures in a row mark a source dead; success resets', async () => {
  const first = await checkSource(`${base}/missing.m3u8`, null, OPTS);
  assert.deepEqual([first.state, first.failures, first.note], ['unverified', 1, 'http-404']);
  const prev = (r) => ({ state: r.state, failures: r.failures, checkedAt: r.checkedAt, note: r.note });
  const second = await checkSource(`${base}/oops.m3u8`, prev(first), OPTS);
  assert.deepEqual([second.state, second.failures, second.note], ['unverified', 2, '5xx']);
  const third = await checkSource(`${base}/missing.m3u8`, prev(second), OPTS);
  assert.deepEqual([third.state, third.failures], ['dead', 3]);
  const fourth = await checkSource(`${base}/missing.m3u8`, prev(third), OPTS);
  assert.deepEqual([fourth.state, fourth.failures], ['dead', 4]);
  const ok = await checkSource(`${base}/live/master.m3u8`, prev(fourth), OPTS);
  assert.deepEqual([ok.state, ok.failures], ['live', 0]);
});

test('runPool respects concurrency and deadline', async () => {
  let active = 0;
  let maxActive = 0;
  let finished = 0;
  const items = Array.from({ length: 20 }, (_, i) => i);
  await runPool(
    items,
    4,
    async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      finished += 1;
    },
    Infinity
  );
  assert.equal(finished, 20);
  assert.ok(maxActive <= 4, `maxActive=${maxActive}`);
  // Deadline in the past: no work starts.
  let started = 0;
  await runPool(items, 4, async () => { started += 1; }, Date.now() - 1);
  assert.equal(started, 0);
});
