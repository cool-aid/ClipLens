import type {
  AcquisitionPath,
  InferenceBackend,
  ModelLoadStatus,
  OverlaySessionMode,
} from './types';

export type OverlayStatus =
  | 'idle'
  | 'selecting-region'
  | 'acquiring'
  | 'analyzing'
  | 'active'
  | 'notice';

export type NoticeKind = 'no-text' | 'error';
export type TargetOriginType = 'same-origin' | 'cors-blocked';
export type TargetKind = 'image' | 'video' | 'roi';

export interface TrackedTarget {
  imageId: string;
  label: string;
  originType: TargetOriginType;
  inDom: boolean;
  inViewport: boolean;
  kind?: 'image' | 'video';
  wasPlaying?: boolean;
  drmProtected?: boolean;
}

export interface OverlayState {
  status: OverlayStatus;
  sessionMode: OverlaySessionMode | null;
  targetKind: TargetKind | null;
  videoPaused: boolean | null;
  targetImageId: string | null;
  targetLabel: string | null;
  requestId: number | null;
  acquisitionPath: AcquisitionPath | null;
  linesDetected: number;
  noticeKind: NoticeKind | null;
  noticeMessage: string | null;
  selectionActive: boolean;
  transMatrixOpen: boolean;
  observersAttached: boolean;
}

export interface LifecycleEngineState {
  offscreenReady: boolean;
  webgpuAvailable: boolean;
  resolvedBackend: InferenceBackend | null;
  modelStatus: ModelLoadStatus;
}

export interface TransitionOutcome {
  accepted: boolean;
  summary: string;
  changedFields: string[];
  effects: string[];
}

export interface HistoryEntry {
  accepted: boolean;
  summary: string;
  requestId: number | null;
}

export interface LifecycleState {
  nextRequestId: number;
  trackedTarget: TrackedTarget | null;
  overlay: OverlayState;
  engine: LifecycleEngineState;
  lastOutcome: TransitionOutcome;
  history: HistoryEntry[];
}

export interface InitialStateOverrides {
  nextRequestId?: number;
  trackedTarget?: TrackedTarget | null;
  overlay?: Partial<OverlayState>;
  engine?: Partial<LifecycleEngineState>;
  lastOutcome?: TransitionOutcome;
  history?: HistoryEntry[];
}

export type LifecycleEvent =
  | {
      type: 'RIGHT_CLICK_IMAGE';
      imageId: string;
      label: string;
      originType: TargetOriginType;
      inViewport?: boolean;
      kind?: 'image' | 'video';
      wasPlaying?: boolean;
      drmProtected?: boolean;
    }
  | {
      type: 'RIGHT_CLICK_VIDEO';
      imageId?: string;
      videoId?: string;
      label: string;
      originType: TargetOriginType;
      inViewport?: boolean;
      wasPlaying?: boolean;
      drmProtected?: boolean;
    }
  | { type: 'TRIGGER_CONTEXT_MENU' }
  | { type: 'START_ROI_MARQUEE' }
  | { type: 'CANCEL_ROI_MARQUEE' }
  | {
      type: 'COMPLETE_ROI_MARQUEE';
      width: number;
      height: number;
      label?: string;
    }
  | { type: 'DIRECT_READ_SUCCEEDED'; requestId?: number; force?: boolean }
  | { type: 'DIRECT_READ_BLOCKED_CORS'; requestId?: number }
  | {
      type: 'VIDEO_DRM_BLOCKED';
      requestId?: number;
      message?: string;
    }
  | {
      type: 'VIDEO_PLAYBACK_CHANGED';
      imageId?: string;
      reason?: 'play' | 'seeking' | 'emptied';
    }
  | {
      type: 'OCR_SUCCEEDED';
      requestId?: number;
      lines?: number;
      backend?: InferenceBackend;
    }
  | {
      type: 'OCR_NO_TEXT';
      requestId?: number;
      backend?: InferenceBackend;
    }
  | { type: 'OCR_FAILED'; requestId?: number; message?: string }
  | { type: 'STALE_OCR_ARRIVED'; requestId?: number }
  | { type: 'USER_SELECTS_TEXT' }
  | { type: 'SELECT_ALL_TEXT' }
  | { type: 'CLICK_OUTSIDE' }
  | { type: 'DISMISS_OVERLAY' }
  | { type: 'IMAGE_REMOVED_FROM_DOM'; imageId?: string }
  | { type: 'TOGGLE_WEBGPU' }
  | { type: 'TOGGLE_VIEWPORT' };

