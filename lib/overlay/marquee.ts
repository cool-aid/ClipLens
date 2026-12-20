import { t } from '../i18n';
import type { Rect } from '../types';
import {
  ensureOverlayStyles,
  MARQUEE_ROOT_ID,
  resolveOverlayMountHost,
  syncOverlayMountHost,
  unmountOverlayRoot,
} from './styles';

export { MARQUEE_ROOT_ID };
export const MIN_ROI_SIZE_PX = 8;

export interface MarqueeCallbacks {
  onComplete: (rect: Rect) => void;
  onCancel?: () => void;
}

interface Point {
  x: number;
  y: number;
}

function getViewportBounds(): { width: number; height: number } {
  const width = window.innerWidth || document.documentElement?.clientWidth || 0;
  const height = window.innerHeight || document.documentElement?.clientHeight || 0;
  return { width, height };
}

function clampToViewport(clientX: number, clientY: number): Point {
  const { width, height } = getViewportBounds();
  return {
    x: width > 0 ? Math.min(width, Math.max(0, clientX)) : Math.max(0, clientX),
    y: height > 0 ? Math.min(height, Math.max(0, clientY)) : Math.max(0, clientY),
  };
}

function computeRect(start: Point, end: Point): Rect {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  return {
    x: left,
    y: top,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

/**
 * Manages the full-viewport crosshair ROI marquee scrim used before visible-tab
 * screenshot capture.
 */
export class MarqueeController {
  private rootEl: HTMLDivElement | null = null;
  private boxEl: HTMLDivElement | null = null;
  private hintEl: HTMLDivElement | null = null;
  private dragStart: Point | null = null;
  private callbacks: MarqueeCallbacks | null = null;
  private pendingRafId: number | null = null;
  private completionToken = 0;

  private readonly onDragStart = (event: DragEvent): void => {
    event.preventDefault();
  };

  private readonly onFullscreenChange = (): void => {
    if (!this.rootEl) {
      return;
    }
    // Browsers consume Escape to exit fullscreen without firing keydown, so
    // exiting fullscreen while the marquee is open should cancel cleanly.
    if (!document.fullscreenElement) {
      this.cancel();
      return;
    }
    const target = resolveOverlayMountHost();
    if (!target) {
      this.cancel();
      return;
    }
    syncOverlayMountHost(this.rootEl, target);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (
      event.key === 'Escape' ||
      event.key === 'Esc' ||
      event.code === 'Escape'
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    }
  };

  private readonly onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.cancel();
  };

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0 || !this.rootEl) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const start = clampToViewport(event.clientX, event.clientY);
    this.dragStart = start;
    this.rootEl.setAttribute('data-dragging', 'true');
    this.updateBox({ x: start.x, y: start.y, width: 0, height: 0 });

    window.addEventListener('mousemove', this.onMouseMove, true);
    window.addEventListener('mouseup', this.onMouseUp, true);
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.dragStart) {
      return;
    }
    const current = clampToViewport(event.clientX, event.clientY);
    this.updateBox(computeRect(this.dragStart, current));
  };

  private readonly onMouseUp = (event: MouseEvent): void => {
    if (!this.dragStart || event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const current = clampToViewport(event.clientX, event.clientY);
    const rect = computeRect(this.dragStart, current);

    if (rect.width < MIN_ROI_SIZE_PX || rect.height < MIN_ROI_SIZE_PX) {
      this.cancel();
      return;
    }

    const callbacks = this.callbacks;
    this.cleanupDomAndListeners();

    if (!callbacks) {
      return;
    }

    // Wait two animation frames after removing the scrim so the compositor
    // repaints cleanly before visible-tab screenshot capture runs.
    const token = ++this.completionToken;
    this.pendingRafId = requestAnimationFrame(() => {
      if (token !== this.completionToken) {
        return;
      }
      this.pendingRafId = requestAnimationFrame(() => {
        if (token !== this.completionToken) {
          return;
        }
        this.pendingRafId = null;
        this.callbacks = null;
        callbacks.onComplete(rect);
      });
    });
  };

  isActive(): boolean {
    return this.rootEl !== null || this.pendingRafId !== null;
  }

  start(callbacks: MarqueeCallbacks): void {
    this.cancel();

    const mountTarget = resolveOverlayMountHost();
    if (!mountTarget) {
      return;
    }

    ensureOverlayStyles(document);

    const root = document.createElement('div');
    root.id = MARQUEE_ROOT_ID;
    root.setAttribute('data-dragging', 'false');

    const box = document.createElement('div');
    box.className = 'lenstext-marquee-box';

    const hint = document.createElement('div');
    hint.className = 'lenstext-marquee-hint';
    hint.textContent = t('marqueeHint');

    root.appendChild(box);
    root.appendChild(hint);

    root.addEventListener('mousedown', this.onMouseDown);
    root.addEventListener('dragstart', this.onDragStart);
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('contextmenu', this.onContextMenu, true);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);

    syncOverlayMountHost(root, mountTarget);

    this.rootEl = root;
    this.boxEl = box;
    this.hintEl = hint;
    this.callbacks = callbacks;
    try {
      window.focus();
    } catch {
      // Ignore focus errors in restricted frames.
    }
  }

  /** Updates the marquee hint label after a live UI language change. */
  refreshTranslations(): void {
    if (this.hintEl) {
      this.hintEl.textContent = t('marqueeHint');
    }
  }

  cancel(): void {
    this.completionToken++;
    const hadPendingRaf = this.pendingRafId !== null;
    if (this.pendingRafId !== null) {
      cancelAnimationFrame(this.pendingRafId);
      this.pendingRafId = null;
    }

    const wasActive = this.rootEl !== null || hadPendingRaf;
    const onCancel = this.callbacks?.onCancel;
    this.callbacks = null;
    this.cleanupDomAndListeners();

    if (wasActive && onCancel) {
      onCancel();
    }
  }

  private updateBox(rect: Rect): void {
    if (!this.boxEl) {
      return;
    }
    this.boxEl.style.left = `${rect.x}px`;
    this.boxEl.style.top = `${rect.y}px`;
    this.boxEl.style.width = `${rect.width}px`;
    this.boxEl.style.height = `${rect.height}px`;
  }

  private cleanupDomAndListeners(): void {
    this.dragStart = null;
    window.removeEventListener('mousemove', this.onMouseMove, true);
    window.removeEventListener('mouseup', this.onMouseUp, true);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('contextmenu', this.onContextMenu, true);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);

    if (this.rootEl) {
      this.rootEl.removeEventListener('mousedown', this.onMouseDown);
      this.rootEl.removeEventListener('dragstart', this.onDragStart);
      unmountOverlayRoot(this.rootEl);
      this.rootEl = null;
    }
    this.boxEl = null;
    this.hintEl = null;
  }
}
