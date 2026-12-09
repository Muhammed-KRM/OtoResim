import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createEmptySceneDocument,
  type BezierPoint,
  type CommandPayload,
  type LayerNode,
} from '@otoresim/shared-schema';
import {
  getTransformHandlePositions,
  hitTestBezierHandles,
  hitTestLayers,
  hitTestTransformHandles,
} from '../engine/tools/HitTestEngine.js';
import { ToolManager, TOOL_SHORTCUTS, type ToolId } from '../engine/tools/ToolManager.js';
import {
  PointerController,
  type TransientOverlay,
} from '../engine/tools/PointerController.js';
import { LeftToolStrip, type ShapeBooleanOp } from '../components/layout/LeftToolStrip.js';
import { SkiaRenderer } from '../engine/canvaskit/SkiaRenderer.js';

function makeRectLayer(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  overrides: Partial<LayerNode> = {},
): LayerNode {
  return {
    id,
    name: id,
    type: 'shape',
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    transform: { x, y, scaleX: 1, scaleY: 1, rotationDeg: 0 },
    data: { shape: 'rect', width, height, fillHex: '#3B82F6' },
    ...overrides,
  };
}

describe('Gap 01 & 02: HitTestEngine', () => {
  it('selects topmost visible unlocked layer in reverse Z-order and skips hidden/locked layers', () => {
    const bg = makeRectLayer('bg', 0, 0, 1000, 1000);
    const fg = makeRectLayer('fg', 100, 100, 200, 150);
    const lockedTop = makeRectLayer('locked-top', 100, 100, 200, 150, { locked: true });
    const hiddenTop = makeRectLayer('hidden-top', 100, 100, 200, 150, { visible: false });

    const layers = [bg, fg, lockedTop, hiddenTop];

    expect(hitTestLayers(layers, 150, 150)?.id).toBe('fg');
    expect(hitTestLayers(layers, 20, 20)?.id).toBe('bg');
    expect(hitTestLayers(layers, 1500, 1500)).toBeNull();
  });

  it('performs inverse-affine hit-test for rotated and scaled layers', () => {
    // 100x40 rect rotated 90 deg around (200, 200), scaled 2x -> spans x:[120..200], y:[200..400]
    const rotated = makeRectLayer('rot', 200, 200, 100, 40, {
      transform: { x: 200, y: 200, scaleX: 2, scaleY: 2, rotationDeg: 90 },
    });

    expect(hitTestLayers([rotated], 160, 300)?.id).toBe('rot');
    expect(hitTestLayers([rotated], 300, 220)).toBeNull();
  });

  it('respects raster alpha masks so transparent regions pass through to lower layers', () => {
    const bg = makeRectLayer('bg', 0, 0, 100, 100);
    // 4x4 alpha mask where only center 2x2 is opaque
    const alphaMask = new Uint8Array([
      0, 0, 0, 0,
      0, 255, 255, 0,
      0, 255, 255, 0,
      0, 0, 0, 0,
    ]);
    const fgRaster: LayerNode = {
      id: 'cutout',
      name: 'Cutout',
      type: 'raster',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: { width: 40, height: 40, pixelWidth: 4, pixelHeight: 4, alphaMask },
    };

    expect(hitTestLayers([bg, fgRaster], 20, 20)?.id).toBe('cutout');
    expect(hitTestLayers([bg, fgRaster], 5, 5)?.id).toBe('bg');
  });

  it('detects all 8 resize handles + top rotate handle and Bezier control handles', () => {
    const rect = makeRectLayer('box', 100, 100, 200, 100);
    const positions = getTransformHandlePositions(rect, 1);
    expect(positions).toHaveLength(9);

    for (const pos of positions) {
      const hit = hitTestTransformHandles(rect, pos.docX, pos.docY, { zoom: 1 });
      expect(hit?.handle).toBe(pos.id);
    }

    const bezierLayer: LayerNode = {
      id: 'vec-1',
      name: 'Curve',
      type: 'vector',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 50, y: 50, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        closed: false,
        bezierPoints: [
          { x: 0, y: 0, inX: 0, inY: 0, outX: 40, outY: 20 },
          { x: 100, y: 0, inX: 60, inY: -20, outX: 100, outY: 0 },
        ] satisfies BezierPoint[],
      },
    };

    expect(hitTestBezierHandles(bezierLayer, 50 + 40, 50 + 20)).toMatchObject({
      pointIndex: 0,
      handle: 'out',
    });
    expect(hitTestBezierHandles(bezierLayer, 50 + 60, 50 - 20)).toMatchObject({
      pointIndex: 1,
      handle: 'in',
    });
    expect(hitTestBezierHandles(bezierLayer, 50 + 100, 50)).toMatchObject({
      pointIndex: 1,
      handle: 'anchor',
    });
  });
});

