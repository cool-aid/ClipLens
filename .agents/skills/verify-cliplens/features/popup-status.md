# Popup status

Displays the on-device OCR engine backend (`Standby` until the engine initializes, then `WebGPU` or `WASM`), the recognition script pack, 7 optional downloadable OCR language packs (`korean`, `latin`, `eslav`, `arabic`, `hindi`, `thai`, `greek`) with `Install` / `Remove` controls, the 10-locale interface language picker (`#ui-language-select`), and the **Capture Region** button for launching ROI marquee capture.

## Sub-features

- `popup-idle-status`: On a fresh profile before any OCR run, the `Engine` row shows `Standby`, `Recognition` shows `EN · ZH · JA`, and `#packs-meta` shows `3 scripts offline`. The popup has no separate `Idle`/`Loading`/`Ready`/`Error` badge; failures appear in `#error-box` (`role="alert"`).
- `popup-optional-packs`: The scrollable `#optional-pack-list` renders all 7 optional packs (`Korean`, `European (Latin)`, `Cyrillic`, `Arabic`, `Devanagari`, `Thai`, `Greek`) with size/language subtitles and `Install` / `Remove` buttons.
- `popup-ready-after-ocr`: After running OCR on a fixture image, re-opening the popup (`$CTRL open popup`, which reloads an existing popup tab) shows `WebGPU` or `WASM` in the `Engine` row.
- `popup-capture-region-btn`: Clicking **Capture Region** closes the popup and opens `#cliplens-marquee-root` on the active tab (per [spec-roi-video-select-all.md](../../../../docs/spec-roi-video-select-all.md)).

## How to get to it (user POV)

1. Click the ClipLens toolbar icon in Chrome.
2. Inspect the `Engine` (backend) row and `Recognition` (script pack) row.
3. Click **Capture Region** to start ROI marquee capture on the active tab.

## Driving it with control-cliplens

Preconditions: Launched instance passes `$CTRL doctor --run-id "$RUN_ID"`.

- Open popup and capture initial state:
  ```bash
  $CTRL open popup --run-id "$RUN_ID"
  $CTRL snapshot --target popup --out "$EVIDENCE/popup-status/initial.json" --run-id "$RUN_ID"
  $CTRL screenshot --target popup --out "$EVIDENCE/popup-status/initial.png" --run-id "$RUN_ID"
  ```
  Observable result: `popup.engine` is `"Standby"`, `popup.recognition` is `"EN · ZH · JA"`, and `popup.packs` lists all 7 optional language packs (confirming localized names such as `"Devanagari"`, `"Cyrillic"`, `"Arabic"`).

- After running OCR on the fixture tab, re-open the popup (`open popup` reloads the tab so `refreshStatus()` runs again):
  ```bash
  $CTRL open popup --run-id "$RUN_ID"
  $CTRL snapshot --target popup --out "$EVIDENCE/popup-status/after-ocr.json" --run-id "$RUN_ID"
  $CTRL screenshot --target popup --out "$EVIDENCE/popup-status/after-ocr.png" --run-id "$RUN_ID"
  ```
  Observable result: `popup.engine` is `"WebGPU"` or `"WASM"`.

## Gotchas

- Opening `popup.html` as a regular tab via CDP does not grant `activeTab` permission to the fixture tab (unlike clicking the real browser toolbar action icon). Consequently, clicking **Capture Region** from a CDP-opened popup tab cannot inject `overlay-runtime.js` on a fresh fixture tab or run `captureVisibleTab`; use `trigger-command` (see `roi-marquee-capture.md`) to prove the full ROI capture path.
- `open popup` reloads an already-open `popup.html` tab so `refreshStatus()` re-queries the offscreen engine after an OCR run.
