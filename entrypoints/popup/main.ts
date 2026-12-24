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
  deleteLanguagePack,
  downloadAndInstallLanguagePack,
  type DownloadProgress,
  getAllPackMeta,
  OPTIONAL_LANGUAGE_PACK_IDS,
  OPTIONAL_LANGUAGE_PACK_MAP,
  OPTIONAL_LANGUAGE_PACKS,
  type PackMeta,
} from '../../lib/ocr/model-store';
import type { ClipLensMessage } from '../../lib/protocol';
import type { EngineStatus, InferenceBackend, OptionalOcrLanguagePack } from '../../lib/types';

interface PackLabelKeys {
  name: MessageKey;
  desc?: MessageKey;
}

const PACK_LABEL_KEYS: Readonly<Record<OptionalOcrLanguagePack, PackLabelKeys>> = {
  korean: { name: 'packKoreanName' },
  latin: { name: 'packLatinName', desc: 'packLatinDesc' },
  eslav: { name: 'packEslavName', desc: 'packEslavDesc' },
  arabic: { name: 'packArabicName', desc: 'packArabicDesc' },
  hindi: { name: 'packHindiName', desc: 'packHindiDesc' },
  thai: { name: 'packThaiName' },
  greek: { name: 'packGreekName' },
};

const packMetaMap = new Map<OptionalOcrLanguagePack, PackMeta>(
  OPTIONAL_LANGUAGE_PACK_IDS.map((id) => [id, { id, installed: false, sizeBytes: 0, installedAt: null }]),
);
const packBusySet = new Set<OptionalOcrLanguagePack>();
const packProgressMap = new Map<OptionalOcrLanguagePack, DownloadProgress | null>();

let lastStatus: EngineStatus | null = null;
let lastError:
  | { kind: 'raw'; text: string }
  | { kind: 'key'; key: MessageKey; subs?: string | number | ReadonlyArray<string | number> }
  | null = null;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const setText = (id: string, val: string) => { const el = $(id); if (el) el.textContent = val; };
const fmtMb = (mb: number) => t('sizeMegabytes', mb.toFixed(1));
const fmtBackend = (b: InferenceBackend | null) => (b === 'webgpu' ? 'WebGPU' : b === 'wasm' ? 'WASM' : t('backendStandby'));
const packName = (packId: OptionalOcrLanguagePack): string => t(PACK_LABEL_KEYS[packId].name);

function getInstalledCount(): number {
  let count = 0;
  for (const meta of packMetaMap.values()) if (meta.installed) count++;
  return count;
}

function fmtRecognition(installedCount: number, status: EngineStatus | null): string {
  if (installedCount === 0) return t('recognitionDefault');
  if (status?.modelStatus === 'ready' && status.activePack) {
    if (status.activePack === 'default') return t('recognitionAutoDefault');
    return t('recognitionAutoPack', packName(status.activePack));
  }
  return t('recognitionAutoScripts', 3 + installedCount);
}

function fmtProgress(packId: OptionalOcrLanguagePack, p: DownloadProgress | null): string {
  const name = packName(packId);
  if (!p) return t('downloadingPack', name);
  if (p.stage === 'model') {
    const size = fmtMb(p.loadedBytes / (1024 * 1024));
    return p.percent !== null ? t('downloadingPackProgress', [name, p.percent, size]) : t('downloadingPackSized', [name, size]);
  }
  return p.stage === 'dict' ? t('downloadingPackDict', name) : t('savingModelOffline');
}

function renderError(): void {
  const errEl = $('error-message'), boxEl = $('error-box');
  if (!errEl) return;
  const text = lastError ? (lastError.kind === 'raw' ? lastError.text : t(lastError.key, lastError.subs)) : '';
  errEl.textContent = text;
  (boxEl ?? errEl).hidden = !text;
}

const setError = (text: string | null) => { lastError = text ? { kind: 'raw', text } : null; renderError(); };
const setErrorKey = (key: MessageKey, subs?: string | number | ReadonlyArray<string | number>) => {
  lastError = { kind: 'key', key, subs };
  renderError();
};

