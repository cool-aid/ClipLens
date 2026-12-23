import { describe, expect, it } from 'vitest';
import { buildLayoutAndReadingOrder } from '../lib/ocr/layout';
import {
  decodeCtcGreedy,
  deriveWordsFromLine,
  extractTextQuads,
  quadToBbox,
} from '../lib/ocr/postprocess';
import { cropAndPreprocessRecognition, preprocessDetection } from '../lib/ocr/preprocess';
import type { OcrLine, Quad, Rect, TextOrientation } from '../lib/types';

function makeRectLine(
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  orientation: TextOrientation = 'horizontal',
): OcrLine {
  const quad: Quad = [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
  const bbox: Rect = { x, y, width, height };
  return {
    text,
    quad,
    bbox,
    angle: 0,
    orientation,
    confidence: 0.95,
    words: [],
  };
}

function paintRotatedRect(
  map: Float32Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  rectW: number,
  rectH: number,
  angleDeg: number,
  prob: number,
): void {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const halfW = rectW / 2;
  const halfH = rectH / 2;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      // Project onto rotated rectangle's local axes.
      const localX = dx * cos + dy * sin;
      const localY = -dx * sin + dy * cos;
      if (Math.abs(localX) <= halfW && Math.abs(localY) <= halfH) {
        map[y * width + x] = prob;
      }
    }
  }
}

function buildSyntheticLogits(
  sequence: number[],
  numClasses: number,
  highLogit = 8.0,
  lowLogit = -2.0,
): Float32Array {
  const logits = new Float32Array(sequence.length * numClasses);
  logits.fill(lowLogit);
  for (let t = 0; t < sequence.length; t++) {
    const cls = sequence[t]!;
    logits[t * numClasses + cls] = highLogit;
  }
  return logits;
}

describe('preprocessDetection & cropAndPreprocessRecognition', () => {
  it('resizes detection input to stride-32 multiples preserving aspect ratio', () => {
    const rgba = new Uint8ClampedArray(1200 * 600 * 4);
    rgba.fill(128);
    const res = preprocessDetection(rgba, 1200, 600, 960);

    expect(res.resizedWidth).toBe(960);
    expect(res.resizedHeight).toBe(480);
    expect(res.resizedWidth % 32).toBe(0);
    expect(res.resizedHeight % 32).toBe(0);
    expect(res.dims).toEqual([1, 3, 480, 960]);
    expect(res.tensor.length).toBe(3 * 480 * 960);
    expect(res.ratioX).toBeCloseTo(0.8, 5);
    expect(res.ratioY).toBeCloseTo(0.8, 5);
  });

  it('detects vertical CJK quads and rotates 90 degrees CCW into horizontal orientation', () => {
    const imgW = 100;
    const imgH = 160;
    const rgba = new Uint8ClampedArray(imgW * imgH * 4);

    // Paint top half of vertical box (y in [20..79]) pure red, bottom half (y in [80..139]) pure blue.
    for (let y = 20; y < 140; y++) {
      for (let x = 30; x < 60; x++) {
        const idx = (y * imgW + x) * 4;
        if (y < 80) {
          rgba[idx] = 255; // R
          rgba[idx + 1] = 0; // G
          rgba[idx + 2] = 0; // B
          rgba[idx + 3] = 255;
        } else {
          rgba[idx] = 0; // R
          rgba[idx + 1] = 0; // G
          rgba[idx + 2] = 255; // B
          rgba[idx + 3] = 255;
        }
      }
    }

    const verticalQuad: Quad = [
      [30, 20],
      [60, 20],
      [60, 140],
      [30, 140],
    ];
    const rec = cropAndPreprocessRecognition(rgba, imgW, imgH, verticalQuad, 48);

    expect(rec.isVertical).toBe(true);
    const [, , targetH, targetW] = rec.dims;
    expect(targetH).toBe(48);
    expect(targetW).toBeGreaterThan(targetH * 3);

    // After 90° CCW rotation, top of vertical column (red) is on the LEFT,
    // bottom of vertical column (blue) is on the RIGHT.
    // Tensor is BGR NCHW: channel 0 = B, channel 2 = R.
    const plane = targetH * targetW;
    const midY = Math.floor(targetH / 2);
    const leftX = Math.floor(targetW * 0.25);
    const rightX = Math.floor(targetW * 0.75);

    const leftB = rec.tensor[0 * plane + midY * targetW + leftX]!;
    const leftR = rec.tensor[2 * plane + midY * targetW + leftX]!;
    const rightB = rec.tensor[0 * plane + midY * targetW + rightX]!;
    const rightR = rec.tensor[2 * plane + midY * targetW + rightX]!;

    expect(leftR).toBeGreaterThan(0.9);
    expect(leftB).toBeLessThan(-0.9);
    expect(rightB).toBeGreaterThan(0.9);
    expect(rightR).toBeLessThan(-0.9);
  });
});

