// Player dialog: lazy hls.js, native HLS on Safari/iOS, automatic backup sources,
// one retry per source, quality switch, volume, PiP, fullscreen, keyboard/remote keys.

import { el, icon, must, setIcon } from './dom';
import { STATE_LABEL, formatChecked, noteLabel } from './format';
import { loadVolume, saveVolume } from './store';
import type { ChannelModel, SourceState, SourceTuple } from './types';

type StageName = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
type ErrorKind = 'none' | 'sources' | 'playback' | 'unsupported';

interface HlsLike {
  destroy(): void;
  loadSource(url: string): void;
  attachMedia(media: HTMLMediaElement): void;
  on(event: string, listener: (event: string, data: HlsEventData) => void): void;
  startLoad(): void;
  recoverMediaError(): void;
  levels: { height?: number; width?: number; bitrate?: number }[];
  currentLevel: number;
  autoLevelEnabled: boolean;
}

interface HlsEventData {
  fatal?: boolean;
  type?: string;
}

interface HlsModule {
  default: {
    isSupported(): boolean;
    new (config: Record<string, unknown>): HlsLike;
    Events: { MANIFEST_PARSED: string; ERROR: string; LEVEL_SWITCHED: string };
    ErrorTypes: { NETWORK_ERROR: string; MEDIA_ERROR: string };
  };
}

let hlsModule: Promise<HlsModule | null> | null = null;
function importHls(): Promise<HlsModule | null> {
  if (!hlsModule) {
    hlsModule = import('hls.js').catch(() => null) as Promise<HlsModule | null>;
  }
  return hlsModule;
}

export interface PlayerCallbacks {
  getSources(id: string): Promise<SourceTuple[]>;
  onRequestClose(): void;
  onClose(): void;
  onChannelChange(id: string): void;
  onPlayed(id: string): void;
  isFavorite(id: string): boolean;
  onToggleFavorite(id: string): boolean;
  hasPrev(): boolean;
  hasNext(): boolean;
  nextChannel(): ChannelModel | null;
  prevChannel(): ChannelModel | null;
  getCheckedAt(): string;
  /** Other channels from the list the player was opened from. */
  getMoreChannels(): ChannelModel[];
  onPickChannel(id: string): void;
  logoFor(id: string): string | undefined;
  requestLogos(id: string): void;
}

interface Playable {
  url: string;
  state: SourceState;
  note: string;
}

const SOURCE_WATCHDOG_MS = 9000;
const TUNE_BUDGET_MS = 40000;

const STAGE_TEXT = {
  tune: 'Tuning in…',
  retry: 'Retrying this source…',
  buffering: 'Buffering…',
};

export class Player {
  private readonly cb: PlayerCallbacks;
  readonly dialog: HTMLDialogElement;
  private readonly video: HTMLVideoElement;
  private readonly titleEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private readonly favBtn: HTMLButtonElement;
  private readonly stage: HTMLElement;
  private readonly stageLive: HTMLElement;
  private readonly stageStatus: HTMLElement;
  private readonly stageText: HTMLElement;
  private readonly stageError: HTMLElement;
  private readonly stageErrorText: HTMLElement;
  private readonly stageRetry: HTMLButtonElement;
  private readonly stageNext: HTMLButtonElement;
  private readonly bigPlay: HTMLButtonElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly volume: HTMLInputElement;
  private readonly qualityWrap: HTMLElement;
  private readonly quality: HTMLSelectElement;
  private readonly pipBtn: HTMLButtonElement;
  private readonly fullBtn: HTMLButtonElement;
  private readonly sourceEl: HTMLElement;
  private readonly noteEl: HTMLElement;
  private readonly sourcesPanel: HTMLElement;
  private readonly sourcesList: HTMLElement;
  private readonly sourcesCount: HTMLElement;
  private readonly morePanel: HTMLElement;
  private readonly moreList: HTMLElement;
  private sourceBtns: HTMLButtonElement[] = [];

