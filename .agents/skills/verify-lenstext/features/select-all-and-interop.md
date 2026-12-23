# Select All and TransMatrix interop

Adds a non-selectable **Select All** chrome button alongside Close (`×`) on ready overlays (both element-bound and ROI marquee) that creates a native reading-order `Selection` across all `.lenstext-line` spans, fires `selectionchange` for downstream tools like TransMatrix, and leaves the clipboard untouched.

## Sub-features

- `select-all-visibility`: **Select All** button is hidden during `loading`, `empty`, and `error` states, and visible when `data-lenstext-state="ready"` with `lineCount >= 1`.
- `select-all-reading-order`: Clicking **Select All** selects all `.lenstext-line` text nodes in reading order without including button labels (`×` or `Select All`).
- `select-all-transmatrix-interop`: With TransMatrix loaded side-by-side (`--with-transmatrix`), clicking **Select All** triggers TransMatrix's floating trigger via `selectionchange` without dismissing LensText.

## How to get to it (user POV)

1. Scan an image, paused video frame, or ROI region with LensText.
2. Once recognized text is ready, click the **Select All** button next to Close (`×`) at the top-right corner of the overlay.
3. Press `Ctrl/Cmd+C` to copy, or click TransMatrix's floating trigger to translate the full selection.

## Driving it with control-lenstext

Preconditions: Launched instance passes `$CTRL doctor --run-id "$RUN_ID"`. For TransMatrix interop, launch with `--with-transmatrix ../TransMatrix/.output/chrome-mv3`.

- Trigger OCR on `#fixture-img-en`, click **Select All**, and verify clean native selection:
  ```bash
  $CTRL open fixture --run-id "$RUN_ID"
  $CTRL trigger-element --selector "#fixture-img-en" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --state ready --timeout 30000 --run-id "$RUN_ID"
  $CTRL click --target fixture --role button --name "Select all" --run-id "$RUN_ID"
  $CTRL selection --run-id "$RUN_ID"
  $CTRL snapshot --target fixture --out "$EVIDENCE/select-all-and-interop/selected-all.json" --run-id "$RUN_ID"
  $CTRL screenshot --target fixture --out "$EVIDENCE/select-all-and-interop/selected-all.png" --run-id "$RUN_ID"
  ```
  Observable result: `selection.isCollapsed` is `false`, `selection.text` contains both `"LENSTEXT VERIFY"` and `"HELLO WORLD"`, and contains neither `"×"` nor `"Select All"` (the visible label is `Select All` and `aria-label` is `Select all`; `--name` matches case-insensitively against `aria-label`, `title`, and `textContent`).

- When launched with `--with-transmatrix`, confirm `transMatrixPresent: true` in the snapshot (it only checks that `<transmatrix-ui>` is mounted, not its shadow DOM) and confirm from the screenshot that TransMatrix's floating trigger appears while `overlay.state` remains `"ready"`.

## Gotchas

- Clicking **Select All** must not collapse selection on `mousedown`; if `selection.isCollapsed` is `true` after clicking, check that the button calls `event.preventDefault()` and `event.stopPropagation()` on `mousedown`.