const MAX_HISTORY_ENTRIES = 8;
const MIN_ROI_SIZE_PX = 8;

export function createInitialState(
  overrides: InitialStateOverrides = {},
): LifecycleState {
  const baseOverlay: OverlayState = {
    status: 'idle',
    sessionMode: null,
    targetKind: null,
    videoPaused: null,
    targetImageId: null,
    targetLabel: null,
    requestId: null,
    acquisitionPath: null,
    linesDetected: 0,
    noticeKind: null,
    noticeMessage: null,
    selectionActive: false,
    transMatrixOpen: false,
    observersAttached: false,
  };

  const baseEngine: LifecycleEngineState = {
    offscreenReady: false,
    webgpuAvailable: true,
    resolvedBackend: null,
    modelStatus: 'idle',
  };

  const baseOutcome: TransitionOutcome = {
    accepted: true,
    summary:
      'Page loaded. LensText is idle and waiting for a right-click on an image.',
    changedFields: [],
    effects: [],
  };

  return {
    nextRequestId: overrides.nextRequestId ?? 1,
    trackedTarget:
      overrides.trackedTarget !== undefined
        ? overrides.trackedTarget
          ? { ...overrides.trackedTarget }
          : null
        : null,
    overlay: { ...baseOverlay, ...(overrides.overlay ?? {}) },
    engine: { ...baseEngine, ...(overrides.engine ?? {}) },
    lastOutcome: overrides.lastOutcome
      ? {
          ...overrides.lastOutcome,
          changedFields: [...overrides.lastOutcome.changedFields],
          effects: [...overrides.lastOutcome.effects],
        }
      : baseOutcome,
    history: overrides.history ? [...overrides.history] : [],
  };
}

function cloneState(state: LifecycleState): LifecycleState {
  return {
    ...state,
    trackedTarget: state.trackedTarget ? { ...state.trackedTarget } : null,
    overlay: { ...state.overlay },
    engine: { ...state.engine },
    lastOutcome: {
      ...state.lastOutcome,
      changedFields: [...state.lastOutcome.changedFields],
      effects: [...state.lastOutcome.effects],
    },
    history: [...state.history],
  };
}

function diffFields(before: LifecycleState, after: LifecycleState): string[] {
  const changed: string[] = [];
  const checks: ReadonlyArray<readonly [string, unknown, unknown]> = [
    ['trackedTarget.label', before.trackedTarget?.label, after.trackedTarget?.label],
    [
      'trackedTarget.originType',
      before.trackedTarget?.originType,
      after.trackedTarget?.originType,
    ],
    ['trackedTarget.inDom', before.trackedTarget?.inDom, after.trackedTarget?.inDom],
    [
      'trackedTarget.inViewport',
      before.trackedTarget?.inViewport,
      after.trackedTarget?.inViewport,
    ],
    ['trackedTarget.kind', before.trackedTarget?.kind, after.trackedTarget?.kind],
    [
      'trackedTarget.wasPlaying',
      before.trackedTarget?.wasPlaying,
      after.trackedTarget?.wasPlaying,
    ],
    [
      'trackedTarget.drmProtected',
      before.trackedTarget?.drmProtected,
      after.trackedTarget?.drmProtected,
    ],
    ['overlay.status', before.overlay.status, after.overlay.status],
    ['overlay.sessionMode', before.overlay.sessionMode, after.overlay.sessionMode],
    ['overlay.targetKind', before.overlay.targetKind, after.overlay.targetKind],
    ['overlay.videoPaused', before.overlay.videoPaused, after.overlay.videoPaused],
    ['overlay.targetLabel', before.overlay.targetLabel, after.overlay.targetLabel],
    ['overlay.requestId', before.overlay.requestId, after.overlay.requestId],
    [
      'overlay.acquisitionPath',
      before.overlay.acquisitionPath,
      after.overlay.acquisitionPath,
    ],
    ['overlay.linesDetected', before.overlay.linesDetected, after.overlay.linesDetected],
    ['overlay.noticeMessage', before.overlay.noticeMessage, after.overlay.noticeMessage],
    [
      'overlay.selectionActive',
      before.overlay.selectionActive,
      after.overlay.selectionActive,
    ],
    [
      'overlay.transMatrixOpen',
      before.overlay.transMatrixOpen,
      after.overlay.transMatrixOpen,
    ],
    [
      'overlay.observersAttached',
      before.overlay.observersAttached,
      after.overlay.observersAttached,
    ],
    ['engine.offscreenReady', before.engine.offscreenReady, after.engine.offscreenReady],
    [
      'engine.webgpuAvailable',
      before.engine.webgpuAvailable,
      after.engine.webgpuAvailable,
    ],
    [
      'engine.resolvedBackend',
      before.engine.resolvedBackend,
      after.engine.resolvedBackend,
    ],
    ['engine.modelStatus', before.engine.modelStatus, after.engine.modelStatus],
  ];

  for (const [key, a, b] of checks) {
    if (a !== b) {
      changed.push(key);
    }
  }
  return changed;
}

