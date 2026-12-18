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

const HORIZONTAL_KEYWORDS = new Set(['left', 'right']);
const VERTICAL_KEYWORDS = new Set(['top', 'bottom']);

function resolveAxisPosition(
  token: string,
  containerSize: number,
  contentSize: number,
): number {
  const normalized = token.trim().toLowerCase();
  const freeSpace = containerSize - contentSize;

  switch (normalized) {
    case 'left':
    case 'top':
      return 0;
    case 'center':
      return freeSpace * 0.5;
    case 'right':
    case 'bottom':
      return freeSpace;
    default:
      break;
  }

  if (normalized.endsWith('%')) {
    const pct = Number.parseFloat(normalized.slice(0, -1));
    if (Number.isFinite(pct)) {
      return freeSpace * (pct / 100);
    }
    return freeSpace * 0.5;
  }

  if (normalized.endsWith('px')) {
    const px = Number.parseFloat(normalized.slice(0, -2));
    if (Number.isFinite(px)) {
      return px;
    }
    return freeSpace * 0.5;
  }

  const numeric = Number.parseFloat(normalized);
  if (Number.isFinite(numeric)) {
    return numeric;
  }

  return freeSpace * 0.5;
}

function resolveEdgeOffset(
  edge: string,
  offsetToken: string,
  containerSize: number,
  contentSize: number,
): number {
  const freeSpace = containerSize - contentSize;
  const offset = resolveAxisPosition(offsetToken, containerSize, contentSize);
  const isEndEdge = edge === 'right' || edge === 'bottom';
  if (offsetToken.trim().endsWith('%')) {
    return isEndEdge ? freeSpace - offset : offset;
  }
  return isEndEdge ? freeSpace - offset : offset;
}

/**
 * Parses a CSS `object-position` string into an (x, y) offset relative to the
 * container's top-left corner.
 *
 * Supports percentages (`50% 50%`, `0% 100%`), lengths (`10px 20px`),
 * keywords (`left`, `center`, `right`, `top`, `bottom`), single-value
 * shorthands, swapped keyword pairs (`top left`), and 3-/4-value edge-offset syntax.
 */
export function parseObjectPosition(
  positionStr: string,
  containerWidth: number,
  containerHeight: number,
  contentWidth: number,
  contentHeight: number,
): { x: number; y: number } {
  const tokens = positionStr
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    return {
      x: (containerWidth - contentWidth) * 0.5,
      y: (containerHeight - contentHeight) * 0.5,
    };
  }

  if (tokens.length === 1) {
    const first = tokens[0]!;
    if (VERTICAL_KEYWORDS.has(first)) {
      return {
        x: (containerWidth - contentWidth) * 0.5,
        y: resolveAxisPosition(first, containerHeight, contentHeight),
      };
    }
    return {
      x: resolveAxisPosition(first, containerWidth, contentWidth),
      y: (containerHeight - contentHeight) * 0.5,
    };
  }

  if (tokens.length === 2) {
    const first = tokens[0]!;
    const second = tokens[1]!;

    // Handle swapped keyword order like "top left", "bottom center", "center left"
    if (
      VERTICAL_KEYWORDS.has(first) ||
      HORIZONTAL_KEYWORDS.has(second)
    ) {
      return {
        x: resolveAxisPosition(second, containerWidth, contentWidth),
        y: resolveAxisPosition(first, containerHeight, contentHeight),
      };
    }

    return {
      x: resolveAxisPosition(first, containerWidth, contentWidth),
      y: resolveAxisPosition(second, containerHeight, contentHeight),
    };
  }

  // 3- or 4-value CSS <position> syntax, e.g. "right 10px bottom 20px" or "right 10px top"
  let x = (containerWidth - contentWidth) * 0.5;
  let y = (containerHeight - contentHeight) * 0.5;

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    const next = tokens[i + 1];
    const nextIsValue =
      next !== undefined &&
      !HORIZONTAL_KEYWORDS.has(next) &&
      !VERTICAL_KEYWORDS.has(next) &&
      next !== 'center';

    if (HORIZONTAL_KEYWORDS.has(tok)) {
      if (nextIsValue) {
        x = resolveEdgeOffset(tok, next, containerWidth, contentWidth);
        i += 2;
      } else {
        x = resolveAxisPosition(tok, containerWidth, contentWidth);
        i += 1;
      }
    } else if (VERTICAL_KEYWORDS.has(tok)) {
      if (nextIsValue) {
        y = resolveEdgeOffset(tok, next, containerHeight, contentHeight);
        i += 2;
      } else {
        y = resolveAxisPosition(tok, containerHeight, contentHeight);
        i += 1;
      }
    } else if (tok === 'center') {
      i += 1;
    } else {
      i += 1;
    }
  }

  return { x, y };
}

