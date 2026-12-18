import type { OcrLanguagePack, Rect } from '../types';

const HANGUL_RE = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/;
const KANA_RE = /[\u3040-\u30FF]/;
const CJK_IDEOGRAPH_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

export interface LineDecodeCandidate {
  text: string;
  confidence: number;
}

export interface ScriptCounts {
  nonSpace: number;
  hangul: number;
  kana: number;
  cjk: number;
}

export function countScriptChars(text: string): ScriptCounts {
  let nonSpace = 0;
  let hangul = 0;
  let kana = 0;
  let cjk = 0;

  for (const ch of text) {
    if (/\s/.test(ch)) continue;
    nonSpace += 1;
    if (HANGUL_RE.test(ch)) {
      hangul += 1;
    } else if (KANA_RE.test(ch)) {
      kana += 1;
    } else if (CJK_IDEOGRAPH_RE.test(ch)) {
      cjk += 1;
    }
  }

  return { nonSpace, hangul, kana, cjk };
}

export function hasHangul(text: string): boolean {
  return HANGUL_RE.test(text);
}

/**
 * Selects up to `maxProbes` representative line indices to probe with both
 * recognition models, prioritizing longer/larger text boxes that carry strong
 * script signal.
 */
export function selectProbeIndices(
  boxes: readonly { bbox: Rect }[],
  maxProbes = 4,
): number[] {
  if (boxes.length === 0 || maxProbes <= 0) {
    return [];
  }

  const ranked = boxes.map((item, index) => {
    const major = Math.max(item.bbox.width, item.bbox.height);
    const area = item.bbox.width * item.bbox.height;
    return { index, major, area };
  });

  ranked.sort((a, b) => {
    if (b.major !== a.major) return b.major - a.major;
    return b.area - a.area;
  });

  return ranked.slice(0, Math.min(maxProbes, ranked.length)).map((item) => item.index);
}

/**
 * Chooses between the default (EN/ZH/JA) recognition decode and the Korean
 * recognition decode for a single text line based on detected script and CTC
 * confidence.
 */
export function chooseLinePack(
  defaultDecode: LineDecodeCandidate,
  koreanDecode: LineDecodeCandidate,
): OcrLanguagePack {
  const defText = defaultDecode.text.trim();
  const korText = koreanDecode.text.trim();
  const defConf = defaultDecode.confidence;
  const korConf = koreanDecode.confidence;

  const defValid = defText.length > 0 && defConf >= 0.2;
  const korValid = korText.length > 0 && korConf >= 0.2;

  if (!korValid) {
    return 'default';
  }

  const korStats = countScriptChars(korText);
  const defStats = countScriptChars(defText);

  // Without Hangul characters, prefer the default PP-OCRv5 model (stronger on Latin/CJK/Kana).
  if (korStats.hangul === 0) {
    return defValid ? 'default' : 'korean';
  }

  if (!defValid) {
    return korConf >= 0.45 ? 'korean' : 'default';
  }

  // Protect high-confidence Japanese Kana lines from accidental Korean wins.
  if (defStats.kana > 0 && defConf >= 0.8 && korConf < defConf + 0.08) {
    return 'default';
  }

  // Korean model produced Hangul with a clear confidence advantage.
  if (korConf >= 0.5 && korConf >= defConf + 0.03) {
    return 'korean';
  }

  // Default Chinese-trained model can hallucinate CJK glyphs on Hangul with high
  // softmax confidence; trust strong, high-confidence Hangul output when close.
  const hangulRatio = korStats.nonSpace > 0 ? korStats.hangul / korStats.nonSpace : 0;
  if (hangulRatio >= 0.3 && korConf >= 0.85 && korConf >= defConf - 0.02) {
    return 'korean';
  }

  return 'default';
}

/**
 * Picks the primary recognition pack for remaining (non-probe) lines based on
 * the probe line winners.
 */
export function decideImagePrimaryPack(
  probeWinners: readonly OcrLanguagePack[],
): OcrLanguagePack {
  let koreanWins = 0;
  let defaultWins = 0;
  for (const winner of probeWinners) {
    if (winner === 'korean') {
      koreanWins += 1;
    } else {
      defaultWins += 1;
    }
  }
  return koreanWins > 0 && koreanWins >= defaultWins ? 'korean' : 'default';
}
