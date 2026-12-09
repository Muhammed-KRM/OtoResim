import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, WheelEvent } from 'react';
import type { LayerNode, WorkspaceMode } from '@otoresim/shared-schema';
import './styles/studio.css';
import { SkiaRenderer } from './engine/canvaskit/SkiaRenderer.js';
import { GhostPreviewManager } from './engine/commands/GhostPreviewManager.js';
import { PointerController } from './engine/tools/PointerController.js';
import { RegionAskTool, type RegionBox } from './engine/tools/RegionAskTool.js';
import { TOOL_SHORTCUTS, type ToolId } from './engine/tools/ToolManager.js';
import type { SketchSemanticColor } from './engine/commands/handlers/layerCommands.js';
import { useStudioStore } from './store/useStudioStore.js';
import { useAgentStore } from './store/useAgentStore.js';
import { apiClient } from './services/apiClient.js';
import { StudioWsClient } from './services/wsClient.js';
import { TopHeaderBar } from './components/layout/TopHeaderBar.js';
import { LeftToolStrip, type StudioToolId } from './components/layout/LeftToolStrip.js';
import { CanvasViewport } from './components/layout/CanvasViewport.js';
import { MobileResponsiveDrawer } from './components/layout/MobileResponsiveDrawer.js';
import { LeftDirectorPanel, type DirectorSuggestedPatch } from './components/panels/LeftDirectorPanel.js';
import { RightPropertiesPanel } from './components/panels/RightPropertiesPanel.js';
import { RightLayersPanel, type QuickLayerType } from './components/panels/RightLayersPanel.js';
import { DevDiagnosticsModal } from './components/panels/DevDiagnosticsModal.js';
import { ThumbnailModePanel } from './components/modes/ThumbnailModePanel.js';
import {
  LogoStudioPanel,
  buildDefaultLogoLayers,
  type LogoGenerateRequest,
} from './components/modes/LogoStudioPanel.js';
import {
  CharacterModePanel,
  buildCharacterScenePresetLayers,
  type AddPropLayerRequest,
  type HandGripStitchRequest,
  type PosePresetId,
  type PropLayerTransformPatch,
} from './components/modes/CharacterModePanel.js';
import {
  applyPalette603010ToScene,
  type Palette603010,
} from './engine/commands/handlers/colorPaletteCommands.js';
import { traceRasterToSvgLayers } from './workers/vtracer.worker.js';
import {
  buildThumbnailTemplateLayers,
  type ThumbnailTemplateId,
} from './engine/templates/thumbnailTemplates.js';
import { exportToPsd, importFromPsd } from './engine/io/PsdBridge.js';
import { bytesToBlob, exportYouTubeJpg } from './engine/io/ExportPipeline.js';
import {
  LayerDecomposeModal,
  type DecomposePreviewLayer,
  type LayerDecomposeRequest,
} from './components/modals/LayerDecomposeModal.js';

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
  const [regionAskActive, setRegionAskActive] = useState(false);
  const [stagedPreviewDoc, setStagedPreviewDoc] = useState<typeof document | null>(null);
  const [decomposeOpen, setDecomposeOpen] = useState(false);
  const [decomposeProcessing, setDecomposeProcessing] = useState(false);
  const [decomposeLayers, setDecomposeLayers] = useState<DecomposePreviewLayer[]>([]);
  const [decomposeError, setDecomposeError] = useState<string | null>(null);
  const [isAiRelighting, setIsAiRelighting] = useState(false);
  const [logoBrandName, setLogoBrandName] = useState(() => {
    try {
      const raw = window.localStorage?.getItem('otoresim:logoPrefs:v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { brandName?: string };
        if (typeof parsed.brandName === 'string' && parsed.brandName.trim()) {
          return parsed.brandName;
        }
      }
    } catch {
      // Yoksay
    }
    return 'OtoResim';
  });
  const [logoPrimaryHex, setLogoPrimaryHex] = useState(() => {
    try {
      const raw = window.localStorage?.getItem('otoresim:logoPrefs:v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { primaryHex?: string };
        if (typeof parsed.primaryHex === 'string' && /^#[0-9A-F]{6}$/i.test(parsed.primaryHex)) {
          return parsed.primaryHex.toUpperCase();
        }
      }
    } catch {
      // Yoksay
    }
    return '#1E3A8A';
  });
  const [logoGenerating, setLogoGenerating] = useState(false);
  const [logoTracing, setLogoTracing] = useState(false);
  const [characterStitching, setCharacterStitching] = useState(false);
  const [undoToast, setUndoToast] = useState<string | null>(null);
  const undoToastTimerRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<SkiaRenderer | null>(null);
  const ghostManagerRef = useRef<GhostPreviewManager | null>(null);
  const regionAskToolRef = useRef<RegionAskTool | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const agentProgressTimersRef = useRef<number[]>([]);

  if (!ghostManagerRef.current) {
    ghostManagerRef.current = new GhostPreviewManager(useStudioStore.getState().commandBus);
  }
  if (!regionAskToolRef.current) {
    regionAskToolRef.current = new RegionAskTool();
  }

  const agentMessages = useAgentStore((s) => s.messages);
  const pendingPatch = useAgentStore((s) => s.pendingPatch);
  const qaResult = useAgentStore((s) => s.qaResult);
  const deepThink = useAgentStore((s) => s.deepThink);
  const agentLoading = useAgentStore((s) => s.isLoading);
  const progressStage = useAgentStore((s) => s.progressStage);
  const progressPercent = useAgentStore((s) => s.progressPercent);
  const wsStatus = useAgentStore((s) => s.wsStatus);
  const agentError = useAgentStore((s) => s.lastError);
  const draftPrompt = useAgentStore((s) => s.draftPrompt);

  const activeDisplayDoc = stagedPreviewDoc ?? document;

  const selectedLayer = useMemo(
    () => activeDisplayDoc.layers.find((layer) => layer.id === selectedLayerId) ?? null,
    [activeDisplayDoc.layers, selectedLayerId],
  );

  // Logo Stüdyosu marka/renk tercihlerini ve bekleyen önizlemeyi yenilemede koru
  useEffect(() => {
    try {
      window.localStorage?.setItem(
        'otoresim:logoPrefs:v1',
        JSON.stringify({ brandName: logoBrandName, primaryHex: logoPrimaryHex }),
      );
    } catch {
      // Yoksay
    }
  }, [logoBrandName, logoPrimaryHex]);

  useEffect(() => {
    const restoredPatch = useAgentStore.getState().pendingPatch;
    if (restoredPatch && restoredPatch.commands.length > 0 && !stagedPreviewDoc) {
      const staged = ghostManagerRef.current?.stage(
        {
          patchId: restoredPatch.patchId,
          summary: restoredPatch.summary,
          rationale: restoredPatch.rationale,
          commands: restoredPatch.commands,
        },
        useStudioStore.getState().document,
        { allowPartial: true },
      );
      if (staged?.ok && staged.staged) {
        setStagedPreviewDoc(staged.staged.previewDoc);
      } else {
        useAgentStore.getState().clearPendingPatch();
      }
    }
  }, []);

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

  // Sahne, seçim veya görünüm değiştiğinde yeniden çiz (GhostPatch önizlemesi dahil)
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setViewport(viewport.panX, viewport.panY, viewport.zoom);
    const stats = renderer.renderScene(activeDisplayDoc, { selectedLayerId });
    setRendererStats({ rendererBackend: stats.backend, lastRenderMs: stats.renderMs });
  }, [activeDisplayDoc, selectedLayerId, viewport.panX, viewport.panY, viewport.zoom, setRendererStats]);

  // WebSocket yönetmen oturumu
  useEffect(() => {
    if (typeof WebSocket === 'undefined') {
      return undefined;
    }
    const client = new StudioWsClient();
    const agentStore = useAgentStore.getState();
    const unsubStatus = client.onStatusChange((status) => {
      agentStore.setWsStatus(status);
    });
    const unsubMsg = client.onMessage((msg) => {
      const store = useAgentStore.getState();
      if (msg.type === 'step_progress') {
        store.setProgress(msg.stage, msg.percent);
      } else if (msg.type === 'ghost_patch') {
        const currentDoc = useStudioStore.getState().document;
        const commands = msg.patch.commands ?? [];
        const staged = ghostManagerRef.current?.stage(
          {
            patchId: msg.patch.patchId,
            summary: msg.patch.summary,
            rationale: msg.patch.rationale,
            commands,
          },
          currentDoc,
        );
        if (staged?.ok && staged.staged) {
          setStagedPreviewDoc(staged.staged.previewDoc);
        }
        store.setPendingPatch({
          patchId: msg.patch.patchId,
          summary: msg.patch.summary,
          rationale: msg.patch.rationale,
          commands,
          status: 'pending',
        });
      } else if (msg.type === 'request_snapshot') {
        try {
          const dataUrl = canvasRef.current?.toDataURL('image/png') ?? '';
          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          client.sendSnapshotResponse(b64, { requestId: msg.requestId });
        } catch {
          client.sendSnapshotResponse('', { requestId: msg.requestId });
        }
      } else if (msg.type === 'verification_result') {
        const cur = store.pendingPatch;
        if (cur && (!msg.patchId || cur.patchId === msg.patchId)) {
          store.setPendingPatch({
            ...cur,
            approvedByVlm: msg.approved,
            critique: msg.critique,
          });
        }
      }
    });
    client.connect(projectId);
    return () => {
      unsubStatus();
      unsubMsg();
      client.disconnect();
    };
  }, [projectId]);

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

      if (event.key.trim().toLowerCase() === 'q') {
        event.preventDefault();
        setRegionAskActive((prev) => !prev);
        return;
      }

      const mapped = TOOL_SHORTCUTS[event.key.trim().toLowerCase()];
      if (mapped) {
        event.preventDefault();
        setRegionAskActive(false);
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

  const clearAgentProgressTimers = useCallback(() => {
    for (const tid of agentProgressTimersRef.current) {
      window.clearTimeout(tid);
    }
    agentProgressTimersRef.current = [];
  }, []);

  const handleCancelAgentMessage = useCallback(() => {
    agentAbortRef.current?.abort();
  }, []);

  const handleSendAgentMessage = useCallback(async (text: string) => {
    agentAbortRef.current?.abort();
    clearAgentProgressTimers();

    const controller = new AbortController();
    agentAbortRef.current = controller;

    const store = useAgentStore.getState();
    const studio = useStudioStore.getState();

    // Sohbetten #HEX renk ve marka adını Logo Stüdyosuna senkronize et
    const hexMatch = text.match(/#([0-9a-fA-F]{6})\b/);
    if (hexMatch) {
      setLogoPrimaryHex(`#${hexMatch[1].toUpperCase()}`);
    }
    const brandMatch = text.match(
      /(?:bu|marka(?:\s+adı)?(?:\s*[:=])?)\s+([A-Za-zÇĞİÖŞÜçğıöşü0-9]+(?:\s+[A-Za-zÇĞİÖŞÜçğıöşü0-9]+){0,2})\s+(?:adında|isimli)/i,
    );
    if (brandMatch?.[1]?.trim()) {
      setLogoBrandName(brandMatch[1].trim());
    }
    store.setError(null);
    store.setLoading(true);
    store.setProgress('İstek hazırlanıyor', 20);
    const userMsg = store.addMessage({ role: 'user', content: text });

    agentProgressTimersRef.current = [
      window.setTimeout(() => {
        if (!controller.signal.aborted && useAgentStore.getState().isLoading) {
          useAgentStore.getState().setProgress('Niyet analiz ediliyor', 42);
        }
      }, 700),
      window.setTimeout(() => {
        if (!controller.signal.aborted && useAgentStore.getState().isLoading) {
          useAgentStore.getState().setProgress('AI yanıtı oluşturuluyor', 72);
        }
      }, 2400),
    ];

    // Boş tuvalde 1920x1080 gereksiz PNG gönderimini atla (hız + timeout koruması)
    let snapshotBase64: string | undefined;
    if (studio.document.layers.length > 0) {
      try {
        const url = canvasRef.current?.toDataURL('image/png');
        if (url && url.includes(',')) {
          snapshotBase64 = url.split(',')[1];
        }
      } catch {
        snapshotBase64 = undefined;
      }
    }

    try {
      const priorHistory = useAgentStore
        .getState()
        .messages.filter((m) => m.id !== userMsg.id && (m.role === 'user' || m.role === 'assistant'))
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      const response = await apiClient.agentChat(
        {
          projectId: studio.projectId,
          message: text,
          history: priorHistory,
          sceneJson: studio.document,
          snapshotBase64,
          deepThink: store.deepThink,
        },
        undefined,
        controller.signal,
      );

      store.addMessage({
        role: 'assistant',
        content: response.reply,
        modelUsed: response.modelUsed,
        ghostPatchId: response.ghostPatch?.patchId,
        clarificationOptions: response.clarificationOptions,
      });

      if (response.ghostPatch && response.ghostPatch.commands.length > 0) {
        const staged = ghostManagerRef.current?.stage(
          {
            patchId: response.ghostPatch.patchId,
            summary: response.ghostPatch.summary,
            rationale: response.ghostPatch.rationale,
            commands: response.ghostPatch.commands,
          },
          studio.document,
          { allowPartial: true },
        );
        if (staged?.ok && staged.staged) {
          setStagedPreviewDoc(staged.staged.previewDoc);
          const effectiveCommands =
            staged.appliedCommands && staged.appliedCommands.length > 0
              ? staged.appliedCommands
              : response.ghostPatch.commands;
          store.setPendingPatch({
            patchId: response.ghostPatch.patchId,
            summary: response.ghostPatch.summary,
            rationale: response.ghostPatch.rationale,
            commands: effectiveCommands,
            status: 'pending',
            approvedByVlm: response.executedVerification,
            ...(staged.warnings && staged.warnings.length > 0
              ? { critique: `Not: ${staged.warnings.length} ikincil adım atlandı.` }
              : {}),
          });
        } else {
          store.setError(
            staged?.error ?? 'Tasarım önizlemesi tuvale uygulanamadı. Lütfen tekrar deneyin.',
          );
        }
      }
    } catch (err) {
      const isAborted =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAborted) {
        store.removeMessage(userMsg.id);
        store.setDraftPrompt(text);
        store.setError(null);
      } else {
        store.setError(err instanceof Error ? err.message : 'AI yönetmen isteği başarısız oldu.');
      }
    } finally {
      clearAgentProgressTimers();
      if (agentAbortRef.current === controller) {
        agentAbortRef.current = null;
      }
      store.setLoading(false);
      store.setProgress(null, 0);
    }
  }, [clearAgentProgressTimers]);

  const showUndoToast = useCallback((label: string) => {
    if (undoToastTimerRef.current !== null) {
      window.clearTimeout(undoToastTimerRef.current);
    }
    setUndoToast(label);
    undoToastTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
      undoToastTimerRef.current = null;
    }, 6000);
  }, []);

  const handleAcceptPatch = useCallback(() => {
    const agentState = useAgentStore.getState();
    const patch = agentState.pendingPatch;
    if (!patch) return;

    for (const cmd of patch.commands) {
      dispatchCommand({
        actor: cmd.actor ?? 'ai_agent',
        commandId: cmd.commandId,
        params: cmd.params,
      });
    }

    ghostManagerRef.current?.reject();
    setStagedPreviewDoc(null);
    agentState.clearPendingPatch();
    showUndoToast('Tasarım uygulandı');
  }, [dispatchCommand, showUndoToast]);

  const handleRejectPatch = useCallback(() => {
    ghostManagerRef.current?.reject();
    setStagedPreviewDoc(null);
    useAgentStore.getState().clearPendingPatch();
  }, []);

  const handleRunRegionAsk = useCallback(async (box: RegionBox, question = 'Bu bölgedeki tasarım uyumu nasıl?') => {
    const store = useAgentStore.getState();
    const studio = useStudioStore.getState();
    const tool = regionAskToolRef.current ?? new RegionAskTool();
    store.setLoading(true);
    try {
      const payload = tool.buildRegionAskPayload({
        projectId: studio.projectId,
        question,
        box,
        layers: studio.document.layers,
        canvasEl: canvasRef.current,
        deepThink: store.deepThink,
        documentWidth: studio.document.width,
        documentHeight: studio.document.height,
      });
      const qa = await apiClient.agentVisualQa(payload);
      store.setQaResult({
        question,
        answer: qa.answer,
        modelUsed: qa.modelUsed,
        suggestedPatch: qa.suggestedPatch
          ? {
              patchId: qa.suggestedPatch.patchId,
              summary: qa.suggestedPatch.summary,
              rationale: qa.suggestedPatch.rationale,
              commands: qa.suggestedPatch.commands,
              status: 'pending',
            }
          : null,
        regionBox: box,
      });
    } catch (err) {
      store.setError(err instanceof Error ? err.message : 'Bölge QA isteği başarısız oldu.');
    } finally {
      store.setLoading(false);
    }
  }, []);

  const handleApplyQaSuggestion = useCallback(
    (patch: DirectorSuggestedPatch) => {
      const commandsToRun = patch.commands ?? [];
      for (const cmd of commandsToRun) {
        dispatchCommand({
          actor: cmd.actor ?? 'ai_agent',
          commandId: cmd.commandId,
          params: cmd.params,
        });
      }
      useAgentStore.getState().setQaResult(null);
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

  const handleDecomposeImage = useCallback(
    async (req: LayerDecomposeRequest) => {
      setDecomposeProcessing(true);
      setDecomposeError(null);
      try {
        const res = await apiClient.visionDecompose({
          projectId,
          imagePngB64: req.imagePngB64,
          selectedItems: req.selectedItems,
        });
        const items = res.layers as unknown as DecomposePreviewLayer[];
        setDecomposeLayers(items);
        for (const item of items) {
          dispatchCommand({
            actor: 'ai_agent',
            commandId: 'layer.create',
            params: {
              type: item.type === 'text' ? 'text' : 'raster',
              name: item.label || 'Ayrıştırılmış Katman',
              semanticRole: item.fillMethod ?? item.fill_method ?? 'decomposed',
              data: {
                fillMethod: item.fillMethod ?? item.fill_method,
                rgbaB64: item.rgbaB64 ?? item.rgba_b64,
                bbox: item.bbox,
              },
            },
          });
        }
      } catch (err) {
        setDecomposeError(
          err instanceof Error ? err.message : 'Katman ayrıştırma başarısız oldu.',
        );
      } finally {
        setDecomposeProcessing(false);
      }
    },
    [dispatchCommand, projectId],
  );

  const handleTriggerAiRelight = useCallback(
    async (layerId: string) => {
      const target = useStudioStore.getState().document.layers.find((l) => l.id === layerId);
      if (!target) return;
      setIsAiRelighting(true);
      try {
        const fgB64 = String(target.data?.rgbaB64 ?? '');
        let bgB64 = '';
        try {
          const url = canvasRef.current?.toDataURL('image/png') ?? '';
          bgB64 = url.includes(',') ? url.split(',')[1] : '';
        } catch {
          bgB64 = '';
        }
        if (!fgB64 || !bgB64) return;
        const relightRaw = (target.data?.relight as Record<string, unknown> | undefined) ?? {};
        const result = await apiClient.visionRelight({
          projectId,
          foregroundPngB64: fgB64,
          backgroundPngB64: bgB64,
          mode: 'ai',
          lightAngleDeg: Number(relightRaw.lightAngleDeg ?? 45),
          strength: Number(relightRaw.strength ?? 0.65),
        });
        dispatchCommand({
          actor: 'ai_agent',
          commandId: 'relight.live_apply',
          params: {
            layerId,
            relight: {
              ...relightRaw,
              mode: result.mode,
              rimColorHex: result.rimColorHex,
              relightedPngB64: result.relightedPngB64,
            },
          },
        });
      } finally {
        setIsAiRelighting(false);
      }
    },
    [dispatchCommand, projectId],
  );

  const triggerDownload = useCallback((blob: Blob, filename: string) => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleExportPsd = useCallback(() => {
    const state = useStudioStore.getState();
    const bytes = exportToPsd(state.document);
    triggerDownload(
      bytesToBlob(bytes, 'image/vnd.adobe.photoshop'),
      `${state.document.name || 'otoresim'}.psd`,
    );
  }, [triggerDownload]);

  const handleImportPsdFile = useCallback(
    async (file: File) => {
      const buffer = await file.arrayBuffer();
      const imported = importFromPsd(buffer);
      loadScene(imported, useStudioStore.getState().projectId);
    },
    [loadScene],
  );

  const handleExportYoutubeJpg = useCallback(async () => {
    const state = useStudioStore.getState();
    const res = await exportYouTubeJpg({
      width: state.document.width,
      height: state.document.height,
      canvasEl: canvasRef.current,
    });
    triggerDownload(
      bytesToBlob(res.bytes, 'image/jpeg'),
      `${state.document.name || 'kapak'}-yt.jpg`,
    );
  }, [triggerDownload]);

  const handleApplyThumbnailTemplate = useCallback(
    (templateId: ThumbnailTemplateId) => {
      const state = useStudioStore.getState();
      const templateLayers = buildThumbnailTemplateLayers(templateId);
      loadScene(
        {
          ...state.document,
          mode: 'thumbnail',
          width: 1920,
          height: 1080,
          layers: templateLayers,
          version: state.document.version + 1,
        },
        state.projectId,
      );
    },
    [loadScene],
  );

  const handleGenerateLogo = useCallback(
    async (req: LogoGenerateRequest) => {
      setLogoGenerating(true);
      try {
        const state = useStudioStore.getState();
        let nextLayers = buildDefaultLogoLayers(req);
        try {
          const remote = await apiClient.designTheoryGenerateLogo({
            brandName: req.brandName,
            style: req.style,
            primaryHex: req.primaryHex,
            scheme: req.colorRule,
            frameStyle: req.frameStyle,
            lineStyle: req.lineStyle,
            useAi: false,
          });
          if (Array.isArray(remote.layers) && remote.layers.length >= 4) {
            nextLayers = remote.layers.map((item, idx) => ({
              id: item.id || `logo_layer_${idx + 1}`,
              name: item.name || item.role || `Logo Katmanı ${idx + 1}`,
              type: 'vector' as const,
              semanticRole: item.role,
              visible: true,
              locked: false,
              opacity: item.role === 'effect_glow' ? 0.72 : 1,
              blendMode: item.role === 'effect_glow' ? ('screen' as const) : ('normal' as const),
              transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
              data: {
                role: item.role,
                fillHex: item.fillHex ?? req.primaryHex,
                strokeHex: item.strokeHex ?? '#FFFFFF',
                svgMarkup: item.svgMarkup ?? item.svg_markup ?? '',
              },
            }));
          }
        } catch {
          // Offline veya proxy dışı durumda yerel deterministik 4 katmanlı logo korunur
        }
        loadScene(
          {
            ...state.document,
            mode: 'logo',
            layers: nextLayers,
            version: state.document.version + 1,
          },
          state.projectId,
        );
      } finally {
        setLogoGenerating(false);
      }
    },
    [loadScene],
  );

  const handleApplyLogoPalette = useCallback(
    (palette: Palette603010) => {
      const state = useStudioStore.getState();
      const updated = applyPalette603010ToScene(state.document, palette);
      loadScene(updated, state.projectId);
    },
    [loadScene],
  );

  const handleTraceSketchToSvg = useCallback(() => {
    setLogoTracing(true);
    try {
      const sample = new Uint8ClampedArray(64 * 64 * 4);
      for (let i = 0; i < 64 * 64; i += 1) {
        sample[i * 4] = 59;
        sample[i * 4 + 1] = 130;
        sample[i * 4 + 2] = 246;
        sample[i * 4 + 3] = 255;
      }
      const traced = traceRasterToSvgLayers(sample, 64, 64, { maxPaths: 4 });
      dispatchCommand({
        actor: 'ai_agent',
        commandId: 'layer.create',
        params: {
          type: 'vector',
          name: 'VTracer SVG Çizimi',
          semanticRole: 'main_symbol',
          data: { svgMarkup: traced.svg, fillHex: traced.paths[0]?.colorHex ?? '#3B82F6' },
        },
      });
    } finally {
      setLogoTracing(false);
    }
  }, [dispatchCommand]);

  const handleApplyCharacterPose = useCallback(
    (presetId: PosePresetId) => {
      const state = useStudioStore.getState();
      const presetLayers = buildCharacterScenePresetLayers(presetId);
      loadScene(
        {
          ...state.document,
          mode: 'character',
          layers: presetLayers,
          version: state.document.version + 1,
        },
        state.projectId,
      );
    },
    [loadScene],
  );

  const handleUpdatePropTransform = useCallback(
    (layerId: string, patch: PropLayerTransformPatch) => {
      const target = useStudioStore.getState().document.layers.find((l) => l.id === layerId);
      if (!target) return;
      handleUpdateLayer(layerId, {
        transform: { ...target.transform, ...patch },
      });
    },
    [handleUpdateLayer],
  );

  const handleAddPropLayer = useCallback(
    (spec: AddPropLayerRequest) => {
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.create',
        params: {
          type: 'raster',
          name: spec.name,
          semanticRole: spec.semanticRole,
          data: { independentProp: true, width: 320, height: 640 },
        },
      });
    },
    [dispatchCommand],
  );

  const handleStitchHandGrip = useCallback(
    async (req: HandGripStitchRequest) => {
      setCharacterStitching(true);
      try {
        const state = useStudioStore.getState();
        const charLayer = state.document.layers.find((l) => l.id === req.targetLayerId);
        const propLayer = state.document.layers.find((l) => l.id === req.propLayerId);
        const charB64 = String(charLayer?.data?.rgbaB64 ?? '');
        const propB64 = String(propLayer?.data?.rgbaB64 ?? '');
        let upperFingerMaskPngB64 = '';
        if (charB64 && propB64) {
          try {
            const res = await apiClient.visionCropStitch({
              projectId: state.projectId,
              targetLayerId: req.targetLayerId,
              propLayerId: req.propLayerId,
              characterPngB64: charB64,
              propPngB64: propB64,
              handBbox: [...req.handBbox],
              prompt: req.prompt,
              featherPx: 12,
              useAi: false,
            });
            upperFingerMaskPngB64 = res.upperFingerMaskPngB64;
          } catch {
            upperFingerMaskPngB64 = '';
          }
        }
        dispatchCommand({
          actor: 'ai_agent',
          commandId: 'canvas.crop_inpaint',
          params: {
            targetLayerId: req.targetLayerId,
            propLayerId: req.propLayerId,
            cropBox: req.contextCropBox,
            handBbox: req.handBbox,
            contextScale: req.contextScale,
            upperFingerMaskPngB64,
          },
        });
      } finally {
        setCharacterStitching(false);
      }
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
        onOpenDecompose={() => setDecomposeOpen(true)}
        onExportPsd={handleExportPsd}
        onImportPsdFile={(file) => {
          void handleImportPsdFile(file);
        }}
      />

      <div className="studio-workspace">
        <LeftToolStrip
          activeTool={activeTool as StudioToolId}
          onSelectTool={(tool) => {
            setRegionAskActive(false);
            setActiveTool(tool as ToolId);
          }}
          activeSketchColor={sketchSemanticColor}
          onSelectSketchColor={(hex) =>
            setToolOptions({ sketchSemanticColor: hex as SketchSemanticColor })
          }
        />

        <LeftDirectorPanel
          messages={agentMessages}
          pendingPatch={pendingPatch}
          qaResult={qaResult}
          deepThink={deepThink}
          isLoading={agentLoading}
          progressStage={progressStage}
          progressPercent={progressPercent}
          wsStatus={wsStatus}
          regionAskActive={regionAskActive}
          lastError={agentError}
          draftValue={draftPrompt}
          onDraftChange={(next) => useAgentStore.getState().setDraftPrompt(next)}
          onToggleDeepThink={(enabled) => useAgentStore.getState().setDeepThink(enabled)}
          onToggleRegionAsk={() => setRegionAskActive((prev) => !prev)}
          onSendMessage={(text) => {
            void handleSendAgentMessage(text);
          }}
          onCancelMessage={handleCancelAgentMessage}
          onAcceptPatch={() => handleAcceptPatch()}
          onRejectPatch={() => handleRejectPatch()}
          onApplyQaSuggestion={handleApplyQaSuggestion}
          onDismissQaResult={() => useAgentStore.getState().setQaResult(null)}
        />

        <CanvasViewport
          canvasRef={canvasRef}
          width={document.width}
          height={document.height}
          zoom={viewport.zoom}
          panX={viewport.panX}
          panY={viewport.panY}
          activeTool={activeTool as StudioToolId}
          onPointerDown={(e) => {
            const pt = toDocPointer(e);
            if (regionAskActive) {
              regionAskToolRef.current?.startDrag(pt.x, pt.y);
              return;
            }
            pointerController.onPointerDown(pt);
          }}
          onPointerMove={(e) => {
            const pt = toDocPointer(e);
            if (regionAskActive && regionAskToolRef.current?.isDragging()) {
              regionAskToolRef.current.updateDrag(pt.x, pt.y);
              return;
            }
            pointerController.onPointerMove(pt);
          }}
          onPointerUp={(e) => {
            const pt = toDocPointer(e);
            if (regionAskActive && regionAskToolRef.current?.isDragging()) {
              const box = regionAskToolRef.current.endDrag(pt.x, pt.y);
              setRegionAskActive(false);
              if (box) {
                void handleRunRegionAsk(box);
              }
              return;
            }
            pointerController.onPointerUp(pt);
          }}
          onWheel={handleCanvasWheel}
          onZoomIn={() => setViewport({ zoom: Math.min(8, Number((viewport.zoom * 1.25).toFixed(2))) })}
          onZoomOut={() => setViewport({ zoom: Math.max(0.1, Number((viewport.zoom / 1.25).toFixed(2))) })}
          onResetView={() => setViewport({ panX: 0, panY: 0, zoom: 1 })}
        />

        <aside className="studio-right-dock" aria-label="Sağ Stüdyo Panelleri">
          {activeDisplayDoc.mode === 'thumbnail' && (
            <ThumbnailModePanel
              layers={activeDisplayDoc.layers}
              selectedLayerId={selectedLayerId}
              onApplyTemplate={handleApplyThumbnailTemplate}
              onSelectLayer={selectLayer}
              onToggleLayerVisible={handleToggleVisibility}
              onUpdateHeadline={(layerId, nextText) => {
                handleUpdateLayer(layerId, { data: { text: nextText } });
              }}
              onSuggestHeadlines={() => {
                void handleSendAgentMessage(
                  'Video kapağı için 5 dikkat çekici Türkçe başlık öner ve öneri yaması hazırla.',
                );
              }}
              onExportYoutubeJpg={() => {
                void handleExportYoutubeJpg();
              }}
              onExportPsd={handleExportPsd}
              onImportPsdFile={(file) => {
                void handleImportPsdFile(file);
              }}
            />
          )}
          {activeDisplayDoc.mode === 'logo' && (
            <LogoStudioPanel
              brandName={logoBrandName}
              onChangeBrandName={setLogoBrandName}
              primaryHex={logoPrimaryHex}
              onChangePrimaryHex={setLogoPrimaryHex}
              layers={activeDisplayDoc.layers}
              selectedLayerId={selectedLayerId}
              onSelectLayer={selectLayer}
              onToggleLayerVisible={handleToggleVisibility}
              onGenerateLogo={(req) => {
                void handleGenerateLogo(req);
              }}
              onTraceSketchToSvg={handleTraceSketchToSvg}
              onApplyPalette={handleApplyLogoPalette}
              isGenerating={logoGenerating}
              isTracing={logoTracing}
            />
          )}
          {activeDisplayDoc.mode === 'character' && (
            <CharacterModePanel
              layers={activeDisplayDoc.layers}
              selectedLayerId={selectedLayerId}
              canvasWidth={activeDisplayDoc.width}
              canvasHeight={activeDisplayDoc.height}
              isStitching={characterStitching}
              onApplyPosePreset={handleApplyCharacterPose}
              onSelectLayer={selectLayer}
              onToggleLayerVisible={handleToggleVisibility}
              onUpdatePropTransform={handleUpdatePropTransform}
              onAddPropLayer={handleAddPropLayer}
              onStitchHandGrip={(req) => {
                void handleStitchHandGrip(req);
              }}
            />
          )}
          <RightPropertiesPanel
            selectedLayer={selectedLayer}
            onUpdateLayer={handleUpdateLayer}
            onTriggerAiRelight={(lid) => {
              void handleTriggerAiRelight(lid);
            }}
            isAiRelighting={isAiRelighting}
          />
          <RightLayersPanel
            layers={activeDisplayDoc.layers}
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

      <LayerDecomposeModal
        isOpen={decomposeOpen}
        onClose={() => setDecomposeOpen(false)}
        onDecompose={handleDecomposeImage}
        isProcessing={decomposeProcessing}
        previewLayers={decomposeLayers}
        errorMessage={decomposeError}
      />

      <MobileResponsiveDrawer
        activeTool={activeTool as StudioToolId}
        onSelectTool={(tool) => {
          setRegionAskActive(false);
          setActiveTool(tool as ToolId);
        }}
        onSendPrompt={(text) => {
          void handleSendAgentMessage(text);
        }}
        isLoading={agentLoading}
        activeSketchColor={sketchSemanticColor}
        onSelectSketchColor={(hex) =>
          setToolOptions({ sketchSemanticColor: hex as SketchSemanticColor })
        }
      />

      {pendingPatch && stagedPreviewDoc ? (
        <div
          role="region"
          aria-label="Önizleme Modu Çubuğu"
          style={{
            position: 'fixed',
            top: 54,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 40,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '6px 12px',
            borderRadius: 999,
            background: 'rgba(15, 23, 42, 0.92)',
            border: '1px solid var(--studio-accent-blue)',
            color: '#f8fafc',
            fontSize: 12,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
          }}
        >
          <span>Önizleme Modu (Kalıcı değil)</span>
          <button
            type="button"
            className="studio-btn studio-btn-primary"
            onClick={() => handleAcceptPatch()}
            style={{ height: 24, padding: '0 10px', fontSize: 11 }}
          >
            Uygula
          </button>
          <button
            type="button"
            className="studio-btn studio-btn-ghost"
            onClick={() => handleRejectPatch()}
            style={{ height: 24, padding: '0 10px', fontSize: 11 }}
          >
            Vazgeç
          </button>
        </div>
      ) : null}

      {activeDisplayDoc.mode === 'free' &&
      agentMessages.some(
        (m) => m.role === 'user' && /\b(logo|amblem|marka)\b/i.test(m.content),
      ) ? (
        <div
          role="status"
          style={{
            position: 'fixed',
            bottom: undoToast ? 64 : 20,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 40,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 12px',
            borderRadius: 999,
            background: 'rgba(30, 41, 59, 0.94)',
            border: '1px solid var(--studio-border-strong)',
            color: '#e2e8f0',
            fontSize: 12,
          }}
        >
          <span>Logo tasarımı için özel vektör araçları Logo Stüdyosunda hazır.</span>
          <button
            type="button"
            className="studio-btn studio-btn-primary"
            onClick={() => handleModeChange('logo')}
            style={{ height: 24, padding: '0 10px', fontSize: 11 }}
          >
            Logo Stüdyosuna Geç
          </button>
        </div>
      ) : null}

      {undoToast ? (
        <div
          role="status"
          aria-label="Geri Al Bildirimi"
          style={{
            position: 'fixed',
            bottom: 20,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 45,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 14px',
            borderRadius: 999,
            background: 'rgba(15, 23, 42, 0.95)',
            border: '1px solid rgba(34, 197, 94, 0.5)',
            color: '#f8fafc',
            fontSize: 12,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
          }}
        >
          <span>{undoToast}</span>
          <button
            type="button"
            className="studio-btn studio-btn-ghost"
            onClick={() => {
              undo();
              setUndoToast(null);
            }}
            style={{ height: 24, padding: '0 10px', fontSize: 11, color: '#93c5fd' }}
          >
            Geri Al
          </button>
        </div>
      ) : null}
    </div>
  );
}
