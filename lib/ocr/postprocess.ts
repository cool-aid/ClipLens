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

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);
const cross = (o: Point2D, a: Point2D, b: Point2D): number =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

export function quadToBbox(quad: Quad): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of quad) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

function convexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 2) return points.slice();
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const build = (list: Point2D[]): Point2D[] => {
    const out: Point2D[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return build(sorted).concat(build(sorted.slice().reverse()));
}

interface OrientedRect {
  ux: number; uy: number; nx: number; ny: number;
  minU: number; maxU: number; minN: number; maxN: number;
  width: number; height: number;
}

function minAreaRect(hull: Point2D[]): OrientedRect {
  if (hull.length < 3) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of hull) {
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
    }
    const minU = x0 - 0.5, maxU = x1 + 0.5, minN = y0 - 0.5, maxN = y1 + 0.5;
    return { ux: 1, uy: 0, nx: 0, ny: 1, minU, maxU, minN, maxN, width: maxU - minU, height: maxN - minN };
  }

  let bestArea = Infinity;
  let best: OrientedRect | null = null;
  for (let i = 0; i < hull.length; i++) {
    const p1 = hull[i]!, p2 = hull[(i + 1) % hull.length]!;
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    if (len < 1e-6) continue;
    const ux = (p2[0] - p1[0]) / len, uy = (p2[1] - p1[1]) / len, nx = -uy, ny = ux;
    let minU = Infinity, maxU = -Infinity, minN = Infinity, maxN = -Infinity;
    for (const [px, py] of hull) {
      const u = px * ux + py * uy, n = px * nx + py * ny;
      if (u < minU) minU = u; if (u > maxU) maxU = u;
      if (n < minN) minN = n; if (n > maxN) maxN = n;
    }
    minU -= 0.5; maxU += 0.5; minN -= 0.5; maxN += 0.5;
    const width = maxU - minU, height = maxN - minN, area = width * height;
    if (area < bestArea) {
      bestArea = area;
      best = { ux, uy, nx, ny, minU, maxU, minN, maxN, width, height };
    }
  }
  return best ?? { ux: 1, uy: 0, nx: 0, ny: 1, minU: 0, maxU: 1, minN: 0, maxN: 1, width: 1, height: 1 };
}

function canonicalizeQuad(corners: [Point2D, Point2D, Point2D, Point2D]): { quad: Quad; angle: number } {
  let area2 = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!, b = corners[(i + 1) % 4]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const ord: [Point2D, Point2D, Point2D, Point2D] =
    area2 >= 0 ? corners : [corners[0], corners[3], corners[2], corners[1]];

  let start = 0, bestAngle = 0, found = false, closestAbs = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = ord[i]!, b = ord[(i + 1) % 4]!;
    const deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    if (deg > -45 && deg <= 45) {
      start = i; bestAngle = deg; found = true; break;
    }
    if (Math.abs(deg) < closestAbs) {
      closestAbs = Math.abs(deg); start = i; bestAngle = deg;
    }
  }
  if (!found && bestAngle > 45) bestAngle -= 90;
  const quad: Quad = [ord[start % 4]!, ord[(start + 1) % 4]!, ord[(start + 2) % 4]!, ord[(start + 3) % 4]!];
  return { quad, angle: Math.abs(bestAngle) < 1e-6 ? 0 : bestAngle };
}

