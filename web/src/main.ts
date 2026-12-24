// BUG TV web app: catalog -> filters -> virtualized grid -> player.

import { loadCatalog, loadLogoBucket, loadStreams, logoBucketFor, logoFor, isLogoBucketLoaded, prefetchStreams } from './data';
import { must } from './dom';
import { CATEGORY_ORDER, STATE_RANK, countryName, fold, formatChecked, monogram, numberFormat } from './format';
import { ChannelGrid } from './grid';
import { Player } from './player';
import { loadFavorites, loadRecents, readUrl, saveFavorites, saveRecents, SCOPES, writeUrl } from './store';
import type { CatalogFile, CatalogTuple, ChannelModel, Scope, SourceTuple } from './types';
import type { UiState } from './store';

// ---------- state ----------

let channels: ChannelModel[] = [];
const byId = new Map<string, ChannelModel>();
let checkedAt = '';
let state: UiState = readUrl();
let favorites = loadFavorites();
let recents = loadRecents();
let currentList: ChannelModel[] = [];
let hiddenCount = 0;
let pushedForWatch = false;
let lastOpenedId: string | null = null;

const queuedLogos = new Set<number>();
let logoFlush = 0;
let categoryOptions = new Set<string>();

// ---------- DOM ----------

const searchInput = must<HTMLInputElement>('search');
const searchClear = must<HTMLButtonElement>('search-clear');
const catsEl = must('cats');
const tunerText = must('tuner-text');
const hiddenNote = must<HTMLButtonElement>('hidden-note');
const unverifiedBtn = must<HTMLButtonElement>('show-unverified');
const showAllBtn = must<HTMLButtonElement>('show-all');
const skeleton = must('loading');
const gridEl = must('grid');
const emptyEl = must('empty');
const emptyTitle = must('empty-title');
const emptyText = must('empty-text');
const emptyAction = must<HTMLButtonElement>('empty-action');
const loadError = must('load-error');
const loadErrorText = must('load-error-text');
const footerChecked = must('footer-checked');

// ---------- grid ----------

const grid = new ChannelGrid(gridEl, {
  onPlay: (id) => openWatch(id, true),
  onPrefetch: (id) => prefetchStreams(id),
  onToggleFavorite: (id) => {
    toggleFavorite(id);
  },
  isFavorite: (id) => favorites.has(id),
  logoFor: (id) => logoFor(id),
  requestLogos: (id) => queueLogo(id),
});

// ---------- player ----------

const player = new Player({
  getSources: (id: string): Promise<SourceTuple[]> => loadStreams(id),
  onRequestClose: () => {
    if (pushedForWatch) history.back();
    else player.close();
  },
  onChannelChange: (id: string) => {
    state.watch = id;
    writeUrl(state, 'replace');
  },
  onPlayed: (id: string) => {
    recents = [id, ...recents.filter((item) => item !== id)].slice(0, 30);
    saveRecents(recents);
    updateScopeCounts();
  },
  isFavorite: (id: string) => favorites.has(id),
  onToggleFavorite: (id: string) => toggleFavorite(id),
  hasPrev: () => currentIndex() > 0,
  hasNext: () => {
    const index = currentIndex();
    return index >= 0 && index < currentList.length - 1;
  },
  nextChannel: () => currentList[currentIndex() + 1] ?? null,
  prevChannel: () => (currentIndex() > 0 ? currentList[currentIndex() - 1] : null),
  getCheckedAt: () => checkedAt,
  getMoreChannels: () => moreChannels(),
  onPickChannel: (id: string) => {
    if (byId.has(id)) openWatch(id, false);
  },
  logoFor: (id: string) => logoFor(id),
  requestLogos: (id: string) => queueLogo(id),
  onClose: () => {
    state.watch = null;
    pushedForWatch = false;
    if (state.scope === 'recent') apply();
    else writeUrl(state, 'replace');
    const id = lastOpenedId;
    lastOpenedId = null;
    if (id) requestAnimationFrame(() => grid.focusCardById(id));
  },
});

function currentIndex(): number {
  const id = player.currentId;
  if (!id) return -1;
  return currentList.findIndex((channel) => channel.id === id);
}

/** Channels after the current one in the active list (wraps around), for the player strip. */
const MORE_COUNT = 12;
function moreChannels(): ChannelModel[] {
  const index = currentIndex();
  const total = currentList.length;
  if (index < 0 || total < 2) return [];
  const out: ChannelModel[] = [];
  for (let step = 1; step < total && out.length < MORE_COUNT; step += 1) {
    const item = currentList[(index + step) % total];
    if (item) out.push(item);
  }
  return out;
}

// ---------- data ----------

