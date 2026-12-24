# ClipLens — Hotkey ROI Marquee Capture, Paused Video OCR, and Select All

## Problem Statement

ClipLens currently only scans `<img>` elements triggered via the right-click context menu. That leaves three frequent gaps for users reading visual text on the web:

1. **Unreachable visual text**: Text inside `<canvas>` elements, CSS `background-image` containers, inline `<svg>`, custom media players that intercept right-clicks, or small sub-regions of dense screenshots cannot be targeted by an `<img>`-only context menu.
2. **Paused video frames**: Users watching lectures, coding tutorials, slides, or foreign-language videos often pause on a frame containing text they want to copy or translate, but ClipLens does not support `<video>` elements, fullscreen top-layer rendering, or playback-driven teardown.
3. **Selecting entire blocks of detected text**: When an image or video frame contains multiple lines or paragraphs, users must carefully drag from the first character to the last character to select all detected text before copying or passing it to a selection-based extension such as TransMatrix.

## Solution

Extend ClipLens with three complementary capabilities while preserving its privacy-first, on-device, minimal-permission Manifest V3 architecture:

1. **Hotkey & Popup Region-of-Interest (ROI) Marquee Capture**: Pressing `Ctrl+Shift+S` (`Command+Shift+S` on macOS) or clicking a **Capture Region** button in the toolbar popup enters a crosshair marquee selection mode over the current viewport (including fullscreen views). Dragging a rectangle captures and crops that visible region, runs on-device OCR, and mounts a fixed light-DOM text layer directly over the captured region until dismissed with Close (`×`) or `Escape`.
2. **Element-Bound Paused Video Frame OCR**: Extend the existing right-click context menu mode to `<video>` elements. If the targeted video is currently playing, ClipLens automatically pauses it, extracts the raw decoded frame via direct canvas readback when origin-clean (avoiding player UI chrome) or falls back to visible-tab capture when cross-origin tainted, mounts the overlay inside the active fullscreen element when in fullscreen (top layer), and automatically dismisses the overlay when playback resumes or seeks.
3. **Overlay Select All Button**: Add a non-selectable **Select All** button alongside the Close (`×`) button on active overlays (both element-bound and ROI marquee) that creates a native DOM selection spanning all detected text lines in reading order, firing `selectionchange` so users can immediately press `Ctrl/Cmd+C` or invoke TransMatrix without altering the clipboard automatically.

## User Stories

