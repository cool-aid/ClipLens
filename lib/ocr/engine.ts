import * as ort from 'onnxruntime-web/webgpu';
import type {
  AcquisitionPath,
  EngineStatus,
  InferenceBackend,
  OcrLanguagePack,
  OcrLine,
  OcrResult,
  OptionalOcrLanguagePack,
  Point2D,
  Quad,
  ViewportCropMapping,
} from '../types';
import { buildLayoutAndReadingOrder } from './layout';
import {
  chooseLinePackMulti,
  decideImagePrimaryPack,
  hasPackScript,
  type PackDecodeCandidate,
  selectProbeIndices,
} from './language-detect';
import {
  getInstalledPackIds,
  loadAllInstalledPacks,
  OPTIONAL_LANGUAGE_PACK_MAP,
} from './model-store';
import {
  type CtcDecodeResult,
  decodeCtcGreedy,
  deriveWordsFromLine,
  extractTextQuads,
  quadToBbox,
} from './postprocess';
import { cropAndPreprocessRecognition, preprocessDetection } from './preprocess';

type RecPrepResult = ReturnType<typeof cropAndPreprocessRecognition>;
interface RecRunOutput {
  decoded: CtcDecodeResult;
  timeSteps: number;
}

interface LoadedOptionalPack {
  session: ort.InferenceSession;
  dictionary: string[];
  reverseRtl: boolean;
}

export interface RunOcrInput {
  imageDataUrl: string;
  acquisitionPath: AcquisitionPath;
  naturalWidth: number;
  naturalHeight: number;
  cropMapping?: ViewportCropMapping;
}

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);
const mapQuad = (quad: Quad, fn: (p: Point2D) => Point2D): Quad => [fn(quad[0]), fn(quad[1]), fn(quad[2]), fn(quad[3])];

function extractImagePixels(
  bitmap: ImageBitmap,
  acquisitionPath: AcquisitionPath,
  cropMapping?: ViewportCropMapping,
) {
  let sx = 0, sy = 0, sw = bitmap.width, sh = bitmap.height, cropOffsetX = 0, cropOffsetY = 0;
  if (acquisitionPath === 'visible-tab-crop' && cropMapping) {
    const rawX = Math.floor(cropMapping.captureCropPx.x);
    const rawY = Math.floor(cropMapping.captureCropPx.y);
    sx = clamp(rawX, 0, Math.max(0, bitmap.width - 1));
    sy = clamp(rawY, 0, Math.max(0, bitmap.height - 1));
    sw = clamp(Math.ceil(cropMapping.captureCropPx.width) - (sx - rawX), 1, bitmap.width - sx);
    sh = clamp(Math.ceil(cropMapping.captureCropPx.height) - (sy - rawY), 1, bitmap.height - sy);
    cropOffsetX = sx - cropMapping.captureCropPx.x;
    cropOffsetY = sy - cropMapping.captureCropPx.y;
  }

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Failed to acquire 2D context on OffscreenCanvas');
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  return { rgba: ctx.getImageData(0, 0, sw, sh).data, width: sw, height: sh, cropOffsetX, cropOffsetY };
}

async function hasWebGpuAdapter(): Promise<boolean> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } }) : null;
  try {
    return (await nav?.gpu?.requestAdapter()) != null;
  } catch {
    return false;
  }
}

function parseDictionary(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines[lines.length - 1] !== ' ') lines.push(' ');
  return lines;
}

export class OcrEngine {
  private detSession: ort.InferenceSession | null = null;
  private defaultRecSession: ort.InferenceSession | null = null;
  private defaultDictionary: string[] = [];
  private optionalPacks = new Map<OptionalOcrLanguagePack, LoadedOptionalPack>();
  private initPromise: Promise<void> | null = null;
  private status: EngineStatus = {
    offscreenReady: true,
    backend: null,
    modelStatus: 'idle',
    activePack: 'default',
    installedPacks: [],
    koreanInstalled: false,
    errorMessage: null,
  };

  getStatus(): EngineStatus {
    return {
      ...this.status,
      installedPacks: [...(this.status.installedPacks ?? [])],
    };
  }

  private createSession(source: string | Uint8Array, executionProviders: ('webgpu' | 'wasm')[]): Promise<ort.InferenceSession> {
    const opts: ort.InferenceSession.SessionOptions = { executionProviders, logSeverityLevel: 3 };
    return typeof source === 'string'
      ? ort.InferenceSession.create(source, opts)
      : ort.InferenceSession.create(source, opts);
  }

