import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractImageMetrics,
  extractMediaMetrics,
  tryDirectImageRead,
  tryDirectMediaRead,
} from '../lib/acquisition';

function mockBoundingRect(el: Element, rect: DOMRectInit): void {
  const x = rect.x ?? 0;
  const y = rect.y ?? 0;
  const width = rect.width ?? 0;
  const height = rect.height ?? 0;
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('extractMediaMetrics', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('defaults <video> object-fit to contain when computed style is empty and skips proxy background lookup', () => {
    const wrapper = document.createElement('div');
    wrapper.style.backgroundImage = 'url("https://example.com/poster.png")';
    wrapper.style.backgroundSize = 'cover';

    const video = document.createElement('video');
    video.style.opacity = '0';
    Object.defineProperty(video, 'videoWidth', { value: 1920, configurable: true });
    Object.defineProperty(video, 'videoHeight', { value: 1080, configurable: true });
    mockBoundingRect(video, { x: 10, y: 20, width: 640, height: 360 });

    wrapper.appendChild(video);
    document.body.appendChild(wrapper);

    const metrics = extractMediaMetrics(video);
    expect(metrics.naturalWidth).toBe(1920);
    expect(metrics.naturalHeight).toBe(1080);
    expect(metrics.contentBox).toEqual({ x: 10, y: 20, width: 640, height: 360 });
    expect(metrics.objectFit).toBe('contain');
    expect(metrics.objectPosition).toBe('50% 50%');
  });

  it('respects explicit <video> object-fit and subtracts border/padding from contentBox', () => {
    const video = document.createElement('video');
    video.style.objectFit = 'cover';
    video.style.objectPosition = '25% 75%';
    video.style.borderLeftWidth = '4px';
    video.style.borderRightWidth = '4px';
    video.style.borderTopWidth = '2px';
    video.style.borderBottomWidth = '2px';
    video.style.paddingLeft = '6px';
    video.style.paddingRight = '6px';
    video.style.paddingTop = '8px';
    video.style.paddingBottom = '8px';

    Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
    Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });
    mockBoundingRect(video, { x: 50, y: 100, width: 420, height: 320 });

    document.body.appendChild(video);

    const metrics = extractMediaMetrics(video);
    expect(metrics.objectFit).toBe('cover');
    expect(metrics.objectPosition).toBe('25% 75%');
    expect(metrics.contentBox).toEqual({
      x: 60,
      y: 110,
      width: 400,
      height: 300,
    });
  });

  it('keeps <img> default object-fit as fill and resolves proxy background-image fit when opacity is 0', () => {
    const wrapper = document.createElement('div');
    wrapper.style.backgroundImage = 'url("https://example.com/photo.jpg")';
    wrapper.style.backgroundSize = 'contain';
    wrapper.style.backgroundPosition = '0% 100%';

    const img = document.createElement('img');
    img.style.opacity = '0';
    Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 600, configurable: true });
    mockBoundingRect(img, { x: 0, y: 0, width: 400, height: 400 });

    wrapper.appendChild(img);
    document.body.appendChild(wrapper);

    const metrics = extractImageMetrics(img);
    expect(metrics.objectFit).toBe('contain');
    expect(metrics.objectPosition).toBe('0% 100%');
  });
});

describe('tryDirectMediaRead', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('returns not-loaded for <video> before HAVE_CURRENT_DATA or with zero video dimensions', async () => {
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 1, configurable: true });
    Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
    Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });

    expect(await tryDirectMediaRead(video)).toEqual({
      ok: false,
      reason: 'not-loaded',
    });

    Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(video, 'videoWidth', { value: 0, configurable: true });

    expect(await tryDirectMediaRead(video)).toEqual({
      ok: false,
      reason: 'not-loaded',
    });
  });

  it('draws origin-clean <video> frame at intrinsic videoWidth x videoHeight without fetching', async () => {
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 2, configurable: true });
    Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
    Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });

    const drawImage = vi.fn();
    const toDataURL = vi.fn(() => 'data:image/png;base64,VIDEOFRAME');
    const createdCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toDataURL,
    } as unknown as HTMLCanvasElement;

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        return createdCanvas;
      }
      return origCreateElement(tagName);
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const result = await tryDirectMediaRead(video);
    expect(result).toEqual({
      ok: true,
      dataUrl: 'data:image/png;base64,VIDEOFRAME',
      naturalWidth: 1280,
      naturalHeight: 720,
    });
    expect(createdCanvas.width).toBe(1280);
    expect(createdCanvas.height).toBe(720);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1280, 720);
    expect(toDataURL).toHaveBeenCalledWith('image/png');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns cors-tainted on SecurityError for cross-origin <video> without mediaKeys and never calls fetch', async () => {
    const video = document.createElement('video');
    video.src = 'https://cdn.example.com/clip.mp4';
    Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
    Object.defineProperty(video, 'videoHeight', { value: 360, configurable: true });
    Object.defineProperty(video, 'mediaKeys', { value: null, configurable: true });

    const createdCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage: vi.fn() })),
      toDataURL: vi.fn(() => {
        throw new DOMException('Tainted canvases may not be exported.', 'SecurityError');
      }),
    } as unknown as HTMLCanvasElement;

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        return createdCanvas;
      }
      return origCreateElement(tagName);
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const result = await tryDirectMediaRead(video);
    expect(result).toEqual({ ok: false, reason: 'cors-tainted' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns drm-protected on SecurityError when <video>.mediaKeys is active', async () => {
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(video, 'videoWidth', { value: 1920, configurable: true });
    Object.defineProperty(video, 'videoHeight', { value: 1080, configurable: true });
    Object.defineProperty(video, 'mediaKeys', {
      value: { keySystem: 'com.widevine.alpha' },
      configurable: true,
    });

    const createdCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage: vi.fn() })),
      toDataURL: vi.fn(() => {
        throw new DOMException('SecurityError', 'SecurityError');
      }),
    } as unknown as HTMLCanvasElement;

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        return createdCanvas;
      }
      return origCreateElement(tagName);
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const result = await tryDirectMediaRead(video);
    expect(result).toEqual({ ok: false, reason: 'drm-protected' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('preserves tryDirectImageRead behavior for <img> elements', async () => {
    const img = document.createElement('img');
    Object.defineProperty(img, 'complete', { value: false, configurable: true });

    expect(await tryDirectImageRead(img)).toEqual({
      ok: false,
      reason: 'not-loaded',
    });
  });
});
