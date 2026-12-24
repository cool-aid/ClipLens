// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OverlayController } from '../lib/overlay/controller';
import {
  MARQUEE_ROOT_ID,
  MarqueeController,
  MIN_ROI_SIZE_PX,
} from '../lib/overlay/marquee';
import { selectAllLineSpans } from '../lib/overlay/selection';
import { OVERLAY_ROOT_ID, OVERLAY_STYLES } from '../lib/overlay/styles';
import type { OcrLine, OcrResult } from '../lib/types';

function makeLine(text: string, x: number, y: number, w = 120, h = 24): OcrLine {
  return {
    text,
    bbox: { x, y, width: w, height: h },
    quad: [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
    angle: 0,
    orientation: 'horizontal',
    confidence: 0.99,
    words: [],
  };
}

function makeOcrResult(texts: string[], width = 400, height = 300): OcrResult {
  const lines = texts.map((text, idx) => makeLine(text, 20, 20 + idx * 36));
  return {
    imageWidth: width,
    imageHeight: height,
    blocks: lines.length
      ? [
          {
            orientation: 'horizontal',
            bbox: { x: 20, y: 20, width: 120, height: lines.length * 36 },
            lines,
          },
        ]
      : [],
    lines,
    backend: 'wasm',
    durationMs: 12,
  };
}

function mockElementRect(
  el: HTMLElement,
  rect: { left: number; top: number; width: number; height: number },
): void {
  el.getBoundingClientRect = () =>
    ({
      x: rect.left,
      y: rect.top,
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      width: rect.width,
      height: rect.height,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe('selectAllLineSpans', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    window.getSelection()?.removeAllRanges();
  });

  it('selects across multiple spans in reading order and fires selectionchange', () => {
    const s1 = document.createElement('span');
    s1.textContent = 'First line';
    const s2 = document.createElement('span');
    s2.textContent = '';
    const s3 = document.createElement('span');
    s3.textContent = 'Second line';

    const chrome = document.createElement('button');
    chrome.textContent = 'Select All';

    document.body.append(s1, s2, s3, chrome);

    let selectionChangeCount = 0;
    const onSelectionChange = () => {
      selectionChangeCount += 1;
    };
    document.addEventListener('selectionchange', onSelectionChange);

    try {
      const ok = selectAllLineSpans([s1, s2, s3]);
      expect(ok).toBe(true);
      expect(selectionChangeCount).toBeGreaterThanOrEqual(1);

      const selected = window.getSelection()?.toString() ?? '';
      expect(selected).toContain('First line');
      expect(selected).toContain('Second line');
      expect(selected).not.toContain('Select All');
    } finally {
      document.removeEventListener('selectionchange', onSelectionChange);
    }
  });

  it('returns false when no non-empty text nodes exist', () => {
    const emptySpan = document.createElement('span');
    document.body.appendChild(emptySpan);
    expect(selectAllLineSpans([])).toBe(false);
    expect(selectAllLineSpans([emptySpan])).toBe(false);
  });
});

describe('OverlayController Select All, video invalidation, ROI, and fullscreen', () => {
  let controller: OverlayController;

  beforeEach(() => {
    document.body.replaceChildren();
    window.getSelection()?.removeAllRanges();
    controller = new OverlayController();
  });

  afterEach(() => {
    controller.dismiss();
    vi.restoreAllMocks();
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: null,
    });
  });

  it('hides Select All in loading, empty, and error states and reveals it only when lines mount', () => {
    const img = document.createElement('img');
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
    mockElementRect(img, { left: 10, top: 20, width: 400, height: 300 });
    document.body.appendChild(img);

    controller.startLoading(img, 1);
    const root = document.getElementById(OVERLAY_ROOT_ID)!;
    const selectAllBtn = root.querySelector('.cliplens-select-all') as HTMLButtonElement;
    const closeBtn = root.querySelector('.cliplens-close') as HTMLButtonElement;

    expect(root.getAttribute('data-cliplens-state')).toBe('loading');
    expect(selectAllBtn.hidden).toBe(true);
    expect(closeBtn.hidden).toBe(false);

    // Empty result keeps Select All hidden
    controller.renderResult(1, makeOcrResult([]));
    expect(root.getAttribute('data-cliplens-state')).toBe('empty');
    expect(selectAllBtn.hidden).toBe(true);

    // Error notice keeps Select All hidden
    controller.showNotice(1, 'OCR failed', 'error');
    expect(root.getAttribute('data-cliplens-state')).toBe('error');
    expect(selectAllBtn.hidden).toBe(true);

    // Ready result with >= 1 lines reveals Select All
    controller.renderResult(1, makeOcrResult(['Hello world', 'Line two']));
    expect(root.getAttribute('data-cliplens-state')).toBe('ready');
    expect(selectAllBtn.hidden).toBe(false);
  });

  it('clicking Select All selects all .cliplens-line text, excludes chrome, guards mousedown, and fires selectionchange', () => {
    const img = document.createElement('img');
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
    mockElementRect(img, { left: 0, top: 0, width: 400, height: 300 });
    document.body.appendChild(img);

    controller.startLoading(img, 7);
    controller.renderResult(7, makeOcrResult(['Alpha line', 'Beta line']));

    const root = document.getElementById(OVERLAY_ROOT_ID)!;
    const selectAllBtn = root.querySelector('.cliplens-select-all') as HTMLButtonElement;

    // mousedown must be defaultPrevented and stopped from propagating
    let hostSawMouseDown = false;
    const onBodyMouseDown = () => {
      hostSawMouseDown = true;
    };
    document.body.addEventListener('mousedown', onBodyMouseDown);

    const mouseDownEvent = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    selectAllBtn.dispatchEvent(mouseDownEvent);
    expect(mouseDownEvent.defaultPrevented).toBe(true);
    expect(hostSawMouseDown).toBe(false);
    document.body.removeEventListener('mousedown', onBodyMouseDown);

    // click populates native Selection across all line spans without chrome text
    let selectionChanges = 0;
    const onSelectionChange = () => {
      selectionChanges += 1;
    };
    document.addEventListener('selectionchange', onSelectionChange);

    try {
      const clickEvent = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      selectAllBtn.dispatchEvent(clickEvent);

      expect(clickEvent.defaultPrevented).toBe(true);
      expect(selectionChanges).toBeGreaterThanOrEqual(1);

      const selected = window.getSelection()?.toString() ?? '';
      expect(selected).toContain('Alpha line');
      expect(selected).toContain('Beta line');
      expect(selected).not.toContain('Select All');
      expect(selected).not.toContain('×');
    } finally {
      document.removeEventListener('selectionchange', onSelectionChange);
    }
  });

  it.each(['play', 'seeking', 'emptied'] as const)(
    'dismisses overlay and invalidates in-flight request when video fires %s',
    (eventName) => {
      const video = document.createElement('video');
      Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
      Object.defineProperty(video, 'videoHeight', { value: 360, configurable: true });
      mockElementRect(video, { left: 20, top: 30, width: 640, height: 360 });
      document.body.appendChild(video);

      controller.startLoading(video, 42);
      expect(controller.isActive()).toBe(true);
      expect(controller.getTargetImage()).toBeNull();
      expect(controller.getTargetElement()).toBe(video);
      expect(document.getElementById(OVERLAY_ROOT_ID)).not.toBeNull();

      video.dispatchEvent(new Event(eventName));

      expect(controller.isActive()).toBe(false);
      expect(controller.getActiveRequestId()).toBeNull();
      expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();

      // Late OCR result for invalidated requestId is ignored
      controller.renderResult(42, makeOcrResult(['Stale text']));
      expect(controller.isActive()).toBe(false);
      expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
    },
  );

  it('supports ROI sessions and top-layer fullscreen mounting', () => {
    const fsHost = document.createElement('div');
    document.body.appendChild(fsHost);
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: fsHost,
    });

    controller.startLoadingRoi({ x: 50, y: 60, width: 200, height: 120 }, 99);
    expect(controller.isActive()).toBe(true);
    expect(controller.getTargetElement()).toBeNull();

    const root = document.getElementById(OVERLAY_ROOT_ID)!;
    expect(root.parentElement).toBe(fsHost);
    expect(root.getAttribute('data-cliplens-mode')).toBe('roi');
    expect(root.style.left).toBe('50px');
    expect(root.style.top).toBe('60px');
    expect(root.style.width).toBe('200px');
    expect(root.style.height).toBe('120px');

    controller.renderResult(99, makeOcrResult(['ROI text'], 200, 120));
    const selectAllBtn = root.querySelector('.cliplens-select-all') as HTMLButtonElement;
    expect(selectAllBtn.hidden).toBe(false);

    // Exiting fullscreen dismisses the ROI overlay cleanly (browser consumes Esc on fullscreen exit)
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: null,
    });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(controller.isActive()).toBe(false);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });

  it('dismisses overlay on Escape and clears selection inside the overlay', () => {
    controller.startLoadingRoi({ x: 20, y: 20, width: 200, height: 120 }, 101);
    controller.renderResult(101, makeOcrResult(['Selected text'], 200, 120));

    expect(controller.selectAll()).toBe(true);
    expect(window.getSelection()?.toString()).toContain('Selected text');

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );

    expect(controller.isActive()).toBe(false);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
    expect(window.getSelection()?.toString() ?? '').toBe('');
  });

  it('dismisses an active ROI overlay on popstate navigation', () => {
    controller.startLoadingRoi({ x: 20, y: 20, width: 200, height: 120 }, 102);
    controller.renderResult(102, makeOcrResult(['Modal text'], 200, 120));

    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(controller.isActive()).toBe(false);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });

  it('dismisses an active ROI overlay on page scroll and clears owned selection', () => {
    controller.startLoadingRoi({ x: 20, y: 20, width: 200, height: 120 }, 103);
    controller.renderResult(103, makeOcrResult(['Scrolled ROI text'], 200, 120));

    expect(controller.selectAll()).toBe(true);
    expect(window.getSelection()?.toString()).toContain('Scrolled ROI text');

    document.dispatchEvent(new Event('scroll'));

    expect(controller.isActive()).toBe(false);
    expect(controller.getActiveRequestId()).toBeNull();
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
    expect(window.getSelection()?.toString() ?? '').toBe('');
  });

  it('dismisses ROI overlay when an overlapping scrollable container scrolls, but ignores unrelated containers', () => {
    const sidebar = document.createElement('div');
    mockElementRect(sidebar, { left: 400, top: 20, width: 200, height: 300 });
    const mainScroller = document.createElement('div');
    mockElementRect(mainScroller, { left: 0, top: 0, width: 350, height: 500 });
    document.body.append(sidebar, mainScroller);

    controller.startLoadingRoi({ x: 50, y: 60, width: 200, height: 120 }, 104);
    controller.renderResult(104, makeOcrResult(['SPA ROI text'], 200, 120));

    // Unrelated non-overlapping scrollable container does not dismiss ROI
    sidebar.dispatchEvent(new Event('scroll'));
    expect(controller.isActive()).toBe(true);
    expect(document.getElementById(OVERLAY_ROOT_ID)).not.toBeNull();

    // Overlapping scroll container dismisses ROI
    mainScroller.dispatchEvent(new Event('scroll'));
    expect(controller.isActive()).toBe(false);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });

  it('keeps an element-bound image overlay active on page scroll', () => {
    const img = document.createElement('img');
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
    mockElementRect(img, { left: 10, top: 20, width: 400, height: 300 });
    document.body.appendChild(img);

    controller.startLoading(img, 105);
    controller.renderResult(105, makeOcrResult(['Anchored image text'], 400, 300));

    document.dispatchEvent(new Event('scroll'));

    expect(controller.isActive()).toBe(true);
    expect(document.getElementById(OVERLAY_ROOT_ID)).not.toBeNull();
  });

  it('mounts in document.body with popover="manual" when a <video> is directly fullscreen', () => {
    const showPopoverSpy = vi.fn();
    const hidePopoverSpy = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      writable: true,
      value: showPopoverSpy,
    });
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', {
      configurable: true,
      writable: true,
      value: hidePopoverSpy,
    });

    try {
      const video = document.createElement('video');
      Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
      Object.defineProperty(video, 'videoHeight', { value: 360, configurable: true });
      mockElementRect(video, { left: 0, top: 0, width: 640, height: 360 });
      document.body.appendChild(video);

      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: video,
      });

      controller.startLoading(video, 55);

      const root = document.getElementById(OVERLAY_ROOT_ID)!;
      expect(root.parentElement).toBe(document.body);
      expect(video.contains(root)).toBe(false);
      expect(root.getAttribute('popover')).toBe('manual');
      expect(showPopoverSpy).toHaveBeenCalledTimes(1);

      // Exiting fullscreen removes popover attribute and calls hidePopover
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: null,
      });
      document.dispatchEvent(new Event('fullscreenchange'));

      expect(hidePopoverSpy).toHaveBeenCalledTimes(1);
      expect(root.hasAttribute('popover')).toBe(false);
      expect(root.parentElement).toBe(document.body);

      // Re-entering direct <video> fullscreen while overlay is active re-promotes popover
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: video,
      });
      document.dispatchEvent(new Event('fullscreenchange'));

      expect(root.parentElement).toBe(document.body);
      expect(root.getAttribute('popover')).toBe('manual');
      expect(showPopoverSpy).toHaveBeenCalledTimes(2);
    } finally {
      delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover;
      delete (HTMLElement.prototype as { hidePopover?: unknown }).hidePopover;
    }
  });

  it('toggles visibility and pointer-events via setHiddenForCapture', () => {
    const img = document.createElement('img');
    Object.defineProperty(img, 'naturalWidth', { value: 300, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 200, configurable: true });
    mockElementRect(img, { left: 0, top: 0, width: 300, height: 200 });
    document.body.appendChild(img);

    controller.startLoading(img, 88);
    const root = document.getElementById(OVERLAY_ROOT_ID)!;

    controller.setHiddenForCapture(true);
    expect(root.style.visibility).toBe('hidden');
    expect(root.style.pointerEvents).toBe('none');
    expect(root.getAttribute('data-cliplens-capture-hidden')).toBe('true');

    controller.setHiddenForCapture(false);
    expect(root.style.visibility).toBe('');
    expect(root.style.pointerEvents).toBe('');
    expect(root.hasAttribute('data-cliplens-capture-hidden')).toBe(false);
  });

  it('does not override inline left/top positioning with inset: auto !important', () => {
    expect(OVERLAY_STYLES).not.toContain('inset: auto !important');
    expect(OVERLAY_STYLES).toContain('right: auto !important');
    expect(OVERLAY_STYLES).toContain('bottom: auto !important');
  });

  it('keeps ::selection separate from vendor pseudo-elements so Chrome does not drop the rule', () => {
    expect(OVERLAY_STYLES).toMatch(/\.cliplens-line::selection\s*\{/);
    expect(OVERLAY_STYLES).not.toMatch(/::selection\s*,.*::-moz-selection/);
  });

  it('marks element vs roi mode on the overlay root and styles persistent ROI selection box frame', () => {
    const img = document.createElement('img');
    Object.defineProperty(img, 'naturalWidth', { value: 300, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 200, configurable: true });
    mockElementRect(img, { left: 0, top: 0, width: 300, height: 200 });
    document.body.appendChild(img);

    controller.startLoading(img, 11);
    expect(document.getElementById(OVERLAY_ROOT_ID)?.getAttribute('data-cliplens-mode')).toBe(
      'element',
    );

    controller.startLoadingRoi({ x: 30, y: 40, width: 220, height: 110 }, 12);
    const roiRoot = document.getElementById(OVERLAY_ROOT_ID)!;
    expect(roiRoot.getAttribute('data-cliplens-mode')).toBe('roi');

    controller.renderResult(12, makeOcrResult(['Persistent ROI'], 220, 110));
    expect(roiRoot.getAttribute('data-cliplens-mode')).toBe('roi');
    expect(roiRoot.getAttribute('data-cliplens-state')).toBe('ready');

    expect(OVERLAY_STYLES).toContain(`#${OVERLAY_ROOT_ID}[data-cliplens-mode="roi"]::after`);
    expect(OVERLAY_STYLES).toContain('pointer-events: none !important;');
  });
});