1. As a browser user, I want to press `Ctrl+Shift+S` (`Command+Shift+S` on macOS) on any webpage to enter ROI marquee capture mode, so that I can scan arbitrary screen regions without touching the right-click menu.
2. As a browser user, I want the `Ctrl+Shift+S` shortcut to be registered as a standard Chrome extension command, so that I can customize or rebind it at `chrome://extensions/shortcuts` and so it avoids colliding with the browser's `Ctrl+S` Save Page shortcut.
3. As a privacy-conscious user, I want hotkey and popup region capture to rely on the temporary `activeTab` user gesture rather than adding broad `<all_urls>` host permissions, so that ClipLens maintains its minimal permission footprint.
4. As a browser user, I want a **Capture Region** button inside the ClipLens toolbar popup, so that I can start ROI marquee capture with the mouse even if I forget the keyboard shortcut.
5. As a browser user clicking **Capture Region** in the toolbar popup, I want the popup to close automatically before the marquee scrim appears, so that the popup does not obscure the page region I want to capture.
6. As a browser user in ROI marquee capture mode, I want to see a dimmed viewport scrim with a crosshair cursor, a brief instruction hint, and a live cutout rectangle as I drag, so that I can frame the exact region I want OCR'd.
7. As a browser user in ROI marquee capture mode, I want pressing `Escape`, right-clicking, or pressing `Ctrl+Shift+S` again to cancel capture cleanly without running OCR, so that I can back out effortlessly.
8. As a browser user who accidentally clicks or drags a tiny rectangle (smaller than 8×8 CSS pixels) in ROI marquee mode, I want ClipLens to cancel cleanly instead of sending a degenerate crop to the OCR engine, so that accidental clicks do not produce confusing error notices.
9. As a browser user completing a marquee drag, I want the dimmed scrim and selection border to be hidden and repainted away before the tab screenshot is captured, so that scrim tinting or borders never degrade OCR accuracy.
10. As a browser user on a high-DPI display, I want ROI marquee capture to scale the dragged CSS rectangle by `devicePixelRatio`, so that the cropped pixels sent to OCR remain sharp and the resulting text layer aligns pixel-accurately with the dragged box.
11. As a browser user who completes an ROI marquee capture, I want the resulting transparent light-DOM text layer to stay mounted at the captured viewport rectangle until I click Close (`×`) or press `Escape`, so that outside clicks (such as interacting with TransMatrix) never dismiss my selection.
12. As a browser user watching a fullscreen video or presentation, I want ROI marquee capture to mount inside the active fullscreen top layer, so that I can drag-select regions without leaving fullscreen mode.
13. As a browser user who starts a new ROI marquee capture while an existing ClipLens overlay is open, I want the previous overlay to be torn down cleanly, so that the single-active-overlay invariant is preserved.
14. As a browser user on a tab that was already open before ClipLens was installed or reloaded, I want pressing `Ctrl+Shift+S` or clicking **Capture Region** to inject the content script on demand via `activeTab`, so that capture works immediately without reloading the tab.
15. As a browser user watching a video, I want to right-click a `<video>` element and choose "Select Text with ClipLens", so that I can extract selectable text from the video frame using the same familiar workflow as images.
16. As a browser user on video sites that place transparent overlay containers on top of `<video>` elements, I want ClipLens's `contextmenu` hit-testing to pierce covering elements and still locate the underlying `<video>`, so that video OCR works on real-world web players.
17. As a browser user who right-clicks a `<video>` that is still playing and triggers ClipLens, I want ClipLens to automatically pause the video and scan that paused frame, so that I do not get blocked by a manual pause step.
18. As a browser user scanning a video that has not yet decoded a frame (`readyState < HAVE_CURRENT_DATA` or zero intrinsic video dimensions), I want ClipLens to show a brief, clear error notice instead of crashing or running OCR on a blank canvas.
19. As a browser user scanning an origin-clean paused `<video>`, I want ClipLens to extract the raw video frame directly via canvas draw at full intrinsic `videoWidth × videoHeight`, so that player controls, scrubbers, and HTML subtitles do not pollute OCR results.
20. As a browser user scanning a cross-origin paused `<video>` whose canvas is tainted, I want ClipLens to fall back automatically to visible-tab capture cropped to the video's rendered content box (respecting `object-fit` and `object-position`), so that cross-origin videos still work without dead-end security errors.
21. As a browser user scanning a DRM-protected video (Encrypted Media Extensions / `mediaKeys`), I want ClipLens to detect protected playback when pixel readback fails and show a clear notice explaining that DRM-protected video frames cannot be read, so that I do not mistake DRM blocking for "No text detected".
22. As a browser user scanning a paused fullscreen `<video>`, I want the element-bound text overlay to mount inside the active fullscreen element (top layer) and track `fullscreenchange`, so that the overlay is visible above the fullscreen video rather than hidden behind it.
23. As a browser user with an active overlay on a paused `<video>`, I want resuming playback (`play`), scrubbing (`seeking`), or clearing the video source (`emptied`) to automatically dismiss the overlay and invalidate any in-flight OCR request, so that stale text from an old frame never lingers over moving video.
24. As a browser user viewing an active overlay with detected text (in either element-bound or ROI marquee mode), I want a **Select All** button next to the Close (`×`) button, so that I can highlight all recognized text in one click.
25. As a browser user clicking **Select All**, I want the selection to span only the recognized OCR text lines in reading order and exclude overlay chrome labels, so that copying or translating produces clean text without button artifacts.
26. As a browser user clicking **Select All**, I want the button to guard `mousedown` so it never collapses the selection or triggers underlying host page click/navigation handlers, so that selection remains intact after clicking.
27. As a user of TransMatrix, I want clicking **Select All** on ClipLens to populate the native light-DOM `Selection` and fire `selectionchange` without modifying my clipboard, so that TransMatrix's floating trigger appears automatically while my existing clipboard stays untouched until I choose to copy.
28. As a browser user viewing a loading, empty, or error overlay state, I want the **Select All** button to be hidden until at least one line of text is detected, so that the overlay never shows a non-functional control.

## Implementation Decisions