function intersectRects(a: Rect, b: Rect): Rect | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);

  if (x2 <= x1 || y2 <= y1) {
    return null;
  }

  return {
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
  };
}

/**
 * Computes the exact rendered image rectangle in viewport CSS coordinates inside
 * `metrics.contentBox` for all 5 `object-fit` values, respecting `objectPosition`.
 */
export function computeRenderedImageRect(metrics: ImageBoxMetrics): Rect {
  const { naturalWidth, naturalHeight, contentBox, objectFit, objectPosition } = metrics;

  if (
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    contentBox.width <= 0 ||
    contentBox.height <= 0
  ) {
    return {
      x: contentBox.x,
      y: contentBox.y,
      width: 0,
      height: 0,
    };
  }

  let renderedWidth: number;
  let renderedHeight: number;

  switch (objectFit) {
    case 'fill': {
      renderedWidth = contentBox.width;
      renderedHeight = contentBox.height;
      break;
    }
    case 'contain': {
      const scale = Math.min(
        contentBox.width / naturalWidth,
        contentBox.height / naturalHeight,
      );
      renderedWidth = naturalWidth * scale;
      renderedHeight = naturalHeight * scale;
      break;
    }
    case 'cover': {
      const scale = Math.max(
        contentBox.width / naturalWidth,
        contentBox.height / naturalHeight,
      );
      renderedWidth = naturalWidth * scale;
      renderedHeight = naturalHeight * scale;
      break;
    }
    case 'none': {
      renderedWidth = naturalWidth;
      renderedHeight = naturalHeight;
      break;
    }
    case 'scale-down': {
      const scale = Math.min(
        1,
        contentBox.width / naturalWidth,
        contentBox.height / naturalHeight,
      );
      renderedWidth = naturalWidth * scale;
      renderedHeight = naturalHeight * scale;
      break;
    }
  }

  const offset = parseObjectPosition(
    objectPosition,
    contentBox.width,
    contentBox.height,
    renderedWidth,
    renderedHeight,
  );

  return {
    x: contentBox.x + offset.x,
    y: contentBox.y + offset.y,
    width: renderedWidth,
    height: renderedHeight,
  };
}

/**
 * Computes the viewport-clamped CSS box for the fixed overlay portal.
 * Using `overflow: hidden` on this portal clips `cover` and `none` overflow cleanly.
 */
export function computeOverlayClipBox(metrics: ImageBoxMetrics): Rect {
  const viewportRect: Rect = {
    x: 0,
    y: 0,
    width: Math.max(0, metrics.viewportWidth),
    height: Math.max(0, metrics.viewportHeight),
  };

  const intersection = intersectRects(metrics.contentBox, viewportRect);
  if (!intersection) {
    return {
      x: Math.max(0, Math.min(metrics.contentBox.x, viewportRect.width)),
      y: Math.max(0, Math.min(metrics.contentBox.y, viewportRect.height)),
      width: 0,
      height: 0,
    };
  }

  return intersection;
}

/**
 * Computes the visible intersection of `metrics.contentBox`, `renderedImageRect`,
 * and the viewport `[0..viewportWidth, 0..viewportHeight]`, along with the DPR-scaled
 * capture crop rectangle and mapping back to natural image pixels.
 *
 * Returns `null` if the image has zero visible area in the viewport.
 */
