// Network loading: catalog.json (grid), logos buckets (lazy), stream shards (on play).

import type { CatalogFile, LogosFile, SourceTuple, StreamsFile } from './types';

const BASE = import.meta.env.BASE_URL;

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function loadCatalog(signal?: AbortSignal): Promise<CatalogFile> {
  const data = await getJson<CatalogFile>(`${BASE}catalog.json`, signal);
  if (!data || !Array.isArray(data.channels) || typeof data.checkedAt !== 'string') {
    throw new Error('Unexpected catalog data');
  }
  return data;
}

// --- stream shards (one file per first hex digit of the channel id) ---

const shardCache = new Map<string, Map<string, SourceTuple[]>>();
const shardPending = new Map<string, Promise<Map<string, SourceTuple[]>>>();

async function loadShard(key: string): Promise<Map<string, SourceTuple[]>> {
  const cached = shardCache.get(key);
  if (cached) return cached;
  let pending = shardPending.get(key);
  if (!pending) {
    pending = getJson<StreamsFile>(`${BASE}streams/${key}.json`)
      .then((data) => {
        const map = new Map<string, SourceTuple[]>(Object.entries(data.streams ?? {}));
        shardCache.set(key, map);
        return map;
      })
      .finally(() => {
        shardPending.delete(key);
      });
    shardPending.set(key, pending);
  }
  return pending;
}

export async function loadStreams(id: string): Promise<SourceTuple[]> {
  const key = id[0] ?? '0';
  const shard = await loadShard(key);
  const sources = shard.get(id);
  if (!sources || sources.length === 0) throw new Error('No sources for this channel');
  return sources;
}

export function prefetchStreams(id: string): void {
  const key = id[0] ?? '0';
  if (!shardCache.has(key) && !shardPending.has(key)) {
    void loadShard(key).catch(() => {});
  }
}

// --- logo buckets (4 files, fetched after the grid paints) ---

const logoCache = new Map<string, string>();
const logoLoaded = new Set<number>();
const logoPending = new Map<number, Promise<void>>();

export function logoBucketFor(id: string): number {
  return Math.floor(parseInt(id[0] ?? '0', 16) / 4);
}

export function isLogoBucketLoaded(bucket: number): boolean {
  return logoLoaded.has(bucket);
}

export function logoFor(id: string): string | undefined {
  return logoCache.get(id);
}

export function loadLogoBucket(bucket: number): Promise<void> {
  if (logoLoaded.has(bucket)) return Promise.resolve();
  let pending = logoPending.get(bucket);
  if (!pending) {
    pending = getJson<LogosFile>(`${BASE}logos/${bucket}.json`)
      .then((data) => {
        for (const [id, url] of Object.entries(data.logos ?? {})) {
          if (typeof url === 'string' && /^https:\/\//i.test(url)) logoCache.set(id, url);
        }
        logoLoaded.add(bucket);
      })
      .finally(() => {
        logoPending.delete(bucket);
      });
    logoPending.set(bucket, pending);
  }
  return pending;
}
