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

## Capabilities and Constraints

- Loads active, geo, and complete M3U databases.
- Provides search, category, country, quick subcategory, favorites, and reset filters.
- Shows active/geo/dead status where channel-status data exists.
- Plays HLS and standard video streams with proxy and quality controls.
- Retains favorites and cached M3U data in local storage.
- Preserves existing TV D-pad/keyboard navigation behavior.
- Avoids invented stream availability, channel claims, or commercial features.

## Brand Commitments

- Product name: BUG TV.
- Existing red accent and LIVE status language are recognizable brand traits.
- Source, M3U, and channel-status truth must come from repository data.

## Evidence on Hand

- Web entry point: `web/index.html`
- Web behavior: `web/main.js`
- Existing styles: `web/style.css` and `web/player.css`
- Active, complete, geo, dead, and movie M3U playlists at repository root.
- `channel_status.json` and `epg.json`.

## Product Principles

1. Watching is one-to-two actions away.
2. Discovery and playback coexist without hiding channel state.
3. Familiar streaming controls stay predictable on TV and mobile.
4. Low-end devices prioritize visible speed and restrained rendering.
5. Real catalog truth outweighs decorative filler.

## Accessibility & Inclusion

Maintain visible keyboard and D-pad focus, sufficient contrast, touch-sized controls, reduced-motion support, descriptive labels, and playback error states.
