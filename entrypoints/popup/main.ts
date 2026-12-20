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
import type { EngineStatus, InferenceBackend, OcrLanguagePack } from '../../lib/types';

let koreanPackInstalled = false;
let lastPackSizeBytes = 0;
let lastPackBusy = false;
let lastEngineStatus: EngineStatus | null = null;
let lastError: { kind: 'raw'; text: string } | { kind: 'key'; key: MessageKey } | null = null;
let lastProgress: DownloadProgress | null = null;

function formatMegabytes(valueMb: number): string {
  return t('sizeMegabytes', valueMb.toFixed(1));
}

function formatModelStatus(status: EngineStatus['modelStatus']): string {
  switch (status) {
    case 'ready':
      return t('statusReady');
    case 'loading':
      return t('statusLoading');
    case 'error':
      return t('statusError');
    case 'idle':
    default:
      return t('statusIdle');
  }
}

function formatBackend(backend: InferenceBackend | null): string {
  switch (backend) {
    case 'webgpu':
      return 'WebGPU';
    case 'wasm':
      return 'WASM';
    default:
      return t('backendStandby');
  }
}

function formatRecognitionMode(
  installed: boolean,
  status: EngineStatus | null,
): string {
  if (!installed) {
    return t('recognitionDefault');
  }
  if (status?.modelStatus === 'ready' && status.activePack) {
    return formatDetectedPackLabel(status.activePack);
  }
  return t('recognitionAutoFourScripts');
}

function formatDetectedPackLabel(pack: OcrLanguagePack): string {
  return pack === 'korean'
    ? t('recognitionAutoKorean')
    : t('recognitionAutoDefault');
}

function formatDownloadProgress(progress: DownloadProgress): string {
  if (progress.stage === 'model') {
    const size = formatMegabytes(progress.loadedBytes / (1024 * 1024));
    if (progress.percent !== null) {
      return t('downloadingKoreanProgress', [progress.percent, size]);
    }
    return t('downloadingKoreanSized', size);
  }
  if (progress.stage === 'dict') {
    return t('downloadingKoreanDict');
  }
  return t('savingModelOffline');
}

function renderError(): void {
  const errorBoxEl = document.getElementById('error-box');
  const errorEl = document.getElementById('error-message');
  if (!errorEl) return;

  const text = lastError
    ? lastError.kind === 'raw'
      ? lastError.text
      : t(lastError.key)
    : null;

  if (text) {
    errorEl.textContent = text;
    if (errorBoxEl) {
      errorBoxEl.hidden = false;
    } else {
      errorEl.hidden = false;
    }
  } else {
    errorEl.textContent = '';
    if (errorBoxEl) {
      errorBoxEl.hidden = true;
    } else {
      errorEl.hidden = true;
    }
  }
}

function setError(message: string | null): void {
  lastError = message ? { kind: 'raw', text: message } : null;
  renderError();
}

function setErrorKey(key: MessageKey): void {
  lastError = { kind: 'key', key };
  renderError();
}

function renderPopupTip(): void {
  const tipEl = document.getElementById('popup-tip');
  if (!tipEl) return;

  const captureToken = '\u0000CAPTURE\u0000';
  const winToken = '\u0000WIN\u0000';
  const macToken = '\u0000MAC\u0000';
  const template = t('popupTip', [captureToken, winToken, macToken]);

  const fragment = document.createDocumentFragment();
  const parts = template.split(/(\u0000(?:CAPTURE|WIN|MAC)\u0000)/);
  for (const part of parts) {
    if (part === captureToken) {
      const strong = document.createElement('strong');
      strong.textContent = t('captureRegion');
      fragment.appendChild(strong);
    } else if (part === winToken) {
      const span = document.createElement('span');
      span.className = 'tip-shortcut';
      span.textContent = 'Ctrl+Shift+S';
      fragment.appendChild(span);
    } else if (part === macToken) {
      const span = document.createElement('span');
      span.className = 'tip-shortcut';
      span.textContent = 'Cmd+Shift+S';
      fragment.appendChild(span);
    } else if (part) {
      fragment.appendChild(document.createTextNode(part));
    }
  }
  tipEl.replaceChildren(fragment);
}

function renderLanguageSelect(): void {
  const labelEl = document.getElementById('ui-language-label');
  const selectEl = document.getElementById('ui-language-select') as HTMLSelectElement | null;
  const labelText = t('uiLanguageLabel');

  if (labelEl) {
    labelEl.textContent = labelText;
  }
  if (!selectEl) return;

  selectEl.title = labelText;

  if (selectEl.options.length !== UI_LANGUAGE_OPTIONS.length) {
    const fragment = document.createDocumentFragment();
    for (const optionValue of UI_LANGUAGE_OPTIONS) {
      const option = document.createElement('option');
      option.value = optionValue;
      option.textContent =
        optionValue === 'auto' ? t('uiLanguageAuto') : LOCALE_ENDONYMS[optionValue];
      fragment.appendChild(option);
    }
    selectEl.replaceChildren(fragment);
  } else {
    for (const option of Array.from(selectEl.options)) {
      if (option.value === 'auto') {
        option.textContent = t('uiLanguageAuto');
      }
    }
  }

  selectEl.value = getActiveUiLanguage();
}

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = value;
  }
}

