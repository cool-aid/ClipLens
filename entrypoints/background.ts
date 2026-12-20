import { defineBackground } from 'wxt/utils/define-background';
import { initUiLanguage, t } from '../lib/i18n';
import {
  CAPTURE_REGION_COMMAND,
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
          title: t('contextMenuSelectText'),
          contexts: ['image', 'video'],
        },
        () => {
          void chrome.runtime.lastError;
        },
      );
    });
  }

  function updateContextMenuTitle(): void {
    chrome.contextMenus.update(
      CONTEXT_MENU_ID,
      { title: t('contextMenuSelectText') },
      () => {
        if (chrome.runtime.lastError) {
          registerContextMenu();
        }
      },
    );
  }

  const uiLanguageReady = initUiLanguage(() => {
    updateContextMenuTitle();
  });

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
          error: response?.error || t('errOcrNoResult'),
        });
      }
    } catch (err) {
      await sendResultToTab(tabId, frameId, {
        type: 'LENSTEXT_ANALYSIS_RESULT',
        requestId: offscreenMessage.requestId,
        ok: false,
        error:
          err instanceof Error ? err.message : t('errOcrRunFailed'),
      });
    }
  }

  async function handleTabCapture(
    tabId: number,
    windowId: number,
    frameId: number | undefined,
    message: Extract<LensTextMessage, { type: 'LENSTEXT_REQUEST_TAB_CAPTURE' }>,
    sendResponse: (response: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    let screenshotDataUrl: string;
    try {
      screenshotDataUrl = await chrome.tabs.captureVisibleTab(windowId, {
        format: 'png',
      });
      sendResponse({ ok: true });
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : t('errCaptureFailed');
      sendResponse({ ok: false, error: errorMessage });
      await sendResultToTab(tabId, frameId, {
        type: 'LENSTEXT_ANALYSIS_RESULT',
        requestId: message.requestId,
        ok: false,
        error: errorMessage,
      });
      return;
    }

    void forwardToOffscreenAndDeliver(tabId, frameId, {
      type: 'LENSTEXT_OFFSCREEN_RUN_OCR',
      requestId: message.requestId,
      imageDataUrl: screenshotDataUrl,
      acquisitionPath: 'visible-tab-crop',
      naturalWidth: message.metrics.naturalWidth,
      naturalHeight: message.metrics.naturalHeight,
      cropMapping: message.cropMapping,
    });
  }

  function isCandidatePageTab(tab: chrome.tabs.Tab): boolean {
    if (tab.id === undefined) {
      return false;
    }
    if (!tab.url) {
      // Without the "tabs" permission, Chrome omits `url` on non-extension tabs
      // until activeTab is granted, while exposing `chrome-extension://` URLs.
      return true;
    }
    return (
      tab.url.startsWith('http://') ||
      tab.url.startsWith('https://') ||
      tab.url.startsWith('file://')
    );
  }

  function pickMostRecentPageTab(
    tabs: chrome.tabs.Tab[],
  ): chrome.tabs.Tab | undefined {
    return tabs
      .filter(isCandidatePageTab)
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  }

  async function resolveRoiTargetTabId(
    explicitTabId?: number,
  ): Promise<number | undefined> {
    if (explicitTabId !== undefined) {
      return explicitTabId;
    }

    const [activeTab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    if (activeTab && isCandidatePageTab(activeTab)) {
      return activeTab.id;
    }

    // When popup.html is opened as a tab, the active tab is chrome-extension://.
    // Fall back to the most recently accessed webpage tab.
    const windowTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    let fallbackTab = pickMostRecentPageTab(windowTabs);
    if (!fallbackTab) {
      const allTabs = await chrome.tabs.query({});
      fallbackTab = pickMostRecentPageTab(allTabs);
    }

    if (fallbackTab?.id !== undefined) {
      try {
        await chrome.tabs.update(fallbackTab.id, { active: true });
      } catch {
        // Ignore if tab activation fails; messaging still targets fallbackTab.id.
      }
      return fallbackTab.id;
    }

    return undefined;
  }

  async function startRoiCaptureInActiveTab(
    explicitTabId?: number,
  ): Promise<void> {
    const targetTabId = await resolveRoiTargetTabId(explicitTabId);
    if (targetTabId === undefined) {
      return;
    }

    const requestId = nextRequestId++;
    const message: LensTextMessage = {
      type: 'LENSTEXT_TOGGLE_ROI_MARQUEE',
      requestId,
    };

    try {
      await chrome.tabs.sendMessage(targetTabId, message, { frameId: 0 });
    } catch {
      // Content script may not yet be injected on tabs that were already open
      // before the extension was installed/reloaded. Inject on demand via activeTab.
      try {
        await chrome.scripting.executeScript({
          target: { tabId: targetTabId, frameIds: [0] },
          files: ['content-scripts/content.js'],
        });
        await chrome.tabs.sendMessage(targetTabId, message, { frameId: 0 });
      } catch (err) {
        console.warn('[LensText] Could not start region capture on this page:', err);
      }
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
          err instanceof Error ? err.message : t('errStatusQueryFailed'),
      };
    }
  }

  chrome.runtime.onInstalled.addListener(() => {
    void uiLanguageReady.then(() => {
      registerContextMenu();
    });
  });

  chrome.runtime.onStartup.addListener(() => {
    void uiLanguageReady.then(() => {
      registerContextMenu();
    });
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

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === CAPTURE_REGION_COMMAND) {
      void startRoiCaptureInActiveTab(tab?.id);
    }
  });

  chrome.runtime.onMessage.addListener(
    (rawMessage: unknown, sender, sendResponse) => {
      if (!rawMessage || typeof rawMessage !== 'object') {
        return false;
      }

      const message = rawMessage as LensTextMessage;

      if (message.type === 'LENSTEXT_POPUP_START_ROI') {
        void startRoiCaptureInActiveTab();
        sendResponse({ ok: true });
        return false;
      }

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
          sendResponse({ ok: false, error: t('errMissingTabContext') });
          return false;
        }
        void handleTabCapture(
          tabId,
          windowId,
          sender.frameId,
          message,
          sendResponse,
        );
        return true;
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
                err instanceof Error ? err.message : t('errPackSyncFailed'),
            } satisfies EngineStatus);
          }
        })();
        return true;
      }

      return false;
    },
  );
});
