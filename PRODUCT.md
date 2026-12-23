# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are Smart TV and Android box viewers who navigate with a remote D-pad and need to find and start live channels quickly. The experience must also remain usable on desktop and mobile.

## Product Purpose

BUG TV is a live IPTV browser and player that helps viewers discover, filter, and play channels from aggregated M3U catalogs.

## Positioning

It combines a large live channel catalog with status awareness, country/category discovery, favorites, and BDIX/ISP-friendly playback in a single television-first interface.

## Operating Context

Users commonly browse categories or search, select a channel, inspect its live status, and start playback from the remote or keyboard. The interface must perform well on low-end TVs and maintain a practical focus/hover model for D-pad navigation.

## Stack

Vite + TypeScript static site in `web/` (no framework, no backend), deployed to GitHub
Pages by `.github/workflows/deploy.yml`. A Node scanner (`web/scripts/scan.mjs`) checks
every source on GitHub Actions and generates the served data files. hls.js is loaded on
the first play; Safari/iOS use native HLS.

## Capabilities and Constraints

- Reads all playlist sources through the scanner; groups backup URLs per channel by
  normalised name. Nothing from the playlists is deleted.
- Source states: live, unverified (timeout, 401/403/429/451, geo), incompatible (http,
  no CORS, DASH, DRM, non-HLS format), dead (3 hard failures in a row). Live and
  unverified are shown first; the rest sit behind the "Show all sources" switch.
- Provides search, scope chips (All, Live now, Favorites, Recent), canonical category
  chips, and URL state for every filter.
- Virtualized channel grid with lazy logos and monogram fallback.
- Player: play/pause, volume, quality, fullscreen, picture-in-picture, next/previous,
  one retry per source, automatic backup fallback, loading and error states, keyboard
  and TV remote keys. No proxy and no re-streaming.
- Retains favorites, recently watched channels and volume in local storage.
- Avoids invented stream availability, channel claims, or commercial features.
- The published site and `status.json` are public; no tokens or credentials are added
  by this project.

## Brand Commitments

- Product name: BUG TV.
- Existing red accent and LIVE status language are recognizable brand traits.
- Source, M3U, and channel-status truth must come from repository data.

## Evidence on Hand

- Web entry point: `web/index.html`
- Web behavior: `web/src/main.ts`, `web/src/player.ts`, `web/src/grid.ts`
- Web styles: `web/src/style.css`
- Scanner and data split: `web/scripts/scan.mjs`, `web/scripts/split-status.mjs`
- Build plan and data counts: `PLAN.md`
- Active, complete, geo, dead, and movie M3U playlists at repository root.
- `channel_status.json` (legacy map, used only for local offline seeds) and `epg.json`.
- English/Bangla operating guide: `web/README.md`

## Product Principles

1. Watching is one-to-two actions away.
2. Discovery and playback coexist without hiding channel state.
3. Familiar streaming controls stay predictable on TV and mobile.
4. Low-end devices prioritize visible speed and restrained rendering.
5. Real catalog truth outweighs decorative filler.

## Accessibility & Inclusion

Maintain visible keyboard and D-pad focus, sufficient contrast, touch-sized controls, reduced-motion support, descriptive labels, and playback error states.
