import type { OcrWord, Point2D, Quad, Rect, TextOrientation } from '../types';

export interface ExtractQuadsOptions {
  thresh?: number;
  boxThresh?: number;
  unclipRatio?: number;
  minSize?: number;
}

export interface DetectedQuad {
  quad: Quad;
  bbox: Rect;
  angle: number;
  confidence: number;
}

export interface CtcCharSpan {
  char: string;
  startStep: number;
  endStep: number;
  confidence: number;
}

export interface CtcDecodeResult {
  text: string;
  confidence: number;
  charSpans: CtcCharSpan[];
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function quadToBbox(quad: Quad): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of quad) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function convexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 2) return points.slice();
  const sorted = points.slice().sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2]!;
      const b = lower[lower.length - 1]!;
      if (cross(a, b, p) <= 0) {
        lower.pop();
      } else {
        break;
      }
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2) {
      const a = upper[upper.length - 2]!;
      const b = upper[upper.length - 1]!;
      if (cross(a, b, p) <= 0) {
        upper.pop();
      } else {
        break;
      }
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

interface OrientedRect {
  ux: number;
  uy: number;
  nx: number;
  ny: number;
  minU: number;
  maxU: number;
  minN: number;
  maxN: number;
  width: number;
  height: number;
}

function minAreaRect(hull: Point2D[]): OrientedRect {
  if (hull.length < 3) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of hull) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const minU = minX - 0.5;
    const maxU = maxX + 0.5;
    const minN = minY - 0.5;
    const maxN = maxY + 0.5;
    return {
      ux: 1,
      uy: 0,
      nx: 0,
      ny: 1,
      minU,
      maxU,
      minN,
      maxN,
      width: maxU - minU,
      height: maxN - minN,
    };
  }

  let bestArea = Infinity;
  let best: OrientedRect | null = null;

  for (let i = 0; i < hull.length; i++) {
    const p1 = hull[i]!;
    const p2 = hull[(i + 1) % hull.length]!;
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;

    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;

    for (const [px, py] of hull) {
      const u = px * ux + py * uy;
      const n = px * nx + py * ny;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (n < minN) minN = n;
      if (n > maxN) maxN = n;
    }

    minU -= 0.5;
    maxU += 0.5;
    minN -= 0.5;
    maxN += 0.5;

    const width = maxU - minU;
    const height = maxN - minN;
    const area = width * height;

    if (area < bestArea) {
      bestArea = area;
      best = { ux, uy, nx, ny, minU, maxU, minN, maxN, width, height };
    }
  }

  if (best) return best;

  return {
    ux: 1,
    uy: 0,
    nx: 0,
    ny: 1,
    minU: 0,
    maxU: 1,
    minN: 0,
    maxN: 1,
    width: 1,
    height: 1,
  };
}

/**
 * Ensures 4 points are ordered clockwise in screen space (y-down) and rotated
 * so the top edge `tl -> tr` points roughly rightward with angle in (-45°, 45°].
 */
function canonicalizeQuad(corners: [Point2D, Point2D, Point2D, Point2D]): {
  quad: Quad;
  angle: number;
} {
  // Compute signed area in screen space (y-down): > 0 is clockwise.
  let signedArea2 = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    signedArea2 += a[0] * b[1] - b[0] * a[1];
  }

  const ordered: [Point2D, Point2D, Point2D, Point2D] =
    signedArea2 >= 0
      ? [corners[0], corners[1], corners[2], corners[3]]
      : [corners[0], corners[3], corners[2], corners[1]];

  // Pick the edge whose direction angle lies in (-45°, 45°] as top edge (tl -> tr).
  let startIdx = 0;
  let bestAngle = 0;
  let found = false;
  let closestAbsAngle = Infinity;

  for (let i = 0; i < 4; i++) {
    const a = ordered[i]!;
    const b = ordered[(i + 1) % 4]!;
    const deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    if (deg > -45 && deg <= 45) {
      startIdx = i;
      bestAngle = deg;
      found = true;
      break;
    }
    const absDeg = Math.abs(deg);
    if (absDeg < closestAbsAngle) {
      closestAbsAngle = absDeg;
      startIdx = i;
      bestAngle = deg;
    }
  }

  if (!found && bestAngle > 45) {
    bestAngle -= 90;
  }

  const quad: Quad = [
    ordered[startIdx % 4]!,
    ordered[(startIdx + 1) % 4]!,
    ordered[(startIdx + 2) % 4]!,
    ordered[(startIdx + 3) % 4]!,
  ];

  // Normalize -0 to 0.
  const angle = Math.abs(bestAngle) < 1e-6 ? 0 : bestAngle;
  return { quad, angle };
}

