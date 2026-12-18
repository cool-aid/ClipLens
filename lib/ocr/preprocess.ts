import type { Point2D, Quad } from '../types';

export interface DetectionPreprocessResult {
  tensor: Float32Array;
  dims: [1, 3, number, number];
  ratioX: number;
  ratioY: number;
  resizedWidth: number;
  resizedHeight: number;
}

export interface RecognitionPreprocessResult {
  tensor: Float32Array;
  dims: [1, 3, number, number];
  isVertical: boolean;
}

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;
const MAX_REC_WIDTH = 2048;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function sampleBilinearRgb(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  out: [number, number, number],
): void {
  const cx = clamp(x, 0, width - 1);
  const cy = clamp(y, 0, height - 1);

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);

  const wx = cx - x0;
  const wy = cy - y0;
  const w00 = (1 - wx) * (1 - wy);
  const w10 = wx * (1 - wy);
  const w01 = (1 - wx) * wy;
  const w11 = wx * wy;

  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;

  out[0] =
    (rgba[i00] ?? 0) * w00 +
    (rgba[i10] ?? 0) * w10 +
    (rgba[i01] ?? 0) * w01 +
    (rgba[i11] ?? 0) * w11;
  out[1] =
    (rgba[i00 + 1] ?? 0) * w00 +
    (rgba[i10 + 1] ?? 0) * w10 +
    (rgba[i01 + 1] ?? 0) * w01 +
    (rgba[i11 + 1] ?? 0) * w11;
  out[2] =
    (rgba[i00 + 2] ?? 0) * w00 +
    (rgba[i10 + 2] ?? 0) * w10 +
    (rgba[i01 + 2] ?? 0) * w01 +
    (rgba[i11 + 2] ?? 0) * w11;
}

/**
 * Aspect-preserving resize to stride-32 multiples with ImageNet normalization
 * in NCHW (BGR) layout for PP-OCRv4/v5 DBNet text detection.
 */
