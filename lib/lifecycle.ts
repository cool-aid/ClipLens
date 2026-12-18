import type {
  AcquisitionPath,
  InferenceBackend,
  ModelLoadStatus,
} from './types';

export type OverlayStatus =
  | 'idle'
  | 'acquiring'
  | 'analyzing'
  | 'active'
  | 'notice';

export type NoticeKind = 'no-text' | 'error';
export type TargetOriginType = 'same-origin' | 'cors-blocked';

export interface TrackedTarget {
  imageId: string;
  label: string;
  originType: TargetOriginType;
  inDom: boolean;
  inViewport: boolean;
}

export interface OverlayState {
  status: OverlayStatus;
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
    }
  | { type: 'TRIGGER_CONTEXT_MENU' }
  | { type: 'DIRECT_READ_SUCCEEDED'; requestId?: number; force?: boolean }
  | { type: 'DIRECT_READ_BLOCKED_CORS'; requestId?: number }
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
  | { type: 'CLICK_OUTSIDE' }
  | { type: 'DISMISS_OVERLAY' }
  | { type: 'IMAGE_REMOVED_FROM_DOM'; imageId?: string }
  | { type: 'TOGGLE_WEBGPU' }
  | { type: 'TOGGLE_VIEWPORT' };

const MAX_HISTORY_ENTRIES = 8;

export function createInitialState(
  overrides: InitialStateOverrides = {},
): LifecycleState {
  const baseOverlay: OverlayState = {
    status: 'idle',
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
    ['overlay.status', before.overlay.status, after.overlay.status],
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
    case 'RIGHT_CLICK_IMAGE': {
      next.trackedTarget = {
        imageId: event.imageId,
        label: event.label,
        originType: event.originType,
        inDom: true,
        inViewport: event.inViewport ?? true,
      };
      return finalize(
        state,
        next,
        true,
        `Recorded right-clicked target: ${event.label} (${
          event.originType === 'same-origin'
            ? 'same-origin'
            : 'cross-origin / CORS-blocked'
        }).`,
        ['Content script stores WeakRef to right-clicked <img> & computed object-fit'],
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

      clearOverlayFields(next.overlay);
      next.overlay.status = 'acquiring';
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
      effects.push(
        `Mounted light-DOM loading portal over ${next.trackedTarget.label} (request #${reqId})`,
      );
      effects.push(
        'Attached ResizeObserver, scroll/resize sync & MutationObserver',
      );
      effects.push('Attempting Path A: direct full-resolution image read');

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

      if (!next.engine.offscreenReady) {
        next.engine.offscreenReady = true;
        effects.push('Created reusable offscreen document');
      }
      if (
        next.engine.modelStatus === 'idle' ||
        next.engine.modelStatus === 'error'
      ) {
        next.engine.modelStatus = 'loading';
        effects.push('Loading bundled PP-OCRv4/v5 ONNX models');
      }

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

      if (!next.engine.offscreenReady) {
        next.engine.offscreenReady = true;
        effects.push('Created reusable offscreen document');
      }
      if (
        next.engine.modelStatus === 'idle' ||
        next.engine.modelStatus === 'error'
      ) {
        next.engine.modelStatus = 'loading';
        effects.push('Loading bundled PP-OCRv4/v5 ONNX models');
      }

      return finalize(
        state,
        next,
        true,
        `Path A blocked by CORS. Fell back to Path B (visible-tab capture + DPR crop) for ${next.overlay.targetLabel}. Running on-device OCR.`,
        effects,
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
