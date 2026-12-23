export type Point2D = readonly [number, number];
export type Quad = readonly [Point2D, Point2D, Point2D, Point2D];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TextOrientation = 'horizontal' | 'vertical';
export type InferenceBackend = 'webgpu' | 'wasm';
export type ModelLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type OptionalOcrLanguagePack =
  | 'korean'
  | 'latin'
  | 'eslav'
  | 'arabic'
  | 'hindi'
  | 'thai'
  | 'greek';
export type OcrLanguagePack = 'default' | OptionalOcrLanguagePack;
export type MediaTargetElement = HTMLImageElement | HTMLVideoElement;
export type OverlaySessionMode = 'element' | 'roi';
export type ObjectFitValue = 'fill' | 'contain' | 'cover' | 'none' | 'scale-down';
export type AcquisitionPath = 'direct-full-res' | 'visible-tab-crop';

export interface OcrWord {
  text: string;
  bbox: Rect;
  quad: Quad;
  angle: number;
  orientation: TextOrientation;
  confidence: number;
}

export interface OcrLine extends OcrWord {
  words: OcrWord[];
}

export interface OcrBlock {
  orientation: TextOrientation;
  bbox: Rect;
  lines: OcrLine[];
}

export interface OcrResult {
  imageWidth: number;
  imageHeight: number;
  blocks: OcrBlock[];
  lines: OcrLine[];
  backend: InferenceBackend;
  durationMs: number;
}

export interface EngineStatus {
  offscreenReady: boolean;
  backend: InferenceBackend | null;
  modelStatus: ModelLoadStatus;
  activePack?: OcrLanguagePack;
  installedPacks?: OptionalOcrLanguagePack[];
  koreanInstalled?: boolean;
  errorMessage: string | null;
}

export interface ImageBoxMetrics {
  naturalWidth: number;
  naturalHeight: number;
  contentBox: Rect;
  objectFit: ObjectFitValue;
  objectPosition: string;
  devicePixelRatio: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface ViewportCropMapping {
  captureCropPx: Rect;
  naturalRegion: Rect;
  cropToNaturalScaleX: number;
  cropToNaturalScaleY: number;
}