### Extension Manifest & Command Architecture
- **Manifest Commands**: Declare a named extension command bound by default to `Ctrl+Shift+S` (`Command+Shift+S` on macOS) in the extension manifest so invoking it counts as a trusted `activeTab` user gesture.
- **Context Menu Extension**: Expand the existing context menu registration from image-only to `contexts: ['image', 'video']` under the same menu item.
- **Background Orchestration**:
  - Handle the extension command in the background service worker by messaging the active tab's top frame to toggle/start ROI marquee capture, falling back to on-demand content script injection via `activeTab` + `scripting` when the content script is not yet loaded.
  - Add a popup-to-background message that triggers the exact same ROI capture flow for the active tab, with the popup closing itself immediately after dispatching so it is out of view before capture.
  - Reuse the existing visible-tab capture and offscreen OCR pipeline for ROI captures by accepting a viewport-space ROI crop mapping from the content script, cropping the DPR-scaled region in the offscreen worker, and returning OCR coordinates mapped back to the ROI's CSS dimensions.

### ROI Marquee Capture Module
- **Marquee Controller**: Introduce a dedicated, lightweight light-DOM marquee overlay module responsible for:
  - Mounting a full-viewport dimmed scrim with crosshair cursor, concise instruction pill, and live selection rectangle cutout inside `document.fullscreenElement ?? document.body`.
  - Enforcing single-session exclusivity: opening a marquee dismisses any active OCR overlay; pressing `Ctrl+Shift+S` again, pressing `Escape`, or right-clicking cancels the marquee cleanly.
  - Ignoring drags smaller than 8×8 CSS pixels (cancelling cleanly without starting OCR).
  - Hiding the scrim and waiting two animation frames before signaling the background service worker to capture the visible tab, ensuring zero scrim tint or border artifacts in the captured image.
- **ROI Overlay Mode**: Extend the overlay controller to support two session anchors:
  - **Element-bound session**: anchored to an `HTMLImageElement` or `HTMLVideoElement` with `ResizeObserver`, `MutationObserver`, scroll/resize geometry sync, and (for video) playback-event invalidation.
  - **Viewport-ROI session**: anchored to a fixed viewport rectangle (`Rect`), rendering the same light-DOM text layer, loading/notice states, **Select All**, and Close (`×`) controls, and staying open until explicitly dismissed via Close (`×`), `Escape`, or replacement by a new session.

### Replaced-Element Acquisition & Paused Video Support
- **Replaced-Element Adapter**: Generalize the acquisition and geometry metrics layer from `HTMLImageElement` to a unified replaced-element target (`HTMLImageElement | HTMLVideoElement`):
  - Read intrinsic dimensions from `naturalWidth`/`naturalHeight` for images and `videoWidth`/`videoHeight` for videos.
  - Default `<video>` elements to `object-fit: contain` when computed `object-fit` is absent or unspecified, while respecting explicit CSS `object-fit` and `object-position`.
  - Extend `contextmenu` target resolution to inspect `composedPath()`, `target`, and `document.elementsFromPoint()` for both `HTMLImageElement` and `HTMLVideoElement`.
- **Video Pre-Capture & Acquisition**:
  - When element-bound analysis starts on an `HTMLVideoElement`, automatically call `video.pause()` if `!video.paused`.
  - Gate acquisition on `video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0`; surface a brief error notice otherwise.
  - **Path A (Direct Video Frame Read)**: Draw the `<video>` directly to an offscreen canvas at `videoWidth × videoHeight` and read a PNG data URL. Do not attempt to re-fetch the video stream URL on `SecurityError`.
  - **Path B (Tainted Fallback & EME Handling)**: On `SecurityError` from a tainted canvas, check for `Boolean(video.mediaKeys)`. If EME/DRM is active, surface a clear notice that DRM-protected video frames cannot be scanned; otherwise fall back to visible-tab capture cropped to the video's rendered content box.
- **Top-Layer Mounting & Playback Invalidation**:
  - Mount the overlay root inside `document.fullscreenElement ?? document.body` and listen to `fullscreenchange` so entering or exiting fullscreen re-mounts or cleanly dismisses the overlay without stranding it behind the top layer.
  - Attach `play`, `seeking`, and `emptied` listeners to a targeted `<video>` after pausing so any subsequent playback or seek immediately dismisses the overlay and invalidates in-flight requests.

### Overlay Chrome & Select All Button
- **Chrome Separation**: Place the **Select All** button and Close (`×`) button inside a non-selectable corner controls container that is a sibling of (never inside) the text layer container.
- **Visibility & Styling**: Render **Select All** only when the overlay state is `ready` and at least one line span is mounted; keep it hidden during `loading`, `empty`, and `error` states.
- **Programmatic Selection Contract**:
  - Guard `mousedown` on the **Select All** button with `preventDefault()` and `stopPropagation()` so clicking never clears selection or bubbles to host handlers.
  - On click, locate the first and last non-empty `Text` nodes across the reading-order line spans and call `window.getSelection().setBaseAndExtent(firstNode, 0, lastNode, lastNode.data.length)`.
  - Rely on the browser's native `selectionchange` event (already observed by TransMatrix) without writing to the clipboard.

