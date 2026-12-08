import { describe, expect, it, vi } from 'vitest';
import {
  BLEND_MODES,
  createEmptySceneDocument,
  type BezierPoint,
  type LayerNode,
} from '@otoresim/shared-schema';
import {
  SkiaRenderer,
  loadCanvasKit,
  mapBlendModeToCanvasKit,
  mapBlendModeToCompositeOp,
} from '../engine/canvaskit/SkiaRenderer.js';
import {
  bezierPointsToSvgPath,
  buildSkiaPath,
  computePolygonBounds,
  evaluateCubicBezier,
  hitTestBezierPoints,
  isPointInPolygon,
  rasterizeVectorToImageData,
  sampleBezierPath,
} from '../engine/canvaskit/VectorPathEngine.js';
import {
  computeWarpedGlyphTransforms,
  drawWarpedText,
  type TextWarpPreset,
} from '../engine/canvaskit/TextWarpEngine.js';

function createMockCanvasKitHarness() {
  const createdPaints: Array<{ delete: ReturnType<typeof vi.fn> }> = [];
  const createdPaths: Array<{ delete: ReturnType<typeof vi.fn> }> = [];
  const createdFonts: Array<{ delete: ReturnType<typeof vi.fn> }> = [];

  const mockCanvas = {
    clear: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    skew: vi.fn(),
    drawRect: vi.fn(),
    drawRRect: vi.fn(),
    drawOval: vi.fn(),
    drawCircle: vi.fn(),
    drawPath: vi.fn(),
    drawText: vi.fn(),
    drawImage: vi.fn(),
  };

  const mockSurface = {
    getCanvas: vi.fn(() => mockCanvas),
    flush: vi.fn(),
    delete: vi.fn(),
  };

  const blendModeEnum: Record<string, number> = {
    SrcOver: 0,
    Darken: 1,
    Multiply: 2,
    ColorBurn: 3,
    Lighten: 4,
    Screen: 5,
    ColorDodge: 6,
    Plus: 7,
    Overlay: 8,
    SoftLight: 9,
    HardLight: 10,
    Difference: 11,
    Exclusion: 12,
    Hue: 13,
    Saturation: 14,
    Color: 15,
    Luminosity: 16,
  };

  const mockCk = {
    Color4f: vi.fn((r: number, g: number, b: number, a = 1) => Float32Array.of(r, g, b, a)),
    LTRBRect: vi.fn((l: number, t: number, r: number, b: number) => Float32Array.of(l, t, r, b)),
    RRectXY: vi.fn((rect: Float32Array, rx: number, ry: number) => ({ rect, rx, ry })),
    BlendMode: blendModeEnum,
    BlurStyle: { Normal: 0 },
    PaintStyle: { Fill: 0, Stroke: 1 },
    Paint: vi.fn(() => {
      const paint = {
        setAntiAlias: vi.fn(),
        setColor: vi.fn(),
        setBlendMode: vi.fn(),
        setStyle: vi.fn(),
        setStrokeWidth: vi.fn(),
        setMaskFilter: vi.fn(),
        setImageFilter: vi.fn(),
        delete: vi.fn(),
      };
      createdPaints.push(paint);
      return paint;
    }),
    PathBuilder: vi.fn(() => {
      const builtPath = { delete: vi.fn() };
      createdPaths.push(builtPath);
      return {
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        cubicTo: vi.fn(),
        close: vi.fn(),
        detachAndDelete: vi.fn(() => builtPath),
      };
    }),
    Font: vi.fn(() => {
      const font = { delete: vi.fn() };
      createdFonts.push(font);
      return font;
    }),
    MakeWebGLCanvasSurface: vi.fn(() => mockSurface),
  };

  return {
    mockCk,
    mockCanvas,
    mockSurface,
    createdPaints,
    createdPaths,
    createdFonts,
  };
}

