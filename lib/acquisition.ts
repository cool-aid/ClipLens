import type {
  ImageBoxMetrics,
  MediaTargetElement,
  ObjectFitValue,
} from './types';

export type DirectImageReadResult =
  | {
      ok: true;
      dataUrl: string;
      naturalWidth: number;
      naturalHeight: number;
    }
  | {
      ok: false;
      reason: 'cors-tainted' | 'not-loaded' | 'drm-protected' | 'error';
    };

const VALID_OBJECT_FITS = new Set<ObjectFitValue>([
  'fill',
  'contain',
  'cover',
  'none',
  'scale-down',
]);

function isVideoElement(el: MediaTargetElement): el is HTMLVideoElement {
  return (
    (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) ||
    el.tagName === 'VIDEO'
  );
}

function parsePixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeObjectFit(
  value: string,
  defaultFit: ObjectFitValue = 'fill',
): ObjectFitValue {
  return VALID_OBJECT_FITS.has(value as ObjectFitValue)
    ? (value as ObjectFitValue)
    : defaultFit;
}

function normalizeBackgroundSize(value: string): ObjectFitValue | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'contain') return 'contain';
  if (normalized === 'cover') return 'cover';
  if (normalized === 'auto') return 'none';
  return null;
}

/**
 * Sites like X/Twitter render photos via a sibling `<div style="background-image: ...;
 * background-size: contain">` behind an invisible (`opacity: 0`) `<img>` stretched to
 * `inset: 0` with default `object-fit: fill`. Detect that pattern and inherit the
 * visible layer's fit and position so the OCR overlay aligns with the rendered photo.
 */
function resolveProxyBackgroundFit(
  img: HTMLImageElement,
  imgStyle: CSSStyleDeclaration,
): { objectFit: ObjectFitValue; objectPosition: string } | null {
  const opacity = Number.parseFloat(imgStyle.opacity);
  if (!Number.isFinite(opacity) || opacity > 0.01) {
    return null;
  }

  const parent = img.parentElement;
  if (!parent) {
    return null;
  }

  const candidates: Element[] = [parent, ...Array.from(parent.children)];
  for (const el of candidates) {
    if (el === img) continue;
    const bgStyle = window.getComputedStyle(el);
    if (!bgStyle.backgroundImage || bgStyle.backgroundImage === 'none') {
      continue;
    }
    const fit = normalizeBackgroundSize(bgStyle.backgroundSize);
    if (fit) {
      return {
        objectFit: fit,
        objectPosition: bgStyle.backgroundPosition || '50% 50%',
      };
    }
  }

  return null;
}

/**
 * Extracts CSS content box, object-fit/position, natural dimensions, and viewport
 * metrics for an `<img>` or `<video>` element.
 */
export function extractMediaMetrics(el: MediaTargetElement): ImageBoxMetrics {
  const isVideo = isVideoElement(el);
  const rect = el.getBoundingClientRect();
  const style = window.getComputedStyle(el);

  const borderLeft = parsePixels(style.borderLeftWidth);
  const borderRight = parsePixels(style.borderRightWidth);
  const borderTop = parsePixels(style.borderTopWidth);
  const borderBottom = parsePixels(style.borderBottomWidth);

  const paddingLeft = parsePixels(style.paddingLeft);
  const paddingRight = parsePixels(style.paddingRight);
  const paddingTop = parsePixels(style.paddingTop);
  const paddingBottom = parsePixels(style.paddingBottom);

  const contentX = rect.left + borderLeft + paddingLeft;
  const contentY = rect.top + borderTop + paddingTop;
  const contentWidth = Math.max(
    0,
    rect.width - borderLeft - borderRight - paddingLeft - paddingRight,
  );
  const contentHeight = Math.max(
    0,
    rect.height - borderTop - borderBottom - paddingTop - paddingBottom,
  );

  const viewportWidth =
    document.documentElement?.clientWidth || window.innerWidth;
  const viewportHeight =
    document.documentElement?.clientHeight || window.innerHeight;

  let objectFit = normalizeObjectFit(
    style.objectFit,
    isVideo ? 'contain' : 'fill',
  );
  let objectPosition = style.objectPosition || '50% 50%';
  if (!isVideo && objectFit === 'fill') {
    const proxyFit = resolveProxyBackgroundFit(el, style);
    if (proxyFit) {
      objectFit = proxyFit.objectFit;
      objectPosition = proxyFit.objectPosition;
    }
  }

  return {
    naturalWidth: isVideo ? el.videoWidth : el.naturalWidth,
    naturalHeight: isVideo ? el.videoHeight : el.naturalHeight,
    contentBox: {
      x: contentX,
      y: contentY,
      width: contentWidth,
      height: contentHeight,
    },
    objectFit,
    objectPosition,
    devicePixelRatio: window.devicePixelRatio || 1,
    viewportWidth,
    viewportHeight,
  };
}

