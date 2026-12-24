import type {
  AcquisitionPath,
  EngineStatus,
  ImageBoxMetrics,
  OcrResult,
  ViewportCropMapping,
} from './types';

export const CONTEXT_MENU_ID = 'cliplens-select-text';
export const CAPTURE_REGION_COMMAND = 'capture-region';
export const OVERLAY_Z_INDEX = 2147483640;

export type ClipLensMessage =
  | { type: 'CLIPLENS_START_ANALYSIS'; requestId: number; srcUrl?: string; mediaType?: 'image' | 'video' }
  | { type: 'CLIPLENS_TOGGLE_ROI_MARQUEE'; requestId: number }
  | { type: 'CLIPLENS_POPUP_START_ROI' }
  | {
      type: 'CLIPLENS_ACQUIRED_DIRECT';
      requestId: number;
      dataUrl: string;
      naturalWidth: number;
      naturalHeight: number;
    }
  | {
      type: 'CLIPLENS_REQUEST_TAB_CAPTURE';
      requestId: number;
      metrics: ImageBoxMetrics;
      cropMapping: ViewportCropMapping;
    }
  | {
      type: 'CLIPLENS_OFFSCREEN_RUN_OCR';
      requestId: number;
      imageDataUrl: string;
      acquisitionPath: AcquisitionPath;
      naturalWidth: number;
      naturalHeight: number;
      cropMapping?: ViewportCropMapping;
    }
  | {
      type: 'CLIPLENS_ANALYSIS_RESULT';
      requestId: number;
      ok: true;
      acquisitionPath: AcquisitionPath;
      result: OcrResult;
    }
  | { type: 'CLIPLENS_ANALYSIS_RESULT'; requestId: number; ok: false; error: string }
  | { type: 'CLIPLENS_GET_ENGINE_STATUS' }
  | { type: 'CLIPLENS_OFFSCREEN_GET_STATUS' }
  | { type: 'CLIPLENS_SYNC_OCR_PACKS' }
  | { type: 'CLIPLENS_OFFSCREEN_SYNC_PACKS' };

export interface OffscreenOcrResponse {
  ok: boolean;
  result?: OcrResult;
  error?: string;
  status: EngineStatus;
}
