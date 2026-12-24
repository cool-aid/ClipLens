# ROI marquee capture

Lets users press `Ctrl+Shift+S` (`Command+Shift+S` on macOS) or click **Capture Region** in the toolbar popup to drag a rectangle over any visible part of the viewport (such as `<canvas>`, CSS backgrounds, or sub-regions of screenshots), run on-device OCR on the DPR-cropped region, and interact with a fixed light-DOM text overlay.

## Sub-features

- `roi-hotkey-entry`: Pressing `Ctrl+Shift+S` (`Command+Shift+S` on macOS) mounts `#cliplens-marquee-root` over the viewport.
- `roi-cancel-escape`: Pressing `Escape` (or `Ctrl+Shift+S` again) removes `#cliplens-marquee-root` without starting OCR.
- `roi-cancel-tiny-drag`: Clicking or dragging a rectangle smaller than 8×8 CSS pixels cancels cleanly without mounting an error overlay.
- `roi-canvas-capture`: Dragging over `#fixture-canvas-roi` hides the scrim before `captureVisibleTab`, runs OCR on the cropped pixels, and mounts `#cliplens-overlay-root[data-cliplens-state="ready"]` recognizing `"ROI CAPTURE TARGET"` and `"CANVAS REGION 2026"`.
- `roi-fixed-persist`: Clicking `#outside-area` keeps the ROI overlay mounted until Close (`×`) or `Escape`.

## How to get to it (user POV)

1. Press `Ctrl+Shift+S` (`Command+Shift+S` on macOS) or open the ClipLens toolbar popup and click **Capture Region**.
2. Drag a rectangle over any text on screen (e.g., a `<canvas>` or video frame) and release.
3. Drag-select or click **Select All** on the mounted text layer, then dismiss with Close (`×`) or `Escape`.

## Driving it with control-cliplens

Preconditions: Launched instance passes `$CTRL doctor --run-id "$RUN_ID"` and `$CTRL open fixture --run-id "$RUN_ID"` succeeded.

- Enter ROI marquee mode and verify `Escape` cancellation:
  ```bash
  $CTRL trigger-command --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --selector "#cliplens-marquee-root" --timeout 5000 --run-id "$RUN_ID"
  $CTRL press --target fixture --key Escape --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --absent "#cliplens-marquee-root" --run-id "$RUN_ID"
  ```
  Observable result: `#cliplens-marquee-root` mounts on command and unmounts cleanly on `Escape` with no `#cliplens-overlay-root` created.

- Verify sub-8×8px drag cancels cleanly:
  ```bash
  $CTRL trigger-command --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --selector "#cliplens-marquee-root" --timeout 5000 --run-id "$RUN_ID"
  $CTRL drag-marquee --x1 200 --y1 200 --x2 203 --y2 203 --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --absent "#cliplens-marquee-root" --run-id "$RUN_ID"
  ```
  Observable result: Marquee closes cleanly with no OCR request or error notice.

- Capture `#fixture-canvas-roi` and verify recognized light-DOM text:
  ```bash
  $CTRL trigger-command --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --selector "#cliplens-marquee-root" --timeout 5000 --run-id "$RUN_ID"
  $CTRL drag-marquee --selector "#fixture-canvas-roi" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --state ready --timeout 30000 --run-id "$RUN_ID"
  $CTRL snapshot --target fixture --out "$EVIDENCE/roi-marquee-capture/canvas-ready.json" --run-id "$RUN_ID"
  $CTRL screenshot --target fixture --out "$EVIDENCE/roi-marquee-capture/canvas-ready.png" --run-id "$RUN_ID"
  ```
  Observable result: `marqueePresent` is `false`, `overlay.state` is `"ready"`, and `overlay.lines` contain `"ROI CAPTURE TARGET"` and `"CANVAS REGION 2026"`.

- Verify `roi-fixed-persist` and dismissal:
  ```bash
  $CTRL click --target fixture --selector "#outside-area" --run-id "$RUN_ID"
  $CTRL snapshot --target fixture --run-id "$RUN_ID"
  $CTRL press --target fixture --key Escape --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --absent "#cliplens-overlay-root" --run-id "$RUN_ID"
  ```
  Observable result: `overlay.state` stays `"ready"` after the outside click and the overlay is removed on `Escape`.

## Gotchas

- `chrome.commands` shortcuts (`Ctrl+Shift+S` / `Command+Shift+S`) are handled by Chromium's browser-level accelerator layer; headless CDP `Input.dispatchKeyEvent` may not trigger browser-level extension commands on every OS. If `trigger-command` does not fire `chrome.commands.onCommand` in headless mode, re-run with `--headed` or test the popup **Capture Region** entry point and report the headless command precondition explicitly.
- The popup **Capture Region** route cannot grant `activeTab` when `popup.html` is opened as a regular tab over CDP; only the hotkey route (`trigger-command`) proves the full capture. The ROI overlay also dismisses on relevant page scroll, `popstate`/`hashchange`, and `fullscreenchange`, and the marquee also cancels on right-click and exiting fullscreen (`fullscreenchange` when `document.fullscreenElement` becomes `null`; entering fullscreen re-hosts the marquee).
- `trigger-command` works headless on macOS (`Command+Shift+S`).
