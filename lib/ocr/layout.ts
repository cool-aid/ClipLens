import type { OcrBlock, OcrLine, Rect, TextOrientation } from '../types';

export interface LayoutResult {
  blocks: OcrBlock[];
  lines: OcrLine[];
}

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

function unionBbox(rects: Rect[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    if (r.x < x0) x0 = r.x;
    if (r.y < y0) y0 = r.y;
    if (r.x + r.width > x1) x1 = r.x + r.width;
    if (r.y + r.height > y1) y1 = r.y + r.height;
  }
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

function shouldGroupHorizontal(a: OcrLine, b: OcrLine): boolean {
  const ra = a.bbox, rb = b.bbox;
  const maxH = Math.max(ra.height, rb.height, 1);
  const minH = Math.max(Math.min(ra.height, rb.height), 1);
  const maxW = Math.max(ra.width, rb.width, 1);
  const minW = Math.max(Math.min(ra.width, rb.width), 1);
  const hOv = overlap(ra.x, ra.x + ra.width, rb.x, rb.x + rb.width);
  const vOv = overlap(ra.y, ra.y + ra.height, rb.y, rb.y + rb.height);
  const vGap = Math.max(0, -vOv);

  if (hOv > 0 && vGap <= 1.4 * minH) {
    if (maxW / minW > 1.8 && (Math.abs(ra.x - rb.x) > maxH || vGap > 0.75 * minH)) return false;
    if (hOv / minW >= 0.25 || Math.abs(ra.x - rb.x) <= 1.5 * maxH) return true;
  }
  return vOv >= 0.5 * minH && Math.max(0, -hOv) <= 1.2 * maxH;
}

function shouldGroupVertical(a: OcrLine, b: OcrLine): boolean {
  const ra = a.bbox, rb = b.bbox;
  const maxW = Math.max(ra.width, rb.width, 1);
  const hOv = overlap(ra.x, ra.x + ra.width, rb.x, rb.x + rb.width);
  const vOv = overlap(ra.y, ra.y + ra.height, rb.y, rb.y + rb.height);
  return (hOv > 0 && Math.max(0, -vOv) <= 1.8 * maxW) || (vOv > 0 && Math.max(0, -hOv) <= 2.0 * maxW);
}

function sortHorizontalLines(lines: OcrLine[]): OcrLine[] {
  if (lines.length <= 1) return lines.slice();
  const byY = lines.slice().sort((a, b) => a.bbox.y + a.bbox.height / 2 - (b.bbox.y + b.bbox.height / 2));
  const rows: OcrLine[][] = [];
  for (const line of byY) {
    const row = rows[rows.length - 1];
    const ref = row?.[0];
    if (
      row &&
      ref &&
      Math.abs(line.bbox.y + line.bbox.height / 2 - (ref.bbox.y + ref.bbox.height / 2)) <=
        Math.max(Math.min(ref.bbox.height, line.bbox.height) * 0.5, 4)
    ) {
      row.push(line);
    } else {
      rows.push([line]);
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => a.bbox.x - b.bbox.x));
}

function sortVerticalLines(lines: OcrLine[]): OcrLine[] {
  if (lines.length <= 1) return lines.slice();
  const byX = lines.slice().sort((a, b) => b.bbox.x + b.bbox.width / 2 - (a.bbox.x + a.bbox.width / 2));
  const cols: Array<{ cx: number; w: number; lines: OcrLine[] }> = [];
  for (const line of byX) {
    const cx = line.bbox.x + line.bbox.width / 2;
    const last = cols[cols.length - 1];
    if (last && Math.abs(cx - last.cx) <= Math.max(Math.max(last.w, line.bbox.width) * 0.6, 4)) {
      last.lines.push(line);
      last.cx = (last.cx * (last.lines.length - 1) + cx) / last.lines.length;
      last.w = Math.max(last.w, line.bbox.width);
    } else {
      cols.push({ cx, w: line.bbox.width, lines: [line] });
    }
  }
  return cols
    .sort((a, b) => b.cx - a.cx)
    .flatMap((col) => col.lines.sort((a, b) => a.bbox.y - b.bbox.y));
}

function buildBlocksForOrientation(lines: OcrLine[], orientation: TextOrientation): OcrBlock[] {
  if (lines.length === 0) return [];
  const parent = Int32Array.from({ length: lines.length }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const matcher = orientation === 'vertical' ? shouldGroupVertical : shouldGroupHorizontal;

  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (matcher(lines[i]!, lines[j]!)) {
        const ra = find(i), rb = find(j);
        if (ra !== rb) parent[rb] = ra;
      }
    }
  }

  const groups = new Map<number, OcrLine[]>();
  for (let i = 0; i < lines.length; i++) {
    const root = find(i);
    const group = groups.get(root) ?? [];
    group.push(lines[i]!);
    groups.set(root, group);
  }

  return Array.from(groups.values(), (group) => {
    const sorted = orientation === 'vertical' ? sortVerticalLines(group) : sortHorizontalLines(group);
    return { orientation, bbox: unionBbox(sorted.map((l) => l.bbox)), lines: sorted };
  });
}

function sortBlocksIntoReadingOrder(blocks: OcrBlock[]): OcrBlock[] {
  if (blocks.length <= 1) return blocks.slice();
  const bands: Array<{ minY: number; maxY: number; blocks: OcrBlock[] }> = [];
  for (const block of blocks.slice().sort((a, b) => a.bbox.y - b.bbox.y)) {
    const top = block.bbox.y, bot = top + block.bbox.height;
    const last = bands[bands.length - 1];
    if (last && overlap(last.minY, last.maxY, top, bot) > 0.25 * Math.max(Math.min(last.maxY - last.minY, block.bbox.height), 1)) {
      last.blocks.push(block);
      last.minY = Math.min(last.minY, top);
      last.maxY = Math.max(last.maxY, bot);
    } else {
      bands.push({ minY: top, maxY: bot, blocks: [block] });
    }
  }
  return bands.flatMap((band) =>
    band.blocks.every((b) => b.orientation === 'vertical')
      ? band.blocks.sort((a, b) => b.bbox.x + b.bbox.width / 2 - (a.bbox.x + a.bbox.width / 2))
      : band.blocks.sort((a, b) => a.bbox.x - b.bbox.x),
  );
}

export function buildLayoutAndReadingOrder(lines: OcrLine[]): LayoutResult {
  if (lines.length === 0) return { blocks: [], lines: [] };
  const hBlocks = buildBlocksForOrientation(lines.filter((l) => l.orientation !== 'vertical'), 'horizontal');
  const vBlocks = buildBlocksForOrientation(lines.filter((l) => l.orientation === 'vertical'), 'vertical');
  const blocks = sortBlocksIntoReadingOrder([...hBlocks, ...vBlocks]);
  return { blocks, lines: blocks.flatMap((b) => b.lines) };
}
