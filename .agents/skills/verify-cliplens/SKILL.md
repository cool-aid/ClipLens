---
name: verify-cliplens
description: "Verify the ClipLens Chrome MV3 extension end to end in an isolated Chromium instance — driving element-bound image OCR, paused video frame OCR, Ctrl+Shift+S / popup ROI marquee capture, light-DOM text selection, Select All, toolbar popup status, and side-by-side TransMatrix interop. Use whenever you need to prove UI or extension behavior against the real built extension."
---

# Verify ClipLens

ClipLens is a Chrome Manifest V3 extension built with WXT and vanilla TypeScript (`.output/chrome-mv3/`). Its primary user surfaces are:

1. **Extension Popup** (`chrome-extension://<id>/popup.html`) — engine backend (`Standby` → `WebGPU`/`WASM`), recognition pack, 7 optional OCR language pack install/remove controls (Korean, European Latin, Cyrillic, Arabic, Devanagari, Thai, Greek), UI language picker (10 locales), and (per [spec-roi-video-select-all.md](../../../../docs/spec-roi-video-select-all.md)) the **Capture Region** button.
2. **Light-DOM OCR Overlay** (`#cliplens-overlay-root` on any webpage or inside `document.fullscreenElement`) — transparent reading-order `.cliplens-line` spans for native `window.getSelection()` drag-selection, Close (`×`) button, **Select All** button, and loading/empty/error status notices.
3. **ROI Marquee Capture Scrim** (`#cliplens-marquee-root`) — full-viewport crosshair selection scrim triggered by `Ctrl+Shift+S` (`Command+Shift+S` on macOS) or the popup **Capture Region** button.
4. **Background Service Worker & Offscreen OCR Engine** (`background.js`, `offscreen.html`) — context menu (`Select Text with ClipLens`), `chrome.commands` handler, `chrome.tabs.captureVisibleTab` Path B / ROI cropping, and on-device `onnxruntime-web` PP-OCRv4/v5 inference.

All commands below use the bundled executable helper:

```bash
CTRL=.agents/skills/verify-cliplens/scripts/control-cliplens
```

Read [`features/README.md`](./features/README.md) before driving a feature. The feature map is the maintained source of user journeys, entry points, and gotchas.

## Launch

Build (if needed) and start an isolated verification instance with a unique `--run-id`:

```bash
RUN_ID="run-$(date +%s)"
$CTRL launch --run-id "$RUN_ID" --rebuild
```

What `launch` does from a clean slate:
- Runs `npm run build` (when `--rebuild` is passed or `.output/chrome-mv3/manifest.json` is missing).
- Starts a disposable local HTTP server (`fixture-server.mjs`) on an ephemeral `127.0.0.1` port serving `/health` and `/fixture.html` (crisp same-origin `<img>` cards, a `<canvas>` ROI target, a live canvas-streamed `<video>` element, and an outside click area).
- Launches Playwright's bundled `Google Chrome for Testing` (`--headless=new` by default; pass `--headed` to view the window) with a disposable `--user-data-dir=/tmp/cliplens-verify-$RUN_ID/profile`, `--remote-debugging-port=0`, `--disable-features=DisableLoadExtensionCommandLineSwitch` (required for `--load-extension` on Chromium 137+), and `--load-extension=.output/chrome-mv3`. Pass `--with-transmatrix <path-to-transmatrix/.output/chrome-mv3>` to load TransMatrix side-by-side for interop verification.
- **Ready condition:** exits `0` only after Chromium writes `DevToolsActivePort`, the ClipLens MV3 `background.js` service worker registers in CDP `/json/list` with manifest `short_name` or `name` matching `ClipLens`, and the fixture server responds `200 OK` on `/health`.
- Prints JSON with `extensionId`, `popupUrl`, `fixtureUrl`, `evidenceDir` (default `/tmp/cliplens-verify-evidence/$RUN_ID`), `chromePid`, and `serverPid`.

**Isolation:** Each `--run-id` gets its own `--user-data-dir`, ephemeral CDP port, ephemeral HTTP port, and state file (`/tmp/cliplens-verify-$RUN_ID/state.json`). Concurrent runs do not collide and never touch the user's real Chrome profile.

**Teardown:** Always run `$CTRL cleanup --run-id "$RUN_ID"` when finished (including after failed runs).

## Doctor

Run this read-only check before driving or whenever anything looks off:

```bash
$CTRL doctor --run-id "$RUN_ID"
```

Checks performed (read-only):
- Recorded `chromePid` and `serverPid` are alive.
- CDP `/json/version` responds on this run's port.
- ClipLens service worker (`chrome-extension://<id>/background.js`) is active.
- On-disk `.output/chrome-mv3/manifest.json` SHA-256 matches the launched build (flags stale builds).
- Fixture server `/health` returns `200 OK`.

Exits `0` only when every check passes. Do not drive an instance that fails `doctor` or was not started by your run.

## Drive

`control-cliplens` drives both the popup (`--target popup`) and the fixture page + light-DOM overlay (`--target fixture`) over CDP:

