import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, WheelEvent } from 'react';
import type { CommandActor, CommandId, LayerNode, WorkspaceMode } from '@otoresim/shared-schema';
import './styles/studio.css';
import { SkiaRenderer } from './engine/canvaskit/SkiaRenderer.js';
import { GhostPreviewManager } from './engine/commands/GhostPreviewManager.js';
import {
  PointerController,
  type TransientOverlay,
} from './engine/tools/PointerController.js';
import { RegionAskTool, type RegionBox } from './engine/tools/RegionAskTool.js';
import { TOOL_SHORTCUTS, type ToolId } from './engine/tools/ToolManager.js';
import type { SketchSemanticColor } from './engine/commands/handlers/layerCommands.js';
import { useStudioStore } from './store/useStudioStore.js';
import { useAgentStore } from './store/useAgentStore.js';
import { apiClient, createCorrelationId } from './services/apiClient.js';
import { StudioWsClient } from './services/wsClient.js';
import {
  DEFAULT_CUTOUT_MAX_SIDE_PX,
  captureScenePngB64,
  downloadOresimScene,
  encodeRgbaToPngB64,
  estimateBackgroundRimHex,
  exportFormatAndDownload,
  extractLayerImageB64,
  importOresimSceneFile,
  rasterizeLayerForVTracer,
  rasterizeLayerToCanvasRgba,
  rasterizeLayerToRgbaSync,
  readImageFileForCanvas,
  runClientCutout,
  stripDataUriPrefix,
  toPngDataUri,
} from './services/cutoutAndRasterize.js';
import { computeCutoutTargetSize } from './workers/aiCutout.worker.js';
import { TopHeaderBar, type ExportFormatId } from './components/layout/TopHeaderBar.js';
import {
  LeftToolStrip,
  type ShapeBooleanOp,
  type StudioToolId,
} from './components/layout/LeftToolStrip.js';
import { CanvasViewport } from './components/layout/CanvasViewport.js';
import {
  DockablePanelSlot,
  type FloatingPanelGeometry,
} from './components/layout/DockablePanelSlot.js';
import { MobileResponsiveDrawer } from './components/layout/MobileResponsiveDrawer.js';
import {
  DEFAULT_SKETCH_LEGEND_ITEMS,
  LeftDirectorPanel,
  type DirectorPanelTab,
  type DirectorSuggestedPatch,
  type SketchLegendEntryItem,
} from './components/panels/LeftDirectorPanel.js';
import { RightPropertiesPanel } from './components/panels/RightPropertiesPanel.js';
import { RightLayersPanel, type QuickLayerType } from './components/panels/RightLayersPanel.js';
import { DevDiagnosticsModal } from './components/panels/DevDiagnosticsModal.js';
import {
  ThumbnailModePanel,
  type BackgroundAtmospherePatch,
} from './components/modes/ThumbnailModePanel.js';
import {
  LogoStudioPanel,
  buildDefaultLogoLayers,
  type LogoGenerateRequest,
} from './components/modes/LogoStudioPanel.js';
import {
  CharacterModePanel,
  buildCharacterScenePresetLayers,
  type AddPropLayerRequest,
  type GenerateCharacterFromPoseRequest,
  type HandGripStitchRequest,
  type PosePresetId,
  type PropLayerTransformPatch,
} from './components/modes/CharacterModePanel.js';
import {
  applyPalette603010ToScene,
  type Palette603010,
} from './engine/commands/handlers/colorPaletteCommands.js';
import { preloadRareFonts } from './engine/fonts/fontCatalog.js';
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
  type DetectedSemanticObject,
  type LayerDecomposeDetectedRequest,
  type LayerDecomposeRequest,
} from './components/modals/LayerDecomposeModal.js';

interface WsChatCompletionPayload {
  reply: string;
  ghostPatch?: {
    patchId: string;
    summary: string;
    rationale: string;
    commands: Array<{ actor: CommandActor; commandId: CommandId; params: Record<string, unknown> }>;
    status?: string;
  } | null;
  clarificationOptions?: Array<{ label: string; promptText: string }>;
  executedVerification: boolean;
  modelUsed: string;
  correlationId: string;
}

const VIEWPORT_SAFE_TOOLS: ReadonlySet<string> = new Set([
  'move',
  'brush',
  'pen',
  'text',
  'shape',
  'sketch_guide',
  'hand',
  'zoom',
]);