export function preprocessDetection(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxSideLen = 960,
): DetectionPreprocessResult {
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid image dimensions: ${width}x${height}`);
  }

  const limit = Math.max(32, maxSideLen);
  const maxDim = Math.max(width, height);
  const scale = maxDim > limit ? limit / maxDim : 1;

  const resizedWidth = Math.max(32, Math.round((width * scale) / 32) * 32);
  const resizedHeight = Math.max(32, Math.round((height * scale) / 32) * 32);

  const ratioX = resizedWidth / width;
  const ratioY = resizedHeight / height;

  const planeSize = resizedWidth * resizedHeight;
  const tensor = new Float32Array(3 * planeSize);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let oy = 0; oy < resizedHeight; oy++) {
    const sy = ((oy + 0.5) * height) / resizedHeight - 0.5;
    const rowOffset = oy * resizedWidth;
    for (let ox = 0; ox < resizedWidth; ox++) {
      const sx = ((ox + 0.5) * width) / resizedWidth - 0.5;
      sampleBilinearRgb(rgba, width, height, sx, sy, rgb);

      const idx = rowOffset + ox;
      // PaddleOCR DBNet expects BGR channel order with ImageNet mean/std.
      tensor[idx] = (rgb[2] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
      tensor[planeSize + idx] = (rgb[1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
      tensor[2 * planeSize + idx] = (rgb[0] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
    }
  }

  return {
    tensor,
    dims: [1, 3, resizedHeight, resizedWidth],
    ratioX,
    ratioY,
    resizedWidth,
    resizedHeight,
  };
}

interface UnitSquareHomography {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  g: number;
  h: number;
  projective: boolean;
}

function computeUnitSquareHomography(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
): UnitSquareHomography {
  const [x0, y0] = p0;
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const [x3, y3] = p3;

  const dx1 = x1 - x2;
  const dy1 = y1 - y2;
  const dx2 = x3 - x2;
  const dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  const denom = dx1 * dy2 - dx2 * dy1;

  if (Math.abs(denom) > 1e-9) {
    const g = (sx * dy2 - sy * dx2) / denom;
    const h = (dx1 * sy - dy1 * sx) / denom;
    return {
      a: x1 - x0 + g * x1,
      b: x3 - x0 + h * x3,
      c: x0,
      d: y1 - y0 + g * y1,
      e: y3 - y0 + h * y3,
      f: y0,
      g,
      h,
      projective: true,
    };
  }

  return { a: 0, b: 0, c: 0, d: 0, e: 0, f: 0, g: 0, h: 0, projective: false };
}

/**
 * Crops a detected 4-point clockwise quad via perspective/bilinear sampling,
 * rotates vertical CJK boxes (height / width >= 1.5) 90° counterclockwise into
 * horizontal recognizer orientation, resizes to `recHeight` preserving aspect
 * ratio, and normalizes `(pixel / 255 - 0.5) / 0.5` in NCHW (BGR) layout.
 */
export function cropAndPreprocessRecognition(
  rgba: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  quad: Quad,
  recHeight = 48,
): RecognitionPreprocessResult {
  if (imgWidth <= 0 || imgHeight <= 0) {
    throw new Error(`Invalid image dimensions: ${imgWidth}x${imgHeight}`);
  }

  const [tl, tr, br, bl] = quad;
  const topW = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
  const botW = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
  const leftH = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  const rightH = Math.hypot(br[0] - tr[0], br[1] - tr[1]);

  const cropW = Math.max(1, Math.max(topW, botW));
  const cropH = Math.max(1, Math.max(leftH, rightH));
  const isVertical = cropH / cropW >= 1.5;

  // Rotate vertical boxes 90° counterclockwise so top-to-bottom reads left-to-right.
  const p0: Point2D = isVertical ? tr : tl;
  const p1: Point2D = isVertical ? br : tr;
  const p2: Point2D = isVertical ? bl : br;
  const p3: Point2D = isVertical ? tl : bl;

  const effectiveW = isVertical ? cropH : cropW;
  const effectiveH = isVertical ? cropW : cropH;
  const targetH = Math.max(8, Math.round(recHeight));
  const targetW = clamp(Math.round((effectiveW / effectiveH) * targetH), 8, MAX_REC_WIDTH);

  const homography = computeUnitSquareHomography(p0, p1, p2, p3);
  const planeSize = targetW * targetH;
  const tensor = new Float32Array(3 * planeSize);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let oy = 0; oy < targetH; oy++) {
    const v = (oy + 0.5) / targetH;
    const rowOffset = oy * targetW;
    for (let ox = 0; ox < targetW; ox++) {
      const u = (ox + 0.5) / targetW;

      let sx: number;
      let sy: number;
      if (homography.projective) {
        const w = homography.g * u + homography.h * v + 1;
        sx = (homography.a * u + homography.b * v + homography.c) / w;
        sy = (homography.d * u + homography.e * v + homography.f) / w;
      } else {
        const topX = (1 - u) * p0[0] + u * p1[0];
        const topY = (1 - u) * p0[1] + u * p1[1];
        const botX = (1 - u) * p3[0] + u * p2[0];
        const botY = (1 - u) * p3[1] + u * p2[1];
        sx = (1 - v) * topX + v * botX;
        sy = (1 - v) * topY + v * botY;
      }

      sampleBilinearRgb(rgba, imgWidth, imgHeight, sx, sy, rgb);

      const idx = rowOffset + ox;
      tensor[idx] = (rgb[2] / 255 - 0.5) / 0.5;
      tensor[planeSize + idx] = (rgb[1] / 255 - 0.5) / 0.5;
      tensor[2 * planeSize + idx] = (rgb[0] / 255 - 0.5) / 0.5;
    }
  }

  return {
    tensor,
    dims: [1, 3, targetH, targetW],
    isVertical,
  };
}