function toChannel(tuple: CatalogTuple): ChannelModel {
  const [id, name, group, country, best, sourceCount] = tuple;
  const countryLong = countryName(country);
  return {
    id,
    name,
    group,
    country,
    countryName: countryLong,
    search: fold(`${name} ${group} ${country} ${countryLong}`),
    best,
    sourceCount,
    monogram: monogram(name),
  };
}

async function init(): Promise<void> {
  loadError.hidden = true;
  skeleton.hidden = false;
  tunerText.textContent = 'Loading channels…';
  try {
    const data = await loadCatalog();
    applyCatalog(data);
  } catch (err) {
    skeleton.hidden = true;
    channels = [];
    byId.clear();
    grid.setItems([]);
    loadError.hidden = false;
    tunerText.textContent = 'Channel list unavailable';
    loadErrorText.textContent = `Could not load catalog.json${err instanceof Error ? ` (${err.message})` : ''}. Check your connection and try again.`;
  }
}

function applyCatalog(data: CatalogFile): void {
  checkedAt = data.checkedAt;
  channels = [];
  byId.clear();
  for (const tuple of data.channels) {
    const channel = toChannel(tuple);
    channels.push(channel);
    byId.set(channel.id, channel);
  }

  const counts = new Map<string, number>();
  for (const channel of channels) counts.set(channel.group, (counts.get(channel.group) ?? 0) + 1);
  categoryOptions = new Set(counts.keys());
  if (state.cat !== 'all' && !categoryOptions.has(state.cat)) state.cat = 'all';

  searchInput.value = state.q;
  searchClear.hidden = state.q === '';
  renderCategories(counts);
  updateScopeCounts();
  updateCheckedLabels();
  skeleton.hidden = true;
  syncControls();
  apply();

  if (state.watch) {
    if (byId.has(state.watch)) openWatch(state.watch, false);
    else {
      state.watch = null;
      writeUrl(state, 'replace');
    }
  }
}

function updateCheckedLabels(): void {
  if (!checkedAt) {
    footerChecked.textContent = '';
    return;
  }
  const checked = formatChecked(checkedAt);
  footerChecked.textContent = `Last checked ${checked.relative}`;
}

// ---------- filters ----------

function apply(): void {
  const query = fold(state.q.trim());
  const recentOrder = new Map(recents.map((id, index) => [id, index]));

  const base = channels.filter((channel) => {
    if (state.scope === 'live' && channel.best !== 'live') return false;
    if (state.scope === 'fav' && !favorites.has(channel.id)) return false;
    if (state.scope === 'recent' && !recentOrder.has(channel.id)) return false;
    if (state.cat !== 'all' && channel.group !== state.cat) return false;
    if (query && !channel.search.includes(query)) return false;
    return true;
  });

  if (state.scope === 'recent') {
    base.sort((a, b) => (recentOrder.get(a.id) ?? 0) - (recentOrder.get(b.id) ?? 0));
  } else {
    base.sort(
      (a, b) =>
        STATE_RANK[a.best] - STATE_RANK[b.best] || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
    );
  }

  // Default view: only channels proven live. Unverified channels appear when the
  // toggle is on (or always inside Favorites / Recent, where the user picked them).
  const allowUnverified = state.unverified || state.showAll || state.scope === 'fav' || state.scope === 'recent';
  const shown = state.showAll
    ? base
    : base.filter((channel) => channel.best === 'live' || (allowUnverified && channel.best === 'unverified'));
  hiddenCount = base.length - shown.length;
  currentList = shown;

  grid.setItems(shown);
  renderTuner(shown.length);
  renderEmpty(shown.length, base.length);
  syncControls();
  writeUrl(state, 'replace');
}

function renderTuner(shown: number): void {
  const parts: string[] = [`${numberFormat.format(shown)} channel${shown === 1 ? '' : 's'}`];
  if (checkedAt) parts.push(`Checked ${formatChecked(checkedAt).relative}`);
  if (state.showAll) parts.push('all sources');
  else if (state.unverified) parts.push('live + unverified');
  tunerText.textContent = parts.join(' · ');
  const showHidden = hiddenCount > 0 && !state.showAll;
  hiddenNote.hidden = !showHidden;
  if (showHidden) {
    hiddenNote.textContent = `${numberFormat.format(hiddenCount)} hidden`;
    hiddenNote.setAttribute('aria-label', `Show ${numberFormat.format(hiddenCount)} hidden channels with dead or unsupported sources`);
  }
}

