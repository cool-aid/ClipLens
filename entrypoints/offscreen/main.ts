import { OcrEngine } from '../../lib/ocr/engine';
import type { ClipLensMessage, OffscreenOcrResponse } from '../../lib/protocol';

const engine = new OcrEngine();

chrome.runtime.onMessage.addListener(
  (message: ClipLensMessage, _sender, sendResponse: (res: OffscreenOcrResponse) => void): boolean | void => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'CLIPLENS_OFFSCREEN_GET_STATUS') {
      sendResponse({ ok: true, status: engine.getStatus() });
      return;
    }

    const replyErr = (err: unknown) =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err), status: engine.getStatus() });

    if (message.type === 'CLIPLENS_OFFSCREEN_SYNC_PACKS') {
      engine.syncOptionalPacks().then((status) => sendResponse({ ok: true, status }), replyErr);
      return true;
    }
    if (message.type === 'CLIPLENS_OFFSCREEN_RUN_OCR') {
      engine
        .runOcr({
          imageDataUrl: message.imageDataUrl,
          acquisitionPath: message.acquisitionPath,
          naturalWidth: message.naturalWidth,
          naturalHeight: message.naturalHeight,
          cropMapping: message.cropMapping,
        })
        .then((result) => sendResponse({ ok: true, result, status: engine.getStatus() }), replyErr);
      return true;
    }
  },
);
