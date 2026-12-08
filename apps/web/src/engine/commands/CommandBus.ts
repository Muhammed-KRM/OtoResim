import { produce } from 'immer';
import type {
  CommandActor,
  CommandId,
  CommandPayload,
  ExecutionResult,
  GhostPatch,
  SceneDocument,
} from '@otoresim/shared-schema';
import { CommandRegistry, createDefaultCommandRegistry } from './CommandRegistry.js';

export interface HistoryEntry {
  commandId: CommandId;
  actor: CommandActor;
  correlationId?: string;
  beforeDoc: SceneDocument;
  afterDoc: SceneDocument;
  beforeHash: string;
  afterHash: string;
  summary: string;
}

export interface CommandAuditEvent {
  commandId: CommandId;
  actor: CommandActor;
  correlationId?: string;
  params: Record<string, unknown>;
  sceneHashBefore: string;
  sceneHashAfter: string;
  sceneVersionAfter: number;
  durationMs: number;
  ok: boolean;
  errorMessage?: string;
}

export interface CommandBusOptions {
  maxHistory?: number;
  onAudit?: (event: CommandAuditEvent) => void | Promise<void>;
}

export interface CommandExecuteOptions {
  previewGhost?: boolean;
}

export interface CommandExecuteOutcome {
  nextDoc: SceneDocument;
  result: ExecutionResult;
  ghostPatches: GhostPatch[];
  mutatedLayerIds: string[];
  sceneHashBefore: string;
  sceneHashAfter: string;
}

export interface UndoRedoResult {
  nextDoc: SceneDocument | null;
  commandId?: CommandId;
}

/**
 * Computes a deterministic 32-bit FNV-1a hash of a SceneDocument for Undo/Redo and audit verification.
 */
