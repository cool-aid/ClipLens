import type { OcrLanguagePack, Rect } from '../types';

const HANGUL_RE = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/;
const KANA_RE = /[\u3040-\u30FF]/;
const CJK_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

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
    nonSpace++;
    if (HANGUL_RE.test(ch)) hangul++;
    else if (KANA_RE.test(ch)) kana++;
    else if (CJK_RE.test(ch)) cjk++;
  }
  return { nonSpace, hangul, kana, cjk };
}

export const hasHangul = (text: string): boolean => HANGUL_RE.test(text);

export function selectProbeIndices(boxes: readonly { bbox: Rect }[], maxProbes = 4): number[] {
  if (boxes.length === 0 || maxProbes <= 0) return [];
  return boxes
    .map(({ bbox }, index) => ({ index, major: Math.max(bbox.width, bbox.height), area: bbox.width * bbox.height }))
    .sort((a, b) => b.major - a.major || b.area - a.area)
    .slice(0, maxProbes)
    .map((x) => x.index);
}

export function chooseLinePack(def: LineDecodeCandidate, kor: LineDecodeCandidate): OcrLanguagePack {
  const defText = def.text.trim();
  const korText = kor.text.trim();
  const defValid = defText.length > 0 && def.confidence >= 0.2;
  const korValid = korText.length > 0 && kor.confidence >= 0.2;
  if (!korValid) return 'default';

  const korStats = countScriptChars(korText);
  const defStats = countScriptChars(defText);
  if (korStats.hangul === 0) return defValid ? 'default' : 'korean';
  if (!defValid) return kor.confidence >= 0.45 ? 'korean' : 'default';
  if (defStats.kana > 0 && def.confidence >= 0.8 && kor.confidence < def.confidence + 0.08) return 'default';
  if (kor.confidence >= 0.5 && kor.confidence >= def.confidence + 0.03) return 'korean';
  const hangulRatio = korStats.nonSpace > 0 ? korStats.hangul / korStats.nonSpace : 0;
  if (hangulRatio >= 0.3 && kor.confidence >= 0.85 && kor.confidence >= def.confidence - 0.02) return 'korean';
  return 'default';
}

export function decideImagePrimaryPack(probeWinners: readonly OcrLanguagePack[]): OcrLanguagePack {
  const koreanWins = probeWinners.filter((w) => w === 'korean').length;
  return koreanWins > 0 && koreanWins >= probeWinners.length - koreanWins ? 'korean' : 'default';
}
