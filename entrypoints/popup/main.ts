import {
  deleteKoreanPack,
  downloadAndInstallKoreanPack,
  getKoreanPackMeta,
  KOREAN_HOST_ORIGINS,
} from '../../lib/ocr/model-store';
import type { LensTextMessage } from '../../lib/protocol';
import type { EngineStatus, InferenceBackend, OcrLanguagePack } from '../../lib/types';

let koreanPackInstalled = false;
let lastEngineStatus: EngineStatus | null = null;

function formatModelStatus(status: EngineStatus['modelStatus']): string {
  switch (status) {
    case 'ready':
      return 'Ready';
    case 'loading':
      return 'Loading';
    case 'error':
      return 'Error';
    case 'idle':
    default:
      return 'Idle';
  }
}

function formatBackend(backend: InferenceBackend | null): string {
  switch (backend) {
    case 'webgpu':
      return 'WebGPU';
    case 'wasm':
      return 'WASM';
    default:
      return 'Standby';
  }
}

function formatRecognitionMode(
  installed: boolean,
  status: EngineStatus | null,
): string {
  if (!installed) {
    return 'EN · ZH · JA';
  }
  if (status?.modelStatus === 'ready' && status.activePack) {
    return formatDetectedPackLabel(status.activePack);
  }
  return 'Auto (4 scripts)';
}

function formatDetectedPackLabel(pack: OcrLanguagePack): string {
  return pack === 'korean' ? 'Auto · Korean' : 'Auto · EN / ZH / JA';
}

function setError(message: string | null): void {
  const errorBoxEl = document.getElementById('error-box');
  const errorEl = document.getElementById('error-message');
  if (!errorEl) return;

  if (message) {
    errorEl.textContent = message;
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

function renderPackUi(installed: boolean, sizeBytes: number, busy = false): void {
  koreanPackInstalled = installed;

  const metaEl = document.getElementById('korean-meta');
  const modelEl = document.getElementById('model-value');
  const installRowEl = document.getElementById('korean-install-row');
  const installedBlockEl = document.getElementById('korean-installed-block');
  const sizeEl = document.getElementById('korean-size');
  const installBtn = document.getElementById('install-korean-btn') as HTMLButtonElement | null;
  const removeBtn = document.getElementById('remove-korean-btn') as HTMLButtonElement | null;

  if (metaEl) {
    metaEl.textContent = installed ? '4 scripts · Auto' : '3 scripts offline';
  }
  if (modelEl) {
    modelEl.textContent = formatRecognitionMode(installed, lastEngineStatus);
  }

  if (installRowEl) installRowEl.hidden = installed || busy;
  if (installedBlockEl) installedBlockEl.hidden = !installed;

  if (sizeEl) {
    if (installed) {
      const mb = sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` : '13.4 MB';
      sizeEl.textContent = `${mb} · Installed`;
    } else {
      sizeEl.textContent = '13.4 MB · Auto-detected';
    }
  }

  if (installBtn) {
    installBtn.disabled = busy;
  }
  if (removeBtn) {
    removeBtn.disabled = busy;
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
    renderEngineStatus({
      offscreenReady: false,
      backend: null,
      modelStatus: 'error',
      errorMessage:
        err instanceof Error ? err.message : 'Unable to reach background worker',
    });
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
      setError('Download permission for HuggingFace was declined.');
      return;
    }
  }

  renderPackUi(false, 0, true);
  if (progressEl) progressEl.hidden = false;
  if (progressFillEl) progressFillEl.style.width = '4%';
  if (progressTextEl) progressTextEl.textContent = 'Downloading Korean OCR…';

  try {
    const stored = await downloadAndInstallKoreanPack((p) => {
      if (progressFillEl && p.percent !== null) {
        progressFillEl.style.width = `${Math.max(4, p.percent)}%`;
      }
      if (!progressTextEl) return;
      if (p.stage === 'model') {
        const pct = p.percent !== null ? ` ${p.percent}%` : '';
        const mb = (p.loadedBytes / (1024 * 1024)).toFixed(1);
        progressTextEl.textContent = `Downloading Korean OCR…${pct} (${mb} MB)`;
      } else if (p.stage === 'dict') {
        progressTextEl.textContent = 'Downloading Korean dictionary…';
      } else {
        progressTextEl.textContent = 'Saving model offline…';
      }
    });

    await notifyPacksChanged();
    renderPackUi(true, stored.sizeBytes, false);
  } catch (err) {
    setError(err instanceof Error ? err.message : 'Failed to install Korean OCR model');
    await refreshPackState();
  } finally {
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
    setError(err instanceof Error ? err.message : 'Failed to remove Korean OCR model');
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
}

if (typeof document !== 'undefined') {
  const init = () => {
    updateShortcutBadge();
    wireEvents();
    void refreshStatus();
    void refreshPackState();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