function buildTenLayerScene() {
  const doc = createEmptySceneDocument('scene-t06', 'T06 Sahne', 'free', 1920, 1080);
  const sampleBezier: BezierPoint[] = [
    { x: 0, y: 0, inX: 0, inY: 0, outX: 30, outY: 0 },
    { x: 120, y: 0, inX: 90, inY: 0, outX: 120, outY: 30 },
    { x: 120, y: 120, inX: 120, inY: 90, outX: 0, outY: 120 },
  ];

  const layers: LayerNode[] = Array.from({ length: 10 }, (_, idx) => {
    const types: LayerNode['type'][] = ['shape', 'vector', 'text', 'raster', 'sketch_guide'];
    const type = types[idx % types.length];
    const base: LayerNode = {
      id: `layer-${idx + 1}`,
      name: `Katman ${idx + 1}`,
      type,
      visible: true,
      locked: false,
      opacity: 0.9,
      blendMode: BLEND_MODES[idx % BLEND_MODES.length],
      transform: { x: idx * 20, y: idx * 15, scaleX: 1, scaleY: 1, rotationDeg: idx * 5 },
      data: {},
    };

    if (type === 'vector') {
      base.data = { bezierPoints: sampleBezier, closed: true, fillHex: '#2563EB' };
    } else if (type === 'text') {
      base.data = {
        text: 'OTORESIM',
        fontSize: 32,
        boundsWidth: 320,
        colorHex: '#FFFFFF',
        warp: { preset: 'arc', bend: 40 },
      };
    } else if (type === 'shape') {
      base.data = { shape: 'rect', width: 160, height: 90, fillHex: '#10B981' };
      base.styles = { stroke: { color: '#FFFFFF', width: 2 } };
    } else if (type === 'raster') {
      base.data = { width: 200, height: 200, fillHex: '#F59E0B' };
    } else {
      base.data = { width: 180, height: 100, colorHex: '#EC4899' };
    }
    return base;
  });

  doc.layers = layers;
  return doc;
}

