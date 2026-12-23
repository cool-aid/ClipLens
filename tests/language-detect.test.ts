import { describe, expect, it } from 'vitest';
import {
  chooseLinePack,
  chooseLinePackMulti,
  countPackScriptChars,
  countScriptChars,
  decideImagePrimaryPack,
  hasPackScript,
  selectProbeIndices,
} from '../lib/ocr/language-detect';

describe('automatic OCR language detection', () => {
  it('counts Hangul, Kana, and CJK ideographs separately', () => {
    expect(countScriptChars('안녕하세요 123')).toEqual({
      nonSpace: 8,
      hangul: 5,
      kana: 0,
      cjk: 0,
    });
    expect(countScriptChars('こんにちは世界')).toEqual({
      nonSpace: 7,
      hangul: 0,
      kana: 5,
      cjk: 2,
    });
  });

  it('selects longest text lines first when choosing probe indices', () => {
    const boxes = [
      { bbox: { x: 0, y: 0, width: 40, height: 20 } },
      { bbox: { x: 0, y: 30, width: 320, height: 24 } },
      { bbox: { x: 0, y: 60, width: 180, height: 24 } },
      { bbox: { x: 0, y: 90, width: 25, height: 240 } },
      { bbox: { x: 0, y: 120, width: 90, height: 20 } },
    ];
    expect(selectProbeIndices(boxes, 3)).toEqual([1, 3, 2]);
  });

  it('prefers korean pack when Korean model produces Hangul with higher confidence', () => {
    expect(
      chooseLinePack(
        { text: '口日社立', confidence: 0.62 },
        { text: '안녕하세요', confidence: 0.95 },
      ),
    ).toBe('korean');
  });

  it('prefers korean pack when default hallucinates CJK on Hangul with close confidence', () => {
    expect(
      chooseLinePack(
        { text: '口日', confidence: 0.89 },
        { text: '메뉴', confidence: 0.9 },
      ),
    ).toBe('korean');
  });

  it('prefers default pack for pure English/Latin text even if korean also decodes it', () => {
    expect(
      chooseLinePack(
        { text: 'Hello World 2026', confidence: 0.95 },
        { text: 'Hello World 2026', confidence: 0.97 },
      ),
    ).toBe('default');
  });

  it('prefers default pack for Chinese text', () => {
    expect(
      chooseLinePack(
        { text: '你好世界', confidence: 0.96 },
        { text: '니하오', confidence: 0.58 },
      ),
    ).toBe('default');
  });

  it('protects high-confidence Japanese Kana lines from accidental Korean wins', () => {
    expect(
      chooseLinePack(
        { text: 'こんにちは世界', confidence: 0.9 },
        { text: '곤니치와', confidence: 0.93 },
      ),
    ).toBe('default');
  });

  it('handles mixed Korean + Latin lines', () => {
    expect(
      chooseLinePack(
        { text: '日) 123 !!', confidence: 0.54 },
        { text: '잠실) 롯데마트 !!', confidence: 0.94 },
      ),
    ).toBe('korean');
  });

  it('falls back to korean if default produced empty or sub-threshold output', () => {
    expect(
      chooseLinePack(
        { text: '', confidence: 0 },
        { text: '네이버', confidence: 0.72 },
      ),
    ).toBe('korean');
  });

  it('decides image primary pack from probe winners', () => {
    expect(decideImagePrimaryPack(['korean', 'korean', 'default'])).toBe('korean');
    expect(decideImagePrimaryPack(['korean', 'default'])).toBe('korean');
    expect(decideImagePrimaryPack(['default', 'default', 'korean'])).toBe('default');
    expect(decideImagePrimaryPack(['eslav', 'eslav', 'korean'])).toBe('eslav');
    expect(decideImagePrimaryPack(['arabic', 'default', 'arabic'])).toBe('arabic');
    expect(decideImagePrimaryPack([])).toBe('default');
  });

  it('detects scripts across all optional language packs', () => {
    expect(hasPackScript('eslav', 'Привет мир')).toBe(true);
    expect(hasPackScript('arabic', 'مرحبا بالعالم')).toBe(true);
    expect(hasPackScript('hindi', 'नमस्ते दुनिया')).toBe(true);
    expect(hasPackScript('thai', 'สวัสดีชาวโลก')).toBe(true);
    expect(hasPackScript('greek', 'Γεια σου κόσμε')).toBe(true);
    expect(hasPackScript('latin', 'Überraschung naïve')).toBe(true);
    expect(hasPackScript('latin', 'Plain ASCII 123')).toBe(false);
    expect(countPackScriptChars('eslav', 'Привет 123')).toEqual({ nonSpace: 9, matched: 6 });
  });

  it('selects the winning pack among multiple installed optional packs', () => {
    expect(
      chooseLinePackMulti(
        { text: 'IIpNBeT', confidence: 0.55 },
        [
          { pack: 'korean', candidate: { text: '프리벳', confidence: 0.42 } },
          { pack: 'eslav', candidate: { text: 'Привет мир', confidence: 0.94 } },
          { pack: 'latin', candidate: { text: 'Privet', confidence: 0.61 } },
        ],
      ),
    ).toBe('eslav');

    expect(
      chooseLinePackMulti(
        { text: 'Uberraschung', confidence: 0.88 },
        [
          { pack: 'latin', candidate: { text: 'Überraschung', confidence: 0.92 } },
          { pack: 'eslav', candidate: { text: 'Убер', confidence: 0.4 } },
        ],
      ),
    ).toBe('latin');

    expect(
      chooseLinePackMulti(
        { text: 'Hello World', confidence: 0.95 },
        [
          { pack: 'latin', candidate: { text: 'Hello World', confidence: 0.96 } },
          { pack: 'eslav', candidate: { text: 'Hello World', confidence: 0.96 } },
        ],
      ),
    ).toBe('default');

    expect(
      chooseLinePackMulti(
        { text: '123', confidence: 0.3 },
        [
          { pack: 'arabic', candidate: { text: 'مرحبا بالعالم', confidence: 0.91 } },
          { pack: 'thai', candidate: { text: 'สวัสดี', confidence: 0.45 } },
        ],
      ),
    ).toBe('arabic');
  });
});
