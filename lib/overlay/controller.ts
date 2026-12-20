import { extractMediaMetrics } from '../acquisition';
import {
  computeOverlayClipBox,
  computeRoiBoxMetrics,
  mapNaturalLineToViewport,
} from '../geometry';
import { type MessageKey, t } from '../i18n';
import type {
  ImageBoxMetrics,
  MediaTargetElement,
  OcrLine,
  OcrResult,
  OverlaySessionMode,
  Rect,
} from '../types';
import {
  type CaretPoint,
  resolveCaretAtPoint,
  selectAllLineSpans,
} from './selection';
import {
  ensureOverlayStyles,
  OVERLAY_ROOT_ID,
  resolveOverlayMountHost,
  syncOverlayMountHost,
  unmountOverlayRoot,
} from './styles';

const NOTICE_AUTO_DISMISS_MS = 4000;
const MIN_SCALE = 0.2;
const MAX_SCALE = 5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isEscapeKey(event: KeyboardEvent): boolean {
  return (
    event.key === 'Escape' ||
    event.key === 'Esc' ||
    event.code === 'Escape'
  );
}

function focusWindowSafely(): void {
  try {
    window.focus();
  } catch {
    // Ignore focus errors in restricted frames.
  }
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
 * Mounts a `position: fixed` portal directly in the active top-layer host
 * (`document.fullscreenElement ?? document.body`, never a Shadow Root) so
 * standard `window.getSelection().getRangeAt(0)` works seamlessly with
 * third-party selection extensions such as TransMatrix.
 */
export class OverlayController {
  private sessionMode: OverlaySessionMode | null = null;
  private targetEl: MediaTargetElement | null = null;
  private roiRect: Rect | null = null;
  private activeRequestId: number | null = null;
  private rootEl: HTMLDivElement | null = null;
  private linesLayerEl: HTMLDivElement | null = null;
  private selectAllBtn: HTMLButtonElement | null = null;
  private closeBtn: HTMLButtonElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private statusLabelEl: HTMLSpanElement | null = null;
  private statusMessageKey: MessageKey | null = null;
  private lineEntries: Array<{ line: OcrLine; span: HTMLSpanElement }> = [];

  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private rafId: number | null = null;
  private noticeTimerId: number | null = null;
  private dragAnchor: CaretPoint | null = null;

  private isRelevantRoiScrollTarget(target: EventTarget | null): boolean {
    if (
      target === window ||
      target === document ||
      target === document.documentElement ||
      target === document.body ||
      target === document.scrollingElement
    ) {
      return true;
    }
    if (!(target instanceof Element) || !this.roiRect) {
      return false;
    }
    if (this.rootEl?.contains(target)) {
      return false;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    return (
      rect.left < this.roiRect.x + this.roiRect.width &&
      rect.right > this.roiRect.x &&
      rect.top < this.roiRect.y + this.roiRect.height &&
      rect.bottom > this.roiRect.y
    );
  }

  private readonly onScroll = (event: Event): void => {
    if (this.sessionMode === 'roi') {
      if (this.isRelevantRoiScrollTarget(event.target)) {
        this.dismiss();
      }
      return;
    }
    this.scheduleGeometrySync();
  };

  private readonly onResize = (): void => {
    this.scheduleGeometrySync();
  };

  private readonly onFullscreenChange = (): void => {
    if (!this.rootEl) {
      return;
    }
    // ROI overlays are anchored to fixed viewport coordinates from the prior
    // view, and browsers consume Escape to exit fullscreen without firing
    // keydown — dismiss ROI overlays cleanly on any fullscreen transition.
    if (this.sessionMode === 'roi') {
      this.dismiss();
      return;
    }
    if (
      this.sessionMode === 'element' &&
      (!this.targetEl || !this.targetEl.isConnected)
    ) {
      this.dismiss();
      return;
    }
    const mountTarget = resolveOverlayMountHost();
    if (!mountTarget) {
      this.dismiss();
      return;
    }
    syncOverlayMountHost(this.rootEl, mountTarget);
    this.syncGeometry();
    this.scheduleGeometrySync();
  };

  private readonly onNavigationChange = (): void => {
    if (this.sessionMode === 'roi') {
      this.dismiss();
    }
  };

  private readonly onVideoPlaybackChanged = (): void => {
    this.dismiss();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (isEscapeKey(event)) {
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
      if (!targetEl?.closest('.lenstext-controls')) {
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
    return this.targetEl instanceof HTMLImageElement ? this.targetEl : null;
  }

  getTargetElement(): MediaTargetElement | null {
    return this.targetEl;
  }

  isActive(): boolean {
    return this.rootEl !== null;
  }

  selectAll(): boolean {
    return selectAllLineSpans(this.lineEntries.map((entry) => entry.span));
  }

  /**
   * Temporarily hides or restores the active overlay root during visible-tab
   * screenshot capture so loading pills or controls never appear in screenshots.
   */
  setHiddenForCapture(hidden: boolean): void {
    if (!this.rootEl) {
      return;
    }
    if (hidden) {
      this.rootEl.setAttribute('data-lenstext-capture-hidden', 'true');
      this.rootEl.style.visibility = 'hidden';
      this.rootEl.style.pointerEvents = 'none';
    } else {
      this.rootEl.removeAttribute('data-lenstext-capture-hidden');
      this.rootEl.style.visibility = '';
      this.rootEl.style.pointerEvents = '';
    }
  }

  /**
   * Starts a new element-bound overlay session on `target` (image or video),
   * tearing down any previously active overlay to enforce the single-active-overlay
   * invariant.
   */
  startLoading(target: MediaTargetElement, requestId: number): void {
    this.dismiss();

    if (!target.isConnected) {
      return;
    }

    this.sessionMode = 'element';
    this.targetEl = target;
    this.roiRect = null;
    this.activeRequestId = requestId;

    const isVideo = target instanceof HTMLVideoElement;
    const statusKey: MessageKey = isVideo
      ? 'overlayAnalyzingVideo'
      : 'overlayAnalyzingImage';
    if (!this.mountOverlayRoot(requestId, statusKey)) {
      this.dismiss();
      return;
    }

    this.attachObservers(target);
    if (isVideo) {
      this.attachVideoListeners(target);
    }
    this.syncGeometry();
  }

  /**
   * Starts a new viewport-ROI overlay session anchored to `rect`, tearing down
   * any previously active overlay.
   */
  startLoadingRoi(rect: Rect, requestId: number): void {
    this.dismiss();

    this.sessionMode = 'roi';
    this.targetEl = null;
    this.roiRect = { ...rect };
    this.activeRequestId = requestId;

    if (!this.mountOverlayRoot(requestId, 'overlayAnalyzingRegion')) {
      this.dismiss();
      return;
    }

    this.attachObservers(null);
    this.syncGeometry();
  }

  /**
   * Renders recognized OCR lines into the active light-DOM overlay.
   */
  renderResult(requestId: number, result: OcrResult): void {
    if (requestId !== this.activeRequestId || !this.rootEl || !this.linesLayerEl) {
      return;
    }

    if (this.sessionMode === 'element') {
      if (!this.targetEl || !this.targetEl.isConnected) {
        this.dismiss();
        return;
      }
    } else if (this.sessionMode === 'roi') {
      if (!this.roiRect) {
        this.dismiss();
        return;
      }
    }

    this.clearNoticeTimer();
    this.linesLayerEl.replaceChildren();
    this.lineEntries = [];

    const lines = collectOrderedLines(result);
    if (lines.length === 0) {
      this.rootEl.setAttribute('data-lenstext-state', 'empty');
      if (this.selectAllBtn) {
        this.selectAllBtn.hidden = true;
      }
      this.setStatus(t('overlayNoText'), 'info', 'overlayNoText');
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
    if (this.selectAllBtn) {
      this.selectAllBtn.hidden = false;
    }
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
    this.showNoticeInternal(requestId, message, variant, null);
  }

  /**
   * Shows a localized status/error notice that updates live if the UI language
   * changes while the notice is visible.
   */
  showNoticeKey(
    requestId: number,
    key: MessageKey,
    variant: 'info' | 'error' = 'info',
  ): void {
    this.showNoticeInternal(requestId, t(key), variant, key);
  }

  private showNoticeInternal(
    requestId: number,
    message: string,
    variant: 'info' | 'error',
    key: MessageKey | null,
  ): void {
    if (requestId !== this.activeRequestId || !this.rootEl) {
      return;
    }

    this.clearNoticeTimer();
    if (this.selectAllBtn) {
      this.selectAllBtn.hidden = true;
    }
    this.rootEl.setAttribute(
      'data-lenstext-state',
      variant === 'error' ? 'error' : 'empty',
    );
    this.setStatus(message, variant, key);
    this.scheduleAutoDismiss();
  }

  /**
   * Updates overlay chrome and active localized status text after a live UI
   * language change.
   */
  refreshTranslations(): void {
    if (this.selectAllBtn) {
      this.selectAllBtn.setAttribute('aria-label', t('overlaySelectAllAria'));
      this.selectAllBtn.title = t('overlaySelectAllTitle');
      this.selectAllBtn.textContent = t('overlaySelectAll');
    }
    if (this.closeBtn) {
      this.closeBtn.setAttribute('aria-label', t('overlayCloseAria'));
      this.closeBtn.title = t('overlayCloseTitle');
    }
    if (this.statusLabelEl && this.statusMessageKey) {
      this.statusLabelEl.textContent = t(this.statusMessageKey);
    }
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

    if (this.targetEl instanceof HTMLVideoElement) {
      this.targetEl.removeEventListener('play', this.onVideoPlaybackChanged);
      this.targetEl.removeEventListener('seeking', this.onVideoPlaybackChanged);
      this.targetEl.removeEventListener('emptied', this.onVideoPlaybackChanged);
    }

    window.removeEventListener('scroll', this.onScroll, true);
    window.removeEventListener('resize', this.onResize, true);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('popstate', this.onNavigationChange);
    window.removeEventListener('hashchange', this.onNavigationChange);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);

    if (this.linesLayerEl) {
      this.linesLayerEl.removeEventListener('mousedown', this.onLinesLayerMouseDown);
    }

    if (this.rootEl) {
      this.clearOwnedSelection(this.rootEl);
      this.rootEl.removeEventListener('dragstart', this.onDragStart);
      this.rootEl.removeEventListener('click', this.onLinkClickGuard);
      unmountOverlayRoot(this.rootEl);
      this.rootEl = null;
    }

    this.linesLayerEl = null;
    this.selectAllBtn = null;
    this.closeBtn = null;
    this.statusEl = null;
    this.statusLabelEl = null;
    this.statusMessageKey = null;
    this.lineEntries = [];
    this.targetEl = null;
    this.roiRect = null;
    this.sessionMode = null;
    this.activeRequestId = null;
  }

  /**
   * Recomputes the overlay clip box and all line span transforms from current
   * media element or ROI viewport metrics.
   */
  syncGeometry(): void {
    if (!this.rootEl) {
      return;
    }

    let metrics: ImageBoxMetrics;
    if (this.sessionMode === 'element') {
      if (!this.targetEl) {
        return;
      }
      if (!this.targetEl.isConnected) {
        this.dismiss();
        return;
      }
      metrics = extractMediaMetrics(this.targetEl);
    } else if (this.sessionMode === 'roi') {
      if (!this.roiRect) {
        return;
      }
      const viewportWidth =
        window.innerWidth || document.documentElement?.clientWidth || 0;
      const viewportHeight =
        window.innerHeight || document.documentElement?.clientHeight || 0;
      metrics = computeRoiBoxMetrics(
        this.roiRect,
        window.devicePixelRatio || 1,
        viewportWidth,
        viewportHeight,
      );
    } else {
      return;
    }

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

  private mountOverlayRoot(requestId: number, statusKey: MessageKey): boolean {
    const mountTarget = resolveOverlayMountHost();
    if (!mountTarget) {
      return false;
    }

    ensureOverlayStyles(document);

    const root = document.createElement('div');
    root.id = OVERLAY_ROOT_ID;
    root.setAttribute('data-lenstext-state', 'loading');
    root.setAttribute('data-lenstext-request-id', String(requestId));
    if (this.sessionMode) {
      root.setAttribute('data-lenstext-mode', this.sessionMode);
    }

    const linesLayer = document.createElement('div');
    linesLayer.className = 'lenstext-lines-layer';

    const controls = document.createElement('div');
    controls.className = 'lenstext-controls';

    const selectAllBtn = document.createElement('button');
    selectAllBtn.type = 'button';
    selectAllBtn.className = 'lenstext-select-all';
    selectAllBtn.setAttribute('aria-label', t('overlaySelectAllAria'));
    selectAllBtn.title = t('overlaySelectAllTitle');
    selectAllBtn.textContent = t('overlaySelectAll');
    selectAllBtn.hidden = true;
    selectAllBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    selectAllBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      focusWindowSafely();
      this.selectAll();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lenstext-close';
    closeBtn.setAttribute('aria-label', t('overlayCloseAria'));
    closeBtn.title = t('overlayCloseTitle');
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

    controls.appendChild(selectAllBtn);
    controls.appendChild(closeBtn);
    root.appendChild(linesLayer);
    root.appendChild(controls);

    linesLayer.addEventListener('mousedown', this.onLinesLayerMouseDown);
    root.addEventListener('dragstart', this.onDragStart);
    root.addEventListener('click', this.onLinkClickGuard);

    syncOverlayMountHost(root, mountTarget);

    this.rootEl = root;
    this.linesLayerEl = linesLayer;
    this.selectAllBtn = selectAllBtn;
    this.closeBtn = closeBtn;
    this.setStatus(t(statusKey), 'loading', statusKey);
    focusWindowSafely();
    return true;
  }

  private clearOwnedSelection(root: HTMLElement): void {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      return;
    }
    const anchorInside =
      selection.anchorNode !== null && root.contains(selection.anchorNode);
    const focusInside =
      selection.focusNode !== null && root.contains(selection.focusNode);
    if (anchorInside || focusInside) {
      selection.removeAllRanges();
    }
  }

  private attachObservers(target: MediaTargetElement | null): void {
    if (target) {
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => {
          this.scheduleGeometrySync();
        });
        this.resizeObserver.observe(target);
      }

      if (typeof MutationObserver !== 'undefined' && document.body) {
        this.mutationObserver = new MutationObserver(() => {
          if (!this.targetEl || !this.targetEl.isConnected) {
            this.dismiss();
          }
        });
        this.mutationObserver.observe(document.body, {
          childList: true,
          subtree: true,
        });
      }
    }

    window.addEventListener('scroll', this.onScroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener('resize', this.onResize, {
      capture: true,
      passive: true,
    });
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('popstate', this.onNavigationChange);
    window.addEventListener('hashchange', this.onNavigationChange);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
  }

  private attachVideoListeners(video: HTMLVideoElement): void {
    video.addEventListener('play', this.onVideoPlaybackChanged);
    video.addEventListener('seeking', this.onVideoPlaybackChanged);
    video.addEventListener('emptied', this.onVideoPlaybackChanged);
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
    key: MessageKey | null = null,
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
    this.statusLabelEl = label;
    this.statusMessageKey = key;
  }

  private clearStatus(): void {
    if (this.statusEl) {
      this.statusEl.remove();
      this.statusEl = null;
    }
    this.statusLabelEl = null;
    this.statusMessageKey = null;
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
