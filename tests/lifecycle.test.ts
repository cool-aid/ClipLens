import { describe, expect, it } from 'vitest';
import {
  createInitialState,
  isActiveRequest,
  transition,
  type LifecycleEvent,
  type LifecycleState,
} from '../lib/lifecycle';

function applyEvents(
  initial: LifecycleState,
  events: LifecycleEvent[],
): LifecycleState {
  return events.reduce((state, event) => transition(state, event), initial);
}

describe('LensText Overlay Lifecycle State Machine', () => {
  it('completes Path A happy path with WebGPU and keeps overlay open on outside clicks (TransMatrix interop)', () => {
    const state = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-1',
        label: 'Invoice Screenshot',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED' },
      { type: 'OCR_SUCCEEDED', lines: 8 },
      { type: 'USER_SELECTS_TEXT' },
      { type: 'CLICK_OUTSIDE' },
    ]);

    expect(state.overlay.status).toBe('active');
    expect(state.overlay.acquisitionPath).toBe('direct-full-res');
    expect(state.overlay.linesDetected).toBe(8);
    expect(state.overlay.selectionActive).toBe(true);
    expect(state.overlay.transMatrixOpen).toBe(true);
    expect(state.overlay.observersAttached).toBe(true);
    expect(state.engine.offscreenReady).toBe(true);
    expect(state.engine.resolvedBackend).toBe('webgpu');
    expect(state.engine.modelStatus).toBe('ready');

    // Dismiss via Escape / Close button keeps offscreen engine warm
    const dismissed = transition(state, { type: 'DISMISS_OVERLAY' });
    expect(dismissed.lastOutcome.accepted).toBe(true);
    expect(dismissed.overlay.status).toBe('idle');
    expect(dismissed.overlay.requestId).toBeNull();
    expect(dismissed.overlay.observersAttached).toBe(false);
    expect(dismissed.engine.offscreenReady).toBe(true);
    expect(dismissed.engine.modelStatus).toBe('ready');
    expect(dismissed.engine.resolvedBackend).toBe('webgpu');
  });

  it('handles Path B CORS fallback and WASM fallback when WebGPU is unavailable', () => {
    const state = applyEvents(
      createInitialState({ engine: { webgpuAvailable: false } }),
      [
        {
          type: 'RIGHT_CLICK_IMAGE',
          imageId: 'img-cors',
          label: 'Third-Party Manga Panel',
          originType: 'cors-blocked',
        },
        { type: 'TRIGGER_CONTEXT_MENU' },
      ],
    );

    // Direct read must be rejected for cors-blocked targets unless forced
    const rejectedDirect = transition(state, { type: 'DIRECT_READ_SUCCEEDED' });
    expect(rejectedDirect.lastOutcome.accepted).toBe(false);
    expect(rejectedDirect.overlay.status).toBe('acquiring');

    const completed = applyEvents(rejectedDirect, [
      { type: 'DIRECT_READ_BLOCKED_CORS' },
      { type: 'OCR_SUCCEEDED', lines: 12 },
    ]);

    expect(completed.lastOutcome.accepted).toBe(true);
    expect(completed.overlay.status).toBe('active');
    expect(completed.overlay.acquisitionPath).toBe('visible-tab-crop');
    expect(completed.overlay.linesDetected).toBe(12);
    expect(completed.engine.resolvedBackend).toBe('wasm');
  });

  it('shows error notice when CORS fallback target is scrolled out of viewport', () => {
    const state = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-offscreen',
        label: 'Offscreen Banner',
        originType: 'cors-blocked',
        inViewport: false,
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_BLOCKED_CORS' },
    ]);

    expect(state.lastOutcome.accepted).toBe(false);
    expect(state.overlay.status).toBe('notice');
    expect(state.overlay.noticeKind).toBe('error');
    expect(state.overlay.acquisitionPath).toBe('visible-tab-crop');
  });

  it('replaces mid-flight overlay with monotonic requestId and rejects stale async OCR results', () => {
    const req1Analyzing = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-a',
        label: 'Image A',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED' },
    ]);

    expect(req1Analyzing.overlay.requestId).toBe(1);
    expect(isActiveRequest(req1Analyzing, 1)).toBe(true);

    // User triggers LensText on Image B while Image A is still analyzing
    const req2Analyzing = applyEvents(req1Analyzing, [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-b',
        label: 'Image B',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED', requestId: 2 },
    ]);

    expect(req2Analyzing.overlay.requestId).toBe(2);
    expect(req2Analyzing.overlay.targetImageId).toBe('img-b');
    expect(isActiveRequest(req2Analyzing, 1)).toBe(false);
    expect(isActiveRequest(req2Analyzing, 2)).toBe(true);

    // Stale OCR result from request #1 arrives late -> must be discarded
    const afterStaleSuccess = transition(req2Analyzing, {
      type: 'OCR_SUCCEEDED',
      requestId: 1,
      lines: 99,
    });
    expect(afterStaleSuccess.lastOutcome.accepted).toBe(false);
    expect(afterStaleSuccess.overlay.status).toBe('analyzing');
    expect(afterStaleSuccess.overlay.requestId).toBe(2);
    expect(afterStaleSuccess.overlay.targetImageId).toBe('img-b');
    expect(afterStaleSuccess.overlay.linesDetected).toBe(0);

    // Stale OCR_NO_TEXT and OCR_FAILED from request #1 must also be discarded
    const afterStaleEmpty = transition(afterStaleSuccess, {
      type: 'OCR_NO_TEXT',
      requestId: 1,
    });
    expect(afterStaleEmpty.lastOutcome.accepted).toBe(false);
    expect(afterStaleEmpty.overlay.status).toBe('analyzing');

    const afterStaleFail = transition(afterStaleEmpty, {
      type: 'OCR_FAILED',
      requestId: 1,
    });
    expect(afterStaleFail.lastOutcome.accepted).toBe(false);
    expect(afterStaleFail.overlay.status).toBe('analyzing');

    // Genuine result for request #2 is accepted
    const afterReq2 = transition(afterStaleFail, {
      type: 'OCR_SUCCEEDED',
      requestId: 2,
      lines: 4,
    });
    expect(afterReq2.lastOutcome.accepted).toBe(true);
    expect(afterReq2.overlay.status).toBe('active');
    expect(afterReq2.overlay.linesDetected).toBe(4);
    expect(afterReq2.overlay.targetImageId).toBe('img-b');
  });

  it('ignores late OCR results after user dismisses an in-flight overlay', () => {
    const dismissedMidFlight = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-1',
        label: 'Diagram',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED' },
      { type: 'DISMISS_OVERLAY' },
    ]);

    expect(dismissedMidFlight.overlay.status).toBe('idle');

    const afterLateResult = transition(dismissedMidFlight, {
      type: 'OCR_SUCCEEDED',
      requestId: 1,
      lines: 5,
    });
    expect(afterLateResult.lastOutcome.accepted).toBe(false);
    expect(afterLateResult.overlay.status).toBe('idle');
    expect(afterLateResult.overlay.linesDetected).toBe(0);
  });

  it('auto-cleans overlay when target image is removed from the DOM', () => {
    const active = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'carousel-img',
        label: 'Carousel Slide 1',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED' },
      { type: 'OCR_SUCCEEDED', lines: 3 },
    ]);

    // Removing an unrelated image does nothing
    const unrelatedRemoved = transition(active, {
      type: 'IMAGE_REMOVED_FROM_DOM',
      imageId: 'other-img',
    });
    expect(unrelatedRemoved.lastOutcome.accepted).toBe(false);
    expect(unrelatedRemoved.overlay.status).toBe('active');

    // Removing the active target auto-cleans the overlay
    const cleaned = transition(unrelatedRemoved, {
      type: 'IMAGE_REMOVED_FROM_DOM',
      imageId: 'carousel-img',
    });
    expect(cleaned.lastOutcome.accepted).toBe(true);
    expect(cleaned.overlay.status).toBe('idle');
    expect(cleaned.overlay.observersAttached).toBe(false);
    expect(cleaned.trackedTarget?.inDom).toBe(false);

    // Re-triggering on a disconnected tracked image shows an error notice
    const retriggered = transition(cleaned, { type: 'TRIGGER_CONTEXT_MENU' });
    expect(retriggered.lastOutcome.accepted).toBe(false);
    expect(retriggered.overlay.status).toBe('notice');
    expect(retriggered.overlay.noticeKind).toBe('error');
  });

  it('never dismisses on CLICK_OUTSIDE across acquiring, analyzing, active, and notice states', () => {
    const acquiring = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-1',
        label: 'Poster',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
    ]);
    expect(transition(acquiring, { type: 'CLICK_OUTSIDE' }).overlay.status).toBe(
      'acquiring',
    );

    const analyzing = transition(acquiring, { type: 'DIRECT_READ_SUCCEEDED' });
    expect(transition(analyzing, { type: 'CLICK_OUTSIDE' }).overlay.status).toBe(
      'analyzing',
    );

    const activeNoSel = transition(analyzing, { type: 'OCR_SUCCEEDED', lines: 2 });
    const activeAfterClick = transition(activeNoSel, { type: 'CLICK_OUTSIDE' });
    expect(activeAfterClick.overlay.status).toBe('active');
    expect(activeAfterClick.overlay.transMatrixOpen).toBe(false);

    const notice = transition(analyzing, { type: 'OCR_NO_TEXT' });
    expect(notice.overlay.status).toBe('notice');
    expect(notice.overlay.noticeKind).toBe('no-text');
    expect(transition(notice, { type: 'CLICK_OUTSIDE' }).overlay.status).toBe(
      'notice',
    );
  });

  it('records error state for toolbar popup when OCR_FAILED occurs', () => {
    const failed = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-1',
        label: 'Broken Image',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED' },
      { type: 'OCR_FAILED', message: 'Model load failed' },
    ]);

    expect(failed.lastOutcome.accepted).toBe(true);
    expect(failed.overlay.status).toBe('notice');
    expect(failed.overlay.noticeKind).toBe('error');
    expect(failed.overlay.noticeMessage).toBe('Model load failed');
    expect(failed.engine.modelStatus).toBe('error');
  });

  it('supports ROI marquee capture, cancel, tiny-drag abort, and single-session replacement', () => {
    // 1. Start and cancel cleanly
    const started = transition(createInitialState(), {
      type: 'START_ROI_MARQUEE',
    });
    expect(started.lastOutcome.accepted).toBe(true);
    expect(started.overlay.status).toBe('selecting-region');
    expect(started.overlay.sessionMode).toBe('roi');
    expect(started.overlay.targetKind).toBe('roi');
    expect(started.overlay.requestId).toBeNull();

    const cancelled = transition(started, { type: 'CANCEL_ROI_MARQUEE' });
    expect(cancelled.lastOutcome.accepted).toBe(true);
    expect(cancelled.overlay.status).toBe('idle');
    expect(cancelled.overlay.sessionMode).toBeNull();
    expect(cancelled.nextRequestId).toBe(1);

    // 2. Tiny drag (< 8x8 px) cancels cleanly without allocating a requestId
    const tinyDrag = applyEvents(cancelled, [
      { type: 'START_ROI_MARQUEE' },
      { type: 'COMPLETE_ROI_MARQUEE', width: 7, height: 40 },
    ]);
    expect(tinyDrag.lastOutcome.accepted).toBe(false);
    expect(tinyDrag.overlay.status).toBe('idle');
    expect(tinyDrag.overlay.requestId).toBeNull();
    expect(tinyDrag.nextRequestId).toBe(1);

    const tinyHeight = applyEvents(tinyDrag, [
      { type: 'START_ROI_MARQUEE' },
      { type: 'COMPLETE_ROI_MARQUEE', width: 120, height: 7.9 },
    ]);
    expect(tinyHeight.lastOutcome.accepted).toBe(false);
    expect(tinyHeight.overlay.status).toBe('idle');
    expect(tinyHeight.nextRequestId).toBe(1);

    // 3. Valid drag (>= 8x8 px) runs visible-tab-crop OCR and mounts active ROI overlay
    const roiActive = applyEvents(tinyHeight, [
      { type: 'START_ROI_MARQUEE' },
      { type: 'COMPLETE_ROI_MARQUEE', width: 240, height: 96 },
      { type: 'OCR_SUCCEEDED', requestId: 1, lines: 5 },
    ]);
    expect(roiActive.lastOutcome.accepted).toBe(true);
    expect(roiActive.overlay.status).toBe('active');
    expect(roiActive.overlay.sessionMode).toBe('roi');
    expect(roiActive.overlay.targetKind).toBe('roi');
    expect(roiActive.overlay.acquisitionPath).toBe('visible-tab-crop');
    expect(roiActive.overlay.linesDetected).toBe(5);

    // Outside click leaves ROI overlay open
    const afterOutsideClick = transition(roiActive, { type: 'CLICK_OUTSIDE' });
    expect(afterOutsideClick.overlay.status).toBe('active');

    // 4. Starting a new ROI marquee while an element overlay is in flight invalidates the prior request
    const elementInFlight = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-1',
        label: 'Chart',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED' },
    ]);
    expect(elementInFlight.overlay.requestId).toBe(1);

    const replacedWithMarquee = transition(elementInFlight, {
      type: 'START_ROI_MARQUEE',
    });
    expect(replacedWithMarquee.overlay.status).toBe('selecting-region');
    expect(replacedWithMarquee.overlay.requestId).toBeNull();
    expect(isActiveRequest(replacedWithMarquee, 1)).toBe(false);

    const lateOldOcr = transition(replacedWithMarquee, {
      type: 'OCR_SUCCEEDED',
      requestId: 1,
      lines: 10,
    });
    expect(lateOldOcr.lastOutcome.accepted).toBe(false);
    expect(lateOldOcr.overlay.status).toBe('selecting-region');
  });

  it('supports video frame acquisition, DRM notice, and playback-driven dismissal', () => {
    const videoActive = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_VIDEO',
        imageId: 'vid-1',
        label: 'Lecture Video',
        originType: 'same-origin',
        wasPlaying: true,
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_SUCCEEDED' },
      { type: 'OCR_SUCCEEDED', lines: 4 },
    ]);

    expect(videoActive.overlay.status).toBe('active');
    expect(videoActive.overlay.sessionMode).toBe('element');
    expect(videoActive.overlay.targetKind).toBe('video');
    expect(videoActive.overlay.videoPaused).toBe(true);
    expect(videoActive.trackedTarget?.kind).toBe('video');
    expect(videoActive.trackedTarget?.wasPlaying).toBe(true);

    // Unrelated video playback event does not dismiss
    const unrelatedPlayback = transition(videoActive, {
      type: 'VIDEO_PLAYBACK_CHANGED',
      imageId: 'vid-other',
      reason: 'play',
    });
    expect(unrelatedPlayback.lastOutcome.accepted).toBe(false);
    expect(unrelatedPlayback.overlay.status).toBe('active');

    // Seeking or resuming playback on the targeted video dismisses the overlay
    const dismissedBySeek = transition(unrelatedPlayback, {
      type: 'VIDEO_PLAYBACK_CHANGED',
      imageId: 'vid-1',
      reason: 'seeking',
    });
    expect(dismissedBySeek.lastOutcome.accepted).toBe(true);
    expect(dismissedBySeek.overlay.status).toBe('idle');
    expect(dismissedBySeek.overlay.targetKind).toBeNull();
    expect(dismissedBySeek.overlay.videoPaused).toBeNull();

    // Playback event while in-flight invalidates the request so late OCR is discarded
    const videoInFlight = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'vid-2',
        label: 'Tutorial',
        originType: 'cors-blocked',
        kind: 'video',
        wasPlaying: false,
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'DIRECT_READ_BLOCKED_CORS' },
    ]);
    expect(videoInFlight.overlay.requestId).toBe(1);

    const abortedByPlay = transition(videoInFlight, {
      type: 'VIDEO_PLAYBACK_CHANGED',
      reason: 'play',
    });
    expect(abortedByPlay.lastOutcome.accepted).toBe(true);
    expect(abortedByPlay.overlay.status).toBe('idle');
    expect(isActiveRequest(abortedByPlay, 1)).toBe(false);

    const lateVideoOcr = transition(abortedByPlay, {
      type: 'OCR_SUCCEEDED',
      requestId: 1,
      lines: 3,
    });
    expect(lateVideoOcr.lastOutcome.accepted).toBe(false);
    expect(lateVideoOcr.overlay.status).toBe('idle');

    // DRM-protected video surfaces an explicit notice instead of falling back
    const drmNotice = applyEvents(createInitialState(), [
      {
        type: 'RIGHT_CLICK_VIDEO',
        videoId: 'vid-drm',
        label: 'Protected Stream',
        originType: 'cors-blocked',
        drmProtected: true,
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
      { type: 'VIDEO_DRM_BLOCKED' },
    ]);
    expect(drmNotice.lastOutcome.accepted).toBe(true);
    expect(drmNotice.overlay.status).toBe('notice');
    expect(drmNotice.overlay.noticeKind).toBe('error');
    expect(drmNotice.overlay.noticeMessage).toMatch(/DRM/i);
  });

  it('guards SELECT_ALL_TEXT to active overlays with at least one line', () => {
    const initial = createInitialState();
    expect(transition(initial, { type: 'SELECT_ALL_TEXT' }).lastOutcome.accepted).toBe(
      false,
    );

    const acquiring = applyEvents(initial, [
      {
        type: 'RIGHT_CLICK_IMAGE',
        imageId: 'img-1',
        label: 'Slide',
        originType: 'same-origin',
      },
      { type: 'TRIGGER_CONTEXT_MENU' },
    ]);
    expect(
      transition(acquiring, { type: 'SELECT_ALL_TEXT' }).lastOutcome.accepted,
    ).toBe(false);

    const zeroLines = applyEvents(acquiring, [
      { type: 'DIRECT_READ_SUCCEEDED' },
      { type: 'OCR_SUCCEEDED', lines: 0 },
    ]);
    const selectZero = transition(zeroLines, { type: 'SELECT_ALL_TEXT' });
    expect(selectZero.lastOutcome.accepted).toBe(false);
    expect(selectZero.overlay.selectionActive).toBe(false);

    const activeWithLines = applyEvents(createInitialState(), [
      { type: 'START_ROI_MARQUEE' },
      { type: 'COMPLETE_ROI_MARQUEE', width: 200, height: 80 },
      { type: 'OCR_SUCCEEDED', lines: 3 },
    ]);
    const selectedAll = transition(activeWithLines, { type: 'SELECT_ALL_TEXT' });
    expect(selectedAll.lastOutcome.accepted).toBe(true);
    expect(selectedAll.overlay.selectionActive).toBe(true);

    const withTransMatrix = transition(selectedAll, { type: 'CLICK_OUTSIDE' });
    expect(withTransMatrix.overlay.status).toBe('active');
    expect(withTransMatrix.overlay.transMatrixOpen).toBe(true);
  });
});
