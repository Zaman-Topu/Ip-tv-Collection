// Virtualized channel grid: only visible rows exist in the DOM.
// Cards are rebuilt on row/column/logo changes; channel text is set with textContent.

import { el, icon, setIcon } from './dom';
import { STATE_LABEL } from './format';
import type { ChannelModel } from './types';

const CARD_H = 118;
const GAP_SMALL = 10;
const GAP_LARGE = 12;
const MIN_CARD = 156;
const MAX_COLS = 6;
const OVERSCAN_ROWS = 2;

export interface GridCallbacks {
  onPlay: (id: string) => void;
  onPrefetch: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  isFavorite: (id: string) => boolean;
  logoFor: (id: string) => string | undefined;
  requestLogos: (id: string) => void;
}

export class ChannelGrid {
  private readonly root: HTMLElement;
  private readonly sizer: HTMLDivElement;
  private readonly win: HTMLDivElement;
  private readonly cb: GridCallbacks;

  private items: ChannelModel[] = [];
  private cols = 2;
  private gap = GAP_SMALL;
  private rowH = CARD_H + GAP_SMALL;

  private startRow = -1;
  private endRow = -1;
  private lastCols = -1;
  private logoVersion = 0;
  private renderedLogoVersion = -1;

  private raf = 0;
  private ro: ResizeObserver | null = null;
  private pendingFocus: number | null = null;