function finalize(
  before: LifecycleState,
  next: LifecycleState,
  accepted: boolean,
  summary: string,
  effects: string[] = [],
): LifecycleState {
  const changedFields = diffFields(before, next);
  next.lastOutcome = { accepted, summary, changedFields, effects };
  next.history = [
    { accepted, summary, requestId: next.overlay.requestId },
    ...before.history,
  ].slice(0, MAX_HISTORY_ENTRIES);
  return next;
}

function clearOverlayFields(overlay: OverlayState): void {
  overlay.status = 'idle';
  overlay.sessionMode = null;
  overlay.targetKind = null;
  overlay.videoPaused = null;
  overlay.targetImageId = null;
  overlay.targetLabel = null;
  overlay.requestId = null;
  overlay.acquisitionPath = null;
  overlay.linesDetected = 0;
  overlay.noticeKind = null;
  overlay.noticeMessage = null;
  overlay.selectionActive = false;
  overlay.transMatrixOpen = false;
  overlay.observersAttached = false;
}

function ensureEngineWarmupEffects(
  engine: LifecycleEngineState,
  effects: string[],
): void {
  if (!engine.offscreenReady) {
    engine.offscreenReady = true;
    effects.push('Created reusable offscreen document');
  }
  if (engine.modelStatus === 'idle' || engine.modelStatus === 'error') {
    engine.modelStatus = 'loading';
    effects.push('Loading bundled PP-OCRv4/v5 ONNX models');
  }
}

/**
 * Returns true if `requestId` matches the currently in-flight overlay request.
 */
export function isActiveRequest(
  state: LifecycleState,
  requestId: number,
): boolean {
  return (
    state.overlay.requestId !== null &&
    state.overlay.requestId === requestId &&
    (state.overlay.status === 'acquiring' || state.overlay.status === 'analyzing')
  );
}

/**
 * Pure single-overlay lifecycle reducer.
 * Guarantees:
 * - At most one active overlay per page (triggering on a new image replaces the prior one).
 * - Monotonic `requestId` guard rejects stale async acquisition/OCR completions.
 * - Tracks Path A (`direct-full-res`) and Path B (`visible-tab-crop`) acquisition.
 * - Auto-cleans overlay on target DOM removal.
 * - Explicitly never dismisses on `CLICK_OUTSIDE` (preserving TransMatrix & third-party popups).
 */
