export interface CaretPoint {
  node: Text;
  offset: number;
}

interface MeasuredSpan {
  node: Text;
  rect: DOMRect;
  isVertical: boolean;
}

const distToInterval = (v: number, min: number, max: number): number =>
  v < min ? min - v : v > max ? v - max : 0;

function resolveCharOffset(entry: MeasuredSpan, clientX: number, clientY: number, range: Range): number {
  const { node, rect, isVertical } = entry;
  const text = node.data;
  const len = text.length;
  if (len === 0) return 0;

  const coord = isVertical ? clientY : clientX;
  const start = isVertical ? rect.top : rect.left;
  const end = isVertical ? rect.bottom : rect.right;
  if (coord <= start) return 0;
  if (coord >= end) return len;

  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    range.setStart(node, mid);
    range.setEnd(node, Math.min(len, mid + 1));
    const r = range.getBoundingClientRect();
    const charMid = isVertical ? (r.top + r.bottom) * 0.5 : (r.left + r.right) * 0.5;
    if (coord < charMid) hi = mid;
    else lo = mid + 1;
  }

  if (lo > 0 && lo < len) {
    const code = text.charCodeAt(lo);
    if (code >= 0xdc00 && code <= 0xdfff) return lo - 1;
  }
  return lo;
}

export function resolveCaretAtPoint(
  clientX: number,
  clientY: number,
  spans: readonly HTMLSpanElement[],
): CaretPoint | null {
  const measured: MeasuredSpan[] = [];
  for (const span of spans) {
    const first = span.firstChild;
    if (!first || first.nodeType !== Node.TEXT_NODE) continue;
    const node = first as Text;
    if (node.data.length === 0) continue;
    const rect = span.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      measured.push({ node, rect, isVertical: span.dataset.orientation === 'vertical' });
    }
  }
  if (measured.length === 0) return null;

  const range = document.createRange();
  let bestDirect: MeasuredSpan | null = null;
  let bestDirectDist = Infinity;
  let bestBand: MeasuredSpan | null = null;
  let bestBandDx = Infinity;
  let minTop = Infinity;
  let maxBottom = -Infinity;

  for (const entry of measured) {
    const { rect } = entry;
    if (rect.top < minTop) minTop = rect.top;
    if (rect.bottom > maxBottom) maxBottom = rect.bottom;

    if (clientY >= rect.top && clientY <= rect.bottom) {
      if (clientX >= rect.left && clientX <= rect.right) {
        const dist = Math.hypot(clientX - (rect.left + rect.right) * 0.5, clientY - (rect.top + rect.bottom) * 0.5);
        if (dist < bestDirectDist) {
          bestDirectDist = dist;
          bestDirect = entry;
        }
      } else {
        const dx = distToInterval(clientX, rect.left, rect.right);
        if (dx < bestBandDx) {
          bestBandDx = dx;
          bestBand = entry;
        }
      }
    }
  }

  const hit = bestDirect ?? bestBand;
  if (hit) return { node: hit.node, offset: resolveCharOffset(hit, clientX, clientY, range) };
  if (clientY < minTop) return { node: measured[0]!.node, offset: 0 };
  if (clientY > maxBottom) {
    const last = measured[measured.length - 1]!;
    return { node: last.node, offset: last.node.data.length };
  }

  let closest = measured[0]!;
  let bestDy = Infinity;
  let bestDx = Infinity;
  for (const entry of measured) {
    const dy = distToInterval(clientY, entry.rect.top, entry.rect.bottom);
    const dx = distToInterval(clientX, entry.rect.left, entry.rect.right);
    if (dy < bestDy - 0.5 || (Math.abs(dy - bestDy) <= 0.5 && dx < bestDx)) {
      bestDy = dy;
      bestDx = dx;
      closest = entry;
    }
  }
  return { node: closest.node, offset: resolveCharOffset(closest, clientX, clientY, range) };
}

export function selectAllLineSpans(spans: readonly HTMLSpanElement[]): boolean {
  let first: Text | null = null;
  let last: Text | null = null;
  for (const span of spans) {
    for (const child of Array.from(span.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && (child as Text).data.length > 0) {
        if (!first) first = child as Text;
        last = child as Text;
      }
    }
  }
  const selection = first && last ? window.getSelection() : null;
  if (!selection || !first || !last) return false;
  selection.setBaseAndExtent(first, 0, last, last.data.length);
  return true;
}
