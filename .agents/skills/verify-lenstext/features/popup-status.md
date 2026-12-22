# Popup status

Displays the on-device OCR engine backend (`Standby` until the engine initializes, then `WebGPU` or `WASM`), the recognition script pack, optional Korean pack controls (`Install` / `Remove`), the interface language picker, and the **Capture Region** button for launching ROI marquee capture.

## Sub-features

- `popup-idle-status`: On a fresh profile before any OCR run, the `Engine` row shows `Standby` and `Recognition` shows `EN · ZH · JA`. The popup has no separate `Idle`/`Loading`/`Ready`/`Error` badge; failures appear in `#error-box` (`role="alert"`).
- `popup-ready-after-ocr`: After running OCR on a fixture image, the `Engine` row shows `WebGPU` or `WASM`. Status is fetched once when the popup loads, so close and re-open (`$CTRL open popup`) after OCR.
- `popup-capture-region-btn`: Clicking **Capture Region** closes the popup and opens `#lenstext-marquee-root` on the active tab (per [spec-roi-video-select-all.md](../../../../docs/spec-roi-video-select-all.md)).

## How to get to it (user POV)

1. Click the LensText toolbar icon in Chrome.
2. Inspect the `Engine` (backend) row and `Recognition` (script pack) row.
3. Click **Capture Region** to start ROI marquee capture on the active tab.

## Driving it with control-lenstext

Preconditions: Launched instance passes `$CTRL doctor --run-id "$RUN_ID"`.

- Open popup and capture initial state:
  ```bash
  $CTRL open popup --run-id "$RUN_ID"
  $CTRL snapshot --target popup --out "$EVIDENCE/popup-status/initial.json" --run-id "$RUN_ID"
  $CTRL screenshot --target popup --out "$EVIDENCE/popup-status/initial.png" --run-id "$RUN_ID"
  ```
  Observable result: `wait-for --target popup --text "Standby"` and `--text "EN · ZH · JA"` succeed (`snapshot --target popup` lists only buttons, so use `wait-for` plus the screenshot for these two rows).

- Click **Capture Region** (marquee entry only; see Gotchas for why capture itself needs the hotkey route):
  ```bash
  $CTRL click --target popup --role button --name "Capture Region" --run-id "$RUN_ID"
  $CTRL wait-for --target fixture --selector "#lenstext-marquee-root" --timeout 5000 --run-id "$RUN_ID"
  ```
  Observable result: `#lenstext-marquee-root` mounts on the fixture tab.

## Gotchas

- Opening `popup.html` as a regular tab via CDP does not automatically close the tab on `window.close()` in all headless configurations; verify that `#lenstext-marquee-root` appears on `--target fixture`.
- Driving **Capture Region** from a popup opened as a tab mounts the marquee, but a following drag fails OCR with `Either the '<all_urls>' or 'activeTab' permission is required.` because `activeTab` is only granted by a real toolbar/command gesture. Use `trigger-command` (see `roi-marquee-capture.md`) to prove the full capture path.
- Backend text appears only after the offscreen engine has initialized; re-open the popup after an OCR run to see `WebGPU` or `WASM`.
