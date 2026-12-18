export const KOREAN_HOST_ORIGINS = [
  'https://huggingface.co/*',
  'https://*.huggingface.co/*',
  'https://*.hf.co/*',
];

export const KOREAN_MODEL_URLS = {
  recOnnx:
    'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/rec.onnx',
  dictTxt:
    'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/dict.txt',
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
const DB_VERSION = 1;
const PACKS_STORE = 'packs';
const META_STORE = 'meta';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PACKS_STORE)) {
        db.createObjectStore(PACKS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open model store'));
  });
}

function runTx<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = op(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB operation failed'));
  });
}

export async function loadKoreanPack(): Promise<StoredModelPack | null> {
  if (typeof indexedDB === 'undefined') {
    return null;
  }
  const db = await openDb();
  try {
    const record = await runTx<StoredModelPack | undefined>(
      db,
      PACKS_STORE,
      'readonly',
      (s) => s.get('korean'),
    );
    return record ?? null;
  } finally {
    db.close();
  }
}

export async function getKoreanPackMeta(): Promise<{
  installed: boolean;
  sizeBytes: number;
  installedAt: number | null;
}> {
  const pack = await loadKoreanPack();
  if (!pack) {
    return { installed: false, sizeBytes: 0, installedAt: null };
  }
  return {
    installed: true,
    sizeBytes: pack.sizeBytes,
    installedAt: pack.installedAt,
  };
}

export async function saveKoreanPack(
  recBytes: ArrayBuffer,
  dictText: string,
): Promise<StoredModelPack> {
  validateKoreanModelBytes(recBytes);
  validateKoreanDictText(dictText);

  const record: StoredModelPack = {
    id: 'korean',
    recBytes,
    dictText,
    sizeBytes: recBytes.byteLength + new TextEncoder().encode(dictText).byteLength,
    installedAt: Date.now(),
  };

  const db = await openDb();
  try {
    await runTx(db, PACKS_STORE, 'readwrite', (s) => s.put(record));
  } finally {
    db.close();
  }
  return record;
}

export async function deleteKoreanPack(): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    return;
  }
  const db = await openDb();
  try {
    await runTx(db, PACKS_STORE, 'readwrite', (s) => s.delete('korean'));
  } finally {
    db.close();
  }
}

export function validateKoreanModelBytes(buffer: ArrayBuffer): void {
  if (buffer.byteLength < 1_000_000) {
    throw new Error(
      `Downloaded Korean model is unexpectedly small (${buffer.byteLength} bytes)`,
    );
  }
  const view = new Uint8Array(buffer, 0, Math.min(256, buffer.byteLength));
  // ONNX protobuf ModelProto begins with field 1 varint tag 0x08.
  if (view[0] !== 0x08) {
    throw new Error('Downloaded file is not a valid ONNX model');
  }
}

export function validateKoreanDictText(text: string): void {
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length < 500) {
    throw new Error(`Korean dictionary has too few entries (${lines.length})`);
  }
}

async function fetchBufferWithProgress(
  url: string,
  onProgress?: (loaded: number, total: number | null) => void,
): Promise<ArrayBuffer> {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Download failed (HTTP ${response.status})`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  const total = contentLengthHeader ? Number(contentLengthHeader) : null;
  const validTotal = total && Number.isFinite(total) && total > 0 ? total : null;

  if (!response.body) {
    const buf = await response.arrayBuffer();
    onProgress?.(buf.byteLength, buf.byteLength);
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(loaded, validTotal);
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
  const recBytes = await fetchBufferWithProgress(
    KOREAN_MODEL_URLS.recOnnx,
    (loadedBytes, totalBytes) => {
      onProgress?.({
        loadedBytes,
        totalBytes,
        percent: totalBytes ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : null,
        stage: 'model',
      });
    },
  );

  onProgress?.({
    loadedBytes: recBytes.byteLength,
    totalBytes: recBytes.byteLength,
    percent: 99,
    stage: 'dict',
  });

  const dictResponse = await fetch(KOREAN_MODEL_URLS.dictTxt, { redirect: 'follow' });
  if (!dictResponse.ok) {
    throw new Error(`Korean dictionary download failed (HTTP ${dictResponse.status})`);
  }
  const dictText = await dictResponse.text();

  onProgress?.({
    loadedBytes: recBytes.byteLength,
    totalBytes: recBytes.byteLength,
    percent: 100,
    stage: 'saving',
  });

  return saveKoreanPack(recBytes, dictText);
}