describe('extractTextQuads', () => {
  it('extracts horizontal, rotated, and vertical quads and filters low-confidence noise', () => {
    const mapW = 200;
    const mapH = 200;
    const probMap = new Float32Array(mapW * mapH);

    // 1. Horizontal bar at center (60, 30), size 80x14, angle 0°
    paintRotatedRect(probMap, mapW, mapH, 60, 30, 80, 14, 0, 0.92);

    // 2. Rotated bar at center (70, 100), size 80x14, angle +20°
    paintRotatedRect(probMap, mapW, mapH, 70, 100, 80, 14, 20, 0.88);

    // 3. Vertical bar at center (165, 100), size 14x90, angle 0°
    paintRotatedRect(probMap, mapW, mapH, 165, 100, 14, 90, 0, 0.9);

    // 4. Low-confidence noise blob (above thresh=0.3 but below boxThresh=0.5)
    paintRotatedRect(probMap, mapW, mapH, 30, 170, 20, 10, 0, 0.38);

    // Scale 2x back to 400x400 natural image coordinates.
    const quads = extractTextQuads(probMap, mapW, mapH, 0.5, 0.5, 400, 400, {
      thresh: 0.3,
      boxThresh: 0.5,
      unclipRatio: 1.5,
      minSize: 3,
    });

    expect(quads).toHaveLength(3);

    // Identify each quad by approximate center in natural coordinates (400x400).
    const horiz = quads.find((q) => q.bbox.y < 100 && q.bbox.width > q.bbox.height);
    const rotated = quads.find(
      (q) => q.bbox.y >= 100 && q.bbox.x < 250 && q.bbox.width > q.bbox.height,
    );
    const vertical = quads.find((q) => q.bbox.height > q.bbox.width * 1.5);

    expect(horiz).toBeDefined();
    expect(rotated).toBeDefined();
    expect(vertical).toBeDefined();

    // Horizontal quad checks
    expect(Math.abs(horiz!.angle)).toBeLessThan(2);
    expect(horiz!.confidence).toBeGreaterThan(0.85);
    // Unclipped width in natural coords should exceed raw 160px
    expect(horiz!.bbox.width).toBeGreaterThan(160);
    expect(horiz!.bbox.height).toBeGreaterThan(28);

    // Rotated quad checks (~+20°)
    expect(rotated!.angle).toBeGreaterThan(16);
    expect(rotated!.angle).toBeLessThan(24);

    // Vertical quad checks
    expect(Math.abs(vertical!.angle)).toBeLessThan(2);
    expect(vertical!.bbox.height / vertical!.bbox.width).toBeGreaterThan(1.5);
    expect(vertical!.bbox.x).toBeGreaterThan(250);
  });
});

