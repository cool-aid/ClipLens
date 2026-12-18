import { describe, expect, it } from 'vitest';
import {
  computeOverlayClipBox,
  computeRenderedImageRect,
  computeRoiBoxMetrics,
  computeRoiViewportCropMapping,
  computeViewportCropMapping,
  mapCropQuadToNatural,
  mapCropRectToNatural,
  mapNaturalLineToViewport,
  parseObjectPosition,
} from '../lib/geometry';
import type { ImageBoxMetrics, Quad, Rect } from '../lib/types';

function makeMetrics(overrides: Partial<ImageBoxMetrics> = {}): ImageBoxMetrics {
  return {
    naturalWidth: 1000,
    naturalHeight: 500,
    contentBox: { x: 100, y: 50, width: 400, height: 400 },
    objectFit: 'contain',
    objectPosition: '50% 50%',
    devicePixelRatio: 1,
    viewportWidth: 1280,
    viewportHeight: 800,
    ...overrides,
  };
}

describe('parseObjectPosition', () => {
  it('handles percentage pairs', () => {
    expect(parseObjectPosition('50% 50%', 400, 300, 200, 100)).toEqual({
      x: 100,
      y: 100,
    });
    expect(parseObjectPosition('0% 100%', 400, 300, 200, 100)).toEqual({
      x: 0,
      y: 200,
    });
    expect(parseObjectPosition('25% 75%', 400, 300, 200, 100)).toEqual({
      x: 50,
      y: 150,
    });
  });

  it('handles pixel length pairs and unitless zero', () => {
    expect(parseObjectPosition('10px 20px', 400, 300, 200, 100)).toEqual({
      x: 10,
      y: 20,
    });
    expect(parseObjectPosition('-15px 5.5px', 400, 300, 200, 100)).toEqual({
      x: -15,
      y: 5.5,
    });
    expect(parseObjectPosition('0 0', 400, 300, 200, 100)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('handles keyword pairs including swapped vertical-first order', () => {
    expect(parseObjectPosition('left top', 400, 300, 200, 100)).toEqual({
      x: 0,
      y: 0,
    });
    expect(parseObjectPosition('right bottom', 400, 300, 200, 100)).toEqual({
      x: 200,
      y: 200,
    });
    expect(parseObjectPosition('top left', 400, 300, 200, 100)).toEqual({
      x: 0,
      y: 0,
    });
    expect(parseObjectPosition('bottom right', 400, 300, 200, 100)).toEqual({
      x: 200,
      y: 200,
    });
    expect(parseObjectPosition('center left', 400, 300, 200, 100)).toEqual({
      x: 0,
      y: 100,
    });
  });

  it('handles single-value shorthands', () => {
    expect(parseObjectPosition('left', 400, 300, 200, 100)).toEqual({
      x: 0,
      y: 100,
    });
    expect(parseObjectPosition('right', 400, 300, 200, 100)).toEqual({
      x: 200,
      y: 100,
    });
    expect(parseObjectPosition('top', 400, 300, 200, 100)).toEqual({
      x: 100,
      y: 0,
    });
    expect(parseObjectPosition('bottom', 400, 300, 200, 100)).toEqual({
      x: 100,
      y: 200,
    });
    expect(parseObjectPosition('center', 400, 300, 200, 100)).toEqual({
      x: 100,
      y: 100,
    });
    expect(parseObjectPosition('25%', 400, 300, 200, 100)).toEqual({
      x: 50,
      y: 100,
    });
    expect(parseObjectPosition('12px', 400, 300, 200, 100)).toEqual({
      x: 12,
      y: 100,
    });
  });

  it('handles 4-value edge-offset syntax and empty fallback', () => {
    expect(
      parseObjectPosition('right 10px bottom 20px', 400, 300, 200, 100),
    ).toEqual({
      x: 190,
      y: 180,
    });
    expect(parseObjectPosition('', 400, 300, 200, 100)).toEqual({
      x: 100,
      y: 100,
    });
  });
});

describe('computeRenderedImageRect', () => {
  it('computes exact rect for object-fit: fill', () => {
    const rect = computeRenderedImageRect(
      makeMetrics({ objectFit: 'fill', objectPosition: '50% 50%' }),
    );
    expect(rect).toEqual({ x: 100, y: 50, width: 400, height: 400 });
  });

  it('computes exact rect for object-fit: contain with object-position', () => {
    // 1000x500 inside 400x400 -> 400x200 centered vertically
    expect(
      computeRenderedImageRect(
        makeMetrics({ objectFit: 'contain', objectPosition: '50% 50%' }),
      ),
    ).toEqual({ x: 100, y: 150, width: 400, height: 200 });

    // bottom-aligned
    expect(
      computeRenderedImageRect(
        makeMetrics({ objectFit: 'contain', objectPosition: '0% 100%' }),
      ),
    ).toEqual({ x: 100, y: 250, width: 400, height: 200 });
  });

  it('computes exact rect for object-fit: cover with object-position', () => {
    // 1000x500 inside 400x400 -> scale = max(0.4, 0.8) = 0.8 -> 800x400
    // centered: x = 100 + (400 - 800) * 0.5 = -100
    expect(
      computeRenderedImageRect(
        makeMetrics({ objectFit: 'cover', objectPosition: '50% 50%' }),
      ),
    ).toEqual({ x: -100, y: 50, width: 800, height: 400 });

    // left-aligned: x = 100
    expect(
      computeRenderedImageRect(
        makeMetrics({ objectFit: 'cover', objectPosition: 'left top' }),
      ),
    ).toEqual({ x: 100, y: 50, width: 800, height: 400 });

    // right-aligned: x = 100 + (400 - 800) = -300
    expect(
      computeRenderedImageRect(
        makeMetrics({ objectFit: 'cover', objectPosition: '100% 50%' }),
      ),
    ).toEqual({ x: -300, y: 50, width: 800, height: 400 });
  });

  it('computes exact rect for object-fit: none', () => {
    // 1000x500 unscaled inside 400x400 centered -> x = 100 - 300 = -200, y = 50 - 50 = 0
    expect(
      computeRenderedImageRect(
        makeMetrics({ objectFit: 'none', objectPosition: '50% 50%' }),
      ),
    ).toEqual({ x: -200, y: 0, width: 1000, height: 500 });
  });

  it('computes exact rect for object-fit: scale-down (both downscaled and unscaled)', () => {
    // Larger than container -> acts like contain (400x200)
    expect(
      computeRenderedImageRect(
        makeMetrics({ objectFit: 'scale-down', objectPosition: '50% 50%' }),
      ),
    ).toEqual({ x: 100, y: 150, width: 400, height: 200 });

    // Smaller than container -> acts like none (200x100 centered in 400x400)
    expect(
      computeRenderedImageRect(
        makeMetrics({
          naturalWidth: 200,
          naturalHeight: 100,
          objectFit: 'scale-down',
          objectPosition: '50% 50%',
        }),
      ),
    ).toEqual({ x: 200, y: 200, width: 200, height: 100 });
  });

  it('guards against zero natural or contentBox dimensions', () => {
    expect(
      computeRenderedImageRect(makeMetrics({ naturalWidth: 0 })),
    ).toEqual({ x: 100, y: 50, width: 0, height: 0 });
  });
});

describe('computeOverlayClipBox', () => {
  it('returns contentBox unchanged when fully inside viewport', () => {
    const metrics = makeMetrics();
    expect(computeOverlayClipBox(metrics)).toEqual(metrics.contentBox);
  });

  it('clamps contentBox to viewport edges when partially scrolled offscreen', () => {
    const metrics = makeMetrics({
      contentBox: { x: -50, y: 700, width: 300, height: 200 },
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(computeOverlayClipBox(metrics)).toEqual({
      x: 0,
      y: 700,
      width: 250,
      height: 100,
    });
  });

  it('returns zero-size rect when completely offscreen', () => {
    const metrics = makeMetrics({
      contentBox: { x: -500, y: -500, width: 200, height: 200 },
    });
    const box = computeOverlayClipBox(metrics);
    expect(box.width).toBe(0);
    expect(box.height).toBe(0);
  });
});

describe('computeViewportCropMapping and Path B natural round-trip', () => {
  it('returns null when image has zero visible area in viewport', () => {
    expect(
      computeViewportCropMapping(
        makeMetrics({
          contentBox: { x: 1400, y: 100, width: 400, height: 400 },
        }),
      ),
    ).toBeNull();
  });

  it('computes DPR=2 crop mapping and round-trips quad and rect to natural coords under cover + scroll', () => {
    // Natural 1000x500, contentBox 400x400 partially scrolled off left (-100..300)
    // objectFit: cover -> rendered is 800x400 centered at contentBox (-300..500, 50..450)
    // Visible intersection of contentBox (-100..300), rendered (-300..500), viewport (0..1280):
    //   visibleCss = { x: 0, y: 50, width: 300, height: 400 }
    // DPR = 2 -> captureCropPx = { x: 0, y: 100, width: 600, height: 800 }
    // cssToNaturalX = 1000 / 800 = 1.25, cssToNaturalY = 500 / 400 = 1.25
    // naturalRegion.x = (0 - (-300)) * 1.25 = 375
    // naturalRegion.y = (50 - 50) * 1.25 = 0
    // naturalRegion.width = 300 * 1.25 = 375
    // naturalRegion.height = 400 * 1.25 = 500
    const metrics = makeMetrics({
      naturalWidth: 1000,
      naturalHeight: 500,
      contentBox: { x: -100, y: 50, width: 400, height: 400 },
      objectFit: 'cover',
      objectPosition: '50% 50%',
      devicePixelRatio: 2,
      viewportWidth: 1280,
      viewportHeight: 800,
    });

    const mapping = computeViewportCropMapping(metrics);
    expect(mapping).not.toBeNull();
    expect(mapping!.captureCropPx).toEqual({
      x: 0,
      y: 100,
      width: 600,
      height: 800,
    });
    expect(mapping!.naturalRegion).toEqual({
      x: 375,
      y: 0,
      width: 375,
      height: 500,
    });
    expect(mapping!.cropToNaturalScaleX).toBeCloseTo(0.625, 6);
    expect(mapping!.cropToNaturalScaleY).toBeCloseTo(0.625, 6);

    // Round-trip test: pick a natural quad inside [375..750, 0..500]
    const naturalQuad: Quad = [
      [450, 100],
      [650, 100],
      [650, 150],
      [450, 150],
    ];
    const rendered = computeRenderedImageRect(metrics);
    const toCropPoint = ([nx, ny]: readonly [number, number]): readonly [number, number] => {
      const cssX = rendered.x + (nx / metrics.naturalWidth) * rendered.width;
      const cssY = rendered.y + (ny / metrics.naturalHeight) * rendered.height;
      return [
        cssX * metrics.devicePixelRatio - mapping!.captureCropPx.x,
        cssY * metrics.devicePixelRatio - mapping!.captureCropPx.y,
      ];
    };

    const cropQuad: Quad = [
      toCropPoint(naturalQuad[0]),
      toCropPoint(naturalQuad[1]),
      toCropPoint(naturalQuad[2]),
      toCropPoint(naturalQuad[3]),
    ];

    const recoveredQuad = mapCropQuadToNatural(cropQuad, mapping!);
    for (let i = 0; i < 4; i++) {
      expect(recoveredQuad[i]![0]).toBeCloseTo(naturalQuad[i]![0], 6);
      expect(recoveredQuad[i]![1]).toBeCloseTo(naturalQuad[i]![1], 6);
    }

    const cropRect: Rect = {
      x: cropQuad[0][0],
      y: cropQuad[0][1],
      width: cropQuad[1][0] - cropQuad[0][0],
      height: cropQuad[3][1] - cropQuad[0][1],
    };
    const recoveredRect = mapCropRectToNatural(cropRect, mapping!);
    expect(recoveredRect.x).toBeCloseTo(450, 6);
    expect(recoveredRect.y).toBeCloseTo(100, 6);
    expect(recoveredRect.width).toBeCloseTo(200, 6);
    expect(recoveredRect.height).toBeCloseTo(50, 6);
  });

  it('excludes letterbox areas under object-fit: contain', () => {
    // 1000x500 inside 400x400 -> rendered is y: 150..350 (height 200)
    const metrics = makeMetrics({
      objectFit: 'contain',
      devicePixelRatio: 2,
    });
    const mapping = computeViewportCropMapping(metrics);
    expect(mapping).not.toBeNull();
    expect(mapping!.captureCropPx).toEqual({
      x: 200,
      y: 300,
      width: 800,
      height: 400,
    });
    expect(mapping!.naturalRegion).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 500,
    });
  });
});

describe('mapNaturalLineToViewport', () => {
  it('maps an axis-aligned horizontal line relative to contentBox under contain', () => {
    // 1000x500 in 400x400 contain -> rendered offset (0, 100), scale 0.4
    const metrics = makeMetrics({ objectFit: 'contain' });
    const style = mapNaturalLineToViewport(
      {
        quad: [
          [100, 50],
          [600, 50],
          [600, 150],
          [100, 150],
        ],
        bbox: { x: 100, y: 50, width: 500, height: 100 },
        angle: 0,
        orientation: 'horizontal',
      },
      metrics,
    );

    expect(style.visible).toBe(true);
    expect(style.writingMode).toBe('horizontal-tb');
    expect(style.left).toBeCloseTo(40, 6);
    expect(style.top).toBeCloseTo(120, 6);
    expect(style.width).toBeCloseTo(200, 6);
    expect(style.height).toBeCloseTo(40, 6);
    expect(style.fontSize).toBeCloseTo(40, 6);
    expect(style.angleDeg).toBeCloseTo(0, 6);
  });

  it('maps a rotated quad accurately and computes angleDeg', () => {
    const angleDeg = 30;
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const x0 = 200;
    const y0 = 200;
    const w = 200;
    const h = 50;

    const quad: Quad = [
      [x0, y0],
      [x0 + w * cos, y0 + w * sin],
      [x0 + w * cos - h * sin, y0 + w * sin + h * cos],
      [x0 - h * sin, y0 + h * cos],
    ];

    // 1:1 scale under object-fit: fill with 1000x500 contentBox
    const metrics = makeMetrics({
      contentBox: { x: 0, y: 0, width: 1000, height: 500 },
      objectFit: 'fill',
    });

    const style = mapNaturalLineToViewport(
      {
        quad,
        bbox: { x: 175, y: 200, width: 200, height: 150 },
        angle: angleDeg,
        orientation: 'horizontal',
      },
      metrics,
    );

    expect(style.visible).toBe(true);
    expect(style.left).toBeCloseTo(200, 5);
    expect(style.top).toBeCloseTo(200, 5);
    expect(style.width).toBeCloseTo(200, 5);
    expect(style.height).toBeCloseTo(50, 5);
    expect(style.angleDeg).toBeCloseTo(30, 5);
  });

  it('maps vertical CJK lines with writing-mode: vertical-rl and width-based fontSize', () => {
    const metrics = makeMetrics({
      contentBox: { x: 20, y: 40, width: 500, height: 250 },
      objectFit: 'fill',
    });
    // scaleX = 0.5, scaleY = 0.5
    const style = mapNaturalLineToViewport(
      {
        quad: [
          [800, 40],
          [860, 40],
          [860, 440],
          [800, 440],
        ],
        bbox: { x: 800, y: 40, width: 60, height: 400 },
        angle: 0,
        orientation: 'vertical',
      },
      metrics,
    );

    expect(style.visible).toBe(true);
    expect(style.writingMode).toBe('vertical-rl');
    expect(style.left).toBeCloseTo(400, 6);
    expect(style.top).toBeCloseTo(20, 6);
    expect(style.width).toBeCloseTo(30, 6);
    expect(style.height).toBeCloseTo(200, 6);
    expect(style.fontSize).toBeCloseTo(30, 6);
  });

  it('marks lines completely clipped outside contentBox as visible: false under cover', () => {
    // 1000x500 in 400x400 cover (50% 50%) -> rendered is x: -200..600 relative to contentBox, scale = 0.8
    // Visible natural X range is [250..750]
    const metrics = makeMetrics({
      objectFit: 'cover',
      objectPosition: '50% 50%',
    });

    // Completely left of contentBox (natural X: 10..200 -> CSS X: -192..-40)
    const clippedLeft = mapNaturalLineToViewport(
      {
        quad: [
          [10, 100],
          [200, 100],
          [200, 140],
          [10, 140],
        ],
        bbox: { x: 10, y: 100, width: 190, height: 40 },
        angle: 0,
        orientation: 'horizontal',
      },
      metrics,
    );
    expect(clippedLeft.visible).toBe(false);

    // Partially crossing left edge (natural X: 200..350 -> CSS X: -40..80)
    const partiallyVisible = mapNaturalLineToViewport(
      {
        quad: [
          [200, 100],
          [350, 100],
          [350, 140],
          [200, 140],
        ],
        bbox: { x: 200, y: 100, width: 150, height: 40 },
        angle: 0,
        orientation: 'horizontal',
      },
      metrics,
    );
    expect(partiallyVisible.visible).toBe(true);

    // Completely right of contentBox (natural X: 800..950 -> CSS X: 440..560)
    const clippedRight = mapNaturalLineToViewport(
      {
        quad: [
          [800, 100],
          [950, 100],
          [950, 140],
          [800, 140],
        ],
        bbox: { x: 800, y: 100, width: 150, height: 40 },
        angle: 0,
        orientation: 'horizontal',
      },
      metrics,
    );
    expect(clippedRight.visible).toBe(false);
  });
});

describe('ROI metrics and viewport crop mapping', () => {
  it('builds 1:1 CSS-pixel ImageBoxMetrics via computeRoiBoxMetrics', () => {
    const metrics = computeRoiBoxMetrics(
      { x: 120, y: 80, width: 320, height: 180 },
      2,
      1280,
      800,
    );

    expect(metrics).toEqual({
      naturalWidth: 320,
      naturalHeight: 180,
      contentBox: { x: 120, y: 80, width: 320, height: 180 },
      objectFit: 'fill',
      objectPosition: '50% 50%',
      devicePixelRatio: 2,
      viewportWidth: 1280,
      viewportHeight: 800,
    });

    const style = mapNaturalLineToViewport(
      {
        quad: [
          [20, 10],
          [180, 10],
          [180, 40],
          [20, 40],
        ],
        bbox: { x: 20, y: 10, width: 160, height: 30 },
        angle: 0,
        orientation: 'horizontal',
      },
      metrics,
    );

    expect(style.visible).toBe(true);
    expect(style.left).toBeCloseTo(20, 6);
    expect(style.top).toBeCloseTo(10, 6);
    expect(style.width).toBeCloseTo(160, 6);
    expect(style.height).toBeCloseTo(30, 6);
  });

  it('computes DPR-scaled crop mapping and round-trips crop coords back to ROI CSS space', () => {
    const result = computeRoiViewportCropMapping(
      { x: 100, y: 50, width: 300, height: 150 },
      2,
      1280,
      800,
    );

    expect(result).not.toBeNull();
    expect(result!.metrics).toEqual({
      naturalWidth: 300,
      naturalHeight: 150,
      contentBox: { x: 100, y: 50, width: 300, height: 150 },
      objectFit: 'fill',
      objectPosition: '50% 50%',
      devicePixelRatio: 2,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(result!.cropMapping).toEqual({
      captureCropPx: { x: 200, y: 100, width: 600, height: 300 },
      naturalRegion: { x: 0, y: 0, width: 300, height: 150 },
      cropToNaturalScaleX: 0.5,
      cropToNaturalScaleY: 0.5,
    });

    // OCR detects a line inside the 600x300 device-pixel crop at [40..240, 20..70]
    const cropQuad: Quad = [
      [40, 20],
      [240, 20],
      [240, 70],
      [40, 70],
    ];
    const naturalQuad = mapCropQuadToNatural(cropQuad, result!.cropMapping);
    expect(naturalQuad).toEqual([
      [20, 10],
      [120, 10],
      [120, 35],
      [20, 35],
    ]);

    const mappedRect = mapCropRectToNatural(
      { x: 40, y: 20, width: 200, height: 50 },
      result!.cropMapping,
    );
    expect(mappedRect).toEqual({ x: 20, y: 10, width: 100, height: 25 });
  });

  it('clamps ROI rectangle to viewport bounds', () => {
    const result = computeRoiViewportCropMapping(
      { x: -40, y: 700, width: 240, height: 200 },
      1.5,
      1280,
      800,
    );

    expect(result).not.toBeNull();
    expect(result!.metrics.contentBox).toEqual({
      x: 0,
      y: 700,
      width: 200,
      height: 100,
    });
    expect(result!.metrics.naturalWidth).toBe(200);
    expect(result!.metrics.naturalHeight).toBe(100);
    expect(result!.cropMapping.captureCropPx).toEqual({
      x: 0,
      y: 1050,
      width: 300,
      height: 150,
    });
  });

  it('returns null for zero-area, offscreen, or non-positive DPR ROI requests', () => {
    expect(
      computeRoiViewportCropMapping(
        { x: 10, y: 10, width: 0, height: 100 },
        1,
        1280,
        800,
      ),
    ).toBeNull();
    expect(
      computeRoiViewportCropMapping(
        { x: 1300, y: 10, width: 100, height: 100 },
        1,
        1280,
        800,
      ),
    ).toBeNull();
    expect(
      computeRoiViewportCropMapping(
        { x: 10, y: 10, width: 100, height: 100 },
        0,
        1280,
        800,
      ),
    ).toBeNull();
    expect(
      computeRoiViewportCropMapping(
        { x: 10, y: 10, width: 100, height: 100 },
        1,
        0,
        800,
      ),
    ).toBeNull();
  });
});
