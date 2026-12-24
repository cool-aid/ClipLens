import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { extractMediaMetrics, tryDirectMediaRead } from '../lib/acquisition';
import { computeRoiViewportCropMapping, computeViewportCropMapping } from '../lib/geometry';
import { initUiLanguage, type MessageKey } from '../lib/i18n';
import { OverlayController } from '../lib/overlay/controller';
import { MarqueeController } from '../lib/overlay/marquee';
import type { ClipLensMessage } from '../lib/protocol';
import type { MediaTargetElement } from '../lib/types';

const isMedia = (n: unknown): n is MediaTargetElement => n instanceof HTMLImageElement || n instanceof HTMLVideoElement;

const waitTwoFrames = (): Promise<void> =>
  new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

function findMediaInEvent(e: MouseEvent): MediaTargetElement | null {
  for (const node of e.composedPath?.() ?? []) if (isMedia(node)) return node;
  if (isMedia(e.target)) return e.target;
  if (e.target instanceof Element) {
    const picImg = e.target.closest('picture')?.querySelector('img');
    if (picImg instanceof HTMLImageElement) return picImg;
  }
  for (const el of document.elementsFromPoint?.(e.clientX, e.clientY) ?? []) if (isMedia(el)) return el;
  return null;
}

function visibleViewportArea(el: Element): number {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return 0;
  const vw = document.documentElement?.clientWidth || window.innerWidth || 0;
  const vh = document.documentElement?.clientHeight || window.innerHeight || 0;
  const x = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
  const y = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
  return x * y;
}

function pickBestVisible<T extends Element>(elements: T[]): T | null {
  if (elements.length === 0) return null;
  if (elements.length === 1) return elements[0] ?? null;
  let best = elements[0]!;
  let bestArea = visibleViewportArea(best);
  for (let i = 1; i < elements.length; i++) {
    const area = visibleViewportArea(elements[i]!);
    if (area > bestArea) {
      best = elements[i]!;
      bestArea = area;
    }
  }
  return best;
}

function mediaMatchesSrcUrl(el: MediaTargetElement, srcUrl: string, decodedSrcUrl: string | null): boolean {
  const candidates: string[] = [];
  if (el.currentSrc) candidates.push(el.currentSrc);
  if (el.src) candidates.push(el.src);
  if (el instanceof HTMLVideoElement) {
    for (const source of Array.from(el.querySelectorAll('source'))) {
      if (source.src) candidates.push(source.src);
      const rawAttr = source.getAttribute('src');
      if (rawAttr) candidates.push(rawAttr);
    }
  }

  for (const cur of candidates) {
    if (cur === srcUrl) return true;
    if (decodedSrcUrl !== null) {
      try {
        if (decodeURI(cur) === decodedSrcUrl) return true;
      } catch {}
    }
    try {
      if (new URL(cur, window.location.href).href === srcUrl) return true;
    } catch {}
  }
  return false;
}

export function findMediaBySrcUrl(
  srcUrl?: string,
  mediaType?: 'image' | 'video',
): MediaTargetElement | null {
  const selector = mediaType === 'video' ? 'video' : mediaType === 'image' ? 'img' : 'img, video';
  const media = Array.from(document.querySelectorAll(selector)).filter(isMedia);
  if (media.length === 0) return null;

  if (srcUrl) {
    let decoded: string | null = null;
    try {
      decoded = decodeURI(srcUrl);
    } catch {}
    const matches = media.filter((el) => mediaMatchesSrcUrl(el, srcUrl, decoded));
    if (matches.length > 0) return pickBestVisible(matches);
  }

  if (media.length === 1) return media[0] ?? null;

  // Fallback for MSE / blob videos where contextMenus info.srcUrl may be empty or differ
  if (mediaType === 'video') {
    const readyVisible = media.filter(
      (el) => el instanceof HTMLVideoElement && el.readyState >= 2 && visibleViewportArea(el) > 0,
    );
    if (readyVisible.length > 0) return pickBestVisible(readyVisible);
    const visible = media.filter((el) => visibleViewportArea(el) > 0);
    if (visible.length > 0) return pickBestVisible(visible);
  }

  return null;
}

