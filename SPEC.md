# LensText — On-Demand Live Text Overlay Chrome Extension

## Problem Statement

Text embedded inside webpage images—such as screenshots, infographics, manga panels, Japanese/Chinese/Korean graphics, diagrams, and social media posts—cannot be selected, copied, or passed to selection-based browser extensions like TransMatrix. Users are forced to manually retype text, take screenshots for external OCR tools, or upload private webpage images to cloud services. Meanwhile, browser cross-origin security restrictions cause naive canvas-based extraction to fail with tainted-canvas errors, and Shadow DOM overlays break standard `window.getSelection().getRangeAt(0)` workflows that third-party extensions rely on.

## Solution

**LensText** is a standalone, privacy-first Chrome Manifest V3 extension that adds an on-demand Live Text / Image Analysis Overlay to any webpage image via a right-click context menu item. When triggered on an image, LensText acquires the image bytes in a CORS-safe manner without requiring broad `<all_urls>` host permissions, runs fully on-device two-stage scene text spotting (text detection + text recognition) with layout analysis and reading-order sorting via WebGPU (with automatic WASM fallback) inside an offscreen document, and mounts a dismissible, transparent text layer directly in the page's light DOM. The text layer maps normalized bounding boxes through the image's rendered CSS box (respecting `object-fit` and `object-position`) and stays synchronized via `ResizeObserver` and viewport/scroll tracking, enabling native drag-selection, copy, and seamless interoperability with third-party selection-based extensions such as TransMatrix.

## User Stories

1. As a browser user, I want to right-click any `<img>` element on a webpage and choose a "Select Text with LensText" context menu option, so that I can extract and select text from that image on demand without cluttering pages I am not analyzing.
2. As a browser user, I want LensText to accurately track the exact `<img>` element I right-clicked—even when multiple images share the same URL or are inside `<picture>`/`srcset` containers—so that the overlay mounts over the exact image I intended.
3. As a privacy-conscious user, I want LensText to require minimal Chrome permissions (`activeTab`, `contextMenus`, `offscreen`) with no broad `<all_urls>` host permission, so that the extension does not have blanket access to all sites I visit.
4. As a browser user, I want LensText to extract same-origin, CORS-enabled, `blob:`, and `data:` images at their full natural resolution, so that OCR accuracy is maximized even when an image is scaled down on the page.
5. As a browser user, I want LensText to automatically fall back to capturing and cropping the visible tab when a cross-origin image blocks direct byte fetching, so that I never hit dead-end tainted-canvas errors on third-party images.
6. As a browser user on a high-DPI (Retina) display, I want the visible-tab capture fallback to account for `devicePixelRatio` and viewport intersection, so that cropped image regions remain sharp and coordinates align accurately with the image.
7. As a browser user, I want all OCR inference to run 100% on-device using WebGPU when available and seamlessly fall back to WASM when WebGPU is unavailable, so that my images never leave my machine and inference stays fast across hardware.
8. As a browser user, I want LensText's OCR models and runtime assets bundled into the built extension so that it works completely offline on first use without waiting for external CDN downloads.
9. As a multilingual reader, I want LensText to recognize English/Latin, Chinese, Japanese, and Korean text out of the box in a single pass, so that I can select and translate mixed-script images without manually switching language packs.
10. As a browser user reading tilted labels, book covers, or angled signage, I want LensText to detect rotated text regions via 4-point quads and orient the selectable text spans to match, so that selection highlights align with angled text.
11. As a reader of Japanese or Chinese vertical layouts (such as manga, books, or posters), I want LensText to recognize vertical text columns and render them with vertical writing mode (`writing-mode: vertical-rl`) in the proper right-to-left column reading order, so that dragging vertically selects text naturally.
12. As a browser user reading multi-column screenshots or complex layouts, I want LensText to perform layout analysis and reading-order sorting across blocks and lines, so that dragging across lines or paragraphs copies coherent text in the expected reading sequence.
13. As a browser user, I want to drag-select individual characters, words, or multi-line passages directly over the image using standard browser text selection and copy them with Ctrl/Cmd+C, so that image text behaves just like native webpage text.
14. As a user of TransMatrix and other selection-based extensions, I want LensText's transparent text layer to be mounted in the page's light DOM (not inside a Shadow Root), so that `window.getSelection().getRangeAt(0)` and `range.getBoundingClientRect()` work seamlessly without any tight coupling or special integration code.
15. As a user of TransMatrix, I want LensText's overlay z-index to sit cleanly below TransMatrix's maximum z-index layer and never dismiss on outside clicks, so that clicking TransMatrix's floating trigger or translation popup never closes the text layer or clears my selection.
16. As a browser user viewing responsive pages or images styled with `object-fit` (`contain`, `cover`, `fill`, `none`, `scale-down`) and `object-position`, I want the selectable text boxes to map accurately from natural image coordinates into the actual rendered image content box, so that text alignment stays pixel-accurate regardless of aspect ratio or cropping.
17. As a browser user who resizes the browser window, zooms, or scrolls a page while an overlay is active, I want the overlay to stay aligned with the target image via `ResizeObserver` and scroll/resize synchronization, so that text boxes never drift away from the image pixels.
18. As a browser user viewing images inside flexbox/grid layouts, React/Vue apps, or `<a>` link wrappers, I want the overlay mounted as a `position: fixed` portal on `document.body` without mutating the image's parent DOM, so that host page styling and frameworks are never broken and dragging over a linked image does not accidentally navigate away.
19. As a browser user, I want to see a subtle loading indicator over the image while on-device OCR is running, so that I know analysis is in progress.
20. As a browser user, I want to see a brief, clear status notice if no text is detected in the image or if capture/inference fails, so that I understand why no selectable text appeared.
21. As a browser user, I want a minimalist floating Close (`×`) button on the active overlay and support for pressing `Escape` to dismiss it, so that I can return to normal image interaction immediately without UI clutter.
22. As a browser user, I want triggering LensText on a new image to automatically replace any previously active overlay on the same page, so that only one image overlay is active at a time.
23. As a browser user, I want the overlay to automatically clean up if the underlying `<img>` element is removed from the DOM (for example during SPA navigation or carousel updates), so that orphaned overlays are never left floating on the page.
24. As a browser user, I want to click the LensText toolbar icon to see a minimal status popup displaying the active inference backend (WebGPU or WASM), model load status, and a concise usage tip, so that I can verify the extension is ready and know how to trigger it.
25. As a developer maintaining LensText, I want automated setup scripts that download and stage the ONNX Runtime Web assets and PP-OCRv4/v5 ONNX models into gitignored build assets, so that the git repository stays lightweight while production builds are 100% self-contained.