/**
 * Extracts CSS content box, object-fit/position, natural dimensions, and viewport
 * metrics for an `<img>` element.
 */
export function extractImageMetrics(img: HTMLImageElement): ImageBoxMetrics {
  return extractMediaMetrics(img);
}

function isSecurityError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'SecurityError') {
    return true;
  }
  if (err instanceof Error && /tainted|security/i.test(err.message)) {
    return true;
  }
  return false;
}

function drawElementToDataUrl(
  el: MediaTargetElement,
  naturalWidth: number,
  naturalHeight: number,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = naturalWidth;
  canvas.height = naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context');
  }
  ctx.drawImage(el, 0, 0, naturalWidth, naturalHeight);
  return canvas.toDataURL('image/png');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('FileReader did not produce a data URL string'));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read image blob'));
    };
    reader.readAsDataURL(blob);
  });
}

function isSameOriginUrl(url: string): boolean {
  try {
    const resolved = new URL(url, window.location.href);
    return resolved.origin === window.location.origin;
  } catch {
    return false;
  }
}

async function tryDirectVideoRead(
  video: HTMLVideoElement,
): Promise<DirectImageReadResult> {
  const haveCurrentData =
    (typeof HTMLMediaElement !== 'undefined'
      ? HTMLMediaElement.HAVE_CURRENT_DATA
      : undefined) ?? 2;

  if (
    video.readyState < haveCurrentData ||
    video.videoWidth <= 0 ||
    video.videoHeight <= 0
  ) {
    return { ok: false, reason: 'not-loaded' };
  }

  const { videoWidth: naturalWidth, videoHeight: naturalHeight } = video;
  try {
    const dataUrl = drawElementToDataUrl(video, naturalWidth, naturalHeight);
    return { ok: true, dataUrl, naturalWidth, naturalHeight };
  } catch (err) {
    if (isSecurityError(err)) {
      return {
        ok: false,
        reason: video.mediaKeys ? 'drm-protected' : 'cors-tainted',
      };
    }
    return { ok: false, reason: 'error' };
  }
}

/**
 * Attempts Path A direct full-resolution acquisition for an `<img>` or `<video>`
 * element. Returns `{ ok: false, reason }` cleanly when readiness, CORS, or DRM
 * prevents direct pixel readback.
 */
export async function tryDirectMediaRead(
  el: MediaTargetElement,
): Promise<DirectImageReadResult> {
  if (isVideoElement(el)) {
    return tryDirectVideoRead(el);
  }
  return tryDirectImageElementRead(el);
}

/**
 * Attempts Path A direct full-resolution image acquisition for data:, blob:,
 * same-origin, or CORS-allowed images. Returns `{ ok: false, reason: 'cors-tainted' }`
 * cleanly when cross-origin restrictions prevent direct pixel access.
 */
export async function tryDirectImageRead(
  img: HTMLImageElement,
): Promise<DirectImageReadResult> {
  return tryDirectMediaRead(img);
}

async function tryDirectImageElementRead(
  img: HTMLImageElement,
): Promise<DirectImageReadResult> {
  if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return { ok: false, reason: 'not-loaded' };
  }

  const { naturalWidth, naturalHeight } = img;
  const src = img.currentSrc || img.src || '';

  // Attempt 1: draw the already-decoded <img> directly to a natural-resolution canvas.
  let taintedOnDraw = false;
  try {
    const dataUrl = drawElementToDataUrl(img, naturalWidth, naturalHeight);
    return { ok: true, dataUrl, naturalWidth, naturalHeight };
  } catch (err) {
    if (isSecurityError(err)) {
      taintedOnDraw = true;
    } else if (!src) {
      return { ok: false, reason: 'error' };
    }
  }

  // Attempt 2: fetch with CORS (or same-origin) in case the server sends ACAO headers
  // even though the page's <img> element lacked `crossorigin="anonymous"`.
  if (!src) {
    return { ok: false, reason: taintedOnDraw ? 'cors-tainted' : 'error' };
  }

  if (src.startsWith('data:image/')) {
    return { ok: true, dataUrl: src, naturalWidth, naturalHeight };
  }

  try {
    const sameOrigin = isSameOriginUrl(src);
    const response = await fetch(src, {
      mode: sameOrigin ? 'same-origin' : 'cors',
      credentials: sameOrigin ? 'same-origin' : 'omit',
    });

    if (!response.ok) {
      return { ok: false, reason: taintedOnDraw ? 'cors-tainted' : 'error' };
    }

    const blob = await response.blob();
    const dataUrl = await blobToDataUrl(blob);
    return { ok: true, dataUrl, naturalWidth, naturalHeight };
  } catch (err) {
    if (taintedOnDraw || isSecurityError(err) || err instanceof TypeError) {
      return { ok: false, reason: 'cors-tainted' };
    }
    return { ok: false, reason: 'error' };
  }
}