function renderEmpty(shown: number, baseCount: number): void {
  if (shown > 0) {
    emptyEl.hidden = true;
    emptyAction.hidden = true;
    return;
  }
  emptyEl.hidden = false;
  emptyAction.hidden = false;
  emptyAction.onclick = null;

  if (baseCount === 0) {
    if (state.scope === 'fav') {
      emptyTitle.textContent = 'No favorites yet';
      emptyText.textContent = 'Tap the star on any channel to keep it here.';
      setEmptyAction('Browse all channels', () => setScope('all'));
    } else if (state.scope === 'recent') {
      emptyTitle.textContent = 'Nothing watched yet';
      emptyText.textContent = 'Channels you play show up here.';
      setEmptyAction('Browse all channels', () => setScope('all'));
    } else if (state.scope === 'live') {
      emptyTitle.textContent = 'No live channels right now';
      emptyText.textContent = 'Channels marked Unverified may still play. The checker runs from another network, so a block there is not proof.';
      setEmptyAction('Show unverified channels', () => setScope('all'));
    } else if (state.q.trim()) {
      emptyTitle.textContent = 'No channels match your search';
      emptyText.textContent = `Nothing found for “${state.q.trim()}”. Try a shorter name or a category.`;
      setEmptyAction('Clear search', () => clearSearch());
    } else {
      emptyTitle.textContent = 'No channels in this category';
      emptyText.textContent = 'Pick another category or clear the filters.';
      setEmptyAction('Clear filters', () => clearFilters());
    }
    return;
  }

  const hiddenUnverified = baseCount > 0 && !state.showAll && !state.unverified && hiddenCount > 0
    ? channels.filter((channel) => {
        if (state.cat !== 'all' && channel.group !== state.cat) return false;
        if (state.q.trim() && !channel.search.includes(fold(state.q.trim()))) return false;
        if (state.scope === 'live') return false;
        return channel.best === 'unverified';
      }).length
    : 0;
  if (hiddenUnverified > 0) {
    emptyTitle.textContent = 'No live channels right now';
    emptyText.textContent = `${numberFormat.format(hiddenUnverified)} unverified channel${hiddenUnverified === 1 ? '' : 's'} may still play. The checker runs from another network, so a block there is not proof.`;
    setEmptyAction('Show unverified channels', () => {
      state.unverified = true;
      apply();
    });
    return;
  }

  // Channels exist but the default view hides them (dead / unsupported).
  emptyTitle.textContent = `${numberFormat.format(hiddenCount)} channels are hidden`;
  emptyText.textContent = 'They are marked dead or unsupported in this browser. Turn on “Show all sources” to list them.';
  setEmptyAction('Show all sources', () => {
    state.showAll = true;
    apply();
  });
}

function setEmptyAction(label: string, action: () => void): void {
  emptyAction.textContent = label;
  emptyAction.onclick = action;
}

function renderCategories(counts: Map<string, number>): void {
  const fragment = document.createDocumentFragment();
  const addChip = (value: string, label: string, count: number): void => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.cat = value;
    chip.setAttribute('aria-pressed', 'false');
    const name = document.createElement('span');
    name.textContent = label;
    const tally = document.createElement('span');
    tally.className = 'chip-count';
    tally.textContent = numberFormat.format(count);
    chip.append(name, tally);
    fragment.append(chip);
  };
  addChip('all', 'All', channels.length);
  const ordered = CATEGORY_ORDER.filter((group) => counts.has(group));
  for (const group of counts.keys()) {
    if (!ordered.includes(group)) ordered.push(group);
  }
  for (const group of ordered) addChip(group, group, counts.get(group) ?? 0);
  catsEl.replaceChildren(fragment);
}

function syncControls(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('.chip-scope')) {
    button.setAttribute('aria-pressed', button.dataset.scope === state.scope ? 'true' : 'false');
  }
  for (const button of catsEl.querySelectorAll<HTMLButtonElement>('[data-cat]')) {
    button.setAttribute('aria-pressed', button.dataset.cat === state.cat ? 'true' : 'false');
  }
  unverifiedBtn.setAttribute('aria-checked', state.unverified ? 'true' : 'false');
  showAllBtn.setAttribute('aria-checked', state.showAll ? 'true' : 'false');
  if (searchInput.value !== state.q) searchInput.value = state.q;
  searchClear.hidden = searchInput.value === '';
}

function updateScopeCounts(): void {
  const live = channels.filter((channel) => channel.best === 'live').length;
  const fav = [...favorites].filter((id) => byId.has(id)).length;
  const recent = recents.filter((id) => byId.has(id)).length;
  must('count-live').textContent = live > 0 ? numberFormat.format(live) : '';
  must('count-fav').textContent = fav > 0 ? numberFormat.format(fav) : '';
  must('count-recent').textContent = recent > 0 ? numberFormat.format(recent) : '';
}

