import { defineContentScript } from 'wxt/utils/define-content-script';
import { extractImageMetrics, tryDirectImageRead } from '../lib/acquisition';
import { computeViewportCropMapping } from '../lib/geometry';
import { OverlayController } from '../lib/overlay/controller';
import type { LensTextMessage } from '../lib/protocol';

function findImageInEvent(event: MouseEvent): HTMLImageElement | null {
  if (typeof event.composedPath === 'function') {
    for (const node of event.composedPath()) {
      if (node instanceof HTMLImageElement) {
        return node;
      }
    }
  }

  if (event.target instanceof HTMLImageElement) {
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
      if (el instanceof HTMLImageElement) {
        return el;
      }
    }
  }

  return null;
}

function findImageBySrcUrl(srcUrl?: string): HTMLImageElement | null {
  if (!srcUrl) {
    return null;
  }
  const images = Array.from(document.querySelectorAll('img'));
  for (const img of images) {
    if (img.currentSrc === srcUrl || img.src === srcUrl) {
      return img;
    }
  }
  try {
    const decodedTarget = decodeURI(srcUrl);
    for (const img of images) {
      const current = img.currentSrc || img.src;
      if (!current) continue;
      if (decodeURI(current) === decodedTarget) {
        return img;
      }
      try {
        if (new URL(current, window.location.href).href === srcUrl) {
          return img;
        }
      } catch {
        // ignore invalid URL
      }
    }
  } catch {
    // ignore malformed URI
  }
  if (images.length === 1) {
    return images[0] ?? null;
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
    let lastContextImgRef: WeakRef<HTMLImageElement> | null = null;
    let activeRequestId: number | null = null;

    document.addEventListener(
      'contextmenu',
      (event: MouseEvent) => {
        const img = findImageInEvent(event);
        if (img) {
          lastContextImgRef = new WeakRef(img);
        }
      },
      { capture: true, passive: true },
    );

    async function handleStartAnalysis(
      requestId: number,
      srcUrl?: string,
    ): Promise<void> {
      const trackedImg = lastContextImgRef?.deref() ?? null;
      const targetImg =
        trackedImg && trackedImg.isConnected
          ? trackedImg
          : findImageBySrcUrl(srcUrl);

      if (!targetImg || !targetImg.isConnected) {
        return;
      }

      activeRequestId = requestId;
      overlay.startLoading(targetImg, requestId);

      const direct = await tryDirectImageRead(targetImg);

      // Ignore if a newer request replaced this one or the image was removed.
      if (activeRequestId !== requestId || !targetImg.isConnected) {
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
          if (activeRequestId === requestId) {
            overlay.showNotice(
              requestId,
              err instanceof Error ? err.message : 'Failed to send image for OCR',
              'error',
            );
          }
        }
        return;
      }

      if (direct.reason === 'not-loaded') {
        overlay.showNotice(requestId, 'Image is not loaded yet', 'error');
        return;
      }

      // Path B: CORS-blocked fallback via visible-tab capture.
      const metrics = extractImageMetrics(targetImg);
      const cropMapping = computeViewportCropMapping(metrics);

      if (!cropMapping) {
        overlay.showNotice(
          requestId,
          'Image is outside the visible viewport',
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

      try {
        await chrome.runtime.sendMessage(captureMessage);
      } catch (err) {
        if (activeRequestId === requestId) {
          overlay.showNotice(
            requestId,
            err instanceof Error
              ? err.message
              : 'Failed to request visible tab capture',
            'error',
          );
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

      if (message.type === 'LENSTEXT_ANALYSIS_RESULT') {
        if (message.requestId !== activeRequestId) {
          return;
        }
        if (message.ok) {
          overlay.renderResult(message.requestId, message.result);
        } else {
          overlay.showNotice(
            message.requestId,
            message.error || 'OCR analysis failed',
            'error',
          );
        }
      }
    });
  },
});
