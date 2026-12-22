export const KOREAN_HOST_ORIGINS = [
  'https://huggingface.co/*',
  'https://*.huggingface.co/*',
  'https://*.hf.co/*',
];

export const KOREAN_MODEL_URLS = {
  recOnnx: 'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/rec.onnx',
  dictTxt: 'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/dict.txt',
  approxSizeMb: 13.4,
} as const;

export interface StoredModelPack {
  id: 'korean';
  recBytes: ArrayBuffer;
  dictText: string;
  sizeBytes: number;
  installedAt: number;
}

export interface DownloadProgress {
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  stage: 'model' | 'dict' | 'saving';
}

const DB_NAME = 'lenstext-models';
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

export async function loadKoreanPack(): Promise<StoredModelPack | null> {
  if (typeof indexedDB === 'undefined') return null;
  return (await withPackStore<StoredModelPack | undefined>('readonly', (s) => s.get('korean'))) ?? null;
}

export async function getKoreanPackMeta(): Promise<{ installed: boolean; sizeBytes: number; installedAt: number | null }> {
  const pack = await loadKoreanPack();
  return pack
    ? { installed: true, sizeBytes: pack.sizeBytes, installedAt: pack.installedAt }
    : { installed: false, sizeBytes: 0, installedAt: null };
}

export function validateKoreanModelBytes(buffer: ArrayBuffer): void {
  if (buffer.byteLength < 1_000_000) {
    throw new Error(`Downloaded Korean model is unexpectedly small (${buffer.byteLength} bytes)`);
  }
  if (new Uint8Array(buffer, 0, 1)[0] !== 0x08) {
    throw new Error('Downloaded file is not a valid ONNX model');
  }
}

export function validateKoreanDictText(text: string): void {
  const count = text.split(/\r?\n/).filter(Boolean).length;
  if (count < 500) throw new Error(`Korean dictionary has too few entries (${count})`);
}

export async function saveKoreanPack(recBytes: ArrayBuffer, dictText: string): Promise<StoredModelPack> {
  validateKoreanModelBytes(recBytes);
  validateKoreanDictText(dictText);
  const record: StoredModelPack = {
    id: 'korean',
    recBytes,
    dictText,
    sizeBytes: recBytes.byteLength + new TextEncoder().encode(dictText).byteLength,
    installedAt: Date.now(),
  };
  await withPackStore('readwrite', (s) => s.put(record));
  return record;
}

export async function deleteKoreanPack(): Promise<void> {
  if (typeof indexedDB !== 'undefined') await withPackStore('readwrite', (s) => s.delete('korean'));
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

export async function downloadAndInstallKoreanPack(
  onProgress?: (progress: DownloadProgress) => void,
): Promise<StoredModelPack> {
  const recBytes = await fetchBufferWithProgress(KOREAN_MODEL_URLS.recOnnx, (loadedBytes, totalBytes) => {
    onProgress?.({
      loadedBytes,
      totalBytes,
      percent: totalBytes ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : null,
      stage: 'model',
    });
  });

  onProgress?.({ loadedBytes: recBytes.byteLength, totalBytes: recBytes.byteLength, percent: 99, stage: 'dict' });
  const dictRes = await fetch(KOREAN_MODEL_URLS.dictTxt, { redirect: 'follow' });
  if (!dictRes.ok) throw new Error(`Korean dictionary download failed (HTTP ${dictRes.status})`);
  const dictText = await dictRes.text();

  onProgress?.({ loadedBytes: recBytes.byteLength, totalBytes: recBytes.byteLength, percent: 100, stage: 'saving' });
  return saveKoreanPack(recBytes, dictText);
}
