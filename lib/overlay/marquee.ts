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

function clampToViewport(clientX: number, clientY: number): Point {
  const w = window.innerWidth || document.documentElement?.clientWidth || 0;
  const h = window.innerHeight || document.documentElement?.clientHeight || 0;
  return {
    x: w > 0 ? Math.min(w, Math.max(0, clientX)) : Math.max(0, clientX),
    y: h > 0 ? Math.min(h, Math.max(0, clientY)) : Math.max(0, clientY),
  };
}

const computeRect = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(b.x - a.x),
  height: Math.abs(b.y - a.y),
});

export class MarqueeController {
  private rootEl: HTMLDivElement | null = null;
  private boxEl: HTMLDivElement | null = null;
  private hintEl: HTMLDivElement | null = null;
  private dragStart: Point | null = null;
  private callbacks: MarqueeCallbacks | null = null;
  private pendingRafId: number | null = null;
  private completionToken = 0;

  private readonly onDragStart = (e: DragEvent): void => e.preventDefault();

  private readonly onFullscreenChange = (): void => {
    if (!this.rootEl) return;
    const target = document.fullscreenElement ? resolveOverlayMountHost() : null;
    if (!target) this.cancel();
    else syncOverlayMountHost(this.rootEl, target);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.cancel();
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0 || !this.rootEl) return;
    e.preventDefault();
    e.stopPropagation();
    this.dragStart = clampToViewport(e.clientX, e.clientY);
    this.rootEl.setAttribute('data-dragging', 'true');
    this.updateBox({ x: this.dragStart.x, y: this.dragStart.y, width: 0, height: 0 });
    window.addEventListener('mousemove', this.onMouseMove, true);
    window.addEventListener('mouseup', this.onMouseUp, true);
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (this.dragStart) this.updateBox(computeRect(this.dragStart, clampToViewport(e.clientX, e.clientY)));
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (!this.dragStart || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = computeRect(this.dragStart, clampToViewport(e.clientX, e.clientY));
    if (rect.width < MIN_ROI_SIZE_PX || rect.height < MIN_ROI_SIZE_PX) {
      this.cancel();
      return;
    }

    const callbacks = this.callbacks;
    this.cleanupDomAndListeners();
    if (!callbacks) return;

    const token = ++this.completionToken;
    this.pendingRafId = requestAnimationFrame(() => {
      if (token !== this.completionToken) return;
      this.pendingRafId = requestAnimationFrame(() => {
        if (token !== this.completionToken) return;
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
    if (!mountTarget) return;

    ensureOverlayStyles(document);
    const root = document.createElement('div');
    root.id = MARQUEE_ROOT_ID;
    root.setAttribute('data-dragging', 'false');

    const box = document.createElement('div');
    box.className = 'cliplens-marquee-box';
    const hint = document.createElement('div');
    hint.className = 'cliplens-marquee-hint';
    hint.textContent = t('marqueeHint');
    root.append(box, hint);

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
    } catch {}
  }

  refreshTranslations(): void {
    if (this.hintEl) this.hintEl.textContent = t('marqueeHint');
  }

  cancel(): void {
    this.completionToken++;
    const hadRaf = this.pendingRafId !== null;
    if (this.pendingRafId !== null) {
      cancelAnimationFrame(this.pendingRafId);
      this.pendingRafId = null;
    }
    const wasActive = this.rootEl !== null || hadRaf;
    const onCancel = this.callbacks?.onCancel;
    this.callbacks = null;
    this.cleanupDomAndListeners();
    if (wasActive) onCancel?.();
  }

  private updateBox(r: Rect): void {
    if (!this.boxEl) return;
    Object.assign(this.boxEl.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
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