export function computeViewportCropMapping(
  metrics: ImageBoxMetrics,
): ViewportCropMapping | null {
  if (
    metrics.naturalWidth <= 0 ||
    metrics.naturalHeight <= 0 ||
    metrics.devicePixelRatio <= 0 ||
    metrics.viewportWidth <= 0 ||
    metrics.viewportHeight <= 0
  ) {
    return null;
  }

  const rendered = computeRenderedImageRect(metrics);
  if (rendered.width <= 0 || rendered.height <= 0) {
    return null;
  }

  const viewportRect: Rect = {
    x: 0,
    y: 0,
    width: metrics.viewportWidth,
    height: metrics.viewportHeight,
  };

  const contentInViewport = intersectRects(metrics.contentBox, viewportRect);
  if (!contentInViewport) {
    return null;
  }

  const visibleCss = intersectRects(contentInViewport, rendered);
  if (!visibleCss) {
    return null;
  }

  const dpr = metrics.devicePixelRatio;
  const captureCropPx: Rect = {
    x: visibleCss.x * dpr,
    y: visibleCss.y * dpr,
    width: visibleCss.width * dpr,
    height: visibleCss.height * dpr,
  };

  const cssToNaturalX = metrics.naturalWidth / rendered.width;
  const cssToNaturalY = metrics.naturalHeight / rendered.height;

  const naturalRegion: Rect = {
    x: (visibleCss.x - rendered.x) * cssToNaturalX,
    y: (visibleCss.y - rendered.y) * cssToNaturalY,
    width: visibleCss.width * cssToNaturalX,
    height: visibleCss.height * cssToNaturalY,
  };

  return {
    captureCropPx,
    naturalRegion,
    cropToNaturalScaleX: cssToNaturalX / dpr,
    cropToNaturalScaleY: cssToNaturalY / dpr,
  };
}

/**
 * Builds `ImageBoxMetrics` for a viewport-space ROI rectangle where OCR runs
 * at CSS-scaled natural coordinates (`roiRect.width x roiRect.height`).
 */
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
    contentBox: {
      x: roiRect.x,
      y: roiRect.y,
      width,
      height,
    },
    objectFit: 'fill',
    objectPosition: '50% 50%',
    devicePixelRatio:
      Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
        ? devicePixelRatio
        : 1,
    viewportWidth: Math.max(0, viewportWidth),
    viewportHeight: Math.max(0, viewportHeight),
  };
}

/**
 * Clamps a dragged viewport ROI rectangle to `[0..viewportWidth, 0..viewportHeight]`
 * and computes both the ROI `ImageBoxMetrics` and DPR-scaled `ViewportCropMapping`.
 *
 * Returns `null` when the clamped ROI has zero area or `devicePixelRatio <= 0`.
 */
export function computeRoiViewportCropMapping(
  roiRect: Rect,
  devicePixelRatio: number,
  viewportWidth: number,
  viewportHeight: number,
): { metrics: ImageBoxMetrics; cropMapping: ViewportCropMapping } | null {
  if (
    !Number.isFinite(devicePixelRatio) ||
    devicePixelRatio <= 0 ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return null;
  }

  const clamped = intersectRects(roiRect, {
    x: 0,
    y: 0,
    width: viewportWidth,
    height: viewportHeight,
  });

  if (!clamped || clamped.width <= 0 || clamped.height <= 0) {
    return null;
  }

  const metrics = computeRoiBoxMetrics(
    clamped,
    devicePixelRatio,
    viewportWidth,
    viewportHeight,
  );

  const cropMapping: ViewportCropMapping = {
    captureCropPx: {
      x: clamped.x * devicePixelRatio,
      y: clamped.y * devicePixelRatio,
      width: clamped.width * devicePixelRatio,
      height: clamped.height * devicePixelRatio,
    },
    naturalRegion: {
      x: 0,
      y: 0,
      width: clamped.width,
      height: clamped.height,
    },
    cropToNaturalScaleX: 1 / devicePixelRatio,
    cropToNaturalScaleY: 1 / devicePixelRatio,
  };

  return { metrics, cropMapping };
}

function mapCropPointToNatural(
  point: Point2D,
  mapping: ViewportCropMapping,
): Point2D {
  return [
    mapping.naturalRegion.x + point[0] * mapping.cropToNaturalScaleX,
    mapping.naturalRegion.y + point[1] * mapping.cropToNaturalScaleY,
  ];
}

/**
 * Maps a Path B OCR quad from cropped-screenshot pixel space back into full
 * natural image pixel space (`[0..naturalWidth]`, `[0..naturalHeight]`).
 */
