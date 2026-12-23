import { describe, expect, it } from 'vitest';
import {
  isOptionalLanguagePack,
  OPTIONAL_LANGUAGE_PACK_IDS,
  OPTIONAL_LANGUAGE_PACK_MAP,
  OPTIONAL_LANGUAGE_PACKS,
  validateKoreanDictText,
  validateKoreanModelBytes,
  validatePackDictText,
  validatePackModelBytes,
} from '../lib/ocr/model-store';

describe('optional language pack registry and validation', () => {
  it('exposes all 7 optional language packs with valid HuggingFace URLs and metadata', () => {
    expect(OPTIONAL_LANGUAGE_PACKS).toHaveLength(7);
    expect(OPTIONAL_LANGUAGE_PACK_IDS).toEqual([
      'korean',
      'latin',
      'eslav',
      'arabic',
      'hindi',
      'thai',
      'greek',
    ]);

    for (const pack of OPTIONAL_LANGUAGE_PACKS) {
      expect(isOptionalLanguagePack(pack.id)).toBe(true);
      expect(OPTIONAL_LANGUAGE_PACK_MAP[pack.id]).toBe(pack);
      expect(pack.recOnnxUrl).toMatch(/^https:\/\/huggingface\.co\/monkt\/paddleocr-onnx\/resolve\/main\/languages\/.+\/rec\.onnx$/);
      expect(pack.dictTxtUrl).toMatch(/^https:\/\/huggingface\.co\/monkt\/paddleocr-onnx\/resolve\/main\/languages\/.+\/dict\.txt$/);
      expect(pack.approxSizeMb).toBeGreaterThan(5);
      expect(pack.minDictLines).toBeGreaterThanOrEqual(80);
    }

    expect(OPTIONAL_LANGUAGE_PACK_MAP.arabic.reverseRtl).toBe(true);
    expect(OPTIONAL_LANGUAGE_PACK_MAP.korean.reverseRtl).toBeUndefined();
    expect(isOptionalLanguagePack('default')).toBe(false);
    expect(isOptionalLanguagePack('unknown')).toBe(false);
  });

  it('accepts a valid ONNX protobuf header and size', () => {
    const buf = new ArrayBuffer(1_100_000);
    new Uint8Array(buf)[0] = 0x08;
    expect(() => validateKoreanModelBytes(buf)).not.toThrow();
    expect(() => validatePackModelBytes('eslav', buf)).not.toThrow();
    expect(() => validatePackModelBytes('arabic', buf)).not.toThrow();
  });

  it('rejects truncated or HTML responses masquerading as ONNX', () => {
    const tiny = new ArrayBuffer(512);
    new Uint8Array(tiny)[0] = 0x08;
    expect(() => validateKoreanModelBytes(tiny)).toThrow(/small/i);
    expect(() => validatePackModelBytes('latin', tiny)).toThrow(/small/i);

    const html = new ArrayBuffer(1_100_000);
    const bytes = new TextEncoder().encode('<!DOCTYPE html>');
    new Uint8Array(html).set(bytes, 0);
    expect(() => validateKoreanModelBytes(html)).toThrow(/valid ONNX/i);
    expect(() => validatePackModelBytes('thai', html)).toThrow(/valid ONNX/i);
  });

  it('validates per-pack dictionary entry counts', () => {
    const validKorean = Array.from({ length: 600 }, (_, i) => String.fromCharCode(0xac00 + i)).join('\n');
    expect(() => validateKoreanDictText(validKorean)).not.toThrow();
    expect(() => validateKoreanDictText('가\n나\n다\n')).toThrow(/too few/i);

    const validArabic = Array.from({ length: 120 }, (_, i) => String.fromCharCode(0x0620 + (i % 40))).join('\n');
    expect(() => validatePackDictText('arabic', validArabic)).not.toThrow();
    expect(() => validatePackDictText('arabic', 'ا\nب\n')).toThrow(/too few/i);

    const validEslav = Array.from({ length: 150 }, (_, i) => String.fromCharCode(0x0410 + (i % 64))).join('\n');
    expect(() => validatePackDictText('eslav', validEslav)).not.toThrow();
    expect(() => validatePackDictText('eslav', 'А\nБ\n')).toThrow(/too few/i);
  });
});
