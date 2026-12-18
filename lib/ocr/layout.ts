import type { OcrBlock, OcrLine, Rect, TextOrientation } from '../types';

export interface LayoutResult {
  blocks: OcrBlock[];
  lines: OcrLine[];
}

function unionBbox(rects: Rect[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

class UnionFind {
  private readonly parent: Int32Array;

  constructor(size: number) {
    this.parent = new Int32Array(size);
    for (let i = 0; i < size; i++) {
      this.parent[i] = i;
    }
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root]!;
    }
    let curr = x;
    while (curr !== root) {
      const next = this.parent[curr]!;
      this.parent[curr] = root;
      curr = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) {
      this.parent[rb] = ra;
    }
  }
}

function intervalOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
}

function shouldGroupHorizontal(a: OcrLine, b: OcrLine): boolean {
  const ra = a.bbox;
  const rb = b.bbox;
  const maxH = Math.max(ra.height, rb.height, 1);
  const minH = Math.max(Math.min(ra.height, rb.height), 1);
  const maxW = Math.max(ra.width, rb.width, 1);
  const minW = Math.max(Math.min(ra.width, rb.width), 1);

  const hOverlap = intervalOverlap(ra.x, ra.x + ra.width, rb.x, rb.x + rb.width);
  const vOverlap = intervalOverlap(ra.y, ra.y + ra.height, rb.y, rb.y + rb.height);
  const hGap = Math.max(0, -hOverlap);
  const vGap = Math.max(0, -vOverlap);

  // Stacked lines in the same column.
  if (hOverlap > 0 && vGap <= 1.4 * minH) {
    // Prevent wide headers/footers from bridging narrower multi-column blocks,
    // while still keeping a short trailing line attached to its own left-aligned paragraph.
    if (maxW / minW > 1.8) {
      if (Math.abs(ra.x - rb.x) > maxH || vGap > 0.75 * minH) {
        return false;
      }
    }
    if (hOverlap / minW >= 0.25 || Math.abs(ra.x - rb.x) <= 1.5 * maxH) {
      return true;
    }
  }

  // Adjacent fragments on the same visual row with a small gap.
  if (vOverlap >= 0.5 * minH && hGap <= 1.2 * maxH) {
    return true;
  }

  return false;
}

function shouldGroupVertical(a: OcrLine, b: OcrLine): boolean {
  const ra = a.bbox;
  const rb = b.bbox;
  const maxW = Math.max(ra.width, rb.width, 1);

  const hOverlap = intervalOverlap(ra.x, ra.x + ra.width, rb.x, rb.x + rb.width);
  const vOverlap = intervalOverlap(ra.y, ra.y + ra.height, rb.y, rb.y + rb.height);
  const hGap = Math.max(0, -hOverlap);
  const vGap = Math.max(0, -vOverlap);

  // Vertical segments in the same column.
  if (hOverlap > 0 && vGap <= 1.8 * maxW) {
    return true;
  }

  // Neighboring vertical columns in the same CJK text block.
  if (vOverlap > 0 && hGap <= 2.0 * maxW) {
    return true;
  }

  return false;
}

function sortHorizontalLines(lines: OcrLine[]): OcrLine[] {
  if (lines.length <= 1) return lines.slice();

  // Sort by y-center first, then cluster into visual rows so same-row fragments
  // are ordered strictly left-to-right.
  const byY = lines
    .slice()
    .sort((a, b) => a.bbox.y + a.bbox.height / 2 - (b.bbox.y + b.bbox.height / 2));

  const rows: OcrLine[][] = [];
  for (const line of byY) {
    const cy = line.bbox.y + line.bbox.height / 2;
    const currentRow = rows[rows.length - 1];
    if (!currentRow) {
      rows.push([line]);
      continue;
    }
    const ref = currentRow[0]!;
    const refCy = ref.bbox.y + ref.bbox.height / 2;
    const threshold = Math.max(Math.min(ref.bbox.height, line.bbox.height) * 0.5, 4);
    if (Math.abs(cy - refCy) <= threshold) {
      currentRow.push(line);
    } else {
      rows.push([line]);
    }
  }

  const sorted: OcrLine[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.bbox.x - b.bbox.x);
    sorted.push(...row);
  }
  return sorted;
}

function sortVerticalLines(lines: OcrLine[]): OcrLine[] {
  if (lines.length <= 1) return lines.slice();

  // Sort by descending x-center (right-to-left) and cluster into vertical columns.
  const byXDesc = lines
    .slice()
    .sort((a, b) => b.bbox.x + b.bbox.width / 2 - (a.bbox.x + a.bbox.width / 2));

  const columns: Array<{ centerX: number; width: number; lines: OcrLine[] }> = [];
  for (const line of byXDesc) {
    const cx = line.bbox.x + line.bbox.width / 2;
    const lastCol = columns[columns.length - 1];
    if (!lastCol) {
      columns.push({ centerX: cx, width: line.bbox.width, lines: [line] });
      continue;
    }
    const threshold = Math.max(Math.max(lastCol.width, line.bbox.width) * 0.6, 4);
    if (Math.abs(cx - lastCol.centerX) <= threshold) {
      lastCol.lines.push(line);
      const count = lastCol.lines.length;
      lastCol.centerX = (lastCol.centerX * (count - 1) + cx) / count;
      lastCol.width = Math.max(lastCol.width, line.bbox.width);
    } else {
      columns.push({ centerX: cx, width: line.bbox.width, lines: [line] });
    }
  }

  // Columns are right-to-left; within each column, lines are top-to-bottom.
  columns.sort((a, b) => b.centerX - a.centerX);
  const sorted: OcrLine[] = [];
  for (const col of columns) {
    col.lines.sort((a, b) => a.bbox.y - b.bbox.y);
    sorted.push(...col.lines);
  }
  return sorted;
}

