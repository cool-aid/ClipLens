export interface CaretPoint {
  node: Text;
  offset: number;
}

interface MeasuredSpan {
  span: HTMLSpanElement;
  node: Text;
  rect: DOMRect;
  isVertical: boolean;
}

function getTextNode(span: HTMLSpanElement): Text | null {
  const first = span.firstChild;
  if (first && first.nodeType === Node.TEXT_NODE) {
    return first as Text;
  }
  return null;
}

function snapAwayFromLowSurrogate(text: string, offset: number): number {
  if (offset <= 0 || offset >= text.length) return offset;
  const code = text.charCodeAt(offset);
  if (code >= 0xdc00 && code <= 0xdfff) {
    return offset - 1;
  }
  return offset;
}

/**
 * Finds the nearest character caret offset in `entry.node` for a viewport point
 * using binary search over post-transform `Range.getBoundingClientRect()`.
 */
function resolveCharOffset(
  entry: MeasuredSpan,
  clientX: number,
  clientY: number,
  range: Range,
): number {
  const { node, rect, isVertical } = entry;
  const text = node.data;
  const len = text.length;
  if (len === 0) return 0;

  if (isVertical) {
    if (clientY <= rect.top) return 0;
    if (clientY >= rect.bottom) return len;
  } else {
    if (clientX <= rect.left) return 0;
    if (clientX >= rect.right) return len;
  }

  let lo = 0;
  let hi = len;

  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    range.setStart(node, mid);
    range.setEnd(node, Math.min(len, mid + 1));
    const charRect = range.getBoundingClientRect();

    if (isVertical) {
      const charMid = (charRect.top + charRect.bottom) * 0.5;
      if (clientY < charMid) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    } else {
      const charMid = (charRect.left + charRect.right) * 0.5;
      if (clientX < charMid) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
  }

  return snapAwayFromLowSurrogate(text, lo);
}

function distanceToInterval(value: number, min: number, max: number): number {
  if (value < min) return min - value;
  if (value > max) return value - max;
  return 0;
}

/**
 * Resolves any viewport point `(clientX, clientY)` to the nearest DOM text
 * caret inside `spans` (assumed to be in reading order), so dragging across
 * gaps or starting/ending in margins never collapses the native Selection.
 */
export function resolveCaretAtPoint(
  clientX: number,
  clientY: number,
  spans: readonly HTMLSpanElement[],
): CaretPoint | null {
  const measured: MeasuredSpan[] = [];
  for (const span of spans) {
    const node = getTextNode(span);
    if (!node || node.data.length === 0) continue;
    const rect = span.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    measured.push({
      span,
      node,
      rect,
      isVertical: span.dataset.orientation === 'vertical',
    });
  }

  if (measured.length === 0) {
    return null;
  }

  const range = document.createRange();

  // 1. Direct hit inside a line's bounding box.
  let directHit: MeasuredSpan | null = null;
  let bestDirectDist = Infinity;
  for (const entry of measured) {
    const { rect } = entry;
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const cx = (rect.left + rect.right) * 0.5;
      const cy = (rect.top + rect.bottom) * 0.5;
      const dist = Math.hypot(clientX - cx, clientY - cy);
      if (dist < bestDirectDist) {
        bestDirectDist = dist;
        directHit = entry;
      }
    }
  }
  if (directHit) {
    return {
      node: directHit.node,
      offset: resolveCharOffset(directHit, clientX, clientY, range),
    };
  }

  // 2. Point is in the horizontal margin of a line (same vertical band).
  let bandHit: MeasuredSpan | null = null;
  let bestBandHorizDist = Infinity;
  for (const entry of measured) {
    const { rect } = entry;
    if (clientY >= rect.top && clientY <= rect.bottom) {
      const dx = distanceToInterval(clientX, rect.left, rect.right);
      if (dx < bestBandHorizDist) {
        bestBandHorizDist = dx;
        bandHit = entry;
      }
    }
  }
  if (bandHit) {
    return {
      node: bandHit.node,
      offset: resolveCharOffset(bandHit, clientX, clientY, range),
    };
  }

  // 3. Above all lines -> start of first line; below all lines -> end of last line.
  let minTop = Infinity;
  let maxBottom = -Infinity;
  for (const entry of measured) {
    if (entry.rect.top < minTop) minTop = entry.rect.top;
    if (entry.rect.bottom > maxBottom) maxBottom = entry.rect.bottom;
  }

  if (clientY < minTop) {
    const first = measured[0]!;
    return { node: first.node, offset: 0 };
  }
  if (clientY > maxBottom) {
    const last = measured[measured.length - 1]!;
    return { node: last.node, offset: last.node.data.length };
  }

  // 4. Vertical gap between lines: snap to the vertically closest line, breaking ties horizontally.
  let closest: MeasuredSpan = measured[0]!;
  let bestDy = Infinity;
  let bestDx = Infinity;

  for (const entry of measured) {
    const { rect } = entry;
    const dy = distanceToInterval(clientY, rect.top, rect.bottom);
    const dx = distanceToInterval(clientX, rect.left, rect.right);
    if (dy < bestDy - 0.5 || (Math.abs(dy - bestDy) <= 0.5 && dx < bestDx)) {
      bestDy = dy;
      bestDx = dx;
      closest = entry;
    }
  }

  return {
    node: closest.node,
    offset: resolveCharOffset(closest, clientX, clientY, range),
  };
}

function findFirstAndLastNonEmptyTextNodes(
  spans: readonly HTMLSpanElement[],
): { first: Text; last: Text } | null {
  let first: Text | null = null;
  let last: Text | null = null;

  for (const span of spans) {
    for (let i = 0; i < span.childNodes.length; i++) {
      const child = span.childNodes[i];
      if (child && child.nodeType === Node.TEXT_NODE) {
        const textNode = child as Text;
        if (textNode.data.length > 0) {
          if (!first) {
            first = textNode;
          }
          last = textNode;
        }
      }
    }
  }

  if (!first || !last) {
    return null;
  }
  return { first, last };
}

/**
 * Creates a native DOM selection spanning all non-empty text nodes in `spans`
 * in reading order without touching the clipboard.
 */
export function selectAllLineSpans(spans: readonly HTMLSpanElement[]): boolean {
  const nodes = findFirstAndLastNonEmptyTextNodes(spans);
  if (!nodes) {
    return false;
  }

  const selection = window.getSelection();
  if (!selection) {
    return false;
  }

  selection.setBaseAndExtent(
    nodes.first,
    0,
    nodes.last,
    nodes.last.data.length,
  );
  return true;
}
