import type {
  ImageBoxMetrics,
  OcrLine,
  Point2D,
  Quad,
  Rect,
  ViewportCropMapping,
} from './types';

export interface MappedLineStyle {
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  angleDeg: number;
  writingMode: 'horizontal-tb' | 'vertical-rl';
  visible: boolean;
}

const H_KEYS = new Set(['left', 'right']);
const V_KEYS = new Set(['top', 'bottom']);

function resolveAxis(token: string, container: number, content: number): number {
  const s = token.trim().toLowerCase();
  const free = container - content;
  if (s === 'left' || s === 'top') return 0;
  if (s === 'center') return free * 0.5;
  if (s === 'right' || s === 'bottom') return free;
  if (s.endsWith('%')) {
    const pct = Number.parseFloat(s);
    return Number.isFinite(pct) ? free * (pct / 100) : free * 0.5;
  }
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : free * 0.5;
}

function resolveEdge(edge: string, offset: string, container: number, content: number): number {
  const val = resolveAxis(offset, container, content);
  return edge === 'right' || edge === 'bottom' ? container - content - val : val;
}

export function parseObjectPosition(
  positionStr: string,
  containerW: number,
  containerH: number,
  contentW: number,
  contentH: number,
): { x: number; y: number } {
  const tokens = positionStr.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let x = (containerW - contentW) * 0.5;
  let y = (containerH - contentH) * 0.5;
  if (tokens.length === 0) return { x, y };

  if (tokens.length === 1) {
    const t = tokens[0]!;
    return V_KEYS.has(t)
      ? { x, y: resolveAxis(t, containerH, contentH) }
      : { x: resolveAxis(t, containerW, contentW), y };
  }

  if (tokens.length === 2) {
    const [a, b] = tokens as [string, string];
    const swapped = V_KEYS.has(a) || H_KEYS.has(b);
    return {
      x: resolveAxis(swapped ? b : a, containerW, contentW),
      y: resolveAxis(swapped ? a : b, containerH, contentH),
    };
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const next = tokens[i + 1];
    const hasVal = next !== undefined && !H_KEYS.has(next) && !V_KEYS.has(next) && next !== 'center';
    if (H_KEYS.has(tok)) {
      x = hasVal ? resolveEdge(tok, next, containerW, contentW) : resolveAxis(tok, containerW, contentW);
      if (hasVal) i++;
    } else if (V_KEYS.has(tok)) {
      y = hasVal ? resolveEdge(tok, next, containerH, contentH) : resolveAxis(tok, containerH, contentH);
      if (hasVal) i++;
    }
  }
  return { x, y };
}

function intersectRects(a: Rect, b: Rect): Rect | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null;
}

export function computeRenderedImageRect(metrics: ImageBoxMetrics): Rect {
  const { naturalWidth: nw, naturalHeight: nh, contentBox: box, objectFit, objectPosition } = metrics;
  if (nw <= 0 || nh <= 0 || box.width <= 0 || box.height <= 0) {
    return { x: box.x, y: box.y, width: 0, height: 0 };
  }

  let w = box.width;
  let h = box.height;
  if (objectFit === 'none') {
    w = nw;
    h = nh;
  } else if (objectFit !== 'fill') {
    const sx = box.width / nw;
    const sy = box.height / nh;
    const scale =
      objectFit === 'cover' ? Math.max(sx, sy) : objectFit === 'scale-down' ? Math.min(1, sx, sy) : Math.min(sx, sy);
    w = nw * scale;
    h = nh * scale;
  }

  const offset = parseObjectPosition(objectPosition, box.width, box.height, w, h);
  return { x: box.x + offset.x, y: box.y + offset.y, width: w, height: h };
}

export function computeOverlayClipBox(metrics: ImageBoxMetrics): Rect {
  const vw = Math.max(0, metrics.viewportWidth);
  const vh = Math.max(0, metrics.viewportHeight);
  return (
    intersectRects(metrics.contentBox, { x: 0, y: 0, width: vw, height: vh }) ?? {
      x: Math.max(0, Math.min(metrics.contentBox.x, vw)),
      y: Math.max(0, Math.min(metrics.contentBox.y, vh)),
      width: 0,
      height: 0,
    }
  );
}

export function computeViewportCropMapping(metrics: ImageBoxMetrics): ViewportCropMapping | null {
  const { naturalWidth: nw, naturalHeight: nh, devicePixelRatio: dpr, viewportWidth: vw, viewportHeight: vh } = metrics;
  if (nw <= 0 || nh <= 0 || dpr <= 0 || vw <= 0 || vh <= 0) return null;

  const rendered = computeRenderedImageRect(metrics);
  if (rendered.width <= 0 || rendered.height <= 0) return null;

  const contentInView = intersectRects(metrics.contentBox, { x: 0, y: 0, width: vw, height: vh });
  const visible = contentInView && intersectRects(contentInView, rendered);
  if (!visible) return null;

  const cssToNatX = nw / rendered.width;
  const cssToNatY = nh / rendered.height;
  return {
    captureCropPx: { x: visible.x * dpr, y: visible.y * dpr, width: visible.width * dpr, height: visible.height * dpr },
    naturalRegion: {
      x: (visible.x - rendered.x) * cssToNatX,
      y: (visible.y - rendered.y) * cssToNatY,
      width: visible.width * cssToNatX,
      height: visible.height * cssToNatY,
    },
    cropToNaturalScaleX: cssToNatX / dpr,
    cropToNaturalScaleY: cssToNatY / dpr,
  };
}