function renderPopupTip(): void {
  const tipEl = $('popup-tip');
  if (!tipEl) return;
  const tokens: Record<string, () => HTMLElement> = {
    '\u0000CAPTURE\u0000': () => Object.assign(document.createElement('strong'), { textContent: t('captureRegion') }),
    '\u0000WIN\u0000': () => Object.assign(document.createElement('span'), { className: 'tip-shortcut', textContent: 'Alt+Shift+X' }),
    '\u0000MAC\u0000': () => Object.assign(document.createElement('span'), { className: 'tip-shortcut', textContent: 'Option+Shift+X' }),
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

function createInstallIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon-xs');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M8 2.75V10.25M8 10.25L5 7.25M8 10.25L11 7.25M3 12.75H13');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.6');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function ensurePackRowsMounted(): void {
  const container = $('optional-pack-list');
  if (!container || container.childElementCount === OPTIONAL_LANGUAGE_PACKS.length) return;

  const frag = document.createDocumentFragment();
  for (const def of OPTIONAL_LANGUAGE_PACKS) {
    const id = def.id;
    const row = document.createElement('div');
    row.className = 'pack-row pack-row-optional';
    row.dataset.packId = id;

    const top = document.createElement('div');
    top.className = 'pack-row-top';

    const info = document.createElement('div');
    info.className = 'pack-info';

    const nameEl = document.createElement('div');
    nameEl.id = `pack-${id}-name`;
    nameEl.className = 'pack-name';

    const subEl = document.createElement('div');
    subEl.id = `pack-${id}-size`;
    subEl.className = 'pack-sub';

    info.append(nameEl, subEl);

    const installWrap = document.createElement('div');
    installWrap.id = `pack-${id}-install-row`;
    installWrap.className = 'pack-action';

    const installBtn = document.createElement('button');
    installBtn.type = 'button';
    installBtn.id = `install-${id}-btn`;
    installBtn.className = 'btn-install';
    const installLabel = document.createElement('span');
    installLabel.id = `install-${id}-label`;
    installBtn.append(createInstallIcon(), installLabel);
    installBtn.addEventListener('click', () => void handleInstallPack(id));
    installWrap.appendChild(installBtn);

    const installedWrap = document.createElement('div');
    installedWrap.id = `pack-${id}-installed-block`;
    installedWrap.className = 'pack-action';
    installedWrap.hidden = true;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.id = `remove-${id}-btn`;
    removeBtn.className = 'btn-remove';
    removeBtn.addEventListener('click', () => void handleRemovePack(id));
    installedWrap.appendChild(removeBtn);

    top.append(info, installWrap, installedWrap);

    const progress = document.createElement('div');
    progress.id = `pack-${id}-progress`;
    progress.className = 'progress-block';
    progress.hidden = true;

    const progressHeader = document.createElement('div');
    progressHeader.className = 'progress-header';
    const progressText = document.createElement('span');
    progressText.id = `pack-${id}-progress-text`;
    progressText.className = 'progress-text';
    progressHeader.appendChild(progressText);

    const progressTrack = document.createElement('div');
    progressTrack.className = 'progress-track';
    progressTrack.setAttribute('aria-hidden', 'true');
    const progressFill = document.createElement('div');
    progressFill.id = `pack-${id}-progress-fill`;
    progressFill.className = 'progress-fill';
    progressTrack.appendChild(progressFill);

    progress.append(progressHeader, progressTrack);
    row.append(top, progress);
    frag.appendChild(row);
  }
  container.replaceChildren(frag);
}

function renderSummaryMeta(): void {
  const installedCount = getInstalledCount();
  setText('packs-meta', installedCount > 0 ? t('packsMetaAuto', 3 + installedCount) : t('packsMetaOffline'));
  setText('model-value', fmtRecognition(installedCount, lastStatus));
}

function renderPackRow(packId: OptionalOcrLanguagePack): void {
  const def = OPTIONAL_LANGUAGE_PACK_MAP[packId];
  const meta = packMetaMap.get(packId) ?? { id: packId, installed: false, sizeBytes: 0, installedAt: null };
  const busy = packBusySet.has(packId);
  const progress = packProgressMap.get(packId) ?? null;

  setText(`pack-${packId}-name`, packName(packId));
  setText(`install-${packId}-label`, t('packInstall'));
  setText(`remove-${packId}-btn`, t('packRemove'));

  const mb = fmtMb(meta.installed && meta.sizeBytes > 0 ? meta.sizeBytes / (1024 * 1024) : def.approxSizeMb);
  const descKey = PACK_LABEL_KEYS[packId].desc;
  const subText = meta.installed
    ? t('packSizeInstalled', mb)
    : descKey
      ? t('packSizeDetail', [mb, t(descKey)])
      : t('packSizeAuto', mb);
  setText(`pack-${packId}-size`, subText);

  const installRow = $(`pack-${packId}-install-row`);
  const installedBlock = $(`pack-${packId}-installed-block`);
  if (installRow) installRow.hidden = meta.installed || busy;
  if (installedBlock) installedBlock.hidden = !meta.installed;

  const installBtn = $<HTMLButtonElement>(`install-${packId}-btn`);
  const removeBtn = $<HTMLButtonElement>(`remove-${packId}-btn`);
  if (installBtn) installBtn.disabled = busy;
  if (removeBtn) removeBtn.disabled = busy;

  const progressEl = $(`pack-${packId}-progress`);
  const showProgress = busy && !meta.installed;
  if (progressEl) progressEl.hidden = !showProgress;
  if (showProgress) {
    setText(`pack-${packId}-progress-text`, fmtProgress(packId, progress));
    const fillEl = $(`pack-${packId}-progress-fill`);
    if (fillEl) {
      const pct = progress?.percent !== null && progress?.percent !== undefined ? Math.max(4, progress.percent) : 4;
      fillEl.style.width = `${pct}%`;
    }
  }
}

