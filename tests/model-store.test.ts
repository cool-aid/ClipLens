import { describe, expect, it } from 'vitest';
import {
  validateKoreanDictText,
  validateKoreanModelBytes,
} from '../lib/ocr/model-store';

describe('Korean optional model validation', () => {
  it('accepts a valid ONNX protobuf header and size', () => {
    const buf = new ArrayBuffer(1_100_000);
    new Uint8Array(buf)[0] = 0x08;
    expect(() => validateKoreanModelBytes(buf)).not.toThrow();
  });

  it('rejects truncated or HTML responses masquerading as ONNX', () => {
    const tiny = new ArrayBuffer(512);
    new Uint8Array(tiny)[0] = 0x08;
    expect(() => validateKoreanModelBytes(tiny)).toThrow(/small/i);

    const html = new ArrayBuffer(1_100_000);
    const bytes = new TextEncoder().encode('<!DOCTYPE html>');
    new Uint8Array(html).set(bytes, 0);
    expect(() => validateKoreanModelBytes(html)).toThrow(/valid ONNX/i);
  });

  it('validates Korean dictionary entry count', () => {
    const validDict = Array.from({ length: 600 }, (_, i) => String.fromCharCode(0xac00 + i)).join('\n');
    expect(() => validateKoreanDictText(validDict)).not.toThrow();

    expect(() => validateKoreanDictText('가\n나\n다\n')).toThrow(/too few/i);
  });
});
