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

/**
 * Messages sent between Content Script, Background Service Worker, Offscreen Document, and Popup.
 */
export type LensTextMessage =
  // Background -> Content: begin acquisition on the last right-clicked media element
  | {
      type: 'LENSTEXT_START_ANALYSIS';
      requestId: number;
      srcUrl?: string;
    }
  // Background -> Content: toggle or start viewport ROI marquee capture
  | {
      type: 'LENSTEXT_TOGGLE_ROI_MARQUEE';
      requestId: number;
    }
  // Popup -> Background: start ROI marquee capture in the active tab
  | {
      type: 'LENSTEXT_POPUP_START_ROI';
    }
  // Content -> Background: Path A succeeded with direct image bytes (base64 data URL or array buffer transfer)
  | {
      type: 'LENSTEXT_ACQUIRED_DIRECT';
      requestId: number;
      dataUrl: string;
      naturalWidth: number;
      naturalHeight: number;
    }
  // Content -> Background: Path A blocked by CORS; request Path B visible-tab capture
  | {
      type: 'LENSTEXT_REQUEST_TAB_CAPTURE';
      requestId: number;
      metrics: ImageBoxMetrics;
      cropMapping: ViewportCropMapping;
    }
  // Background -> Offscreen: run OCR on full-res or cropped image
  | {
      type: 'LENSTEXT_OFFSCREEN_RUN_OCR';
      requestId: number;
      imageDataUrl: string;
      acquisitionPath: AcquisitionPath;
      naturalWidth: number;
      naturalHeight: number;
      cropMapping?: ViewportCropMapping;
    }
  // Background -> Content: deliver OCR result or error
  | {
      type: 'LENSTEXT_ANALYSIS_RESULT';
      requestId: number;
      ok: true;
      acquisitionPath: AcquisitionPath;
      result: OcrResult;
    }
  | {
      type: 'LENSTEXT_ANALYSIS_RESULT';
      requestId: number;
      ok: false;
      error: string;
    }
  // Popup / Background -> Background / Offscreen: query live engine status
  | {
      type: 'LENSTEXT_GET_ENGINE_STATUS';
    }
  | {
      type: 'LENSTEXT_OFFSCREEN_GET_STATUS';
    }
  // Popup -> Background -> Offscreen: reload optional OCR language packs after install/removal
  | {
      type: 'LENSTEXT_SYNC_OCR_PACKS';
    }
  | {
      type: 'LENSTEXT_OFFSCREEN_SYNC_PACKS';
    };

export interface OffscreenOcrResponse {
  ok: boolean;
  result?: OcrResult;
  error?: string;
  status: EngineStatus;
}
