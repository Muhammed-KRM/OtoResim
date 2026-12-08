import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, WheelEvent } from 'react';
import type { LayerNode, WorkspaceMode } from '@otoresim/shared-schema';
import './styles/studio.css';
import { SkiaRenderer } from './engine/canvaskit/SkiaRenderer.js';
import { PointerController } from './engine/tools/PointerController.js';
import { TOOL_SHORTCUTS, type ToolId } from './engine/tools/ToolManager.js';
import type { SketchSemanticColor } from './engine/commands/handlers/layerCommands.js';
import { useStudioStore } from './store/useStudioStore.js';
import { apiClient } from './services/apiClient.js';
import { TopHeaderBar } from './components/layout/TopHeaderBar.js';
import { LeftToolStrip, type StudioToolId } from './components/layout/LeftToolStrip.js';
import { CanvasViewport } from './components/layout/CanvasViewport.js';
import { RightPropertiesPanel } from './components/panels/RightPropertiesPanel.js';
import { RightLayersPanel, type QuickLayerType } from './components/panels/RightLayersPanel.js';
import { DevDiagnosticsModal } from './components/panels/DevDiagnosticsModal.js';

export function App() {
  const projectId = useStudioStore((s) => s.projectId);
  const document = useStudioStore((s) => s.document);
  const selectedLayerId = useStudioStore((s) => s.selectedLayerId);
  const activeTool = useStudioStore((s) => s.activeTool);
  const sketchSemanticColor = useStudioStore((s) => s.sketchSemanticColor);
  const shapeKind = useStudioStore((s) => s.shapeKind);
  const viewport = useStudioStore((s) => s.viewport);
  const rendererBackend = useStudioStore((s) => s.rendererBackend);
  const lastRenderMs = useStudioStore((s) => s.lastRenderMs);
  const dirty = useStudioStore((s) => s.dirty);
  const saving = useStudioStore((s) => s.saving);
  const canUndo = useStudioStore((s) => s.canUndo);
  const canRedo = useStudioStore((s) => s.canRedo);
  const diagnosticsOpen = useStudioStore((s) => s.diagnosticsOpen);

  const loadScene = useStudioStore((s) => s.loadScene);
  const dispatchCommand = useStudioStore((s) => s.dispatchCommand);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const selectLayer = useStudioStore((s) => s.selectLayer);
  const setActiveTool = useStudioStore((s) => s.setActiveTool);
  const setToolOptions = useStudioStore((s) => s.setToolOptions);
  const setViewport = useStudioStore((s) => s.setViewport);
  const setRendererStats = useStudioStore((s) => s.setRendererStats);
  const markSaved = useStudioStore((s) => s.markSaved);
  const setSaving = useStudioStore((s) => s.setSaving);
  const setDiagnosticsOpen = useStudioStore((s) => s.setDiagnosticsOpen);

  const [apiHealthy, setApiHealthy] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<SkiaRenderer | null>(null);

  const selectedLayer = useMemo(
    () => document.layers.find((layer) => layer.id === selectedLayerId) ?? null,
    [document.layers, selectedLayerId],
  );

  // Backend sağlık kontrolü
  useEffect(() => {
    let cancelled = false;
    apiClient
      .getHealth()
      .then((res) => {
        if (!cancelled) {
          setApiHealthy(res.status === 'ok');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setApiHealthy(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Skia / CanvasKit Renderer yaşam döngüsü
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const renderer = new SkiaRenderer(canvas);
    rendererRef.current = renderer;
    let disposed = false;

    renderer
      .init()
      .then((backend) => {
        if (disposed) return;
        setRendererStats({ rendererBackend: backend });
        const stats = renderer.renderScene(useStudioStore.getState().document, {
          selectedLayerId: useStudioStore.getState().selectedLayerId,
        });
        setRendererStats({ rendererBackend: stats.backend, lastRenderMs: stats.renderMs });
      })
      .catch(() => {
        if (!disposed) {
          setRendererStats({ rendererBackend: 'fallback_2d' });
        }
      });

    return () => {
      disposed = true;
      renderer.dispose();
      if (rendererRef.current === renderer) {
        rendererRef.current = null;
      }
    };
  }, [setRendererStats]);

  // Sahne, seçim veya görünüm değiştiğinde yeniden çiz
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setViewport(viewport.panX, viewport.panY, viewport.zoom);
    const stats = renderer.renderScene(document, { selectedLayerId });
    setRendererStats({ rendererBackend: stats.backend, lastRenderMs: stats.renderMs });
  }, [document, selectedLayerId, viewport.panX, viewport.panY, viewport.zoom, setRendererStats]);

  // Unified PointerController
  const pointerController = useMemo(
    () =>
      new PointerController({
        getActiveTool: () => useStudioStore.getState().activeTool,
        getToolOptions: () => {
          const st = useStudioStore.getState();
          return {
            brushColor: st.brushColor,
            brushSize: st.brushSize,
            sketchSemanticColor: st.sketchSemanticColor,
            shapeKind: st.shapeKind,
          };
        },
        getSelectedLayer: () => {
          const st = useStudioStore.getState();
          return st.document.layers.find((l) => l.id === st.selectedLayerId) ?? null;
        },
        getViewport: () => useStudioStore.getState().viewport,
        dispatch: (payload) => useStudioStore.getState().dispatchCommand(payload),
        onViewportChange: (nextVp) => useStudioStore.getState().setViewport(nextVp),
      }),
    [],
  );

  const handleSave = useCallback(async () => {
    const state = useStudioStore.getState();
    setSaving(true);
    try {
      if (state.projectId === 'local-draft') {
        const created = await apiClient.createProject({
          name: state.document.name,
          mode: state.document.mode,
          width: state.document.width,
          height: state.document.height,
          scene_json: state.document,
        });
        loadScene(created.scene_json, created.id);
      } else {
        await apiClient.updateProject(state.projectId, {
          name: state.document.name,
          mode: state.document.mode,
          width: state.document.width,
          height: state.document.height,
          scene_json: state.document,
        });
      }
      markSaved();
    } catch {
      setSaving(false);
    }
  }, [loadScene, markSaved, setSaving]);

  // Klavye kısayolları (Ctrl+Z, Ctrl+Y, Ctrl+S ve V/B/P/T/U/G/H/Z araç kısayolları)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void handleSave();
        return;
      }
      if (isEditingText || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const mapped = TOOL_SHORTCUTS[event.key.trim().toLowerCase()];
      if (mapped) {
        event.preventDefault();
        setActiveTool(mapped);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, redo, setActiveTool, undo]);

  const toDocPointer = useCallback((event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const canvasX = (event.clientX - rect.left) * scaleX;
    const canvasY = (event.clientY - rect.top) * scaleY;
    const docCoords = rendererRef.current?.screenToDoc(canvasX, canvasY) ?? {
      x: canvasX,
      y: canvasY,
    };
    return {
      x: Math.round(docCoords.x),
      y: Math.round(docCoords.y),
      pressure: event.pressure || 1,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      button: event.button,
    };
  }, []);

  const handleCanvasWheel = useCallback(
    (event: WheelEvent<HTMLCanvasElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      pointerController.onWheel({
        deltaY: event.deltaY,
        deltaX: event.deltaX,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        ctrlKey: event.ctrlKey,
      });
    },
    [pointerController],
  );

  const handleModeChange = useCallback(
    (nextMode: WorkspaceMode) => {
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.update',
        params: { workspaceMode: nextMode },
      });
    },
    [dispatchCommand],
  );

  const handleProjectNameChange = useCallback(
    (nextName: string) => {
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.update',
        params: { sceneName: nextName },
      });
    },
    [dispatchCommand],
  );

  const handleUpdateLayer = useCallback(
    (layerId: string, patch: Partial<LayerNode>) => {
      const targetLayer = useStudioStore
        .getState()
        .document.layers.find((l) => l.id === layerId);

      if (patch.styles) {
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.set_style',
          params: { layerId, styles: patch.styles },
        });
        return;
      }

      if (
        targetLayer?.type === 'text' &&
        patch.data &&
        (patch.data.text !== undefined || patch.data.warp !== undefined)
      ) {
        dispatchCommand({
          actor: 'user',
          commandId: 'text.warp_edge',
          params: {
            layerId,
            ...(patch.data.text !== undefined ? { text: patch.data.text } : {}),
            ...(patch.data.warp !== undefined ? { warp: patch.data.warp } : {}),
          },
        });
        return;
      }

      dispatchCommand({
        actor: 'user',
        commandId: 'layer.update',
        params: {
          layerId,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.visible !== undefined ? { visible: patch.visible } : {}),
          ...(patch.locked !== undefined ? { locked: patch.locked } : {}),
          ...(patch.opacity !== undefined ? { opacity: patch.opacity } : {}),
          ...(patch.blendMode !== undefined ? { blendMode: patch.blendMode } : {}),
          ...(patch.transform !== undefined ? { transform: patch.transform } : {}),
          ...(patch.data !== undefined ? { data: patch.data } : {}),
        },
      });
    },
    [dispatchCommand],
  );

  const handleAddQuickLayer = useCallback(
    (type: QuickLayerType) => {
      if (type === 'text') {
        dispatchCommand({
          actor: 'user',
          commandId: 'text.create',
          params: {
            text: 'Yeni Başlık',
            x: 240,
            y: 300,
            fontSize: 64,
            colorHex: '#FFFFFF',
          },
        });
        return;
      }
      if (type === 'shape') {
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.create',
          params: {
            type: 'shape',
            shapeKind,
            x: 320,
            y: 260,
            width: 240,
            height: 160,
            fillHex: '#3B82F6',
            strokeHex: '#FFFFFF',
            strokeWidth: 2,
          },
        });
        return;
      }
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.create',
        params: {
          type: 'sketch_guide',
          sketchSemanticColor,
          strokes: [
            { x: 220, y: 220, pressure: 1 },
            { x: 460, y: 310, pressure: 1 },
          ],
          strokeSize: 6,
        },
      });
    },
    [dispatchCommand, shapeKind, sketchSemanticColor],
  );

  const handleToggleVisibility = useCallback(
    (layerId: string) => {
      const target = useStudioStore.getState().document.layers.find((l) => l.id === layerId);
      if (!target) return;
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.update',
        params: { layerId, visible: !target.visible },
      });
    },
    [dispatchCommand],
  );

  const handleReorderLayer = useCallback(
    (layerId: string, direction: 'up' | 'down') => {
      const layers = useStudioStore.getState().document.layers;
      const idx = layers.findIndex((l) => l.id === layerId);
      if (idx === -1) return;
      const toIndex = direction === 'up' ? idx + 1 : idx - 1;
      if (toIndex < 0 || toIndex >= layers.length) return;
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.reorder',
        params: { layerId, toIndex },
      });
    },
    [dispatchCommand],
  );

  const handleDeleteLayer = useCallback(
    (layerId: string) => {
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.delete',
        params: { layerId },
      });
    },
    [dispatchCommand],
  );

  return (
    <div className="studio-shell" data-project-id={projectId}>
      <TopHeaderBar
        projectName={document.name}
        onProjectNameChange={handleProjectNameChange}
        mode={document.mode}
        onModeChange={handleModeChange}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={() => {
          undo();
        }}
        onRedo={() => {
          redo();
        }}
        dirty={dirty}
        saving={saving}
        onSave={() => {
          void handleSave();
        }}
        zoom={viewport.zoom}
        onResetZoom={() => setViewport({ panX: 0, panY: 0, zoom: 1 })}
        renderMs={lastRenderMs}
        renderBackend={rendererBackend}
        apiHealthy={apiHealthy}
        onOpenDiagnostics={() => setDiagnosticsOpen(true)}
      />

      <div className="studio-workspace">
        <LeftToolStrip
          activeTool={activeTool as StudioToolId}
          onSelectTool={(tool) => setActiveTool(tool as ToolId)}
          activeSketchColor={sketchSemanticColor}
          onSelectSketchColor={(hex) =>
            setToolOptions({ sketchSemanticColor: hex as SketchSemanticColor })
          }
        />

        <CanvasViewport
          canvasRef={canvasRef}
          width={document.width}
          height={document.height}
          zoom={viewport.zoom}
          panX={viewport.panX}
          panY={viewport.panY}
          activeTool={activeTool as StudioToolId}
          onPointerDown={(e) => pointerController.onPointerDown(toDocPointer(e))}
          onPointerMove={(e) => pointerController.onPointerMove(toDocPointer(e))}
          onPointerUp={(e) => pointerController.onPointerUp(toDocPointer(e))}
          onWheel={handleCanvasWheel}
          onZoomIn={() => setViewport({ zoom: Math.min(8, Number((viewport.zoom * 1.25).toFixed(2))) })}
          onZoomOut={() => setViewport({ zoom: Math.max(0.1, Number((viewport.zoom / 1.25).toFixed(2))) })}
          onResetView={() => setViewport({ panX: 0, panY: 0, zoom: 1 })}
        />

        <aside className="studio-right-dock" aria-label="Sağ Stüdyo Panelleri">
          <RightPropertiesPanel selectedLayer={selectedLayer} onUpdateLayer={handleUpdateLayer} />
          <RightLayersPanel
            layers={document.layers}
            selectedLayerId={selectedLayerId}
            onSelectLayer={selectLayer}
            onToggleVisibility={handleToggleVisibility}
            onReorderLayer={handleReorderLayer}
            onDeleteLayer={handleDeleteLayer}
            onAddLayer={handleAddQuickLayer}
          />
        </aside>
      </div>

      <DevDiagnosticsModal isOpen={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
    </div>
  );
}