function mapToolForViewport(tool: ToolId): StudioToolId {
  if (VIEWPORT_SAFE_TOOLS.has(tool)) {
    return tool as StudioToolId;
  }
  if (tool === 'eraser') return 'brush';
  if (tool === 'node_bend') return 'pen';
  return 'shape';
}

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
  const [availableModels, setAvailableModels] = useState<string[]>([
    'gemini-3.8-flash-tiered',
    'gemini-4-neon-medium',
    'gemini-4-hydrogen-tiered-high',
    'gemini-4-carbon',
    'gemini-nano-banana-3',
  ]);
  const [modelRoles, setModelRoles] = useState<Record<string, string>>({});
  const [modelOverrides, setModelOverrides] = useState<Record<string, string>>({});

  const [directorTab, setDirectorTab] = useState<DirectorPanelTab>('director');
  const [sketchLegend, setSketchLegend] = useState<SketchLegendEntryItem[]>(() => [
    ...DEFAULT_SKETCH_LEGEND_ITEMS,
  ]);
  const [isGeneratingSketch, setIsGeneratingSketch] = useState(false);

  const [regionAskActive, setRegionAskActive] = useState(false);
  const [pendingRegionBox, setPendingRegionBox] = useState<RegionBox | null>(null);
  const [regionPromptInput, setRegionPromptInput] = useState('');
  const [isRegionInpainting, setIsRegionInpainting] = useState(false);

  const [stagedPreviewDoc, setStagedPreviewDoc] = useState<typeof document | null>(null);
  const [decomposeOpen, setDecomposeOpen] = useState(false);
  const [decomposeProcessing, setDecomposeProcessing] = useState(false);
  const [decomposeLayers, setDecomposeLayers] = useState<DecomposePreviewLayer[]>([]);
  const [decomposeError, setDecomposeError] = useState<string | null>(null);
  const [isAiRelighting, setIsAiRelighting] = useState(false);
  const [isCuttingOutSpeaker, setIsCuttingOutSpeaker] = useState(false);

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
  const [logoUseAiSvg, setLogoUseAiSvg] = useState(true);
  const [logoGenerating, setLogoGenerating] = useState(false);
  const [logoTracing, setLogoTracing] = useState(false);

  const [characterStitching, setCharacterStitching] = useState(false);
  const [isGeneratingFromPose, setIsGeneratingFromPose] = useState(false);

  const [leftDockWidth, setLeftDockWidth] = useState<number>(() => {
    try {
      const raw = window.localStorage?.getItem('otoresim:ui:dock:v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { leftDockWidth?: number };
        if (typeof parsed.leftDockWidth === 'number' && parsed.leftDockWidth >= 260) {
          return Math.min(540, parsed.leftDockWidth);
        }
      }
    } catch {
      // Yoksay
    }
    return 316;
  });
  const [rightDockWidth, setRightDockWidth] = useState<number>(() => {
    try {
      const raw = window.localStorage?.getItem('otoresim:ui:dock:v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { rightDockWidth?: number };
        if (typeof parsed.rightDockWidth === 'number' && parsed.rightDockWidth >= 280) {
          return Math.min(600, parsed.rightDockWidth);
        }
      }
    } catch {
      // Yoksay
    }
    return 356;
  });
  const [rightDockTab, setRightDockTab] = useState<'split' | 'studio' | 'properties' | 'layers'>(
    'split',
  );
  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>({});
  const [detachedPanels, setDetachedPanels] = useState<Record<string, boolean>>({});
  const [dockWeights, setDockWeights] = useState<{
    studio: number;
    properties: number;
    layers: number;
  }>({
    studio: 0.36,
    properties: 0.28,
    layers: 0.36,
  });
  const [floatingGeometries, setFloatingGeometries] = useState<Record<string, FloatingPanelGeometry>>({
    studio: { x: 420, y: 78, width: 360, height: 520 },
    properties: { x: 520, y: 110, width: 340, height: 460 },
    layers: { x: 640, y: 140, width: 340, height: 480 },
  });
  const rightDockSlotsRef = useRef<HTMLDivElement | null>(null);

  const [undoToast, setUndoToast] = useState<string | null>(null);
  const undoToastTimerRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<SkiaRenderer | null>(null);
  const transientOverlayRef = useRef<TransientOverlay | null>(null);
  const stagedPreviewDocRef = useRef<typeof document | null>(null);
  const ghostManagerRef = useRef<GhostPreviewManager | null>(null);
  const regionAskToolRef = useRef<RegionAskTool | null>(null);
  const wsClientRef = useRef<StudioWsClient | null>(null);
  const wsPendingTurnRef = useRef<{
    resolve: (res: WsChatCompletionPayload) => void;
    reject: (err: Error) => void;
  } | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const agentProgressTimersRef = useRef<number[]>([]);
  const modelOverridesRef = useRef<Record<string, string>>({});

  stagedPreviewDocRef.current = stagedPreviewDoc;
  modelOverridesRef.current = modelOverrides;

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

  // Logo Stüdyosu marka/renk tercihlerini ve nadir fontları yükle
  useEffect(() => {
    preloadRareFonts();
  }, []);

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
    try {
      window.localStorage?.setItem(
        'otoresim:ui:dock:v1',
        JSON.stringify({ leftDockWidth, rightDockWidth }),
      );
    } catch {
      // Yoksay
    }
  }, [leftDockWidth, rightDockWidth]);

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
        stagedPreviewDocRef.current = staged.staged.previewDoc;
        setStagedPreviewDoc(staged.staged.previewDoc);
      } else {
        useAgentStore.getState().clearPendingPatch();
      }
    }
  }, []);

  // Backend sağlık ve çalışma zamanı model kataloğu kontrolü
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

    apiClient
      .getModels()
      .then((res) => {
        if (cancelled || !res || typeof res !== 'object') return;
        if (Array.isArray(res.availableModels) && res.availableModels.length > 0) {
          const merged = Array.from(
            new Set([...res.availableModels, 'gemini-4-carbon']),
          );
          setAvailableModels(merged);
        }
        if (res.roles && typeof res.roles === 'object' && !Array.isArray(res.roles)) {
          setModelRoles(res.roles);
        }
      })
      .catch(() => {
        // Çevrimdışı veya test ortamında varsayılan model listesi korunur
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
        const st = useStudioStore.getState();
        const stats = renderer.renderScene(stagedPreviewDocRef.current ?? st.document, {
          selectedLayerId: st.selectedLayerId,
          activeTool: st.activeTool,
          transientOverlay: transientOverlayRef.current,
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

  // Sahne, seçim, aktif araç veya görünüm değiştiğinde yeniden çiz (GhostPatch + tutamaçlar dahil)
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setViewport(viewport.panX, viewport.panY, viewport.zoom);
    const stats = renderer.renderScene(activeDisplayDoc, {
      selectedLayerId,
      activeTool,
      transientOverlay: transientOverlayRef.current,
    });
    setRendererStats({ rendererBackend: stats.backend, lastRenderMs: stats.renderMs });
  }, [
    activeDisplayDoc,
    selectedLayerId,
    activeTool,
    viewport.panX,
    viewport.panY,
    viewport.zoom,
    setRendererStats,
  ]);

  const renderSnapshot = useCallback((maxSidePx = 1024): string => {
    const docForSnap = stagedPreviewDocRef.current ?? useStudioStore.getState().document;
    rendererRef.current?.renderScene(docForSnap, {
      selectedLayerId: null,
      activeTool: useStudioStore.getState().activeTool,
      transientOverlay: null,
    });
    return captureScenePngB64(canvasRef.current, docForSnap, maxSidePx);
  }, []);

  // WebSocket yönetmen oturumu (canlı step_progress + request_snapshot -> renderSnapshot() -> VLM doğrulama)
  useEffect(() => {
    if (typeof WebSocket === 'undefined') {
      return undefined;
    }
    const client = new StudioWsClient({
      webSocketFactory: (url) => {
        const ws = new WebSocket(url);
        ws.addEventListener('message', (event: MessageEvent) => {
          if (typeof event.data !== 'string') return;
          try {
            const raw = JSON.parse(event.data) as Record<string, unknown>;
            if (raw && raw.type === 'chat_result' && wsPendingTurnRef.current) {
              const pending = wsPendingTurnRef.current;
              wsPendingTurnRef.current = null;
              pending.resolve({
                reply: typeof raw.reply === 'string' ? raw.reply : 'Tasarım önerisi hazırlandı.',
                ghostPatch:
                  raw.ghostPatch && typeof raw.ghostPatch === 'object'
                    ? (raw.ghostPatch as WsChatCompletionPayload['ghostPatch'])
                    : null,
                clarificationOptions: Array.isArray(raw.clarificationOptions)
                  ? (raw.clarificationOptions as Array<{ label: string; promptText: string }>)
                  : [],
                executedVerification: Boolean(raw.executedVerification),
                modelUsed: typeof raw.modelUsed === 'string' ? raw.modelUsed : 'ws-orchestrator',
                correlationId:
                  typeof raw.correlationId === 'string' ? raw.correlationId : createCorrelationId(),
              });
            }
          } catch {
            // Geçersiz JSON StudioWsClient tarafından işlenir
          }
        });
        return ws;
      },
    });
    wsClientRef.current = client;

    const agentStore = useAgentStore.getState();
    const unsubStatus = client.onStatusChange((status) => {
      agentStore.setWsStatus(status);
      if (status === 'disconnected' && wsPendingTurnRef.current) {
        const pending = wsPendingTurnRef.current;
        wsPendingTurnRef.current = null;
        pending.reject(new Error('WebSocket bağlantısı kesildi.'));
      }
    });
    const unsubMsg = client.onMessage((msg) => {
      const store = useAgentStore.getState();
      if (msg.type === 'step_progress') {
        store.setProgress(msg.stage, msg.percent ?? 55);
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
          { allowPartial: true },
        );
        if (staged?.ok && staged.staged) {
          stagedPreviewDocRef.current = staged.staged.previewDoc;
          setStagedPreviewDoc(staged.staged.previewDoc);
          rendererRef.current?.renderScene(staged.staged.previewDoc, {
            selectedLayerId: null,
          });
        }
        const effectiveCommands =
          staged?.appliedCommands && staged.appliedCommands.length > 0
            ? staged.appliedCommands
            : commands;
        clearAgentProgressTimers();
        store.setProgress('Görsel kalite doğrulanıyor', 90);
        store.setPendingPatch({
          patchId: msg.patch.patchId,
          summary: msg.patch.summary,
          rationale: msg.patch.rationale,
          commands: effectiveCommands,
          status: 'pending',
        });
      } else if (msg.type === 'request_snapshot') {
        try {
          const snapB64 = renderSnapshot(msg.maxSidePx ?? 1024);
          const docNow = stagedPreviewDocRef.current ?? useStudioStore.getState().document;
          client.sendSnapshotResponse(snapB64, {
            requestId: msg.requestId,
            width: docNow.width,
            height: docNow.height,
            correlationId: msg.correlationId,
          });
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
      } else if (msg.type === 'error' && wsPendingTurnRef.current) {
        const pending = wsPendingTurnRef.current;
        wsPendingTurnRef.current = null;
        pending.reject(new Error(msg.message));
      }
    });
    client.connect(projectId);
    return () => {
      unsubStatus();
      unsubMsg();
      client.disconnect();
      if (wsClientRef.current === client) {
        wsClientRef.current = null;
      }
    };
  }, [projectId, renderSnapshot]);

  const handleSmartCutoutLayer = useCallback(
    async (layerId: string) => {
      const target = useStudioStore.getState().document.layers.find((l) => l.id === layerId);
      if (!target || target.locked) return;
      const cutout = await runClientCutout(target, {
        maxSidePx: DEFAULT_CUTOUT_MAX_SIDE_PX,
      });
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.update',
        params: {
          layerId: target.id,
          data: {
            ...(target.data ?? {}),
            width: target.data?.width ?? cutout.width,
            height: target.data?.height ?? cutout.height,
            imageB64: cutout.pngB64,
            rgbaB64: cutout.pngB64,
            dataUri: cutout.dataUri,
            mimeType: 'image/png',
            cutoutMode: cutout.backend,
          },
        },
      });
      selectLayer(target.id);
      showUndoToast('Akıllı dekupe uygulandı');
    },
    [dispatchCommand, selectLayer, showUndoToast],
  );

  // Unified PointerController (60 FPS transient patch + hit-test + eyedropper + smart cutout + Q box)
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
        getLayers: () => useStudioStore.getState().document.layers,
        getSelectedLayer: () => {
          const st = useStudioStore.getState();
          return st.document.layers.find((l) => l.id === st.selectedLayerId) ?? null;
        },
        getViewport: () => useStudioStore.getState().viewport,
        dispatch: (payload) => useStudioStore.getState().dispatchCommand(payload),
        onViewportChange: (nextVp) => useStudioStore.getState().setViewport(nextVp),
        onSelectLayer: (layerId) => useStudioStore.getState().selectLayer(layerId),
        onTransientPatch: (patch) => {
          transientOverlayRef.current = patch;
          const renderer = rendererRef.current;
          if (!renderer) return;
          const st = useStudioStore.getState();
          renderer.renderScene(stagedPreviewDocRef.current ?? st.document, {
            selectedLayerId: st.selectedLayerId,
            activeTool: st.activeTool,
            transientOverlay: patch,
          });
        },
        onPickColor: ({ hex }) => {
          if (hex && /^#[0-9A-F]{6}$/i.test(hex)) {
            const upper = hex.toUpperCase();
            useStudioStore.getState().setToolOptions({ brushColor: upper });
            setLogoPrimaryHex(upper);
          }
        },
        onSmartCutoutAt: ({ layer }) => {
          const st = useStudioStore.getState();
          const target =
            layer ?? st.document.layers.find((l) => l.id === st.selectedLayerId) ?? null;
          if (target) {
            void handleSmartCutoutLayer(target.id);
          }
        },
        onRegionSelect: ({ tool, box }) => {
          if (tool === 'region_ask') {
            if (box.width >= 4 && box.height >= 4) {
              setPendingRegionBox(box);
            }
          } else if (tool === 'crop' && box.width >= 16 && box.height >= 16) {
            useStudioStore.getState().dispatchCommand({
              actor: 'user',
              commandId: 'canvas.crop_inpaint',
              params: {
                cropBox: {
                  x: Math.round(box.x),
                  y: Math.round(box.y),
                  width: Math.round(box.width),
                  height: Math.round(box.height),
                },
                resizeCanvas: true,
              },
            });
          }
        },
      }),
    [handleSmartCutoutLayer],
  );

  const handleShapeBooleanOp = useCallback(
    (op: ShapeBooleanOp) => {
      const st = useStudioStore.getState();
      const candidates = st.document.layers.filter(
        (l) => l.visible && !l.locked && (l.type === 'shape' || l.type === 'vector'),
      );
      if (candidates.length < 2) {
        showUndoToast('Boolean işlemi için en az 2 şekil veya vektör katmanı gereklidir');
        return;
      }
      const selectedCandidate = candidates.find((l) => l.id === st.selectedLayerId);
      let target = candidates[candidates.length - 2];
      let source = candidates[candidates.length - 1];
      if (selectedCandidate && selectedCandidate.id !== source.id) {
        target = selectedCandidate;
      } else if (selectedCandidate && selectedCandidate.id === source.id) {
        target = candidates[candidates.length - 2];
        source = selectedCandidate;
      }

      dispatchCommand({
        actor: 'user',
        commandId: 'path.boolean_op',
        params: {
          targetLayerId: target.id,
          sourceLayerId: source.id,
          op,
          removeSource: op === 'unite' || op === 'subtract',
        },
      });
      selectLayer(target.id);
      showUndoToast(`Boolean (${op}) uygulandı`);
    },
    [dispatchCommand, selectLayer, showUndoToast],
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

  // Klavye kısayolları (Ctrl+Z, Ctrl+Y, Ctrl+S, Delete/Backspace ve 13 araç kısayolu)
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

      if (event.key === 'Escape') {
        setPendingRegionBox(null);
        setRegionAskActive(false);
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        const st = useStudioStore.getState();
        const selLayer = st.document.layers.find((l) => l.id === st.selectedLayerId);
        if (selLayer && !selLayer.locked) {
          event.preventDefault();
          dispatchCommand({
            actor: 'user',
            commandId: 'layer.delete',
            params: { layerId: selLayer.id },
          });
        }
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
  }, [dispatchCommand, handleSave, redo, setActiveTool, undo]);

  const toDocPointer = useCallback((event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const clientX = Number.isFinite(event.clientX) ? event.clientX : 0;
    const clientY = Number.isFinite(event.clientY) ? event.clientY : 0;
    const canvasX = (clientX - rect.left) * scaleX;
    const canvasY = (clientY - rect.top) * scaleY;
    const docCoords = rendererRef.current?.screenToDoc(canvasX, canvasY) ?? {
      x: canvasX,
      y: canvasY,
    };
    return {
      x: Math.round(docCoords.x),
      y: Math.round(docCoords.y),
      pressure: event.pressure || 1,
      shiftKey: Boolean(event.shiftKey),
      altKey: Boolean(event.altKey),
      button: typeof event.button === 'number' ? event.button : 0,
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
        (patch.data.text !== undefined || patch.data.warp !== undefined) &&
        patch.data.fontFamily === undefined &&
        patch.data.fontSize === undefined &&
        patch.data.colorHex === undefined &&
        patch.data.color === undefined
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
    if (wsPendingTurnRef.current) {
      const pending = wsPendingTurnRef.current;
      wsPendingTurnRef.current = null;
      pending.reject(new DOMException('The operation was aborted', 'AbortError'));
    }
  }, []);

  const handleNewAgentChat = useCallback(() => {
    clearAgentProgressTimers();
    agentAbortRef.current?.abort();
    agentAbortRef.current = null;
    if (wsPendingTurnRef.current) {
      const pending = wsPendingTurnRef.current;
      wsPendingTurnRef.current = null;
      pending.reject(new DOMException('The operation was aborted', 'AbortError'));
    }
    ghostManagerRef.current?.reject();
    stagedPreviewDocRef.current = null;
    setStagedPreviewDoc(null);
    const st = useStudioStore.getState();
    rendererRef.current?.renderScene(st.document, {
      selectedLayerId: st.selectedLayerId,
      activeTool: st.activeTool,
      transientOverlay: transientOverlayRef.current,
    });
    useAgentStore.getState().startNewChat();
  }, [clearAgentProgressTimers]);

  const handleSendAgentMessage = useCallback(
    async (text: string) => {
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

      let snapshotBase64: string | undefined;
      if (studio.document.layers.length > 0) {
        try {
          snapshotBase64 = renderSnapshot(1024);
        } catch {
          snapshotBase64 = undefined;
        }
      }

      const activeOverrides =
        Object.keys(modelOverridesRef.current).length > 0
          ? { ...modelOverridesRef.current }
          : undefined;

      const priorHistory = useAgentStore
        .getState()
        .messages.filter(
          (m) => m.id !== userMsg.id && (m.role === 'user' || m.role === 'assistant'),
        )
        .slice(-24)
        .map((m) => ({ role: m.role, content: m.content }));

      const trimmedLogoBrand = logoBrandName.trim();
      const hasCustomBrand =
        trimmedLogoBrand.length > 0 &&
        !['otoresim', 'oto resim', 'yeni otoresim projesi'].includes(
          trimmedLogoBrand.toLocaleLowerCase('tr-TR'),
        );
      const hasCustomPrimaryHex =
        studio.document.mode === 'logo' &&
        /^#[0-9A-F]{6}$/i.test(logoPrimaryHex) &&
        logoPrimaryHex.toUpperCase() !== '#1E3A8A';

      const scenePayload = {
        ...studio.document,
        ...(hasCustomBrand ? { brandName: trimmedLogoBrand } : {}),
        ...(hasCustomPrimaryHex ? { primaryHex: logoPrimaryHex.toUpperCase() } : {}),
      };

      try {
        let response: WsChatCompletionPayload | null = null;
        const wsClient = wsClientRef.current;

        // Canlı WebSocket oturumu bağlıysa request_snapshot -> renderSnapshot() VLM doğrulamasını çalıştır
        if (store.wsStatus === 'connected' && wsClient && wsClient.isConnected()) {
          const cid = createCorrelationId();
          const wsPromise = new Promise<WsChatCompletionPayload>((resolve, reject) => {
            wsPendingTurnRef.current = { resolve, reject };
            controller.signal.addEventListener(
              'abort',
              () => {
                if (wsPendingTurnRef.current?.resolve === resolve) {
                  wsPendingTurnRef.current = null;
                }
                reject(new DOMException('The operation was aborted', 'AbortError'));
              },
              { once: true },
            );
          });

          const sentOverWs = wsClient.sendChat({
            message: text,
            history: priorHistory,
            sceneJson: scenePayload,
            snapshotBase64,
            deepThink: store.deepThink,
            modelOverrides: activeOverrides,
            correlationId: cid,
          });

          if (sentOverWs) {
            response = await wsPromise;
          } else {
            wsPendingTurnRef.current = null;
          }
        }

        // WS bağlı değilse veya gönderilemediyse REST + AbortController fallback
        if (!response) {
          response = await apiClient.agentChat(
            {
              projectId: studio.projectId,
              message: text,
              history: priorHistory,
              sceneJson: scenePayload,
              snapshotBase64,
              deepThink: store.deepThink,
              ...(activeOverrides ? { modelOverrides: activeOverrides } : {}),
            },
            undefined,
            controller.signal,
          );
        }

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
            stagedPreviewDocRef.current = staged.staged.previewDoc;
            setStagedPreviewDoc(staged.staged.previewDoc);
            const effectiveCommands =
              staged.appliedCommands && staged.appliedCommands.length > 0
                ? staged.appliedCommands
                : response.ghostPatch.commands;
            const existingPending = useAgentStore.getState().pendingPatch;
            store.setPendingPatch({
              patchId: response.ghostPatch.patchId,
              summary: response.ghostPatch.summary,
              rationale: response.ghostPatch.rationale,
              commands: effectiveCommands,
              status: 'pending',
              approvedByVlm:
                existingPending?.patchId === response.ghostPatch.patchId &&
                existingPending.approvedByVlm !== undefined
                  ? existingPending.approvedByVlm
                  : response.executedVerification,
              ...(existingPending?.critique
                ? { critique: existingPending.critique }
                : staged.warnings && staged.warnings.length > 0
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
          store.setError(
            err instanceof Error ? err.message : 'AI yönetmen isteği başarısız oldu.',
          );
        }
      } finally {
        clearAgentProgressTimers();
        if (agentAbortRef.current === controller) {
          agentAbortRef.current = null;
        }
        store.setLoading(false);
        store.setProgress(null, 0);
      }
    },
    [clearAgentProgressTimers, logoBrandName, logoPrimaryHex, renderSnapshot],
  );

  // [Renk Eskiz] sekmesi -> eskiz PNG + arka plan PNG -> /vision/sketch-to-layers (useAi: true)
  const handleGenerateSketchLayers = useCallback(
    async (legendItems: SketchLegendEntryItem[]) => {
      const studio = useStudioStore.getState();
      const store = useAgentStore.getState();
      setIsGeneratingSketch(true);
      store.setError(null);
      try {
        const doc = studio.document;
        const target = computeCutoutTargetSize(doc.width, doc.height, 1024);
        const scaleX = target.width / Math.max(1, doc.width);
        const scaleY = target.height / Math.max(1, doc.height);

        const sketchLayers = doc.layers.filter((l) => l.visible && l.type === 'sketch_guide');
        const sketchRgba = new Uint8ClampedArray(target.width * target.height * 4);

        if (sketchLayers.length > 0) {
          for (const sl of sketchLayers) {
            const layerBuf = rasterizeLayerToRgbaSync(sl, target.width, target.height, {
              alignToCanvas: true,
              scaleX,
              scaleY,
            });
            for (let i = 0; i < sketchRgba.length; i += 4) {
              if (layerBuf.data[i + 3] > 0) {
                sketchRgba[i] = layerBuf.data[i];
                sketchRgba[i + 1] = layerBuf.data[i + 1];
                sketchRgba[i + 2] = layerBuf.data[i + 2];
                sketchRgba[i + 3] = layerBuf.data[i + 3];
              }
            }
          }
        } else {
          // Henüz çizim yoksa aktif renk için merkez odak darbesi oluştur
          const fallbackLayer: LayerNode = {
            id: 'temp_sketch_seed',
            name: 'Eskiz Tohumu',
            type: 'sketch_guide',
            visible: true,
            locked: false,
            opacity: 1,
            blendMode: 'normal',
            transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
            data: {
              sketchSemanticColor: studio.sketchSemanticColor,
              strokeSize: 28,
              strokes: [
                { x: Math.round(doc.width * 0.35), y: Math.round(doc.height * 0.5), pressure: 1 },
                { x: Math.round(doc.width * 0.65), y: Math.round(doc.height * 0.5), pressure: 1 },
              ],
            },
          };
          const seeded = rasterizeLayerToRgbaSync(fallbackLayer, target.width, target.height, {
            alignToCanvas: true,
            scaleX,
            scaleY,
          });
          sketchRgba.set(seeded.data);
        }

        const sketchPngB64 = encodeRgbaToPngB64(sketchRgba, target.width, target.height);
        const bgOnlyDoc = {
          ...doc,
          layers: doc.layers.filter((l) => l.type !== 'sketch_guide'),
        };
        const backgroundPngB64 = captureScenePngB64(null, bgOnlyDoc, 1024);

        const legendPayload = legendItems.map((entry) => ({
          color_hex: entry.colorHex,
          colorHex: entry.colorHex,
          label: entry.label,
          prompt: entry.label,
          promptLabel: entry.label,
          semantic_role: entry.semanticRole,
          semanticRole: entry.semanticRole,
        }));

        const res = await apiClient.visionSketchToLayers({
          projectId: studio.projectId,
          sketchPngB64,
          backgroundPngB64,
          legend: legendPayload,
          useAi: true,
        });

        const invScaleX = doc.width / Math.max(1, target.width);
        const invScaleY = doc.height / Math.max(1, target.height);

        for (const item of res.layers) {
          const rawBbox = Array.isArray(item.bbox) && item.bbox.length >= 4 ? item.bbox : null;
          const bx = rawBbox ? Math.round(Number(rawBbox[0]) * invScaleX) : 120;
          const by = rawBbox ? Math.round(Number(rawBbox[1]) * invScaleY) : 120;
          const bw = rawBbox ? Math.max(16, Math.round(Number(rawBbox[2]) * invScaleX)) : 256;
          const bh = rawBbox ? Math.max(16, Math.round(Number(rawBbox[3]) * invScaleY)) : 256;
          const rawB64 = stripDataUriPrefix(
            String(item.rgbaB64 ?? item.rgba_b64 ?? item.imageB64 ?? ''),
          );
          const dataUri = rawB64 ? toPngDataUri(rawB64) : undefined;

          dispatchCommand({
            actor: 'ai_agent',
            commandId: 'layer.create',
            params: {
              type: 'raster',
              name: String(item.label || 'Renk Eskiz Katmanı'),
              semanticRole: String(item.semanticRole ?? item.semantic_role ?? 'sketch_generated'),
              x: bx,
              y: by,
              width: bw,
              height: bh,
              data: {
                width: bw,
                height: bh,
                bbox: [bx, by, bw, bh],
                colorHex: item.colorHex,
                modelUsed: item.modelUsed,
                ...(rawB64
                  ? {
                      imageB64: rawB64,
                      rgbaB64: rawB64,
                      dataUri,
                      mimeType: 'image/png',
                    }
                  : {}),
              },
            },
          });
        }
        showUndoToast('Renk eskizinden katmanlar üretildi');
      } catch (err) {
        store.setError(
          err instanceof Error ? err.message : 'Renk eskizinden katman üretimi başarısız oldu.',
        );
      } finally {
        setIsGeneratingSketch(false);
      }
    },
    [dispatchCommand, showUndoToast],
  );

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
    stagedPreviewDocRef.current = null;
    setStagedPreviewDoc(null);
    agentState.clearPendingPatch();
    showUndoToast('Tasarım uygulandı');
  }, [dispatchCommand, showUndoToast]);

  const handleRejectPatch = useCallback(() => {
    ghostManagerRef.current?.reject();
    stagedPreviewDocRef.current = null;
    setStagedPreviewDoc(null);
    useAgentStore.getState().clearPendingPatch();
  }, []);

  const handleRunRegionAsk = useCallback(
    async (box: RegionBox, question = 'Bu bölgedeki tasarım uyumu nasıl?') => {
      const store = useAgentStore.getState();
      const studio = useStudioStore.getState();
      const tool = regionAskToolRef.current ?? new RegionAskTool();
      store.setLoading(true);
      try {
        const payload = tool.buildRegionAskPayload({
          projectId: studio.projectId,
          question: question.trim() || 'Bu bölgedeki tasarım uyumu nasıl?',
          box,
          layers: studio.document.layers,
          canvasEl: canvasRef.current,
          deepThink: store.deepThink,
          documentWidth: studio.document.width,
          documentHeight: studio.document.height,
        });
        const qa = await apiClient.agentVisualQa(payload);
        store.setQaResult({
          question: payload.question,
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
    },
    [],
  );

  // Bölgesel 1.6x Feathered Inpaint ("Bölgeyi Değiştir (1.6x)")
  const handleRunRegionInpaint = useCallback(
    async (box: RegionBox, promptText: string) => {
      const store = useAgentStore.getState();
      const studio = useStudioStore.getState();
      const cleanPrompt =
        promptText.trim() || 'Seçili bölgeyi sahne kompozisyonuyla uyumlu biçimde düzenle';
      setIsRegionInpainting(true);
      store.setError(null);
      try {
        const doc = studio.document;
        const target = computeCutoutTargetSize(doc.width, doc.height, 1024);
        const sx = target.width / Math.max(1, doc.width);
        const sy = target.height / Math.max(1, doc.height);
        const canvasPngB64 = captureScenePngB64(canvasRef.current, doc, 1024);

        const scaledRegion: [number, number, number, number] = [
          Math.max(0, Math.round(box.x * sx)),
          Math.max(0, Math.round(box.y * sy)),
          Math.max(8, Math.round(box.width * sx)),
          Math.max(8, Math.round(box.height * sy)),
        ];

        const res = await apiClient.visionRegionInpaint({
          projectId: studio.projectId,
          canvasPngB64,
          regionBox: scaledRegion,
          prompt: cleanPrompt,
          featherPx: 12,
          useAi: true,
        });

        const invX = doc.width / Math.max(1, target.width);
        const invY = doc.height / Math.max(1, target.height);
        const rawCrop = Array.isArray(res.cropBox) && res.cropBox.length >= 4 ? res.cropBox : scaledRegion;
        const cx = Math.round(Number(rawCrop[0]) * invX);
        const cy = Math.round(Number(rawCrop[1]) * invY);
        const cw = Math.max(16, Math.round(Number(rawCrop[2]) * invX));
        const ch = Math.max(16, Math.round(Number(rawCrop[3]) * invY));
        const cleanPatchB64 = stripDataUriPrefix(res.patchedCropPngB64);

        dispatchCommand({
          actor: 'ai_agent',
          commandId: 'layer.create',
          params: {
            type: 'raster',
            name: `Bölgesel Düzenleme · ${cleanPrompt.slice(0, 24)}`,
            semanticRole: 'region_inpaint',
            x: cx,
            y: cy,
            width: cw,
            height: ch,
            data: {
              width: cw,
              height: ch,
              cropBox: [cx, cy, cw, ch],
              prompt: cleanPrompt,
              modelUsed: res.modelUsed,
              imageB64: cleanPatchB64,
              rgbaB64: cleanPatchB64,
              dataUri: toPngDataUri(cleanPatchB64),
              mimeType: 'image/png',
            },
          },
        });
        setPendingRegionBox(null);
        setRegionPromptInput('');
        showUndoToast('Bölgesel 1.6x düzenleme uygulandı');
      } catch (err) {
        store.setError(
          err instanceof Error ? err.message : 'Bölgesel düzenleme isteği başarısız oldu.',
        );
      } finally {
        setIsRegionInpainting(false);
      }
    },
    [dispatchCommand, showUndoToast],
  );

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

  const handleClearCanvas = useCallback(() => {
    const layers = [...useStudioStore.getState().document.layers];
    if (layers.length === 0) return;
    for (const layer of layers) {
      if (layer.locked) {
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.update',
          params: { layerId: layer.id, locked: false },
        });
      }
      dispatchCommand({
        actor: 'user',
        commandId: 'layer.delete',
        params: { layerId: layer.id },
      });
    }
    ghostManagerRef.current?.reject();
    stagedPreviewDocRef.current = null;
    setStagedPreviewDoc(null);
    useAgentStore.getState().clearPendingPatch();
    showUndoToast('Tuval temizlendi');
  }, [dispatchCommand, showUndoToast]);

  const handleImportImageFile = useCallback(
    async (file: File) => {
      const uploaded = await readImageFileForCanvas(file, {
        maxSidePx: DEFAULT_CUTOUT_MAX_SIDE_PX,
      });
      const doc = useStudioStore.getState().document;
      const cx = Math.max(0, Math.round((doc.width - uploaded.width) / 2));
      const cy = Math.max(0, Math.round((doc.height - uploaded.height) / 2));

      if (uploaded.svgMarkup) {
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.create',
          params: {
            type: 'vector',
            name: uploaded.name,
            semanticRole: 'imported_vector',
            x: cx,
            y: cy,
            width: uploaded.width,
            height: uploaded.height,
            data: {
              width: uploaded.width,
              height: uploaded.height,
              svgMarkup: uploaded.svgMarkup,
              imageB64: uploaded.imageB64,
              dataUri: uploaded.dataUri,
              mimeType: uploaded.mimeType,
            },
          },
        });
      } else {
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.create',
          params: {
            type: 'raster',
            name: uploaded.name,
            semanticRole: 'imported_image',
            x: cx,
            y: cy,
            width: uploaded.width,
            height: uploaded.height,
            data: {
              width: uploaded.width,
              height: uploaded.height,
              imageB64: uploaded.imageB64,
              rgbaB64: uploaded.imageB64,
              dataUri: uploaded.dataUri,
              mimeType: uploaded.mimeType,
            },
          },
        });
      }
      showUndoToast(`Görsel yüklendi: ${uploaded.name}`);
    },
    [dispatchCommand, showUndoToast],
  );

  const activeDecomposeSourceLayer = useMemo(() => {
    const layers = document.layers;
    if (selectedLayerId) {
      const sel = layers.find((l) => l.id === selectedLayerId && l.type === 'raster');
      if (sel) return sel;
    }
    return [...layers].reverse().find((l) => l.visible && l.type === 'raster') ?? null;
  }, [document.layers, selectedLayerId]);

  const activeDecomposeInitialB64 = useMemo(() => {
    if (!decomposeOpen || !activeDecomposeSourceLayer) return null;
    try {
      return extractLayerImageB64(activeDecomposeSourceLayer);
    } catch {
      return null;
    }
  }, [decomposeOpen, activeDecomposeSourceLayer]);

  const applyDecomposedLayers = useCallback(
    (items: DecomposePreviewLayer[], isCanvasSplit: boolean) => {
      setDecomposeLayers(items);
      const sourceLayer = isCanvasSplit ? activeDecomposeSourceLayer : null;
      const srcDataW =
        sourceLayer && typeof sourceLayer.data?.width === 'number' && sourceLayer.data.width > 0
          ? sourceLayer.data.width
          : 0;
      const srcDataH =
        sourceLayer && typeof sourceLayer.data?.height === 'number' && sourceLayer.data.height > 0
          ? sourceLayer.data.height
          : 0;
      const maxX2 = items.reduce((acc, it) => {
        const b = Array.isArray(it.bbox) && it.bbox.length >= 4 ? it.bbox : [0, 0, 0, 0];
        return Math.max(acc, Number(b[0]) + Number(b[2]));
      }, 0);
      const maxY2 = items.reduce((acc, it) => {
        const b = Array.isArray(it.bbox) && it.bbox.length >= 4 ? it.bbox : [0, 0, 0, 0];
        return Math.max(acc, Number(b[1]) + Number(b[3]));
      }, 0);
      const scaleX =
        isCanvasSplit && sourceLayer && srcDataW > 0 && maxX2 > 0
          ? (srcDataW * Math.abs(sourceLayer.transform.scaleX || 1)) / Math.max(srcDataW, maxX2)
          : 1;
      const scaleY =
        isCanvasSplit && sourceLayer && srcDataH > 0 && maxY2 > 0
          ? (srcDataH * Math.abs(sourceLayer.transform.scaleY || 1)) / Math.max(srcDataH, maxY2)
          : 1;
      const offsetX = isCanvasSplit && sourceLayer ? sourceLayer.transform.x : 0;
      const offsetY = isCanvasSplit && sourceLayer ? sourceLayer.transform.y : 0;

      for (const item of items) {
        const rawRec = item as unknown as Record<string, unknown>;
        const bbox =
          Array.isArray(item.bbox) && item.bbox.length >= 4
            ? item.bbox.map((v) => Number(v))
            : undefined;
        const bx =
          bbox && Number.isFinite(bbox[0]) ? Math.round(offsetX + bbox[0] * scaleX) : offsetX;
        const by =
          bbox && Number.isFinite(bbox[1]) ? Math.round(offsetY + bbox[1] * scaleY) : offsetY;
        const bw =
          bbox && Number.isFinite(bbox[2]) && bbox[2] > 0
            ? Math.max(8, Math.round(bbox[2] * scaleX))
            : 256;
        const bh =
          bbox && Number.isFinite(bbox[3]) && bbox[3] > 0
            ? Math.max(8, Math.round(bbox[3] * scaleY))
            : 256;

        const rawB64 = stripDataUriPrefix(
          String(item.rgbaB64 ?? item.rgba_b64 ?? rawRec.imageB64 ?? ''),
        );
        const dataUri = rawB64 ? toPngDataUri(rawB64) : undefined;
        const svgMarkup =
          typeof (rawRec.svgMarkup ?? rawRec.svg_markup) === 'string'
            ? String(rawRec.svgMarkup ?? rawRec.svg_markup)
            : '';
        const fillHex =
          typeof (rawRec.fillHex ?? rawRec.fill_hex) === 'string'
            ? String(rawRec.fillHex ?? rawRec.fill_hex)
            : undefined;
        const fillMethod = item.fillMethod ?? item.fill_method;
        const semanticRole =
          item.semanticRole ??
          (typeof rawRec.semanticRole === 'string' ? rawRec.semanticRole : undefined);
        const isVectorItem = item.type === 'vector' && Boolean(svgMarkup);

        dispatchCommand({
          actor: 'ai_agent',
          commandId: 'layer.create',
          params: {
            type: isVectorItem ? 'vector' : item.type === 'text' ? 'text' : 'raster',
            name: item.label || 'Ayrıştırılmış Katman',
            semanticRole: semanticRole ?? fillMethod ?? 'decomposed',
            x: bx,
            y: by,
            width: bw,
            height: bh,
            data: {
              width: bw,
              height: bh,
              fillMethod,
              bbox: [bx, by, bw, bh],
              ...(isVectorItem
                ? {
                    svgMarkup,
                    fillHex: fillHex ?? '#E8B204',
                    strokeHex: 'none',
                  }
                : {}),
              ...(item.type === 'text'
                ? {
                    text: item.label || 'Metin',
                    fontSize: Math.min(96, Math.max(18, Math.round(bh * 0.7))),
                  }
                : {}),
              ...(!isVectorItem && rawB64
                ? {
                    imageB64: rawB64,
                    rgbaB64: rawB64,
                    dataUri,
                    mimeType: 'image/png',
                  }
                : {}),
            },
          },
        });
      }

      if (isCanvasSplit && sourceLayer && items.length > 0) {
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.update',
          params: {
            layerId: sourceLayer.id,
            visible: false,
          },
        });
        showUndoToast(
          `${items.length} nesne/parça katmanına ayrıldı (orijinal katman yedekte gizlendi)`,
        );
      }
    },
    [activeDecomposeSourceLayer, dispatchCommand, showUndoToast],
  );

  const announceDecomposeQuality = useCallback(
    (
      layerCount: number,
      report:
        | { repaired_layers?: string[]; remaining_issues?: Array<Record<string, unknown>> }
        | null
        | undefined,
    ) => {
      if (!report || layerCount === 0) return;
      const repaired = new Set(report.repaired_layers ?? []).size;
      const remaining = (report.remaining_issues ?? []).length;
      const parts = [`${layerCount} katmana ayrıldı`];
      parts.push(
        repaired > 0
          ? `kalite kontrolü ${repaired} katmanı onardı`
          : 'kalite kontrolü sorun bulmadı',
      );
      if (remaining > 0) parts.push(`${remaining} sorun kaldı, elle kontrol edin`);
      showUndoToast(parts.join(' · '));
    },
    [showUndoToast],
  );

  // Katmanlara Ayır: item.bbox -> x/y/width/height ve rgbaB64 -> imageB64 + dataUri (Gap 14)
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
        const isCanvasSplit =
          req.selectedItems.includes('logo_parts') ||
          req.selectedItems.includes('logo_vector_parts');
        applyDecomposedLayers(items, isCanvasSplit);
        announceDecomposeQuality(items.length, res.qualityReport);
      } catch (err) {
        setDecomposeError(
          err instanceof Error ? err.message : 'Katman ayrıştırma başarısız oldu.',
        );
      } finally {
        setDecomposeProcessing(false);
      }
    },
    [announceDecomposeQuality, applyDecomposedLayers, projectId],
  );

  const handleDetectObjectsForModal = useCallback(
    async (imagePngB64: string): Promise<DetectedSemanticObject[]> => {
      const res = await apiClient.visionDetectObjects({
        projectId,
        imagePngB64,
        granularity: 'detailed',
      });
      return (res.objects ?? []) as unknown as DetectedSemanticObject[];
    },
    [projectId],
  );

  const handleDecomposeDetectedObjects = useCallback(
    async (req: LayerDecomposeDetectedRequest) => {
      setDecomposeProcessing(true);
      setDecomposeError(null);
      try {
        const payloadItems = req.objects.map((obj) => ({
          ...obj,
          vectorize: req.vectorize,
        }));
        const res = await apiClient.visionDecompose({
          projectId,
          imagePngB64: req.imagePngB64,
          selectedItems: payloadItems,
        });
        const items = res.layers as unknown as DecomposePreviewLayer[];
        applyDecomposedLayers(items, Boolean(activeDecomposeSourceLayer));
        announceDecomposeQuality(items.length, res.qualityReport);
      } catch (err) {
        setDecomposeError(
          err instanceof Error ? err.message : 'Seçili nesneler katmanlara ayrılamadı.',
        );
      } finally {
        setDecomposeProcessing(false);
      }
    },
    [activeDecomposeSourceLayer, announceDecomposeQuality, applyDecomposedLayers, projectId],
  );

  // AI Relight: extractLayerImageB64 -> visionRelight -> relightedPngB64'ü imageB64 & dataUri'ye yaz (Gap 15)
  const handleTriggerAiRelight = useCallback(
    async (layerId: string) => {
      const state = useStudioStore.getState();
      const target = state.document.layers.find((l) => l.id === layerId);
      if (!target) return;
      setIsAiRelighting(true);
      try {
        const fgB64 = extractLayerImageB64(target);
        const bgOnlyDoc = {
          ...state.document,
          layers: state.document.layers.filter((l) => l.id !== layerId),
        };
        const bgB64 = captureScenePngB64(canvasRef.current, bgOnlyDoc, 1024);
        if (!fgB64 || !bgB64) return;

        const relightRaw = (target.data?.relight as Record<string, unknown> | undefined) ?? {};
        const lightAngleDeg = Number(relightRaw.lightAngleDeg ?? 45);
        const strength = Number(relightRaw.strength ?? relightRaw.rimStrength ?? 0.65);
        const temperature = Number(relightRaw.temperature ?? 0);

        const result = await apiClient.visionRelight({
          projectId: state.projectId,
          foregroundPngB64: fgB64,
          backgroundPngB64: bgB64,
          mode: 'ai',
          lightAngleDeg,
          strength,
        });

        const cleanRelighted = stripDataUriPrefix(result.relightedPngB64);
        const relightedUri = toPngDataUri(cleanRelighted);

        dispatchCommand({
          actor: 'ai_agent',
          commandId: 'relight.live_apply',
          params: {
            layerId,
            temperature,
            rimStrength: strength,
            lightAngleDeg,
            rimColorHex: result.rimColorHex,
          },
        });

        dispatchCommand({
          actor: 'ai_agent',
          commandId: 'layer.update',
          params: {
            layerId,
            data: {
              ...(target.data ?? {}),
              imageB64: cleanRelighted,
              rgbaB64: cleanRelighted,
              dataUri: relightedUri,
              mimeType: 'image/png',
              relight: {
                ...relightRaw,
                enabled: true,
                mode: result.mode,
                temperature,
                strength,
                rimStrength: strength,
                lightAngleDeg,
                rimColorHex: result.rimColorHex,
                relightedPngB64: cleanRelighted,
              },
            },
          },
        });
      } finally {
        setIsAiRelighting(false);
      }
    },
    [dispatchCommand],
  );

  const triggerDownload = useCallback((blob: Blob, filename: string) => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    window.document.body?.appendChild(link);
    link.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      link.remove();
    }, 30_000);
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

  const handleExportOresim = useCallback(() => {
    downloadOresimScene(useStudioStore.getState().document, triggerDownload);
  }, [triggerDownload]);

  const handleImportOresimFile = useCallback(
    async (file: File) => {
      const importedDoc = await importOresimSceneFile(file);
      loadScene(importedDoc, useStudioStore.getState().projectId);
      showUndoToast('.oresim projesi yüklendi');
    },
    [loadScene, showUndoToast],
  );

  const handleExportFormat = useCallback(
    async (format: ExportFormatId) => {
      try {
        const state = useStudioStore.getState();
        const activeDoc = stagedPreviewDocRef.current ?? state.document;
        const summary = await exportFormatAndDownload(activeDoc, format, {
          canvasEl: canvasRef.current,
          downloadFn: triggerDownload,
        });
        showUndoToast(`İndirildi: ${summary.filename}`);
      } catch (err) {
        useAgentStore
          .getState()
          .setError(err instanceof Error ? err.message : 'Dosya dışa aktarılamadı.');
      }
    },
    [showUndoToast, triggerDownload],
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

  // Video Kapak: Kişi Fotoğrafı Yükle -> aiCutout -> Işık Uyumu -> speaker_cutout (Gap 16)
  const handleUploadSpeakerPhoto = useCallback(
    async (file: File) => {
      setIsCuttingOutSpeaker(true);
      try {
        const cutout = await runClientCutout(file, {
          maxSidePx: DEFAULT_CUTOUT_MAX_SIDE_PX,
        });
        const state = useStudioStore.getState();
        let finalPngB64 = cutout.pngB64;
        let finalRimHex = estimateBackgroundRimHex(state.document);
        let relightMode: 'live' | 'ai' = 'live';

        const speakerExisting = state.document.layers.find(
          (l) => l.semanticRole === 'speaker_cutout' || l.id === 'speaker_cutout',
        );
        const existingRelight =
          (speakerExisting?.data?.relight as Record<string, unknown> | undefined) ?? {};
        const lightAngleDeg = Number(existingRelight.lightAngleDeg ?? 35);

        try {
          const bgOnlyDoc = {
            ...state.document,
            layers: state.document.layers.filter((l) => l.id !== speakerExisting?.id),
          };
          const bgB64 = captureScenePngB64(canvasRef.current, bgOnlyDoc, 1024);
          const relighted = await apiClient.visionRelight({
            projectId: state.projectId,
            foregroundPngB64: cutout.pngB64,
            backgroundPngB64: bgB64,
            mode: 'live',
            lightAngleDeg,
            strength: 0.68,
          });
          if (relighted?.relightedPngB64) {
            finalPngB64 = stripDataUriPrefix(relighted.relightedPngB64);
            finalRimHex = relighted.rimColorHex || finalRimHex;
            relightMode = relighted.mode || 'live';
          }
        } catch {
          // Çevrimdışı durumda yerel SkSL LiveRelightShader + aiCutout çıktısı kullanılır
        }

        const nextRelight = {
          ...existingRelight,
          enabled: true,
          mode: relightMode,
          strength: 0.68,
          rimStrength: 0.68,
          lightAngleDeg,
          rimColorHex: finalRimHex,
          relightedPngB64: finalPngB64,
        };

        if (speakerExisting) {
          dispatchCommand({
            actor: 'user',
            commandId: 'layer.update',
            params: {
              layerId: speakerExisting.id,
              visible: true,
              data: {
                ...(speakerExisting.data ?? {}),
                placeholderKind: 'uploaded_speaker_cutout',
                cutoutMode: cutout.backend,
                imageB64: finalPngB64,
                rgbaB64: finalPngB64,
                dataUri: toPngDataUri(finalPngB64),
                mimeType: 'image/png',
                relight: nextRelight,
              },
            },
          });
          selectLayer(speakerExisting.id);
        } else {
          dispatchCommand({
            actor: 'user',
            commandId: 'layer.create',
            params: {
              layerId: 'speaker_cutout',
              name: 'Konuşmacı Dekupe',
              type: 'raster',
              semanticRole: 'speaker_cutout',
              x: 1060,
              y: 70,
              width: 780,
              height: 1010,
              data: {
                width: 780,
                height: 1010,
                cutoutMode: cutout.backend,
                imageB64: finalPngB64,
                rgbaB64: finalPngB64,
                dataUri: toPngDataUri(finalPngB64),
                mimeType: 'image/png',
                relight: nextRelight,
              },
            },
          });
          selectLayer('speaker_cutout');
        }
        showUndoToast('Kişi fotoğrafı dekupe edildi ve ışık uyumu uygulandı');
      } finally {
        setIsCuttingOutSpeaker(false);
      }
    },
    [dispatchCommand, selectLayer, showUndoToast],
  );

  const handleUpdateBackgroundAtmosphere = useCallback(
    (patch: BackgroundAtmospherePatch) => {
      const state = useStudioStore.getState();
      const bgLayer =
        state.document.layers.find(
          (l) => l.semanticRole === 'ai_background' || l.id === 'ai_background',
        ) ?? state.document.layers[0];
      if (!bgLayer) return;

      if (patch.blurPx !== undefined) {
        const clampedBlur = Math.max(0, Math.min(30, Math.round(patch.blurPx)));
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.set_style',
          params: { layerId: bgLayer.id, blurPx: clampedBlur },
        });
        dispatchCommand({
          actor: 'user',
          commandId: 'layer.update',
          params: {
            layerId: bgLayer.id,
            data: { ...(bgLayer.data ?? {}), blurPx: clampedBlur },
          },
        });
      }

      if (patch.darkenStrength !== undefined || patch.vignetteStrength !== undefined) {
        const nextDarken =
          patch.darkenStrength !== undefined
            ? Math.max(0, Math.min(1, patch.darkenStrength))
            : Number(bgLayer.data?.darkenStrength ?? 0.38);
        const nextVignette =
          patch.vignetteStrength !== undefined
            ? Math.max(0, Math.min(1, patch.vignetteStrength))
            : Number(bgLayer.data?.vignetteStrength ?? 0.45);
        const nextBgOpacity = Math.max(0.2, Math.min(1, Number((1 - nextDarken * 0.6).toFixed(2))));

        dispatchCommand({
          actor: 'user',
          commandId: 'layer.update',
          params: {
            layerId: bgLayer.id,
            opacity: nextBgOpacity,
            data: {
              ...(bgLayer.data ?? {}),
              darkenStrength: nextDarken,
              vignetteStrength: nextVignette,
            },
          },
        });

        const outerVignette = state.document.layers.find(
          (l) => l.semanticRole === 'frame_outer' || l.id === 'frame_outer',
        );
        if (outerVignette && patch.vignetteStrength !== undefined) {
          dispatchCommand({
            actor: 'user',
            commandId: 'layer.update',
            params: {
              layerId: outerVignette.id,
              opacity: Math.max(0, Math.min(1, Number(nextVignette.toFixed(2)))),
            },
          });
        }
      }
    },
    [dispatchCommand],
  );

  // Logo Stüdyosu: useAi desteği (EXPERT SVG) + deterministik 4 katman fallback (Gap 17)
  const handleGenerateLogo = useCallback(
    async (req: LogoGenerateRequest) => {
      setLogoGenerating(true);
      try {
        const state = useStudioStore.getState();
        const effectiveUseAi = req.useAi ?? logoUseAiSvg;
        let nextLayers = buildDefaultLogoLayers(req);
        try {
          const remote = await apiClient.designTheoryGenerateLogo({
            brandName: req.brandName,
            style: req.style,
            primaryHex: req.primaryHex,
            scheme: req.colorRule,
            frameStyle: req.frameStyle,
            lineStyle: req.lineStyle,
            useAi: effectiveUseAi,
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
    [loadScene, logoUseAiSvg],
  );

  const handleApplyLogoPalette = useCallback(
    (palette: Palette603010) => {
      const state = useStudioStore.getState();
      const updated = applyPalette603010ToScene(state.document, palette);
      loadScene(updated, state.projectId);
    },
    [loadScene],
  );

  // Gerçek seçili katman / tuval piksel tamponundan VTracer SVG vektörleştirme (Gap 17)
  const handleTraceSketchToSvg = useCallback(async () => {
    setLogoTracing(true);
    try {
      const state = useStudioStore.getState();
      const targetLayer =
        state.document.layers.find((l) => l.id === state.selectedLayerId) ?? null;
      const rasterBuffer = await rasterizeLayerForVTracer(targetLayer, state.document, 256);
      const traced = traceRasterToSvgLayers(
        rasterBuffer.data,
        rasterBuffer.width,
        rasterBuffer.height,
        { maxPaths: 8, colorQuantize: 8 },
      );
      dispatchCommand({
        actor: 'ai_agent',
        commandId: 'layer.create',
        params: {
          type: 'vector',
          name: targetLayer ? `VTracer · ${targetLayer.name}` : 'VTracer SVG Çizimi',
          semanticRole: 'main_symbol',
          width: state.document.width,
          height: state.document.height,
          data: {
            width: state.document.width,
            height: state.document.height,
            svgMarkup: traced.svg,
            fillHex: traced.paths[0]?.colorHex ?? logoPrimaryHex,
            tracedPathCount: traced.paths.length,
          },
        },
      });
    } finally {
      setLogoTracing(false);
    }
  }, [dispatchCommand, logoPrimaryHex]);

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

  // Pozdan AI Karakter & Eşya Üret (/vision/pose-to-character, Gap 18)
  const handleGenerateCharacterFromPose = useCallback(
    async (req: GenerateCharacterFromPoseRequest) => {
      setIsGeneratingFromPose(true);
      try {
        let state = useStudioStore.getState();
        let guideLayer = state.document.layers.find(
          (l) => l.semanticRole === 'character_pose_guide' || l.type === 'sketch_guide',
        );
        if (!guideLayer) {
          const seededLayers = buildCharacterScenePresetLayers(req.presetId);
          loadScene(
            {
              ...state.document,
              mode: 'character',
              width: 1536,
              height: 1536,
              layers: seededLayers,
              version: state.document.version + 1,
            },
            state.projectId,
          );
          state = useStudioStore.getState();
          guideLayer = state.document.layers.find(
            (l) => l.semanticRole === 'character_pose_guide' || l.type === 'sketch_guide',
          );
        }

        const targetDims = computeCutoutTargetSize(
          state.document.width,
          state.document.height,
          512,
        );
        const guideRgba = guideLayer
          ? rasterizeLayerToRgbaSync(guideLayer, targetDims.width, targetDims.height, {
              alignToCanvas: true,
              scaleX: targetDims.width / Math.max(1, state.document.width),
              scaleY: targetDims.height / Math.max(1, state.document.height),
            })
          : { width: 128, height: 128, data: new Uint8ClampedArray(128 * 128 * 4) };
        const sketchPngB64 = encodeRgbaToPngB64(guideRgba.data, guideRgba.width, guideRgba.height);

        const res = await apiClient.visionPoseToCharacter({
          projectId: state.projectId,
          sketchPngB64,
          characterPrompt: req.characterPrompt,
          propPrompt: req.propPrompt ?? null,
          useAi: true,
        });

        const cleanCharB64 = stripDataUriPrefix(res.characterPngB64);
        const latestDoc = useStudioStore.getState().document;
        const charLayer = latestDoc.layers.find(
          (l) => l.semanticRole === 'character_base' || l.id === 'character_base',
        );

        if (charLayer) {
          dispatchCommand({
            actor: 'ai_agent',
            commandId: 'layer.update',
            params: {
              layerId: charLayer.id,
              visible: true,
              transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
              data: {
                ...(charLayer.data ?? {}),
                width: latestDoc.width,
                height: latestDoc.height,
                poseDescription: res.poseDescription,
                imageB64: cleanCharB64,
                rgbaB64: cleanCharB64,
                dataUri: toPngDataUri(cleanCharB64),
                mimeType: 'image/png',
              },
            },
          });
        } else {
          dispatchCommand({
            actor: 'ai_agent',
            commandId: 'layer.create',
            params: {
              layerId: 'character_base',
              name: 'Karakter Ana Katmanı',
              type: 'raster',
              semanticRole: 'character_base',
              x: 0,
              y: 0,
              width: latestDoc.width,
              height: latestDoc.height,
              data: {
                width: latestDoc.width,
                height: latestDoc.height,
                poseDescription: res.poseDescription,
                imageB64: cleanCharB64,
                rgbaB64: cleanCharB64,
                dataUri: toPngDataUri(cleanCharB64),
                mimeType: 'image/png',
              },
            },
          });
        }

        if (res.propPngB64) {
          const cleanPropB64 = stripDataUriPrefix(res.propPngB64);
          const curDoc = useStudioStore.getState().document;
          const existingProp = curDoc.layers.find(
            (l) => l.semanticRole === 'prop_sword' || l.semanticRole === 'prop_accessory',
          );
          if (existingProp) {
            dispatchCommand({
              actor: 'ai_agent',
              commandId: 'layer.update',
              params: {
                layerId: existingProp.id,
                visible: true,
                locked: false,
                data: {
                  ...(existingProp.data ?? {}),
                  independentProp: true,
                  imageB64: cleanPropB64,
                  rgbaB64: cleanPropB64,
                  dataUri: toPngDataUri(cleanPropB64),
                  mimeType: 'image/png',
                },
              },
            });
          } else {
            dispatchCommand({
              actor: 'ai_agent',
              commandId: 'layer.create',
              params: {
                layerId: 'prop_sword',
                name: req.propPrompt?.trim() || 'AI Aksesuar / Kılıç',
                type: 'raster',
                semanticRole: 'prop_sword',
                x: 0,
                y: 0,
                width: curDoc.width,
                height: curDoc.height,
                data: {
                  width: curDoc.width,
                  height: curDoc.height,
                  independentProp: true,
                  imageB64: cleanPropB64,
                  rgbaB64: cleanPropB64,
                  dataUri: toPngDataUri(cleanPropB64),
                  mimeType: 'image/png',
                },
              },
            });
          }
        }
        showUndoToast('Pozdan AI karakter ve aksesuar üretildi');
      } catch (err) {
        useAgentStore
          .getState()
          .setError(err instanceof Error ? err.message : 'Pozdan karakter üretimi başarısız oldu.');
      } finally {
        setIsGeneratingFromPose(false);
      }
    },
    [dispatchCommand, loadScene, showUndoToast],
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
      const st = useStudioStore.getState();
      const propId = `prop_${Date.now().toString(36)}_${st.document.layers.length + 1}`;
      // Önce bağımsız aksesuar katmanını senkron oluştur, ardından AI şeffaf görsel zenginleştirmesini çalıştır
      const propSeedLayer: LayerNode = {
        id: propId,
        name: spec.name,
        type: 'raster',
        semanticRole: spec.semanticRole,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: { width: 320, height: 640, fillHex: '#94A3B8' },
      };
      const fallbackB64 = extractLayerImageB64(propSeedLayer, 320, 640);

      dispatchCommand({
        actor: 'user',
        commandId: 'layer.create',
        params: {
          layerId: propId,
          type: 'raster',
          name: spec.name,
          semanticRole: spec.semanticRole,
          x: Math.round(st.document.width * 0.52),
          y: Math.round(st.document.height * 0.25),
          width: 320,
          height: 640,
          data: {
            independentProp: true,
            width: 320,
            height: 640,
            imageB64: fallbackB64,
            rgbaB64: fallbackB64,
            dataUri: toPngDataUri(fallbackB64),
            mimeType: 'image/png',
          },
        },
      });

      // Arka planda AI aksesuar üretimi dene (çevrimdışıysa yerel şeffaf prop korunur)
      const sketchRgba = rasterizeLayerToRgbaSync(propSeedLayer, 256, 256, {
        alignToCanvas: false,
      });
      const sketchPngB64 = encodeRgbaToPngB64(sketchRgba.data, 256, 256);
      void apiClient
        .visionPoseToCharacter({
          projectId: st.projectId,
          sketchPngB64,
          characterPrompt: 'character prop',
          propPrompt: spec.name,
          useAi: true,
        })
        .then((res) => {
          const generatedProp = res?.propPngB64 ? stripDataUriPrefix(res.propPngB64) : '';
          if (!generatedProp) return;
          const stillExists = useStudioStore
            .getState()
            .document.layers.some((l) => l.id === propId);
          if (!stillExists) return;
          useStudioStore.getState().dispatchCommand({
            actor: 'ai_agent',
            commandId: 'layer.update',
            params: {
              layerId: propId,
              data: {
                independentProp: true,
                width: 320,
                height: 640,
                imageB64: generatedProp,
                rgbaB64: generatedProp,
                dataUri: toPngDataUri(generatedProp),
                mimeType: 'image/png',
              },
            },
          });
        })
        .catch(() => {
          // Çevrimdışı veya test ortamında senkron oluşturulan aksesuar katmanı korunur
        });
    },
    [dispatchCommand],
  );

  // Eline Oturt (1.6x Kırp-Oturt): tam kanvas hizalı RGBA + useAi:true + stitched karakter + prop üstü parmak maskesi (Gap 18)
  const handleStitchHandGrip = useCallback(
    async (req: HandGripStitchRequest) => {
      setCharacterStitching(true);
      try {
        const state = useStudioStore.getState();
        const docW = state.document.width;
        const docH = state.document.height;
        const charLayer = state.document.layers.find((l) => l.id === req.targetLayerId);
        const propLayer = state.document.layers.find((l) => l.id === req.propLayerId);

        const targetDims = computeCutoutTargetSize(docW, docH, DEFAULT_CUTOUT_MAX_SIDE_PX);
        const scaleX = targetDims.width / Math.max(1, docW);
        const scaleY = targetDims.height / Math.max(1, docH);

        let charPngB64 = '';
        let propPngB64 = '';

        if (charLayer && propLayer) {
          const charRgba = await rasterizeLayerToCanvasRgba(
            charLayer,
            targetDims.width,
            targetDims.height,
            { alignToCanvas: true },
          );
          const propRgba = await rasterizeLayerToCanvasRgba(
            propLayer,
            targetDims.width,
            targetDims.height,
            { alignToCanvas: true },
          );
          charPngB64 = encodeRgbaToPngB64(charRgba.data, charRgba.width, charRgba.height);
          propPngB64 = encodeRgbaToPngB64(propRgba.data, propRgba.width, propRgba.height);
        }

        const scaledHandBbox: [number, number, number, number] = [
          Math.max(0, Math.round(req.handBbox[0] * scaleX)),
          Math.max(0, Math.round(req.handBbox[1] * scaleY)),
          Math.max(4, Math.round(req.handBbox[2] * scaleX)),
          Math.max(4, Math.round(req.handBbox[3] * scaleY)),
        ];

        let stitchedCharacterPngB64 = '';
        let upperFingerMaskPngB64 = '';

        if (charPngB64 && propPngB64) {
          try {
            const res = await apiClient.visionCropStitch({
              projectId: state.projectId,
              targetLayerId: req.targetLayerId,
              propLayerId: req.propLayerId,
              characterPngB64: charPngB64,
              propPngB64: propPngB64,
              handBbox: scaledHandBbox,
              prompt: req.prompt,
              featherPx: 12,
              useAi: true,
            });
            stitchedCharacterPngB64 = stripDataUriPrefix(res.stitchedCharacterPngB64 ?? '');
            upperFingerMaskPngB64 = stripDataUriPrefix(res.upperFingerMaskPngB64 ?? '');
          } catch {
            stitchedCharacterPngB64 = '';
            upperFingerMaskPngB64 = '';
          }
        }

        // 1) Dikişlenmiş karakter görselini karakter ana katmanına uygula
        if (stitchedCharacterPngB64 && charLayer) {
          dispatchCommand({
            actor: 'ai_agent',
            commandId: 'layer.update',
            params: {
              layerId: charLayer.id,
              transform: {
                x: 0,
                y: 0,
                scaleX: docW / Math.max(1, targetDims.width),
                scaleY: docH / Math.max(1, targetDims.height),
                rotationDeg: 0,
              },
              data: {
                ...(charLayer.data ?? {}),
                width: targetDims.width,
                height: targetDims.height,
                imageB64: stitchedCharacterPngB64,
                rgbaB64: stitchedCharacterPngB64,
                dataUri: toPngDataUri(stitchedCharacterPngB64),
                mimeType: 'image/png',
              },
            },
          });
        }

        // 2) Üst parmak kavrama maskesini bağımsız aksesuar katmanının (propLayer) ÜSTÜNE ekle/güncelle
        if (upperFingerMaskPngB64) {
          const curLayers = useStudioStore.getState().document.layers;
          const existingMask = curLayers.find(
            (l) =>
              l.semanticRole === 'upper_finger_mask' &&
              l.data?.propLayerId === req.propLayerId,
          );
          if (existingMask) {
            dispatchCommand({
              actor: 'ai_agent',
              commandId: 'layer.update',
              params: {
                layerId: existingMask.id,
                visible: true,
                data: {
                  ...(existingMask.data ?? {}),
                  width: targetDims.width,
                  height: targetDims.height,
                  imageB64: upperFingerMaskPngB64,
                  rgbaB64: upperFingerMaskPngB64,
                  dataUri: toPngDataUri(upperFingerMaskPngB64),
                  mimeType: 'image/png',
                },
              },
            });
          } else {
            const propIdx = curLayers.findIndex((l) => l.id === req.propLayerId);
            const insertIndex = propIdx >= 0 ? propIdx + 1 : curLayers.length;
            dispatchCommand({
              actor: 'ai_agent',
              commandId: 'layer.create',
              params: {
                type: 'raster',
                name: 'Üst Parmak Kavrama Maskesi',
                semanticRole: 'upper_finger_mask',
                index: insertIndex,
                transform: {
                  x: 0,
                  y: 0,
                  scaleX: docW / Math.max(1, targetDims.width),
                  scaleY: docH / Math.max(1, targetDims.height),
                  rotationDeg: 0,
                },
                data: {
                  width: targetDims.width,
                  height: targetDims.height,
                  propLayerId: req.propLayerId,
                  targetLayerId: req.targetLayerId,
                  imageB64: upperFingerMaskPngB64,
                  rgbaB64: upperFingerMaskPngB64,
                  dataUri: toPngDataUri(upperFingerMaskPngB64),
                  mimeType: 'image/png',
                },
              },
            });
          }
        }

        const [cx, cy, cw, ch] = req.contextCropBox;
        dispatchCommand({
          actor: 'ai_agent',
          commandId: 'canvas.crop_inpaint',
          params: {
            targetLayerId: req.targetLayerId,
            propLayerId: req.propLayerId,
            cropBox: { x: cx, y: cy, width: cw, height: ch },
            handBbox: req.handBbox,
            contextScale: req.contextScale,
            upperFingerMaskPngB64,
            prompt: req.prompt,
          },
        });
        showUndoToast('Eline oturtma (1.6x kırp-dikiş) uygulandı');
      } finally {
        setCharacterStitching(false);
      }
    },
    [dispatchCommand, showUndoToast],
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
        onImportImageFile={(file) => {
          void handleImportImageFile(file);
        }}
        onClearCanvas={handleClearCanvas}
        onImportOresimFile={(file) => {
          void handleImportOresimFile(file);
        }}
        onExportOresim={handleExportOresim}
        onExportFormat={(format) => {
          void handleExportFormat(format);
        }}
        availableModels={availableModels}
        modelRoles={modelRoles}
        modelOverrides={modelOverrides}
        onChangeModelOverrides={setModelOverrides}
      />

      <div className="studio-workspace">
        <LeftToolStrip
          activeTool={activeTool}
          onSelectTool={(tool) => {
            setRegionAskActive(false);
            setActiveTool(tool);
          }}
          activeSketchColor={sketchSemanticColor}
          onSelectSketchColor={(hex) =>
            setToolOptions({ sketchSemanticColor: hex as SketchSemanticColor })
          }
          onBooleanOp={handleShapeBooleanOp}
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
          panelWidth={leftDockWidth}
          onResizeWidth={setLeftDockWidth}
          regionAskActive={regionAskActive || activeTool === 'region_ask'}
          lastError={agentError}
          draftValue={draftPrompt}
          activeTab={directorTab}
          onTabChange={(tab) => {
            setDirectorTab(tab);
            if (tab === 'sketch') {
              setRegionAskActive(false);
              setActiveTool('sketch_guide');
            }
          }}
          activeSketchColor={sketchSemanticColor}
          onSelectSketchColor={(hex) => {
            setToolOptions({ sketchSemanticColor: hex });
            setActiveTool('sketch_guide');
          }}
          sketchLegend={sketchLegend}
          onChangeSketchLegend={setSketchLegend}
          onGenerateSketchLayers={(legend) => {
            void handleGenerateSketchLayers(legend);
          }}
          isGeneratingSketch={isGeneratingSketch}
          onDraftChange={(next) => useAgentStore.getState().setDraftPrompt(next)}
          onToggleDeepThink={(enabled) => useAgentStore.getState().setDeepThink(enabled)}
          onToggleRegionAsk={() => setRegionAskActive((prev) => !prev)}
          onSendMessage={(text) => {
            void handleSendAgentMessage(text);
          }}
          onCancelMessage={handleCancelAgentMessage}
          onNewChat={handleNewAgentChat}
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
          activeTool={mapToolForViewport(activeTool)}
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
              const liveBox = regionAskToolRef.current.updateDrag(pt.x, pt.y);
              if (liveBox) {
                const patch: TransientOverlay = {
                  kind: 'box',
                  tool: 'region_ask',
                  box: liveBox,
                };
                transientOverlayRef.current = patch;
                rendererRef.current?.renderScene(activeDisplayDoc, {
                  selectedLayerId,
                  activeTool: 'region_ask',
                  transientOverlay: patch,
                });
              }
              return;
            }
            pointerController.onPointerMove(pt);
          }}
          onPointerUp={(e) => {
            const pt = toDocPointer(e);
            if (regionAskActive && regionAskToolRef.current?.isDragging()) {
              const box = regionAskToolRef.current.endDrag(pt.x, pt.y);
              transientOverlayRef.current = null;
              setRegionAskActive(false);
              if (box) {
                setPendingRegionBox(box);
                void handleRunRegionAsk(box);
              }
              return;
            }
            pointerController.onPointerUp(pt);
          }}
          onWheel={handleCanvasWheel}
          onZoomIn={() =>
            setViewport({ zoom: Math.min(8, Number((viewport.zoom * 1.25).toFixed(2))) })
          }
          onZoomOut={() =>
            setViewport({ zoom: Math.max(0.1, Number((viewport.zoom / 1.25).toFixed(2))) })
          }
          onResetView={() => setViewport({ panX: 0, panY: 0, zoom: 1 })}
        />

        <aside
          className="studio-right-dock"
          aria-label="Sağ Stüdyo Panelleri"
          style={{ width: rightDockWidth }}
        >
          <div
            className="dock-resize-handle-x is-left-edge"
            title="Sağ panel genişliğini sürükleyerek ayarlayın"
            aria-label="Sağ panel genişliğini ayarla"
            onPointerDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const originW = rightDockWidth;
              const handleMove = (ev: globalThis.PointerEvent) => {
                setRightDockWidth(
                  Math.max(280, Math.min(600, Math.round(originW - (ev.clientX - startX)))),
                );
              };
              const handleUp = () => {
                window.removeEventListener('pointermove', handleMove);
                window.removeEventListener('pointerup', handleUp);
              };
              window.addEventListener('pointermove', handleMove);
              window.addEventListener('pointerup', handleUp);
            }}
          />

          {(() => {
            const hasModeStudio =
              activeDisplayDoc.mode === 'thumbnail' ||
              activeDisplayDoc.mode === 'logo' ||
              activeDisplayDoc.mode === 'character';
            const modeStudioTitle =
              activeDisplayDoc.mode === 'thumbnail'
                ? 'Kapak Stüdyosu'
                : activeDisplayDoc.mode === 'character'
                  ? 'Karakter Stüdyosu'
                  : 'Logo Stüdyosu';
            const effectiveTab =
              rightDockTab === 'studio' && !hasModeStudio ? 'split' : rightDockTab;

            const toggleCollapsePanel = (key: string) =>
              setCollapsedPanels((prev) => ({ ...prev, [key]: !prev[key] }));
            const toggleDetachPanel = (key: string) =>
              setDetachedPanels((prev) => ({ ...prev, [key]: !prev[key] }));
            const updateFloatGeo = (key: string, nextGeo: FloatingPanelGeometry) =>
              setFloatingGeometries((prev) => ({ ...prev, [key]: nextGeo }));

            const startVerticalSplitDrag = (
              topKey: 'studio' | 'properties',
              bottomKey: 'properties' | 'layers',
              startY: number,
            ) => {
              const containerH = rightDockSlotsRef.current?.clientHeight || 700;
              const originTop = dockWeights[topKey];
              const originBottom = dockWeights[bottomKey];
              const totalPair = Math.max(0.24, originTop + originBottom);
              const handleMove = (ev: globalThis.PointerEvent) => {
                const deltaWeight = (ev.clientY - startY) / Math.max(260, containerH);
                const nextTop = Math.max(0.14, Math.min(totalPair - 0.14, originTop + deltaWeight));
                const nextBottom = totalPair - nextTop;
                setDockWeights((prev) => ({
                  ...prev,
                  [topKey]: nextTop,
                  [bottomKey]: nextBottom,
                }));
              };
              const handleUp = () => {
                window.removeEventListener('pointermove', handleMove);
                window.removeEventListener('pointerup', handleUp);
              };
              window.addEventListener('pointermove', handleMove);
              window.addEventListener('pointerup', handleUp);
            };

            const showStudio =
              hasModeStudio &&
              (detachedPanels.studio || effectiveTab === 'split' || effectiveTab === 'studio');
            const showProps =
              detachedPanels.properties || effectiveTab === 'split' || effectiveTab === 'properties';
            const showLayers =
              detachedPanels.layers || effectiveTab === 'split' || effectiveTab === 'layers';

            const dockedStudioVisible = showStudio && !detachedPanels.studio;
            const dockedPropsVisible = showProps && !detachedPanels.properties;
            const dockedLayersVisible = showLayers && !detachedPanels.layers;

            const modeStudioNode =
              activeDisplayDoc.mode === 'thumbnail' ? (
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
                  onUploadSpeakerPhoto={(file) => {
                    void handleUploadSpeakerPhoto(file);
                  }}
                  isCuttingOutSpeaker={isCuttingOutSpeaker}
                  onUpdateBackgroundAtmosphere={handleUpdateBackgroundAtmosphere}
                />
              ) : activeDisplayDoc.mode === 'logo' ? (
                <LogoStudioPanel
                  brandName={logoBrandName}
                  onChangeBrandName={setLogoBrandName}
                  primaryHex={logoPrimaryHex}
                  onChangePrimaryHex={setLogoPrimaryHex}
                  useAiSvg={logoUseAiSvg}
                  onChangeUseAiSvg={setLogoUseAiSvg}
                  layers={activeDisplayDoc.layers}
                  selectedLayerId={selectedLayerId}
                  onSelectLayer={selectLayer}
                  onToggleLayerVisible={handleToggleVisibility}
                  onGenerateLogo={(req) => {
                    void handleGenerateLogo(req);
                  }}
                  onTraceSketchToSvg={() => {
                    void handleTraceSketchToSvg();
                  }}
                  onApplyPalette={handleApplyLogoPalette}
                  isGenerating={logoGenerating}
                  isTracing={logoTracing}
                />
              ) : activeDisplayDoc.mode === 'character' ? (
                <CharacterModePanel
                  layers={activeDisplayDoc.layers}
                  selectedLayerId={selectedLayerId}
                  canvasWidth={activeDisplayDoc.width}
                  canvasHeight={activeDisplayDoc.height}
                  isStitching={characterStitching}
                  isGeneratingFromPose={isGeneratingFromPose}
                  onApplyPosePreset={handleApplyCharacterPose}
                  onGenerateCharacterFromPose={(req) => {
                    void handleGenerateCharacterFromPose(req);
                  }}
                  onSelectLayer={selectLayer}
                  onToggleLayerVisible={handleToggleVisibility}
                  onUpdatePropTransform={handleUpdatePropTransform}
                  onAddPropLayer={handleAddPropLayer}
                  onStitchHandGrip={(req) => {
                    void handleStitchHandGrip(req);
                  }}
                />
              ) : null;

            return (
              <>
                <div className="right-dock-tabs" role="tablist" aria-label="Sağ Panel Görünümü">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === 'split'}
                    className={`right-dock-tab-btn ${effectiveTab === 'split' ? 'is-active' : ''}`}
                    onClick={() => setRightDockTab('split')}
                  >
                    Bölünmüş
                  </button>
                  {hasModeStudio && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveTab === 'studio'}
                      className={`right-dock-tab-btn ${effectiveTab === 'studio' ? 'is-active' : ''}`}
                      onClick={() => setRightDockTab('studio')}
                    >
                      Stüdyo
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === 'properties'}
                    className={`right-dock-tab-btn ${effectiveTab === 'properties' ? 'is-active' : ''}`}
                    onClick={() => setRightDockTab('properties')}
                  >
                    Özellikler
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === 'layers'}
                    className={`right-dock-tab-btn ${effectiveTab === 'layers' ? 'is-active' : ''}`}
                    onClick={() => setRightDockTab('layers')}
                  >
                    Katmanlar · {activeDisplayDoc.layers.length}
                  </button>
                </div>

                <div className="right-dock-slots-area" ref={rightDockSlotsRef}>
                  {showStudio && modeStudioNode && (
                    <DockablePanelSlot
                      panelId="studio"
                      title={modeStudioTitle}
                      isCollapsed={Boolean(collapsedPanels.studio)}
                      isDetached={Boolean(detachedPanels.studio)}
                      floatingGeometry={floatingGeometries.studio}
                      dockFlexGrow={effectiveTab === 'studio' ? 1 : dockWeights.studio}
                      onToggleCollapse={() => toggleCollapsePanel('studio')}
                      onToggleDetach={() => toggleDetachPanel('studio')}
                      onUpdateFloatingGeometry={(geo) => updateFloatGeo('studio', geo)}
                    >
                      {modeStudioNode}
                    </DockablePanelSlot>
                  )}

                  {dockedStudioVisible && (dockedPropsVisible || dockedLayersVisible) && (
                    <div
                      className="dock-resize-handle-y"
                      title="Panel yüksekliğini sürükleyerek ayarlayın"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        startVerticalSplitDrag(
                          'studio',
                          dockedPropsVisible ? 'properties' : 'layers',
                          e.clientY,
                        );
                      }}
                    />
                  )}

                  {showProps && (
                    <DockablePanelSlot
                      panelId="properties"
                      title="Özellikler"
                      badgeText={selectedLayer?.name}
                      isCollapsed={Boolean(collapsedPanels.properties)}
                      isDetached={Boolean(detachedPanels.properties)}
                      floatingGeometry={floatingGeometries.properties}
                      dockFlexGrow={effectiveTab === 'properties' ? 1 : dockWeights.properties}
                      onToggleCollapse={() => toggleCollapsePanel('properties')}
                      onToggleDetach={() => toggleDetachPanel('properties')}
                      onUpdateFloatingGeometry={(geo) => updateFloatGeo('properties', geo)}
                    >
                      <RightPropertiesPanel
                        selectedLayer={selectedLayer}
                        onUpdateLayer={handleUpdateLayer}
                        onTriggerAiRelight={(lid) => {
                          void handleTriggerAiRelight(lid);
                        }}
                        isAiRelighting={isAiRelighting}
                      />
                    </DockablePanelSlot>
                  )}

                  {dockedPropsVisible && dockedLayersVisible && (
                    <div
                      className="dock-resize-handle-y"
                      title="Özellikler ve Katmanlar yüksekliğini sürükleyerek ayarlayın"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        startVerticalSplitDrag('properties', 'layers', e.clientY);
                      }}
                    />
                  )}

                  {showLayers && (
                    <DockablePanelSlot
                      panelId="layers"
                      title="Katmanlar"
                      badgeText={String(activeDisplayDoc.layers.length)}
                      isCollapsed={Boolean(collapsedPanels.layers)}
                      isDetached={Boolean(detachedPanels.layers)}
                      floatingGeometry={floatingGeometries.layers}
                      dockFlexGrow={effectiveTab === 'layers' ? 1 : dockWeights.layers}
                      onToggleCollapse={() => toggleCollapsePanel('layers')}
                      onToggleDetach={() => toggleDetachPanel('layers')}
                      onUpdateFloatingGeometry={(geo) => updateFloatGeo('layers', geo)}
                    >
                      <RightLayersPanel
                        layers={activeDisplayDoc.layers}
                        selectedLayerId={selectedLayerId}
                        onSelectLayer={selectLayer}
                        onToggleVisibility={handleToggleVisibility}
                        onReorderLayer={handleReorderLayer}
                        onDeleteLayer={handleDeleteLayer}
                        onAddLayer={handleAddQuickLayer}
                      />
                    </DockablePanelSlot>
                  )}

                  {!dockedStudioVisible && !dockedPropsVisible && !dockedLayersVisible && (
                    <div className="empty-state" style={{ marginTop: 24 }}>
                      Tüm paneller yüzer pencere olarak ayrıldı. Panel üzerindeki{' '}
                      <strong>Sabitle</strong> düğmesiyle buraya geri alabilirsiniz.
                    </div>
                  )}
                </div>
              </>
            );
          })()}
        </aside>
      </div>

      {pendingRegionBox ? (
        <div
          role="region"
          aria-label="Bölge İşlem Çubuğu"
          style={{
            position: 'fixed',
            top: 92,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 42,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 12,
            background: 'rgba(15, 23, 42, 0.96)',
            border: '1px solid var(--studio-accent-blue)',
            color: '#f8fafc',
            fontSize: 12,
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)',
          }}
        >
          <span style={{ fontFamily: 'monospace', fontSize: 11, color: '#93c5fd' }}>
            [{Math.round(pendingRegionBox.x)}, {Math.round(pendingRegionBox.y)},{' '}
            {Math.round(pendingRegionBox.width)}×{Math.round(pendingRegionBox.height)}]
          </span>
          <input
            type="text"
            className="prop-input"
            aria-label="Bölge istemi"
            value={regionPromptInput}
            onChange={(e) => setRegionPromptInput(e.target.value)}
            placeholder="Bu bölge için soru veya düzenleme yazın..."
            style={{ width: 250, height: 28, fontSize: 12 }}
          />
          <button
            type="button"
            className="studio-btn"
            disabled={agentLoading || isRegionInpainting}
            onClick={() => {
              void handleRunRegionAsk(
                pendingRegionBox,
                regionPromptInput.trim() || 'Bu bölgedeki tasarım uyumu nasıl?',
              );
            }}
            style={{ height: 28, padding: '0 10px', fontSize: 11 }}
          >
            AI&apos;ya Sor
          </button>
          <button
            type="button"
            className="studio-btn studio-btn-primary"
            disabled={agentLoading || isRegionInpainting}
            onClick={() => {
              void handleRunRegionInpaint(pendingRegionBox, regionPromptInput);
            }}
            style={{ height: 28, padding: '0 10px', fontSize: 11 }}
          >
            {isRegionInpainting ? 'Düzenleniyor...' : 'Bölgeyi Değiştir (1.6x)'}
          </button>
          <button
            type="button"
            className="studio-btn studio-btn-ghost"
            aria-label="Bölge çubuğunu kapat"
            onClick={() => {
              setPendingRegionBox(null);
              setRegionPromptInput('');
            }}
            style={{ height: 28, padding: '0 8px', fontSize: 11 }}
          >
            ✕
          </button>
        </div>
      ) : null}

      <DevDiagnosticsModal isOpen={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />

      <LayerDecomposeModal
        isOpen={decomposeOpen}
        onClose={() => setDecomposeOpen(false)}
        onDecompose={handleDecomposeImage}
        onDetectObjects={handleDetectObjectsForModal}
        onDecomposeDetected={handleDecomposeDetectedObjects}
        isProcessing={decomposeProcessing}
        previewLayers={decomposeLayers}
        initialImagePngB64={activeDecomposeInitialB64}
        sourceLayerName={activeDecomposeSourceLayer?.name ?? null}
        defaultLogoPartsMode={Boolean(activeDecomposeSourceLayer)}
        errorMessage={decomposeError}
      />

      <MobileResponsiveDrawer
        activeTool={mapToolForViewport(activeTool)}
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
