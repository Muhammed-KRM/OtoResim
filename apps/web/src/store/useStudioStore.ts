import { create } from 'zustand';
import {
  createEmptySceneDocument,
  type CommandPayload,
  type ExecutionResult,
  type GhostPatch,
  type SceneDocument,
  type WorkspaceMode,
} from '@otoresim/shared-schema';
import {
  CommandBus,
  type CommandExecuteOptions,
} from '../engine/commands/CommandBus.js';
import type {
  ShapeKind,
  SketchSemanticColor,
} from '../engine/commands/handlers/layerCommands.js';
import { ToolManager, type ToolId, type ToolOptions } from '../engine/tools/ToolManager.js';
import type { ViewportState } from '../engine/tools/PointerController.js';
import { apiClient } from '../services/apiClient.js';

export interface StudioState {
  projectId: string;
  document: SceneDocument;
  selectedLayerId: string | null;
  activeTool: ToolId;
  brushColor: string;
  brushSize: number;
  sketchSemanticColor: SketchSemanticColor;
  shapeKind: ShapeKind;
  viewport: ViewportState;
  rendererBackend: string;
  lastRenderMs: number;
  dirty: boolean;
  saving: boolean;
  lastSavedAt: string | null;
  canUndo: boolean;
  canRedo: boolean;
  historyCount: number;
  diagnosticsOpen: boolean;
  commandBus: CommandBus;
  toolManager: ToolManager;
  lastError: string | null;

  loadScene: (doc: SceneDocument, projectId?: string) => void;
  dispatchCommand: <TParams extends Record<string, unknown>>(
    payload: CommandPayload<TParams>,
    options?: CommandExecuteOptions,
  ) => { result: ExecutionResult; ghostPatches: GhostPatch[]; nextDoc: SceneDocument };
  undo: () => boolean;
  redo: () => boolean;
  selectLayer: (layerId: string | null) => void;
  setActiveTool: (tool: ToolId) => void;
  setToolOptions: (options: Partial<ToolOptions>) => void;
  setViewport: (viewport: Partial<ViewportState>) => void;
  setRendererStats: (stats: { rendererBackend?: string; lastRenderMs?: number }) => void;
  markSaved: (savedAt?: string) => void;
  setSaving: (saving: boolean) => void;
  setDiagnosticsOpen: (open: boolean) => void;
  resetDocument: (options?: {
    id?: string;
    name?: string;
    mode?: WorkspaceMode;
    width?: number;
    height?: number;
  }) => void;
}

const DEFAULT_PROJECT_ID = 'local-draft';
const DEFAULT_PROJECT_NAME = 'Yeni OtoResim Projesi';
const STUDIO_STORAGE_KEY = 'otoresim:studio:v1';

interface PersistedStudioDraft {
  projectId: string;
  document: SceneDocument;
  dirty: boolean;
  lastSavedAt: string | null;
}

function loadPersistedStudio(): PersistedStudioDraft | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STUDIO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedStudioDraft>;
    if (
      parsed &&
      typeof parsed.projectId === 'string' &&
      parsed.document &&
      Array.isArray(parsed.document.layers)
    ) {
      return {
        projectId: parsed.projectId,
        document: parsed.document,
        dirty: Boolean(parsed.dirty),
        lastSavedAt: typeof parsed.lastSavedAt === 'string' ? parsed.lastSavedAt : null,
      };
    }
  } catch {
    // Bozuk veya erişilemeyen localStorage yoksayılır
  }
  return null;
}

function savePersistedStudio(state: StudioState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: PersistedStudioDraft = {
      projectId: state.projectId,
      document: state.document,
      dirty: state.dirty,
      lastSavedAt: state.lastSavedAt,
    };
    window.localStorage.setItem(STUDIO_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Depolama kotası aşılırsa sessizce devam edilir
  }
}

function clearPersistedStudio(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STUDIO_STORAGE_KEY);
    }
  } catch {
    // Yoksay
  }
}

function createInitialDocument(): SceneDocument {
  return createEmptySceneDocument(
    DEFAULT_PROJECT_ID,
    DEFAULT_PROJECT_NAME,
    'free',
    1920,
    1080,
  );
}