## Implementation Decisions

### Project & Build Architecture
- **Extension Name & Workspace**: **LensText**, implemented as a standalone Chrome Manifest V3 extension in the `LensText` workspace directory.
- **Tooling Stack**: WXT + TypeScript + Vitest + `onnxruntime-web` (`onnxruntime-web/webgpu`), mirroring TransMatrix's extension build conventions. The light-DOM overlay and minimal status popup use lightweight vanilla TypeScript/DOM with zero UI framework overhead on host pages.
- **Asset Preparation**: Two build-time preparation scripts (mirroring TransMatrix's `prepare:ort` pattern) stage:
  1. `onnxruntime-web` WASM/JSEP runtime binaries into extension public assets.
  2. PP-OCRv4/v5 ONNX detection and multilingual recognition models plus character dictionary into gitignored public assets bundled into the built extension for 100% offline runtime execution.
- **Permissions**: Manifest V3 permissions are strictly minimal: `activeTab`, `contextMenus`, and `offscreen`, with **no** `<all_urls>` `host_permissions`. A lightweight content script registers a passive `contextmenu` listener to track the right-clicked `<img>` element and remains inert until triggered.

### Core Modules & Interfaces
1. **Image Target Tracker & Acquisition (Content Script + Background Service Worker)**
   - On `contextmenu`, the content script records a weak/current reference to the right-clicked `<img>` element (resolving composed/hit-tested targets if needed) and captures its `currentSrc`, `naturalWidth`, `naturalHeight`, rendered bounding rect, and computed `object-fit` / `object-position`.
   - On context menu click (`contexts: ["image"]`), the background service worker requests image acquisition for the tracked `<img>`:
     - **Path A (Direct Full-Resolution Read)**: For `data:`, `blob:`, same-origin, or CORS-allowed images, the content script fetches or decodes the image bytes directly at full `naturalWidth × naturalHeight`.
     - **Path B (CORS-Safe `captureVisibleTab` Fallback)**: When cross-origin restrictions block direct byte access, the background service worker invokes `chrome.tabs.captureVisibleTab` (enabled by `activeTab`), computes the intersection of the image's rendered content box with the viewport scaled by `devicePixelRatio`, and passes the viewport screenshot + crop geometry to the offscreen document. Coordinates returned from Path B are normalized back into the image's natural coordinate space before returning to the content script.
2. **Offscreen OCR Inference Engine (`onnxruntime-web` + PP-OCRv4/v5)**
   - Managed by the background service worker via `chrome.offscreen.createDocument` (reused across requests; reports live status for the popup).
   - Uses `onnxruntime-web/webgpu` directly, attempting `executionProviders: ['webgpu', 'wasm']` and recording the resolved active backend (`webgpu` or `wasm`) plus model load state (`idle`, `loading`, `ready`, `error`).
   - **Stage 1 — Text Detection (DBNet)**: Preprocesses the image (aspect-preserving resize to stride-32 multiple + normalization), runs the detection ONNX model, thresholds the probability map, extracts connected components / polygons, unclips boxes, and yields 4-point quads with confidence scores.
   - **Stage 2 — Orientation & Text Recognition (SVTR/CRNN + CTC)**: Crops each detected quad via perspective warp / bilinear sampling, handles vertical CJK aspect ratios (`height / width` threshold + rotation into recognizer orientation when needed), runs the multilingual CJK + Latin recognition ONNX model, and performs CTC greedy decoding with per-character timestep alignment.
   - **Stage 3 — Normalization, Layout Analysis & Reading Order**:
     - Normalizes all coordinates into natural image pixel coordinates (`[0..naturalWidth]`, `[0..naturalHeight]`).
     - Produces a structured OCR result containing `blocks` → `lines` → derived `words` (splitting space-delimited runs using CTC character timestep spans while keeping CJK runs contiguous), each with axis-aligned `bbox`, 4-point `quad`, rotation `angle`, `orientation` (`horizontal` | `vertical`), `text`, and `confidence`.
     - Groups lines into layout blocks and sorts them in reading order (top-to-bottom, left-to-right for horizontal blocks; right-to-left columns, top-to-bottom for vertical CJK blocks).
3. **Coordinate & `object-fit` Geometry Mapper (Pure Module)**
   - Computes the exact rendered content rectangle inside an `<img>`'s CSS border/content box given `naturalWidth`, `naturalHeight`, `clientRect`, `object-fit` (`fill`, `contain`, `cover`, `none`, `scale-down`), and `object-position`.
   - Maps each normalized OCR line quad from natural image space to viewport CSS coordinates, including clipping bounds when `object-fit: cover` or `none` crops parts of the image, and computes the CSS `left`, `top`, `width`, `height`, `font-size`, `transform` (`rotate(...)` + `scaleX(...)` / `scaleY(...)`), and `writing-mode` (`vertical-rl` for vertical CJK).
4. **Light-DOM Transparent Overlay Controller (Content Script)**
   - Enforces a **single active overlay per page**; triggering on a new image cleanly tears down any previous overlay and its observers.
   - Mounts a `position: fixed` portal container directly on `document.body` in the **light DOM** (explicitly **not** a Shadow Root) with `z-index: 2147483640` (safely below TransMatrix's `2147483647`).
   - Renders each normalized OCR line as a transparent (`color: transparent`, `user-select: text`), inline-fitted `<span>` in reading order (with clean line/block separators so native copy produces natural spacing/newlines) and resets inherited host-page typography/box styles via tightly scoped, high-specificity class rules to prevent host CSS leakage.
   - Prevents accidental anchor navigation or image drag-ghosts while preserving standard pointer/mouse selection events so `window.getSelection().getRangeAt(0)` and third-party `mouseup` / `selectionchange` listeners (including TransMatrix) fire normally.
   - Synchronizes overlay geometry continuously via `ResizeObserver` on the target `<img>`, passive capture-phase `scroll` and `resize` listeners (throttled via `requestAnimationFrame`), and a `MutationObserver` that auto-dismisses the overlay if the `<img>` is disconnected from the DOM.
   - Provides minimalist controls only: a subtle loading indicator during inference, a brief non-blocking notice on empty/error states, a floating Close (`×`) button at the overlay corner, and `Escape` key dismissal. Explicitly does **not** dismiss on outside clicks so third-party popups like TransMatrix remain usable.
5. **Minimal Status Popup**
   - Toolbar action popup queries the background service worker for live offscreen engine status and displays:
     - Active execution backend (`WebGPU` / `WASM` / `Not initialized yet`).
     - Model load state (`Ready`, `Loading`, `Idle`, or error message).
     - A concise one-line usage tip ("Right-click any image → Select Text with LensText").

## Testing Decisions

### What Makes a Good Test
- Tests verify **external, observable behavior** at high-level boundaries rather than internal helper functions or private state.
- Avoid mocking browser selection, DOM geometry, or ONNX inference at the E2E seam; instead, assert on real rendered DOM state, real `window.getSelection().getRangeAt(0)` ranges, and real OCR output on deterministic fixture images.

### Testing Seams
1. **Primary Seam — Built Extension E2E (Real Chromium + Playwright)**
   - Highest-level seam covering the complete user-facing flow in an isolated Chromium instance loading the real built LensText extension:
     - Context-menu activation on same-origin, `data:`/`blob:`, and cross-origin (CORS-blocked `captureVisibleTab` fallback) fixture images.
     - Real on-device ONNX inference producing selectable text for English/Latin, CJK (horizontal and vertical), and rotated text fixture images.
     - Verification of `object-fit` (`contain`, `cover`, `fill`) alignment and dynamic `ResizeObserver` resync when the image resizes.
     - Verification of native mouse drag-selection yielding valid `window.getSelection().getRangeAt(0)` text and bounding rects in the light DOM.
     - Verification of single-overlay replacement, `Escape` / Close (`×`) dismissal, DOM-removal auto-cleanup, and minimal status popup output.
     - **TransMatrix Interop Verification**: loads both built LensText and built TransMatrix side-by-side in Chromium, triggers LensText on an image, drags a selection over the transparent light-DOM text layer, and confirms TransMatrix detects the selection and renders its floating trigger on top without LensText dismissing.
2. **Secondary Seam — Pure OCR Post-Processing & Geometry Core (Vitest)**
   - Fast, deterministic unit tests requiring no browser or ONNX model weights, exercising two clean module boundaries:
     - **OCR Post-Processing & Layout Seam**: given synthetic detector probability maps and recognizer CTC logits, asserts normalized `lines` and derived `words` bboxes, quad angle extraction, vertical CJK detection, and multi-column/vertical reading-order sorting.
     - **Coordinate & `object-fit` Mapping Seam**: given natural image dimensions, CSS boxes, all `object-fit` / `object-position` combinations, DPR scaling, and viewport crop rects, asserts exact mapped CSS coordinates, clipping bounds, and transforms.

### Prior Art
- Mirrors TransMatrix's existing Vitest unit-test suite (pure pipeline, content, background, and popup tests) and TransMatrix's isolated Chromium Playwright E2E verification workflow for real built Chrome MV3 extensions.

## Out of Scope

- Cloud or remote OCR APIs (all inference is strictly on-device).
- Broad `<all_urls>` `host_permissions` in the manifest.
- Simultaneous active overlays on multiple images on the same page.
- Click-outside dismissal (intentionally omitted to preserve third-party selection popup workflows).
- Extra overlay toolbar features such as "Copy All" buttons, bounding-box highlight toggles, or inline editing/translation UI.
- Popup settings UI (e.g., manual backend switcher or debug toggles).
- Non-`<img>` visual targets such as CSS `background-image`, `<canvas>`, `<video>`, or inline `<svg>` elements.
- Tight coupling or custom messaging protocols with TransMatrix (interop must work purely via standard light-DOM selection APIs).
- Chrome Web Store packaging, icons/marketing assets, and store submission workflows.

## Further Notes

- **TransMatrix Layering Synergy**: TransMatrix renders its floating trigger and translation window at `z-index: 2147483647`. Pinning LensText's light-DOM portal at `z-index: 2147483640` guarantees TransMatrix UI always stacks cleanly above LensText without any explicit integration.
- **Why Light DOM Matters**: Chrome's `window.getSelection().getRangeAt(0)` collapses or fails to expose inner text ranges cleanly across Shadow DOM boundaries for third-party extensions listening on `window` `mouseup` and `document` `selectionchange`. Keeping the text layer in the light DOM ensures universal compatibility with TransMatrix and any other selection-based extension.
- **Model Attribution & Licensing**: PP-OCRv4/v5 models are released under Apache 2.0 by PaddlePaddle; the setup script and repository README should document exact upstream model sources, checksums, and Apache 2.0 attribution.
