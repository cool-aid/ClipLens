# ClipLens

English | [简体中文](README.zh-CN.md)

**ClipLens** is a standalone, privacy-first Chrome Manifest V3 extension that adds an on-demand Live Text overlay to webpage images, paused video frames, and screen regions. Right-click an image or video and choose **Select Text with ClipLens**—or press `Alt+Shift+X` (`Option+Shift+X` on macOS) / click **Capture Region** in the popup—to run 100% on-device OCR (WebGPU with automatic WASM fallback) inside an offscreen document and mount a transparent, selectable text layer in the page's light DOM.

Because the text layer lives directly in the light DOM (rather than inside a Shadow Root), native drag-selection, standard copy shortcuts (`Ctrl/Cmd+C`), and other selection-based browser extensions work seamlessly alongside ClipLens without any special integration.

## Demo

https://github.com/user-attachments/assets/18a0cdbb-f17c-45e5-967a-f1e8fc1601e4

## Install

### Chrome Web Store (Recommended)

Install directly from the [Chrome Web Store](https://chromewebstore.google.com/detail/cliplens/eainlaeccbdcdpnblbopmchflbmpmejh) (works on Google Chrome and Microsoft Edge).

### GitHub Releases (Manual)

For ready-to-use builds, download the latest stable version from [GitHub Releases](https://github.com/cool-aid/ClipLens/releases):

1. Download the `ClipLens-v*.zip` asset from the latest release and unzip it.
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge) and enable **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (which contains `manifest.json`).

## Features

- **Minimal permissions**: Uses only `activeTab`, `contextMenus`, `offscreen`, `scripting`, and `storage`—no `<all_urls>` host permission.
- **Images, paused videos, and screen regions**: Scan `<img>` elements and paused `<video>` frames from the right-click menu, or drag a marquee over any visible region with `Alt+Shift+X` (`Option+Shift+X` on macOS) or the popup's **Capture Region** button.
- **CORS-safe image acquisition**: Reads same-origin, CORS-enabled, `blob:`, and `data:` images at full natural resolution, and falls back to `chrome.tabs.captureVisibleTab` (DPR- and viewport-aware crop) when cross-origin restrictions block direct access.
- **100% on-device & offline OCR**: Runs PP-OCRv5 mobile detection + multilingual recognition (English/Latin, Simplified & Traditional Chinese, Japanese) via `onnxruntime-web/webgpu` (WebGPU with automatic WASM fallback) using locally bundled runtime binaries and models. Optional multi-script language packs (**Korean**, **European (Latin)**, **Cyrillic**, **Arabic**, **Devanagari**, **Thai**, and **Greek**) can be downloaded on demand from the popup, cached offline, and auto-detected automatically.
- **Layout & geometry aware**: Handles `object-fit` (`fill`, `contain`, `cover`, `none`, `scale-down`), `object-position`, rotated text quads, vertical CJK (`writing-mode: vertical-rl`), RTL text decoding (preserving embedded LTR runs for Arabic), multi-column reading order, and live resync via `ResizeObserver` and scroll/resize tracking.
- **Minimal UI**: Single active overlay per page, subtle loading indicator, **Select All** and floating Close (`×`) buttons, `Escape` dismissal (never closes on outside clicks), and a toolbar popup with engine status, a scrollable optional language pack manager, and a UI language picker (10 locales).

## Setup & Build

### Prerequisites

- Node.js 20+ and npm
- Google Chrome, Microsoft Edge (or other Chromium-based browsers) with Manifest V3 support

### 1. Install dependencies

```bash
npm install
```

### 2. Stage ONNX Runtime Web binaries and OCR models

Runtime binaries (`public/ort/`) and OCR model weights (`public/models/`) are gitignored so the repository stays lightweight while production builds remain 100% self-contained.

```bash
# Stage both ONNX Runtime Web assets and PP-OCRv5 models
npm run prepare:assets
```

You can also run each step independently:

```bash
# Copy WebGPU (JSEP) + WASM binaries from node_modules/onnxruntime-web/dist -> public/ort/
npm run prepare:ort

# Download and verify PP-OCRv5 mobile ONNX models + dictionary -> public/models/
npm run prepare:models

# Force re-download of all OCR model files
node scripts/prepare-ocr-models.mjs --force
```

### 3. Build & load in Chrome

```bash
npm run build
```

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.
3. Navigate to any webpage, right-click an image or video and choose **Select Text with ClipLens**—or press `Alt+Shift+X` (`Option+Shift+X` on macOS) to capture a screen region.

### Development & Testing

```bash
npm run dev        # Start WXT development server
npm run typecheck  # Run TypeScript type checking
npm run test       # Run Vitest unit tests
```

## Bundled Runtime & Model Assets

### ONNX Runtime Web (`public/ort/`)

Staged by `scripts/prepare-ort-assets.mjs` from `node_modules/onnxruntime-web/dist`:

| File | Purpose |
|------|---------|
| `ort-wasm-simd-threaded.asyncify.mjs` | Asyncify JS glue |
| `ort-wasm-simd-threaded.asyncify.wasm` | Asyncify WASM runtime |
| `ort-wasm-simd-threaded.jsep.mjs` | WebGPU (JSEP) JS glue |
| `ort-wasm-simd-threaded.jsep.wasm` | WebGPU (JSEP) WASM runtime |
| `ort-wasm-simd-threaded.jspi.mjs` | JSPI JS glue |
| `ort-wasm-simd-threaded.jspi.wasm` | JSPI WASM runtime |
| `ort-wasm-simd-threaded.mjs` | WASM fallback JS glue |
| `ort-wasm-simd-threaded.wasm` | WASM fallback runtime |

### PP-OCRv5 Mobile ONNX Models (`public/models/`)

Staged and SHA-256 verified by `scripts/prepare-ocr-models.mjs` from the official **RapidAI/RapidOCR `v3.10.0`** ONNX release of **PaddlePaddle PP-OCRv5**:

| Local Path | Upstream Model | Size | SHA-256 |
|------------|----------------|------|---------|
| `public/models/det.onnx` | `ch_PP-OCRv5_det_mobile.onnx` ([ModelScope](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx)) | 4.60 MB | `4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae` |
| `public/models/rec.onnx` | `ch_PP-OCRv5_rec_mobile.onnx` ([ModelScope](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile.onnx)) | 15.86 MB | `5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5` |
| `public/models/dict.txt` | `ppocrv5_dict.txt` ([ModelScope](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile/ppocrv5_dict.txt)) | 72 KB (18,383 chars) | `d1979e9f794c464c0d2e0b70a7fe14dd978e9dc644c0e71f14158cdf8342af1b` |

**Model Tensor Specifications:**
- **Detection (`det.onnx`)**: Input `x` (`float32`, `[batch, 3, H, W]` dynamic, stride-32 resized) → Output `fetch_name_0` (`float32`, probability map).
- **Recognition (`rec.onnx`)**: Input `x` (`float32`, `[batch, 3, 48, W]` dynamic width) → Output `fetch_name_0` (`float32`, `[batch, timesteps, 18385]` CTC logits: index `0` = blank, indices `1..18383` = `dict.txt` lines, index `18384` = space character).
- **Script coverage**: `ch_PP-OCRv5_rec_mobile` natively recognizes Simplified Chinese, Traditional Chinese, English/Latin, and Japanese (Kanji, Hiragana, Katakana) in a single pass. Additional scripts are available as optional on-demand language packs in the toolbar popup (downloaded once over HTTPS, stored offline in IndexedDB, and auto-detected during OCR).

### Optional On-Demand Language Packs

Managed from the toolbar popup and fetched from [`monkt/paddleocr-onnx`](https://huggingface.co/monkt/paddleocr-onnx):

| Pack | Scripts / Languages | Approx. Size | Notes |
|------|---------------------|--------------|-------|
| Korean | Hangul | 12.8 MB | Auto-detected |
| European (Latin) | FR, DE, ES, IT, PT, PL… | 7.5 MB | Extended Latin diacritics |
| Cyrillic | RU, UK, BG, BE | 7.5 MB | Auto-detected |
| Arabic | AR, FA, UR | 8.6 MB | RTL decoding with embedded LTR run preservation |
| Devanagari | HI, MR, NE, SA | 8.6 MB | Auto-detected |
| Thai | Thai | 7.5 MB | Auto-detected |
| Greek | Greek | 7.4 MB | Auto-detected |

## Licensing & Attribution

- **ClipLens Source Code**: Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) — free for personal and noncommercial use; commercial use is not permitted without separate permission.
- **PaddleOCR / PP-OCRv5 Models**: Developed by the [PaddlePaddle Team](https://github.com/PaddlePaddle/PaddleOCR) and released under the **Apache License 2.0**.
- **RapidOCR ONNX Conversions**: Converted and distributed by [RapidAI/RapidOCR](https://github.com/RapidAI/RapidOCR) under the **Apache License 2.0**.
- **ONNX Runtime Web**: Developed by Microsoft ([onnxruntime](https://github.com/microsoft/onnxruntime)) and released under the **MIT License**.
