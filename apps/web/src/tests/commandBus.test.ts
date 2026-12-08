import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptySceneDocument,
  type BezierPoint,
  type CommandId,
  type CommandPayload,
} from '@otoresim/shared-schema';
import { CommandBus, computeSceneHash } from '../engine/commands/CommandBus.js';
import { createDefaultCommandRegistry } from '../engine/commands/CommandRegistry.js';
import { PointerController } from '../engine/tools/PointerController.js';
import { ToolManager, type ToolId } from '../engine/tools/ToolManager.js';
import { useStudioStore } from '../store/useStudioStore.js';

describe('T09 — Unified CommandBus, Handlers, ToolController & StudioStore', () => {
  beforeEach(() => {
    useStudioStore.getState().resetDocument({
      id: 'test-scene',
      name: 'Test Sahnesi',
      mode: 'free',
      width: 1920,
      height: 1080,
    });
  });

  it('registers all 13 core CommandId specs and handlers in CommandRegistry', () => {
    const registry = createDefaultCommandRegistry();
    const expectedIds: CommandId[] = [
      'layer.create',
      'layer.update',
      'layer.delete',
      'layer.reorder',
      'layer.set_style',
      'path.create_bezier',
      'path.bend_segment',
      'path.boolean_op',
      'text.create',
      'text.warp_edge',
      'color.apply_60_30_10',
      'relight.live_apply',
      'canvas.crop_inpaint',
    ];

    const specs = registry.listSpecs();
    expect(specs).toHaveLength(expectedIds.length);
    for (const id of expectedIds) {
      expect(registry.has(id)).toBe(true);
      expect(registry.getSpec(id)?.id).toBe(id);
      expect(typeof registry.getHandler(id)).toBe('function');
    }
  });

  it('executes layer, vector, text, shape, sketch_guide, style, relight, and workspace mode commands immutably', () => {
    const bus = new CommandBus();
    let doc = createEmptySceneDocument('doc-1', 'Tasarım', 'free', 1920, 1080);

    // 1. layer.create (raster)
    const r1 = bus.execute(
      {
        commandId: 'layer.create',
        actor: 'user',
        params: { layerId: 'bg-1', type: 'raster', name: 'Arka Plan' },
      },
      doc,
    );
    expect(r1.result.ok).toBe(true);
    expect(r1.nextDoc.version).toBe(2);
    expect(doc.layers).toHaveLength(0); // original doc remains immutable
    doc = r1.nextDoc;

    // 2. text.create & text.warp_edge
    const r2 = bus.execute(
      {
        commandId: 'text.create',
        actor: 'user',
        params: {
          layerId: 'txt-1',
          text: 'ĞÜŞİÖÇ Başlık',
          fontSize: 72,
          colorHex: '#FFFFFF',
        },
      },
      doc,
    );
    expect(r2.result.ok).toBe(true);
    doc = r2.nextDoc;

    const r3 = bus.execute(
      {
        commandId: 'text.warp_edge',
        actor: 'user',
        params: {
          layerId: 'txt-1',
          text: 'Güncel ĞÜŞİÖÇ',
          warp: { preset: 'arc', bend: 24, horizontalDistort: 5, verticalDistort: -3 },
        },
      },
      doc,
    );
    expect(r3.result.ok).toBe(true);
    const textLayer = r3.nextDoc.layers.find((l) => l.id === 'txt-1');
    expect(textLayer?.data?.text).toBe('Güncel ĞÜŞİÖÇ');
    expect(textLayer?.data?.warp).toEqual({
      preset: 'arc',
      bend: 24,
      horizontalDistort: 5,
      verticalDistort: -3,
    });
    doc = r3.nextDoc;

    // 3. path.create_bezier & path.bend_segment
    const points: BezierPoint[] = [
      { x: 10, y: 20, inX: 10, inY: 20, outX: 30, outY: 20 },
      { x: 100, y: 120, inX: 80, inY: 120, outX: 100, outY: 120 },
    ];
    const r4 = bus.execute(
      {
        commandId: 'path.create_bezier',
        actor: 'user',
        params: { layerId: 'vec-1', points, closed: false, strokeHex: '#2563EB' },
      },
      doc,
    );
    expect(r4.result.ok).toBe(true);
    doc = r4.nextDoc;

    const r5 = bus.execute(
      {
        commandId: 'path.bend_segment',
        actor: 'user',
        params: { layerId: 'vec-1', pointIndex: 1, dx: 15, dy: -10, handle: 'anchor' },
      },
      doc,
    );
    expect(r5.result.ok).toBe(true);
    const vecLayer = r5.nextDoc.layers.find((l) => l.id === 'vec-1');
    const updatedPts = vecLayer?.data?.vectorPath as BezierPoint[];
    expect(updatedPts[1].x).toBe(115);
    expect(updatedPts[1].y).toBe(110);
    doc = r5.nextDoc;

    // 4. layer.set_style (blendMode + dropShadow) & layer.update (transform + workspaceMode)
    const r6 = bus.execute(
      {
        commandId: 'layer.set_style',
        actor: 'user',
        params: {
          layerId: 'txt-1',
          blendMode: 'overlay',
          dropShadow: { color: '#000000', blur: 12, offsetX: 4, offsetY: 4, opacity: 0.7 },
        },
      },
      doc,
    );
    expect(r6.result.ok).toBe(true);
    expect(r6.nextDoc.layers.find((l) => l.id === 'txt-1')?.blendMode).toBe('overlay');
    doc = r6.nextDoc;

    const r7 = bus.execute(
      {
        commandId: 'layer.update',
        actor: 'user',
        params: {
          layerId: 'bg-1',
          visible: false,
          transform: { x: 40, y: 60, rotationDeg: -5 },
          workspaceMode: 'thumbnail',
        },
      },
      doc,
    );
    expect(r7.result.ok).toBe(true);
    expect(r7.nextDoc.mode).toBe('thumbnail');
    expect(r7.nextDoc.layers[0].visible).toBe(false);
    expect(r7.nextDoc.layers[0].transform.x).toBe(40);
    doc = r7.nextDoc;

    // 5. sketch_guide & shape layer via layer.create
    const r8 = bus.execute(
      {
        commandId: 'layer.create',
        actor: 'user',
        params: {
          layerId: 'sketch-1',
          type: 'sketch_guide',
          sketchSemanticColor: '#00C853',
          strokes: [{ x: 100, y: 100 }, { x: 200, y: 180 }],
        },
      },
      doc,
    );
    expect(r8.result.ok).toBe(true);
    expect(r8.nextDoc.layers.find((l) => l.id === 'sketch-1')?.data?.sketchSemanticColor).toBe(
      '#00C853',
    );
    doc = r8.nextDoc;

    const r9 = bus.execute(
      {
        commandId: 'layer.create',
        actor: 'user',
        params: {
          layerId: 'shape-1',
          type: 'shape',
          shapeKind: 'ellipse',
          x: 50,
          y: 75,
          width: 300,
          height: 180,
          fillHex: '#2563EB',
          strokeHex: '#FFFFFF',
        },
      },
      doc,
    );
    expect(r9.result.ok).toBe(true);
    const shapeLayer = r9.nextDoc.layers.find((l) => l.id === 'shape-1');
    expect(shapeLayer?.data?.shapeKind).toBe('ellipse');
    expect(shapeLayer?.transform.x).toBe(50);
    doc = r9.nextDoc;

    // 6. color.apply_60_30_10, relight.live_apply, path.boolean_op, canvas.crop_inpaint
    const r10 = bus.execute(
      {
        commandId: 'color.apply_60_30_10',
        actor: 'ai_agent',
        params: { primaryHex: '#111318', secondaryHex: '#181B22', accentHex: '#2563EB' },
      },
      doc,
    );
    expect(r10.result.ok).toBe(true);
    doc = r10.nextDoc;

    const r11 = bus.execute(
      {
        commandId: 'relight.live_apply',
        actor: 'ai_agent',
        params: { layerId: 'shape-1', temperature: 12, rimColorHex: '#60A5FA', lightAngleDeg: 35 },
      },
      doc,
    );
    expect(r11.result.ok).toBe(true);
    doc = r11.nextDoc;

    const r12 = bus.execute(
      {
        commandId: 'canvas.crop_inpaint',
        actor: 'ai_agent',
        params: {
          targetLayerId: 'bg-1',
          cropBox: { x: 0, y: 0, width: 1280, height: 720 },
          resizeCanvas: true,
        },
      },
      doc,
    );
    expect(r12.result.ok).toBe(true);
    expect(r12.nextDoc.width).toBe(1280);
    doc = r12.nextDoc;

    // 7. layer.reorder & layer.delete
    const r13 = bus.execute(
      {
        commandId: 'layer.reorder',
        actor: 'user',
        params: { layerId: 'shape-1', toIndex: 0 },
      },
      doc,
    );
    expect(r13.result.ok).toBe(true);
    expect(r13.nextDoc.layers[0].id).toBe('shape-1');
    doc = r13.nextDoc;

    const r14 = bus.execute(
      {
        commandId: 'layer.delete',
        actor: 'user',
        params: { layerId: 'shape-1' },
      },
      doc,
    );
    expect(r14.result.ok).toBe(true);
    expect(r14.nextDoc.layers.some((l) => l.id === 'shape-1')).toBe(false);
  });

  it('produces identical deterministic state for user and ai_agent actors and isolates previewGhost', () => {
    const baseDoc = createEmptySceneDocument('doc-parity', 'Parity', 'logo', 1024, 1024);
    const userBus = new CommandBus();
    const aiBus = new CommandBus();

    const userOutcome = userBus.execute(
      {
        commandId: 'text.create',
        actor: 'user',
        params: { layerId: 'logo-title', text: 'OtoResim', fontSize: 96, colorHex: '#2563EB' },
      },
      baseDoc,
    );

    const aiOutcome = aiBus.execute(
      {
        commandId: 'text.create',
        actor: 'ai_agent',
        params: { layerId: 'logo-title', text: 'OtoResim', fontSize: 96, colorHex: '#2563EB' },
      },
      baseDoc,
    );

    expect(userOutcome.result.ok).toBe(true);
    expect(aiOutcome.result.ok).toBe(true);
    expect(computeSceneHash(userOutcome.nextDoc)).toBe(computeSceneHash(aiOutcome.nextDoc));

    // Ghost preview must NOT pollute undo/redo history or mutate baseDoc
    const previewOutcome = aiBus.execute(
      {
        commandId: 'text.warp_edge',
        actor: 'ai_agent',
        params: {
          layerId: 'logo-title',
          warp: { preset: 'wave', bend: 15, horizontalDistort: 0, verticalDistort: 0 },
        },
      },
      aiOutcome.nextDoc,
      { previewGhost: true },
    );

    expect(previewOutcome.result.ok).toBe(true);
    expect(previewOutcome.ghostPatches).toHaveLength(1);
    expect(previewOutcome.ghostPatches[0].status).toBe('pending');
    expect(aiBus.getHistoryLength()).toBe(1);
    expect(aiBus.getRedoLength()).toBe(0);
    expect(
      (aiOutcome.nextDoc.layers[0].data?.warp as { preset: string }).preset,
    ).toBe('none');
  });

  it('safely handles invalid commands and missing layerIds without corrupting undoStack', () => {
    const bus = new CommandBus();
    const doc = createEmptySceneDocument('doc-err', 'Error Test');

    const badLayer = bus.execute(
      {
        commandId: 'layer.delete',
        actor: 'user',
        params: { layerId: 'non-existent-layer' },
      },
      doc,
    );
    expect(badLayer.result.ok).toBe(false);
    expect(badLayer.result.errorMessage).toContain('Layer not found: non-existent-layer');
    expect(bus.getHistoryLength()).toBe(0);

    const badCommand = bus.execute(
      {
        commandId: 'unknown.command' as CommandId,
        actor: 'ai_agent',
        params: {},
      },
      doc,
    );
    expect(badCommand.result.ok).toBe(false);
    expect(badCommand.result.errorMessage).toContain('Unknown commandId');
    expect(bus.getHistoryLength()).toBe(0);

    const badSketchColor = bus.execute(
      {
        commandId: 'layer.create',
        actor: 'user',
        params: {
          type: 'sketch_guide',
          sketchSemanticColor: '#123456',
          strokes: [{ x: 0, y: 0 }],
        },
      },
      doc,
    );
    expect(badSketchColor.result.ok).toBe(false);
    expect(badSketchColor.result.errorMessage).toContain('Invalid sketchSemanticColor');
    expect(bus.getHistoryLength()).toBe(0);
  });

  it('supports bounded 50-step Undo/Redo with exact sceneHash restoration', () => {
    const bus = new CommandBus(createDefaultCommandRegistry(), { maxHistory: 50 });
    let doc = createEmptySceneDocument('doc-50', 'History Test');
    const hashesByStep: string[] = [computeSceneHash(doc)];

    // Execute 55 commands
    for (let i = 1; i <= 55; i += 1) {
      const outcome = bus.execute(
        {
          commandId: 'layer.create',
          actor: i % 2 === 0 ? 'ai_agent' : 'user',
          params: { layerId: `layer-${i}`, type: 'raster', name: `Katman ${i}` },
        },
        doc,
      );
      expect(outcome.result.ok).toBe(true);
      doc = outcome.nextDoc;
      hashesByStep.push(computeSceneHash(doc));
    }

    expect(doc.layers).toHaveLength(55);
    expect(bus.getHistoryLength()).toBe(50);

    // Undo 50 steps back to step 5
    for (let step = 54; step >= 5; step -= 1) {
      const undone = bus.undo(doc);
      expect(undone.nextDoc).not.toBeNull();
      doc = undone.nextDoc!;
      expect(computeSceneHash(doc)).toBe(hashesByStep[step]);
    }

    expect(doc.layers).toHaveLength(5);
    expect(bus.canUndo()).toBe(false);
    expect(bus.getRedoLength()).toBe(50);
    expect(bus.undo(doc).nextDoc).toBeNull();

    // Redo all 50 steps forward to step 55
    for (let step = 6; step <= 55; step += 1) {
      const redone = bus.redo(doc);
      expect(redone.nextDoc).not.toBeNull();
      doc = redone.nextDoc!;
      expect(computeSceneHash(doc)).toBe(hashesByStep[step]);
    }

    expect(doc.layers).toHaveLength(55);
    expect(bus.canRedo()).toBe(false);
    expect(bus.redo(doc).nextDoc).toBeNull();

    // Undo 2 steps, then execute a new command -> redoStack must clear
    doc = bus.undo(doc).nextDoc!;
    doc = bus.undo(doc).nextDoc!;
    expect(bus.getRedoLength()).toBe(2);

    const branchOutcome = bus.execute(
      {
        commandId: 'text.create',
        actor: 'user',
        params: { text: 'Yeni Dal' },
      },
      doc,
    );
    expect(branchOutcome.result.ok).toBe(true);
    expect(bus.getRedoLength()).toBe(0);
  });

  it('integrates ToolManager shortcuts, PointerController gestures, and useStudioStore actions', () => {
    const store = useStudioStore.getState();
    const shortcutCases: Array<[string, ToolId]> = [
      ['v', 'move'],
      ['b', 'brush'],
      ['p', 'pen'],
      ['t', 'text'],
      ['u', 'shape'],
      ['g', 'sketch_guide'],
      ['h', 'hand'],
      ['z', 'zoom'],
    ];

    for (const [key, expectedTool] of shortcutCases) {
      const matched = store.toolManager.handleKeyDown(key);
      expect(matched).toBe(expectedTool);
      store.setActiveTool(expectedTool);
      expect(useStudioStore.getState().activeTool).toBe(expectedTool);
    }

    const dispatched: CommandPayload[] = [];
    const controller = new PointerController({
      getActiveTool: () => useStudioStore.getState().activeTool,
      getToolOptions: () => useStudioStore.getState().toolManager.getOptions(),
      getSelectedLayer: () => {
        const s = useStudioStore.getState();
        return s.document.layers.find((l) => l.id === s.selectedLayerId) ?? null;
      },
      getViewport: () => useStudioStore.getState().viewport,
      dispatch: (payload) => {
        dispatched.push(payload);
        return useStudioStore.getState().dispatchCommand(payload);
      },
      onViewportChange: (vp) => useStudioStore.getState().setViewport(vp),
    });

    // 1. Brush stroke
    useStudioStore.getState().setActiveTool('brush');
    useStudioStore.getState().setToolOptions({ brushColor: '#EF4444', brushSize: 12 });
    controller.onPointerDown({ x: 10, y: 10, pressure: 0.8 });
    controller.onPointerMove({ x: 30, y: 40, pressure: 0.9 });
    controller.onPointerUp({ x: 30, y: 40 });
    expect(useStudioStore.getState().document.layers).toHaveLength(1);
    expect(useStudioStore.getState().dirty).toBe(true);
    expect(useStudioStore.getState().canUndo).toBe(true);

    // 2. Move selected layer
    useStudioStore.getState().setActiveTool('move');
    controller.onPointerDown({ x: 50, y: 50 });
    controller.onPointerMove({ x: 110, y: 90 });
    controller.onPointerUp({ x: 110, y: 90 });
    const movedLayer = useStudioStore.getState().document.layers[0];
    expect(movedLayer.transform.x).toBe(60);
    expect(movedLayer.transform.y).toBe(40);

    // 3. Shape draw
    useStudioStore.getState().setActiveTool('shape');
    useStudioStore.getState().setToolOptions({ shapeKind: 'ellipse' });
    controller.onPointerDown({ x: 100, y: 100 });
    controller.onPointerUp({ x: 260, y: 200 });
    expect(useStudioStore.getState().document.layers).toHaveLength(2);
    expect(useStudioStore.getState().document.layers[1].data?.shapeKind).toBe('ellipse');

    // 4. Pen path commit & cancel
    useStudioStore.getState().setActiveTool('pen');
    controller.onPointerDown({ x: 0, y: 0 });
    controller.onPointerUp({ x: 0, y: 0 });
    controller.onPointerDown({ x: 120, y: 80 });
    controller.onPointerMove({ x: 140, y: 90 });
    controller.onPointerUp({ x: 140, y: 90 });
    expect(controller.getPendingPenPoints()).toHaveLength(2);
    const committed = controller.commitPenPath(true);
    expect(committed).toHaveLength(2);
    expect(useStudioStore.getState().document.layers).toHaveLength(3);
    expect(useStudioStore.getState().document.layers[2].type).toBe('vector');

    controller.onPointerDown({ x: 5, y: 5 });
    controller.cancelPenPath();
    expect(controller.getPendingPenPoints()).toHaveLength(0);

    // 5. Sketch guide
    useStudioStore.getState().setActiveTool('sketch_guide');
    useStudioStore.getState().setToolOptions({ sketchSemanticColor: '#0066FF' });
    controller.onPointerDown({ x: 15, y: 25 });
    controller.onPointerUp({ x: 45, y: 55 });
    expect(useStudioStore.getState().document.layers).toHaveLength(4);
    expect(useStudioStore.getState().document.layers[3].type).toBe('sketch_guide');

    // 6. Hand pan + wheel zoom
    useStudioStore.getState().setActiveTool('hand');
    controller.onPointerDown({ x: 200, y: 200 });
    controller.onPointerMove({ x: 250, y: 230 });
    controller.onPointerUp({ x: 250, y: 230 });
    expect(useStudioStore.getState().viewport.panX).toBe(50);
    expect(useStudioStore.getState().viewport.panY).toBe(30);

    controller.onWheel({ deltaY: -100, x: 400, y: 300 });
    expect(useStudioStore.getState().viewport.zoom).toBeGreaterThan(1);

    // 7. Store undo/redo, diagnostics, saving stats
    expect(useStudioStore.getState().undo()).toBe(true);
    expect(useStudioStore.getState().document.layers).toHaveLength(3);
    expect(useStudioStore.getState().redo()).toBe(true);
    expect(useStudioStore.getState().document.layers).toHaveLength(4);

    useStudioStore.getState().setRendererStats({ rendererBackend: 'webgl', lastRenderMs: 4.2 });
    useStudioStore.getState().setDiagnosticsOpen(true);
    useStudioStore.getState().setSaving(true);
    useStudioStore.getState().markSaved('2026-12-08T10:00:00.000Z');

    const finalState = useStudioStore.getState();
    expect(finalState.rendererBackend).toBe('webgl');
    expect(finalState.lastRenderMs).toBe(4.2);
    expect(finalState.diagnosticsOpen).toBe(true);
    expect(finalState.dirty).toBe(false);
    expect(finalState.saving).toBe(false);
    expect(finalState.lastSavedAt).toBe('2026-12-08T10:00:00.000Z');
    expect(dispatched.length).toBeGreaterThanOrEqual(5);

    // Audit callback isolation check
    const auditSpy = vi.fn().mockRejectedValue(new Error('audit down'));
    const auditedBus = new CommandBus(createDefaultCommandRegistry(), { onAudit: auditSpy });
    const auditedRes = auditedBus.execute(
      { commandId: 'layer.create', actor: 'user', params: { name: 'Audit Safe' } },
      createEmptySceneDocument('audit-doc', 'Audit'),
    );
    expect(auditedRes.result.ok).toBe(true);
    expect(auditSpy).toHaveBeenCalledTimes(1);
  });
});
