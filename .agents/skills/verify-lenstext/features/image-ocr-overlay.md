# Image OCR overlay

Triggers on-device OCR on a webpage `<img>` element and mounts a transparent, selectable light-DOM text layer directly over the image pixels, keeping the overlay mounted on outside clicks (the browser still collapses the text selection) and cleanly replacing or dismissing on demand.

## Sub-features

- `img-ocr-mount`: Run real on-device OCR on `#fixture-img-en` and mount `#lenstext-overlay-root[data-lenstext-state="ready"]` with `.lenstext-line` spans containing `"LENSTEXT VERIFY"` and `"HELLO WORLD"`.
- `img-drag-select`: Drag-select across `.lenstext-line` spans and verify non-empty native `window.getSelection().toString()`.
- `img-outside-click-persist`: Click `#outside-area` and confirm `#lenstext-overlay-root` remains mounted.
- `img-single-replace`: Trigger analysis on `#fixture-img-second` and confirm the prior overlay is replaced cleanly.
- `img-dismiss`: Dismiss via `Escape` or the Close (`×`) button and confirm `#lenstext-overlay-root` is removed from the DOM.

## How to get to it (user POV)

1. Right-click any `<img>` on a webpage.
2. Click **Select Text with LensText** in the browser context menu.
3. Wait for the loading pill to clear, then drag-select text directly over the image.
4. Click Close (`×`) or press `Escape` to dismiss.

## Driving it with control-lenstext

Preconditions: Launched instance passes `$CTRL doctor --run-id "$RUN_ID"` and `$CTRL open fixture --run-id "$RUN_ID"` succeeded.

- Trigger OCR on the primary image fixture:
  ```bash
  $CTRL trigger-element --selector "#fixture-img-en" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --state ready --timeout 30000 --run-id "$RUN_ID"
  ```
  Observable result: `#lenstext-overlay-root` reaches `data-lenstext-state="ready"` with `lineCount >= 2` recognizing `"LENSTEXT VERIFY"` and `"HELLO WORLD"`.

- Drag-select the recognized light-DOM text and capture proof:
  ```bash
  $CTRL select-text --selector "#lenstext-overlay-root .lenstext-line" --run-id "$RUN_ID"
  $CTRL snapshot --target fixture --out "$EVIDENCE/image-ocr-overlay/ready-selected.json" --run-id "$RUN_ID"
  $CTRL screenshot --target fixture --out "$EVIDENCE/image-ocr-overlay/ready-selected.png" --run-id "$RUN_ID"
  ```
  Observable result: `selection.isCollapsed` is `false` and `selection.text` contains the recognized fixture text.

- Verify outside click does not dismiss:
  ```bash
  $CTRL click --target fixture --selector "#outside-area" --run-id "$RUN_ID"
  $CTRL snapshot --target fixture --out "$EVIDENCE/image-ocr-overlay/after-outside-click.json" --run-id "$RUN_ID"
  ```
  Observable result: `overlay.state` remains `"ready"`.

- Verify single-overlay replacement and `Escape` dismissal:
  ```bash
  $CTRL trigger-element --selector "#fixture-img-second" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --state ready --timeout 30000 --run-id "$RUN_ID"
  $CTRL press --target fixture --key Escape --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --absent "#lenstext-overlay-root" --run-id "$RUN_ID"
  ```
  Observable result: The second image replaces the first (`"SECOND IMAGE"` / `"REPLACE TEST"`), and pressing `Escape` removes `#lenstext-overlay-root`.

## Gotchas

- Native OS context menus cannot be clicked in headless Chromium, and LensText injects `overlay-runtime.js` on demand via `activeTab` (no `<all_urls>` host permission). `trigger-element` ensures `overlay-runtime.js` is injected via the real `capture-region` shortcut if not yet present, then dispatches a real `contextmenu` event on the target element and sends `LENSTEXT_START_ANALYSIS` (with `mediaType`) from the LensText service worker.
- First OCR inference initializes the offscreen document and ONNX WASM/WebGPU session, which can take several seconds; always allow `--timeout 30000` on the first wait.