- **Open pages:**
  - `$CTRL open popup --run-id "$RUN_ID"`
  - `$CTRL open fixture --run-id "$RUN_ID"`
- **Trigger element-bound OCR (image or video):**
  - `$CTRL trigger-element --selector "#fixture-img-en" --run-id "$RUN_ID"`
  - `$CTRL trigger-element --selector "#fixture-video" --run-id "$RUN_ID"`
- **Trigger ROI marquee capture:**
  - Hotkey: `$CTRL trigger-command --run-id "$RUN_ID"`
  - Popup button: `$CTRL click --target popup --role button --name "Capture Region" --run-id "$RUN_ID"`
  - Drag region: `$CTRL drag-marquee --selector "#fixture-canvas-roi" --run-id "$RUN_ID"`
- **Wait for overlay states:**
  - `$CTRL wait-for --target fixture --state ready --timeout 30000 --run-id "$RUN_ID"`
  - `$CTRL wait-for --target fixture --absent "#cliplens-overlay-root" --run-id "$RUN_ID"`
- **Interact with overlay & video:**
  - Drag-select OCR text: `$CTRL select-text --selector "#cliplens-overlay-root .cliplens-line" --run-id "$RUN_ID"`
  - Click Select All: `$CTRL click --target fixture --role button --name "Select all" --run-id "$RUN_ID"`
  - Click Close: `$CTRL click --target fixture --role button --name "Close ClipLens overlay" --run-id "$RUN_ID"`
  - Press Escape: `$CTRL press --target fixture --key Escape --run-id "$RUN_ID"`
  - Control video: `$CTRL video --action play|pause|seek|fullscreen|exit-fullscreen --selector "#fixture-video" --run-id "$RUN_ID"`
- **Inspect state & capture evidence:**
  - `$CTRL selection --run-id "$RUN_ID"`
  - `$CTRL snapshot --target popup|fixture --out <file.json> --run-id "$RUN_ID"`
  - `$CTRL screenshot --target popup|fixture --out <file.png> --run-id "$RUN_ID"`

See [`features/README.md`](./features/README.md) for complete step-by-step recipes per feature.

## Evidence

Store all proof artifacts under the run's evidence directory (`/tmp/cliplens-verify-evidence/$RUN_ID/<feature-id>/`, or the custom `--evidence-dir` passed to `launch`).

Proof standards:
- **Real user path:** Drive real mouse drags, clicks, key presses, and real on-device ONNX inference through the loaded MV3 extension. Never inject fake OCR results or mutate overlay DOM directly.
- **Action + resulting state:** Capture both the trigger/action output and the resulting DOM snapshot (`.json`) + PNG screenshot (`.png`) showing the recognized text layer and selection state.
- **Side effects:** Verify `window.getSelection().toString()` via `$CTRL selection`, verify video `paused` / `fullscreenElementId` via `$CTRL snapshot`, and verify TransMatrix floating trigger presence when running side-by-side.
- **Headless caveats:** Headless Chromium does not open OS native context menus, and ClipLens injects `overlay-runtime.js` on demand via `activeTab` (no `<all_urls>` host permission). `trigger-element` therefore ensures `overlay-runtime.js` is loaded on the fixture tab via the real `capture-region` keyboard command (`Command+Shift+S` / `Ctrl+Shift+S` + `Escape`) if needed, then dispatches a real `contextmenu` event on the target element and triggers the background `CLIPLENS_START_ANALYSIS` message path (with `mediaType`). For `chrome.commands` (`Ctrl+Shift+S`), verify in `--headed` mode if headless CDP swallows OS-level extension command chords on your OS.

## Cleanup

Tear down the exact processes and disposable profile created by this run:

```bash
$CTRL cleanup --run-id "$RUN_ID"
```

- Sends `SIGTERM` (escalating to `SIGKILL` after 4s) **only** to `chromePid` and `serverPid` recorded in `/tmp/cliplens-verify-$RUN_ID/state.json`. Never kills Chromium or Node by process name.
- Removes `/tmp/cliplens-verify-$RUN_ID` (profile, state, server logs).
- **Preserves evidence:** `/tmp/cliplens-verify-evidence/$RUN_ID` is never deleted by `cleanup`. Confirm your proof files still exist after cleanup.

## Helpers

Both helpers are executable and live in `.agents/skills/verify-cliplens/scripts/`:

- **`scripts/control-cliplens`** — Main Node 22+ CLI (`launch`, `doctor`, `open`, `trigger-element`, `trigger-command`, `drag-marquee`, `select-text`, `click`, `press`, `video`, `wait-for`, `selection`, `snapshot`, `screenshot`, `cleanup`). Zero external npm dependencies. Override the browser binary with `CLIPLENS_CHROME_BIN` if Playwright's Chromium cache is not present.
- **`scripts/fixture-server.mjs`** — Spawned automatically by `control-cliplens launch`; serves `/health` and `/fixture.html` with deterministic `<img>`, `<canvas>`, and `<video>` fixtures.