  private channel: ChannelModel | null = null;
  private playable: Playable[] = [];
  private sourceIndex = 0;
  private sourceAttempt = 0;
  private session = 0;
  private hls: HlsLike | null = null;
  private stageName: StageName = 'idle';
  private switching = false;
  private recorded = false;
  private opened = false;
  private watchdog = 0;
  private retryTimer = 0;
  private tuneDeadline = 0;
  private closing = false;

  constructor(cb: PlayerCallbacks) {
    this.cb = cb;
    this.dialog = must<HTMLDialogElement>('player');
    this.video = must<HTMLVideoElement>('video');
    this.titleEl = must('p-title');
    this.subEl = must('p-sub');
    this.favBtn = must<HTMLButtonElement>('p-fav');
    this.stage = must('stage');
    this.stageLive = must('stage-live');
    this.stageStatus = must('stage-status');
    this.stageText = must('stage-text');
    this.stageError = must('stage-error');
    this.stageErrorText = must('stage-error-text');
    this.stageRetry = must<HTMLButtonElement>('stage-retry');
    this.stageNext = must<HTMLButtonElement>('stage-next');
    this.bigPlay = must<HTMLButtonElement>('stage-bigplay');
    this.playBtn = must<HTMLButtonElement>('p-play');
    this.prevBtn = must<HTMLButtonElement>('p-prev');
    this.nextBtn = must<HTMLButtonElement>('p-next');
    this.muteBtn = must<HTMLButtonElement>('p-mute');
    this.volume = must<HTMLInputElement>('p-volume');
    this.qualityWrap = must('quality-wrap');
    this.quality = must<HTMLSelectElement>('p-quality');
    this.pipBtn = must<HTMLButtonElement>('p-pip');
    this.fullBtn = must<HTMLButtonElement>('p-full');
    this.sourceEl = must('p-source');
    this.noteEl = must('p-note');
    this.sourcesPanel = must('p-sources-panel');
    this.sourcesList = must('p-sources');
    this.sourcesCount = must('p-sources-count');
    this.morePanel = must('p-more-panel');
    this.moreList = must('p-more');

    this.bindDom();
    this.setupPip();
    const storedVolume = loadVolume();
    this.video.volume = storedVolume;
    this.volume.value = String(storedVolume);
    this.syncVolumeUi();
  }

  get isOpen(): boolean {
    return this.opened;
  }

  get currentId(): string | null {
    return this.channel?.id ?? null;
  }

  /** Open the dialog for a channel and start playback (sources load lazily). */
  async playChannel(channel: ChannelModel): Promise<void> {
    this.channel = channel;
    this.recorded = false;
    this.closing = false;
    this.opened = true;
    this.playable = [];
    this.sourceIndex = 0;
    this.sourceAttempt = 0;
    this.cb.onChannelChange(channel.id);
    this.titleEl.textContent = channel.name;
    this.subEl.dataset.state = channel.best;
    this.subEl.textContent = `${channel.group}${channel.countryName ? ` · ${channel.countryName}` : ''} · ${STATE_LABEL[channel.best]}`;
    document.title = `${channel.name} — BUG TV`;
    this.syncFavorite();
    this.syncNav();
    this.qualityWrap.hidden = true;
    this.bigPlay.hidden = true;
    this.stageError.hidden = true;
    this.resetPanels();
    this.renderMore();
    this.clearSource();
    this.setStage('loading', 'Loading sources…');
    this.sourceEl.textContent = 'Loading sources…';
    this.noteEl.textContent = '';

    if (!this.dialog.open) {
      if (typeof this.dialog.showModal === 'function') this.dialog.showModal();
      else this.dialog.setAttribute('open', '');
      // Focus the stage (not the Back button) so Space/K control playback.
      this.stage.focus({ preventScroll: true });
    }
    this.dialog.scrollTop = 0;

    const id = channel.id;
    const session = this.session;
    let sources: SourceTuple[];
    try {
      sources = await this.cb.getSources(id);
    } catch {
      if (session !== this.session || this.channel?.id !== id || !this.opened) return;
      this.showError('Could not load the source list. Check your connection and try again.', 'sources');
      return;
    }
    if (session !== this.session || this.channel?.id !== id || !this.opened) return;
    this.loadSources(sources);
  }

