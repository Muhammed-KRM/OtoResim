import type { CommandPayload, GhostPatch, SceneDocument } from '@otoresim/shared-schema';
import { CommandBus, computeSceneHash } from './CommandBus.js';
import { CommandRegistry, createDefaultCommandRegistry } from './CommandRegistry.js';

export type GhostPatchInput = Omit<GhostPatch, 'status'> & {
  status?: GhostPatch['status'];
  commands: CommandPayload[];
};

export interface StagedGhostPatch extends GhostPatch {
  stagedAt: string;
  beforeHash: string;
  previewHash: string;
  beforeDoc: SceneDocument;
  previewDoc: SceneDocument;
  ghostPatches: GhostPatch[];
  mutatedLayerIds: string[];
}

export interface StageGhostPatchOptions {
  allowPartial?: boolean;
}

export interface StageGhostPatchResult {
  ok: boolean;
  staged: StagedGhostPatch | null;
  error?: string;
  warnings?: string[];
  appliedCommands?: CommandPayload[];
}

export interface AcceptGhostPatchResult {
  nextDoc: SceneDocument;
  appliedCount: number;
  afterHash: string;
  error?: string;
}

/**
 * Manages isolated GhostPreview staging, rejection, and atomic live CommandBus acceptance (T14).
 *
 * Staging executes commands inside a temporary sandbox CommandBus so the live CommandBus
 * undo/redo history and committed SceneDocument remain completely untouched until the user
 * explicitly accepts the patch.
 */
export class GhostPreviewManager {
  private readonly getRegistry: () => CommandRegistry;
  private pending: StagedGhostPatch | null = null;

  constructor(busOrRegistry?: CommandBus | CommandRegistry) {
    if (busOrRegistry instanceof CommandBus) {
      this.getRegistry = () => busOrRegistry.getRegistry();
    } else if (busOrRegistry instanceof CommandRegistry) {
      this.getRegistry = () => busOrRegistry;
    } else {
      this.getRegistry = () => createDefaultCommandRegistry();
    }
  }

  /**
   * Executes a multi-command GhostPatch on an isolated temporary CommandBus to generate a
   * non-destructive preview document without mutating the live bus or committed document.
   */
  stage(
    patch: GhostPatchInput,
    currentDoc: SceneDocument,
    options: StageGhostPatchOptions = {},
  ): StageGhostPatchResult {
    if (!patch || typeof patch !== 'object') {
      return { ok: false, staged: null, error: 'GhostPatch payload must be an object' };
    }
    if (typeof patch.patchId !== 'string' || patch.patchId.trim().length === 0) {
      return { ok: false, staged: null, error: 'GhostPatch requires a non-empty patchId' };
    }
    if (!Array.isArray(patch.commands) || patch.commands.length === 0) {
      return {
        ok: false,
        staged: null,
        error: `GhostPatch ${patch.patchId} must contain at least one command`,
      };
    }

    const beforeHash = computeSceneHash(currentDoc);
    const sandboxBus = new CommandBus(this.getRegistry(), {
      maxHistory: Math.max(1, patch.commands.length),
    });

    let workingDoc = currentDoc;
    const collectedGhostPatches: GhostPatch[] = [];
    const mutatedLayerIds = new Set<string>();
    const appliedCommands: CommandPayload[] = [];
    const warnings: string[] = [];

    for (let i = 0; i < patch.commands.length; i += 1) {
      const command = patch.commands[i];
      const outcome = sandboxBus.execute(command, workingDoc, { previewGhost: true });
      if (!outcome.result.ok) {
        const errMsg =
          outcome.result.errorMessage ??
          `Command #${i + 1} (${String(command?.commandId)}) failed during ghost preview staging`;
        if (options.allowPartial) {
          warnings.push(errMsg);
          continue;
        }
        return {
          ok: false,
          staged: null,
          error: errMsg,
        };
      }
      appliedCommands.push(command);
      workingDoc = outcome.nextDoc;
      collectedGhostPatches.push(...outcome.ghostPatches);
      for (const layerId of outcome.mutatedLayerIds) {
        mutatedLayerIds.add(layerId);
      }
    }

    if (options.allowPartial && appliedCommands.length === 0) {
      return {
        ok: false,
        staged: null,
        error: warnings[0] ?? 'Önizleme komutlarının hiçbiri uygulanamadı.',
        warnings,
      };
    }

    const previewHash = computeSceneHash(workingDoc);
    const staged: StagedGhostPatch = {
      patchId: patch.patchId,
      summary: patch.summary,
      rationale: patch.rationale,
      commands: [...appliedCommands],
      status: 'pending',
      stagedAt: new Date().toISOString(),
      beforeHash,
      previewHash,
      beforeDoc: currentDoc,
      previewDoc: workingDoc,
      ghostPatches: collectedGhostPatches,
      mutatedLayerIds: Array.from(mutatedLayerIds),
    };

    this.pending = staged;
    return {
      ok: true,
      staged,
      ...(warnings.length > 0 ? { warnings } : {}),
      appliedCommands,
    };
  }

