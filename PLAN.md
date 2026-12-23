# BUG TV Web — Build Plan

Status of this file: the Phase 0 record for the rebuild. Counts come from a parse of the
repository files at the start of this build (2026-12-23).

## 1. Stream sources found

| File | Role | Entries | Unique URLs | Main formats |
| --- | --- | ---: | ---: | --- |
| `FINAL_IPTV_ACTIVE.m3u` | Live + local ISP list (default list for the old site) | 9,653 | 9,653 | HLS `.m3u8` 9,115, `.mpd` 62, `.mkv` 141, `.mp4` 9 |
| `FINAL_IPTV_GEO.m3u` | Geo-restricted list | 5,795 | 5,795 | HLS 5,508, `.mpd` 62, `.mp4` 7 |
| `FINAL_IPTV_DEAD.m3u` | Dead / unreachable list | 8,831 | 8,831 | HLS 7,778, `.php` 744 |
| `FINAL_IPTV_COMPLETE.m3u` | Master list = ACTIVE + GEO + DEAD | 24,279 | 24,279 | HLS 22,401, `.php` 801, `.mpd` 149, `.mkv` 149, `.mp4` 74 |
| `FINAL_MOVIES_COMPLETE.m3u` | Movies / VOD (not live TV) | 17,232 | 17,232 | `.mp4` 12,823, `.mkv` 3,564, `.avi` 624, HLS 211 |
| `custom_playlist.m3u` | Hand-picked channels kept by the maintainer | 53 | 53 | HLS 53 |
| `FINAL_EPG_COMPLETE.xml.gz`, `epg.json` | Program guide data (34 keys in `epg.json`) | — | — | XMLTV / JSON |
| `channel_status.json` | Legacy status map from the Python bots | 24,286 keys | — | active 8,049, isp_bdix 1,606, blocked 5,799, down 8,832 |

No remote playlist URLs are stored in the repository; the Python bots fetch remote
sources at run time and write the `FINAL_*` files above. The site reads only files in
this repository.

## 2. Channel count and duplicates

- Web catalog = `FINAL_IPTV_COMPLETE.m3u` + `custom_playlist.m3u` = 24,332 entries.
  `FINAL_MOVIES_COMPLETE.m3u` is VOD and is not part of the live TV catalog.
- COMPLETE is exactly ACTIVE + GEO + DEAD (9,653 + 5,795 + 8,831 = 24,279), so there is
  no URL duplicate inside a file, but every ACTIVE/GEO URL also exists in COMPLETE.
- After parsing, the `[NO PUBLIC STREAM]` placeholder is not a URL and is skipped; the
  catalog therefore has **24,278 source URLs** (all URL duplicates kept once).
- Backup grouping: names are normalised (quality tags such as `(720p)`, `(Geo)`,
  `(Backup)` removed, lower case, punctuation and accents folded). This gives
  **16,673 channels**. **2,270 channels have 2+ backup URLs**; the largest group has
  **82** URLs. No source URL is dropped.
- 495 raw `group-title` values (English, Spanish, Italian, German, Bangla, …) map to
  13 canonical categories: News, Sports, Entertainment, Movies, Series, Kids, Music,
  Documentary, Religious, Lifestyle, Learning, General, Other. 12 of them are in use
  (General 7,377, News 1,289, Entertainment 1,274, Movies 1,070, Music 1,008, Sports
  983, Religious 899, Kids 762, Learning 591, Series 559, Lifestyle 456, Documentary 405).
- Country: taken from the `.xx` suffix of `tvg-id` (12,780 entries have one) and stored
  as a two-letter code. The player shows the full country name; the card shows the
  category (the country is in the player and in search).

## 3. Formats and browser limits

- HLS (`.m3u8`) is the only format streamed in the browser. hls.js is loaded lazily on
  the first play; Safari/iOS use native HLS.
- `http://` URLs (4,990 in COMPLETE + 9 in custom) are mixed content on an HTTPS site,
  so the browser blocks them. They are shown as `incompatible` (reason `http`).
- Non-HTTP schemes (`rtmp`, `rtsp`, `srt`, the `[NO PUBLIC STREAM]` placeholder) cannot
  play in a browser: `incompatible` (reason `scheme`).
- DASH `.mpd`, `.mkv`, `.avi`, raw `.ts` and DRM (`#EXT-X-SESSION-KEY`) streams are
  `incompatible` (reason `format` or `encrypted`). `.mp4` can play through the native
  video element and is checked like a direct file.
- Timeouts, `401/403/429/451`, and geo errors are `unverified`, never `dead`.
- `dead` needs 3 hard failures in a row (carried between runs in the published status
  file). No source is ever removed from the catalog.

## 4. Security notes (public by nature)

The playlists are already public in this repository. The site publishes them again in
the generated `status.json`. Items worth the maintainer's attention:

- 5 URLs carry `user@host` credentials in the URL (host `vodzong.mjunoon.tv`, user text
  `tiger-hub.vercel.app`). They are treated as data, not as secrets.
- 7,382 URLs are longer than 200 characters and many embed access tokens (for example
  the base64 path token on `app.ncare.live`). The scanner never logs full URLs.
- 1,061 URLs carry `token`, `user`, `pass`, `auth` or `key` query parameters.
- 21,978 URLs use plain `http://`.
- The site never proxies, re-streams, or bypasses DRM, tokens or paywalls. It only
  points the browser at the original URL.

## 5. Architecture

- `web/` — Vite + TypeScript static site, base `/Ip-tv-Collection/`. No framework.
- `web/scripts/scan.mjs` — Node 20+ scanner (no dependencies). It parses and dedupes
  all sources, checks manifest → variant → one segment with timeouts, checks CORS and
  HTTPS, and writes the generated `web/public/status.json` (channel catalog + source
  states + last checked time). It reads the previous status file from the live site.
  `web/scripts/split-status.mjs` splits it into `catalog.json` (grid, ~300 KB gzip),
  16 stream shards (loaded on play) and 4 logo buckets (loaded after first paint).
- `.github/workflows/deploy.yml` — one workflow: fetch previous `status.json`, scan,
  typecheck, lint, test, build, deploy with `upload-pages-artifact` + `deploy-pages`.
  Runs on push, manual start, and hourly (public repo).
- `status.json` is generated, gitignored, never committed.

## 6. Phases

1. Skills: impeccable (project scope) + `web-design-guidelines` + `webapp-testing`.
2. Scanner + tests (Node test runner) → generate a real status file.
3. Frontend: search, scope chips (Live Now, Favorites, Recent), category chips,
   virtualized grid, lazy logos, player with hls.js, auto backup fallback, keyboard and
   D-pad support, URL state.
4. Workflow + Bangla web README.
5. Self-check: typecheck, lint, unit tests, build, bundle size, Playwright at
   360/768/1440, real playback and fallback, impeccable detect, guidelines review.
