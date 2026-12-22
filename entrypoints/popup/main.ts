import {
  getActiveLocale,
  getActiveUiLanguage,
  initUiLanguage,
  LOCALE_ENDONYMS,
  localeToBcp47,
  type MessageKey,
  normalizeUiLanguage,
  saveUiLanguage,
  setActiveUiLanguage,
  t,
  UI_LANGUAGE_OPTIONS,
} from '../../lib/i18n';
import {
  deleteKoreanPack,
  downloadAndInstallKoreanPack,
  type DownloadProgress,
  getKoreanPackMeta,
  KOREAN_HOST_ORIGINS,
  KOREAN_MODEL_URLS,
} from '../../lib/ocr/model-store';
import type { LensTextMessage } from '../../lib/protocol';
import type { EngineStatus, InferenceBackend } from '../../lib/types';

let koreanInstalled = false;
let packSizeBytes = 0;
let packBusy = false;
let lastStatus: EngineStatus | null = null;
let lastError: { kind: 'raw'; text: string } | { kind: 'key'; key: MessageKey } | null = null;
let lastProgress: DownloadProgress | null = null;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const setText = (id: string, val: string) => { const el = $(id); if (el) el.textContent = val; };
const fmtMb = (mb: number) => t('sizeMegabytes', mb.toFixed(1));
const fmtBackend = (b: InferenceBackend | null) => (b === 'webgpu' ? 'WebGPU' : b === 'wasm' ? 'WASM' : t('backendStandby'));

function fmtRecognition(installed: boolean, status: EngineStatus | null): string {
  if (!installed) return t('recognitionDefault');
  if (status?.modelStatus === 'ready' && status.activePack) {
    return status.activePack === 'korean' ? t('recognitionAutoKorean') : t('recognitionAutoDefault');
  }
  return t('recognitionAutoFourScripts');
}

function fmtProgress(p: DownloadProgress): string {
  if (p.stage === 'model') {
    const size = fmtMb(p.loadedBytes / (1024 * 1024));
    return p.percent !== null ? t('downloadingKoreanProgress', [p.percent, size]) : t('downloadingKoreanSized', size);
  }
  return p.stage === 'dict' ? t('downloadingKoreanDict') : t('savingModelOffline');
}

function renderError(): void {
  const errEl = $('error-message'), boxEl = $('error-box');
  if (!errEl) return;
  const text = lastError ? (lastError.kind === 'raw' ? lastError.text : t(lastError.key)) : '';
  errEl.textContent = text;
  (boxEl ?? errEl).hidden = !text;
}

const setError = (text: string | null) => { lastError = text ? { kind: 'raw', text } : null; renderError(); };
const setErrorKey = (key: MessageKey) => { lastError = { kind: 'key', key }; renderError(); };

function renderPopupTip(): void {
  const tipEl = $('popup-tip');
  if (!tipEl) return;
  const tokens: Record<string, () => HTMLElement> = {
    '\u0000CAPTURE\u0000': () => Object.assign(document.createElement('strong'), { textContent: t('captureRegion') }),
    '\u0000WIN\u0000': () => Object.assign(document.createElement('span'), { className: 'tip-shortcut', textContent: 'Ctrl+Shift+S' }),
    '\u0000MAC\u0000': () => Object.assign(document.createElement('span'), { className: 'tip-shortcut', textContent: 'Cmd+Shift+S' }),
  };
  const parts = t('popupTip', Object.keys(tokens)).split(/(\u0000(?:CAPTURE|WIN|MAC)\u0000)/);
  const frag = document.createDocumentFragment();
  for (const part of parts) {
    const make = tokens[part];
    if (make) frag.appendChild(make());
    else if (part) frag.appendChild(document.createTextNode(part));
  }
  tipEl.replaceChildren(frag);
}

function renderLanguageSelect(): void {
  const sel = $<HTMLSelectElement>('ui-language-select');
  if (!sel) return;
  const label = t('uiLanguageLabel');
  sel.setAttribute('aria-label', label);
  sel.title = label;

  if (sel.options.length !== UI_LANGUAGE_OPTIONS.length) {
    const frag = document.createDocumentFragment();
    for (const val of UI_LANGUAGE_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val === 'auto' ? t('uiLanguageAuto') : LOCALE_ENDONYMS[val];
      frag.appendChild(opt);
    }
    sel.replaceChildren(frag);
  } else {
    for (const opt of Array.from(sel.options)) if (opt.value === 'auto') opt.textContent = t('uiLanguageAuto');
  }
  sel.value = getActiveUiLanguage();
}

export function renderEngineStatus(status: EngineStatus): void {
  lastStatus = status;
  if (typeof status.koreanInstalled === 'boolean') koreanInstalled = status.koreanInstalled;
  setText('engine-value', fmtBackend(status.backend));
  setText('model-value', fmtRecognition(koreanInstalled, status));
  setError(status.errorMessage);
}

function renderPackUi(installed: boolean, sizeBytes: number, busy = false): void {
  koreanInstalled = installed;
  packSizeBytes = sizeBytes;
  packBusy = busy;
  setText('korean-meta', installed ? t('packsMetaInstalled') : t('packsMetaOffline'));
  setText('model-value', fmtRecognition(installed, lastStatus));
  const installRow = $('korean-install-row'), installedBlock = $('korean-installed-block');
  if (installRow) installRow.hidden = installed || busy;
  if (installedBlock) installedBlock.hidden = !installed;

  const mb = fmtMb(installed && sizeBytes > 0 ? sizeBytes / (1024 * 1024) : KOREAN_MODEL_URLS.approxSizeMb);
  setText('korean-size', installed ? t('packKoreanSizeInstalled', mb) : t('packKoreanSizeAuto', mb));
  const installBtn = $<HTMLButtonElement>('install-korean-btn');
  const removeBtn = $<HTMLButtonElement>('remove-korean-btn');
  if (installBtn) installBtn.disabled = busy;
  if (removeBtn) removeBtn.disabled = busy;
}