export function renderEngineStatus(status: EngineStatus): void {
  lastEngineStatus = status;
  if (typeof status.koreanInstalled === 'boolean') {
    koreanPackInstalled = status.koreanInstalled;
  }

  const badgeEl = document.getElementById('status-badge');
  const engineEl = document.getElementById('engine-value');
  const modelEl = document.getElementById('model-value');

  const label = formatModelStatus(status.modelStatus);

  if (badgeEl) {
    const labelEl = badgeEl.querySelector('.status-label');
    if (labelEl) {
      labelEl.textContent = label;
    } else {
      badgeEl.textContent = label;
    }
    badgeEl.dataset.status = status.modelStatus;
  }

  if (engineEl) {
    engineEl.textContent = formatBackend(status.backend);
  }

  if (modelEl) {
    modelEl.textContent = formatRecognitionMode(koreanPackInstalled, status);
  }

  setError(status.errorMessage);
}

function renderEngineStatusKeyed(
  status: Omit<EngineStatus, 'errorMessage'>,
  errorKey: MessageKey | null,
): void {
  renderEngineStatus({ ...status, errorMessage: null });
  if (errorKey) {
    setErrorKey(errorKey);
  }
}

function renderPackUi(installed: boolean, sizeBytes: number, busy = false): void {
  koreanPackInstalled = installed;
  lastPackSizeBytes = sizeBytes;
  lastPackBusy = busy;

  const metaEl = document.getElementById('korean-meta');
  const modelEl = document.getElementById('model-value');
  const installRowEl = document.getElementById('korean-install-row');
  const installedBlockEl = document.getElementById('korean-installed-block');
  const sizeEl = document.getElementById('korean-size');
  const installBtn = document.getElementById('install-korean-btn') as HTMLButtonElement | null;
  const removeBtn = document.getElementById('remove-korean-btn') as HTMLButtonElement | null;

  if (metaEl) {
    metaEl.textContent = installed ? t('packsMetaInstalled') : t('packsMetaOffline');
  }
  if (modelEl) {
    modelEl.textContent = formatRecognitionMode(installed, lastEngineStatus);
  }

  if (installRowEl) installRowEl.hidden = installed || busy;
  if (installedBlockEl) installedBlockEl.hidden = !installed;

  if (sizeEl) {
    if (installed) {
      const mb =
        sizeBytes > 0
          ? formatMegabytes(sizeBytes / (1024 * 1024))
          : formatMegabytes(KOREAN_MODEL_URLS.approxSizeMb);
      sizeEl.textContent = t('packKoreanSizeInstalled', mb);
    } else {
      sizeEl.textContent = t(
        'packKoreanSizeAuto',
        formatMegabytes(KOREAN_MODEL_URLS.approxSizeMb),
      );
    }
  }

  if (installBtn) {
    installBtn.disabled = busy;
  }
  if (removeBtn) {
    removeBtn.disabled = busy;
  }
}

/** Re-renders every static and dynamic popup string in the active UI language. */
export function applyTranslations(): void {
  document.documentElement.lang = localeToBcp47(getActiveLocale());

  setText('popup-subtitle', t('popupSubtitle'));
  document
    .getElementById('telemetry-strip')
    ?.setAttribute('aria-label', t('telemetryAriaLabel'));
  setText('telemetry-engine-label', t('telemetryEngine'));
  setText('telemetry-recognition-label', t('telemetryRecognition'));

  const captureBtn = document.getElementById('capture-region-btn');
  const captureLabel = t('captureRegion');
  captureBtn?.setAttribute('aria-label', captureLabel);
  setText('capture-btn-label', captureLabel);

  setText('pack-heading', t('packsHeading'));
  setText('pack-bundled-name', t('packBundledName'));
  setText('pack-bundled-sub', t('packBundledSub'));
  setText('pack-active-label', t('packActive'));
  setText('pack-korean-name', t('packKoreanName'));
  setText('install-korean-label', t('packInstall'));
  setText('remove-korean-btn', t('packRemove'));

  renderPopupTip();
  renderLanguageSelect();

  if (lastEngineStatus) {
    const savedError = lastError;
    renderEngineStatus(lastEngineStatus);
    lastError = savedError;
    renderError();
  } else {
    setText('engine-value', formatBackend(null));
    const badgeLabel = document.querySelector('#status-badge .status-label');
    if (badgeLabel) {
      badgeLabel.textContent = formatModelStatus('idle');
    }
    renderError();
  }

  renderPackUi(koreanPackInstalled, lastPackSizeBytes, lastPackBusy);

  const progressTextEl = document.getElementById('korean-progress-text');
  if (progressTextEl) {
    progressTextEl.textContent = lastProgress
      ? formatDownloadProgress(lastProgress)
      : t('downloadingKorean');
  }
}

