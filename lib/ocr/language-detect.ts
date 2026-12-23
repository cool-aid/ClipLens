import type { OcrLanguagePack, OptionalOcrLanguagePack, Rect } from '../types';

const HANGUL_RE = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/;
const KANA_RE = /[\u3040-\u30FF]/;
const CJK_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;
const EXTENDED_LATIN_RE = /[\u00C0-\u024F\u1E00-\u1EFF]/;
const CYRILLIC_RE = /[\u0400-\u04FF]/;
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const THAI_RE = /[\u0E00-\u0E7F]/;
const GREEK_RE = /[\u0370-\u03FF\u1F00-\u1FFF]/;

const PACK_SCRIPT_REGEX: Readonly<Record<OptionalOcrLanguagePack, RegExp>> = {
  korean: HANGUL_RE,
  latin: EXTENDED_LATIN_RE,
  eslav: CYRILLIC_RE,
  arabic: ARABIC_RE,
  hindi: DEVANAGARI_RE,
  thai: THAI_RE,
  greek: GREEK_RE,
};

export interface LineDecodeCandidate {
  text: string;
  confidence: number;
}

export interface PackDecodeCandidate {
  pack: OptionalOcrLanguagePack;
  candidate: LineDecodeCandidate;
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

export function countPackScriptChars(
  pack: OptionalOcrLanguagePack,
  text: string,
): { nonSpace: number; matched: number } {
  const re = PACK_SCRIPT_REGEX[pack];
  let nonSpace = 0;
  let matched = 0;
  for (const ch of text) {
    if (/\s/.test(ch)) continue;
    nonSpace++;
    if (re.test(ch)) matched++;
  }
  return { nonSpace, matched };
}

export const hasHangul = (text: string): boolean => HANGUL_RE.test(text);
export const hasPackScript = (pack: OptionalOcrLanguagePack, text: string): boolean => PACK_SCRIPT_REGEX[pack].test(text);

export function selectProbeIndices(boxes: readonly { bbox: Rect }[], maxProbes = 4): number[] {
  if (boxes.length === 0 || maxProbes <= 0) return [];
  return boxes
    .map(({ bbox }, index) => ({ index, major: Math.max(bbox.width, bbox.height), area: bbox.width * bbox.height }))
    .sort((a, b) => b.major - a.major || b.area - a.area)
    .slice(0, maxProbes)
    .map((x) => x.index);
}

function optionalBeatsDefault(
  pack: OptionalOcrLanguagePack,
  def: LineDecodeCandidate,
  cand: LineDecodeCandidate,
): { wins: boolean; score: number } {
  const defText = def.text.trim();
  const candText = cand.text.trim();
  const defValid = defText.length > 0 && def.confidence >= 0.2;
  const candValid = candText.length > 0 && cand.confidence >= 0.2;
  if (!candValid) return { wins: false, score: 0 };

  const defStats = countScriptChars(defText);
  const { nonSpace, matched } = countPackScriptChars(pack, candText);
  const scriptRatio = nonSpace > 0 ? matched / nonSpace : 0;

  if (pack === 'latin') {
    if (defStats.kana > 0 || defStats.cjk > 0) {
      if (defValid && def.confidence >= 0.75) return { wins: false, score: 0 };
    }
    if (matched === 0) {
      if (!defValid) return { wins: cand.confidence >= 0.45, score: cand.confidence };
      if (cand.confidence >= 0.75 && cand.confidence >= def.confidence + 0.08) {
        return { wins: true, score: cand.confidence };
      }
      return { wins: false, score: 0 };
    }
    if (!defValid) return { wins: cand.confidence >= 0.45, score: cand.confidence + 0.05 * scriptRatio };
    if (cand.confidence >= 0.5 && cand.confidence >= def.confidence - 0.02) {
      return { wins: true, score: cand.confidence + 0.05 * scriptRatio };
    }
    return { wins: false, score: 0 };
  }

  if (matched === 0) return defValid ? { wins: false, score: 0 } : { wins: true, score: cand.confidence };
  if (!defValid) return cand.confidence >= 0.45 ? { wins: true, score: cand.confidence + 0.05 * scriptRatio } : { wins: false, score: 0 };

  // Protect high-confidence Japanese Kana lines from accidental non-default wins.
  if (defStats.kana > 0 && def.confidence >= 0.8 && cand.confidence < def.confidence + 0.08) {
    return { wins: false, score: 0 };
  }
  if (cand.confidence >= 0.5 && cand.confidence >= def.confidence + 0.03) {
    return { wins: true, score: cand.confidence + 0.05 * scriptRatio };
  }
  if (scriptRatio >= 0.3 && cand.confidence >= 0.85 && cand.confidence >= def.confidence - 0.02) {
    return { wins: true, score: cand.confidence + 0.05 * scriptRatio };
  }
  return { wins: false, score: 0 };
}

export function chooseLinePackMulti(
  def: LineDecodeCandidate,
  optionalCandidates: readonly PackDecodeCandidate[],
): OcrLanguagePack {
  let bestPack: OcrLanguagePack = 'default';
  let bestScore = -1;
  let bestConf = -1;

  for (const { pack, candidate } of optionalCandidates) {
    const { wins, score } = optionalBeatsDefault(pack, def, candidate);
    if (!wins) continue;
    if (score > bestScore || (score === bestScore && candidate.confidence > bestConf)) {
      bestPack = pack;
      bestScore = score;
      bestConf = candidate.confidence;
    }
  }
  return bestPack;
}

export function chooseLinePack(def: LineDecodeCandidate, kor: LineDecodeCandidate): OcrLanguagePack {
  return chooseLinePackMulti(def, [{ pack: 'korean', candidate: kor }]);
}

export function decideImagePrimaryPack(probeWinners: readonly OcrLanguagePack[]): OcrLanguagePack {
  if (probeWinners.length === 0) return 'default';
  let defaultWins = 0;
  const counts = new Map<OptionalOcrLanguagePack, number>();
  for (const winner of probeWinners) {
    if (winner === 'default') defaultWins++;
    else counts.set(winner, (counts.get(winner) ?? 0) + 1);
  }

  let topPack: OptionalOcrLanguagePack | null = null;
  let topWins = 0;
  for (const [pack, wins] of counts) {
    if (wins > topWins) {
      topPack = pack;
      topWins = wins;
    }
  }
  if (topPack && topWins > 0 && topWins >= defaultWins) {
    return topPack;
  }
  return 'default';
}