describe('decodeCtcGreedy & deriveWordsFromLine', () => {
  it('decodes English CTC logits with repeat collapse and splits space-delimited words', () => {
    // Dictionary indices (CTC class = dictIdx + 1, blank = 0):
    // 1:H, 2:e, 3:l, 4:o, 5:' ', 6:W, 7:r, 8:d
    const dictionary = ['H', 'e', 'l', 'o', ' ', 'W', 'r', 'd'];
    const numClasses = dictionary.length + 1;

    // 20 timesteps spelling "Hello World" (blank separates double 'l').
    const seq = [
      0, 1, 1, 2, 3, 0, 3, 4, 0, 5, 0, 6, 6, 4, 7, 3, 8, 8, 0, 0,
    ];
    const logits = buildSyntheticLogits(seq, numClasses);
    const decoded = decodeCtcGreedy(logits, seq.length, numClasses, dictionary);

    expect(decoded.text).toBe('Hello World');
    expect(decoded.confidence).toBeGreaterThan(0.95);
    expect(decoded.charSpans).toHaveLength(11);
    expect(decoded.charSpans[0]).toMatchObject({ char: 'H', startStep: 1, endStep: 3 });

    const quad: Quad = [
      [100, 50],
      [300, 50],
      [300, 80],
      [100, 80],
    ];
    const words = deriveWordsFromLine(
      {
        text: decoded.text,
        quad,
        bbox: quadToBbox(quad),
        angle: 0,
        orientation: 'horizontal',
        confidence: decoded.confidence,
      },
      decoded.charSpans,
      seq.length,
    );

    expect(words.map((w) => w.text)).toEqual(['Hello', 'World']);
    // "Hello" spans steps [1..8] of 20 => x in [110..180]
    expect(words[0]!.bbox.x).toBeCloseTo(110, 1);
    expect(words[0]!.bbox.x + words[0]!.bbox.width).toBeCloseTo(180, 1);
    // "World" spans steps [11..18] of 20 => x in [210..280]
    expect(words[1]!.bbox.x).toBeCloseTo(210, 1);
    expect(words[1]!.bbox.x + words[1]!.bbox.width).toBeCloseTo(280, 1);
    expect(words[0]!.bbox.x + words[0]!.bbox.width).toBeLessThan(words[1]!.bbox.x);
  });

  it('keeps contiguous CJK runs intact for both horizontal and vertical lines', () => {
    const dictionary = ['日', '本', '語', 'テ', 'ス', 'ト'];
    const numClasses = dictionary.length + 1;
    const seq = [0, 1, 2, 2, 3, 0, 4, 5, 6, 0];
    const logits = buildSyntheticLogits(seq, numClasses);
    const decoded = decodeCtcGreedy(logits, seq.length, numClasses, dictionary);

    expect(decoded.text).toBe('日本語テスト');

    const verticalQuad: Quad = [
      [200, 20],
      [230, 20],
      [230, 220],
      [200, 220],
    ];
    const words = deriveWordsFromLine(
      {
        text: decoded.text,
        quad: verticalQuad,
        bbox: quadToBbox(verticalQuad),
        angle: 0,
        orientation: 'vertical',
        confidence: decoded.confidence,
      },
      decoded.charSpans,
      seq.length,
    );

    expect(words).toHaveLength(1);
    expect(words[0]!.text).toBe('日本語テスト');
    expect(words[0]!.orientation).toBe('vertical');
    // Steps [1..9] of 10 along vertical height [20..220] => y in [40..200]
    expect(words[0]!.bbox.y).toBeCloseTo(40, 1);
    expect(words[0]!.bbox.y + words[0]!.bbox.height).toBeCloseTo(200, 1);
  });

  it('infers spaces around narrow punctuation from CTC blank gaps in Korean lines', () => {
    // 1:잔, 2:':', 3:네, 4:이, 5:버
    const dictionary = ['잔', ':', '네', '이', '버'];
    const numClasses = dictionary.length + 1;
    // Matches real PaddleOCR Korean stride (~4 steps/char) with 3-step blank gaps around ':'
    const seq = [
      0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 0, 0, 5, 0,
    ];
    const logits = buildSyntheticLogits(seq, numClasses);
    const decoded = decodeCtcGreedy(logits, seq.length, numClasses, dictionary);

    expect(decoded.text).toBe('잔 : 네이버');
  });

  it('reverses visual-order RTL CTC output to logical order while preserving LTR numbers and word boxes', () => {
    // Visual LTR sequence emitted by Arabic CTC model: "2026 ابحرم" -> logical RTL "مرحبا 2026"
    // 1:'2', 2:'0', 3:'6', 4:' ', 5:'ا', 6:'ب', 7:'ح', 8:'ر', 9:'م'
    const dictionary = ['2', '0', '6', ' ', 'ا', 'ب', 'ح', 'ر', 'م'];
    const numClasses = dictionary.length + 1;
    const seq = [0, 1, 2, 1, 3, 0, 4, 0, 5, 6, 7, 8, 9, 0];
    const logits = buildSyntheticLogits(seq, numClasses);
    const decoded = decodeCtcGreedy(logits, seq.length, numClasses, dictionary, { reverseRtl: true });

    expect(decoded.text).toBe('مرحبا 2026');

    const quad: Quad = [
      [0, 0],
      [140, 0],
      [140, 30],
      [0, 30],
    ];
    const words = deriveWordsFromLine(
      {
        text: decoded.text,
        quad,
        bbox: quadToBbox(quad),
        angle: 0,
        orientation: 'horizontal',
        confidence: decoded.confidence,
      },
      decoded.charSpans,
      seq.length,
    );

    expect(words.map((w) => w.text)).toEqual(['مرحبا', '2026']);
    // Both words have non-zero widths; Arabic word is visually on the right, digits on the left.
    expect(words[0]!.bbox.width).toBeGreaterThan(30);
    expect(words[1]!.bbox.width).toBeGreaterThan(20);
    expect(words[0]!.bbox.x).toBeGreaterThan(words[1]!.bbox.x);
  });
});