async function notifyPacksChanged(): Promise<void> {
  const response = (await chrome.runtime.sendMessage({
    type: 'LENSTEXT_SYNC_OCR_PACKS',
  } satisfies LensTextMessage)) as EngineStatus | undefined;

  if (response && typeof response === 'object' && 'modelStatus' in response) {
    renderEngineStatus(response);
  }
}

export async function refreshPackState(): Promise<void> {
  const meta = await getKoreanPackMeta();
  renderPackUi(meta.installed, meta.sizeBytes, false);
}

export async function refreshStatus(): Promise<void> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'LENSTEXT_GET_ENGINE_STATUS',
    } satisfies LensTextMessage)) as EngineStatus | undefined;

    if (response && typeof response === 'object' && 'modelStatus' in response) {
      renderEngineStatus(response);
      return;
    }

    renderEngineStatus({
      offscreenReady: false,
      backend: null,
      modelStatus: 'idle',
      errorMessage: null,
    });
  } catch (err) {
    const baseStatus = {
      offscreenReady: false,
      backend: null,
      modelStatus: 'error' as const,
    };
    if (err instanceof Error && err.message) {
      renderEngineStatus({ ...baseStatus, errorMessage: err.message });
    } else {
      renderEngineStatusKeyed(baseStatus, 'errPopupBackgroundUnreachable');
    }
  }
}

async function handleInstallKorean(): Promise<void> {
  const progressEl = document.getElementById('korean-progress');
  const progressTextEl = document.getElementById('korean-progress-text');
  const progressFillEl = document.getElementById('korean-progress-fill');

  setError(null);

  if (chrome.permissions?.request) {
    const granted = await chrome.permissions.request({
      origins: KOREAN_HOST_ORIGINS,
    });
    if (!granted) {
      setErrorKey('errPopupDownloadDeclined');
      return;
    }
  }

  lastProgress = null;
  renderPackUi(false, 0, true);
  if (progressEl) progressEl.hidden = false;
  if (progressFillEl) progressFillEl.style.width = '4%';
  if (progressTextEl) progressTextEl.textContent = t('downloadingKorean');

  try {
    const stored = await downloadAndInstallKoreanPack((p) => {
      lastProgress = p;
      if (progressFillEl && p.percent !== null) {
        progressFillEl.style.width = `${Math.max(4, p.percent)}%`;
      }
      if (progressTextEl) {
        progressTextEl.textContent = formatDownloadProgress(p);
      }
    });

    await notifyPacksChanged();
    renderPackUi(true, stored.sizeBytes, false);
  } catch (err) {
    if (err instanceof Error && err.message) {
      setError(err.message);
    } else {
      setErrorKey('errPopupInstallFailed');
    }
    await refreshPackState();
  } finally {
    lastProgress = null;
    if (progressEl) progressEl.hidden = true;
    if (progressFillEl) progressFillEl.style.width = '0%';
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
    if (err instanceof Error && err.message) {
      setError(err.message);
    } else {
      setErrorKey('errPopupRemoveFailed');
    }
    await refreshPackState();
  }
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac/i.test(platform);
}

function updateShortcutBadge(): void {
  const badgeEl = document.getElementById('capture-shortcut-badge');
  if (badgeEl) {
    badgeEl.textContent = isMacPlatform() ? 'Cmd+Shift+S' : 'Ctrl+Shift+S';
  }
}

function handleCaptureRegionClick(): void {
  void chrome.runtime
    .sendMessage({
      type: 'LENSTEXT_POPUP_START_ROI',
    } satisfies LensTextMessage)
    .catch(() => {});
  window.close();
}

function wireEvents(): void {
  document.getElementById('capture-region-btn')?.addEventListener('click', () => {
    handleCaptureRegionClick();
  });
  document.getElementById('install-korean-btn')?.addEventListener('click', () => {
    void handleInstallKorean();
  });
  document.getElementById('remove-korean-btn')?.addEventListener('click', () => {
    void handleRemoveKorean();
  });
  document
    .getElementById('ui-language-select')
    ?.addEventListener('change', (event) => {
      const target = event.currentTarget as HTMLSelectElement;
      const next = normalizeUiLanguage(target.value);
      setActiveUiLanguage(next);
      applyTranslations();
      void saveUiLanguage(next);
    });
}

if (typeof document !== 'undefined') {
  const init = () => {
    updateShortcutBadge();
    applyTranslations();
    wireEvents();
    void initUiLanguage(() => {
      applyTranslations();
    }).then(() => {
      applyTranslations();
    });
    void refreshStatus();
    void refreshPackState();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
