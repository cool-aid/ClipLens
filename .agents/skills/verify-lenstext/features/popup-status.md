# Popup status

Displays live on-device OCR engine status (`Idle`, `Loading`, `Ready`, `Error`), active execution backend (`WebGPU` or `WASM`), optional Korean pack controls, and the **Capture Region** button for launching ROI marquee capture.

## Sub-features

- `popup-idle-status`: On a fresh profile before any OCR run, popup displays `Idle` status and `Standby` backend.
- `popup-ready-after-ocr`: After running OCR on a fixture image, popup displays `Ready` status and `WebGPU` or `WASM` backend.
- `popup-capture-region-btn`: Clicking **Capture Region** closes the popup and opens `#lenstext-marquee-root` on the active tab (per [spec-roi-video-select-all.md](../../../../docs/spec-roi-video-select-all.md)).

## How to get to it (user POV)

1. Click the LensText toolbar icon in Chrome.
2. Inspect the status badge, backend row, and recognition script row.
3. Click **Capture Region** to start ROI marquee capture on the active tab.

## Driving it with control-lenstext

Preconditions: Launched instance passes `$CTRL doctor --run-id "$RUN_ID"`.

- Open popup and capture initial state:
  ```bash
  $CTRL open popup --run-id "$RUN_ID"
  $CTRL snapshot --target popup --out "$EVIDENCE/popup-status/initial.json" --run-id "$RUN_ID"
  $CTRL screenshot --target popup --out "$EVIDENCE/popup-status/initial.png" --run-id "$RUN_ID"
  ```
  Observable result: Status badge shows `Idle`, engine shows `Standby`, and model shows `EN · ZH · JA`.

- Click **Capture Region** (once implemented per spec):
  ```bash
  $CTRL click --target popup --role button --name "Capture Region" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --selector "#lenstext-marquee-root" --timeout 5000 --run-id "$RUN_ID"
  ```
  Observable result: `#lenstext-marquee-root` mounts on the fixture tab.

## Gotchas

- Opening `popup.html` as a regular tab via CDP does not automatically close the tab on `window.close()` in all headless configurations; verify that `#lenstext-marquee-root` appears on `--target fixture`.
- `popup-capture-region-btn` is specified in `docs/spec-roi-video-select-all.md`; until implemented, clicking `"Capture Region"` will fail with element-not-found.