export default defineUnlistedScript(() => {
  const win = window as Window & { __cliplensContentInitialized?: boolean };
  if (win.__cliplensContentInitialized) return;
  win.__cliplensContentInitialized = true;

  const overlay = new OverlayController();
  const marquee = new MarqueeController();
  void initUiLanguage(() => {
    overlay.refreshTranslations();
    marquee.refreshTranslations();
  });

  let lastContextMediaRef: WeakRef<MediaTargetElement> | null = null;
  let activeRequestId: number | null = null;

  const showErr = (reqId: number, err: unknown, fallbackKey: MessageKey) => {
    if (err instanceof Error && err.message) overlay.showNotice(reqId, err.message, 'error');
    else overlay.showNoticeKey(reqId, fallbackKey, 'error');
  };

  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape') {
        if (marquee.isActive()) marquee.cancel();
        if (overlay.isActive()) overlay.dismiss();
        activeRequestId = null;
      }
    },
    true,
  );

  document.addEventListener(
    'contextmenu',
    (e: MouseEvent) => {
      const media = findMediaInEvent(e);
      lastContextMediaRef = media ? new WeakRef(media) : null;
    },
    { capture: true, passive: true },
  );

  async function handleStartAnalysis(
    requestId: number,
    srcUrl?: string,
    mediaType?: 'image' | 'video',
  ): Promise<void> {
    const tracked = lastContextMediaRef?.deref();
    const target = tracked?.isConnected ? tracked : findMediaBySrcUrl(srcUrl, mediaType);
    if (!target?.isConnected) return;

    marquee.cancel();
    activeRequestId = requestId;
    if (target instanceof HTMLVideoElement && !target.paused) target.pause();
    overlay.startLoading(target, requestId);

    const direct = await tryDirectMediaRead(target);
    const isStale = () => activeRequestId !== requestId || !target.isConnected || overlay.getActiveRequestId() !== requestId;
    if (isStale()) return;

    if (direct.ok) {
      try {
        await chrome.runtime.sendMessage({
          type: 'CLIPLENS_ACQUIRED_DIRECT',
          requestId,
          dataUrl: direct.dataUrl,
          naturalWidth: direct.naturalWidth,
          naturalHeight: direct.naturalHeight,
        } satisfies ClipLensMessage);
      } catch (err) {
        if (!isStale()) showErr(requestId, err, 'errSendImageFailed');
      }
      return;
    }

    if (direct.reason === 'not-loaded') {
      overlay.showNoticeKey(requestId, target instanceof HTMLVideoElement ? 'errVideoNotReady' : 'errImageNotLoaded', 'error');
      return;
    }
    if (direct.reason === 'drm-protected') {
      overlay.showNoticeKey(requestId, 'errDrmProtected', 'error');
      return;
    }

    const metrics = extractMediaMetrics(target);
    const cropMapping = computeViewportCropMapping(metrics);
    if (!cropMapping) {
      overlay.showNoticeKey(requestId, target instanceof HTMLVideoElement ? 'errVideoOutsideViewport' : 'errImageOutsideViewport', 'info');
      return;
    }

    overlay.setHiddenForCapture(true);
    try {
      await waitTwoFrames();
      if (isStale()) return;
      await chrome.runtime.sendMessage({
        type: 'CLIPLENS_REQUEST_TAB_CAPTURE',
        requestId,
        metrics,
        cropMapping,
      } satisfies ClipLensMessage);
    } catch (err) {
      if (!isStale()) showErr(requestId, err, 'errRequestCaptureFailed');
    } finally {
      if (overlay.getActiveRequestId() === requestId) overlay.setHiddenForCapture(false);
    }
  }

  chrome.runtime.onMessage.addListener((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as ClipLensMessage;

    if (msg.type === 'CLIPLENS_START_ANALYSIS') {
      void handleStartAnalysis(msg.requestId, msg.srcUrl, msg.mediaType);
    } else if (msg.type === 'CLIPLENS_TOGGLE_ROI_MARQUEE') {
      if (window !== window.top) return;
      if (marquee.isActive()) {
        marquee.cancel();
        return;
      }
      overlay.dismiss();
      activeRequestId = null;

      marquee.start({
        onComplete: async (rect) => {
          const payload = computeRoiViewportCropMapping(
            rect,
            window.devicePixelRatio || 1,
            document.documentElement?.clientWidth || window.innerWidth,
            document.documentElement?.clientHeight || window.innerHeight,
          );
          if (!payload) return;
          activeRequestId = msg.requestId;

          let res: { ok?: boolean; error?: string } | undefined;
          try {
            res = (await chrome.runtime.sendMessage({
              type: 'CLIPLENS_REQUEST_TAB_CAPTURE',
              requestId: msg.requestId,
              metrics: payload.metrics,
              cropMapping: payload.cropMapping,
            } satisfies ClipLensMessage)) as { ok?: boolean; error?: string } | undefined;
          } catch (err) {
            if (activeRequestId === msg.requestId) {
              overlay.startLoadingRoi(payload.metrics.contentBox, msg.requestId);
              showErr(msg.requestId, err, 'errRequestCaptureFailed');
            }
            return;
          }

          if (activeRequestId !== msg.requestId) return;
          overlay.startLoadingRoi(payload.metrics.contentBox, msg.requestId);
          if (res?.ok === false) {
            if (res.error) overlay.showNotice(msg.requestId, res.error, 'error');
            else overlay.showNoticeKey(msg.requestId, 'errCaptureFailed', 'error');
          }
        },
      });
    } else if (msg.type === 'CLIPLENS_ANALYSIS_RESULT' && msg.requestId === activeRequestId) {
      if (msg.ok) overlay.renderResult(msg.requestId, msg.result);
      else if (msg.error) overlay.showNotice(msg.requestId, msg.error, 'error');
      else overlay.showNoticeKey(msg.requestId, 'errOcrFailed', 'error');
    }
  });
});