export function extractTextQuads(
  probMap: Float32Array,
  mapW: number,
  mapH: number,
  ratioX: number,
  ratioY: number,
  origW: number,
  origH: number,
  options?: ExtractQuadsOptions,
): DetectedQuad[] {
  const thresh = options?.thresh ?? 0.3;
  const boxThresh = options?.boxThresh ?? 0.5;
  const unclipRatio = options?.unclipRatio ?? 1.5;
  const minSize = options?.minSize ?? 3;
  const total = mapW * mapH;
  if (total <= 0 || probMap.length < total) return [];

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const results: DetectedQuad[] = [];
  const dirs: readonly [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  for (let start = 0; start < total; start++) {
    if (visited[start] || (probMap[start] ?? 0) < thresh) continue;
    let head = 0, tail = 0, count = 0, probSum = 0;
    const boundary: Point2D[] = [];
    queue[tail++] = start;
    visited[start] = 1;

    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % mapW, y = (idx - x) / mapW;
      count++;
      probSum += probMap[idx] ?? 0;
      let isBoundary = false;

      for (const [dx, dy] of dirs) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= mapW || ny < 0 || ny >= mapH) {
          isBoundary = true;
          continue;
        }
        const nIdx = ny * mapW + nx;
        if ((probMap[nIdx] ?? 0) >= thresh) {
          if (!visited[nIdx]) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        } else {
          isBoundary = true;
        }
      }
      if (isBoundary) boundary.push([x, y]);
    }

    const confidence = probSum / count;
    if (count < minSize || confidence < boxThresh) continue;

    const rect = minAreaRect(convexHull(boundary));
    if (Math.min(rect.width, rect.height) < minSize) continue;

    const perim = 2 * (rect.width + rect.height);
    const exp = perim > 0 ? (rect.width * rect.height * unclipRatio) / perim : 0;
    const toNat = (u: number, n: number): Point2D => [
      clamp((u * rect.ux + n * rect.nx) / ratioX, 0, origW),
      clamp((u * rect.uy + n * rect.ny) / ratioY, 0, origH),
    ];

    const { quad, angle } = canonicalizeQuad([
      toNat(rect.minU - exp, rect.minN - exp),
      toNat(rect.maxU + exp, rect.minN - exp),
      toNat(rect.maxU + exp, rect.maxN + exp),
      toNat(rect.minU - exp, rect.maxN + exp),
    ]);
    const bbox = quadToBbox(quad);
    if (bbox.width >= 1 && bbox.height >= 1) results.push({ quad, bbox, angle, confidence });
  }
  return results;
}

const NARROW_PUNCT_RE = /^[!?:;)\]}>(\[{</|\-]$/;
const WORD_CHAR_RE = /^[\p{L}\p{N}]$/u;

function inferPunctuationSpaces(spans: CtcCharSpan[]): CtcCharSpan[] {
  if (spans.length < 2) return spans;
  const strides: number[] = [];
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1]!, next = spans[i]!;
    if (!/^\s+$/.test(prev.char) && !/^\s+$/.test(next.char)) {
      strides.push((next.startStep + next.endStep - prev.startStep - prev.endStep) * 0.5);
    }
  }
  if (strides.length === 0) return spans;
  strides.sort((a, b) => a - b);
  const median = strides[Math.floor(strides.length / 2)] ?? 0;
  if (median < 2.5) return spans;

  const punctGap = Math.max(3, Math.round(median * 0.7));
  const wideGap = Math.max(5, Math.round(median * 1.6));
  const out: CtcCharSpan[] = [spans[0]!];
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1]!, next = spans[i]!;
    if (!/^\s+$/.test(prev.char) && !/^\s+$/.test(next.char)) {
      const gap = next.startStep - prev.endStep;
      const punctAdj =
        (NARROW_PUNCT_RE.test(prev.char) && WORD_CHAR_RE.test(next.char)) ||
        (WORD_CHAR_RE.test(prev.char) && NARROW_PUNCT_RE.test(next.char));
      if ((punctAdj && gap >= punctGap) || gap >= wideGap) {
        out.push({ char: ' ', startStep: prev.endStep, endStep: next.startStep, confidence: Math.min(prev.confidence, next.confidence) });
      }
    }
    out.push(next);
  }
  return out;
}

const RTL_LTR_RUN_RE = /^[A-Za-z0-9:*./%+-]$/;

export function reverseRtlSpans(charSpans: CtcCharSpan[]): CtcCharSpan[] {
  if (charSpans.length <= 1) return charSpans;
  const groups: CtcCharSpan[][] = [];
  let currentLtr: CtcCharSpan[] = [];

  for (const span of charSpans) {
    if (RTL_LTR_RUN_RE.test(span.char)) {
      currentLtr.push(span);
    } else {
      if (currentLtr.length > 0) {
        groups.push(currentLtr);
        currentLtr = [];
      }
      groups.push([span]);
    }
  }
  if (currentLtr.length > 0) groups.push(currentLtr);

  groups.reverse();
  return groups.flat();
}