function setScope(scope: Scope): void {
  if (!SCOPES.includes(scope) || state.scope === scope) return;
  state.scope = scope;
  apply();
  resetScroll();
}

function clearSearch(): void {
  state.q = '';
  searchInput.value = '';
  searchClear.hidden = true;
  apply();
  searchInput.focus({ preventScroll: true });
}

function clearFilters(): void {
  state.q = '';
  state.scope = 'all';
  state.cat = 'all';
  searchInput.value = '';
  searchClear.hidden = true;
  apply();
  resetScroll();
}

function resetScroll(): void {
  const top = gridEl.getBoundingClientRect().top + window.scrollY - 78;
  if (window.scrollY > Math.max(0, top)) {
    window.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  }
}

// ---------- favorites, recents, logos ----------

function toggleFavorite(id: string): boolean {
  const next = !favorites.has(id);
  if (next) favorites.add(id);
  else favorites.delete(id);
  saveFavorites(favorites);
  grid.updateFavorite(id, next);
  updateScopeCounts();
  if (state.scope === 'fav') apply();
  return next;
}

function queueLogo(id: string): void {
  const bucket = logoBucketFor(id);
  if (isLogoBucketLoaded(bucket) || queuedLogos.has(bucket)) return;
  queuedLogos.add(bucket);
  if (logoFlush) return;
  logoFlush = window.setTimeout(() => {
    logoFlush = 0;
    const buckets = [...queuedLogos];
    queuedLogos.clear();
    for (const key of buckets) {
      loadLogoBucket(key)
        .then(() => {
          grid.refreshLogos();
          player.refreshLogos();
        })
        .catch(() => {
          /* logos are optional */
        });
    }
  }, 60);
}

// ---------- player wiring ----------

function openWatch(id: string, push: boolean): void {
  const channel = byId.get(id);
  if (!channel) {
    state.watch = null;
    writeUrl(state, 'replace');
    return;
  }
  const previousId = state.watch;
  state.watch = id;
  lastOpenedId = previousId ?? id;
  if (push) {
    writeUrl(state, 'push');
    pushedForWatch = true;
  } else {
    writeUrl(state, 'replace');
    pushedForWatch = false;
  }
  void player.playChannel(channel);
}

// ---------- events ----------

let searchTimer = 0;
searchInput.addEventListener('input', () => {
  searchClear.hidden = searchInput.value === '';
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    state.q = searchInput.value;
    apply();
  }, 120);
});

searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && searchInput.value) {
    event.preventDefault();
    clearSearch();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    searchInput.blur();
    if (currentList.length > 0) grid.focusIndex(0);
  }
});

searchClear.addEventListener('click', () => clearSearch());

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (player.isOpen) return;
  const target = event.target as HTMLElement | null;
  const tag = target?.tagName ?? '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (event.key === '/' || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
    event.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});

document.querySelector('.scopes')?.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.chip-scope');
  const scope = button?.dataset.scope as Scope | undefined;
  if (scope) setScope(scope);
});

catsEl.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-cat]');
  const cat = button?.dataset.cat;
  if (!cat || cat === state.cat) return;
  state.cat = cat;
  apply();
  resetScroll();
});

unverifiedBtn.addEventListener('click', () => {
  state.unverified = !state.unverified;
  apply();
  resetScroll();
});

showAllBtn.addEventListener('click', () => {
  state.showAll = !state.showAll;
  apply();
  resetScroll();
});

hiddenNote.addEventListener('click', () => {
  state.showAll = true;
  apply();
});

loadError.addEventListener('click', (event) => {
  if ((event.target as HTMLElement | null)?.id === 'load-retry') void init();
});

window.addEventListener('popstate', () => {
  const next = readUrl();
  state.q = next.q;
  state.scope = next.scope;
  state.cat = next.cat !== 'all' && !categoryOptions.has(next.cat) ? 'all' : next.cat;
  state.unverified = next.unverified;
  state.showAll = next.showAll;
  pushedForWatch = false;
  syncControls();

  if (next.watch) {
    if (next.watch !== player.currentId && byId.has(next.watch)) {
      state.watch = next.watch;
      openWatch(next.watch, false);
      apply();
    }
    return;
  }
  if (player.isOpen) {
    player.close();
    return;
  }
  state.watch = null;
  if (channels.length > 0) apply();
});

// ---------- boot ----------

function buildSkeleton(): void {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < 12; i += 1) fragment.append(Object.assign(document.createElement('div'), { className: 'skel-card' }));
  skeleton.replaceChildren(fragment);
}

buildSkeleton();
window.setInterval(() => {
  if (channels.length > 0) {
    renderTuner(currentList.length);
    updateCheckedLabels();
  }
}, 60000);

void init();
