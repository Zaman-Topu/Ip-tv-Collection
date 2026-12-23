// Data shapes shared with scripts/lib/catalog.mjs and scripts/split-status.mjs.

export type SourceState = 'live' | 'unverified' | 'incompatible' | 'dead';

/** [url, state, failures, checkedAt (unix seconds), note] */
export type SourceTuple = [url: string, state: SourceState, failures: number, checkedAt: number, note: string];

/** [id, name, group, country, logo, sources] in the full status.json */
export type FullChannelTuple = [id: string, name: string, group: string, country: string, logo: string, sources: SourceTuple[]];

/** [id, name, group, country, bestState, sourceCount] in catalog.json */
export type CatalogTuple = [id: string, name: string, group: string, country: string, state: SourceState, sourceCount: number];

export interface Summary {
  channels: number;
  sources: number;
  live: number;
  unverified: number;
  incompatible: number;
  dead: number;
  byChannelState?: Record<SourceState, number>;
}

export interface CatalogFile {
  version: number;
  checkedAt: string;
  scannedAt: string;
  summary: Summary;
  channels: CatalogTuple[];
}

export interface StreamsFile {
  version: number;
  checkedAt: string;
  streams: Record<string, SourceTuple[]>;
}

export interface LogosFile {
  version: number;
  logos: Record<string, string>;
}

export type Scope = 'all' | 'live' | 'fav' | 'recent';

/** A channel after catalog load, with precomputed search text. */
export interface ChannelModel {
  id: string;
  name: string;
  group: string;
  country: string;
  countryName: string;
  search: string;
  best: SourceState;
  sourceCount: number;
  monogram: string;
}
