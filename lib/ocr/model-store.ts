import type { OptionalOcrLanguagePack } from '../types';

const HF_LANGUAGES_BASE = 'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages';

export interface LanguagePackDefinition {
  id: OptionalOcrLanguagePack;
  recOnnxUrl: string;
  dictTxtUrl: string;
  approxSizeMb: number;
  minDictLines: number;
  reverseRtl?: boolean;
}

const makePackDef = (
  id: OptionalOcrLanguagePack,
  folder: string,
  approxSizeMb: number,
  minDictLines: number,
  reverseRtl = false,
): LanguagePackDefinition => ({
  id,
  recOnnxUrl: `${HF_LANGUAGES_BASE}/${folder}/rec.onnx`,
  dictTxtUrl: `${HF_LANGUAGES_BASE}/${folder}/dict.txt`,
  approxSizeMb,
  minDictLines,
  ...(reverseRtl ? { reverseRtl: true } : {}),
});

export const OPTIONAL_LANGUAGE_PACKS: readonly LanguagePackDefinition[] = [
  makePackDef('korean', 'korean', 12.8, 500),
  makePackDef('latin', 'latin', 7.5, 100),
  makePackDef('eslav', 'eslav', 7.5, 100),
  makePackDef('arabic', 'arabic', 8.6, 80, true),
  makePackDef('hindi', 'hindi', 8.6, 80),
  makePackDef('thai', 'thai', 7.5, 100),
  makePackDef('greek', 'greek', 7.4, 100),
] as const;

export const OPTIONAL_LANGUAGE_PACK_IDS: readonly OptionalOcrLanguagePack[] = OPTIONAL_LANGUAGE_PACKS.map((p) => p.id);

export const OPTIONAL_LANGUAGE_PACK_MAP: Readonly<Record<OptionalOcrLanguagePack, LanguagePackDefinition>> =
  Object.fromEntries(OPTIONAL_LANGUAGE_PACKS.map((p) => [p.id, p])) as Record<
    OptionalOcrLanguagePack,
    LanguagePackDefinition
  >;

export const isOptionalLanguagePack = (value: unknown): value is OptionalOcrLanguagePack =>
  typeof value === 'string' && value in OPTIONAL_LANGUAGE_PACK_MAP;

export const KOREAN_MODEL_URLS = {
  recOnnx: OPTIONAL_LANGUAGE_PACK_MAP.korean.recOnnxUrl,
  dictTxt: OPTIONAL_LANGUAGE_PACK_MAP.korean.dictTxtUrl,
  approxSizeMb: OPTIONAL_LANGUAGE_PACK_MAP.korean.approxSizeMb,
} as const;

export interface StoredModelPack {
  id: OptionalOcrLanguagePack;
  recBytes: ArrayBuffer;
  dictText: string;
  sizeBytes: number;
  installedAt: number;
}

export interface PackMeta {
  id: OptionalOcrLanguagePack;
  installed: boolean;
  sizeBytes: number;
  installedAt: number | null;
}

export interface DownloadProgress {
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  stage: 'model' | 'dict' | 'saving';
}

const DB_NAME = 'cliplens-models';
const PACKS_STORE = 'packs';

async function withPackStore<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(PACKS_STORE)) d.createObjectStore(PACKS_STORE, { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open model store'));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = op(db.transaction(PACKS_STORE, mode).objectStore(PACKS_STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB operation failed'));
    });
  } finally {
    db.close();
  }
}

export async function loadLanguagePack(packId: OptionalOcrLanguagePack): Promise<StoredModelPack | null> {
  if (typeof indexedDB === 'undefined') return null;
  return (await withPackStore<StoredModelPack | undefined>('readonly', (s) => s.get(packId))) ?? null;
}

export async function loadAllInstalledPacks(): Promise<StoredModelPack[]> {
  if (typeof indexedDB === 'undefined') return [];
  const all = (await withPackStore<StoredModelPack[]>('readonly', (s) => s.getAll())) ?? [];
  const valid = all.filter((pack): pack is StoredModelPack => pack != null && isOptionalLanguagePack(pack.id));
  const order = new Map(OPTIONAL_LANGUAGE_PACK_IDS.map((id, idx) => [id, idx]));
  return valid.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
}

export async function getInstalledPackIds(): Promise<OptionalOcrLanguagePack[]> {
  if (typeof indexedDB === 'undefined') return [];
  const keys = (await withPackStore<IDBValidKey[]>('readonly', (s) => s.getAllKeys())) ?? [];
  const installedSet = new Set(keys.filter((k): k is OptionalOcrLanguagePack => isOptionalLanguagePack(k)));
  return OPTIONAL_LANGUAGE_PACK_IDS.filter((id) => installedSet.has(id));
}

export async function getPackMeta(packId: OptionalOcrLanguagePack): Promise<PackMeta> {
  const pack = await loadLanguagePack(packId);
  return pack
    ? { id: packId, installed: true, sizeBytes: pack.sizeBytes, installedAt: pack.installedAt }
    : { id: packId, installed: false, sizeBytes: 0, installedAt: null };
}