  private async loadOptionalPackSessions(backend: InferenceBackend): Promise<OptionalOcrLanguagePack[]> {
    const storedPacks = await loadAllInstalledPacks();
    const storedIds = new Set(storedPacks.map((p) => p.id));

    for (const [id, loaded] of Array.from(this.optionalPacks.entries())) {
      if (!storedIds.has(id)) {
        this.optionalPacks.delete(id);
        await loaded.session.release?.();
      }
    }

    const loadedIds: OptionalOcrLanguagePack[] = [];
    for (const stored of storedPacks) {
      if (this.optionalPacks.has(stored.id)) {
        loadedIds.push(stored.id);
        continue;
      }
      const bytes = new Uint8Array(stored.recBytes);
      const session =
        backend === 'webgpu'
          ? await this.createSession(bytes, ['webgpu', 'wasm']).catch(() => this.createSession(bytes, ['wasm']))
          : await this.createSession(bytes, ['wasm']);
      const def = OPTIONAL_LANGUAGE_PACK_MAP[stored.id];
      this.optionalPacks.set(stored.id, {
        session,
        dictionary: parseDictionary(stored.dictText),
        reverseRtl: Boolean(def.reverseRtl),
      });
      loadedIds.push(stored.id);
    }

    return loadedIds;
  }

  async syncOptionalPacks(): Promise<EngineStatus> {
    if (this.initPromise) await this.initPromise;
    if (!this.detSession || !this.defaultRecSession || !this.status.backend) {
      const installedPacks = await getInstalledPackIds();
      const activePack =
        this.status.activePack &&
        (this.status.activePack === 'default' || installedPacks.includes(this.status.activePack))
          ? this.status.activePack
          : 'default';
      this.status = {
        ...this.status,
        installedPacks,
        koreanInstalled: installedPacks.includes('korean'),
        activePack,
      };
      return this.getStatus();
    }

    const backend = this.status.backend;
    this.status = { ...this.status, modelStatus: 'loading', errorMessage: null };
    try {
      const installedPacks = await this.loadOptionalPackSessions(backend);
      const activePack =
        this.status.activePack &&
        (this.status.activePack === 'default' || installedPacks.includes(this.status.activePack))
          ? this.status.activePack
          : 'default';
      this.status = {
        offscreenReady: true,
        backend,
        modelStatus: 'ready',
        activePack,
        installedPacks,
        koreanInstalled: installedPacks.includes('korean'),
        errorMessage: null,
      };
      return this.getStatus();
    } catch (err) {
      this.status = { ...this.status, modelStatus: 'error', errorMessage: err instanceof Error ? err.message : String(err) };
      throw err;
    }
  }