describe('buildLayoutAndReadingOrder', () => {
  it('separates multi-column horizontal blocks and sorts in top-to-bottom, left-to-right reading order', () => {
    const scrambled: OcrLine[] = [
      makeRectLine('Right Col Line 2', 300, 130, 180, 20),
      makeRectLine('Footer Line', 40, 240, 440, 22),
      makeRectLine('Left Col Line 2', 40, 130, 180, 20),
      makeRectLine('Right Col Line 1', 300, 95, 180, 20),
      makeRectLine('Header Title', 40, 20, 440, 28),
      makeRectLine('Left Col Line 1', 40, 95, 180, 20),
    ];

    const { blocks, lines } = buildLayoutAndReadingOrder(scrambled);

    expect(blocks).toHaveLength(4);
    expect(lines.map((l) => l.text)).toEqual([
      'Header Title',
      'Left Col Line 1',
      'Left Col Line 2',
      'Right Col Line 1',
      'Right Col Line 2',
      'Footer Line',
    ]);
  });

  it('sorts vertical CJK columns in right-to-left column order, top-to-bottom within each column', () => {
    const scrambled: OcrLine[] = [
      makeRectLine('左列下', 40, 160, 24, 90, 'vertical'),
      makeRectLine('右列上', 220, 30, 24, 90, 'vertical'),
      makeRectLine('中列上', 130, 30, 24, 90, 'vertical'),
      makeRectLine('右列下', 220, 150, 24, 90, 'vertical'),
      makeRectLine('左列上', 40, 30, 24, 90, 'vertical'),
      makeRectLine('中列下', 130, 155, 24, 90, 'vertical'),
    ];

    const { blocks, lines } = buildLayoutAndReadingOrder(scrambled);

    expect(blocks.length).toBeGreaterThanOrEqual(1);
    expect(blocks.every((b) => b.orientation === 'vertical')).toBe(true);
    expect(lines.map((l) => l.text)).toEqual([
      '右列上',
      '右列下',
      '中列上',
      '中列下',
      '左列上',
      '左列下',
    ]);
  });
});