  /** Close from code (history back, popstate, or after the main handler asked for it). */
  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.session += 1;
    window.clearTimeout(this.retryTimer);
    this.clearWatchdog();
    this.destroyHls();
    this.switching = true;
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {
      /* ignore */
    }
    this.switching = false;
    this.setStage('idle');
    if (this.dialog.open) this.dialog.close();
    document.title = 'BUG TV — Live Channels';
    this.channel = null;
    this.playable = [];
    this.resetPanels();
    this.cb.onClose();
  }

  /** Re-draw logos in the "More channels" strip after a logo bucket loads. */
  refreshLogos(): void {
    if (this.opened && this.channel) this.renderMore();
  }

  private resetPanels(): void {
    this.sourcesPanel.hidden = true;
    this.morePanel.hidden = true;
    this.sourceBtns = [];
    this.sourcesList.replaceChildren();
    this.moreList.replaceChildren();
  }

  /** Close only when the browser already closed the dialog (e.g. native close). */
  private handleNativeClose(): void {
    if (this.closing) return;
    if (this.opened) this.close();
  }

  private loadSources(sources: SourceTuple[]): void {
    const httpsPage = location.protocol === 'https:';
    const playable: Playable[] = [];
    let skippedNote = '';
    for (const source of sources) {
      const [url, state, , , note] = source;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        continue;
      }
      const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      const mixed = httpsPage && parsed.protocol === 'http:';
      const isDash = /\.mpd$/i.test(parsed.pathname);
      if (state === 'incompatible' || !isHttp || mixed || isDash) {
        if (!skippedNote) skippedNote = mixed ? 'http' : note || (isDash ? 'dash' : 'scheme');
        continue;
      }
      playable.push({ url, state, note });
    }
    this.playable = playable;
    this.renderSources();
    if (playable.length === 0) {
      const reason = skippedNote ? ` (${noteLabel(skippedNote)})` : '';
      this.showError(`No browser-playable source for this channel${reason}.`, 'unsupported');
      this.sourceEl.textContent = `0 of ${sources.length} sources usable in this browser`;
      return;
    }
    this.tuneDeadline = Date.now() + TUNE_BUDGET_MS;
    this.attemptSource(0, 0);
  }

  // ---------- sources panel ----------

  private renderSources(): void {
    const total = this.playable.length;
    if (total < 2) {
      this.sourcesPanel.hidden = true;
      this.sourcesList.replaceChildren();
      this.sourceBtns = [];
      return;
    }
    const fragment = document.createDocumentFragment();
    this.sourceBtns = [];
    this.playable.forEach((source, index) => {
      const row = el('button', 'source-row');
      row.type = 'button';
      row.dataset.index = String(index);
      row.setAttribute('aria-label', `Play source ${index + 1} of ${total}`);
      const num = el('span', 'source-num', String(index + 1).padStart(2, '0'));
      num.setAttribute('aria-hidden', 'true');
      const text = el('span', 'source-text');
      const title = el('span', 'source-title', `Source ${index + 1} · ${index === 0 ? 'primary' : 'backup'}`);
      const note = el('span', 'source-note', `${STATE_LABEL[source.state]} · ${noteLabel(source.note)}`);
      text.append(title, note);
      row.append(num, text);
      this.sourceBtns.push(row);
      fragment.append(row);
    });
    this.sourcesList.replaceChildren(fragment);
    this.sourcesCount.textContent = `${total} usable in this browser`;
    this.sourcesPanel.hidden = false;
    this.syncSourceList();
  }

  private syncSourceList(): void {
    this.sourceBtns.forEach((row, index) => {
      if (index === this.sourceIndex) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    });
  }

  private onSourcePick(index: number): void {
    if (!Number.isFinite(index) || !this.playable[index]) return;
    if (index === this.sourceIndex && this.stageName !== 'error') return;
    this.tuneDeadline = Date.now() + TUNE_BUDGET_MS;
    this.attemptSource(index, 0);
  }

  // ---------- more channels strip ----------

  private renderMore(): void {
    const channel = this.channel;
    const items = channel ? this.cb.getMoreChannels() : [];
    if (!channel || items.length === 0) {
      this.morePanel.hidden = true;
      this.moreList.replaceChildren();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const focusId = active && this.moreList.contains(active) ? active.dataset.id : undefined;
    const fragment = document.createDocumentFragment();
    for (const item of items) fragment.append(this.buildMoreCard(item));
    this.moreList.replaceChildren(fragment);
    this.morePanel.hidden = false;
    if (focusId) {
      this.moreList.querySelector<HTMLElement>(`.more-card[data-id="${focusId}"]`)?.focus({ preventScroll: true });
    }
  }

  private buildMoreCard(channel: ChannelModel): HTMLButtonElement {
    const card = el('button', 'more-card');
    card.type = 'button';
    card.dataset.id = channel.id;
    card.dataset.state = channel.best;
    card.setAttribute('aria-label', `Play ${channel.name}`);

    const logoBox = el('span', 'more-logo');
    logoBox.setAttribute('aria-hidden', 'true');
    const logo = this.cb.logoFor(channel.id);
    if (logo) {
      const img = new Image(34, 34);
      img.src = logo;
      img.alt = '';
      img.width = 34;
      img.height = 34;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => logoBox.classList.add('is-broken'), { once: true });
      logoBox.append(img);
    } else {
      this.cb.requestLogos(channel.id);
    }
    logoBox.append(el('span', 'card-mono', channel.monogram));

    const text = el('span', 'more-text');
    const name = el('span', 'more-name', channel.name);
    name.title = channel.name;
    const meta = el('span', 'more-meta');
    const dot = el('span', 'state-dot');
    dot.dataset.state = channel.best;
    dot.setAttribute('aria-hidden', 'true');
    const state = el('span', 'state-text', STATE_LABEL[channel.best]);
    const cat = el('span', 'card-cat', ` · ${channel.group}`);
    meta.append(dot, state, cat);
    text.append(name, meta);

    card.append(logoBox, text);
    return card;
  }

  // ---------- playback ----------

  private attemptSource(index: number, attempt: number): void {
    if (!this.opened) return;
    if (this.tuneDeadline > 0 && Date.now() > this.tuneDeadline) {
      this.showError('This channel did not start in time. Try again or pick another channel.', 'playback');
      return;
    }
    const source = this.playable[index];
    if (!source) {
      this.showError(this.failedText(), 'playback');
      return;
    }
    this.clearSource();
    this.sourceIndex = index;
    this.sourceAttempt = attempt;
    const session = this.session;
    this.stageError.hidden = true;
    this.bigPlay.hidden = true;
    const backup = index > 0 && this.playable.length > 1;
    this.setStage('loading', backup ? `Trying backup ${index + 1} of ${this.playable.length}…` : STAGE_TEXT.tune);
    this.syncSourceList();
    this.updateSourceLine();
    this.startWatchdog(session, SOURCE_WATCHDOG_MS);

    let pathname = '';
    try {
      pathname = new URL(source.url).pathname.toLowerCase();
    } catch {
      pathname = '';
    }
    if (/\.(mp4|m4v|webm)$/.test(pathname)) {
      this.directPlay(source.url, session);
    } else {
      void this.hlsPlay(source.url, session);
    }
  }

  private async hlsPlay(url: string, session: number): Promise<void> {
    const mod = await importHls();
    if (session !== this.session || !this.opened) return;
    const Hls = mod?.default;
    if (Hls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        backBufferLength: 30,
        maxBufferLength: 20,
        capLevelToPlayerSize: true,
        manifestLoadingTimeOut: 6000,
        manifestLoadingMaxRetry: 0,
        levelLoadingTimeOut: 6000,
        levelLoadingMaxRetry: 1,
        fragLoadingTimeOut: 8000,
        fragLoadingMaxRetry: 1,
        startFragPrefetch: true,
      });
      this.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (session !== this.session) return;
        this.buildQuality();
        this.tryPlay(session);
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, () => {
        if (session === this.session) this.syncQuality();
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (session !== this.session || !data || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try {
            hls.recoverMediaError();
          } catch {
            this.handleFailure(session);
          }
        } else {
          this.handleFailure(session);
        }
      });
      hls.loadSource(url);
      hls.attachMedia(this.video);
      return;
    }
    if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.directPlay(url, session);
      return;
    }
    this.showError('This browser cannot play HLS streams.', 'unsupported');
  }

  private directPlay(url: string, session: number): void {
    if (session !== this.session) return;
    this.video.src = url;
    this.video.load();
    this.tryPlay(session);
  }

  private tryPlay(session: number): void {
    const promise = this.video.play();
    if (!promise) return;
    promise.catch((err: unknown) => {
      if (session !== this.session || !this.opened) return;
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError') {
        this.clearWatchdog();
        this.setStage('paused');
        this.bigPlay.hidden = false;
        this.bigPlay.focus({ preventScroll: true });
        return;
      }
      if (name === 'AbortError') return;
      this.handleFailure(session);
    });
  }

  private handleFailure(session: number): void {
    if (session !== this.session || !this.opened) return;
    this.clearWatchdog();
    this.clearSource();
    window.clearTimeout(this.retryTimer);
    const index = this.sourceIndex;
    // One quick retry for the first source (or the only source); backups are tried once.
    const retrySame = this.sourceAttempt < 1 && (this.playable.length === 1 || index === 0);
    if (retrySame) {
      this.setStage('loading', STAGE_TEXT.retry);
      this.sourceIndex = index;
      this.sourceAttempt += 1;
      this.retryTimer = window.setTimeout(() => {
        if (this.opened) this.attemptSource(index, this.sourceAttempt);
      }, 500);
      return;
    }
    if (index + 1 < this.playable.length) {
      const next = index + 1;
      this.setStage('loading', `Trying backup ${next + 1} of ${this.playable.length}…`);
      this.updateSourceLine(next);
      this.retryTimer = window.setTimeout(() => {
        if (this.opened) this.attemptSource(next, 0);
      }, 250);
      return;
    }
    this.showError(this.failedText(), 'playback');
  }

  private failedText(): string {
    const tried = this.playable.length;
    const tail = this.cb.hasNext() ? ' Try the next channel.' : '';
    return `This channel did not start. ${tried} source${tried === 1 ? '' : 's'} tried.${tail}`;
  }

  private clearSource(): void {
    this.session += 1;
    this.clearWatchdog();
    this.destroyHls();
    this.qualityWrap.hidden = true;
    this.quality.replaceChildren();
    this.switching = true;
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {
      /* ignore */
    }
    this.switching = false;
  }

  private destroyHls(): void {
    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {
        /* ignore */
      }
      this.hls = null;
    }
  }

  private startWatchdog(session: number, ms: number): void {
    this.clearWatchdog();
    this.watchdog = window.setTimeout(() => {
      if (session === this.session) this.handleFailure(session);
    }, ms);
  }

  private clearWatchdog(): void {
    if (this.watchdog) {
      window.clearTimeout(this.watchdog);
      this.watchdog = 0;
    }
  }

  // ---------- UI state ----------

  private setStage(stage: StageName, text?: string): void {
    this.stageName = stage;
    const loading = stage === 'loading';
    this.stageStatus.hidden = !loading;
    if (loading) this.stageText.textContent = text ?? STAGE_TEXT.tune;
    if (stage === 'error') {
      this.stageStatus.hidden = true;
    } else {
      this.stageError.hidden = true;
    }
    if (stage !== 'paused') this.bigPlay.hidden = true;
    this.stageLive.hidden = stage !== 'playing';
    this.stage.dataset.stage = stage;
    this.syncPlayButton();
  }

  private showError(message: string, kind: ErrorKind): void {
    this.clearWatchdog();
    window.clearTimeout(this.retryTimer);
    this.stageName = 'error';
    this.stageErrorText.textContent = message;
    this.stageStatus.hidden = true;
    this.stageError.hidden = false;
    this.bigPlay.hidden = true;
    this.stageRetry.hidden = kind === 'unsupported';
    this.stageNext.hidden = !this.cb.hasNext();
    this.stageLive.hidden = true;
    this.stage.dataset.stage = 'error';
    this.syncPlayButton();
    (kind === 'unsupported' && this.cb.hasNext() ? this.stageNext : this.stageRetry).focus({ preventScroll: true });
  }

  private syncPlayButton(): void {
    const playing = this.stageName === 'playing';
    setIcon(this.playBtn, playing ? 'pause' : 'play');
    this.playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }

  private updateSourceLine(index = this.sourceIndex): void {
    const total = this.playable.length;
    const current = this.playable[index];
    if (!current) return;
    const parts = [`Source ${index + 1} of ${total}`];
    if (index > 0) parts.push('using backup');
    else if (total > 1) parts.push(`${total - 1} backup${total > 2 ? 's' : ''}`);
    parts.push(noteLabel(current.note));
    this.sourceEl.textContent = parts.join(' · ');
    const checked = formatChecked(this.cb.getCheckedAt());
    this.noteEl.textContent = `Checked ${checked.relative}${checked.stamp !== 'unknown' ? ` (${checked.stamp})` : ''}`;
  }

  private syncFavorite(): void {
    if (!this.channel) return;
    this.decorateFavorite(this.cb.isFavorite(this.channel.id));
  }

  private decorateFavorite(isFavorite: boolean): void {
    setIcon(this.favBtn, isFavorite ? 'star-on' : 'star');
    this.favBtn.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
    const name = this.channel?.name ?? 'channel';
    this.favBtn.setAttribute('aria-label', isFavorite ? `Remove ${name} from favorites` : `Add ${name} to favorites`);
  }

  private syncNav(): void {
    this.prevBtn.disabled = !this.cb.hasPrev();
    this.nextBtn.disabled = !this.cb.hasNext();
  }

  // ---------- quality ----------

  private buildQuality(): void {
    const hls = this.hls;
    const levels = hls?.levels ?? [];
    const heights = new Set<number>();
    for (const level of levels) {
      if (level.height) heights.add(level.height);
    }
    const options = [...heights].sort((a, b) => b - a);
    if (!hls || options.length < 2) {
      this.qualityWrap.hidden = true;
      return;
    }
    this.quality.replaceChildren();
    const auto = document.createElement('option');
    auto.value = '-1';
    auto.textContent = 'Auto';
    this.quality.append(auto);
    for (const height of options) {
      const option = document.createElement('option');
      option.value = String(height);
      option.textContent = `${height}p`;
      this.quality.append(option);
    }
    this.qualityWrap.hidden = false;
    this.syncQuality();
  }

  private syncQuality(): void {
    const hls = this.hls;
    if (!hls) return;
    this.quality.value = hls.autoLevelEnabled ? '-1' : String(hls.levels[hls.currentLevel]?.height ?? '');
  }

  private onQualityChange(): void {
    const hls = this.hls;
    if (!hls) return;
    const value = Number(this.quality.value);
    if (value === -1) {
      hls.currentLevel = -1;
      return;
    }
    const index = hls.levels.findIndex((level) => level.height === value);
    if (index >= 0) hls.currentLevel = index;
  }

  // ---------- volume ----------

  private syncVolumeUi(): void {
    const muted = this.video.muted || this.video.volume === 0;
    setIcon(this.muteBtn, muted ? 'mute' : 'volume');
    this.muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    this.muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    this.volume.value = String(this.video.muted ? 0 : this.video.volume);
    this.volume.style.setProperty('--fill', `${(this.video.muted ? 0 : this.video.volume) * 100}%`);
  }

  private toggleMute(): void {
    this.video.muted = !this.video.muted;
    if (!this.video.muted && this.video.volume === 0) this.video.volume = 0.5;
    this.syncVolumeUi();
  }

  private setVolume(value: number): void {
    const v = Math.min(1, Math.max(0, value));
    this.video.volume = v;
    this.video.muted = v === 0;
    saveVolume(v);
    this.syncVolumeUi();
  }

  private togglePlay(): void {
    if (!this.channel) return;
    if (this.stageName === 'error') {
      this.retry();
      return;
    }
    if (this.stageName === 'paused') {
      this.bigPlay.hidden = true;
      const session = this.session;
      this.setStage('loading', STAGE_TEXT.tune);
      this.startWatchdog(session, 15000);
      this.tryPlay(session);
      return;
    }
    if (this.video.paused) {
      const session = this.session;
      this.setStage('loading', STAGE_TEXT.tune);
      this.startWatchdog(session, 15000);
      this.tryPlay(session);
    } else {
      this.video.pause();
    }
  }

  private retry(): void {
    window.clearTimeout(this.retryTimer);
    this.stageError.hidden = true;
    if (this.playable.length === 0) {
      const channel = this.channel;
      if (channel) void this.playChannel(channel);
      return;
    }
    this.attemptSource(0, 0);
  }

  private goNext(): void {
    const next = this.cb.nextChannel();
    if (next) void this.playChannel(next);
  }

  private goPrev(): void {
    const prev = this.cb.prevChannel();
    if (prev) void this.playChannel(prev);
  }

  // ---------- PiP / fullscreen ----------

  private setupPip(): void {
    const supported =
      typeof document !== 'undefined' &&
      'pictureInPictureEnabled' in document &&
      document.pictureInPictureEnabled === true &&
      typeof this.video.requestPictureInPicture === 'function';
    if (!supported) {
      this.pipBtn.hidden = true;
      return;
    }
    this.pipBtn.addEventListener('click', () => {
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => {});
      } else if (this.video.readyState >= 2) {
        void this.video.requestPictureInPicture().catch(() => {});
      }
    });
    this.video.addEventListener('enterpictureinpicture', () => {
      this.pipBtn.setAttribute('aria-pressed', 'true');
      this.pipBtn.setAttribute('aria-label', 'Exit picture in picture');
    });
    this.video.addEventListener('leavepictureinpicture', () => {
      this.pipBtn.setAttribute('aria-pressed', 'false');
      this.pipBtn.setAttribute('aria-label', 'Picture in picture');
    });
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (typeof this.dialog.requestFullscreen === 'function') {
      void this.dialog.requestFullscreen().catch(() => {});
      return;
    }
    const fallback = this.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    fallback.webkitEnterFullscreen?.();
  }

  private syncFullscreenUi(): void {
    const active = Boolean(document.fullscreenElement);
    setIcon(this.fullBtn, active ? 'full-exit' : 'full');
    this.fullBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Fullscreen');
    this.fullBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  // ---------- events ----------

  private bindDom(): void {
    this.dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.cb.onRequestClose();
    });
    this.dialog.addEventListener('close', () => this.handleNativeClose());
    this.dialog.addEventListener('click', (event) => {
      // Click on the backdrop (outside .player-inner) closes on desktop.
      if (event.target === this.dialog) this.cb.onRequestClose();
    });
    this.dialog.addEventListener('keydown', this.onKeyDown);

    must('p-back').addEventListener('click', () => this.cb.onRequestClose());
    this.stageBigPlayInit();
    this.bigPlay.addEventListener('click', () => this.togglePlay());
    this.playBtn.addEventListener('click', () => this.togglePlay());
    this.prevBtn.addEventListener('click', () => this.goPrev());
    this.nextBtn.addEventListener('click', () => this.goNext());
    this.muteBtn.addEventListener('click', () => this.toggleMute());
    this.volume.addEventListener('input', () => this.setVolume(Number(this.volume.value)));
    this.quality.addEventListener('change', () => this.onQualityChange());
    this.fullBtn.addEventListener('click', () => this.toggleFullscreen());
    this.favBtn.addEventListener('click', () => {
      if (!this.channel) return;
      const isFavorite = this.cb.onToggleFavorite(this.channel.id);
      this.decorateFavorite(isFavorite);
    });
    this.stageRetry.addEventListener('click', () => this.retry());
    this.stageNext.addEventListener('click', () => this.goNext());
    this.sourcesList.addEventListener('click', (event) => {
      const row = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.source-row');
      if (!row) return;
      this.onSourcePick(Number(row.dataset.index));
    });
    this.moreList.addEventListener('click', (event) => {
      const card = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.more-card');
      const id = card?.dataset.id;
      if (id) this.cb.onPickChannel(id);
    });
    this.stage.addEventListener('dblclick', () => {
      if (this.stageName === 'playing' || this.stageName === 'paused') this.toggleFullscreen();
    });

    this.video.addEventListener('playing', () => {
      if (!this.opened) return;
      this.clearWatchdog();
      this.tuneDeadline = 0;
      this.setStage('playing');
      if (!this.recorded && this.channel) {
        this.recorded = true;
        this.cb.onPlayed(this.channel.id);
      }
    });
    this.video.addEventListener('waiting', () => {
      if (!this.opened || this.switching) return;
      if (this.stageName === 'playing' || this.stageName === 'loading') {
        this.setStage('loading', STAGE_TEXT.buffering);
        this.startWatchdog(this.session, 15000);
      }
    });
    this.video.addEventListener('pause', () => {
      if (!this.opened || this.switching) return;
      if (this.stageName === 'playing') this.setStage('paused');
    });
    this.video.addEventListener('error', () => {
      if (!this.opened || this.switching) return;
      if (!this.video.getAttribute('src')) return;
      this.handleFailure(this.session);
    });
    this.video.addEventListener('volumechange', () => this.syncVolumeUi());
    document.addEventListener('fullscreenchange', () => this.syncFullscreenUi());
  }

  private stageBigPlayInit(): void {
    this.bigPlay.append(icon('play', 28));
    this.bigPlay.hidden = true;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.opened) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName ?? '';
    const isForm = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    if (isForm) return;
    const isButton = tag === 'BUTTON' || tag === 'A';
    switch (event.key) {
      case ' ':
      case 'k':
      case 'K':
        if (isButton) return;
        event.preventDefault();
        this.togglePlay();
        break;
      case 'm':
      case 'M':
        event.preventDefault();
        this.toggleMute();
        break;
      case 'f':
      case 'F':
        event.preventDefault();
        this.toggleFullscreen();
        break;
      case 'p':
      case 'P':
        if (!this.pipBtn.hidden) this.pipBtn.click();
        break;
      case 'ArrowLeft':
        if (this.cb.hasPrev()) {
          event.preventDefault();
          this.goPrev();
        }
        break;
      case 'ArrowRight':
        if (this.cb.hasNext()) {
          event.preventDefault();
          this.goNext();
        }
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.setVolume(this.video.muted ? 0.1 : this.video.volume + 0.05);
        break;
      case 'ArrowDown':
        event.preventDefault();
        this.setVolume((this.video.muted ? 0 : this.video.volume) - 0.05);
        break;
      default:
        break;
    }
  };
}