  async ensureInitialized(): Promise<void> {
    if (this.detSession && this.defaultRecSession && this.status.modelStatus === 'ready') return;
    if (!this.initPromise) {
      this.initPromise = this.initialize().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async initialize(): Promise<void> {
    this.status = {
      offscreenReady: true,
      backend: null,
      modelStatus: 'loading',
      activePack: 'default',
      installedPacks: [],
      koreanInstalled: false,
      errorMessage: null,
    };
    try {
      ort.env.logLevel = 'error';
      ort.env.wasm.wasmPaths = chrome.runtime.getURL('ort/');
      if (typeof crossOriginIsolated === 'undefined' || !crossOriginIsolated) ort.env.wasm.numThreads = 1;

      const detUrl = chrome.runtime.getURL('models/det.onnx');
      const recUrl = chrome.runtime.getURL('models/rec.onnx');
      const dictRes = await fetch(chrome.runtime.getURL('models/dict.txt'));
      if (!dictRes.ok) throw new Error(`Failed to load OCR dictionary (${dictRes.status})`);
      this.defaultDictionary = parseDictionary(await dictRes.text());

      const loadPair = async (providers: ('webgpu' | 'wasm')[]) => {
        const det = await this.createSession(detUrl, providers);
        const rec = await this.createSession(recUrl, providers);
        this.detSession = det;
        this.defaultRecSession = rec;
      };

      let backend: InferenceBackend = 'wasm';
      if (await hasWebGpuAdapter()) {
        try {
          await loadPair(['webgpu', 'wasm']);
          backend = 'webgpu';
        } catch (webGpuErr) {
          try {
            await loadPair(['wasm']);
          } catch (wasmErr) {
            throw new Error(
              `WebGPU failed (${webGpuErr instanceof Error ? webGpuErr.message : String(webGpuErr)}); WASM fallback failed (${wasmErr instanceof Error ? wasmErr.message : String(wasmErr)})`,
            );
          }
        }
      } else {
        await loadPair(['wasm']);
      }

      const installedPacks = await this.loadOptionalPackSessions(backend).catch(() => [] as OptionalOcrLanguagePack[]);
      this.status = {
        offscreenReady: true,
        backend,
        modelStatus: 'ready',
        activePack: 'default',
        installedPacks,
        koreanInstalled: installedPacks.includes('korean'),
        errorMessage: null,
      };
    } catch (err) {
      this.status = {
        offscreenReady: true,
        backend: null,
        modelStatus: 'error',
        activePack: 'default',
        installedPacks: [],
        koreanInstalled: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      };
      throw err;
    }
  }

  private async recognizeCrop(
    session: ort.InferenceSession,
    dictionary: string[],
    recPrep: RecPrepResult,
    reverseRtl = false,
  ): Promise<RecRunOutput | null> {
    const inputName = session.inputNames[0], outputName = session.outputNames[0];
    if (!inputName || !outputName) throw new Error('Recognition ONNX model has missing input/output tensor names');

    const tensor = new ort.Tensor('float32', recPrep.tensor, recPrep.dims);
    let results: ort.InferenceSession.OnnxValueMapType;
    try {
      results = await session.run({ [inputName]: tensor });
    } finally {
      tensor.dispose?.();
    }
    const output = results[outputName];
    if (!output) return null;

    const timeSteps = Number(output.dims[1] ?? 0);
    const decoded = decodeCtcGreedy(
      output.data as Float32Array,
      timeSteps,
      Number(output.dims[2] ?? 0),
      dictionary,
      reverseRtl ? { reverseRtl: true } : undefined,
    );
    output.dispose?.();
    return { decoded, timeSteps };
  }

  private async recognizeWithPack(pack: OcrLanguagePack, prep: RecPrepResult): Promise<RecRunOutput | null> {
    if (pack === 'default') {
      return this.recognizeCrop(this.defaultRecSession!, this.defaultDictionary, prep);
    }
    const loaded = this.optionalPacks.get(pack);
    if (!loaded) return null;
    return this.recognizeCrop(loaded.session, loaded.dictionary, prep, loaded.reverseRtl);
  }

  private async recognizeAcrossPacks(
    prep: RecPrepResult,
    cached?: { pack: OcrLanguagePack; output: RecRunOutput | null },
  ): Promise<{ output: RecRunOutput | null; pack: OcrLanguagePack }> {
    const outputs = new Map<OcrLanguagePack, RecRunOutput | null>();
    if (cached) outputs.set(cached.pack, cached.output);

    if (!outputs.has('default')) {
      outputs.set('default', await this.recognizeWithPack('default', prep));
    }

    const optionalCandidates: PackDecodeCandidate[] = [];
    for (const pack of this.optionalPacks.keys()) {
      let out = outputs.get(pack);
      if (!outputs.has(pack)) {
        out = await this.recognizeWithPack(pack, prep);
        outputs.set(pack, out);
      }
      optionalCandidates.push({
        pack,
        candidate: out?.decoded ?? { text: '', confidence: 0 },
      });
    }

    const defOut = outputs.get('default') ?? null;
    const winner = chooseLinePackMulti(defOut?.decoded ?? { text: '', confidence: 0 }, optionalCandidates);
    return { output: outputs.get(winner) ?? null, pack: winner };
  }

  async runOcr(input: RunOcrInput): Promise<OcrResult> {
    const startMs = performance.now();
    await this.ensureInitialized();
    if (!this.detSession || !this.defaultRecSession || !this.status.backend) {
      throw new Error('OCR engine is not initialized');
    }
    const backend = this.status.backend;

    const bitmap = await createImageBitmap(await (await fetch(input.imageDataUrl)).blob());
    let pixels: ReturnType<typeof extractImagePixels>;
    try {
      pixels = extractImagePixels(bitmap, input.acquisitionPath, input.cropMapping);
    } finally {
      bitmap.close();
    }
    const { rgba, width, height, cropOffsetX, cropOffsetY } = pixels;

    const detPrep = preprocessDetection(rgba, width, height);
    const detIn = this.detSession.inputNames[0], detOutName = this.detSession.outputNames[0];
    if (!detIn || !detOutName) throw new Error('Detection ONNX model has missing input/output tensor names');

    const detTensor = new ort.Tensor('float32', detPrep.tensor, detPrep.dims);
    let detResults: ort.InferenceSession.OnnxValueMapType;
    try {
      detResults = await this.detSession.run({ [detIn]: detTensor });
    } finally {
      detTensor.dispose?.();
    }
    const detOut = detResults[detOutName];
    if (!detOut) throw new Error(`Detection output tensor "${detOutName}" not found`);

    const mapH = Number(detOut.dims[detOut.dims.length - 2] ?? detPrep.resizedHeight);
    const mapW = Number(detOut.dims[detOut.dims.length - 1] ?? detPrep.resizedWidth);
    const detectedQuads = extractTextQuads(detOut.data as Float32Array, mapW, mapH, mapW / width, mapH / height, width, height);
    detOut.dispose?.();

    const recPreps = detectedQuads.map((d) => cropAndPreprocessRecognition(rgba, width, height, d.quad));
    const lineOutputs: Array<{ output: RecRunOutput | null; pack: OcrLanguagePack }> = new Array(detectedQuads.length);

    if (this.optionalPacks.size === 0) {
      for (let i = 0; i < detectedQuads.length; i++) {
        lineOutputs[i] = { output: await this.recognizeWithPack('default', recPreps[i]!), pack: 'default' };
      }
    } else {
      const probeIndices = selectProbeIndices(detectedQuads, 4);
      const probeSet = new Set(probeIndices);
      const probeWinners: OcrLanguagePack[] = [];
      for (const idx of probeIndices) {
        const res = await this.recognizeAcrossPacks(recPreps[idx]!);
        probeWinners.push(res.pack);
        lineOutputs[idx] = res;
      }

      const primary = decideImagePrimaryPack(probeWinners);
      for (let i = 0; i < detectedQuads.length; i++) {
        if (probeSet.has(i)) continue;
        const prep = recPreps[i]!;
        const first = await this.recognizeWithPack(primary, prep);
        const text = first?.decoded.text.trim() ?? '';
        const conf = first?.decoded.confidence ?? 0;
        const needCheck =
          primary === 'default'
            ? text.length === 0 || conf < 0.88
            : text.length === 0 || conf < 0.85 || (!hasPackScript(primary, text) && conf < 0.92);

        if (!needCheck) {
          lineOutputs[i] = { output: first, pack: primary };
        } else {
          lineOutputs[i] = await this.recognizeAcrossPacks(prep, { pack: primary, output: first });
        }
      }
    }

    const rawLines: OcrLine[] = [];
    const optionalPackCounts = new Map<OptionalOcrLanguagePack, number>();
    for (let i = 0; i < detectedQuads.length; i++) {
      const entry = lineOutputs[i];
      if (!entry?.output) continue;
      const { decoded, timeSteps } = entry.output;
      const text = decoded.text.trim();
      if (!text || decoded.confidence < 0.2) continue;
      if (entry.pack !== 'default') {
        optionalPackCounts.set(entry.pack, (optionalPackCounts.get(entry.pack) ?? 0) + 1);
      }

      const det = detectedQuads[i]!;
      const m = input.cropMapping;
      const quad =
        input.acquisitionPath === 'visible-tab-crop' && m
          ? mapQuad(det.quad, ([x, y]) => [
              clamp(m.naturalRegion.x + (x + cropOffsetX) * m.cropToNaturalScaleX, 0, input.naturalWidth),
              clamp(m.naturalRegion.y + (y + cropOffsetY) * m.cropToNaturalScaleY, 0, input.naturalHeight),
            ])
          : width !== input.naturalWidth || height !== input.naturalHeight
            ? mapQuad(det.quad, ([x, y]) => [
                clamp((x * input.naturalWidth) / width, 0, input.naturalWidth),
                clamp((y * input.naturalHeight) / height, 0, input.naturalHeight),
              ])
            : det.quad;

      const base = {
        text,
        quad,
        bbox: quadToBbox(quad),
        angle: det.angle,
        orientation: (recPreps[i]!.isVertical ? 'vertical' : 'horizontal') as 'vertical' | 'horizontal',
        confidence: decoded.confidence,
      };
      rawLines.push({ ...base, words: deriveWordsFromLine(base, decoded.charSpans, timeSteps) });
    }

    let activePack: OcrLanguagePack = 'default';
    let topOptionalCount = 0;
    for (const [pack, count] of optionalPackCounts) {
      if (count > topOptionalCount) {
        topOptionalCount = count;
        activePack = pack;
      }
    }

    const installedPacks = Array.from(this.optionalPacks.keys());
    this.status = {
      ...this.status,
      activePack,
      installedPacks,
      koreanInstalled: this.optionalPacks.has('korean'),
    };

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