export function decodeCtcGreedy(
  logits: Float32Array,
  timeSteps: number,
  numClasses: number,
  dictionary: string[],
  options?: { reverseRtl?: boolean },
): CtcDecodeResult {
  if (timeSteps <= 0 || numClasses <= 1 || logits.length < timeSteps * numClasses) {
    return { text: '', confidence: 0, charSpans: [] };
  }

  const charSpans: CtcCharSpan[] = [];
  let prevIdx = -1, confSum = 0, confCount = 0;

  for (let t = 0; t < timeSteps; t++) {
    const off = t * numClasses;
    let bestIdx = 0, bestVal = -Infinity, minVal = Infinity, rowSum = 0;
    for (let c = 0; c < numClasses; c++) {
      const v = logits[off + c] ?? -Infinity;
      if (v > bestVal) { bestVal = v; bestIdx = c; }
      if (v < minVal) minVal = v;
      rowSum += v;
    }

    let prob: number;
    if (minVal >= -1e-4 && bestVal <= 1 + 1e-4 && Math.abs(rowSum - 1) < 0.05) {
      prob = clamp(bestVal, 0, 1);
    } else {
      let expSum = 0;
      for (let c = 0; c < numClasses; c++) expSum += Math.exp((logits[off + c] ?? -Infinity) - bestVal);
      prob = expSum > 0 ? 1 / expSum : 0;
    }

    if (bestIdx === 0) { prevIdx = 0; continue; }
    if (bestIdx === prevIdx && charSpans.length > 0) {
      const last = charSpans[charSpans.length - 1]!;
      last.endStep = t + 1;
      confSum += prob;
      last.confidence = confSum / ++confCount;
      continue;
    }

    const dictIdx = bestIdx - 1;
    const char = dictIdx < dictionary.length ? dictionary[dictIdx] : dictIdx === dictionary.length ? ' ' : undefined;
    if (char) {
      charSpans.push({ char, startStep: t, endStep: t + 1, confidence: prob });
      confSum = prob;
      confCount = 1;
    }
    prevIdx = bestIdx;
  }

  const spaced = inferPunctuationSpaces(charSpans);
  const normalized = options?.reverseRtl ? reverseRtlSpans(spaced) : spaced;
  const text = normalized.map((s) => s.char).join('');
  const totalConf = normalized.reduce((acc, s) => acc + s.confidence, 0);
  return { text, confidence: normalized.length > 0 ? totalConf / normalized.length : 0, charSpans: normalized };
}

const lerp = (a: Point2D, b: Point2D, t: number): Point2D => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function deriveWordsFromLine(
  line: { text: string; quad: Quad; bbox: Rect; angle: number; orientation: TextOrientation; confidence: number },
  charSpans: CtcCharSpan[],
  totalTimeSteps: number,
): OcrWord[] {
  if (charSpans.length === 0 || totalTimeSteps <= 0) return [];
  const [tl, tr, br, bl] = line.quad;
  const words: OcrWord[] = [];
  let runStart = -1;

  const flush = (s: number, e: number): void => {
    let text = '', sum = 0;
    let minStep = Infinity, maxStep = -Infinity;
    for (let i = s; i <= e; i++) {
      const span = charSpans[i]!;
      text += span.char;
      sum += span.confidence;
      if (span.startStep < minStep) minStep = span.startStep;
      if (span.endStep > maxStep) maxStep = span.endStep;
    }
    const t0 = clamp(minStep / totalTimeSteps, 0, 1);
    const t1 = clamp(maxStep / totalTimeSteps, t0, 1);
    const quad: Quad =
      line.orientation === 'vertical'
        ? [lerp(tl, bl, t0), lerp(tr, br, t0), lerp(tr, br, t1), lerp(tl, bl, t1)]
        : [lerp(tl, tr, t0), lerp(tl, tr, t1), lerp(bl, br, t1), lerp(bl, br, t0)];
    words.push({ text, quad, bbox: quadToBbox(quad), angle: line.angle, orientation: line.orientation, confidence: sum / (e - s + 1) });
  };

  for (let i = 0; i < charSpans.length; i++) {
    if (/^\s+$/.test(charSpans[i]!.char)) {
      if (runStart !== -1) { flush(runStart, i - 1); runStart = -1; }
    } else if (runStart === -1) {
      runStart = i;
    }
  }
  if (runStart !== -1) flush(runStart, charSpans.length - 1);
  return words;
}
