import {
  deleteKoreanPack,
  downloadAndInstallKoreanPack,
  getKoreanPackMeta,
  KOREAN_HOST_ORIGINS,
} from '../../lib/ocr/model-store';
import type { LensTextMessage } from '../../lib/protocol';
import type { EngineStatus, OcrLanguagePack } from '../../lib/types';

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

function formatRecognitionMode(
  installed: boolean,
  status: EngineStatus | null,
): string {
  if (!installed) {
    return 'EN / ZH / JA';
  }
  if (status?.modelStatus === 'ready' && status.activePack) {
    return formatDetectedPackLabel(status.activePack);
  }
  return 'Auto (EN / ZH / JA / KO)';
}

function formatDetectedPackLabel(pack: OcrLanguagePack): string {
  return pack === 'korean' ? 'Auto · Korean (KO)' : 'Auto · EN / ZH / JA';
}

export function renderEngineStatus(status: EngineStatus): void {
  lastEngineStatus = status;
  if (typeof status.koreanInstalled === 'boolean') {
    koreanPackInstalled = status.koreanInstalled;
  }

  const badgeEl = document.getElementById('status-badge');
  const modelEl = document.getElementById('model-value');
  const errorEl = document.getElementById('error-message');

  const label = formatModelStatus(status.modelStatus);

  if (badgeEl) {
    badgeEl.textContent = label;
    badgeEl.dataset.status = status.modelStatus;
  }

  if (modelEl) {
    modelEl.textContent = formatRecognitionMode(koreanPackInstalled, status);
  }

  if (errorEl) {
    if (status.errorMessage) {
      errorEl.textContent = status.errorMessage;
      errorEl.hidden = false;
    } else {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
  }
}

function setError(message: string | null): void {
  const errorEl = document.getElementById('error-message');
  if (!errorEl) return;
  if (message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  } else {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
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
    metaEl.textContent = installed ? 'Auto-detect' : 'Default only';
  }
  if (modelEl) {
    modelEl.textContent = formatRecognitionMode(installed, lastEngineStatus);
  }

  if (installRowEl) installRowEl.hidden = installed || busy;
  if (installedBlockEl) installedBlockEl.hidden = !installed;

  if (sizeEl && installed) {
    const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
    sizeEl.textContent = `Korean installed (${mb} MB)`;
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

function wireEvents(): void {
  document.getElementById('install-korean-btn')?.addEventListener('click', () => {
    void handleInstallKorean();
  });
  document.getElementById('remove-korean-btn')?.addEventListener('click', () => {
    void handleRemoveKorean();
  });
}

if (typeof document !== 'undefined') {
  const init = () => {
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