export function computeSceneHash(doc: SceneDocument): string {
  const canonical = JSON.stringify(doc);
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Unified CommandBus executing deterministic scene commands for both user UI and AI agents,
 * maintaining bounded Undo/Redo history and GhostPreview isolation.
 */
export class CommandBus {
  private readonly registry: CommandRegistry;
  private readonly maxHistory: number;
  private readonly onAudit?: CommandBusOptions['onAudit'];
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  constructor(registry: CommandRegistry = createDefaultCommandRegistry(), options: CommandBusOptions = {}) {
    this.registry = registry;
    this.maxHistory = Math.max(1, options.maxHistory ?? 50);
    this.onAudit = options.onAudit;
  }

  /**
   * Executes a CommandPayload against the given SceneDocument through the shared registry.
   */
  execute<TParams extends Record<string, unknown>>(
    payload: CommandPayload<TParams>,
    doc: SceneDocument,
    options?: CommandExecuteOptions,
  ): CommandExecuteOutcome {
    const startMs = performance.now();
    const sceneHashBefore = computeSceneHash(doc);

    try {
      if (!payload || typeof payload !== 'object') {
        throw new Error('Command payload must be an object');
      }
      if (payload.actor !== 'user' && payload.actor !== 'ai_agent') {
        throw new Error(`Invalid command actor: ${String(payload.actor)}`);
      }
      if (!payload.params || typeof payload.params !== 'object' || Array.isArray(payload.params)) {
        throw new Error(`Command ${String(payload.commandId)} requires an object params payload`);
      }

      const handler = this.registry.getHandler(payload.commandId);
      if (!handler) {
        throw new Error(`Unknown commandId: ${String(payload.commandId)}`);
      }

      const outcome = handler(doc, payload as CommandPayload);
      const nextDoc = produce(outcome.nextDoc, (draft) => {
        draft.version = doc.version + 1;
      });
      const sceneHashAfter = computeSceneHash(nextDoc);
      const durationMs = Math.max(0, Number((performance.now() - startMs).toFixed(3)));

      if (options?.previewGhost) {
        const ghostPatches: GhostPatch[] =
          outcome.ghostPatches.length > 0
            ? outcome.ghostPatches
            : [
                {
                  patchId: payload.correlationId ?? `ghost-${payload.commandId}-${doc.version}`,
                  summary: outcome.summary,
                  rationale: `Ghost preview for ${payload.commandId}`,
                  commands: [payload as CommandPayload],
                  status: 'pending',
                },
              ];

        return {
          nextDoc,
          result: {
            ok: true,
            commandId: payload.commandId,
            sceneVersion: nextDoc.version,
            durationMs,
          },
          ghostPatches,
          mutatedLayerIds: outcome.mutatedLayerIds,
          sceneHashBefore,
          sceneHashAfter,
        };
      }

      this.undoStack.push({
        commandId: payload.commandId,
        actor: payload.actor,
        correlationId: payload.correlationId,
        beforeDoc: doc,
        afterDoc: nextDoc,
        beforeHash: sceneHashBefore,
        afterHash: sceneHashAfter,
        summary: outcome.summary,
      });

      if (this.undoStack.length > this.maxHistory) {
        this.undoStack.shift();
      }
      this.redoStack = [];

      this.emitAudit({
        commandId: payload.commandId,
        actor: payload.actor,
        correlationId: payload.correlationId,
        params: payload.params,
        sceneHashBefore,
        sceneHashAfter,
        sceneVersionAfter: nextDoc.version,
        durationMs,
        ok: true,
      });

      return {
        nextDoc,
        result: {
          ok: true,
          commandId: payload.commandId,
          sceneVersion: nextDoc.version,
          durationMs,
        },
        ghostPatches: outcome.ghostPatches,
        mutatedLayerIds: outcome.mutatedLayerIds,
        sceneHashBefore,
        sceneHashAfter,
      };
    } catch (error) {
      const durationMs = Math.max(0, Number((performance.now() - startMs).toFixed(3)));
      const errorMessage = error instanceof Error ? error.message : String(error);

      this.emitAudit({
        commandId: payload?.commandId,
        actor: payload?.actor ?? 'user',
        correlationId: payload?.correlationId,
        params:
          payload?.params && typeof payload.params === 'object' ? payload.params : {},
        sceneHashBefore,
        sceneHashAfter: sceneHashBefore,
        sceneVersionAfter: doc.version,
        durationMs,
        ok: false,
        errorMessage,
      });

      return {
        nextDoc: doc,
        result: {
          ok: false,
          commandId: payload?.commandId,
          sceneVersion: doc.version,
          durationMs,
          errorMessage,
        },
        ghostPatches: [],
        mutatedLayerIds: [],
        sceneHashBefore,
        sceneHashAfter: sceneHashBefore,
      };
    }
  }

  /**
   * Reverts the latest recorded command and moves it onto the redo stack.
   */
  undo(doc: SceneDocument): UndoRedoResult {
    const entry = this.undoStack.pop();
    if (!entry) {
      return { nextDoc: null };
    }
    this.redoStack.push({
      ...entry,
      afterDoc: doc,
    });
    return {
      nextDoc: entry.beforeDoc,
      commandId: entry.commandId,
    };
  }

  /**
   * Re-applies the latest undone command and moves it back onto the undo stack.
   */
  redo(_doc: SceneDocument): UndoRedoResult {
    const entry = this.redoStack.pop();
    if (!entry) {
      return { nextDoc: null };
    }
    this.undoStack.push(entry);
    return {
      nextDoc: entry.afterDoc,
      commandId: entry.commandId,
    };
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  getHistoryLength(): number {
    return this.undoStack.length;
  }

  getRedoLength(): number {
    return this.redoStack.length;
  }

  getRegistry(): CommandRegistry {
    return this.registry;
  }

  /**
   * Clears both Undo and Redo stacks.
   */
  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  private emitAudit(event: CommandAuditEvent): void {
    if (!this.onAudit) return;
    try {
      const maybePromise = this.onAudit(event);
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        void (maybePromise as Promise<void>).catch(() => {
          // Audit telemetry failures must never break deterministic command execution.
        });
      }
    } catch {
      // Audit callback errors are isolated from command execution.
    }
  }
}
