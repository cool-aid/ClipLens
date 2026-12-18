import * as ort from 'onnxruntime-web/webgpu';
import type {
  AcquisitionPath,
  EngineStatus,
  InferenceBackend,
  OcrLanguagePack,
  OcrLine,
  OcrResult,
  OcrWord,
  Point2D,
  Quad,
  TextOrientation,
  ViewportCropMapping,
} from '../types';
import { buildLayoutAndReadingOrder } from './layout';
import {
  chooseLinePack,
  decideImagePrimaryPack,
  hasHangul,
  selectProbeIndices,
} from './language-detect';
import { loadKoreanPack } from './model-store';
import {
  type CtcDecodeResult,
  decodeCtcGreedy,
  deriveWordsFromLine,
  extractTextQuads,
  quadToBbox,
} from './postprocess';
import { cropAndPreprocessRecognition, preprocessDetection } from './preprocess';

type RecPrepResult = ReturnType<typeof cropAndPreprocessRecognition>;

export interface RunOcrInput {
  imageDataUrl: string;
  acquisitionPath: AcquisitionPath;
  naturalWidth: number;
  naturalHeight: number;
  cropMapping?: ViewportCropMapping;
}

const DET_MODEL_PATH = 'models/det.onnx';
const REC_MODEL_PATH = 'models/rec.onnx';
const DICT_PATH = 'models/dict.txt';
const ORT_WASM_DIR = 'ort/';

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function mapQuadToNatural(
  quad: Quad,
  mapping: ViewportCropMapping,
  offsetX: number,
  offsetY: number,
  naturalWidth: number,
  naturalHeight: number,
): Quad {
  const mapPoint = ([x, y]: Point2D): Point2D => [
    clamp(
      mapping.naturalRegion.x + (x + offsetX) * mapping.cropToNaturalScaleX,
      0,
      naturalWidth,
    ),
    clamp(
      mapping.naturalRegion.y + (y + offsetY) * mapping.cropToNaturalScaleY,
      0,
      naturalHeight,
    ),
  ];
  return [mapPoint(quad[0]), mapPoint(quad[1]), mapPoint(quad[2]), mapPoint(quad[3])];
}

function scaleQuad(
  quad: Quad,
  scaleX: number,
  scaleY: number,
  maxW: number,
  maxH: number,
): Quad {
  const mapPoint = ([x, y]: Point2D): Point2D => [
    clamp(x * scaleX, 0, maxW),
    clamp(y * scaleY, 0, maxH),
  ];
  return [mapPoint(quad[0]), mapPoint(quad[1]), mapPoint(quad[2]), mapPoint(quad[3])];
}

async function decodeImageBitmap(dataUrl: string): Promise<ImageBitmap> {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return createImageBitmap(blob);
}

function extractImagePixels(
  bitmap: ImageBitmap,
  acquisitionPath: AcquisitionPath,
  cropMapping?: ViewportCropMapping,
): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  cropOffsetX: number;
  cropOffsetY: number;
} {
  let sx = 0;
  let sy = 0;
  let sw = bitmap.width;
  let sh = bitmap.height;
  let cropOffsetX = 0;
  let cropOffsetY = 0;

  if (acquisitionPath === 'visible-tab-crop' && cropMapping) {
    const rawX = Math.floor(cropMapping.captureCropPx.x);
    const rawY = Math.floor(cropMapping.captureCropPx.y);
    const rawW = Math.ceil(cropMapping.captureCropPx.width);
    const rawH = Math.ceil(cropMapping.captureCropPx.height);

    sx = clamp(rawX, 0, Math.max(0, bitmap.width - 1));
    sy = clamp(rawY, 0, Math.max(0, bitmap.height - 1));
    sw = clamp(rawW - (sx - rawX), 1, bitmap.width - sx);
    sh = clamp(rawH - (sy - rawY), 1, bitmap.height - sy);
    cropOffsetX = sx - cropMapping.captureCropPx.x;
    cropOffsetY = sy - cropMapping.captureCropPx.y;
  }

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Failed to acquire 2D context on OffscreenCanvas');
  }
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  const imageData = ctx.getImageData(0, 0, sw, sh);

  return {
    rgba: imageData.data,
    width: sw,
    height: sh,
    cropOffsetX,
    cropOffsetY,
  };
}