export function mapCropQuadToNatural(
  quad: Quad,
  mapping: ViewportCropMapping,
): Quad {
  return [
    mapCropPointToNatural(quad[0], mapping),
    mapCropPointToNatural(quad[1], mapping),
    mapCropPointToNatural(quad[2], mapping),
    mapCropPointToNatural(quad[3], mapping),
  ];
}

/**
 * Maps a Path B OCR bounding rectangle from cropped-screenshot pixel space back
 * into full natural image pixel space (`[0..naturalWidth]`, `[0..naturalHeight]`).
 */
export function mapCropRectToNatural(
  rect: Rect,
  mapping: ViewportCropMapping,
): Rect {
  return {
    x: mapping.naturalRegion.x + rect.x * mapping.cropToNaturalScaleX,
    y: mapping.naturalRegion.y + rect.y * mapping.cropToNaturalScaleY,
    width: rect.width * mapping.cropToNaturalScaleX,
    height: rect.height * mapping.cropToNaturalScaleY,
  };
}

/**
 * Maps a natural-pixel OCR line quad into viewport CSS coordinates relative to
 * the overlay container (`metrics.contentBox` origin).
 */
export function mapNaturalLineToViewport(
  line: Pick<OcrLine, 'quad' | 'bbox' | 'angle' | 'orientation'>,
  metrics: ImageBoxMetrics,
): MappedLineStyle {
  const writingMode =
    line.orientation === 'vertical' ? 'vertical-rl' : 'horizontal-tb';

  const rendered = computeRenderedImageRect(metrics);
  if (
    metrics.naturalWidth <= 0 ||
    metrics.naturalHeight <= 0 ||
    rendered.width <= 0 ||
    rendered.height <= 0
  ) {
    return {
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      fontSize: 0,
      angleDeg: 0,
      writingMode,
      visible: false,
    };
  }

  const scaleX = rendered.width / metrics.naturalWidth;
  const scaleY = rendered.height / metrics.naturalHeight;
  const offsetX = rendered.x - metrics.contentBox.x;
  const offsetY = rendered.y - metrics.contentBox.y;

  const mapPoint = (pt: Point2D): Point2D => [
    offsetX + pt[0] * scaleX,
    offsetY + pt[1] * scaleY,
  ];

  const p0 = mapPoint(line.quad[0]);
  const p1 = mapPoint(line.quad[1]);
  const p2 = mapPoint(line.quad[2]);
  const p3 = mapPoint(line.quad[3]);

  const topDx = p1[0] - p0[0];
  const topDy = p1[1] - p0[1];
  const botDx = p2[0] - p3[0];
  const botDy = p2[1] - p3[1];
  const leftDx = p3[0] - p0[0];
  const leftDy = p3[1] - p0[1];
  const rightDx = p2[0] - p1[0];
  const rightDy = p2[1] - p1[1];

  const topLen = Math.hypot(topDx, topDy);
  const botLen = Math.hypot(botDx, botDy);
  const leftLen = Math.hypot(leftDx, leftDy);
  const rightLen = Math.hypot(rightDx, rightDy);

  const width = (topLen + botLen) * 0.5;
  const height = (leftLen + rightLen) * 0.5;

  const rawAngle =
    topLen > 0 ? Math.atan2(topDy, topDx) * (180 / Math.PI) : line.angle;
  const angleDeg = Object.is(rawAngle, -0) ? 0 : rawAngle;

  const minX = Math.min(p0[0], p1[0], p2[0], p3[0]);
  const maxX = Math.max(p0[0], p1[0], p2[0], p3[0]);
  const minY = Math.min(p0[1], p1[1], p2[1], p3[1]);
  const maxY = Math.max(p0[1], p1[1], p2[1], p3[1]);

  const visible =
    maxX > 0 &&
    minX < metrics.contentBox.width &&
    maxY > 0 &&
    minY < metrics.contentBox.height &&
    width > 0 &&
    height > 0;

  const fontSize = line.orientation === 'vertical' ? width : height;

  return {
    left: p0[0],
    top: p0[1],
    width,
    height,
    fontSize,
    angleDeg,
    writingMode,
    visible,
  };
}
