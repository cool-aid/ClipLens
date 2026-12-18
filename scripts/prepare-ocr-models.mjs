#!/usr/bin/env node
/**
 * Downloads and stages PP-OCRv5 mobile ONNX models (text detection +
 * multilingual CJK/Latin recognition) and character dictionary into
 * `public/models/` for 100% offline on-device inference in LensText.
 *
 * Upstream models: PaddlePaddle PP-OCRv5 (Apache 2.0), ONNX conversions
 * distributed by RapidAI/RapidOCR v3.10.0.
 *
 * Usage:
 *   node scripts/prepare-ocr-models.mjs          # idempotent (skips valid files)
 *   node scripts/prepare-ocr-models.mjs --force  # re-download all files
 */

import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const MODELS_OUT_DIR = path.join(repoRoot, 'public', 'models');

const FORCE = process.argv.includes('--force') || process.argv.includes('-f');

const MODEL_ASSETS = [
  {
    name: 'PP-OCRv5 Mobile Detection',
    filename: 'det.onnx',
    kind: 'onnx',
    url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx',
    sha256: '4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae',
    minBytes: 1_000_000,
  },
  {
    name: 'PP-OCRv5 Mobile Recognition (Multilingual CJK + Latin)',
    filename: 'rec.onnx',
    kind: 'onnx',
    url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile.onnx',
    sha256: '5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5',
    minBytes: 5_000_000,
  },
  {
    name: 'PP-OCRv5 Character Dictionary',
    filename: 'dict.txt',
    kind: 'dict',
    url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile/ppocrv5_dict.txt',
    sha256: 'd1979e9f794c464c0d2e0b70a7fe14dd978e9dc644c0e71f14158cdf8342af1b',
    minBytes: 50_000,
  },
];

function computeSha256(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function looksLikeHtml(buf) {
  const head = buf.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<?xml') ||
    head.includes('<head>') ||
    head.includes('<body>')
  );
}

function validateFile(filePath, asset) {
  if (!existsSync(filePath)) {
    return { ok: false, reason: 'file does not exist' };
  }

  const size = statSync(filePath).size;
  if (size < asset.minBytes) {
    return { ok: false, reason: `file too small (${size} bytes < ${asset.minBytes})` };
  }

  const data = readFileSync(filePath);
  if (looksLikeHtml(data)) {
    return { ok: false, reason: 'file appears to be an HTML error page instead of model data' };
  }

  if (asset.kind === 'onnx') {
    // ONNX ModelProto is a protobuf binary; field 1 (ir_version, varint) starts with 0x08.
    if (data[0] !== 0x08) {
      return {
        ok: false,
        reason: `unexpected ONNX header byte 0x${data[0].toString(16)} (expected 0x08)`,
      };
    }
  } else if (asset.kind === 'dict') {
    const text = data.toString('utf8');
    const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
    if (lines.length < 1000) {
      return {
        ok: false,
        reason: `dictionary has too few character lines (${lines.length})`,
      };
    }
    const avgLen = lines.reduce((sum, line) => sum + [...line].length, 0) / lines.length;
    if (avgLen > 4) {
      return {
        ok: false,
        reason: `dictionary lines look malformed (avg length ${avgLen.toFixed(2)} chars)`,
      };
    }
  }

  if (asset.sha256) {
    const actualSha256 = computeSha256(filePath);
    if (actualSha256 !== asset.sha256) {
      return {
        ok: false,
        reason: `SHA-256 mismatch (expected ${asset.sha256}, got ${actualSha256})`,
      };
    }
  }

  return { ok: true, size };
}

async function downloadAsset(asset, destPath) {
  const tmpPath = `${destPath}.tmp`;
  rmSync(tmpPath, { force: true });

  console.log(`[download] ${asset.name} -> public/models/${asset.filename}`);
  console.log(`           ${asset.url}`);

  const response = await fetch(asset.url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'LensText-Model-Prep/0.1.0' },
  });

  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status} ${response.statusText} while fetching ${asset.url}`);
  }

  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(tmpPath));
    const check = validateFile(tmpPath, asset);
    if (!check.ok) {
      throw new Error(`Validation failed for ${asset.filename}: ${check.reason}`);
    }
    renameSync(tmpPath, destPath);
    return check.size;
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

async function main() {
  mkdirSync(MODELS_OUT_DIR, { recursive: true });

  let totalBytes = 0;
  for (const asset of MODEL_ASSETS) {
    const destPath = path.join(MODELS_OUT_DIR, asset.filename);

    if (!FORCE) {
      const existing = validateFile(destPath, asset);
      if (existing.ok) {
        totalBytes += existing.size;
        console.log(
          `[skip] public/models/${asset.filename} already valid (${(existing.size / (1024 * 1024)).toFixed(2)} MB)`,
        );
        continue;
      }
    }

    const size = await downloadAsset(asset, destPath);
    totalBytes += size;
    console.log(
      `[ok]   public/models/${asset.filename} (${(size / (1024 * 1024)).toFixed(2)} MB)`,
    );
  }

  console.log(
    `OCR model assets ready in public/models/ (${(totalBytes / (1024 * 1024)).toFixed(2)} MB total).`,
  );
}

main().catch((err) => {
  console.error(`Error preparing OCR models: ${err.message}`);
  process.exit(1);
});
