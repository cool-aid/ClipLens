import { defineContentScript } from 'wxt/utils/define-content-script';
import { extractMediaMetrics, tryDirectMediaRead } from '../lib/acquisition';
import { computeRoiViewportCropMapping, computeViewportCropMapping } from '../lib/geometry';
import { initUiLanguage, type MessageKey } from '../lib/i18n';
import { OverlayController } from '../lib/overlay/controller';
import { MarqueeController } from '../lib/overlay/marquee';
import type { LensTextMessage } from '../lib/protocol';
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

function findMediaBySrcUrl(srcUrl?: string): MediaTargetElement | null {
  if (!srcUrl) return null;
  const media = Array.from(document.querySelectorAll('img, video')).filter(isMedia);
  for (const el of media) if (el.currentSrc === srcUrl || el.src === srcUrl) return el;
  try {
    const decoded = decodeURI(srcUrl);
    for (const el of media) {
      const cur = el.currentSrc || el.src;
      if (!cur) continue;
      if (decodeURI(cur) === decoded) return el;
      try {
        if (new URL(cur, window.location.href).href === srcUrl) return el;
      } catch {}
    }
  } catch {}
  return media.length === 1 ? (media[0] ?? null) : null;
}

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  main() {
    const win = window as Window & { __lenstextContentInitialized?: boolean };
    if (win.__lenstextContentInitialized) return;
    win.__lenstextContentInitialized = true;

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

    async function handleStartAnalysis(requestId: number, srcUrl?: string): Promise<void> {
      const tracked = lastContextMediaRef?.deref();
      const target = tracked?.isConnected ? tracked : findMediaBySrcUrl(srcUrl);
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
            type: 'LENSTEXT_ACQUIRED_DIRECT',
            requestId,
            dataUrl: direct.dataUrl,
            naturalWidth: direct.naturalWidth,
            naturalHeight: direct.naturalHeight,
          } satisfies LensTextMessage);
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
          type: 'LENSTEXT_REQUEST_TAB_CAPTURE',
          requestId,
          metrics,
          cropMapping,
        } satisfies LensTextMessage);
      } catch (err) {
        if (!isStale()) showErr(requestId, err, 'errRequestCaptureFailed');
      } finally {
        if (overlay.getActiveRequestId() === requestId) overlay.setHiddenForCapture(false);
      }
    }

    chrome.runtime.onMessage.addListener((raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const msg = raw as LensTextMessage;

      if (msg.type === 'LENSTEXT_START_ANALYSIS') {
        void handleStartAnalysis(msg.requestId, msg.srcUrl);
      } else if (msg.type === 'LENSTEXT_TOGGLE_ROI_MARQUEE') {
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
                type: 'LENSTEXT_REQUEST_TAB_CAPTURE',
                requestId: msg.requestId,
                metrics: payload.metrics,
                cropMapping: payload.cropMapping,
              } satisfies LensTextMessage)) as { ok?: boolean; error?: string } | undefined;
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
      } else if (msg.type === 'LENSTEXT_ANALYSIS_RESULT' && msg.requestId === activeRequestId) {
        if (msg.ok) overlay.renderResult(msg.requestId, msg.result);
        else if (msg.error) overlay.showNotice(msg.requestId, msg.error, 'error');
        else overlay.showNoticeKey(msg.requestId, 'errOcrFailed', 'error');
      }
    });
  },
});