export function transition(
  state: LifecycleState,
  event: LifecycleEvent,
): LifecycleState {
  const next = cloneState(state);

  switch (event.type) {
    case 'RIGHT_CLICK_IMAGE':
    case 'RIGHT_CLICK_VIDEO': {
      const kind =
        event.type === 'RIGHT_CLICK_VIDEO' ? 'video' : (event.kind ?? 'image');
      const targetId =
        event.type === 'RIGHT_CLICK_VIDEO'
          ? (event.imageId ?? event.videoId ?? 'video-target')
          : event.imageId;
      next.trackedTarget = {
        imageId: targetId,
        label: event.label,
        originType: event.originType,
        inDom: true,
        inViewport: event.inViewport ?? true,
        kind,
        ...(event.wasPlaying !== undefined
          ? { wasPlaying: event.wasPlaying }
          : {}),
        ...(event.drmProtected !== undefined
          ? { drmProtected: event.drmProtected }
          : {}),
      };
      return finalize(
        state,
        next,
        true,
        `Recorded right-clicked ${kind} target: ${event.label} (${
          event.originType === 'same-origin'
            ? 'same-origin'
            : 'cross-origin / CORS-blocked'
        }).`,
        [
          `Content script stores WeakRef to right-clicked <${
            kind === 'video' ? 'video' : 'img'
          }> & computed object-fit`,
        ],
      );
    }

    case 'TRIGGER_CONTEXT_MENU': {
      if (!next.trackedTarget) {
        return finalize(
          state,
          next,
          false,
          'Cannot start LensText: no right-clicked image is tracked on this page.',
          [],
        );
      }

      if (!next.trackedTarget.inDom) {
        clearOverlayFields(next.overlay);
        next.overlay.status = 'notice';
        next.overlay.noticeKind = 'error';
        next.overlay.noticeMessage =
          'That image was removed from the page before analysis started.';
        return finalize(
          state,
          next,
          false,
          'Tracked image disappeared before the menu item was clicked. Showed brief error notice instead of mounting.',
          ['Show brief non-blocking error notice'],
        );
      }

      const replacedPrevious = state.overlay.status !== 'idle';
      const reqId = next.nextRequestId;
      next.nextRequestId += 1;
      const targetKind = next.trackedTarget.kind ?? 'image';

      clearOverlayFields(next.overlay);
      next.overlay.status = 'acquiring';
      next.overlay.sessionMode = 'element';
      next.overlay.targetKind = targetKind;
      next.overlay.videoPaused = targetKind === 'video' ? true : null;
      next.overlay.targetImageId = next.trackedTarget.imageId;
      next.overlay.targetLabel = next.trackedTarget.label;
      next.overlay.requestId = reqId;
      next.overlay.observersAttached = true;

      const effects: string[] = [];
      if (replacedPrevious) {
        effects.push(
          `Tore down previous overlay (${state.overlay.targetLabel}, request #${state.overlay.requestId})`,
        );
      }
      if (targetKind === 'video') {
        if (next.trackedTarget.wasPlaying) {
          effects.push('Paused playing <video> before capturing frame');
        }
        effects.push('Attached play, seeking, and emptied listeners');
      }
      effects.push(
        `Mounted light-DOM loading portal over ${next.trackedTarget.label} (request #${reqId})`,
      );
      effects.push(
        'Attached ResizeObserver, scroll/resize sync & MutationObserver',
      );
      effects.push(
        targetKind === 'video'
          ? 'Attempting Path A: direct video frame read'
          : 'Attempting Path A: direct full-resolution image read',
      );

      return finalize(
        state,
        next,
        true,
        replacedPrevious
          ? `Replaced previous overlay and started acquiring ${next.trackedTarget.label} (request #${reqId}).`
          : `Started acquiring ${next.trackedTarget.label} (request #${reqId}).`,
        effects,
      );
    }

    case 'START_ROI_MARQUEE': {
      const replacedPrevious = state.overlay.status !== 'idle';
      clearOverlayFields(next.overlay);
      next.overlay.status = 'selecting-region';
      next.overlay.sessionMode = 'roi';
      next.overlay.targetKind = 'roi';
      next.overlay.targetLabel = 'Selected Region';

      const effects: string[] = [];
      if (replacedPrevious) {
        effects.push(
          `Tore down previous overlay (${state.overlay.targetLabel}, request #${state.overlay.requestId})`,
        );
      }
      effects.push('Mounted ROI marquee scrim in top-layer host');

      return finalize(
        state,
        next,
        true,
        replacedPrevious
          ? 'Replaced previous overlay and entered ROI marquee selection mode.'
          : 'Entered ROI marquee selection mode.',
        effects,
      );
    }

    case 'CANCEL_ROI_MARQUEE': {
      if (next.overlay.status !== 'selecting-region') {
        return finalize(
          state,
          next,
          false,
          'Cannot cancel ROI marquee: no region selection is active.',
          [],
        );
      }

      clearOverlayFields(next.overlay);
      return finalize(
        state,
        next,
        true,
        'Cancelled ROI marquee selection cleanly without starting OCR.',
        ['Removed ROI marquee scrim'],
      );
    }

    case 'COMPLETE_ROI_MARQUEE': {
      if (next.overlay.status !== 'selecting-region') {
        return finalize(
          state,
          next,
          false,
          'Ignored ROI marquee completion: marquee selection is not active.',
          [],
        );
      }

      if (
        !Number.isFinite(event.width) ||
        !Number.isFinite(event.height) ||
        event.width < MIN_ROI_SIZE_PX ||
        event.height < MIN_ROI_SIZE_PX
      ) {
        clearOverlayFields(next.overlay);
        return finalize(
          state,
          next,
          false,
          `Cancelled ROI marquee cleanly because selection was smaller than ${MIN_ROI_SIZE_PX}x${MIN_ROI_SIZE_PX} CSS px.`,
          ['Removed ROI marquee scrim without invoking capture'],
        );
      }

      const reqId = next.nextRequestId;
      next.nextRequestId += 1;

      clearOverlayFields(next.overlay);
      next.overlay.status = 'analyzing';
      next.overlay.sessionMode = 'roi';
      next.overlay.targetKind = 'roi';
      next.overlay.targetLabel = event.label ?? 'Selected Region';
      next.overlay.requestId = reqId;
      next.overlay.acquisitionPath = 'visible-tab-crop';
      next.overlay.observersAttached = true;

      const effects = [
        'Hid ROI marquee scrim and waited two animation frames',
        `Captured visible tab and cropped ${Math.round(event.width)}x${Math.round(event.height)} CSS px ROI`,
      ];
      ensureEngineWarmupEffects(next.engine, effects);

      return finalize(
        state,
        next,
        true,
        `Captured ROI region (${next.overlay.targetLabel}, request #${reqId}). Running on-device OCR.`,
        effects,
      );
    }

    case 'DIRECT_READ_SUCCEEDED': {
      const incomingReqId = event.requestId ?? next.overlay.requestId;
      if (
        next.overlay.status !== 'acquiring' ||
        incomingReqId !== next.overlay.requestId
      ) {
        return finalize(
          state,
          next,
          false,
          'Ignored direct-read completion: no matching image acquisition is currently running.',
          [],
        );
      }

      if (
        next.trackedTarget &&
        next.trackedTarget.originType === 'cors-blocked' &&
        !event.force
      ) {
        return finalize(
          state,
          next,
          false,
          `${next.overlay.targetLabel} is cross-origin (CORS-blocked), so direct full-resolution read cannot succeed. Use the CORS fallback action instead.`,
          [],
        );
      }

      next.overlay.acquisitionPath = 'direct-full-res';
      next.overlay.status = 'analyzing';
      const effects = ['Sent full-resolution image bytes to offscreen OCR engine'];
      ensureEngineWarmupEffects(next.engine, effects);

      return finalize(
        state,
        next,
        true,
        `Path A succeeded: reading ${next.overlay.targetLabel} at full natural resolution. Running on-device OCR.`,
        effects,
      );
    }

    case 'DIRECT_READ_BLOCKED_CORS': {
      const incomingReqId = event.requestId ?? next.overlay.requestId;
      if (
        next.overlay.status !== 'acquiring' ||
        incomingReqId !== next.overlay.requestId
      ) {
        return finalize(
          state,
          next,
          false,
          'Ignored CORS fallback: no matching image acquisition is currently running.',
          [],
        );
      }

      const inViewport = next.trackedTarget ? next.trackedTarget.inViewport : true;
      if (!inViewport) {
        next.overlay.status = 'notice';
        next.overlay.acquisitionPath = 'visible-tab-crop';
        next.overlay.noticeKind = 'error';
        next.overlay.noticeMessage =
          'Cross-origin image is scrolled out of view and cannot be captured.';
        return finalize(
          state,
          next,
          false,
          'Path A blocked by CORS, and Path B (visible-tab capture) failed because the image is outside the viewport.',
          ['Show brief error notice on overlay'],
        );
      }

      next.overlay.acquisitionPath = 'visible-tab-crop';
      next.overlay.status = 'analyzing';
      const effects = [
        'Path A blocked by CORS -> invoked chrome.tabs.captureVisibleTab (activeTab)',
        'Computed viewport intersection scaled by devicePixelRatio and sent crop geometry to offscreen engine',
      ];
      ensureEngineWarmupEffects(next.engine, effects);

      return finalize(
        state,
        next,
        true,
        `Path A blocked by CORS. Fell back to Path B (visible-tab capture + DPR crop) for ${next.overlay.targetLabel}. Running on-device OCR.`,
        effects,
      );
    }

    case 'VIDEO_DRM_BLOCKED': {
      const incomingReqId = event.requestId ?? next.overlay.requestId;
      if (
        next.overlay.status !== 'acquiring' ||
        incomingReqId !== next.overlay.requestId
      ) {
        return finalize(
          state,
          next,
          false,
          'Ignored DRM-blocked event: no matching acquisition is currently running.',
          [],
        );
      }

      if (next.trackedTarget && next.trackedTarget.kind === 'video') {
        next.trackedTarget.drmProtected = true;
      }
      next.overlay.status = 'notice';
      next.overlay.acquisitionPath = null;
      next.overlay.noticeKind = 'error';
      next.overlay.noticeMessage =
        event.message ?? 'DRM-protected video frames cannot be scanned.';

      return finalize(
        state,
        next,
        true,
        `Video frame readback blocked by DRM/EME for ${next.overlay.targetLabel}. Showed non-blocking notice.`,
        ['Detected active video.mediaKeys on SecurityError; skipped Path B fallback'],
      );
    }

    case 'VIDEO_PLAYBACK_CHANGED': {
      if (
        next.overlay.status === 'idle' ||
        next.overlay.targetKind !== 'video'
      ) {
        return finalize(
          state,
          next,
          false,
          'Ignored video playback event: no video overlay is currently active.',
          [],
        );
      }

      if (
        event.imageId !== undefined &&
        next.overlay.targetImageId !== event.imageId
      ) {
        return finalize(
          state,
          next,
          false,
          'Ignored video playback event for an unrelated video element.',
          [],
        );
      }

      const prevLabel = next.overlay.targetLabel ?? 'video';
      const prevReqId = next.overlay.requestId;
      const reason = event.reason ?? 'play';
      clearOverlayFields(next.overlay);

      return finalize(
        state,
        next,
        true,
        `Video ${reason} event dismissed overlay for ${prevLabel} and invalidated request #${prevReqId}.`,
        [
          'Unmounted light-DOM overlay portal',
          'Disconnected video playback & DOM observers and invalidated in-flight request',
        ],
      );
    }

    case 'OCR_SUCCEEDED': {
      const incomingReqId = event.requestId ?? next.overlay.requestId;
      if (
        next.overlay.status !== 'analyzing' ||
        incomingReqId !== next.overlay.requestId
      ) {
        return finalize(
          state,
          next,
          false,
          `Discarded stale OCR result (request #${incomingReqId ?? 'old'}): overlay is no longer waiting on that request.`,
          ['No DOM mutation — stale response safely dropped'],
        );
      }

      const backend: InferenceBackend =
        event.backend ?? (next.engine.webgpuAvailable ? 'webgpu' : 'wasm');
      next.engine.resolvedBackend = backend;
      next.engine.modelStatus = 'ready';
      next.overlay.status = 'active';
      next.overlay.linesDetected = event.lines ?? 6;
      next.overlay.noticeKind = null;
      next.overlay.noticeMessage = null;

      const effects = [
        `Resolved inference backend: ${backend === 'webgpu' ? 'WebGPU' : 'WASM fallback'}`,
        next.overlay.acquisitionPath === 'visible-tab-crop'
          ? 'Normalized cropped OCR boxes back into full natural image coordinates'
          : 'Mapped natural image OCR boxes through object-fit / object-position',
        `Mounted ${next.overlay.linesDetected} transparent light-DOM text spans (z-index: 2147483640) + Close (x) button`,
      ];

      return finalize(
        state,
        next,
        true,
        `OCR finished via ${backend === 'webgpu' ? 'WebGPU' : 'WASM'}. ${next.overlay.linesDetected} selectable lines are now live over ${next.overlay.targetLabel}.`,
        effects,
      );
    }

    case 'OCR_NO_TEXT': {
      const incomingReqId = event.requestId ?? next.overlay.requestId;
      if (
        next.overlay.status !== 'analyzing' ||
        incomingReqId !== next.overlay.requestId
      ) {
        return finalize(
          state,
          next,
          false,
          'Ignored empty OCR result: no matching OCR job is currently running.',
          [],
        );
      }

      const backend: InferenceBackend =
        event.backend ?? (next.engine.webgpuAvailable ? 'webgpu' : 'wasm');
      next.engine.resolvedBackend = backend;
      next.engine.modelStatus = 'ready';
      next.overlay.status = 'notice';
      next.overlay.linesDetected = 0;
      next.overlay.noticeKind = 'no-text';
      next.overlay.noticeMessage = 'No text detected in this image.';

      return finalize(
        state,
        next,
        true,
        `OCR completed via ${backend === 'webgpu' ? 'WebGPU' : 'WASM'} with 0 text regions. Showing brief non-blocking notice.`,
        ['Render brief "No text detected" notice with Close (x) / Escape dismissal'],
      );
    }

    case 'OCR_FAILED': {
      const incomingReqId = event.requestId ?? next.overlay.requestId;
      if (
        (next.overlay.status !== 'analyzing' &&
          next.overlay.status !== 'acquiring') ||
        incomingReqId !== next.overlay.requestId
      ) {
        return finalize(
          state,
          next,
          false,
          'Ignored failure event: nothing matching is currently acquiring or analyzing.',
          [],
        );
      }

      next.engine.modelStatus = 'error';
      next.overlay.status = 'notice';
      next.overlay.noticeKind = 'error';
      next.overlay.noticeMessage =
        event.message ?? 'On-device OCR could not analyze this image.';

      return finalize(
        state,
        next,
        true,
        'Inference failed. Switched overlay to a brief error notice and recorded error state for the toolbar popup.',
        ['Render brief error notice', 'Expose error state to toolbar status popup'],
      );
    }

    case 'STALE_OCR_ARRIVED': {
      const staleId =
        event.requestId ??
        Math.max(1, (next.overlay.requestId ?? next.nextRequestId) - 1);
      return finalize(
        state,
        next,
        false,
        `Stale OCR result from request #${staleId} arrived late and was discarded because active request is ${
          next.overlay.requestId ? `#${next.overlay.requestId}` : 'none'
        }.`,
        ['Guard check prevented old image text from overwriting current overlay'],
      );
    }

    case 'USER_SELECTS_TEXT': {
      if (next.overlay.status !== 'active') {
        return finalize(
          state,
          next,
          false,
          'Cannot drag-select image text: no active text layer is mounted.',
          [],
        );
      }

      next.overlay.selectionActive = true;
      return finalize(
        state,
        next,
        true,
        'User drag-selected text directly on the light-DOM overlay. Native window.getSelection().getRangeAt(0) is populated.',
        [
          'Browser fires mouseup / selectionchange in light DOM',
          'Third-party extensions (e.g. TransMatrix) can read selection range directly',
        ],
      );
    }

    case 'SELECT_ALL_TEXT': {
      if (
        next.overlay.status !== 'active' ||
        next.overlay.linesDetected <= 0
      ) {
        return finalize(
          state,
          next,
          false,
          'Cannot select all text: overlay must be active with at least one detected line.',
          [],
        );
      }

      next.overlay.selectionActive = true;
      return finalize(
        state,
        next,
        true,
        `Selected all ${next.overlay.linesDetected} recognized text lines via Select All without touching the clipboard.`,
        [
          'Populated native light-DOM Selection across recognized .lenstext-line spans',
          'Browser fired selectionchange; clipboard left untouched',
        ],
      );
    }

    case 'CLICK_OUTSIDE': {
      if (next.overlay.status === 'idle') {
        return finalize(
          state,
          next,
          true,
          'Clicked elsewhere on the page (no overlay active).',
          [],
        );
      }

      if (next.overlay.status === 'active' && next.overlay.selectionActive) {
        next.overlay.transMatrixOpen = true;
        return finalize(
          state,
          next,
          true,
          'Clicked outside onto TransMatrix floating trigger. Overlay intentionally stayed OPEN and kept the selection intact.',
          [
            'TransMatrix renders at z-index: 2147483647 above LensText (2147483640)',
            'LensText ignores outside clicks by design',
          ],
        );
      }

      return finalize(
        state,
        next,
        true,
        'Clicked outside the image. Overlay intentionally stayed OPEN (only Close x, Escape, replacement, or DOM removal dismisses it).',
        ['No dismissal on outside click'],
      );
    }

    case 'DISMISS_OVERLAY': {
      if (next.overlay.status === 'idle') {
        return finalize(
          state,
          next,
          false,
          'Nothing to dismiss: no overlay is currently mounted.',
          [],
        );
      }

      const wasLabel = next.overlay.targetLabel ?? 'notice';
      const wasRunning =
        next.overlay.status === 'acquiring' || next.overlay.status === 'analyzing';
      clearOverlayFields(next.overlay);

      return finalize(
        state,
        next,
        true,
        wasRunning
          ? `Dismissed overlay for ${wasLabel} while work was in flight. Any late OCR result will be ignored; offscreen engine stays warm.`
          : `Dismissed overlay for ${wasLabel} via Close (x) or Escape. Offscreen engine stays warm for the next image.`,
        [
          'Removed light-DOM portal from document.body',
          'Disconnected ResizeObserver, scroll/resize & MutationObserver',
        ],
      );
    }

    case 'IMAGE_REMOVED_FROM_DOM': {
      const targetId =
        event.imageId ??
        next.overlay.targetImageId ??
        next.trackedTarget?.imageId;
      if (!targetId) {
        return finalize(
          state,
          next,
          false,
          'No tracked or active image to remove from the page.',
          [],
        );
      }

      let touchedTracked = false;
      if (next.trackedTarget && next.trackedTarget.imageId === targetId) {
        next.trackedTarget.inDom = false;
        touchedTracked = true;
      }

      if (
        next.overlay.status !== 'idle' &&
        next.overlay.targetImageId === targetId
      ) {
        const removedLabel = next.overlay.targetLabel;
        clearOverlayFields(next.overlay);
        return finalize(
          state,
          next,
          true,
          `Host page removed ${removedLabel} from the DOM (e.g. SPA navigation or carousel swap). MutationObserver auto-cleaned the overlay.`,
          [
            'MutationObserver detected disconnected <img>',
            'Auto-unmounted portal & invalidated any in-flight request',
          ],
        );
      }

      if (touchedTracked && next.trackedTarget) {
        return finalize(
          state,
          next,
          true,
          `Host page removed ${next.trackedTarget.label} from the DOM before LensText was triggered.`,
          ['Tracked <img> is now marked disconnected'],
        );
      }

      return finalize(
        state,
        next,
        false,
        'Removed image did not match the active overlay or tracked target.',
        [],
      );
    }

    case 'TOGGLE_WEBGPU': {
      next.engine.webgpuAvailable = !next.engine.webgpuAvailable;
      return finalize(
        state,
        next,
        true,
        `Simulated hardware environment: WebGPU is now ${
          next.engine.webgpuAvailable
            ? 'available'
            : 'unavailable (will fall back to WASM)'
        }.`,
        [],
      );
    }

    case 'TOGGLE_VIEWPORT': {
      if (!next.trackedTarget) {
        return finalize(
          state,
          next,
          false,
          'Right-click an image first before scrolling it in or out of view.',
          [],
        );
      }
      next.trackedTarget.inViewport = !next.trackedTarget.inViewport;
      return finalize(
        state,
        next,
        true,
        `${next.trackedTarget.label} is now ${
          next.trackedTarget.inViewport
            ? 'visible inside the viewport'
            : 'scrolled completely out of the viewport'
        }.`,
        [],
      );
    }
  }
}
