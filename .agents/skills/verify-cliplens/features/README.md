# ClipLens verification map

This directory is the maintained source for verifying the user-facing behavior of ClipLens (including the capabilities in [spec-roi-video-select-all.md](../../../../docs/spec-roi-video-select-all.md)). Read this index before driving the extension, then follow the matching feature file as the recipe.

## Baseline preconditions

- Build and launch an isolated verification instance with `.agents/skills/verify-cliplens/scripts/control-cliplens launch --run-id "$RUN_ID" --rebuild`.
- Export `CTRL=.agents/skills/verify-cliplens/scripts/control-cliplens` and `EVIDENCE=/tmp/cliplens-verify-evidence/$RUN_ID`.
- Run `$CTRL doctor --run-id "$RUN_ID"` and confirm `ok: true` with active `extension_service_worker`, matching `build_matches_launch`, and healthy `fixture_server`.
- Never drive a Chromium profile or instance that was not started by this verification run.

## Driving conventions

- Start every recipe from a clean launched profile unless its preconditions specify prior setup (such as `--with-transmatrix`).
- Prefer accessible names (`--role` + `--name`) and stable fixture IDs (`#fixture-img-en`, `#fixture-canvas-roi`, `#fixture-video`) over raw pixel coordinates.
- Treat every command in the feature recipes as literal; substitute only `$RUN_ID` and `$EVIDENCE`.
- First-run ONNX model initialization in the offscreen document can take 3–10 seconds in headless WASM mode; always pass `--timeout 30000` on the first `wait-for --state ready`.
- Run `$CTRL cleanup --run-id "$RUN_ID"` after every run (pass or fail). Cleanup never deletes `$EVIDENCE`.

## Proof and skip reporting

- Capture both the user action and the resulting state, not only the final screen.
- UI proof includes a DOM snapshot (`$CTRL snapshot --out ...`) and a PNG screenshot (`$CTRL screenshot --out ...`).
- Selection and playback proof includes `$CTRL selection` and video/overlay fields in `$CTRL snapshot`.
- If a feature or precondition is not yet implemented or unreachable in headless mode, report the exact failure or unmet precondition rather than weakening the recipe.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by four H2 sections in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with control-cliplens`, and `Gotchas`.

## Features

- [Image OCR overlay](./image-ocr-overlay.md) covers element-bound `<img>` OCR, light-DOM text selection, outside-click persistence, single-overlay replacement, and `Escape`/Close (`×`) dismissal.
- [Popup status](./popup-status.md) covers toolbar popup engine status, resolved backend (`WebGPU`/`WASM`), 7 optional OCR language pack controls, the 10-locale UI language picker, and the **Capture Region** entry point.
- [ROI marquee capture](./roi-marquee-capture.md) covers `Ctrl+Shift+S` / popup region capture, dimmed crosshair scrim, cancellation (`Escape` / sub-8×8px drag), scrim-free `captureVisibleTab` crop, and fixed ROI text overlay.
- [Paused video OCR](./paused-video-ocr.md) covers right-click `<video>` OCR, auto-pausing playing videos, Path A direct frame extraction, fullscreen top-layer mounting, and `play`/`seeking` auto-dismissal.
- [Select All and TransMatrix interop](./select-all-and-interop.md) covers the **Select All** overlay button, chrome exclusion, `selectionchange` dispatch without clipboard mutation, and side-by-side TransMatrix trigger verification.