/**
 * Thresholds a DBNet probability map, finds connected components, fits
 * minimum-area oriented bounding quads, unclips them, and maps them back into
 * natural image coordinates `[0..origWidth] × [0..origHeight]`.
 */
export function extractTextQuads(
  probMap: Float32Array,
  mapWidth: number,
  mapHeight: number,
  ratioX: number,
  ratioY: number,
  origWidth: number,
  origHeight: number,
  options?: ExtractQuadsOptions,
): DetectedQuad[] {
  const thresh = options?.thresh ?? 0.3;
  const boxThresh = options?.boxThresh ?? 0.5;
  const unclipRatio = options?.unclipRatio ?? 1.5;
  const minSize = options?.minSize ?? 3;

  const totalPixels = mapWidth * mapHeight;
  if (totalPixels <= 0 || probMap.length < totalPixels) {
    return [];
  }

  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const results: DetectedQuad[] = [];

  for (let startIdx = 0; startIdx < totalPixels; startIdx++) {
    if (visited[startIdx] === 1 || (probMap[startIdx] ?? 0) < thresh) {
      continue;
    }

    let head = 0;
    let tail = 0;
    queue[tail++] = startIdx;
    visited[startIdx] = 1;

    let count = 0;
    let probSum = 0;
    const boundary: Point2D[] = [];

    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % mapWidth;
      const y = (idx - x) / mapWidth;

      count++;
      probSum += probMap[idx] ?? 0;

      let isBoundary = false;

      // 4-connected neighbors
      if (x > 0) {
        const nIdx = idx - 1;
        if ((probMap[nIdx] ?? 0) >= thresh) {
          if (visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        } else {
          isBoundary = true;
        }
      } else {
        isBoundary = true;
      }

      if (x + 1 < mapWidth) {
        const nIdx = idx + 1;
        if ((probMap[nIdx] ?? 0) >= thresh) {
          if (visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        } else {
          isBoundary = true;
        }
      } else {
        isBoundary = true;
      }

      if (y > 0) {
        const nIdx = idx - mapWidth;
        if ((probMap[nIdx] ?? 0) >= thresh) {
          if (visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        } else {
          isBoundary = true;
        }
      } else {
        isBoundary = true;
      }

      if (y + 1 < mapHeight) {
        const nIdx = idx + mapWidth;
        if ((probMap[nIdx] ?? 0) >= thresh) {
          if (visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        } else {
          isBoundary = true;
        }
      } else {
        isBoundary = true;
      }

      if (isBoundary) {
        boundary.push([x, y]);
      }
    }

    if (count < minSize) continue;
    const confidence = probSum / count;
    if (confidence < boxThresh) continue;

    const hull = convexHull(boundary);
    const rect = minAreaRect(hull);
    if (Math.min(rect.width, rect.height) < minSize) continue;

    // DBNet unclip expansion: d = (area * unclipRatio) / perimeter.
    const area = rect.width * rect.height;
    const perimeter = 2 * (rect.width + rect.height);
    const expand = perimeter > 0 ? (area * unclipRatio) / perimeter : 0;

    const minU = rect.minU - expand;
    const maxU = rect.maxU + expand;
    const minN = rect.minN - expand;
    const maxN = rect.maxN + expand;

    const toNatural = (u: number, n: number): Point2D => {
      const mx = u * rect.ux + n * rect.nx;
      const my = u * rect.uy + n * rect.ny;
      return [
        clamp(mx / ratioX, 0, origWidth),
        clamp(my / ratioY, 0, origHeight),
      ];
    };

    const rawCorners: [Point2D, Point2D, Point2D, Point2D] = [
      toNatural(minU, minN),
      toNatural(maxU, minN),
      toNatural(maxU, maxN),
      toNatural(minU, maxN),
    ];

    const { quad, angle } = canonicalizeQuad(rawCorners);
    const bbox = quadToBbox(quad);
    if (bbox.width < 1 || bbox.height < 1) continue;

    results.push({ quad, bbox, angle, confidence });
  }

  return results;
}

/**
 * Performs greedy CTC decoding over `[timeSteps, numClasses]` logits or
 * probabilities (blank index = 0, collapses consecutive repeats, maps
 * `index - 1` into `dictionary`), returning per-character timestep spans.
 */
export function decodeCtcGreedy(
  logits: Float32Array,
  timeSteps: number,
  numClasses: number,
  dictionary: string[],
): CtcDecodeResult {
  if (timeSteps <= 0 || numClasses <= 1 || logits.length < timeSteps * numClasses) {
    return { text: '', confidence: 0, charSpans: [] };
  }

  const charSpans: CtcCharSpan[] = [];
  let prevIdx = -1;
  let currentConfSum = 0;
  let currentConfCount = 0;

  for (let t = 0; t < timeSteps; t++) {
    const rowOffset = t * numClasses;
    let bestIdx = 0;
    let bestVal = -Infinity;
    let minVal = Infinity;
    let rowSum = 0;

    for (let c = 0; c < numClasses; c++) {
      const v = logits[rowOffset + c] ?? -Infinity;
      if (v > bestVal) {
        bestVal = v;
        bestIdx = c;
      }
      if (v < minVal) minVal = v;
      rowSum += v;
    }

    // If row already represents probabilities in [0, 1] summing to ~1, use bestVal directly;
    // otherwise compute softmax probability for bestIdx.
    let prob: number;
    if (minVal >= -1e-4 && bestVal <= 1 + 1e-4 && Math.abs(rowSum - 1) < 0.05) {
      prob = clamp(bestVal, 0, 1);
    } else {
      let expSum = 0;
      for (let c = 0; c < numClasses; c++) {
        expSum += Math.exp((logits[rowOffset + c] ?? -Infinity) - bestVal);
      }
      prob = expSum > 0 ? 1 / expSum : 0;
    }

    if (bestIdx === 0) {
      prevIdx = 0;
      continue;
    }

    if (bestIdx === prevIdx && charSpans.length > 0) {
      const last = charSpans[charSpans.length - 1]!;
      last.endStep = t + 1;
      currentConfSum += prob;
      currentConfCount += 1;
      last.confidence = currentConfSum / currentConfCount;
      continue;
    }

    const dictIdx = bestIdx - 1;
    let char: string | undefined;
    if (dictIdx >= 0 && dictIdx < dictionary.length) {
      char = dictionary[dictIdx];
    } else if (dictIdx === dictionary.length) {
      // PP-OCRv4/v5 appends a trailing space class after the dictionary entries.
      char = ' ';
    }

    if (char !== undefined && char.length > 0) {
      charSpans.push({
        char,
        startStep: t,
        endStep: t + 1,
        confidence: prob,
      });
      currentConfSum = prob;
      currentConfCount = 1;
    }

    prevIdx = bestIdx;
  }

  const normalizedSpans = inferPunctuationSpaces(charSpans);

  let text = '';
  let confSum = 0;
  for (const span of normalizedSpans) {
    text += span.char;
    confSum += span.confidence;
  }

  return {
    text,
    confidence: normalizedSpans.length > 0 ? confSum / normalizedSpans.length : 0,
    charSpans: normalizedSpans,
  };
}

const NARROW_PUNCT_RE = /^[!?:;)\]}>(\[{</|\-]$/;
const WORD_CHAR_RE = /^[\p{L}\p{N}]$/u;

/**
 * Restores visual spaces that PaddleOCR's CTC head occasionally omits next to
 * narrow ASCII punctuation (e.g. Korean `잔 : 네이버`, `잠실) 롯데마트 !!`)
 * by inspecting blank timestep gaps between consecutive character spans.
 */
function inferPunctuationSpaces(charSpans: CtcCharSpan[]): CtcCharSpan[] {
  if (charSpans.length < 2) {
    return charSpans;
  }

  const strides: number[] = [];
  for (let i = 1; i < charSpans.length; i++) {
    const prev = charSpans[i - 1]!;
    const next = charSpans[i]!;
    if (!/^\s+$/.test(prev.char) && !/^\s+$/.test(next.char)) {
      const prevCenter = (prev.startStep + prev.endStep) * 0.5;
      const nextCenter = (next.startStep + next.endStep) * 0.5;
      strides.push(nextCenter - prevCenter);
    }
  }

  if (strides.length === 0) {
    return charSpans;
  }

  strides.sort((a, b) => a - b);
  const medianStride = strides[Math.floor(strides.length / 2)] ?? 0;
  if (medianStride < 2.5) {
    return charSpans;
  }

  const punctGapThresh = Math.max(3, Math.round(medianStride * 0.7));
  const wideGapThresh = Math.max(5, Math.round(medianStride * 1.6));

  const out: CtcCharSpan[] = [charSpans[0]!];
  for (let i = 1; i < charSpans.length; i++) {
    const prev = charSpans[i - 1]!;
    const next = charSpans[i]!;

    if (!/^\s+$/.test(prev.char) && !/^\s+$/.test(next.char)) {
      const gap = next.startStep - prev.endStep;
      const punctAdjacent =
        (NARROW_PUNCT_RE.test(prev.char) && WORD_CHAR_RE.test(next.char)) ||
        (WORD_CHAR_RE.test(prev.char) && NARROW_PUNCT_RE.test(next.char));

      if ((punctAdjacent && gap >= punctGapThresh) || gap >= wideGapThresh) {
        out.push({
          char: ' ',
          startStep: prev.endStep,
          endStep: next.startStep,
          confidence: Math.min(prev.confidence, next.confidence),
        });
      }
    }

    out.push(next);
  }

  return out;
}

function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/**
 * Splits space-delimited runs into `OcrWord[]` by mapping CTC character
 * timestep spans along the line quad, while keeping contiguous CJK runs intact.
 */
export function deriveWordsFromLine(
  line: {
    text: string;
    quad: Quad;
    bbox: Rect;
    angle: number;
    orientation: TextOrientation;
    confidence: number;
  },
  charSpans: CtcCharSpan[],
  totalTimeSteps: number,
): OcrWord[] {
  if (charSpans.length === 0 || totalTimeSteps <= 0) {
    return [];
  }

  const [tl, tr, br, bl] = line.quad;
  const words: OcrWord[] = [];

  let runStart = -1;

  const flushRun = (startIdx: number, endIdx: number): void => {
    const first = charSpans[startIdx]!;
    const last = charSpans[endIdx]!;
    let wordText = '';
    let confSum = 0;
    for (let i = startIdx; i <= endIdx; i++) {
      const s = charSpans[i]!;
      wordText += s.char;
      confSum += s.confidence;
    }

    const t0 = clamp(first.startStep / totalTimeSteps, 0, 1);
    const t1 = clamp(last.endStep / totalTimeSteps, t0, 1);

    let wordQuad: Quad;
    if (line.orientation === 'vertical') {
      const wTL = lerpPoint(tl, bl, t0);
      const wTR = lerpPoint(tr, br, t0);
      const wBR = lerpPoint(tr, br, t1);
      const wBL = lerpPoint(tl, bl, t1);
      wordQuad = [wTL, wTR, wBR, wBL];
    } else {
      const wTL = lerpPoint(tl, tr, t0);
      const wTR = lerpPoint(tl, tr, t1);
      const wBR = lerpPoint(bl, br, t1);
      const wBL = lerpPoint(bl, br, t0);
      wordQuad = [wTL, wTR, wBR, wBL];
    }

    words.push({
      text: wordText,
      quad: wordQuad,
      bbox: quadToBbox(wordQuad),
      angle: line.angle,
      orientation: line.orientation,
      confidence: confSum / (endIdx - startIdx + 1),
    });
  };

  for (let i = 0; i < charSpans.length; i++) {
    const ch = charSpans[i]!.char;
    const isSpace = /^\s+$/.test(ch);
    if (isSpace) {
      if (runStart !== -1) {
        flushRun(runStart, i - 1);
        runStart = -1;
      }
    } else if (runStart === -1) {
      runStart = i;
    }
  }

  if (runStart !== -1) {
    flushRun(runStart, charSpans.length - 1);
  }

  return words;
}