export function computeRoiBoxMetrics(
  roiRect: Rect,
  devicePixelRatio: number,
  viewportWidth: number,
  viewportHeight: number,
): ImageBoxMetrics {
  const width = Math.max(0, roiRect.width);
  const height = Math.max(0, roiRect.height);
  return {
    naturalWidth: width,
    naturalHeight: height,
    contentBox: { x: roiRect.x, y: roiRect.y, width, height },
    objectFit: 'fill',
    objectPosition: '50% 50%',
    devicePixelRatio: Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1,
    viewportWidth: Math.max(0, viewportWidth),
    viewportHeight: Math.max(0, viewportHeight),
  };
}

export function computeRoiViewportCropMapping(
  roiRect: Rect,
  dpr: number,
  vw: number,
  vh: number,
): { metrics: ImageBoxMetrics; cropMapping: ViewportCropMapping } | null {
  if (!Number.isFinite(dpr) || dpr <= 0 || !Number.isFinite(vw) || !Number.isFinite(vh) || vw <= 0 || vh <= 0) {
    return null;
  }
  const clamped = intersectRects(roiRect, { x: 0, y: 0, width: vw, height: vh });
  if (!clamped) return null;

  return {
    metrics: computeRoiBoxMetrics(clamped, dpr, vw, vh),
    cropMapping: {
      captureCropPx: { x: clamped.x * dpr, y: clamped.y * dpr, width: clamped.width * dpr, height: clamped.height * dpr },
      naturalRegion: { x: 0, y: 0, width: clamped.width, height: clamped.height },
      cropToNaturalScaleX: 1 / dpr,
      cropToNaturalScaleY: 1 / dpr,
    },
  };
}

export function mapCropQuadToNatural(quad: Quad, m: ViewportCropMapping): Quad {
  const mapPt = ([x, y]: Point2D): Point2D => [
    m.naturalRegion.x + x * m.cropToNaturalScaleX,
    m.naturalRegion.y + y * m.cropToNaturalScaleY,
  ];
  return [mapPt(quad[0]), mapPt(quad[1]), mapPt(quad[2]), mapPt(quad[3])];
}

export function mapCropRectToNatural(rect: Rect, m: ViewportCropMapping): Rect {
  return {
    x: m.naturalRegion.x + rect.x * m.cropToNaturalScaleX,
    y: m.naturalRegion.y + rect.y * m.cropToNaturalScaleY,
    width: rect.width * m.cropToNaturalScaleX,
    height: rect.height * m.cropToNaturalScaleY,
  };
}

export function mapNaturalLineToViewport(
  line: Pick<OcrLine, 'quad' | 'bbox' | 'angle' | 'orientation'>,
  metrics: ImageBoxMetrics,
): MappedLineStyle {
  const writingMode = line.orientation === 'vertical' ? 'vertical-rl' : 'horizontal-tb';
  const rendered = computeRenderedImageRect(metrics);
  if (metrics.naturalWidth <= 0 || metrics.naturalHeight <= 0 || rendered.width <= 0 || rendered.height <= 0) {
    return { left: 0, top: 0, width: 0, height: 0, fontSize: 0, angleDeg: 0, writingMode, visible: false };
  }

  const sx = rendered.width / metrics.naturalWidth;
  const sy = rendered.height / metrics.naturalHeight;
  const ox = rendered.x - metrics.contentBox.x;
  const oy = rendered.y - metrics.contentBox.y;
  const mapPt = ([x, y]: Point2D): Point2D => [ox + x * sx, oy + y * sy];
  const [p0, p1, p2, p3]: Quad = [mapPt(line.quad[0]), mapPt(line.quad[1]), mapPt(line.quad[2]), mapPt(line.quad[3])];

  const topLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const width = (topLen + Math.hypot(p2[0] - p3[0], p2[1] - p3[1])) * 0.5;
  const height = (Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1])) * 0.5;
  const rawAngle = topLen > 0 ? Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * (180 / Math.PI) : line.angle;
  const xs = [p0[0], p1[0], p2[0], p3[0]];
  const ys = [p0[1], p1[1], p2[1], p3[1]];

  return {
    left: p0[0],
    top: p0[1],
    width,
    height,
    fontSize: line.orientation === 'vertical' ? width : height,
    angleDeg: Object.is(rawAngle, -0) ? 0 : rawAngle,
    writingMode,
    visible:
      Math.max(...xs) > 0 &&
      Math.min(...xs) < metrics.contentBox.width &&
      Math.max(...ys) > 0 &&
      Math.min(...ys) < metrics.contentBox.height &&
      width > 0 &&
      height > 0,
  };
}