describe('Gap 04: ToolManager (13+2 tools) & LeftToolStrip', () => {
  it('supports all 13 Photoshop shortcuts plus hand/zoom and keeps g alias for sketch_guide', () => {
    const tm = new ToolManager();
    const expected: Array<[string, ToolId]> = [
      ['v', 'move'],
      ['m', 'marquee'],
      ['w', 'smart_cutout'],
      ['p', 'pen'],
      ['a', 'node_bend'],
      ['b', 'brush'],
      ['k', 'sketch_guide'],
      ['g', 'sketch_guide'],
      ['e', 'eraser'],
      ['t', 'text'],
      ['u', 'shape'],
      ['q', 'region_ask'],
      ['c', 'crop'],
      ['i', 'eyedropper'],
      ['h', 'hand'],
      ['z', 'zoom'],
    ];

    for (const [key, tool] of expected) {
      expect(TOOL_SHORTCUTS[key]).toBe(tool);
      expect(tm.handleKeyDown(key)).toBe(tool);
      expect(tm.getActiveTool()).toBe(tool);
    }
    expect(tm.getShortcutForTool('sketch_guide')).toBe('K');
  });

  it('renders all 15 tools and exposes 4 Boolean op buttons when activeTool is shape', () => {
    const onSelectTool = vi.fn();
    const onBooleanOp = vi.fn();

    const { rerender } = render(
      React.createElement(LeftToolStrip, {
        activeTool: 'move',
        onSelectTool,
        onBooleanOp,
      }),
    );

    expect(screen.getByLabelText('Araç Şeridi')).toBeInTheDocument();
    expect(screen.getByLabelText(/Dikdörtgen Seçim \(M\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Akıllı Dekupe \(W\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Düğüm Bük \(Bezier\) \(A\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Renkli Çizim Rehberi \(K\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Silgi \(E\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Bölge Seç \/ Sor \(Q\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Kırp \(C\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Damlalık \(I\)/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Boolean Şekil İşlemleri')).toBeNull();

    rerender(
      React.createElement(LeftToolStrip, {
        activeTool: 'shape',
        onSelectTool,
        onBooleanOp,
      }),
    );
    const boolGroup = screen.getByLabelText('Boolean Şekil İşlemleri');
    expect(boolGroup).toBeInTheDocument();

    const ops: Array<[RegExp, ShapeBooleanOp]> = [
      [/Birleştir/i, 'unite'],
      [/Çıkar/i, 'subtract'],
      [/Kesiştir/i, 'intersect'],
      [/Hariç Tut/i, 'exclude'],
    ];
    for (const [label, op] of ops) {
      fireEvent.click(screen.getByLabelText(label));
      expect(onBooleanOp).toHaveBeenLastCalledWith(op);
    }
  });
});

describe('Gap 01, 02, 04: PointerController interactions & transients', () => {
  it('hit-tests foreground layer on move down, emits 60fps transients on move, and commits single layer.update on up', () => {
    const bg = makeRectLayer('bg', 0, 0, 800, 600);
    const fg = makeRectLayer('fg', 100, 100, 120, 80);
    let selectedId: string | null = 'bg';
    const dispatched: CommandPayload[] = [];
    const transients: Array<TransientOverlay | null> = [];

    const controller = new PointerController({
      getActiveTool: () => 'move',
      getToolOptions: () => ({
        brushColor: '#2563EB',
        brushSize: 8,
        sketchSemanticColor: '#FF0000',
        shapeKind: 'rect',
      }),
      getLayers: () => [bg, fg],
      getSelectedLayer: () => [bg, fg].find((l) => l.id === selectedId) ?? null,
      getViewport: () => ({ panX: 0, panY: 0, zoom: 1 }),
      onSelectLayer: (id) => {
        selectedId = id;
      },
      onTransientPatch: (patch) => transients.push(patch),
      dispatch: (payload) => dispatched.push(payload),
      onViewportChange: vi.fn(),
    });

    controller.onPointerDown({ x: 140, y: 130 });
    expect(selectedId).toBe('fg');

    controller.onPointerMove({ x: 180, y: 160 });
    expect(dispatched).toHaveLength(0);
    expect(transients[transients.length - 1]).toEqual({
      kind: 'layer_transform',
      layerId: 'fg',
      transform: { x: 140, y: 130 },
    });

    controller.onPointerUp({ x: 180, y: 160 });
    expect(transients[transients.length - 1]).toBeNull();
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      commandId: 'layer.update',
      params: { layerId: 'fg', transform: { x: 140, y: 130 } },
    });
  });

  it('scales via SE handle, rotates via rotate handle, bends Bezier handles, and triggers tool callbacks', () => {
    const rect = makeRectLayer('rect-1', 100, 100, 100, 100);
    const vec: LayerNode = {
      id: 'vec-1',
      name: 'Vec',
      type: 'vector',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        closed: false,
        fillHex: '#10B981',
        bezierPoints: [
          { x: 10, y: 10, inX: 10, inY: 10, outX: 40, outY: 10 },
          { x: 110, y: 10, inX: 80, inY: 10, outX: 110, outY: 10 },
        ],
      },
    };

    let activeTool: ToolId = 'move';
    let selected: LayerNode | null = rect;
    const dispatched: CommandPayload[] = [];
    const transients: Array<TransientOverlay | null> = [];
    const onPickColor = vi.fn();
    const onSmartCutoutAt = vi.fn();
    const onRegionSelect = vi.fn();

    const controller = new PointerController({
      getActiveTool: () => activeTool,
      getToolOptions: () => ({
        brushColor: '#EF4444',
        brushSize: 10,
        sketchSemanticColor: '#00C853',
        shapeKind: 'rect',
      }),
      getLayers: () => [rect, vec],
      getSelectedLayer: () => selected,
      getViewport: () => ({ panX: 0, panY: 0, zoom: 1 }),
      onTransientPatch: (p) => transients.push(p),
      dispatch: (p) => dispatched.push(p),
      onViewportChange: vi.fn(),
      onPickColor,
      onSmartCutoutAt,
      onRegionSelect,
    });

    // Scale SE handle from (200, 200) -> (250, 250) => scaleX=1.5, scaleY=1.5
    controller.onPointerDown({ x: 200, y: 200 });
    controller.onPointerMove({ x: 250, y: 250 });
    controller.onPointerUp({ x: 250, y: 250 });
    expect(dispatched[dispatched.length - 1]).toMatchObject({
      commandId: 'layer.update',
      params: { layerId: 'rect-1', transform: { scaleX: 1.5, scaleY: 1.5 } },
    });

    // Rotate handle
    const rotPos = getTransformHandlePositions(rect, 1).find((h) => h.id === 'rotate')!;
    controller.onPointerDown({ x: rotPos.docX, y: rotPos.docY });
    controller.onPointerMove({ x: rotPos.docX + 40, y: rotPos.docY + 20 });
    controller.onPointerUp({ x: rotPos.docX + 40, y: rotPos.docY + 20 });
    const rotCmd = dispatched[dispatched.length - 1];
    expect(rotCmd.commandId).toBe('layer.update');
    expect(Math.abs((rotCmd.params.transform as { rotationDeg: number }).rotationDeg)).toBeGreaterThan(5);

    // node_bend (A)
    activeTool = 'node_bend';
    selected = vec;
    controller.onPointerDown({ x: 40, y: 10 });
    controller.onPointerMove({ x: 55, y: 35 });
    expect(transients[transients.length - 1]).toMatchObject({
      kind: 'bezier_bend',
      layerId: 'vec-1',
      pointIndex: 0,
      handle: 'out',
    });
    controller.onPointerUp({ x: 55, y: 35 });
    expect(dispatched[dispatched.length - 1]).toMatchObject({
      commandId: 'path.bend_segment',
      params: { layerId: 'vec-1', pointIndex: 0, handle: 'out', dx: 15, dy: 25 },
    });

    // Live stroke/box transients + eyedropper + smart_cutout + region tools
    for (const tool of ['brush', 'sketch_guide', 'eraser'] as const) {
      activeTool = tool;
      controller.onPointerDown({ x: 10, y: 10 });
      controller.onPointerMove({ x: 30, y: 30 });
      expect(transients[transients.length - 1]).toMatchObject({ kind: 'stroke', tool });
      controller.onPointerUp({ x: 30, y: 30 });
    }

    for (const tool of ['shape', 'marquee', 'crop', 'region_ask'] as const) {
      activeTool = tool;
      controller.onPointerDown({ x: 20, y: 20 });
      controller.onPointerMove({ x: 80, y: 90 });
      expect(transients[transients.length - 1]).toMatchObject({
        kind: 'box',
        tool,
        box: { x: 20, y: 20, width: 60, height: 70 },
      });
      controller.onPointerUp({ x: 80, y: 90 });
    }
    expect(onRegionSelect).toHaveBeenCalledTimes(3);

    activeTool = 'eyedropper';
    controller.onPointerDown({ x: 120, y: 120 });
    expect(onPickColor).toHaveBeenCalledWith(
      expect.objectContaining({ hex: '#3B82F6', layer: rect }),
    );

    activeTool = 'smart_cutout';
    controller.onPointerDown({ x: 120, y: 120 });
    expect(onSmartCutoutAt).toHaveBeenCalledWith(expect.objectContaining({ layer: rect }));
  });
});

describe('Gap 02, 05, 07: SkiaRenderer strokes, handles, transientOverlay & LiveRelightShader', () => {
  it('renders data.strokes for raster and sketch_guide, selection handles, and transientOverlay in Canvas2D', async () => {
    const ctx2d = {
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
      arc: vi.fn(),
      setLineDash: vi.fn(),
      drawImage: vi.fn(),
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      font: '16px sans-serif',
    };

    const canvas = document.createElement('canvas');
    canvas.getContext = vi.fn(() => ctx2d) as unknown as typeof canvas.getContext;
    const renderer = new SkiaRenderer(canvas, { wasmUrl: '/wasm/nonexistent.wasm' });
    await renderer.init();

    const doc = createEmptySceneDocument('doc-strokes', 'Strokes', 'free', 800, 600);
    doc.layers = [
      {
        id: 'brush-1',
        name: 'Brush',
        type: 'raster',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: {
          strokeColor: '#EF4444',
          strokeSize: 6,
          strokes: [
            { x: 10, y: 10, pressure: 1 },
            { x: 50, y: 40, pressure: 0.8 },
          ],
        },
      },
      {
        id: 'sketch-1',
        name: 'Sketch',
        type: 'sketch_guide',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: {
          sketchSemanticColor: '#00C853',
          strokeSize: 4,
          strokes: [
            { x: 100, y: 100, pressure: 1 },
            { x: 160, y: 150, pressure: 1 },
          ],
        },
      },
    ];

    const stats = renderer.renderScene(doc, {
      selectedLayerId: 'brush-1',
      transientOverlay: {
        kind: 'box',
        tool: 'marquee',
        box: { x: 20, y: 20, width: 120, height: 80 },
      },
    });

    expect(stats.layerCount).toBe(2);
    // Both stroke polylines + rotate stem call beginPath/moveTo/lineTo/stroke
    expect(ctx2d.moveTo).toHaveBeenCalledWith(10, 10);
    expect(ctx2d.lineTo).toHaveBeenCalledWith(50, 40);
    expect(ctx2d.moveTo).toHaveBeenCalledWith(100, 100);
    expect(ctx2d.lineTo).toHaveBeenCalledWith(160, 150);
    // 8 resize squares + rotate handle + selection box + transient marquee box
    expect(ctx2d.arc).toHaveBeenCalled();
    expect(ctx2d.setLineDash).toHaveBeenCalledWith([6, 4]);
    renderer.dispose();
  });

  it('integrates LiveRelightShader SkSL RuntimeEffect when layer.data.relight is enabled', async () => {
    const shaderObj = { delete: vi.fn() };
    const imageShaderObj = { delete: vi.fn() };
    const effectObj = {
      makeShaderWithChildren: vi.fn(() => shaderObj),
      delete: vi.fn(),
    };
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
      getCanvas: () => mockCanvas,
      flush: vi.fn(),
      delete: vi.fn(),
    };
    const mockCk = {
      Color4f: vi.fn(() => Float32Array.of(1, 1, 1, 1)),
      LTRBRect: vi.fn((l: number, t: number, r: number, b: number) => Float32Array.of(l, t, r, b)),
      BlendMode: { SrcOver: 0 },
      PaintStyle: { Fill: 0, Stroke: 1 },
      TileMode: { Clamp: 0 },
      FilterMode: { Linear: 1 },
      MipmapMode: { None: 0 },
      RuntimeEffect: { Make: vi.fn(() => effectObj) },
      Paint: vi.fn(() => ({
        setAntiAlias: vi.fn(),
        setColor: vi.fn(),
        setBlendMode: vi.fn(),
        setStyle: vi.fn(),
        setStrokeWidth: vi.fn(),
        setShader: vi.fn(),
        delete: vi.fn(),
      })),
      MakeWebGLCanvasSurface: vi.fn(() => mockSurface),
    };

    const renderer = new SkiaRenderer(document.createElement('canvas'), {
      canvasKitInstance: mockCk,
    });
    await renderer.init();

    const doc = createEmptySceneDocument('doc-relight', 'Relight', 'free', 800, 600);
    doc.layers = [
      {
        id: 'relit-raster',
        name: 'Relit',
        type: 'raster',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: {
          width: 200,
          height: 200,
          skImage: { makeShaderOptions: vi.fn(() => imageShaderObj) },
          relight: {
            enabled: true,
            strength: 0.75,
            temperature: 25,
            lightAngleDeg: 30,
            rimColorHex: '#FFB74D',
          },
        },
      },
    ];

    renderer.renderScene(doc);
    expect(mockCk.RuntimeEffect.Make).toHaveBeenCalledTimes(1);
    expect(effectObj.makeShaderWithChildren).toHaveBeenCalledTimes(1);
    expect(shaderObj.delete).toHaveBeenCalledTimes(1);
    expect(imageShaderObj.delete).toHaveBeenCalledTimes(1);

    renderer.dispose();
    expect(effectObj.delete).toHaveBeenCalledTimes(1);
  });
});