function renderAllPacks(): void {
  ensurePackRowsMounted();
  for (const id of OPTIONAL_LANGUAGE_PACK_IDS) renderPackRow(id);
  renderSummaryMeta();
}

export function renderEngineStatus(status: EngineStatus): void {
  lastStatus = status;
  if (Array.isArray(status.installedPacks)) {
    const installedSet = new Set(status.installedPacks);
    for (const id of OPTIONAL_LANGUAGE_PACK_IDS) {
      const prev = packMetaMap.get(id)!;
      if (prev.installed !== installedSet.has(id)) {
        packMetaMap.set(id, { ...prev, installed: installedSet.has(id) });
      }
    }
  } else if (typeof status.koreanInstalled === 'boolean') {
    const prev = packMetaMap.get('korean')!;
    packMetaMap.set('korean', { ...prev, installed: status.koreanInstalled });
  }
  setText('engine-value', fmtBackend(status.backend));
  renderAllPacks();
  setError(status.errorMessage);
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
    renderAllPacks();
    renderError();
  }
}

async function notifyPacksChanged(): Promise<void> {
  const res = (await chrome.runtime.sendMessage({ type: 'CLIPLENS_SYNC_OCR_PACKS' } satisfies ClipLensMessage)) as
    | EngineStatus
    | undefined;
  if (res && typeof res === 'object' && 'modelStatus' in res) renderEngineStatus(res);
}

export async function refreshPackState(): Promise<void> {
  const allMeta = await getAllPackMeta();
  for (const id of OPTIONAL_LANGUAGE_PACK_IDS) {
    packMetaMap.set(id, allMeta[id]);
  }
  renderAllPacks();
}

export async function refreshStatus(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'CLIPLENS_GET_ENGINE_STATUS' } satisfies ClipLensMessage)) as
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

async function handleInstallPack(packId: OptionalOcrLanguagePack): Promise<void> {
  setError(null);
  packBusySet.add(packId);
  packProgressMap.set(packId, null);
  renderPackRow(packId);

  try {
    const stored = await downloadAndInstallLanguagePack(packId, (p) => {
      packProgressMap.set(packId, p);
      renderPackRow(packId);
    });
    packMetaMap.set(packId, {
      id: packId,
      installed: true,
      sizeBytes: stored.sizeBytes,
      installedAt: stored.installedAt,
    });
    await notifyPacksChanged();
  } catch (err) {
    if (err instanceof Error && err.message) setError(err.message);
    else setErrorKey('errPopupInstallPackFailed', packName(packId));
    await refreshPackState();
  } finally {
    packBusySet.delete(packId);
    packProgressMap.delete(packId);
    const fillEl = $(`pack-${packId}-progress-fill`);
    if (fillEl) fillEl.style.width = '0%';
    renderAllPacks();
  }
}

async function handleRemovePack(packId: OptionalOcrLanguagePack): Promise<void> {
  setError(null);
  packBusySet.add(packId);
  renderPackRow(packId);

  try {
    await deleteLanguagePack(packId);
    packMetaMap.set(packId, { id: packId, installed: false, sizeBytes: 0, installedAt: null });
    await notifyPacksChanged();
  } catch (err) {
    if (err instanceof Error && err.message) setError(err.message);
    else setErrorKey('errPopupRemovePackFailed', packName(packId));
    await refreshPackState();
  } finally {
    packBusySet.delete(packId);
    renderAllPacks();
  }
}

if (typeof document !== 'undefined') {
  const init = () => {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { userAgentData?: { platform?: string } }) : null;
    const isMac = /mac/i.test(nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '');
    setText('capture-shortcut-badge', isMac ? 'Option+Shift+X' : 'Alt+Shift+X');
    ensurePackRowsMounted();
    applyTranslations();

    $('capture-region-btn')?.addEventListener('click', () => {
      void chrome.runtime
        .sendMessage({ type: 'CLIPLENS_POPUP_START_ROI' } satisfies ClipLensMessage)
        .catch(() => {})
        .finally(() => window.close());
    });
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
