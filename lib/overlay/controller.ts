import { extractImageMetrics } from '../acquisition';
import {
  computeOverlayClipBox,
  mapNaturalLineToViewport,
} from '../geometry';
import type { OcrLine, OcrResult } from '../types';
import { type CaretPoint, resolveCaretAtPoint } from './selection';
import { ensureOverlayStyles, OVERLAY_ROOT_ID } from './styles';

const NOTICE_AUTO_DISMISS_MS = 4000;
const MIN_SCALE = 0.2;
const MAX_SCALE = 5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function collectOrderedLines(result: OcrResult): OcrLine[] {
  if (result.blocks.length > 0) {
    const ordered: OcrLine[] = [];
    for (const block of result.blocks) {
      for (const line of block.lines) {
        ordered.push(line);
      }
    }
    if (ordered.length > 0) {
      return ordered;
    }
  }
  return result.lines;
}

/**
 * Manages the single active light-DOM LensText overlay on a page.
 *
 * Mounts a `position: fixed` portal directly on `document.body` (never a Shadow
 * Root) so standard `window.getSelection().getRangeAt(0)` works seamlessly with
 * third-party selection extensions such as TransMatrix.
 */
export class OverlayController {
  private targetImg: HTMLImageElement | null = null;
  private activeRequestId: number | null = null;
  private rootEl: HTMLDivElement | null = null;
  private linesLayerEl: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private lineEntries: Array<{ line: OcrLine; span: HTMLSpanElement }> = [];

  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private rafId: number | null = null;
  private noticeTimerId: number | null = null;
  private dragAnchor: CaretPoint | null = null;