async function hasWebGpuAdapter(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter: () => Promise<unknown | null> };
  };
  if (!nav.gpu) return false;
  try {
    const adapter = await nav.gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

interface RecRunOutput {
  decoded: CtcDecodeResult;
  timeSteps: number;
}

const PROBE_LINE_LIMIT = 4;
const DEFAULT_FALLBACK_CONFIDENCE = 0.88;
const KOREAN_FALLBACK_CONFIDENCE = 0.85;
const KOREAN_NON_HANGUL_FALLBACK_CONFIDENCE = 0.92;

export class OcrEngine {
  private detSession: ort.InferenceSession | null = null;
  private defaultRecSession: ort.InferenceSession | null = null;
  private defaultDictionary: string[] = [];
  private koreanRecSession: ort.InferenceSession | null = null;
  private koreanDictionary: string[] = [];
  private initPromise: Promise<void> | null = null;

  private status: EngineStatus = {
    offscreenReady: true,
    backend: null,
    modelStatus: 'idle',
    activePack: 'default',
    koreanInstalled: false,
    errorMessage: null,
  };

  getStatus(): EngineStatus {
    return { ...this.status };
  }

  private parseDictionary(dictText: string): string[] {
    const dictLines = dictText.split(/\r?\n/);
    if (dictLines.length > 0 && dictLines[dictLines.length - 1] === '') {
      dictLines.pop();
    }
    // PaddleOCR PP-OCRv4/v5 models trained with use_space_char=True place ' ' at the final class index.
    if (dictLines[dictLines.length - 1] !== ' ') {
      dictLines.push(' ');
    }
    return dictLines;
  }

  private async loadDefaultRecSource(): Promise<{
    recUrl: string;
    dictionary: string[];
  }> {
    const recUrl = chrome.runtime.getURL(REC_MODEL_PATH);
    const dictUrl = chrome.runtime.getURL(DICT_PATH);
    const dictResponse = await fetch(dictUrl);
    if (!dictResponse.ok) {
      throw new Error(`Failed to load OCR dictionary (${dictResponse.status})`);
    }
    const dictText = await dictResponse.text();
    return {
      recUrl,
      dictionary: this.parseDictionary(dictText),
    };
  }

  private async createSession(
    source: string | Uint8Array,
    executionProviders: ('webgpu' | 'wasm')[],
  ): Promise<ort.InferenceSession> {
    const options: ort.InferenceSession.SessionOptions = {
      executionProviders,
      logSeverityLevel: 3,
    };
    if (typeof source === 'string') {
      return ort.InferenceSession.create(source, options);
    }
    return ort.InferenceSession.create(source, options);
  }

  private async createSessionWithFallback(
    source: string | Uint8Array,
    preferredBackend: InferenceBackend,
  ): Promise<ort.InferenceSession> {
    if (preferredBackend === 'webgpu') {
      try {
        return await this.createSession(source, ['webgpu', 'wasm']);
      } catch {
        return this.createSession(source, ['wasm']);
      }
    }
    return this.createSession(source, ['wasm']);
  }

  private async loadOptionalKoreanSession(preferredBackend: InferenceBackend): Promise<boolean> {
    const stored = await loadKoreanPack();
    if (!stored) {
      if (this.koreanRecSession) {
        const old = this.koreanRecSession;
        this.koreanRecSession = null;
        this.koreanDictionary = [];
        await old.release?.();
      }
      return false;
    }

    if (this.koreanRecSession && this.koreanDictionary.length > 0) {
      return true;
    }

    const session = await this.createSessionWithFallback(
      new Uint8Array(stored.recBytes),
      preferredBackend,
    );
    this.koreanRecSession = session;
    this.koreanDictionary = this.parseDictionary(stored.dictText);
    return true;
  }

  async syncOptionalPacks(): Promise<EngineStatus> {
    if (this.initPromise) {
      await this.initPromise;
    }

    if (!this.detSession || !this.defaultRecSession || !this.status.backend) {
      const stored = await loadKoreanPack();
      const koreanInstalled = stored !== null;
      this.status = {
        ...this.status,
        koreanInstalled,
        activePack: koreanInstalled ? this.status.activePack ?? 'default' : 'default',
      };
      return this.getStatus();
    }

    const backend = this.status.backend;
    this.status = {
      ...this.status,
      modelStatus: 'loading',
      errorMessage: null,
    };

    try {
      const koreanInstalled = await this.loadOptionalKoreanSession(backend);
      this.status = {
        offscreenReady: true,
        backend,
        modelStatus: 'ready',
        activePack: koreanInstalled ? this.status.activePack ?? 'default' : 'default',
        koreanInstalled,
        errorMessage: null,
      };
      return this.getStatus();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status = {
        ...this.status,
        modelStatus: 'error',
        errorMessage: message,
      };
      throw err;
    }
  }

  async ensureInitialized(): Promise<void> {
    if (this.detSession && this.defaultRecSession && this.status.modelStatus === 'ready') {
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.initialize().catch((err) => {
      this.initPromise = null;
      throw err;
    });

    return this.initPromise;
  }

  private async initialize(): Promise<void> {
    this.status = {
      offscreenReady: true,
      backend: null,
      modelStatus: 'loading',
      activePack: 'default',
      koreanInstalled: false,
      errorMessage: null,
    };

    try {
      ort.env.logLevel = 'error';
      ort.env.wasm.wasmPaths = chrome.runtime.getURL(ORT_WASM_DIR);
      if (typeof crossOriginIsolated === 'undefined' || !crossOriginIsolated) {
        ort.env.wasm.numThreads = 1;
      }

      const detUrl = chrome.runtime.getURL(DET_MODEL_PATH);
      const { recUrl, dictionary } = await this.loadDefaultRecSource();
      this.defaultDictionary = dictionary;

      let resolvedBackend: InferenceBackend = 'wasm';
      const webGpuAvailable = await hasWebGpuAdapter();

      // Create sessions sequentially so onnxruntime-web does not hit concurrent initializeWebAssembly() races.
      if (webGpuAvailable) {
        try {
          const det = await this.createSession(detUrl, ['webgpu', 'wasm']);
          const rec = await this.createSession(recUrl, ['webgpu', 'wasm']);
          this.detSession = det;
          this.defaultRecSession = rec;
          resolvedBackend = 'webgpu';
        } catch (webGpuErr) {
          // Fall back gracefully to pure WASM if WebGPU session creation throws.
          try {
            const det = await this.createSession(detUrl, ['wasm']);
            const rec = await this.createSession(recUrl, ['wasm']);
            this.detSession = det;
            this.defaultRecSession = rec;
            resolvedBackend = 'wasm';
          } catch (wasmErr) {
            throw new Error(
              `WebGPU failed (${webGpuErr instanceof Error ? webGpuErr.message : String(webGpuErr)}); WASM fallback failed (${wasmErr instanceof Error ? wasmErr.message : String(wasmErr)})`,
            );
          }
        }
      } else {
        const det = await this.createSession(detUrl, ['wasm']);
        const rec = await this.createSession(recUrl, ['wasm']);
        this.detSession = det;
        this.defaultRecSession = rec;
        resolvedBackend = 'wasm';
      }

      let koreanInstalled = false;
      try {
        koreanInstalled = await this.loadOptionalKoreanSession(resolvedBackend);
      } catch {
        // Keep the bundled default recognizer functional if an optional Korean model fails to load.
        koreanInstalled = false;
      }

      this.status = {
        offscreenReady: true,
        backend: resolvedBackend,
        modelStatus: 'ready',
        activePack: 'default',
        koreanInstalled,
        errorMessage: null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status = {
        offscreenReady: true,
        backend: null,
        modelStatus: 'error',
        activePack: 'default',
        koreanInstalled: false,
        errorMessage: message,
      };
      throw err;
    }
  }

  private async recognizeCrop(
    session: ort.InferenceSession,
    dictionary: string[],
    recPrep: RecPrepResult,
  ): Promise<RecRunOutput | null> {
    const recInputName = session.inputNames[0];
    const recOutputName = session.outputNames[0];
    if (!recInputName || !recOutputName) {
      throw new Error('Recognition ONNX model has missing input/output tensor names');
    }

    const recInputTensor = new ort.Tensor('float32', recPrep.tensor, recPrep.dims);
    let recResults: ort.InferenceSession.OnnxValueMapType;
    try {
      recResults = await session.run({ [recInputName]: recInputTensor });
    } finally {
      recInputTensor.dispose?.();
    }

    const recOutput = recResults[recOutputName];
    if (!recOutput) {
      return null;
    }

    const recDims = recOutput.dims;
    const timeSteps = Number(recDims[1] ?? 0);
    const numClasses = Number(recDims[2] ?? 0);
    const logits = recOutput.data as Float32Array;

    const decoded = decodeCtcGreedy(logits, timeSteps, numClasses, dictionary);
    recOutput.dispose?.();
    return { decoded, timeSteps };
  }

  async runOcr(input: RunOcrInput): Promise<OcrResult> {
    const startMs = performance.now();
    await this.ensureInitialized();

    if (!this.detSession || !this.defaultRecSession || !this.status.backend) {
      throw new Error('OCR engine is not initialized');
    }
    const backend = this.status.backend;

    const bitmap = await decodeImageBitmap(input.imageDataUrl);
    let pixels: ReturnType<typeof extractImagePixels>;
    try {
      pixels = extractImagePixels(bitmap, input.acquisitionPath, input.cropMapping);
    } finally {
      bitmap.close();
    }

    const { rgba, width, height, cropOffsetX, cropOffsetY } = pixels;

    // Stage 1: Text Detection (DBNet)
    const detPrep = preprocessDetection(rgba, width, height);
    const detInputName = this.detSession.inputNames[0];
    const detOutputName = this.detSession.outputNames[0];
    if (!detInputName || !detOutputName) {
      throw new Error('Detection ONNX model has missing input/output tensor names');
    }

    const detInputTensor = new ort.Tensor('float32', detPrep.tensor, detPrep.dims);
    let detResults: ort.InferenceSession.OnnxValueMapType;
    try {
      detResults = await this.detSession.run({ [detInputName]: detInputTensor });
    } finally {
      detInputTensor.dispose?.();
    }

    const detOutput = detResults[detOutputName];
    if (!detOutput) {
      throw new Error(`Detection output tensor "${detOutputName}" not found`);
    }

    const detDims = detOutput.dims;
    const mapHeight = Number(detDims[detDims.length - 2] ?? detPrep.resizedHeight);
    const mapWidth = Number(detDims[detDims.length - 1] ?? detPrep.resizedWidth);
    const probMap = detOutput.data as Float32Array;

    const detectedQuads = extractTextQuads(
      probMap,
      mapWidth,
      mapHeight,
      mapWidth / width,
      mapHeight / height,
      width,
      height,
    );
    detOutput.dispose?.();

    // Stage 2: Text Recognition (SVTR/CRNN + CTC) with automatic language/model switching
    const recPreps: RecPrepResult[] = detectedQuads.map((det) =>
      cropAndPreprocessRecognition(rgba, width, height, det.quad),
    );

    const lineOutputs: Array<{ output: RecRunOutput | null; pack: OcrLanguagePack }> =
      new Array(detectedQuads.length);

    if (!this.koreanRecSession) {
      for (let i = 0; i < detectedQuads.length; i++) {
        const output = await this.recognizeCrop(
          this.defaultRecSession,
          this.defaultDictionary,
          recPreps[i]!,
        );
        lineOutputs[i] = { output, pack: 'default' };
      }
    } else {
      const probeIndices = selectProbeIndices(detectedQuads, PROBE_LINE_LIMIT);
      const probeSet = new Set(probeIndices);
      const probeWinners: OcrLanguagePack[] = [];

      for (const idx of probeIndices) {
        const prep = recPreps[idx]!;
        const defOut = await this.recognizeCrop(
          this.defaultRecSession,
          this.defaultDictionary,
          prep,
        );
        const korOut = await this.recognizeCrop(
          this.koreanRecSession,
          this.koreanDictionary,
          prep,
        );
        const winner = chooseLinePack(
          defOut?.decoded ?? { text: '', confidence: 0 },
          korOut?.decoded ?? { text: '', confidence: 0 },
        );
        probeWinners.push(winner);
        lineOutputs[idx] = {
          output: winner === 'korean' ? korOut : defOut,
          pack: winner,
        };
      }

      const primaryPack = decideImagePrimaryPack(probeWinners);

      for (let i = 0; i < detectedQuads.length; i++) {
        if (probeSet.has(i)) continue;
        const prep = recPreps[i]!;

        if (primaryPack === 'default') {
          const defOut = await this.recognizeCrop(
            this.defaultRecSession,
            this.defaultDictionary,
            prep,
          );
          const defText = defOut?.decoded.text.trim() ?? '';
          const defConf = defOut?.decoded.confidence ?? 0;

          if (defText.length === 0 || defConf < DEFAULT_FALLBACK_CONFIDENCE) {
            const korOut = await this.recognizeCrop(
              this.koreanRecSession,
              this.koreanDictionary,
              prep,
            );
            const winner = chooseLinePack(
              defOut?.decoded ?? { text: '', confidence: 0 },
              korOut?.decoded ?? { text: '', confidence: 0 },
            );
            lineOutputs[i] = {
              output: winner === 'korean' ? korOut : defOut,
              pack: winner,
            };
          } else {
            lineOutputs[i] = { output: defOut, pack: 'default' };
          }
        } else {
          const korOut = await this.recognizeCrop(
            this.koreanRecSession,
            this.koreanDictionary,
            prep,
          );
          const korText = korOut?.decoded.text.trim() ?? '';
          const korConf = korOut?.decoded.confidence ?? 0;
          const needsDefaultCheck =
            korText.length === 0 ||
            korConf < KOREAN_FALLBACK_CONFIDENCE ||
            (!hasHangul(korText) && korConf < KOREAN_NON_HANGUL_FALLBACK_CONFIDENCE);

          if (needsDefaultCheck) {
            const defOut = await this.recognizeCrop(
              this.defaultRecSession,
              this.defaultDictionary,
              prep,
            );
            const winner = chooseLinePack(
              defOut?.decoded ?? { text: '', confidence: 0 },
              korOut?.decoded ?? { text: '', confidence: 0 },
            );
            lineOutputs[i] = {
              output: winner === 'korean' ? korOut : defOut,
              pack: winner,
            };
          } else {
            lineOutputs[i] = { output: korOut, pack: 'korean' };
          }
        }
      }
    }

    const rawLines: OcrLine[] = [];
    let koreanLineCount = 0;

    for (let i = 0; i < detectedQuads.length; i++) {
      const det = detectedQuads[i]!;
      const recPrep = recPreps[i]!;
      const entry = lineOutputs[i];
      if (!entry?.output) continue;

      const { decoded, timeSteps } = entry.output;
      const trimmedText = decoded.text.trim();
      if (trimmedText.length === 0 || decoded.confidence < 0.2) {
        continue;
      }

      if (entry.pack === 'korean') {
        koreanLineCount += 1;
      }

      const orientation: TextOrientation = recPrep.isVertical ? 'vertical' : 'horizontal';

      // Map quad from working pixel space into natural image coordinates.
      let naturalQuad: Quad;
      if (input.acquisitionPath === 'visible-tab-crop' && input.cropMapping) {
        naturalQuad = mapQuadToNatural(
          det.quad,
          input.cropMapping,
          cropOffsetX,
          cropOffsetY,
          input.naturalWidth,
          input.naturalHeight,
        );
      } else if (width !== input.naturalWidth || height !== input.naturalHeight) {
        naturalQuad = scaleQuad(
          det.quad,
          input.naturalWidth / width,
          input.naturalHeight / height,
          input.naturalWidth,
          input.naturalHeight,
        );
      } else {
        naturalQuad = det.quad;
      }

      const naturalBbox = quadToBbox(naturalQuad);
      const lineBase = {
        text: trimmedText,
        quad: naturalQuad,
        bbox: naturalBbox,
        angle: det.angle,
        orientation,
        confidence: decoded.confidence,
      };

      const words: OcrWord[] = deriveWordsFromLine(lineBase, decoded.charSpans, timeSteps);

      rawLines.push({
        ...lineBase,
        words,
      });
    }

    this.status = {
      ...this.status,
      activePack: koreanLineCount > 0 ? 'korean' : 'default',
      koreanInstalled: this.koreanRecSession !== null,
    };

    // Stage 3: Layout Analysis & Reading Order
    const { blocks, lines } = buildLayoutAndReadingOrder(rawLines);

    return {
      imageWidth: input.naturalWidth,
      imageHeight: input.naturalHeight,
      blocks,
      lines,
      backend,
      durationMs: Math.round(performance.now() - startMs),
    };
  }
}
