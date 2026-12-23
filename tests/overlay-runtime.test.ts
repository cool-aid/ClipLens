// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { findMediaBySrcUrl } from '../entrypoints/overlay-runtime';

describe('findMediaBySrcUrl (on-demand injection target lookup)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  });

  it('matches an image by srcUrl when multiple images exist', () => {
    const img1 = document.createElement('img');
    img1.src = 'https://example.com/a.png';
    const img2 = document.createElement('img');
    img2.src = 'https://example.com/b.png';
    document.body.append(img1, img2);

    expect(findMediaBySrcUrl('https://example.com/b.png', 'image')).toBe(img2);
  });

  it('matches a video via child <source> element', () => {
    const img = document.createElement('img');
    img.src = 'https://example.com/thumb.png';
    const video = document.createElement('video');
    const source = document.createElement('source');
    source.src = 'https://example.com/clip.mp4';
    video.appendChild(source);
    document.body.append(img, video);

    expect(findMediaBySrcUrl('https://example.com/clip.mp4', 'video')).toBe(video);
  });

  it('falls back to the sole video when srcUrl is missing (e.g. MSE blob)', () => {
    const img1 = document.createElement('img');
    img1.src = 'https://example.com/1.png';
    const img2 = document.createElement('img');
    img2.src = 'https://example.com/2.png';
    const video = document.createElement('video');
    document.body.append(img1, img2, video);

    expect(findMediaBySrcUrl(undefined, 'video')).toBe(video);
  });

  it('prefers the visible duplicate when multiple images share the same srcUrl', () => {
    const hidden = document.createElement('img');
    hidden.src = 'https://example.com/logo.png';
    hidden.getBoundingClientRect = () => new DOMRect(0, -500, 100, 100);

    const visible = document.createElement('img');
    visible.src = 'https://example.com/logo.png';
    visible.getBoundingClientRect = () => new DOMRect(100, 100, 200, 100);

    document.body.append(hidden, visible);

    expect(findMediaBySrcUrl('https://example.com/logo.png', 'image')).toBe(visible);
  });
});