export async function getAllPackMeta(): Promise<Record<OptionalOcrLanguagePack, PackMeta>> {
  const installed = await loadAllInstalledPacks();
  const byId = new Map(installed.map((p) => [p.id, p]));
  const result = {} as Record<OptionalOcrLanguagePack, PackMeta>;
  for (const id of OPTIONAL_LANGUAGE_PACK_IDS) {
    const pack = byId.get(id);
    result[id] = pack
      ? { id, installed: true, sizeBytes: pack.sizeBytes, installedAt: pack.installedAt }
      : { id, installed: false, sizeBytes: 0, installedAt: null };
  }
  return result;
}

export function validatePackModelBytes(packId: OptionalOcrLanguagePack, buffer: ArrayBuffer): void {
  if (buffer.byteLength < 1_000_000) {
    throw new Error(`Downloaded ${packId} model is unexpectedly small (${buffer.byteLength} bytes)`);
  }
  if (new Uint8Array(buffer, 0, 1)[0] !== 0x08) {
    throw new Error('Downloaded file is not a valid ONNX model');
  }
}

export function validatePackDictText(packId: OptionalOcrLanguagePack, text: string): void {
  const minLines = OPTIONAL_LANGUAGE_PACK_MAP[packId].minDictLines;
  const count = text.split(/\r?\n/).filter(Boolean).length;
  if (count < minLines) {
    throw new Error(`Dictionary for ${packId} has too few entries (${count})`);
  }
}

export async function saveLanguagePack(
  packId: OptionalOcrLanguagePack,
  recBytes: ArrayBuffer,
  dictText: string,
): Promise<StoredModelPack> {
  validatePackModelBytes(packId, recBytes);
  validatePackDictText(packId, dictText);
  const record: StoredModelPack = {
    id: packId,
    recBytes,
    dictText,
    sizeBytes: recBytes.byteLength + new TextEncoder().encode(dictText).byteLength,
    installedAt: Date.now(),
  };
  await withPackStore('readwrite', (s) => s.put(record));
  return record;
}

export async function deleteLanguagePack(packId: OptionalOcrLanguagePack): Promise<void> {
  if (typeof indexedDB !== 'undefined') await withPackStore('readwrite', (s) => s.delete(packId));
}

async function fetchBufferWithProgress(
  url: string,
  onProgress?: (loaded: number, total: number | null) => void,
): Promise<ArrayBuffer> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const len = Number(res.headers.get('content-length'));
  const total = Number.isFinite(len) && len > 0 ? len : null;

  if (!res.body) {
    const buf = await res.arrayBuffer();
    onProgress?.(buf.byteLength, buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(loaded, total);
    }
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

export async function downloadAndInstallLanguagePack(
  packId: OptionalOcrLanguagePack,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<StoredModelPack> {
  const def = OPTIONAL_LANGUAGE_PACK_MAP[packId];
  const recBytes = await fetchBufferWithProgress(def.recOnnxUrl, (loadedBytes, totalBytes) => {
    onProgress?.({
      loadedBytes,
      totalBytes,
      percent: totalBytes ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : null,
      stage: 'model',
    });
  });

  onProgress?.({ loadedBytes: recBytes.byteLength, totalBytes: recBytes.byteLength, percent: 99, stage: 'dict' });
  const dictRes = await fetch(def.dictTxtUrl, { redirect: 'follow' });
  if (!dictRes.ok) throw new Error(`Dictionary download failed (HTTP ${dictRes.status})`);
  const dictText = await dictRes.text();

  onProgress?.({ loadedBytes: recBytes.byteLength, totalBytes: recBytes.byteLength, percent: 100, stage: 'saving' });
  return saveLanguagePack(packId, recBytes, dictText);
}

// Backward-compatible Korean helpers
export const loadKoreanPack = (): Promise<StoredModelPack | null> => loadLanguagePack('korean');
export const getKoreanPackMeta = async (): Promise<{ installed: boolean; sizeBytes: number; installedAt: number | null }> => {
  const { installed, sizeBytes, installedAt } = await getPackMeta('korean');
  return { installed, sizeBytes, installedAt };
};
export const validateKoreanModelBytes = (buffer: ArrayBuffer): void => validatePackModelBytes('korean', buffer);
export const validateKoreanDictText = (text: string): void => validatePackDictText('korean', text);
export const saveKoreanPack = (recBytes: ArrayBuffer, dictText: string): Promise<StoredModelPack> =>
  saveLanguagePack('korean', recBytes, dictText);
export const deleteKoreanPack = (): Promise<void> => deleteLanguagePack('korean');
export const downloadAndInstallKoreanPack = (
  onProgress?: (progress: DownloadProgress) => void,
): Promise<StoredModelPack> => downloadAndInstallLanguagePack('korean', onProgress);
