import { OcrEngine } from '../../lib/ocr/engine';
import type { LensTextMessage, OffscreenOcrResponse } from '../../lib/protocol';

const engine = new OcrEngine();

chrome.runtime.onMessage.addListener(
  (
    message: LensTextMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: OffscreenOcrResponse) => void,
  ): boolean | void => {
    if (!message || typeof message !== 'object') {
      return;
    }

    if (message.type === 'LENSTEXT_OFFSCREEN_GET_STATUS') {
      sendResponse({
        ok: true,
        status: engine.getStatus(),
      });
      return;
    }

    if (message.type === 'LENSTEXT_OFFSCREEN_SYNC_PACKS') {
      engine
        .syncOptionalPacks()
        .then((status) => {
          sendResponse({
            ok: true,
            status,
          });
        })
        .catch((err: unknown) => {
          const errorMessage = err instanceof Error ? err.message : String(err);
          sendResponse({
            ok: false,
            error: errorMessage,
            status: engine.getStatus(),
          });
        });
      return true;
    }

    if (message.type === 'LENSTEXT_OFFSCREEN_RUN_OCR') {
      engine
        .runOcr({
          imageDataUrl: message.imageDataUrl,
          acquisitionPath: message.acquisitionPath,
          naturalWidth: message.naturalWidth,
          naturalHeight: message.naturalHeight,
          cropMapping: message.cropMapping,
        })
        .then((result) => {
          sendResponse({
            ok: true,
            result,
            status: engine.getStatus(),
          });
        })
        .catch((err: unknown) => {
          const errorMessage = err instanceof Error ? err.message : String(err);
          sendResponse({
            ok: false,
            error: errorMessage,
            status: engine.getStatus(),
          });
        });
      return true;
    }
  },
);
