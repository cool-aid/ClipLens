export type Point2D = readonly [number, number];

/** 4-point clockwise polygon: top-left, top-right, bottom-right, bottom-left. */
export type Quad = readonly [Point2D, Point2D, Point2D, Point2D];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TextOrientation = 'horizontal' | 'vertical';

export interface OcrWord {
  text: string;
  bbox: Rect;
  quad: Quad;
  angle: number;
  orientation: TextOrientation;
  confidence: number;
}

export interface OcrLine {
  text: string;
  bbox: Rect;
  quad: Quad;
  angle: number;
  orientation: TextOrientation;
  confidence: number;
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

export type InferenceBackend = 'webgpu' | 'wasm';
export type ModelLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type OcrLanguagePack = 'default' | 'korean';

export interface EngineStatus {
  offscreenReady: boolean;
  backend: InferenceBackend | null;
  modelStatus: ModelLoadStatus;
  activePack?: OcrLanguagePack;
  koreanInstalled?: boolean;
  errorMessage: string | null;
}

export type MediaTargetElement = HTMLImageElement | HTMLVideoElement;

export type OverlaySessionMode = 'element' | 'roi';

export type ObjectFitValue = 'fill' | 'contain' | 'cover' | 'none' | 'scale-down';

export interface ImageBoxMetrics {
  naturalWidth: number;
  naturalHeight: number;
  /** CSS content box of the target element or ROI in viewport coordinates (padding & border excluded). */
  contentBox: Rect;
  objectFit: ObjectFitValue;
  /** Computed CSS object-position string, e.g. "50% 50%" or "0px 100%". */
  objectPosition: string;
  devicePixelRatio: number;
  viewportWidth: number;
  viewportHeight: number;
}

/**
 * Describes how a visible-tab screenshot crop maps back into natural image pixel space.
 */
export interface ViewportCropMapping {
  /** Crop rectangle in device pixels within the captured visible tab screenshot. */
  captureCropPx: Rect;
  /** Corresponding region in natural image pixels. */
  naturalRegion: Rect;
  /** Scale factor from capture crop pixels to natural image pixels. */
  cropToNaturalScaleX: number;
  cropToNaturalScaleY: number;
}

export type AcquisitionPath = 'direct-full-res' | 'visible-tab-crop';
