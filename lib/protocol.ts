import type {
  AcquisitionPath,
  EngineStatus,
  ImageBoxMetrics,
  OcrResult,
  ViewportCropMapping,
} from './types';

export const CONTEXT_MENU_ID = 'lenstext-select-text';
export const CAPTURE_REGION_COMMAND = 'capture-region';
export const OVERLAY_Z_INDEX = 2147483640;

export type LensTextMessage =
  | { type: 'LENSTEXT_START_ANALYSIS'; requestId: number; srcUrl?: string; mediaType?: 'image' | 'video' }
  | { type: 'LENSTEXT_TOGGLE_ROI_MARQUEE'; requestId: number }
  | { type: 'LENSTEXT_POPUP_START_ROI' }
  | {
      type: 'LENSTEXT_ACQUIRED_DIRECT';
      requestId: number;
      dataUrl: string;
      naturalWidth: number;
      naturalHeight: number;
    }
  | {
      type: 'LENSTEXT_REQUEST_TAB_CAPTURE';
      requestId: number;
      metrics: ImageBoxMetrics;
      cropMapping: ViewportCropMapping;
    }
  | {
      type: 'LENSTEXT_OFFSCREEN_RUN_OCR';
      requestId: number;
      imageDataUrl: string;
      acquisitionPath: AcquisitionPath;
      naturalWidth: number;
      naturalHeight: number;
      cropMapping?: ViewportCropMapping;
    }
  | {
      type: 'LENSTEXT_ANALYSIS_RESULT';
      requestId: number;
      ok: true;
      acquisitionPath: AcquisitionPath;
      result: OcrResult;
    }
  | { type: 'LENSTEXT_ANALYSIS_RESULT'; requestId: number; ok: false; error: string }
  | { type: 'LENSTEXT_GET_ENGINE_STATUS' }
  | { type: 'LENSTEXT_OFFSCREEN_GET_STATUS' }
  | { type: 'LENSTEXT_SYNC_OCR_PACKS' }
  | { type: 'LENSTEXT_OFFSCREEN_SYNC_PACKS' };

export interface OffscreenOcrResponse {
  ok: boolean;
  result?: OcrResult;
  error?: string;
  status: EngineStatus;
}
