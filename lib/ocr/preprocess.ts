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
const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);

function sampleBilinearRgb(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  out: [number, number, number],
): void {
  const cx = clamp(x, 0, w - 1), cy = clamp(y, 0, h - 1);
  const x0 = Math.floor(cx), y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const wx = cx - x0, wy = cy - y0;
  const w00 = (1 - wx) * (1 - wy), w10 = wx * (1 - wy), w01 = (1 - wx) * wy, w11 = wx * wy;
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
  for (let c = 0; c < 3; c++) {
    out[c] =
      (rgba[i00 + c] ?? 0) * w00 +
      (rgba[i10 + c] ?? 0) * w10 +
      (rgba[i01 + c] ?? 0) * w01 +
      (rgba[i11 + c] ?? 0) * w11;
  }
}

export function preprocessDetection(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxSideLen = 960,
): DetectionPreprocessResult {
  if (width <= 0 || height <= 0) throw new Error(`Invalid image dimensions: ${width}x${height}`);
  const limit = Math.max(32, maxSideLen);
  const scale = Math.max(width, height) > limit ? limit / Math.max(width, height) : 1;
  const resizedWidth = Math.max(32, Math.round((width * scale) / 32) * 32);
  const resizedHeight = Math.max(32, Math.round((height * scale) / 32) * 32);
  const plane = resizedWidth * resizedHeight;
  const tensor = new Float32Array(3 * plane);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let oy = 0; oy < resizedHeight; oy++) {
    const sy = ((oy + 0.5) * height) / resizedHeight - 0.5;
    for (let ox = 0; ox < resizedWidth; ox++) {
      sampleBilinearRgb(rgba, width, height, ((ox + 0.5) * width) / resizedWidth - 0.5, sy, rgb);
      const idx = oy * resizedWidth + ox;
      tensor[idx] = (rgb[2] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
      tensor[plane + idx] = (rgb[1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
      tensor[2 * plane + idx] = (rgb[0] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
    }
  }
  return {
    tensor,
    dims: [1, 3, resizedHeight, resizedWidth],
    ratioX: resizedWidth / width,
    ratioY: resizedHeight / height,
    resizedWidth,
    resizedHeight,
  };
}

export function cropAndPreprocessRecognition(
  rgba: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  quad: Quad,
  recHeight = 48,
): RecognitionPreprocessResult {
  if (imgWidth <= 0 || imgHeight <= 0) throw new Error(`Invalid image dimensions: ${imgWidth}x${imgHeight}`);
  const [tl, tr, br, bl] = quad;
  const cropW = Math.max(1, Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), Math.hypot(br[0] - bl[0], br[1] - bl[1]));
  const cropH = Math.max(1, Math.hypot(bl[0] - tl[0], bl[1] - tl[1]), Math.hypot(br[0] - tr[0], br[1] - tr[1]));
  const isVertical = cropH / cropW >= 1.5;

  const [p0, p1, p2, p3]: Quad = isVertical ? [tr, br, bl, tl] : [tl, tr, br, bl];
  const targetH = Math.max(8, Math.round(recHeight));
  const targetW = clamp(Math.round(((isVertical ? cropH : cropW) / (isVertical ? cropW : cropH)) * targetH), 8, 2048);

  const [x0, y0] = p0, [x1, y1] = p1, [x2, y2] = p2, [x3, y3] = p3;
  const dx1 = x1 - x2, dy1 = y1 - y2, dx2 = x3 - x2, dy2 = y3 - y2;
  const sx0 = x0 - x1 + x2 - x3, sy0 = y0 - y1 + y2 - y3;
  const denom = dx1 * dy2 - dx2 * dy1;
  const proj = Math.abs(denom) > 1e-9;
  const g = proj ? (sx0 * dy2 - sy0 * dx2) / denom : 0;
  const h = proj ? (dx1 * sy0 - dy1 * sx0) / denom : 0;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;

  const plane = targetW * targetH;
  const tensor = new Float32Array(3 * plane);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let oy = 0; oy < targetH; oy++) {
    const v = (oy + 0.5) / targetH;
    for (let ox = 0; ox < targetW; ox++) {
      const u = (ox + 0.5) / targetW;
      let sx: number, sy: number;
      if (proj) {
        const w = g * u + h * v + 1;
        sx = (a * u + b * v + x0) / w;
        sy = (d * u + e * v + y0) / w;
      } else {
        sx = (1 - v) * ((1 - u) * x0 + u * x1) + v * ((1 - u) * x3 + u * x2);
        sy = (1 - v) * ((1 - u) * y0 + u * y1) + v * ((1 - u) * y3 + u * y2);
      }
      sampleBilinearRgb(rgba, imgWidth, imgHeight, sx, sy, rgb);
      const idx = oy * targetW + ox;
      tensor[idx] = rgb[2] / 127.5 - 1;
      tensor[plane + idx] = rgb[1] / 127.5 - 1;
      tensor[2 * plane + idx] = rgb[0] / 127.5 - 1;
    }
  }
  return { tensor, dims: [1, 3, targetH, targetW], isVertical };
}
