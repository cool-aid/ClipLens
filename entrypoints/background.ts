import { defineBackground } from 'wxt/utils/define-background';
import {
  CONTEXT_MENU_ID,
  type LensTextMessage,
  type OffscreenOcrResponse,
} from '../lib/protocol';
import type { EngineStatus } from '../lib/types';

const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';

const IDLE_ENGINE_STATUS: EngineStatus = {
  offscreenReady: false,
  backend: null,
  modelStatus: 'idle',
  errorMessage: null,
};

export default defineBackground(() => {
  let nextRequestId = 1;
  let creatingOffscreen: Promise<void> | null = null;

  function registerContextMenu(): void {
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create(
        {
          id: CONTEXT_MENU_ID,
          title: 'Select Text with LensText',
          contexts: ['image'],
        },
        () => {
          void chrome.runtime.lastError;
        },
      );
    });
  }

  async function hasOffscreenDocument(): Promise<boolean> {
    if (typeof chrome.runtime.getContexts !== 'function') {
      return false;
    }
    const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
      documentUrls: [offscreenUrl],
    });
    return contexts.length > 0;
  }

  async function ensureOffscreenDocument(): Promise<void> {
    if (await hasOffscreenDocument()) {
      return;
    }
    if (creatingOffscreen) {
      await creatingOffscreen;
      return;
    }

    creatingOffscreen = chrome.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ['DOM_SCRAPING' as chrome.offscreen.Reason],
      justification:
        'Run on-device WebGPU/WASM OCR inference and image cropping in an offscreen document.',
    });

    try {
      await creatingOffscreen;
    } finally {
      creatingOffscreen = null;
    }
  }

  async function sendResultToTab(
    tabId: number,
    frameId: number | undefined,
    message: Extract<LensTextMessage, { type: 'LENSTEXT_ANALYSIS_RESULT' }>,
  ): Promise<void> {
    try {
      if (typeof frameId === 'number') {
        await chrome.tabs.sendMessage(tabId, message, { frameId });
      } else {
        await chrome.tabs.sendMessage(tabId, message);
      }
    } catch {
      // Tab or frame may have navigated away or closed before OCR completed.
    }
  }

  async function forwardToOffscreenAndDeliver(
    tabId: number,
    frameId: number | undefined,
    offscreenMessage: Extract<
      LensTextMessage,
      { type: 'LENSTEXT_OFFSCREEN_RUN_OCR' }
    >,
  ): Promise<void> {
    try {
      await ensureOffscreenDocument();
      const response = (await chrome.runtime.sendMessage(
        offscreenMessage,
      )) as OffscreenOcrResponse | undefined;

      if (response?.ok && response.result) {
        await sendResultToTab(tabId, frameId, {
          type: 'LENSTEXT_ANALYSIS_RESULT',
          requestId: offscreenMessage.requestId,
          ok: true,
          acquisitionPath: offscreenMessage.acquisitionPath,
          result: response.result,
        });
      } else {
        await sendResultToTab(tabId, frameId, {
          type: 'LENSTEXT_ANALYSIS_RESULT',
          requestId: offscreenMessage.requestId,
          ok: false,
          error: response?.error || 'OCR engine returned no result',
        });
      }
    } catch (err) {
      await sendResultToTab(tabId, frameId, {
        type: 'LENSTEXT_ANALYSIS_RESULT',
        requestId: offscreenMessage.requestId,
        ok: false,
        error:
          err instanceof Error ? err.message : 'Failed to run on-device OCR',
      });
    }
  }

  async function handleTabCapture(
    tabId: number,
    windowId: number,
    frameId: number | undefined,
    message: Extract<LensTextMessage, { type: 'LENSTEXT_REQUEST_TAB_CAPTURE' }>,
  ): Promise<void> {
    try {
      const screenshotDataUrl = await chrome.tabs.captureVisibleTab(windowId, {
        format: 'png',
      });

      await forwardToOffscreenAndDeliver(tabId, frameId, {
        type: 'LENSTEXT_OFFSCREEN_RUN_OCR',
        requestId: message.requestId,
        imageDataUrl: screenshotDataUrl,
        acquisitionPath: 'visible-tab-crop',
        naturalWidth: message.metrics.naturalWidth,
        naturalHeight: message.metrics.naturalHeight,
        cropMapping: message.cropMapping,
      });
    } catch (err) {
      await sendResultToTab(tabId, frameId, {
        type: 'LENSTEXT_ANALYSIS_RESULT',
        requestId: message.requestId,
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Failed to capture visible tab for cross-origin image',
      });
    }
  }

  async function queryEngineStatus(): Promise<EngineStatus> {
    try {
      const ready = await hasOffscreenDocument();
      if (!ready) {
        return { ...IDLE_ENGINE_STATUS };
      }

      const response = (await chrome.runtime.sendMessage({
        type: 'LENSTEXT_OFFSCREEN_GET_STATUS',
      } satisfies LensTextMessage)) as
        | EngineStatus
        | OffscreenOcrResponse
        | undefined;

      if (response && typeof response === 'object') {
        if ('status' in response && response.status && 'modelStatus' in response.status) {
          return response.status;
        }
        if ('modelStatus' in response) {
          return response;
        }
      }

      return {
        offscreenReady: true,
        backend: null,
        modelStatus: 'idle',
        errorMessage: null,
      };
    } catch (err) {
      return {
        offscreenReady: false,
        backend: null,
        modelStatus: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to query OCR status',
      };
    }
  }

  chrome.runtime.onInstalled.addListener(() => {
    registerContextMenu();
  });

  chrome.runtime.onStartup.addListener(() => {
    registerContextMenu();
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== CONTEXT_MENU_ID || tab?.id === undefined) {
      return;
    }

    const tabId = tab.id;
    const frameId = typeof info.frameId === 'number' ? info.frameId : undefined;
    const requestId = nextRequestId++;
    const message: LensTextMessage = {
      type: 'LENSTEXT_START_ANALYSIS',
      requestId,
      srcUrl: info.srcUrl,
    };

    const sendToTab = () =>
      frameId !== undefined
        ? chrome.tabs.sendMessage(tabId, message, { frameId })
        : chrome.tabs.sendMessage(tabId, message);

    void sendToTab().catch(async () => {
      // Content script may not yet be injected on tabs that were already open
      // before the extension was installed/reloaded. Inject on demand via activeTab.
      try {
        await chrome.scripting.executeScript({
          target: frameId !== undefined ? { tabId, frameIds: [frameId] } : { tabId },
          files: ['content-scripts/content.js'],
        });
        await sendToTab();
      } catch (err) {
        console.warn('[LensText] Could not start analysis on this page:', err);
      }
    });
  });

  chrome.runtime.onMessage.addListener(
    (rawMessage: unknown, sender, sendResponse) => {
      if (!rawMessage || typeof rawMessage !== 'object') {
        return false;
      }

      const message = rawMessage as LensTextMessage;

      if (message.type === 'LENSTEXT_ACQUIRED_DIRECT') {
        const tabId = sender.tab?.id;
        if (tabId === undefined) {
          return false;
        }
        void forwardToOffscreenAndDeliver(tabId, sender.frameId, {
          type: 'LENSTEXT_OFFSCREEN_RUN_OCR',
          requestId: message.requestId,
          imageDataUrl: message.dataUrl,
          acquisitionPath: 'direct-full-res',
          naturalWidth: message.naturalWidth,
          naturalHeight: message.naturalHeight,
        });
        return false;
      }

      if (message.type === 'LENSTEXT_REQUEST_TAB_CAPTURE') {
        const tabId = sender.tab?.id;
        const windowId = sender.tab?.windowId;
        if (tabId === undefined || windowId === undefined) {
          return false;
        }
        void handleTabCapture(tabId, windowId, sender.frameId, message);
        return false;
      }

      if (message.type === 'LENSTEXT_GET_ENGINE_STATUS') {
        void queryEngineStatus().then((status) => {
          sendResponse(status);
        });
        return true;
      }

      if (message.type === 'LENSTEXT_SYNC_OCR_PACKS') {
        void (async () => {
          try {
            const ready = await hasOffscreenDocument();
            if (!ready) {
              sendResponse({
                ...IDLE_ENGINE_STATUS,
              } satisfies EngineStatus);
              return;
            }
            const response = (await chrome.runtime.sendMessage({
              type: 'LENSTEXT_OFFSCREEN_SYNC_PACKS',
            } satisfies LensTextMessage)) as OffscreenOcrResponse | undefined;
            if (response?.status) {
              sendResponse(response.status);
            } else {
              sendResponse({
                ...IDLE_ENGINE_STATUS,
                offscreenReady: true,
              } satisfies EngineStatus);
            }
          } catch (err) {
            sendResponse({
              offscreenReady: false,
              backend: null,
              modelStatus: 'error',
              errorMessage:
                err instanceof Error ? err.message : 'Failed to sync OCR language packs',
            } satisfies EngineStatus);
          }
        })();
        return true;
      }

      return false;
    },
  );
});
