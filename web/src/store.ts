// Browser storage: favorites, recently watched, volume. All calls are guarded
// because private mode and full storage can throw.

import type { Scope } from './types';

const FAV_KEY = 'bugtv.favorites.v1';
const RECENT_KEY = 'bugtv.recents.v1';
const VOLUME_KEY = 'bugtv.volume.v1';

export const SCOPES: Scope[] = ['all', 'live', 'fav', 'recent'];

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked or full: state still works for this session */
  }
}

export function loadFavorites(): Set<string> {
  const raw = read(FAV_KEY);
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  return new Set(ids.slice(0, 500));
}

export function saveFavorites(favorites: Set<string>): void {
  write(FAV_KEY, [...favorites]);
}

export function loadRecents(): string[] {
  const raw = read(RECENT_KEY);
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, 30) : [];
}

export function saveRecents(ids: string[]): void {
  write(RECENT_KEY, ids.slice(0, 30));
}

export function loadVolume(): number {
  const raw = read(VOLUME_KEY);
  return typeof raw === 'number' && raw >= 0 && raw <= 1 ? raw : 1;
}

export function saveVolume(volume: number): void {
  write(VOLUME_KEY, Math.min(1, Math.max(0, volume)));
}

export interface UiState {
  q: string;
  scope: Scope;
  cat: string;
  unverified: boolean;
  showAll: boolean;
  watch: string | null;
}

export function readUrl(): UiState {
  const params = new URLSearchParams(location.search);
  const scopeParam = params.get('scope');
  const scope: Scope = SCOPES.includes(scopeParam as Scope) ? (scopeParam as Scope) : 'all';
  return {
    q: params.get('q') ?? '',
    scope,
    cat: params.get('cat') ?? 'all',
    unverified: params.get('unverified') === '1',
    showAll: params.get('all') === '1',
    watch: params.get('watch') || null,
  };
}

export function writeUrl(state: UiState, mode: 'replace' | 'push' = 'replace'): void {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.scope !== 'all') params.set('scope', state.scope);
  if (state.cat !== 'all') params.set('cat', state.cat);
  if (state.unverified) params.set('unverified', '1');
  if (state.showAll) params.set('all', '1');
  if (state.watch) params.set('watch', state.watch);
  const query = params.toString();
  const url = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
  try {
    if (mode === 'push') history.pushState(null, '', url);
    else history.replaceState(null, '', url);
  } catch {
    /* history can be unavailable in sandboxed frames */
  }
}