describe('T06: SkiaRenderer, Blend Modes & Viewport', () => {
  it('maps all 27 BLEND_MODES to CanvasKit and Canvas 2D composite operations', () => {
    const { mockCk } = createMockCanvasKitHarness();
    expect(BLEND_MODES).toHaveLength(27);

    for (const mode of BLEND_MODES) {
      const ckVal = mapBlendModeToCanvasKit(mockCk, mode);
      const compOp = mapBlendModeToCompositeOp(mode);
      expect(ckVal).not.toBeNull();
      expect(typeof ckVal).toBe('number');
      expect(typeof compOp).toBe('string');
      expect(compOp.length).toBeGreaterThan(0);
    }
  });

  it('renders 10 layers under 16ms, transforms viewport coords, and cleans up resources on dispose()', async () => {
    const {
      mockCk,
      mockCanvas,
      mockSurface,
      createdPaints,
      createdPaths,
      createdFonts,
    } = createMockCanvasKitHarness();

    const canvasEl = document.createElement('canvas');
    const renderer = new SkiaRenderer(canvasEl, { canvasKitInstance: mockCk });

    const backend = await renderer.init();
    expect(backend).toBe('canvaskit_webgl');

    renderer.setViewport(100, -50, 2);
    expect(renderer.getViewport()).toEqual({ panX: 100, panY: -50, zoom: 2 });

    const screenPt = renderer.docToScreen(150, 80);
    expect(screenPt).toEqual({ x: 400, y: 110 });
    expect(renderer.screenToDoc(screenPt.x, screenPt.y)).toEqual({ x: 150, y: 80 });

    const scene = buildTenLayerScene();
    const stats = renderer.renderScene(scene, { selectedLayerId: scene.layers[0].id });

    expect(stats.backend).toBe('canvaskit_webgl');
    expect(stats.layerCount).toBe(10);
    expect(stats.renderMs).toBeLessThan(16);
    expect(mockSurface.flush).toHaveBeenCalledTimes(1);
    expect(mockCanvas.drawRect).toHaveBeenCalled();
    expect(mockCanvas.drawPath).toHaveBeenCalled();
    expect(mockCanvas.drawText).toHaveBeenCalled();

    // Every temporary Skia resource created during the frame must be deleted.
    expect(createdPaints.length).toBeGreaterThan(0);
    for (const paint of createdPaints) {
      expect(paint.delete).toHaveBeenCalledTimes(1);
    }
    expect(createdPaths.length).toBeGreaterThan(0);
    for (const path of createdPaths) {
      expect(path.delete).toHaveBeenCalledTimes(1);
    }
    expect(createdFonts.length).toBeGreaterThan(0);
    for (const font of createdFonts) {
      expect(font.delete).toHaveBeenCalledTimes(1);
    }

    renderer.dispose();
    expect(mockSurface.delete).toHaveBeenCalledTimes(1);
    // Repeated dispose() is idempotent
    renderer.dispose();
    expect(mockSurface.delete).toHaveBeenCalledTimes(1);
  });

  it('safely falls back to fallback_2d when WASM cannot load in jsdom and runs benchmark', async () => {
    const loaded = await loadCanvasKit('/wasm/nonexistent.wasm');
    expect(loaded).toBeNull();

    const canvasEl = document.createElement('canvas');
    const fallbackRenderer = new SkiaRenderer(canvasEl, { wasmUrl: '/wasm/nonexistent.wasm' });
    const backend = await fallbackRenderer.init();
    expect(backend).toBe('fallback_2d');

    const bench = SkiaRenderer.runRenderBenchmark(10);
    expect(bench.layersRendered).toBe(10);
    expect(bench.elapsedMs).toBeGreaterThan(0);
    expect(bench.avgFrameMs).toBeLessThan(16);
    fallbackRenderer.dispose();
  });

  it('skips hidden layers, falls back to canvaskit_cpu when WebGL fails, and coalesces requestRedraw()', async () => {
    const { mockCk, mockSurface } = createMockCanvasKitHarness();
    const cpuCk = {
      ...mockCk,
      MakeWebGLCanvasSurface: vi.fn(() => null),
      MakeSWCanvasSurface: vi.fn(() => mockSurface),
    };

    const canvasEl = document.createElement('canvas');
    const renderer = new SkiaRenderer(canvasEl, { canvasKitInstance: cpuCk });
    expect(await renderer.init()).toBe('canvaskit_cpu');

    const scene = buildTenLayerScene();
    scene.layers[2].visible = false;
    scene.layers[7].opacity = 0;

    const rafCallbacks: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    try {
      const onFrame = vi.fn();
      renderer.setRenderLoop(() => scene, onFrame);
      renderer.requestRedraw();
      renderer.requestRedraw();
      expect(rafCallbacks).toHaveLength(1);

      rafCallbacks[0](16);
      expect(onFrame).toHaveBeenCalledTimes(1);
      expect(onFrame.mock.calls[0][0].layerCount).toBe(8);
      expect(onFrame.mock.calls[0][0].backend).toBe('canvaskit_cpu');
    } finally {
      vi.stubGlobal('requestAnimationFrame', origRaf);
      vi.stubGlobal('cancelAnimationFrame', origCancelRaf);
      renderer.dispose();
    }
  });

  it('renders scene through Canvas 2D fallback when a 2D context is available', async () => {
    const mockCtx2d = {
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      transform: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      fillStyle: '#000000',
      strokeStyle: '#000000',
      lineWidth: 1,
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      font: '16px sans-serif',
    };

    const canvasEl = document.createElement('canvas');
    canvasEl.getContext = vi.fn(() => mockCtx2d) as unknown as typeof canvasEl.getContext;

    const renderer = new SkiaRenderer(canvasEl, { wasmUrl: '/wasm/nonexistent.wasm' });
    expect(await renderer.init()).toBe('fallback_2d');

    const scene = buildTenLayerScene();
    const stats = renderer.renderScene(scene, { selectedLayerId: scene.layers[0].id });

    expect(stats.backend).toBe('fallback_2d');
    expect(stats.layerCount).toBe(10);
    expect(mockCtx2d.fillRect).toHaveBeenCalled();
    expect(mockCtx2d.beginPath).toHaveBeenCalled();
    expect(mockCtx2d.fillText).toHaveBeenCalled();
    expect(mockCtx2d.strokeRect).toHaveBeenCalled();
    renderer.dispose();
  });
});

