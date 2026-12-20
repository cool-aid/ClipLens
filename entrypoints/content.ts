import { defineContentScript } from 'wxt/utils/define-content-script';
import { extractMediaMetrics, tryDirectMediaRead } from '../lib/acquisition';
import {
  computeRoiViewportCropMapping,
  computeViewportCropMapping,
} from '../lib/geometry';
import { initUiLanguage } from '../lib/i18n';
import { OverlayController } from '../lib/overlay/controller';
import { MarqueeController } from '../lib/overlay/marquee';
import type { LensTextMessage } from '../lib/protocol';
import type { MediaTargetElement } from '../lib/types';

function isMediaTarget(node: unknown): node is MediaTargetElement {
  return node instanceof HTMLImageElement || node instanceof HTMLVideoElement;
}

function waitTwoAnimationFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}

function findMediaInEvent(event: MouseEvent): MediaTargetElement | null {
  if (typeof event.composedPath === 'function') {
    for (const node of event.composedPath()) {
      if (isMediaTarget(node)) {
        return node;
      }
    }
  }

  if (isMediaTarget(event.target)) {
    return event.target;
  }

  if (event.target instanceof Element) {
    const pictureImg = event.target.closest('picture')?.querySelector('img');
    if (pictureImg instanceof HTMLImageElement) {
      return pictureImg;
    }
  }

  if (typeof document.elementsFromPoint === 'function') {
    const hitElements = document.elementsFromPoint(event.clientX, event.clientY);
    for (const el of hitElements) {
      if (isMediaTarget(el)) {
        return el;
      }
    }
  }

  return null;
}