export function applyTranslations(): void {
  document.documentElement.lang = localeToBcp47(getActiveLocale());
  $('telemetry-strip')?.setAttribute('aria-label', t('telemetryAriaLabel'));
  $('capture-region-btn')?.setAttribute('aria-label', t('captureRegion'));

  const map: Record<string, MessageKey> = {
    'popup-subtitle': 'popupSubtitle',
    'telemetry-engine-label': 'telemetryEngine',
    'telemetry-recognition-label': 'telemetryRecognition',
    'capture-btn-label': 'captureRegion',
    'pack-heading': 'packsHeading',
    'pack-bundled-name': 'packBundledName',
    'pack-bundled-sub': 'packBundledSub',
    'pack-active-label': 'packActive',
    'pack-korean-name': 'packKoreanName',
    'install-korean-label': 'packInstall',
    'remove-korean-btn': 'packRemove',
  };
  for (const [id, key] of Object.entries(map)) setText(id, t(key));

  renderPopupTip();
  renderLanguageSelect();
  if (lastStatus) {
    const saved = lastError;
    renderEngineStatus(lastStatus);
    lastError = saved;
    renderError();
  } else {
    setText('engine-value', fmtBackend(null));
    renderError();
  }
  renderPackUi(koreanInstalled, packSizeBytes, packBusy);
  setText('korean-progress-text', lastProgress ? fmtProgress(lastProgress) : t('downloadingKorean'));
}

async function notifyPacksChanged(): Promise<void> {
  const res = (await chrome.runtime.sendMessage({ type: 'LENSTEXT_SYNC_OCR_PACKS' } satisfies LensTextMessage)) as
    | EngineStatus
    | undefined;
  if (res && typeof res === 'object' && 'modelStatus' in res) renderEngineStatus(res);
}

export async function refreshPackState(): Promise<void> {
  const meta = await getKoreanPackMeta();
  renderPackUi(meta.installed, meta.sizeBytes, false);
}

export async function refreshStatus(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'LENSTEXT_GET_ENGINE_STATUS' } satisfies LensTextMessage)) as
      | EngineStatus
      | undefined;
    renderEngineStatus(
      res && typeof res === 'object' && 'modelStatus' in res
        ? res
        : { offscreenReady: false, backend: null, modelStatus: 'idle', errorMessage: null },
    );
  } catch (err) {
    renderEngineStatus({ offscreenReady: false, backend: null, modelStatus: 'error', errorMessage: null });
    if (err instanceof Error && err.message) setError(err.message);
    else setErrorKey('errPopupBackgroundUnreachable');
  }
}

async function handleInstallKorean(): Promise<void> {
  const progressEl = $('korean-progress'), fillEl = $('korean-progress-fill');
  setError(null);
  if (chrome.permissions?.request && !(await chrome.permissions.request({ origins: KOREAN_HOST_ORIGINS }))) {
    setErrorKey('errPopupDownloadDeclined');
    return;
  }

  lastProgress = null;
  renderPackUi(false, 0, true);
  if (progressEl) progressEl.hidden = false;
  if (fillEl) fillEl.style.width = '4%';
  setText('korean-progress-text', t('downloadingKorean'));

  try {
    const stored = await downloadAndInstallKoreanPack((p) => {
      lastProgress = p;
      if (fillEl && p.percent !== null) fillEl.style.width = `${Math.max(4, p.percent)}%`;
      setText('korean-progress-text', fmtProgress(p));
    });
    await notifyPacksChanged();
    renderPackUi(true, stored.sizeBytes, false);
  } catch (err) {
    if (err instanceof Error && err.message) setError(err.message);
    else setErrorKey('errPopupInstallFailed');
    await refreshPackState();
  } finally {
    lastProgress = null;
    if (progressEl) progressEl.hidden = true;
    if (fillEl) fillEl.style.width = '0%';
  }
}

async function handleRemoveKorean(): Promise<void> {
  setError(null);
  renderPackUi(true, 0, true);
  try {
    await deleteKoreanPack();
    await notifyPacksChanged();
    renderPackUi(false, 0, false);
  } catch (err) {
    if (err instanceof Error && err.message) setError(err.message);
    else setErrorKey('errPopupRemoveFailed');
    await refreshPackState();
  }
}

if (typeof document !== 'undefined') {
  const init = () => {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { userAgentData?: { platform?: string } }) : null;
    const isMac = /mac/i.test(nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '');
    setText('capture-shortcut-badge', isMac ? 'Cmd+Shift+S' : 'Ctrl+Shift+S');
    applyTranslations();

    $('capture-region-btn')?.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'LENSTEXT_POPUP_START_ROI' } satisfies LensTextMessage).catch(() => {});
      window.close();
    });
    $('install-korean-btn')?.addEventListener('click', () => void handleInstallKorean());
    $('remove-korean-btn')?.addEventListener('click', () => void handleRemoveKorean());
    $('ui-language-select')?.addEventListener('change', (e) => {
      const next = normalizeUiLanguage((e.currentTarget as HTMLSelectElement).value);
      setActiveUiLanguage(next);
      applyTranslations();
      void saveUiLanguage(next);
    });

    void initUiLanguage(() => applyTranslations()).then(() => applyTranslations());
    void refreshStatus();
    void refreshPackState();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