describe('T07: VectorPathEngine Bezier, Hit-Test, SVG & Rasterization', () => {
  const squarePoints: BezierPoint[] = [
    { x: 10, y: 10, inX: 10, inY: 10, outX: 10, outY: 10 },
    { x: 50, y: 10, inX: 50, inY: 10, outX: 50, outY: 10 },
    { x: 50, y: 50, inX: 50, inY: 50, outX: 50, outY: 50 },
    { x: 10, y: 50, inX: 10, inY: 50, outX: 10, outY: 50 },
  ];

  const curvedPoints: BezierPoint[] = [
    { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 50 },
    { x: 100, y: 0, inX: 100, inY: 50, outX: 100, outY: 0 },
  ];

  it('evaluates cubic Bezier curves accurately at endpoints and midpoint', () => {
    const p0 = { x: 0, y: 0 };
    const c1 = { x: 0, y: 80 };
    const c2 = { x: 100, y: 80 };
    const p1 = { x: 100, y: 0 };

    expect(evaluateCubicBezier(p0, c1, c2, p1, 0)).toEqual({ x: 0, y: 0 });
    expect(evaluateCubicBezier(p0, c1, c2, p1, 1)).toEqual({ x: 100, y: 0 });
    expect(evaluateCubicBezier(p0, c1, c2, p1, 0.5)).toEqual({ x: 50, y: 60 });
  });

  it('samples paths, computes bounds, and performs polygon + Bezier hit-testing', () => {
    const sampled = sampleBezierPath(squarePoints, true, 4);
    const bounds = computePolygonBounds(sampled);
    expect(bounds).toEqual({ minX: 10, minY: 10, maxX: 50, maxY: 50, width: 40, height: 40 });

    expect(isPointInPolygon(30, 30, sampled)).toBe(true);
    expect(isPointInPolygon(5, 5, sampled)).toBe(false);

    expect(hitTestBezierPoints(30, 30, squarePoints, true, 6)).toBe(true);
    expect(hitTestBezierPoints(100, 100, squarePoints, true, 6)).toBe(false);
    // Open curved stroke hit-test near midpoint (50, 37.5)
    expect(hitTestBezierPoints(50, 37.5, curvedPoints, false, 6)).toBe(true);
    expect(hitTestBezierPoints(50, 100, curvedPoints, false, 6)).toBe(false);
  });

  it('generates SVG path strings and builds CanvasKit paths', () => {
    const polySvg = bezierPointsToSvgPath(squarePoints, true);
    expect(polySvg).toBe('M 10 10 L 50 10 L 50 50 L 10 50 Z');

    const curveSvg = bezierPointsToSvgPath(curvedPoints, false);
    expect(curveSvg).toBe('M 0 0 C 0 50 100 50 100 0');

    const { mockCk } = createMockCanvasKitHarness();
    const skPath = buildSkiaPath(mockCk, squarePoints, true);
    expect(skPath).toBeTruthy();
    expect(mockCk.PathBuilder).toHaveBeenCalledTimes(1);
    skPath.delete();
  });

  it('rasterizes closed Bezier polygon into non-empty RGBA Uint8ClampedArray', () => {
    const width = 64;
    const height = 64;
    const pixels = rasterizeVectorToImageData(
      width,
      height,
      squarePoints,
      true,
      '#2563EB',
      '#FFFFFF',
      2,
    );

    expect(pixels).toBeInstanceOf(Uint8ClampedArray);
    expect(pixels.length).toBe(width * height * 4);

    // Center pixel (30, 30) must be filled with #2563EB
    const centerOffset = (30 * width + 30) * 4;
    expect(pixels[centerOffset]).toBe(0x25);
    expect(pixels[centerOffset + 1]).toBe(0x63);
    expect(pixels[centerOffset + 2]).toBe(0xeb);
    expect(pixels[centerOffset + 3]).toBe(255);

    // Corner pixel (2, 2) outside polygon must remain transparent
    const outsideOffset = (2 * width + 2) * 4;
    expect(pixels[outsideOffset + 3]).toBe(0);

    // Ensure non-empty filled pixel count
    let opaqueCount = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] > 0) opaqueCount++;
    }
    expect(opaqueCount).toBeGreaterThan(1000);
  });
});

