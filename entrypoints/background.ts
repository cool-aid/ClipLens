import { defineBackground } from 'wxt/utils/define-background';
import { initUiLanguage, t } from '../lib/i18n';
import {
  CAPTURE_REGION_COMMAND,
  CONTEXT_MENU_ID,
  type ClipLensMessage,
  type OffscreenOcrResponse,
} from '../lib/protocol';
import type { EngineStatus } from '../lib/types';

const OFFSCREEN_PATH = 'offscreen.html';
const IDLE_STATUS: EngineStatus = { offscreenReady: false, backend: null, modelStatus: 'idle', errorMessage: null };

export default defineBackground(() => {
  let nextRequestId = 1;
  let creatingOffscreen: Promise<void> | null = null;

  const registerMenu = () =>
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create(
        { id: CONTEXT_MENU_ID, title: t('contextMenuSelectText'), contexts: ['image', 'video'] },
        () => void chrome.runtime.lastError,
      );
    });

  const uiLanguageReady = initUiLanguage(() => {
    chrome.contextMenus.update(CONTEXT_MENU_ID, { title: t('contextMenuSelectText') }, () => {
      if (chrome.runtime.lastError) registerMenu();
    });
  });

  async function hasOffscreen(): Promise<boolean> {
    if (typeof chrome.runtime.getContexts !== 'function') return false;
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    return contexts.length > 0;
  }

  async function ensureOffscreen(): Promise<void> {
    if (await hasOffscreen()) return;
    if (!creatingOffscreen) {
      creatingOffscreen = chrome.offscreen
        .createDocument({
          url: OFFSCREEN_PATH,
          reasons: ['DOM_SCRAPING' as chrome.offscreen.Reason],
          justification: 'Run on-device WebGPU/WASM OCR inference and image cropping in an offscreen document.',
        })
        .finally(() => {
          creatingOffscreen = null;
        });
    }
    await creatingOffscreen;
  }

  async function sendToTab(
    tabId: number,
    message: ClipLensMessage,
    frameId?: number,
    injectOnFail = false,
  ): Promise<void> {
    const send = () =>
      typeof frameId === 'number'
        ? chrome.tabs.sendMessage(tabId, message, { frameId })
        : chrome.tabs.sendMessage(tabId, message);
    try {
      await send();
    } catch {
      if (!injectOnFail) return;
      try {
        await chrome.scripting.executeScript({
          target: typeof frameId === 'number' ? { tabId, frameIds: [frameId] } : { tabId },
          files: ['overlay-runtime.js'],
        });
        await send();
      } catch (err) {
        console.warn('[ClipLens] Could not deliver message to page:', err);
      }
    }
  }

  async function forwardToOffscreen(
    tabId: number,
    frameId: number | undefined,
    msg: Extract<ClipLensMessage, { type: 'CLIPLENS_OFFSCREEN_RUN_OCR' }>,
  ): Promise<void> {
    try {
      await ensureOffscreen();
      const res = (await chrome.runtime.sendMessage(msg)) as OffscreenOcrResponse | undefined;
      await sendToTab(
        tabId,
        res?.ok && res.result
          ? { type: 'CLIPLENS_ANALYSIS_RESULT', requestId: msg.requestId, ok: true, acquisitionPath: msg.acquisitionPath, result: res.result }
          : { type: 'CLIPLENS_ANALYSIS_RESULT', requestId: msg.requestId, ok: false, error: res?.error || t('errOcrNoResult') },
        frameId,
      );
    } catch (err) {
      await sendToTab(
        tabId,
        { type: 'CLIPLENS_ANALYSIS_RESULT', requestId: msg.requestId, ok: false, error: err instanceof Error ? err.message : t('errOcrRunFailed') },
        frameId,
      );
    }
  }

  const isPageTab = (tab: chrome.tabs.Tab): boolean =>
    tab.id !== undefined && (!tab.url || /^(https?|file):\/\//.test(tab.url));

  async function resolveRoiTabId(explicitTabId?: number): Promise<number | undefined> {
    if (explicitTabId !== undefined) return explicitTabId;
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (active && isPageTab(active)) return active.id;

    const pick = (tabs: chrome.tabs.Tab[]) =>
      tabs.filter(isPageTab).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
    const fallback = pick(await chrome.tabs.query({ lastFocusedWindow: true })) ?? pick(await chrome.tabs.query({}));
    if (fallback?.id !== undefined) {
      await chrome.tabs.update(fallback.id, { active: true }).catch(() => {});
      return fallback.id;
    }
    return undefined;
  }

  async function startRoiCapture(explicitTabId?: number): Promise<void> {
    const tabId = await resolveRoiTabId(explicitTabId);
    if (tabId !== undefined) {
      await sendToTab(tabId, { type: 'CLIPLENS_TOGGLE_ROI_MARQUEE', requestId: nextRequestId++ }, 0, true);
    }
  }

  async function queryOffscreenStatus(
    type: 'CLIPLENS_OFFSCREEN_GET_STATUS' | 'CLIPLENS_OFFSCREEN_SYNC_PACKS',
    errKey: 'errStatusQueryFailed' | 'errPackSyncFailed',
  ): Promise<EngineStatus> {
    try {
      if (!(await hasOffscreen())) return { ...IDLE_STATUS };
      const res = (await chrome.runtime.sendMessage({ type } satisfies ClipLensMessage)) as
        | EngineStatus
        | OffscreenOcrResponse
        | undefined;
      if (res && typeof res === 'object') {
        if ('status' in res && res.status && 'modelStatus' in res.status) return res.status;
        if ('modelStatus' in res) return res;
      }
      return { ...IDLE_STATUS, offscreenReady: true };
    } catch (err) {
      return { ...IDLE_STATUS, modelStatus: 'error', errorMessage: err instanceof Error ? err.message : t(errKey) };
    }
  }

  chrome.runtime.onInstalled.addListener(() => void uiLanguageReady.then(registerMenu));
  chrome.runtime.onStartup.addListener(() => void uiLanguageReady.then(registerMenu));

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== CONTEXT_MENU_ID || tab?.id === undefined) return;
    const frameId = typeof info.frameId === 'number' ? info.frameId : undefined;
    const mediaType = info.mediaType === 'image' || info.mediaType === 'video' ? info.mediaType : undefined;
    void sendToTab(
      tab.id,
      { type: 'CLIPLENS_START_ANALYSIS', requestId: nextRequestId++, srcUrl: info.srcUrl, mediaType },
      frameId,
      true,
    );
  });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === CAPTURE_REGION_COMMAND) void startRoiCapture(tab?.id);
  });

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (!raw || typeof raw !== 'object') return false;
    const msg = raw as ClipLensMessage;

    if (msg.type === 'CLIPLENS_POPUP_START_ROI') {
      void startRoiCapture().finally(() => sendResponse({ ok: true }));
      return true;
    }

    if (msg.type === 'CLIPLENS_ACQUIRED_DIRECT') {
      if (sender.tab?.id !== undefined) {
        void forwardToOffscreen(sender.tab.id, sender.frameId, {
          type: 'CLIPLENS_OFFSCREEN_RUN_OCR',
          requestId: msg.requestId,
          imageDataUrl: msg.dataUrl,
          acquisitionPath: 'direct-full-res',
          naturalWidth: msg.naturalWidth,
          naturalHeight: msg.naturalHeight,
        });
      }
      return false;
    }

    if (msg.type === 'CLIPLENS_REQUEST_TAB_CAPTURE') {
      const tabId = sender.tab?.id, windowId = sender.tab?.windowId;
      if (tabId === undefined || windowId === undefined) {
        sendResponse({ ok: false, error: t('errMissingTabContext') });
        return false;
      }
      void (async () => {
        try {
          const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
          sendResponse({ ok: true });
          void forwardToOffscreen(tabId, sender.frameId, {
            type: 'CLIPLENS_OFFSCREEN_RUN_OCR',
            requestId: msg.requestId,
            imageDataUrl: dataUrl,
            acquisitionPath: 'visible-tab-crop',
            naturalWidth: msg.metrics.naturalWidth,
            naturalHeight: msg.metrics.naturalHeight,
            cropMapping: msg.cropMapping,
          });
        } catch (err) {
          const error = err instanceof Error ? err.message : t('errCaptureFailed');
          sendResponse({ ok: false, error });
          await sendToTab(tabId, { type: 'CLIPLENS_ANALYSIS_RESULT', requestId: msg.requestId, ok: false, error }, sender.frameId);
        }
      })();
      return true;
    }

    if (msg.type === 'CLIPLENS_GET_ENGINE_STATUS') {
      void queryOffscreenStatus('CLIPLENS_OFFSCREEN_GET_STATUS', 'errStatusQueryFailed').then(sendResponse);
      return true;
    }

    if (msg.type === 'CLIPLENS_SYNC_OCR_PACKS') {
      void queryOffscreenStatus('CLIPLENS_OFFSCREEN_SYNC_PACKS', 'errPackSyncFailed').then(sendResponse);
      return true;
    }

    return false;
  });
});
