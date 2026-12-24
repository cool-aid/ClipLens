#!/usr/bin/env node
/**
 * Copies ONNX Runtime Web WASM and JSEP (WebGPU) runtime binaries from
 * `node_modules/onnxruntime-web/dist` into `public/ort/` so ClipLens can run
 * fully offline in the Chrome MV3 offscreen document without external CDNs.
 */

import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const ORT_SRC_DIR = path.join(repoRoot, 'node_modules', 'onnxruntime-web', 'dist');
const ORT_OUT_DIR = path.join(repoRoot, 'public', 'ort');

const ORT_FILES = [
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.jspi.mjs',
  'ort-wasm-simd-threaded.jspi.wasm',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
];

function copyOrtAssets() {
  if (!existsSync(ORT_SRC_DIR)) {
    throw new Error(
      `Missing ${ORT_SRC_DIR}. Run "npm install" before preparing ONNX Runtime assets.`,
    );
  }

  rmSync(ORT_OUT_DIR, { recursive: true, force: true });
  mkdirSync(ORT_OUT_DIR, { recursive: true });

  let totalBytes = 0;
  for (const file of ORT_FILES) {
    const src = path.join(ORT_SRC_DIR, file);
    const dst = path.join(ORT_OUT_DIR, file);
    if (!existsSync(src)) {
      throw new Error(`Expected ONNX Runtime asset not found: ${src}`);
    }
    copyFileSync(src, dst);
    totalBytes += statSync(dst).size;
  }

  const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `Copied ${ORT_FILES.length} ONNX Runtime WebGPU/WASM files (${totalMb} MB) to public/ort/`,
  );
}

copyOrtAssets();