function buildBlocksForOrientation(
  lines: OcrLine[],
  orientation: TextOrientation,
): OcrBlock[] {
  if (lines.length === 0) return [];

  const uf = new UnionFind(lines.length);
  const matcher = orientation === 'vertical' ? shouldGroupVertical : shouldGroupHorizontal;

  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (matcher(lines[i]!, lines[j]!)) {
        uf.union(i, j);
      }
    }
  }

  const groups = new Map<number, OcrLine[]>();
  for (let i = 0; i < lines.length; i++) {
    const root = uf.find(i);
    let group = groups.get(root);
    if (!group) {
      group = [];
      groups.set(root, group);
    }
    group.push(lines[i]!);
  }

  const blocks: OcrBlock[] = [];
  for (const group of groups.values()) {
    const sortedLines =
      orientation === 'vertical' ? sortVerticalLines(group) : sortHorizontalLines(group);
    blocks.push({
      orientation,
      bbox: unionBbox(sortedLines.map((l) => l.bbox)),
      lines: sortedLines,
    });
  }
  return blocks;
}

function sortBlocksIntoReadingOrder(blocks: OcrBlock[]): OcrBlock[] {
  if (blocks.length <= 1) return blocks.slice();

  // Partition blocks into vertical bands (blocks whose Y ranges overlap significantly)
  // so multi-column blocks in the same horizontal band are sorted left-to-right
  // (or right-to-left if the band consists purely of vertical CJK blocks).
  const byTop = blocks.slice().sort((a, b) => a.bbox.y - b.bbox.y);

  interface Band {
    minY: number;
    maxY: number;
    blocks: OcrBlock[];
  }

  const bands: Band[] = [];
  for (const block of byTop) {
    const bTop = block.bbox.y;
    const bBot = block.bbox.y + block.bbox.height;
    const lastBand = bands[bands.length - 1];
    if (!lastBand) {
      bands.push({ minY: bTop, maxY: bBot, blocks: [block] });
      continue;
    }

    const overlap = intervalOverlap(lastBand.minY, lastBand.maxY, bTop, bBot);
    const minSpan = Math.max(Math.min(lastBand.maxY - lastBand.minY, block.bbox.height), 1);
    if (overlap > 0.25 * minSpan) {
      lastBand.blocks.push(block);
      if (bTop < lastBand.minY) lastBand.minY = bTop;
      if (bBot > lastBand.maxY) lastBand.maxY = bBot;
    } else {
      bands.push({ minY: bTop, maxY: bBot, blocks: [block] });
    }
  }

  const ordered: OcrBlock[] = [];
  for (const band of bands) {
    const allVertical = band.blocks.every((b) => b.orientation === 'vertical');
    if (allVertical) {
      band.blocks.sort((a, b) => b.bbox.x + b.bbox.width / 2 - (a.bbox.x + a.bbox.width / 2));
    } else {
      band.blocks.sort((a, b) => a.bbox.x - b.bbox.x);
    }
    ordered.push(...band.blocks);
  }

  return ordered;
}

/**
 * Groups detected/recognized OCR lines into layout blocks (separating
 * multi-column horizontal regions and vertical CJK columns) and sorts blocks
 * and lines into natural reading order:
 * - Horizontal blocks: top-to-bottom, left-to-right.
 * - Vertical CJK blocks: right-to-left columns, top-to-bottom within each column.
 */
export function buildLayoutAndReadingOrder(lines: OcrLine[]): LayoutResult {
  if (lines.length === 0) {
    return { blocks: [], lines: [] };
  }

  const horizontalLines: OcrLine[] = [];
  const verticalLines: OcrLine[] = [];

  for (const line of lines) {
    if (line.orientation === 'vertical') {
      verticalLines.push(line);
    } else {
      horizontalLines.push(line);
    }
  }

  const horizontalBlocks = buildBlocksForOrientation(horizontalLines, 'horizontal');
  const verticalBlocks = buildBlocksForOrientation(verticalLines, 'vertical');

  const orderedBlocks = sortBlocksIntoReadingOrder([...horizontalBlocks, ...verticalBlocks]);
  const orderedLines = orderedBlocks.flatMap((block) => block.lines);

  return {
    blocks: orderedBlocks,
    lines: orderedLines,
  };
}