  /**
   * Discards the currently staged GhostPreview and returns the untouched beforeDoc
   * with the exact original sceneHash.
   */
  reject(): SceneDocument | null {
    if (!this.pending) {
      return null;
    }
    const untouchedBeforeDoc = this.pending.beforeDoc;
    this.pending = null;
    return untouchedBeforeDoc;
  }

  /**
   * Atomically replays all staged commands onto the live CommandBus so they commit to the
   * SceneDocument with full Undo/Redo history support.
   */
  accept(liveBus: CommandBus, currentDoc: SceneDocument): AcceptGhostPatchResult {
    const baseHash = computeSceneHash(currentDoc);
    if (!this.pending) {
      return {
        nextDoc: currentDoc,
        appliedCount: 0,
        afterHash: baseHash,
        error: 'No pending ghost patch to accept',
      };
    }

    const staged = this.pending;

    // Pre-validate all commands against currentDoc in a sandbox so accept() is strictly atomic
    // and never partially mutates liveBus history if a command fails.
    const dryRunBus = new CommandBus(liveBus.getRegistry(), {
      maxHistory: Math.max(1, staged.commands.length),
    });
    let dryRunDoc = currentDoc;
    for (let i = 0; i < staged.commands.length; i += 1) {
      const cmd = staged.commands[i];
      const dryOutcome = dryRunBus.execute(cmd, dryRunDoc, { previewGhost: true });
      if (!dryOutcome.result.ok) {
        return {
          nextDoc: currentDoc,
          appliedCount: 0,
          afterHash: baseHash,
          error:
            dryOutcome.result.errorMessage ??
            `Atomic pre-check failed at command #${i + 1} (${String(cmd?.commandId)})`,
        };
      }
      dryRunDoc = dryOutcome.nextDoc;
    }

    let workingDoc = currentDoc;
    let appliedCount = 0;

    for (let i = 0; i < staged.commands.length; i += 1) {
      const cmd = staged.commands[i];
      const outcome = liveBus.execute(cmd, workingDoc);
      if (!outcome.result.ok) {
        // Roll back any already applied steps in this batch to preserve atomicity.
        for (let r = 0; r < appliedCount; r += 1) {
          const undone = liveBus.undo(workingDoc);
          if (undone.nextDoc) {
            workingDoc = undone.nextDoc;
          }
        }
        return {
          nextDoc: currentDoc,
          appliedCount: 0,
          afterHash: baseHash,
          error:
            outcome.result.errorMessage ??
            `Failed to commit command #${i + 1} (${String(cmd?.commandId)})`,
        };
      }
      workingDoc = outcome.nextDoc;
      appliedCount += 1;
    }

    this.pending = null;
    return {
      nextDoc: workingDoc,
      appliedCount,
      afterHash: computeSceneHash(workingDoc),
    };
  }

  /**
   * Returns the currently staged GhostPreview patch, or null when idle.
   */
  getPending(): StagedGhostPatch | null {
    return this.pending;
  }

  /**
   * Returns true if a GhostPreview patch is currently staged and awaiting user decision.
   */
  hasPending(): boolean {
    return this.pending !== null;
  }
}