  private readonly onScrollOrResize = (): void => {
    this.scheduleGeometrySync();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      this.dismiss();
    }
  };

  private readonly onDragStart = (event: DragEvent): void => {
    event.preventDefault();
  };

  private readonly onLinkClickGuard = (event: MouseEvent): void => {
    // If the user clicks/drags on the overlay, prevent accidental navigation
    // in case a host listener reacts to bubbling clicks, without blocking
    // mousedown/mousemove/mouseup/selectionchange used by selection extensions.
    if (event.target instanceof Node && this.rootEl?.contains(event.target)) {
      const targetEl =
        event.target instanceof Element ? event.target : event.target.parentElement;
      if (!targetEl?.closest('.lenstext-close')) {
        event.preventDefault();
      }
    }
  };

  private readonly onLinesLayerMouseDown = (event: MouseEvent): void => {
    // Only handle primary-button single-click drags; preserve right-click and
    // native double/triple-click word/line selection.
    if (event.button !== 0 || event.detail !== 1 || !this.linesLayerEl) {
      return;
    }

    const spans = this.lineEntries.map((entry) => entry.span);
    if (spans.length === 0) {
      return;
    }

    const point = resolveCaretAtPoint(event.clientX, event.clientY, spans);
    if (!point) {
      return;
    }

    const selection = window.getSelection();
    if (!selection) {
      return;
    }

    event.preventDefault();

    let anchor: CaretPoint = point;
    if (
      event.shiftKey &&
      selection.anchorNode instanceof Text &&
      this.linesLayerEl.contains(selection.anchorNode)
    ) {
      anchor = { node: selection.anchorNode, offset: selection.anchorOffset };
    }

    this.dragAnchor = anchor;
    selection.setBaseAndExtent(
      anchor.node,
      anchor.offset,
      point.node,
      point.offset,
    );

    window.addEventListener('mousemove', this.onDragMouseMove, true);
    window.addEventListener('mouseup', this.onDragMouseUp, true);
  };

  private readonly onDragMouseMove = (event: MouseEvent): void => {
    if (!this.dragAnchor) {
      return;
    }
    if ((event.buttons & 1) === 0) {
      this.endDragSelection();
      return;
    }
    this.updateDragSelection(event.clientX, event.clientY);
  };

  private readonly onDragMouseUp = (event: MouseEvent): void => {
    if (!this.dragAnchor) {
      return;
    }
    this.updateDragSelection(event.clientX, event.clientY);
    this.endDragSelection();
  };

  private updateDragSelection(clientX: number, clientY: number): void {
    if (!this.dragAnchor) {
      return;
    }
    const selection = window.getSelection();
    if (!selection) {
      return;
    }
    const spans = this.lineEntries.map((entry) => entry.span);
    const focus = resolveCaretAtPoint(clientX, clientY, spans);
    if (!focus) {
      return;
    }
    selection.setBaseAndExtent(
      this.dragAnchor.node,
      this.dragAnchor.offset,
      focus.node,
      focus.offset,
    );
  }

  private endDragSelection(): void {
    this.dragAnchor = null;
    window.removeEventListener('mousemove', this.onDragMouseMove, true);
    window.removeEventListener('mouseup', this.onDragMouseUp, true);
  }

  getActiveRequestId(): number | null {
    return this.activeRequestId;
  }

  getTargetImage(): HTMLImageElement | null {
    return this.targetImg;
  }

  isActive(): boolean {
    return this.rootEl !== null && this.targetImg !== null;
  }

  /**
   * Starts a new overlay session on `img`, tearing down any previously active
   * overlay to enforce the single-active-overlay invariant.
   */
  startLoading(img: HTMLImageElement, requestId: number): void {
    this.dismiss();

    if (!img.isConnected || !document.body) {
      return;
    }

    ensureOverlayStyles(document);

    this.targetImg = img;
    this.activeRequestId = requestId;

    const root = document.createElement('div');
    root.id = OVERLAY_ROOT_ID;
    root.setAttribute('data-lenstext-state', 'loading');
    root.setAttribute('data-lenstext-request-id', String(requestId));

    const linesLayer = document.createElement('div');
    linesLayer.className = 'lenstext-lines-layer';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lenstext-close';
    closeBtn.setAttribute('aria-label', 'Close LensText overlay');
    closeBtn.title = 'Close (Esc)';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    closeBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.dismiss();
    });

    root.appendChild(linesLayer);
    root.appendChild(closeBtn);
    linesLayer.addEventListener('mousedown', this.onLinesLayerMouseDown);
    root.addEventListener('dragstart', this.onDragStart);
    root.addEventListener('click', this.onLinkClickGuard);

    document.body.appendChild(root);

    this.rootEl = root;
    this.linesLayerEl = linesLayer;
    this.setStatus('Analyzing image…', 'loading');

    this.attachObservers(img);
    this.syncGeometry();
  }

  /**
   * Renders recognized OCR lines into the active light-DOM overlay.
   */
  renderResult(requestId: number, result: OcrResult): void {
    if (
      requestId !== this.activeRequestId ||
      !this.rootEl ||
      !this.linesLayerEl ||
      !this.targetImg
    ) {
      return;
    }

    if (!this.targetImg.isConnected) {
      this.dismiss();
      return;
    }

    this.clearNoticeTimer();
    this.linesLayerEl.replaceChildren();
    this.lineEntries = [];

    const lines = collectOrderedLines(result);
    if (lines.length === 0) {
      this.rootEl.setAttribute('data-lenstext-state', 'empty');
      this.setStatus('No text detected', 'info');
      this.scheduleAutoDismiss();
      this.syncGeometry();
      return;
    }

    this.clearStatus();
    this.rootEl.setAttribute('data-lenstext-state', 'ready');

    const fragment = document.createDocumentFragment();
    for (const line of lines) {
      const span = document.createElement('span');
      span.className = 'lenstext-line';
      span.textContent = line.text;
      span.dataset.orientation = line.orientation;
      fragment.appendChild(span);
      this.lineEntries.push({ line, span });
    }

    this.linesLayerEl.appendChild(fragment);
    this.syncGeometry();
  }

  /**
   * Shows a brief non-blocking status/error notice on the active overlay.
   */
  showNotice(
    requestId: number,
    message: string,
    variant: 'info' | 'error' = 'info',
  ): void {
    if (requestId !== this.activeRequestId || !this.rootEl) {
      return;
    }

    this.clearNoticeTimer();
    this.rootEl.setAttribute(
      'data-lenstext-state',
      variant === 'error' ? 'error' : 'empty',
    );
    this.setStatus(message, variant);
    this.scheduleAutoDismiss();
  }

  /**
   * Cleanly tears down the active overlay, its observers, and any listeners.
   */
  dismiss(): void {
    this.endDragSelection();
    this.clearNoticeTimer();

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }

    window.removeEventListener('scroll', this.onScrollOrResize, true);
    window.removeEventListener('resize', this.onScrollOrResize, true);
    window.removeEventListener('keydown', this.onKeyDown, true);

    if (this.linesLayerEl) {
      this.linesLayerEl.removeEventListener('mousedown', this.onLinesLayerMouseDown);
    }

    if (this.rootEl) {
      this.rootEl.removeEventListener('dragstart', this.onDragStart);
      this.rootEl.removeEventListener('click', this.onLinkClickGuard);
      this.rootEl.remove();
      this.rootEl = null;
    }

    this.linesLayerEl = null;
    this.statusEl = null;
    this.lineEntries = [];
    this.targetImg = null;
    this.activeRequestId = null;
  }

  /**
   * Recomputes the overlay clip box and all line span transforms from current
   * image layout metrics.
   */
  syncGeometry(): void {
    if (!this.rootEl || !this.targetImg) {
      return;
    }

    if (!this.targetImg.isConnected) {
      this.dismiss();
      return;
    }

    const metrics = extractImageMetrics(this.targetImg);
    const clip = computeOverlayClipBox(metrics);

    if (clip.width <= 0 || clip.height <= 0) {
      this.rootEl.style.display = 'none';
      return;
    }

    this.rootEl.style.display = 'block';
    this.rootEl.style.left = `${clip.x}px`;
    this.rootEl.style.top = `${clip.y}px`;
    this.rootEl.style.width = `${clip.width}px`;
    this.rootEl.style.height = `${clip.height}px`;

    // DBNet unclip expansion pads boxes vertically (~22%) for accurate recognition crops.
    // Trim the overlay span back to visual glyph height so adjacent lines don't collide
    // and selection highlights wrap the letters tightly.
    const GLYPH_HEIGHT_RATIO = 0.78;

    for (const { line, span } of this.lineEntries) {
      const mapped = mapNaturalLineToViewport(line, metrics);
      if (!mapped.visible || mapped.width <= 0 || mapped.height <= 0) {
        span.style.display = 'none';
        continue;
      }

      const isVertical = mapped.writingMode === 'vertical-rl';
      const targetWidth = isVertical ? mapped.width * GLYPH_HEIGHT_RATIO : mapped.width;
      const targetHeight = isVertical ? mapped.height : mapped.height * GLYPH_HEIGHT_RATIO;
      const insetX = (mapped.width - targetWidth) * 0.5;
      const insetY = (mapped.height - targetHeight) * 0.5;
      const targetFontSize = isVertical ? targetWidth : targetHeight;

      span.style.display = 'block';
      span.style.left = `${metrics.contentBox.x + mapped.left + insetX - clip.x}px`;
      span.style.top = `${metrics.contentBox.y + mapped.top + insetY - clip.y}px`;
      span.style.fontSize = `${Math.max(6, targetFontSize)}px`;

      if (isVertical) {
        span.style.writingMode = 'vertical-rl';
        span.style.textOrientation = 'upright';
      } else {
        span.style.writingMode = 'horizontal-tb';
        span.style.textOrientation = '';
      }

      // Reset transform before measuring intrinsic span size so scaling stays accurate.
      span.style.transform = '';

      const measuredWidth = span.offsetWidth;
      const measuredHeight = span.offsetHeight;

      const transforms: string[] = [];
      if (Math.abs(mapped.angleDeg) >= 0.5) {
        transforms.push(`rotate(${mapped.angleDeg.toFixed(3)}deg)`);
      }

      const scaleX =
        measuredWidth > 0
          ? clamp(targetWidth / measuredWidth, MIN_SCALE, MAX_SCALE)
          : 1;
      const scaleY =
        measuredHeight > 0
          ? clamp(targetHeight / measuredHeight, MIN_SCALE, MAX_SCALE)
          : 1;
      if (Math.abs(scaleX - 1) > 0.01 || Math.abs(scaleY - 1) > 0.01) {
        transforms.push(`scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`);
      }

      span.style.transform = transforms.join(' ');
    }
  }

  private attachObservers(img: HTMLImageElement): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleGeometrySync();
      });
      this.resizeObserver.observe(img);
    }

    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.mutationObserver = new MutationObserver(() => {
        if (!this.targetImg || !this.targetImg.isConnected) {
          this.dismiss();
        }
      });
      this.mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    window.addEventListener('scroll', this.onScrollOrResize, {
      capture: true,
      passive: true,
    });
    window.addEventListener('resize', this.onScrollOrResize, {
      capture: true,
      passive: true,
    });
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  private scheduleGeometrySync(): void {
    if (this.rafId !== null) {
      return;
    }
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.syncGeometry();
    });
  }

  private setStatus(
    message: string,
    variant: 'loading' | 'info' | 'error',
  ): void {
    if (!this.rootEl) {
      return;
    }

    if (!this.statusEl) {
      const status = document.createElement('div');
      status.className = 'lenstext-status';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      this.rootEl.appendChild(status);
      this.statusEl = status;
    }

    this.statusEl.dataset.variant = variant;
    this.statusEl.replaceChildren();

    if (variant === 'loading') {
      const spinner = document.createElement('span');
      spinner.className = 'lenstext-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      this.statusEl.appendChild(spinner);
    }

    const label = document.createElement('span');
    label.textContent = message;
    this.statusEl.appendChild(label);
  }

  private clearStatus(): void {
    if (this.statusEl) {
      this.statusEl.remove();
      this.statusEl = null;
    }
  }

  private scheduleAutoDismiss(): void {
    this.clearNoticeTimer();
    const requestId = this.activeRequestId;
    this.noticeTimerId = window.setTimeout(() => {
      this.noticeTimerId = null;
      if (this.activeRequestId === requestId) {
        this.dismiss();
      }
    }, NOTICE_AUTO_DISMISS_MS);
  }

  private clearNoticeTimer(): void {
    if (this.noticeTimerId !== null) {
      window.clearTimeout(this.noticeTimerId);
      this.noticeTimerId = null;
    }
  }
}
