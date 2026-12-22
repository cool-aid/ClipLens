# LensText

**LensText** is a standalone, privacy-first Chrome Manifest V3 extension that adds an on-demand Live Text overlay to any webpage image. Right-click an `<img>` element and choose **Select Text with LensText** to run 100% on-device OCR (WebGPU with automatic WASM fallback) inside an offscreen document and mount a transparent, selectable text layer in the page's light DOM.

Because the text layer lives in the light DOM (rather than a Shadow Root) at `z-index: 2147483640`, native drag-selection, `Ctrl/Cmd+C`, and third-party selection-based extensions such as **TransMatrix** (`z-index: 2147483647`) work seamlessly without tight coupling.

## Demo

[Watch the LensText demo video (1080p60, MP4)](https://github.com/cool-aid/LensText/releases/download/v0.1.0/LensText_Demo_1080p60.mp4)

## Install (Stable Releases)

For ready-to-use builds, download the latest stable version from [GitHub Releases](https://github.com/cool-aid/LensText/releases):

1. Download the `LensText-v*.zip` asset from the latest release and unzip it.
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (which contains `manifest.json`).

## Features

- **Minimal permissions**: Uses only `activeTab`, `contextMenus`, and `offscreen`—no `<all_urls>` host permission.
- **CORS-safe image acquisition**: Reads same-origin, CORS-enabled, `blob:`, and `data:` images at full natural resolution, and falls back to `chrome.tabs.captureVisibleTab` (DPR- and viewport-aware crop) when cross-origin restrictions block direct access.
- **100% on-device & offline OCR**: Runs PP-OCRv5 mobile detection + multilingual recognition via `onnxruntime-web/webgpu` (WebGPU with automatic WASM fallback) using locally bundled runtime binaries and models.
- **Layout & geometry aware**: Handles `object-fit` (`fill`, `contain`, `cover`, `none`, `scale-down`), `object-position`, rotated text quads, vertical CJK (`writing-mode: vertical-rl`), multi-column reading order, and live resync via `ResizeObserver` and scroll/resize tracking.
- **Minimal UI**: Single active overlay per page, subtle loading indicator, floating Close (`×`) button, `Escape` dismissal (never closes on outside clicks), and a toolbar status popup showing active backend and model load state.

## Setup & Build

### Prerequisites

- Node.js 20+ and npm
- Google Chrome (or Chromium) with Manifest V3 support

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
3. Navigate to any webpage, right-click an `<img>`, and select **Select Text with LensText**.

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
| `ort-wasm-simd-threaded.jsep.mjs` | WebGPU (JSEP) JS glue |
| `ort-wasm-simd-threaded.jsep.wasm` | WebGPU (JSEP) WASM runtime |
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
- **Script coverage**: `ch_PP-OCRv5_rec_mobile` natively recognizes Simplified Chinese, Traditional Chinese, English/Latin, and Japanese (Kanji, Hiragana, Katakana) in a single pass. (Korean Hangul is distributed by PaddleOCR as a separate model and is not included in the default single-model bundle.)

## Licensing & Attribution

- **LensText Source Code**: Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) — free for personal and noncommercial use; commercial use is not permitted without separate permission.
- **PaddleOCR / PP-OCRv5 Models**: Developed by the [PaddlePaddle Team](https://github.com/PaddlePaddle/PaddleOCR) and released under the **Apache License 2.0**.
- **RapidOCR ONNX Conversions**: Converted and distributed by [RapidAI/RapidOCR](https://github.com/RapidAI/RapidOCR) under the **Apache License 2.0**.
- **ONNX Runtime Web**: Developed by Microsoft ([onnxruntime](https://github.com/microsoft/onnxruntime)) and released under the **MIT License**.