describe('T08: TextWarpEngine 8 Presets & Turkish Glyphs', () => {
  const presets: TextWarpPreset[] = [
    'none',
    'arc',
    'arch',
    'wave',
    'flag',
    'bulge',
    'fish',
    'perspective',
  ];
  const turkishText = 'ĞÜŞİÖÇ';

  it('produces flat baseline when bend=0 and distinct y/angle/scale deformations when bend=60 across all 8 presets', () => {
    for (const preset of presets) {
      const flat = computeWarpedGlyphTransforms(turkishText, { preset, bend: 0 }, 360, 40);
      const warped = computeWarpedGlyphTransforms(turkishText, { preset, bend: 60 }, 360, 40);

      expect(flat).toHaveLength(6);
      expect(warped).toHaveLength(6);
      expect(warped.map((g) => g.char).join('')).toBe(turkishText);

      for (let i = 0; i < flat.length; i++) {
        expect(flat[i].y).toBe(0);
        expect(flat[i].rotationRad).toBe(0);
        expect(flat[i].scaleX).toBe(1);
        expect(flat[i].scaleY).toBe(1);
        if (i > 0) {
          expect(flat[i].x).toBeGreaterThan(flat[i - 1].x);
        }
      }

      if (preset === 'none') {
        for (const glyph of warped) {
          expect(glyph.y).toBe(0);
          expect(glyph.rotationRad).toBe(0);
          expect(glyph.scaleX).toBe(1);
          expect(glyph.scaleY).toBe(1);
        }
      } else {
        const maxAbsY = Math.max(...warped.map((g) => Math.abs(g.y)));
        const maxAbsRot = Math.max(...warped.map((g) => Math.abs(g.rotationRad)));
        const maxScaleDelta = Math.max(
          ...warped.map((g) => Math.max(Math.abs(g.scaleX - 1), Math.abs(g.scaleY - 1))),
        );

        // Every active warp preset displaces glyphs along the Y axis relative to bend=0
        expect(maxAbsY).toBeGreaterThan(1);

        if (preset === 'arc' || preset === 'wave' || preset === 'flag' || preset === 'fish' || preset === 'perspective') {
          expect(maxAbsRot).toBeGreaterThan(0.01);
        }
        if (preset === 'bulge' || preset === 'fish' || preset === 'perspective') {
          expect(maxScaleDelta).toBeGreaterThan(0.1);
        }
      }
    }
  });

  it('draws warped glyphs onto both CanvasKit Canvas and Canvas 2D context', () => {
    const { mockCanvas, mockCk } = createMockCanvasKitHarness();
    const paint = new mockCk.Paint();
    const font = new mockCk.Font();

    drawWarpedText(mockCanvas, paint, font, turkishText, 100, 200, 320, 36, {
      preset: 'wave',
      bend: 60,
    });

    expect(mockCanvas.drawText).toHaveBeenCalledTimes(turkishText.length);
    expect(mockCanvas.save).toHaveBeenCalledTimes(turkishText.length);
    expect(mockCanvas.restore).toHaveBeenCalledTimes(turkishText.length);
    expect(mockCanvas.rotate).toHaveBeenCalled();

    const ctx2d = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      fillText: vi.fn(),
      font: '',
    };

    drawWarpedText(ctx2d, null, '36px sans-serif', turkishText, 50, 120, 320, 36, {
      preset: 'arc',
      bend: 60,
    });

    expect(ctx2d.fillText).toHaveBeenCalledTimes(turkishText.length);
    expect(ctx2d.rotate).toHaveBeenCalled();
    expect(ctx2d.font).toBe('36px sans-serif');
  });
});