function sanitizeAuditParams(params: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value.length > 2048) {
      safe[key] = `[truncated:${value.length} chars]`;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested: Record<string, unknown> = {};
      for (const [nk, nv] of Object.entries(value as Record<string, unknown>)) {
        nested[nk] =
          typeof nv === 'string' && nv.length > 2048 ? `[truncated:${nv.length} chars]` : nv;
      }
      safe[key] = nested;
    } else {
      safe[key] = value;
    }
  }
  return safe;
}

function resolveNextSelectedLayerId(
  currentSelectedId: string | null,
  nextDoc: SceneDocument,
  commandId?: string,
  mutatedLayerIds: string[] = [],
): string | null {
  if (
    (commandId === 'layer.create' ||
      commandId === 'path.create_bezier' ||
      commandId === 'text.create') &&
    mutatedLayerIds.length > 0
  ) {
    const createdId = mutatedLayerIds[0];
    if (nextDoc.layers.some((layer) => layer.id === createdId)) {
      return createdId;
    }
  }
  if (currentSelectedId && nextDoc.layers.some((layer) => layer.id === currentSelectedId)) {
    return currentSelectedId;
  }
  return nextDoc.layers[0]?.id ?? null;
}

export const useStudioStore = create<StudioState>()((set, get) => {
  const commandBus = new CommandBus();
  const toolManager = new ToolManager();
  const initialOptions = toolManager.getOptions();
  const persisted = loadPersistedStudio();
  const initialDoc = persisted?.document ?? createInitialDocument();

  return {
    projectId: persisted?.projectId ?? DEFAULT_PROJECT_ID,
    document: initialDoc,
    selectedLayerId: initialDoc.layers[0]?.id ?? null,
    activeTool: toolManager.getActiveTool(),
    brushColor: initialOptions.brushColor,
    brushSize: initialOptions.brushSize,
    sketchSemanticColor: initialOptions.sketchSemanticColor,
    shapeKind: initialOptions.shapeKind,
    viewport: { panX: 0, panY: 0, zoom: 1 },
    rendererBackend: 'uninitialized',
    lastRenderMs: 0,
    dirty: persisted?.dirty ?? false,
    saving: false,
    lastSavedAt: persisted?.lastSavedAt ?? null,
    canUndo: false,
    canRedo: false,
    historyCount: 0,
    diagnosticsOpen: false,
    commandBus,
    toolManager,
    lastError: null,

    loadScene: (doc, projectId) => {
      const bus = get().commandBus;
      bus.clear();
      set({
        projectId: projectId ?? doc.id,
        document: doc,
        selectedLayerId: doc.layers[0]?.id ?? null,
        dirty: false,
        saving: false,
        lastError: null,
        canUndo: bus.canUndo(),
        canRedo: bus.canRedo(),
        historyCount: bus.getHistoryLength(),
      });
    },

    dispatchCommand: (payload, options) => {
      const state = get();
      const outcome = state.commandBus.execute(payload, state.document, options);

      if (!outcome.result.ok) {
        set({
          lastError: outcome.result.errorMessage ?? 'Komut yürütme hatası',
          canUndo: state.commandBus.canUndo(),
          canRedo: state.commandBus.canRedo(),
          historyCount: state.commandBus.getHistoryLength(),
        });
        return {
          result: outcome.result,
          ghostPatches: outcome.ghostPatches,
          nextDoc: state.document,
        };
      }

      if (options?.previewGhost) {
        set({ lastError: null });
        return {
          result: outcome.result,
          ghostPatches: outcome.ghostPatches,
          nextDoc: outcome.nextDoc,
        };
      }

      const nextSelected = resolveNextSelectedLayerId(
        state.selectedLayerId,
        outcome.nextDoc,
        payload.commandId,
        outcome.mutatedLayerIds,
      );

      set({
        document: outcome.nextDoc,
        selectedLayerId: nextSelected,
        dirty: true,
        lastError: null,
        canUndo: state.commandBus.canUndo(),
        canRedo: state.commandBus.canRedo(),
        historyCount: state.commandBus.getHistoryLength(),
      });

      if (state.projectId && state.projectId !== DEFAULT_PROJECT_ID) {
        void apiClient
          .recordCommandAudit(
            state.projectId,
            {
              actor: payload.actor,
              command_id: payload.commandId,
              params: sanitizeAuditParams((payload.params ?? {}) as Record<string, unknown>),
              scene_hash_before: outcome.sceneHashBefore,
              scene_hash_after: outcome.sceneHashAfter,
              duration_ms: outcome.result.durationMs,
            },
            payload.correlationId,
          )
          .catch(() => {
            // Canlı denetim kaydı yerel düzenlemeyi engellememelidir
          });
      }

      return {
        result: outcome.result,
        ghostPatches: outcome.ghostPatches,
        nextDoc: outcome.nextDoc,
      };
    },

    undo: () => {
      const state = get();
      const { nextDoc } = state.commandBus.undo(state.document);
      if (!nextDoc) {
        return false;
      }
      set({
        document: nextDoc,
        selectedLayerId: resolveNextSelectedLayerId(state.selectedLayerId, nextDoc),
        dirty: true,
        lastError: null,
        canUndo: state.commandBus.canUndo(),
        canRedo: state.commandBus.canRedo(),
        historyCount: state.commandBus.getHistoryLength(),
      });
      return true;
    },

    redo: () => {
      const state = get();
      const { nextDoc } = state.commandBus.redo(state.document);
      if (!nextDoc) {
        return false;
      }
      set({
        document: nextDoc,
        selectedLayerId: resolveNextSelectedLayerId(state.selectedLayerId, nextDoc),
        dirty: true,
        lastError: null,
        canUndo: state.commandBus.canUndo(),
        canRedo: state.commandBus.canRedo(),
        historyCount: state.commandBus.getHistoryLength(),
      });
      return true;
    },

    selectLayer: (layerId) => {
      set({ selectedLayerId: layerId });
    },

    setActiveTool: (tool) => {
      const nextTool = get().toolManager.setActiveTool(tool);
      set({ activeTool: nextTool });
    },

    setToolOptions: (options) => {
      const updated = get().toolManager.setOptions(options);
      set({
        brushColor: updated.brushColor,
        brushSize: updated.brushSize,
        sketchSemanticColor: updated.sketchSemanticColor,
        shapeKind: updated.shapeKind,
      });
    },

    setViewport: (viewport) => {
      set((state) => {
        const nextZoom =
          viewport.zoom !== undefined
            ? Math.max(0.1, Math.min(8, viewport.zoom))
            : state.viewport.zoom;
        return {
          viewport: {
            panX: viewport.panX ?? state.viewport.panX,
            panY: viewport.panY ?? state.viewport.panY,
            zoom: nextZoom,
          },
        };
      });
    },

    setRendererStats: (stats) => {
      set((state) => ({
        rendererBackend: stats.rendererBackend ?? state.rendererBackend,
        lastRenderMs: stats.lastRenderMs ?? state.lastRenderMs,
      }));
    },

    markSaved: (savedAt) => {
      set({
        dirty: false,
        saving: false,
        lastSavedAt: savedAt ?? new Date().toISOString(),
      });
    },

    setSaving: (saving) => {
      set({ saving });
    },

    setDiagnosticsOpen: (open) => {
      set({ diagnosticsOpen: open });
    },

    resetDocument: (options) => {
      clearPersistedStudio();
      const bus = get().commandBus;
      bus.clear();
      const id = options?.id ?? DEFAULT_PROJECT_ID;
      const name = options?.name ?? DEFAULT_PROJECT_NAME;
      const mode = options?.mode ?? 'free';
      const width = options?.width ?? 1920;
      const height = options?.height ?? 1080;
      set({
        projectId: id,
        document: createEmptySceneDocument(id, name, mode, width, height),
        selectedLayerId: null,
        dirty: false,
        saving: false,
        lastSavedAt: null,
        lastError: null,
        canUndo: false,
        canRedo: false,
        historyCount: 0,
      });
    },
  };
});

useStudioStore.subscribe((state, prev) => {
  if (
    state.document !== prev.document ||
    state.projectId !== prev.projectId ||
    state.dirty !== prev.dirty ||
    state.lastSavedAt !== prev.lastSavedAt
  ) {
    savePersistedStudio(state);
  }
});