function findMediaBySrcUrl(srcUrl?: string): MediaTargetElement | null {
  if (!srcUrl) {
    return null;
  }
  const mediaElements = Array.from(document.querySelectorAll('img, video')).filter(
    isMediaTarget,
  );
  for (const el of mediaElements) {
    if (el.currentSrc === srcUrl || el.src === srcUrl) {
      return el;
    }
  }
  try {
    const decodedTarget = decodeURI(srcUrl);
    for (const el of mediaElements) {
      const current = el.currentSrc || el.src;
      if (!current) continue;
      if (decodeURI(current) === decodedTarget) {
        return el;
      }
      try {
        if (new URL(current, window.location.href).href === srcUrl) {
          return el;
        }
      } catch {
        // ignore invalid URL
      }
    }
  } catch {
    // ignore malformed URI
  }
  if (mediaElements.length === 1) {
    return mediaElements[0] ?? null;
  }
  return null;
}

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  main() {
    const win = window as Window & { __lenstextContentInitialized?: boolean };
    if (win.__lenstextContentInitialized) {
      return;
    }
    win.__lenstextContentInitialized = true;
    const overlay = new OverlayController();
    const marquee = new MarqueeController();
    void initUiLanguage(() => {
      overlay.refreshTranslations();
      marquee.refreshTranslations();
    });
    let lastContextMediaRef: WeakRef<MediaTargetElement> | null = null;
    let activeRequestId: number | null = null;

    // Ensure Escape always cancels in-flight capture/analysis requests even
    // during brief async gaps before the overlay mounts its own keydown listener.
    window.addEventListener(
      'keydown',
      (event: KeyboardEvent) => {
        if (
          event.key === 'Escape' ||
          event.key === 'Esc' ||
          event.code === 'Escape'
        ) {
          if (marquee.isActive()) {
            marquee.cancel();
          }
          if (overlay.isActive()) {
            overlay.dismiss();
          }
          activeRequestId = null;
        }
      },
      true,
    );

    document.addEventListener(
      'contextmenu',
      (event: MouseEvent) => {
        const media = findMediaInEvent(event);
        lastContextMediaRef = media ? new WeakRef(media) : null;
      },
      { capture: true, passive: true },
    );

    async function handleStartAnalysis(
      requestId: number,
      srcUrl?: string,
    ): Promise<void> {
      const trackedMedia = lastContextMediaRef?.deref() ?? null;
      const target =
        trackedMedia && trackedMedia.isConnected
          ? trackedMedia
          : findMediaBySrcUrl(srcUrl);

      if (!target || !target.isConnected) {
        return;
      }

      marquee.cancel();
      activeRequestId = requestId;

      if (target instanceof HTMLVideoElement && !target.paused) {
        target.pause();
      }

      overlay.startLoading(target, requestId);

      const direct = await tryDirectMediaRead(target);

      // Ignore if a newer request replaced this one, the overlay was dismissed,
      // or the target element was removed from the DOM.
      if (
        activeRequestId !== requestId ||
        !target.isConnected ||
        overlay.getActiveRequestId() !== requestId
      ) {
        return;
      }

      if (direct.ok) {
        const message: LensTextMessage = {
          type: 'LENSTEXT_ACQUIRED_DIRECT',
          requestId,
          dataUrl: direct.dataUrl,
          naturalWidth: direct.naturalWidth,
          naturalHeight: direct.naturalHeight,
        };
        try {
          await chrome.runtime.sendMessage(message);
        } catch (err) {
          if (
            activeRequestId === requestId &&
            overlay.getActiveRequestId() === requestId
          ) {
            if (err instanceof Error && err.message) {
              overlay.showNotice(requestId, err.message, 'error');
            } else {
              overlay.showNoticeKey(requestId, 'errSendImageFailed', 'error');
            }
          }
        }
        return;
      }

      if (direct.reason === 'not-loaded') {
        overlay.showNoticeKey(
          requestId,
          target instanceof HTMLVideoElement ? 'errVideoNotReady' : 'errImageNotLoaded',
          'error',
        );
        return;
      }

      if (direct.reason === 'drm-protected') {
        overlay.showNoticeKey(requestId, 'errDrmProtected', 'error');
        return;
      }

      // Path B: CORS-blocked fallback via visible-tab capture.
      const metrics = extractMediaMetrics(target);
      const cropMapping = computeViewportCropMapping(metrics);

      if (!cropMapping) {
        overlay.showNoticeKey(
          requestId,
          target instanceof HTMLVideoElement
            ? 'errVideoOutsideViewport'
            : 'errImageOutsideViewport',
          'info',
        );
        return;
      }

      const captureMessage: LensTextMessage = {
        type: 'LENSTEXT_REQUEST_TAB_CAPTURE',
        requestId,
        metrics,
        cropMapping,
      };

      overlay.setHiddenForCapture(true);
      try {
        await waitTwoAnimationFrames();
        if (
          activeRequestId !== requestId ||
          !target.isConnected ||
          overlay.getActiveRequestId() !== requestId
        ) {
          return;
        }
        await chrome.runtime.sendMessage(captureMessage);
      } catch (err) {
        if (
          activeRequestId === requestId &&
          overlay.getActiveRequestId() === requestId
        ) {
          if (err instanceof Error && err.message) {
            overlay.showNotice(requestId, err.message, 'error');
          } else {
            overlay.showNoticeKey(requestId, 'errRequestCaptureFailed', 'error');
          }
        }
      } finally {
        if (overlay.getActiveRequestId() === requestId) {
          overlay.setHiddenForCapture(false);
        }
      }
    }

    chrome.runtime.onMessage.addListener((rawMessage: unknown) => {
      if (!rawMessage || typeof rawMessage !== 'object') {
        return;
      }
      const message = rawMessage as LensTextMessage;

      if (message.type === 'LENSTEXT_START_ANALYSIS') {
        void handleStartAnalysis(message.requestId, message.srcUrl);
        return;
      }

      if (message.type === 'LENSTEXT_TOGGLE_ROI_MARQUEE') {
        if (window !== window.top) {
          return;
        }

        if (marquee.isActive()) {
          marquee.cancel();
          return;
        }

        overlay.dismiss();
        activeRequestId = null;

        marquee.start({
          onComplete: async (rect) => {
            const viewportWidth =
              document.documentElement?.clientWidth || window.innerWidth;
            const viewportHeight =
              document.documentElement?.clientHeight || window.innerHeight;
            const roiPayload = computeRoiViewportCropMapping(
              rect,
              window.devicePixelRatio || 1,
              viewportWidth,
              viewportHeight,
            );

            if (!roiPayload) {
              return;
            }

            activeRequestId = message.requestId;

            const captureMessage: LensTextMessage = {
              type: 'LENSTEXT_REQUEST_TAB_CAPTURE',
              requestId: message.requestId,
              metrics: roiPayload.metrics,
              cropMapping: roiPayload.cropMapping,
            };

            let captureResponse: { ok?: boolean; error?: string } | undefined;
            try {
              captureResponse = (await chrome.runtime.sendMessage(
                captureMessage,
              )) as { ok?: boolean; error?: string } | undefined;
            } catch (err) {
              if (activeRequestId === message.requestId) {
                overlay.startLoadingRoi(
                  roiPayload.metrics.contentBox,
                  message.requestId,
                );
                if (err instanceof Error && err.message) {
                  overlay.showNotice(message.requestId, err.message, 'error');
                } else {
                  overlay.showNoticeKey(
                    message.requestId,
                    'errRequestCaptureFailed',
                    'error',
                  );
                }
              }
              return;
            }

            if (activeRequestId !== message.requestId) {
              return;
            }

            overlay.startLoadingRoi(
              roiPayload.metrics.contentBox,
              message.requestId,
            );

            if (captureResponse && captureResponse.ok === false) {
              if (captureResponse.error) {
                overlay.showNotice(
                  message.requestId,
                  captureResponse.error,
                  'error',
                );
              } else {
                overlay.showNoticeKey(
                  message.requestId,
                  'errCaptureFailed',
                  'error',
                );
              }
            }
          },
        });
        return;
      }

      if (message.type === 'LENSTEXT_ANALYSIS_RESULT') {
        if (message.requestId !== activeRequestId) {
          return;
        }
        if (message.ok) {
          overlay.renderResult(message.requestId, message.result);
        } else if (message.error) {
          overlay.showNotice(message.requestId, message.error, 'error');
        } else {
          overlay.showNoticeKey(message.requestId, 'errOcrFailed', 'error');
        }
      }
    });
  },
});