describe('MarqueeController', () => {
  let marquee: MarqueeController;
  let rafQueue: FrameRequestCallback[];
  let nextRafId: number;

  beforeEach(() => {
    document.body.replaceChildren();
    marquee = new MarqueeController();
    rafQueue = [];
    nextRafId = 1;

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return nextRafId++;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      void id;
      rafQueue = [];
    });
  });

  afterEach(() => {
    marquee.cancel();
    vi.restoreAllMocks();
  });

  function flushNextRaf(): void {
    const callbacks = rafQueue.splice(0, rafQueue.length);
    for (const cb of callbacks) {
      cb(performance.now());
    }
  }

  it('cancels on Escape and invokes onCancel', () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();

    marquee.start({ onComplete, onCancel });
    expect(marquee.isActive()).toBe(true);
    expect(document.getElementById(MARQUEE_ROOT_ID)).not.toBeNull();

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );

    expect(marquee.isActive()).toBe(false);
    expect(document.getElementById(MARQUEE_ROOT_ID)).toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('cancels on right-click (contextmenu) with preventDefault', () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();

    marquee.start({ onComplete, onCancel });

    const ctxEvent = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    window.dispatchEvent(ctxEvent);

    expect(ctxEvent.defaultPrevented).toBe(true);
    expect(marquee.isActive()).toBe(false);
    expect(document.getElementById(MARQUEE_ROOT_ID)).toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('ignores tiny drags smaller than 8x8 CSS pixels without invoking onComplete', () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();

    marquee.start({ onComplete, onCancel });
    const root = document.getElementById(MARQUEE_ROOT_ID)!;

    root.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 100,
        clientY: 100,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        clientX: 100 + MIN_ROI_SIZE_PX - 1,
        clientY: 100 + MIN_ROI_SIZE_PX - 1,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 100 + MIN_ROI_SIZE_PX - 1,
        clientY: 100 + MIN_ROI_SIZE_PX - 1,
      }),
    );

    expect(marquee.isActive()).toBe(false);
    expect(document.getElementById(MARQUEE_ROOT_ID)).toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('removes scrim immediately on valid drag and waits 2 animation frames before calling onComplete', () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();

    marquee.start({ onComplete, onCancel });
    const root = document.getElementById(MARQUEE_ROOT_ID)!;
    const box = root.querySelector('.cliplens-marquee-box') as HTMLDivElement;

    root.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 250,
        clientY: 200,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        clientX: 50,
        clientY: 80,
      }),
    );

    expect(root.getAttribute('data-dragging')).toBe('true');
    expect(box.style.left).toBe('50px');
    expect(box.style.top).toBe('80px');
    expect(box.style.width).toBe('200px');
    expect(box.style.height).toBe('120px');

    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 50,
        clientY: 80,
      }),
    );

    // Scrim DOM is gone immediately, before rAFs flush
    expect(document.getElementById(MARQUEE_ROOT_ID)).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();

    // Frame 1: still waiting
    flushNextRaf();
    expect(onComplete).not.toHaveBeenCalled();

    // Frame 2: fires onComplete with normalized Rect
    flushNextRaf();
    expect(marquee.isActive()).toBe(false);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({
      x: 50,
      y: 80,
      width: 200,
      height: 120,
    });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('mounts marquee in document.body with popover="manual" during direct <video> fullscreen', () => {
    const showPopoverSpy = vi.fn();
    const hidePopoverSpy = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      writable: true,
      value: showPopoverSpy,
    });
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', {
      configurable: true,
      writable: true,
      value: hidePopoverSpy,
    });

    try {
      const video = document.createElement('video');
      document.body.appendChild(video);
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: video,
      });

      marquee.start({ onComplete: vi.fn() });
      const root = document.getElementById(MARQUEE_ROOT_ID)!;
      expect(root.parentElement).toBe(document.body);
      expect(video.contains(root)).toBe(false);
      expect(root.getAttribute('popover')).toBe('manual');
      expect(showPopoverSpy).toHaveBeenCalledTimes(1);

      marquee.cancel();
      expect(hidePopoverSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: null,
      });
      delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover;
      delete (HTMLElement.prototype as { hidePopover?: unknown }).hidePopover;
    }
  });

  it('cancels active marquee when exiting fullscreen', () => {
    const fsHost = document.createElement('div');
    document.body.appendChild(fsHost);
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: fsHost,
    });

    const onCancel = vi.fn();
    marquee.start({ onComplete: vi.fn(), onCancel });
    expect(marquee.isActive()).toBe(true);

    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: null,
    });
    document.dispatchEvent(new Event('fullscreenchange'));

    expect(marquee.isActive()).toBe(false);
    expect(document.getElementById(MARQUEE_ROOT_ID)).toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
