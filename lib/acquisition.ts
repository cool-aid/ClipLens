import type { ImageBoxMetrics, MediaTargetElement, ObjectFitValue } from './types';

export type DirectImageReadResult =
  | { ok: true; dataUrl: string; naturalWidth: number; naturalHeight: number }
  | { ok: false; reason: 'cors-tainted' | 'not-loaded' | 'drm-protected' | 'error' };

const VALID_FITS = new Set<ObjectFitValue>(['fill', 'contain', 'cover', 'none', 'scale-down']);
const BG_SIZE_MAP: Record<string, ObjectFitValue> = { contain: 'contain', cover: 'cover', auto: 'none' };

const isVideo = (el: MediaTargetElement): el is HTMLVideoElement =>
  (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) || el.tagName === 'VIDEO';

const px = (v: string): number => {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

function resolveProxyBackgroundFit(
  img: HTMLImageElement,
  style: CSSStyleDeclaration,
): { objectFit: ObjectFitValue; objectPosition: string } | null {
  const opacity = Number.parseFloat(style.opacity);
  const parent = img.parentElement;
  if (!Number.isFinite(opacity) || opacity > 0.01 || !parent) return null;

  for (const el of [parent, ...Array.from(parent.children)]) {
    if (el === img) continue;
    const bg = window.getComputedStyle(el);
    if (!bg.backgroundImage || bg.backgroundImage === 'none') continue;
    const fit = BG_SIZE_MAP[bg.backgroundSize.trim().toLowerCase()];
    if (fit) return { objectFit: fit, objectPosition: bg.backgroundPosition || '50% 50%' };
  }
  return null;
}

export function extractMediaMetrics(el: MediaTargetElement): ImageBoxMetrics {
  const video = isVideo(el);
  const rect = el.getBoundingClientRect();
  const s = window.getComputedStyle(el);
  const leftInset = px(s.borderLeftWidth) + px(s.paddingLeft);
  const topInset = px(s.borderTopWidth) + px(s.paddingTop);

  let objectFit: ObjectFitValue = VALID_FITS.has(s.objectFit as ObjectFitValue)
    ? (s.objectFit as ObjectFitValue)
    : video
      ? 'contain'
      : 'fill';
  let objectPosition = s.objectPosition || '50% 50%';
  if (!video && objectFit === 'fill') {
    const proxy = resolveProxyBackgroundFit(el, s);
    if (proxy) ({ objectFit, objectPosition } = proxy);
  }

  return {
    naturalWidth: video ? el.videoWidth : el.naturalWidth,
    naturalHeight: video ? el.videoHeight : el.naturalHeight,
    contentBox: {
      x: rect.left + leftInset,
      y: rect.top + topInset,
      width: Math.max(0, rect.width - leftInset - px(s.borderRightWidth) - px(s.paddingRight)),
      height: Math.max(0, rect.height - topInset - px(s.borderBottomWidth) - px(s.paddingBottom)),
    },
    objectFit,
    objectPosition,
    devicePixelRatio: window.devicePixelRatio || 1,
    viewportWidth: document.documentElement?.clientWidth || window.innerWidth,
    viewportHeight: document.documentElement?.clientHeight || window.innerHeight,
  };
}

export const extractImageMetrics = (img: HTMLImageElement): ImageBoxMetrics => extractMediaMetrics(img);

const isSecurityError = (err: unknown): boolean =>
  (err instanceof DOMException && err.name === 'SecurityError') ||
  (err instanceof Error && /tainted|security/i.test(err.message));

function drawToDataUrl(el: MediaTargetElement, w: number, h: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to acquire 2D canvas context');
  ctx.drawImage(el, 0, 0, w, h);
  return canvas.toDataURL('image/png');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('FileReader did not produce a data URL string'));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });
}

export async function tryDirectMediaRead(el: MediaTargetElement): Promise<DirectImageReadResult> {
  if (isVideo(el)) {
    const minState = (typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.HAVE_CURRENT_DATA : 2) ?? 2;
    if (el.readyState < minState || el.videoWidth <= 0 || el.videoHeight <= 0) {
      return { ok: false, reason: 'not-loaded' };
    }
    try {
      return {
        ok: true,
        dataUrl: drawToDataUrl(el, el.videoWidth, el.videoHeight),
        naturalWidth: el.videoWidth,
        naturalHeight: el.videoHeight,
      };
    } catch (err) {
      return {
        ok: false,
        reason: isSecurityError(err) ? (el.mediaKeys ? 'drm-protected' : 'cors-tainted') : 'error',
      };
    }
  }

  if (!el.complete || el.naturalWidth <= 0 || el.naturalHeight <= 0) {
    return { ok: false, reason: 'not-loaded' };
  }
  const { naturalWidth, naturalHeight } = el;
  const src = el.currentSrc || el.src || '';

  let tainted = false;
  try {
    return { ok: true, dataUrl: drawToDataUrl(el, naturalWidth, naturalHeight), naturalWidth, naturalHeight };
  } catch (err) {
    if (isSecurityError(err)) tainted = true;
    else if (!src) return { ok: false, reason: 'error' };
  }

  if (!src) return { ok: false, reason: tainted ? 'cors-tainted' : 'error' };
  if (src.startsWith('data:image/')) return { ok: true, dataUrl: src, naturalWidth, naturalHeight };

  try {
    let sameOrigin = false;
    try {
      sameOrigin = new URL(src, window.location.href).origin === window.location.origin;
    } catch {}
    const res = await fetch(src, {
      mode: sameOrigin ? 'same-origin' : 'cors',
      credentials: sameOrigin ? 'same-origin' : 'omit',
    });
    if (!res.ok) return { ok: false, reason: tainted ? 'cors-tainted' : 'error' };
    return { ok: true, dataUrl: await blobToDataUrl(await res.blob()), naturalWidth, naturalHeight };
  } catch (err) {
    return {
      ok: false,
      reason: tainted || isSecurityError(err) || err instanceof TypeError ? 'cors-tainted' : 'error',
    };
  }
}

export const tryDirectImageRead = (img: HTMLImageElement): Promise<DirectImageReadResult> =>
  tryDirectMediaRead(img);