### Lifecycle State Machine Updates
- Extend the pure overlay lifecycle model to represent ROI marquee selection state (`selecting-region`), video target metadata (playing vs. paused, EME/DRM notice), playback-driven dismissal (`VIDEO_PLAYBACK_CHANGED`), and `SELECT_ALL_TEXT` transitions while preserving the monotonic `requestId` guard and single-active-overlay invariant.

## Testing Decisions

### What Makes a Good Test
- Verify external, observable behavior at high-level boundaries (DOM state, native `window.getSelection()` ranges, `selectionchange` dispatch, pixel-aligned bounding boxes, and lifecycle state transitions) rather than internal helper functions or private fields.
- Keep unit tests deterministic and fast without mocking DOM selection or OCR inference at the E2E seam.

### Testing Seams
1. **Primary Seam — Built Extension E2E (Real Chromium + Playwright)**
   - Reuse ClipLens's highest-level built-extension verification seam in an isolated Chromium instance to verify:
     - Triggering ROI marquee capture (via command / popup button), cancelling with `Escape` and sub-threshold drags, dragging a region over non-`<img>` text (e.g., `<canvas>` or styled box), verifying scrim removal before capture, and selecting recognized text in the mounted ROI overlay.
     - Right-clicking a playing `<video>` fixture, confirming auto-pause, Path A direct frame OCR, overlay alignment, and automatic dismissal when `video.play()` or seeking occurs.
     - Fullscreen `<video>` top-layer mounting and visibility.
     - Clicking **Select All**, asserting `window.getSelection().toString()` contains all recognized lines in reading order with no chrome text, and verifying TransMatrix side-by-side detects the `selectionchange` event and opens its floating trigger without dismissing ClipLens.
2. **Secondary Seam — Pure Lifecycle, Geometry & Selection Core (Vitest)**
   - Extend the existing Vitest suite (lifecycle reducer, geometry/crop mapper, and DOM selection/overlay unit tests) to cover:
     - ROI marquee lifecycle transitions (start, cancel, tiny-drag abort, replace existing overlay, stale `requestId` rejection) and video playback invalidation (`play`, `seeking`, `emptied`, DRM notice).
     - Replaced-element metric extraction and viewport crop mapping for `<video>` (`videoWidth`/`videoHeight`, default `object-fit: contain`) and arbitrary ROI viewport rectangles with DPR scaling.
     - Programmatic Select All range construction across multiple `.cliplens-line` spans, verifying chrome isolation and `selectionchange` emission.

### Prior Art
- Follows ClipLens's existing Vitest unit tests (pure lifecycle reducer and `object-fit` geometry tests) and the isolated Chromium Playwright extension verification workflow established across ClipLens and TransMatrix.

## Out of Scope

- Automatically copying text to the clipboard when clicking **Select All** (or adding a separate "Copy All" button).
- Auto-scanning videos passively on every `pause` event without user invocation.
- Bypassing DRM/EME hardware protection to read encrypted video frames.
- Anchoring ROI marquee overlays to page scroll offsets or pinning a frozen screenshot backdrop behind the ROI overlay.
- Multi-region or simultaneous active overlays on the same page.
- Broad `<all_urls>` host permissions or cloud OCR backends.

## Further Notes

- **Why `Ctrl+Shift+S` instead of `Ctrl+S`**: `Ctrl+S` is reserved by browsers for "Save Page As" and widely claimed by web editors. Using `Ctrl+Shift+S` (`Command+Shift+S` on macOS) through Manifest V3 `commands` avoids browser collisions, remains user-rebindable at `chrome://extensions/shortcuts`, and grants the `activeTab` user gesture required for `chrome.tabs.captureVisibleTab`.
- **TransMatrix Interop via `selectionchange`**: TransMatrix's content script listens to `document` `selectionchange` in the capture phase and reads `window.getSelection()` in the light DOM. Setting a native `Selection` across ClipLens's `.cliplens-line` spans via `setBaseAndExtent` triggers TransMatrix without any coupling or custom events.
- **Fullscreen Top-Layer Constraint**: Elements in `document.body` cannot stack above `document.fullscreenElement` regardless of `z-index`. Mounting both the marquee scrim and the OCR overlay inside `document.fullscreenElement ?? document.body` ensures full compatibility with fullscreen video players.
