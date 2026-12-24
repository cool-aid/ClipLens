# Privacy Policy for ClipLens

**Last updated:** December 22, 2026

**ClipLens** is a privacy-first browser extension that adds an on-demand Live Text overlay to webpage images, paused video frames, and user-selected screen regions using on-device optical character recognition (OCR).

## 1. Data Collection

ClipLens does **not** collect, sell, transmit, or store personal data on any developer-operated server. It contains no analytics, telemetry, tracking scripts, or advertisements.

## 2. How Webpage Content Is Processed

When you explicitly trigger ClipLens (via the context menu, toolbar popup, or keyboard shortcut):

- **Images and paused video frames** are read locally or captured via the browser's `activeTab` / `captureVisibleTab` API.
- **Screen-region captures** crop only the visible region you select.
- All OCR inference runs **100% locally on your device** inside the extension's offscreen document using bundled ONNX Runtime Web (WebGPU/WASM) and PP-OCRv5 models.
- Captured image data and recognized text are processed strictly in memory to display the selectable overlay and are **never uploaded or transmitted** off your device.

## 3. Local Storage

ClipLens stores only minimal settings and optional offline resources on your device:

- **UI language preference** in browser extension storage (`storage` API).
- **Optional Korean OCR language pack** (when installed by you) in the extension's local `IndexedDB` (`cliplens-models`).

## 4. Optional Network Requests & Third Parties

By default, ClipLens makes **no external network requests**.

If you choose to install the optional **Korean** OCR language pack in the popup:

- ClipLens downloads only static model files (`rec.onnx` and `dict.txt`) over **HTTPS (TLS)** from Hugging Face.
- No webpage content, images, recognized text, or personal identifiers are sent with this request.
- Hugging Face's own privacy policy applies to the HTTPS download request itself.

## 5. Security

- All OCR processing is isolated locally on your device.
- The extension enforces a strict Content Security Policy (`script-src 'self' 'wasm-unsafe-eval'; object-src 'self';`) and does not execute remotely hosted code.
- Any optional model download is enforced over HTTPS (TLS).

## 6. User Controls & Data Deletion

- You can remove the optional Korean OCR model at any time by clicking **Remove** in the ClipLens popup.
- Uninstalling ClipLens removes all locally stored preferences and model files.

## 7. Changes to This Policy

Updates to this privacy policy will be reflected in this document with an updated "Last updated" date.

## 8. Contact

If you have questions about this privacy policy, please contact the developer at:

- **Issues / Repository:** [https://github.com/cool-aid/ClipLens/issues](https://github.com/cool-aid/ClipLens/issues)
