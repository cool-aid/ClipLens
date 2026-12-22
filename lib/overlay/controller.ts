import { extractMediaMetrics } from '../acquisition';
import { computeOverlayClipBox, computeRoiBoxMetrics, mapNaturalLineToViewport } from '../geometry';
import { type MessageKey, t } from '../i18n';
import type { ImageBoxMetrics, MediaTargetElement, OcrLine, OcrResult, OverlaySessionMode, Rect } from '../types';
import { type CaretPoint, resolveCaretAtPoint, selectAllLineSpans } from './selection';
import {
  ensureOverlayStyles,
  OVERLAY_ROOT_ID,
  resolveOverlayMountHost,
  syncOverlayMountHost,
  unmountOverlayRoot,
} from './styles';

const NOTICE_AUTO_DISMISS_MS = 4000;
const GLYPH_HEIGHT_RATIO = 0.78;
const VIDEO_EVENTS = ['play', 'seeking', 'emptied'] as const;

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const focusWindow = (): void => {
  try {
    window.focus();
  } catch {}
};

function collectOrderedLines(result: OcrResult): OcrLine[] {
  const ordered = result.blocks.flatMap((b) => b.lines);
  return ordered.length > 0 ? ordered : result.lines;
}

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
    if (!(target instanceof Element) || !this.roiRect || this.rootEl?.contains(target)) return false;
    const r = target.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.left < this.roiRect.x + this.roiRect.width &&
      r.right > this.roiRect.x &&
      r.top < this.roiRect.y + this.roiRect.height &&
      r.bottom > this.roiRect.y
    );
  }

  private readonly onScroll = (e: Event): void => {
    if (this.sessionMode === 'roi') {
      if (this.isRelevantRoiScrollTarget(e.target)) this.dismiss();
      return;
    }
    this.scheduleGeometrySync();
  };

  private readonly onResize = (): void => this.scheduleGeometrySync();

  private readonly onFullscreenChange = (): void => {
    if (!this.rootEl) return;
    if (this.sessionMode === 'roi' || (this.sessionMode === 'element' && !this.targetEl?.isConnected)) {
      this.dismiss();
      return;
    }
    const host = resolveOverlayMountHost();
    if (!host) {
      this.dismiss();
      return;
    }
    syncOverlayMountHost(this.rootEl, host);
    this.syncGeometry();
    this.scheduleGeometrySync();
  };

  private readonly onNavigationChange = (): void => {
    if (this.sessionMode === 'roi') this.dismiss();
  };

  private readonly onDismissEvent = (): void => this.dismiss();

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape') this.dismiss();
  };

  private readonly onDragStart = (e: DragEvent): void => e.preventDefault();

  private readonly onLinkClickGuard = (e: MouseEvent): void => {
    if (e.target instanceof Node && this.rootEl?.contains(e.target)) {
      const el = e.target instanceof Element ? e.target : e.target.parentElement;
      if (!el?.closest('.lenstext-controls')) e.preventDefault();
    }
  };

  private readonly onLinesLayerMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0 || e.detail !== 1 || !this.linesLayerEl || this.lineEntries.length === 0) return;
    const point = resolveCaretAtPoint(e.clientX, e.clientY, this.lineEntries.map((x) => x.span));
    const sel = point ? window.getSelection() : null;
    if (!point || !sel) return;

    e.preventDefault();
    const anchor: CaretPoint =
      e.shiftKey && sel.anchorNode instanceof Text && this.linesLayerEl.contains(sel.anchorNode)
        ? { node: sel.anchorNode, offset: sel.anchorOffset }
        : point;

    this.dragAnchor = anchor;
    sel.setBaseAndExtent(anchor.node, anchor.offset, point.node, point.offset);
    window.addEventListener('mousemove', this.onDragMouseMove, true);
    window.addEventListener('mouseup', this.onDragMouseUp, true);
  };

  private readonly onDragMouseMove = (e: MouseEvent): void => {
    if (!this.dragAnchor) return;
    if ((e.buttons & 1) === 0) this.endDragSelection();
    else this.updateDragSelection(e.clientX, e.clientY);
  };

  private readonly onDragMouseUp = (e: MouseEvent): void => {
    if (!this.dragAnchor) return;
    this.updateDragSelection(e.clientX, e.clientY);
    this.endDragSelection();
  };

  private updateDragSelection(clientX: number, clientY: number): void {
    const sel = this.dragAnchor ? window.getSelection() : null;
    if (!sel || !this.dragAnchor) return;
    const focus = resolveCaretAtPoint(clientX, clientY, this.lineEntries.map((x) => x.span));
    if (focus) sel.setBaseAndExtent(this.dragAnchor.node, this.dragAnchor.offset, focus.node, focus.offset);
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
    return selectAllLineSpans(this.lineEntries.map((x) => x.span));
  }

  setHiddenForCapture(hidden: boolean): void {
    if (!this.rootEl) return;
    if (hidden) this.rootEl.setAttribute('data-lenstext-capture-hidden', 'true');
    else this.rootEl.removeAttribute('data-lenstext-capture-hidden');
    this.rootEl.style.visibility = hidden ? 'hidden' : '';
    this.rootEl.style.pointerEvents = hidden ? 'none' : '';
  }

  startLoading(target: MediaTargetElement, requestId: number): void {
    this.dismiss();
    if (!target.isConnected) return;

    this.sessionMode = 'element';
    this.targetEl = target;
    this.activeRequestId = requestId;

    const isVideo = target instanceof HTMLVideoElement;
    if (!this.mountOverlayRoot(requestId, isVideo ? 'overlayAnalyzingVideo' : 'overlayAnalyzingImage')) {
      this.dismiss();
      return;
    }

    this.attachObservers(target);
    if (isVideo) {
      for (const evt of VIDEO_EVENTS) target.addEventListener(evt, this.onDismissEvent);
    }
    this.syncGeometry();
  }

  startLoadingRoi(rect: Rect, requestId: number): void {
    this.dismiss();
    this.sessionMode = 'roi';
    this.roiRect = { ...rect };
    this.activeRequestId = requestId;

    if (!this.mountOverlayRoot(requestId, 'overlayAnalyzingRegion')) {
      this.dismiss();
      return;
    }
    this.attachObservers(null);
    this.syncGeometry();
  }

  renderResult(requestId: number, result: OcrResult): void {
    if (requestId !== this.activeRequestId || !this.rootEl || !this.linesLayerEl) return;
    if (
      (this.sessionMode === 'element' && !this.targetEl?.isConnected) ||
      (this.sessionMode === 'roi' && !this.roiRect)
    ) {
      this.dismiss();
      return;
    }

    this.clearNoticeTimer();
    this.linesLayerEl.replaceChildren();
    this.lineEntries = [];

    const lines = collectOrderedLines(result);
    if (lines.length === 0) {
      this.rootEl.setAttribute('data-lenstext-state', 'empty');
      if (this.selectAllBtn) this.selectAllBtn.hidden = true;
      this.setStatus(t('overlayNoText'), 'info', 'overlayNoText');
      this.scheduleAutoDismiss();
      this.syncGeometry();
      return;
    }

    this.statusEl?.remove();
    this.statusEl = this.statusLabelEl = this.statusMessageKey = null;
    this.rootEl.setAttribute('data-lenstext-state', 'ready');

    const frag = document.createDocumentFragment();
    for (const line of lines) {
      const span = document.createElement('span');
      span.className = 'lenstext-line';
      span.textContent = line.text;
      span.dataset.orientation = line.orientation;
      frag.appendChild(span);
      this.lineEntries.push({ line, span });
    }
    this.linesLayerEl.appendChild(frag);
    if (this.selectAllBtn) this.selectAllBtn.hidden = false;
    this.syncGeometry();
  }

  showNotice(requestId: number, message: string, variant: 'info' | 'error' = 'info'): void {
    this.showNoticeInternal(requestId, message, variant, null);
  }

  showNoticeKey(requestId: number, key: MessageKey, variant: 'info' | 'error' = 'info'): void {
    this.showNoticeInternal(requestId, t(key), variant, key);
  }

  private showNoticeInternal(
    requestId: number,
    message: string,
    variant: 'info' | 'error',
    key: MessageKey | null,
  ): void {
    if (requestId !== this.activeRequestId || !this.rootEl) return;
    this.clearNoticeTimer();
    if (this.selectAllBtn) this.selectAllBtn.hidden = true;
    this.rootEl.setAttribute('data-lenstext-state', variant === 'error' ? 'error' : 'empty');
    this.setStatus(message, variant, key);
    this.scheduleAutoDismiss();
  }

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

  dismiss(): void {
    this.endDragSelection();
    this.clearNoticeTimer();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.mutationObserver?.disconnect();
    this.resizeObserver = this.mutationObserver = null;

    if (this.targetEl instanceof HTMLVideoElement) {
      for (const evt of VIDEO_EVENTS) this.targetEl.removeEventListener(evt, this.onDismissEvent);
    }

    window.removeEventListener('scroll', this.onScroll, true);
    window.removeEventListener('resize', this.onResize, true);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('popstate', this.onNavigationChange);
    window.removeEventListener('hashchange', this.onNavigationChange);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    this.linesLayerEl?.removeEventListener('mousedown', this.onLinesLayerMouseDown);

    if (this.rootEl) {
      const sel = window.getSelection();
      if (
        sel &&
        sel.rangeCount > 0 &&
        ((sel.anchorNode && this.rootEl.contains(sel.anchorNode)) ||
          (sel.focusNode && this.rootEl.contains(sel.focusNode)))
      ) {
        sel.removeAllRanges();
      }
      this.rootEl.removeEventListener('dragstart', this.onDragStart);
      this.rootEl.removeEventListener('click', this.onLinkClickGuard);
      unmountOverlayRoot(this.rootEl);
      this.rootEl = null;
    }

    this.linesLayerEl = this.selectAllBtn = this.closeBtn = this.statusEl = this.statusLabelEl = null;
    this.statusMessageKey = this.targetEl = this.roiRect = this.sessionMode = this.activeRequestId = null;
    this.lineEntries = [];
  }

  syncGeometry(): void {
    if (!this.rootEl) return;
    let metrics: ImageBoxMetrics;
    if (this.sessionMode === 'element') {
      if (!this.targetEl) return;
      if (!this.targetEl.isConnected) {
        this.dismiss();
        return;
      }
      metrics = extractMediaMetrics(this.targetEl);
    } else if (this.sessionMode === 'roi' && this.roiRect) {
      metrics = computeRoiBoxMetrics(
        this.roiRect,
        window.devicePixelRatio || 1,
        window.innerWidth || document.documentElement?.clientWidth || 0,
        window.innerHeight || document.documentElement?.clientHeight || 0,
      );
    } else {
      return;
    }

    const clip = computeOverlayClipBox(metrics);
    if (clip.width <= 0 || clip.height <= 0) {
      this.rootEl.style.display = 'none';
      return;
    }

    Object.assign(this.rootEl.style, {
      display: 'block',
      left: `${clip.x}px`,
      top: `${clip.y}px`,
      width: `${clip.width}px`,
      height: `${clip.height}px`,
    });

    for (const { line, span } of this.lineEntries) {
      const m = mapNaturalLineToViewport(line, metrics);
      if (!m.visible || m.width <= 0 || m.height <= 0) {
        span.style.display = 'none';
        continue;
      }

      const isVert = m.writingMode === 'vertical-rl';
      const targetW = isVert ? m.width * GLYPH_HEIGHT_RATIO : m.width;
      const targetH = isVert ? m.height : m.height * GLYPH_HEIGHT_RATIO;

      Object.assign(span.style, {
        display: 'block',
        left: `${metrics.contentBox.x + m.left + (m.width - targetW) * 0.5 - clip.x}px`,
        top: `${metrics.contentBox.y + m.top + (m.height - targetH) * 0.5 - clip.y}px`,
        fontSize: `${Math.max(6, isVert ? targetW : targetH)}px`,
        writingMode: m.writingMode,
        textOrientation: isVert ? 'upright' : '',
        transform: '',
      });

      const transforms: string[] = [];
      if (Math.abs(m.angleDeg) >= 0.5) transforms.push(`rotate(${m.angleDeg.toFixed(3)}deg)`);
      const sx = span.offsetWidth > 0 ? clamp(targetW / span.offsetWidth, 0.2, 5) : 1;
      const sy = span.offsetHeight > 0 ? clamp(targetH / span.offsetHeight, 0.2, 5) : 1;
      if (Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01) {
        transforms.push(`scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`);
      }
      span.style.transform = transforms.join(' ');
    }
  }

  private mountOverlayRoot(requestId: number, statusKey: MessageKey): boolean {
    const mountTarget = resolveOverlayMountHost();
    if (!mountTarget) return false;
    ensureOverlayStyles(document);

    const root = document.createElement('div');
    root.id = OVERLAY_ROOT_ID;
    root.setAttribute('data-lenstext-state', 'loading');
    root.setAttribute('data-lenstext-request-id', String(requestId));
    if (this.sessionMode) root.setAttribute('data-lenstext-mode', this.sessionMode);

    const linesLayer = document.createElement('div');
    linesLayer.className = 'lenstext-lines-layer';
    const controls = document.createElement('div');
    controls.className = 'lenstext-controls';

    const makeBtn = (cls: string, ariaKey: MessageKey, titleKey: MessageKey, text: string, onClick: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cls;
      btn.setAttribute('aria-label', t(ariaKey));
      btn.title = t(titleKey);
      btn.textContent = text;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    const selectAllBtn = makeBtn('lenstext-select-all', 'overlaySelectAllAria', 'overlaySelectAllTitle', t('overlaySelectAll'), () => {
      focusWindow();
      this.selectAll();
    });
    selectAllBtn.hidden = true;
    const closeBtn = makeBtn('lenstext-close', 'overlayCloseAria', 'overlayCloseTitle', '×', () => this.dismiss());

    controls.append(selectAllBtn, closeBtn);
    root.append(linesLayer, controls);
    linesLayer.addEventListener('mousedown', this.onLinesLayerMouseDown);
    root.addEventListener('dragstart', this.onDragStart);
    root.addEventListener('click', this.onLinkClickGuard);
    syncOverlayMountHost(root, mountTarget);

    this.rootEl = root;
    this.linesLayerEl = linesLayer;
    this.selectAllBtn = selectAllBtn;
    this.closeBtn = closeBtn;
    this.setStatus(t(statusKey), 'loading', statusKey);
    focusWindow();
    return true;
  }

  private attachObservers(target: MediaTargetElement | null): void {
    if (target) {
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.scheduleGeometrySync());
        this.resizeObserver.observe(target);
      }
      if (typeof MutationObserver !== 'undefined' && document.body) {
        this.mutationObserver = new MutationObserver(() => {
          if (!this.targetEl?.isConnected) this.dismiss();
        });
        this.mutationObserver.observe(document.body, { childList: true, subtree: true });
      }
    }
    window.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
    window.addEventListener('resize', this.onResize, { capture: true, passive: true });
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('popstate', this.onNavigationChange);
    window.addEventListener('hashchange', this.onNavigationChange);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
  }

  private scheduleGeometrySync(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.syncGeometry();
    });
  }

  private setStatus(message: string, variant: 'loading' | 'info' | 'error', key: MessageKey | null = null): void {
    if (!this.rootEl) return;
    if (!this.statusEl) {
      this.statusEl = document.createElement('div');
      this.statusEl.className = 'lenstext-status';
      this.statusEl.setAttribute('role', 'status');
      this.statusEl.setAttribute('aria-live', 'polite');
      this.rootEl.appendChild(this.statusEl);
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

  private scheduleAutoDismiss(): void {
    this.clearNoticeTimer();
    const reqId = this.activeRequestId;
    this.noticeTimerId = window.setTimeout(() => {
      this.noticeTimerId = null;
      if (this.activeRequestId === reqId) this.dismiss();
    }, NOTICE_AUTO_DISMISS_MS);
  }

  private clearNoticeTimer(): void {
    if (this.noticeTimerId !== null) {
      window.clearTimeout(this.noticeTimerId);
      this.noticeTimerId = null;
    }
  }
}