  constructor(root: HTMLElement, cb: GridCallbacks) {
    this.root = root;
    this.cb = cb;
    this.sizer = el('div', 'grid-sizer');
    this.sizer.setAttribute('aria-hidden', 'true');
    this.win = el('div', 'grid-window');
    this.root.replaceChildren(this.sizer, this.win);

    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('keydown', this.onKeyDown);
    this.win.addEventListener('pointerdown', this.onPointerDown, { passive: true });
    this.win.addEventListener('focusin', this.onFocusIn);
    this.win.addEventListener('error', this.onImageError, true);
    window.addEventListener('scroll', this.onScroll, { passive: true });

    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => {
        if (this.root.clientWidth > 0) this.render(true);
      });
      this.ro.observe(this.root);
    } else {
      window.addEventListener('resize', this.onResize);
    }
  }

  destroy(): void {
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('resize', this.onResize);
    this.ro?.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
  }

  setItems(items: ChannelModel[]): void {
    this.items = items;
    this.startRow = -1;
    this.endRow = -1;
    this.pendingFocus = null;
    this.render(true);
  }

  refreshLogos(): void {
    this.logoVersion += 1;
    this.render(true);
  }

  updateFavorite(id: string, isFavorite: boolean): void {
    const buttons = this.win.querySelectorAll<HTMLButtonElement>('.card-fav');
    for (const button of buttons) {
      if (button.dataset.id !== id) continue;
      this.decorateFavorite(button, isFavorite);
    }
  }

  /** Focus a visible card by channel id, or scroll to it when needed. */
  focusCardById(id: string): void {
    const card = this.win.querySelector<HTMLElement>(`.card-main[data-id="${id}"]`);
    if (card) {
      card.focus({ preventScroll: true });
      return;
    }
    const index = this.items.findIndex((item) => item.id === id);
    if (index >= 0) this.focusIndex(index);
  }

  /** Move focus to the card at index (keyboard / TV remote navigation). */
  focusIndex(index: number): void {
    if (index < 0 || index >= this.items.length) return;
    this.pendingFocus = index;
    const row = Math.floor(index / this.cols);
    const gridTop = this.root.getBoundingClientRect().top + window.scrollY;
    const top = gridTop + row * this.rowH;
    const visibleTop = window.scrollY;
    const visibleBottom = visibleTop + window.innerHeight;
    if (top < visibleTop + 96 || top + CARD_H > visibleBottom) {
      window.scrollTo({ top: Math.max(0, top - 96), behavior: 'auto' });
    }
    this.render(true);
    if (this.pendingFocus !== null) {
      requestAnimationFrame(() => {
        if (this.pendingFocus !== null) this.render(true);
      });
    }
  }

  private onResize = (): void => {
    this.render(true);
  };

  private onScroll = (): void => {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  };

  private onClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const fav = target.closest<HTMLButtonElement>('.card-fav');
    if (fav && fav.dataset.id) {
      event.preventDefault();
      this.cb.onToggleFavorite(fav.dataset.id);
      return;
    }
    const play = target.closest<HTMLButtonElement>('.card-main');
    if (play && play.dataset.id) {
      event.preventDefault();
      this.cb.onPlay(play.dataset.id);
    }
  };

  private onPointerDown = (event: PointerEvent): void => {
    const target = event.target as HTMLElement | null;
    const play = target?.closest<HTMLElement>('.card-main');
    if (play?.dataset.id) this.cb.onPrefetch(play.dataset.id);
  };

  private onFocusIn = (event: FocusEvent): void => {
    const target = event.target as HTMLElement | null;
    const play = target?.closest<HTMLElement>('.card-main');
    if (play?.dataset.id) this.cb.onPrefetch(play.dataset.id);
  };

  private onImageError = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (target instanceof HTMLImageElement) {
      target.closest('.card-logo')?.classList.add('is-broken');
    }
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const card = target?.closest<HTMLElement>('.card-main');
    if (!card) return;
    const index = Number(card.dataset.index);
    if (!Number.isFinite(index)) return;
    const last = this.items.length - 1;
    let next = index;
    switch (event.key) {
      case 'ArrowRight':
        next = index + 1;
        break;
      case 'ArrowLeft':
        next = index - 1;
        break;
      case 'ArrowDown':
        next = index + this.cols;
        break;
      case 'ArrowUp':
        next = index - this.cols;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (next < 0 || next > last) return;
    this.focusIndex(next);
  };

  private metrics(width: number): void {
    this.gap = width >= 640 ? GAP_LARGE : GAP_SMALL;
    const cols = Math.max(2, Math.min(MAX_COLS, Math.floor((width + this.gap) / (MIN_CARD + this.gap))));
    this.cols = cols;
    this.rowH = CARD_H + this.gap;
    this.root.style.setProperty('--grid-gap', `${this.gap}px`);
  }

  private render(force = false): void {
    const width = this.root.clientWidth;
    if (width <= 0) return;
    this.metrics(width);

    const count = this.items.length;
    const totalRows = Math.ceil(count / this.cols);
    if (count === 0) {
      this.sizer.style.height = '0px';
      if (this.startRow !== 0 || this.win.childElementCount !== 0) {
        this.win.replaceChildren();
        this.startRow = 0;
        this.endRow = 0;
      }
      return;
    }

    const gridTop = this.root.getBoundingClientRect().top + window.scrollY;
    const offset = window.scrollY - gridTop;
    const firstVisible = Math.floor(Math.max(0, offset) / this.rowH);
    const start = Math.min(totalRows - 1, Math.max(0, firstVisible - OVERSCAN_ROWS));
    const rowsInView = Math.ceil(window.innerHeight / this.rowH) + 2;
    const end = Math.min(totalRows, firstVisible + rowsInView + OVERSCAN_ROWS);

    if (!force && start === this.startRow && end === this.endRow && this.cols === this.lastCols && this.logoVersion === this.renderedLogoVersion) {
      return;
    }

    this.sizer.style.height = `${Math.max(0, totalRows * this.rowH - this.gap)}px`;
    this.win.style.transform = `translateY(${start * this.rowH}px)`;
    this.win.style.gridTemplateColumns = `repeat(${this.cols}, minmax(0, 1fr))`;

    const fragment = document.createDocumentFragment();
    const from = start * this.cols;
    const to = Math.min(count, end * this.cols);
    for (let i = from; i < to; i += 1) {
      const channel = this.items[i];
      if (channel) fragment.append(this.buildCard(channel, i));
    }
    this.win.replaceChildren(fragment);

    this.startRow = start;
    this.endRow = end;
    this.lastCols = this.cols;
    this.renderedLogoVersion = this.logoVersion;

    if (this.pendingFocus !== null) {
      const target = this.win.querySelector<HTMLElement>(`.card-main[data-index="${this.pendingFocus}"]`);
      if (target) {
        target.focus({ preventScroll: true });
        this.pendingFocus = null;
      }
    }
  }

  private buildCard(channel: ChannelModel, index: number): HTMLElement {
    const article = el('article', 'card');
    article.dataset.state = channel.best;

    const main = el('button', 'card-main');
    main.type = 'button';
    main.dataset.id = channel.id;
    main.dataset.index = String(index);
    main.setAttribute('aria-label', `Play ${channel.name}`);

    const logoBox = el('span', 'card-logo');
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

    const name = el('span', 'card-name', channel.name);
    name.title = channel.name;

    const meta = el('span', 'card-meta');
    const dot = el('span', 'state-dot');
    dot.dataset.state = channel.best;
    dot.setAttribute('aria-hidden', 'true');
    const state = el('span', 'state-text', STATE_LABEL[channel.best]);
    const tail = el('span', 'card-cat', ` · ${channel.group}`);
    meta.append(dot, state, tail);

    main.append(logoBox, name, meta);

    const fav = el('button', 'card-fav');
    fav.type = 'button';
    fav.dataset.id = channel.id;
    this.decorateFavorite(fav, this.cb.isFavorite(channel.id));
    fav.append(icon('star', 16));

    article.append(main, fav);
    return article;
  }

  private decorateFavorite(button: HTMLButtonElement, isFavorite: boolean): void {
    setIcon(button, isFavorite ? 'star-on' : 'star');
    button.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
    const card = button.closest('.card');
    const name = card?.querySelector('.card-name')?.textContent ?? 'channel';
    button.setAttribute('aria-label', isFavorite ? `Remove ${name} from favorites` : `Add ${name} to favorites`);
  }
}
