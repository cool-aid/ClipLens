# Paused video OCR

Extends element-bound right-click OCR to `<video>` elements: automatically pauses a playing video, extracts the raw decoded frame via Path A `drawImage(video)` (falling back to Path B on tainted canvases and showing a clear notice for EME/DRM), mounts in the fullscreen top layer when active, and auto-dismisses when playback resumes or seeks.

## Sub-features

- `video-auto-pause-ocr`: Triggering element-bound OCR on playing `#fixture-video` automatically pauses it (`video.paused === true`) and mounts `#lenstext-overlay-root[data-lenstext-state="ready"]` recognizing `"PAUSED VIDEO FRAME"` and `"LINE TWO OCR TEST"`.
- `video-play-auto-dismiss`: Calling `play` (or firing `seeking` or `emptied`) on `#fixture-video` immediately removes `#lenstext-overlay-root`.
- `video-fullscreen-top-layer`: Entering fullscreen on `#fixture-video` and triggering OCR mounts `#lenstext-overlay-root` in the top layer: for a replaced element such as `<video>` it stays under `document.body` and is promoted with `popover="manual"`; for a non-replaced fullscreen container (a wrapper `<div>`) it mounts inside `document.fullscreenElement`.
- `video-drm-notice`: When a cross-origin video has `video.mediaKeys` (EME/DRM) and canvas readback is tainted, LensText surfaces a clear DRM notice rather than `"No text detected"`.

## How to get to it (user POV)

1. Right-click a `<video>` element (paused or currently playing).
2. Click **Select Text with LensText** in the browser context menu.
3. Wait for the video to pause (if playing) and the selectable text layer to appear over the video frame.
4. Select/copy text, or press play / scrub the video to dismiss the overlay automatically.

## Driving it with control-lenstext

Preconditions: Launched instance passes `$CTRL doctor --run-id "$RUN_ID"` and `$CTRL open fixture --run-id "$RUN_ID"` succeeded. Confirm `#fixture-video` is playing (`readyState >= 2`, `videoWidth === 960`).

- Trigger element-bound OCR on playing `#fixture-video` and verify auto-pause + OCR output:
  ```bash
  $CTRL trigger-element --selector "#fixture-video" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --state ready --timeout 30000 --run-id "$RUN_ID"
  $CTRL snapshot --target fixture --out "$EVIDENCE/paused-video-ocr/paused-ready.json" --run-id "$RUN_ID"
  $CTRL screenshot --target fixture --out "$EVIDENCE/paused-video-ocr/paused-ready.png" --run-id "$RUN_ID"
  ```
  Observable result: `video.paused` is `true`, `overlay.state` is `"ready"`, and `overlay.lines` recognize `"PAUSED VIDEO FRAME"` and `"LINE TWO OCR TEST"`.

- Resume playback and verify automatic overlay teardown:
  ```bash
  $CTRL video --action play --selector "#fixture-video" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --absent "#lenstext-overlay-root" --timeout 5000 --run-id "$RUN_ID"
  ```
  Observable result: `#lenstext-overlay-root` is removed as soon as playback resumes.

- Verify fullscreen top-layer mounting:
  ```bash
  $CTRL video --action fullscreen --selector "#fixture-video" --run-id "$RUN_ID"
  $CTRL trigger-element --selector "#fixture-video" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --state ready --timeout 30000 --run-id "$RUN_ID"
  $CTRL snapshot --target fixture --out "$EVIDENCE/paused-video-ocr/fullscreen-ready.json" --run-id "$RUN_ID"
  $CTRL video --action exit-fullscreen --selector "#fixture-video" --run-id "$RUN_ID"
  ```
  Observable result: `fullscreenElementId` is `"fixture-video"` and `overlay.state` is `"ready"`, and `overlay.parentId` is `"BODY"` (top-layer popover, not a child of `<video>`).

## Gotchas

- `Element.requestFullscreen()` requires a user activation gesture in Chromium; if headless mode rejects programmatic `requestFullscreen()`, run with `--headed` or trigger fullscreen via a real click and report the unmet gesture precondition explicitly.
- EME/DRM (`video.mediaKeys`) cannot be simulated with a real Widevine CDM in headless `Google Chrome for Testing`; verify DRM notice handling in Vitest unit tests (`tests/acquisition.test.ts` and `tests/overlay-runtime.test.ts`) and report real-CDM E2E as skipped.
- Fullscreen was proven headless (`fullscreenElementId` becomes `"fixture-video"`), so `--headed` is not required on macOS; `snapshot` does not report the `popover` attribute, so the top layer itself is confirmed by `parentId === "BODY"` plus the screenshot.
