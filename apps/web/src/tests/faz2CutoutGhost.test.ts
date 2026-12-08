import { describe, expect, it, vi } from 'vitest';
import {
  createEmptySceneDocument,
  type CommandPayload,
  type GhostPatch,
} from '@otoresim/shared-schema';
import { CommandBus, computeSceneHash } from '../engine/commands/CommandBus.js';
import { GhostPreviewManager } from '../engine/commands/GhostPreviewManager.js';
import {
  DEFAULT_CUTOUT_MAX_SIDE_PX,
  computeCutoutTargetSize,
  downscaleImageData,
  runCutoutSegmentation,
  upscaleAndApplyAlphaMask,
} from '../workers/aiCutout.worker.js';

/**
 * Helper building a synthetic RGBA buffer with a uniform dark backdrop and a
 * high-contrast rectangular subject centered in the frame.
 */
function buildSyntheticSubjectImage(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  const xMin = Math.floor(width * 0.3);
  const xMax = Math.floor(width * 0.7);
  const yMin = Math.floor(height * 0.25);
  const yMax = Math.floor(height * 0.75);

  for (let y = 0; y < height; y += 1) {
    const insideY = y >= yMin && y < yMax;
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x * 4;
      if (insideY && x >= xMin && x < xMax) {
        // High-contrast foreground subject
        data[idx] = 245;
        data[idx + 1] = 110;
        data[idx + 2] = 45;
        data[idx + 3] = 255;
      } else {
        // Uniform dark background
        data[idx] = 18;
        data[idx + 1] = 22;
        data[idx + 2] = 30;
        data[idx + 3] = 255;
      }
    }
  }
  return data;
}

describe('T11 — WebGPU/WASM AI Cutout Worker (1536px VRAM/RAM Ceiling)', () => {
  it('computes <= 1536px target dimensions while preserving aspect ratio', () => {
    expect(computeCutoutTargetSize(4000, 3000, 1536)).toEqual({
      width: 1536,
      height: 1152,
      scale: 1536 / 4000,
      downscaled: true,
    });

    expect(computeCutoutTargetSize(3000, 4000, DEFAULT_CUTOUT_MAX_SIDE_PX)).toEqual({
      width: 1152,
      height: 1536,
      scale: 1536 / 4000,
      downscaled: true,
    });

    expect(computeCutoutTargetSize(1280, 720, 1536)).toEqual({
      width: 1280,
      height: 720,
      scale: 1,
      downscaled: false,
    });
  });

  it('downscales high-res buffers cleanly and applies upscaled alpha mask without mutating original buffer', () => {
    const srcW = 640;
    const srcH = 480;
    const srcData = buildSyntheticSubjectImage(srcW, srcH);
    const originalSnapshot = new Uint8ClampedArray(srcData);

    const downscaled = downscaleImageData({ width: srcW, height: srcH, data: srcData }, 160);
    expect(downscaled.width).toBe(160);
    expect(downscaled.height).toBe(120);
    expect(downscaled.downscaled).toBe(true);
    expect(downscaled.data.length).toBe(160 * 120 * 4);

    // Build a mask that is 0 on left half and 255 on right half.
    const mask = new Uint8Array(160 * 120);
    for (let y = 0; y < 120; y += 1) {
      for (let x = 0; x < 160; x += 1) {
        mask[y * 160 + x] = x >= 80 ? 255 : 0;
      }
    }

    const applied = upscaleAndApplyAlphaMask(
      { width: srcW, height: srcH, data: srcData },
      160,
      120,
      mask,
    );

    expect(applied.length).toBe(srcW * srcH * 4);
    // Original buffer must remain untouched in-place (fast byte-exact check).
    let mutatedBytes = 0;
    for (let i = 0; i < srcData.length; i += 1) {
      if (srcData[i] !== originalSnapshot[i]) {
        mutatedBytes += 1;
      }
    }
    expect(mutatedBytes).toBe(0);

    // Far-left pixel becomes transparent; far-right pixel stays opaque with exact original RGB.
    const leftAlpha = applied[(240 * srcW + 10) * 4 + 3];
    const rightIdx = (240 * srcW + (srcW - 10)) * 4;
    expect(leftAlpha).toBe(0);
    expect(applied[rightIdx]).toBe(srcData[rightIdx]);
    expect(applied[rightIdx + 1]).toBe(srcData[rightIdx + 1]);
    expect(applied[rightIdx + 2]).toBe(srcData[rightIdx + 2]);
    expect(applied[rightIdx + 3]).toBe(255);
  });

  it('downscales a 4000x3000 buffer to <= 1536px before segmentation and outputs full 4000x3000 RGBA with alpha matte', async () => {
    const width = 4000;
    const height = 3000;
    const inputData = buildSyntheticSubjectImage(width, height);
    const onWorkingImageReady = vi.fn();

    const result = await runCutoutSegmentation(
      { width, height, data: inputData },
      { maxSidePx: 1536, onWorkingImageReady },
    );

    // Verify RAM ceiling was enforced BEFORE segmentation.
    expect(onWorkingImageReady).toHaveBeenCalledTimes(1);
    expect(onWorkingImageReady).toHaveBeenCalledWith({
      width: 1536,
      height: 1152,
      scale: 1536 / 4000,
      downscaled: true,
    });
    expect(result.workingWidth).toBeLessThanOrEqual(1536);
    expect(result.workingHeight).toBeLessThanOrEqual(1536);
    expect(result.workingWidth).toBe(1536);
    expect(result.workingHeight).toBe(1152);
    expect(result.wasDownscaled).toBe(true);
    expect(result.backend).toBe('fallback_saliency');

    // Verify full 4000x3000 RGBA output with alpha matte applied.
    expect(result.width).toBe(4000);
    expect(result.height).toBe(3000);
    expect(result.rgba.length).toBe(4000 * 3000 * 4);

    // Corner background pixel -> alpha 0
    const cornerIdx = (20 * width + 20) * 4;
    expect(result.rgba[cornerIdx + 3]).toBe(0);

    // Center foreground subject pixel -> alpha 255 & original RGB preserved
    const centerIdx = (1500 * width + 2000) * 4;
    expect(result.rgba[centerIdx]).toBe(245);
    expect(result.rgba[centerIdx + 1]).toBe(110);
    expect(result.rgba[centerIdx + 2]).toBe(45);
    expect(result.rgba[centerIdx + 3]).toBe(255);

    // Original input buffer must never be mutated in-place.
    expect(inputData[cornerIdx + 3]).toBe(255);
    expect(inputData[centerIdx + 3]).toBe(255);
  });
});

describe('T14 — GhostPreviewManager Isolation, Reject & Atomic Accept with Undo/Redo', () => {
  function buildMultiCommandPatch(): GhostPatch {
    const commands: CommandPayload[] = [
      {
        commandId: 'layer.create',
        actor: 'ai_agent',
        correlationId: 'corr-ghost-1',
        params: {
          layerId: 'hero-badge',
          type: 'shape',
          name: 'Vurgu Rozeti',
          shapeKind: 'rect',
          x: 120,
          y: 160,
          width: 420,
          height: 140,
          fillHex: '#2563EB',
        },
      },
      {
        commandId: 'text.create',
        actor: 'ai_agent',
        correlationId: 'corr-ghost-2',
        params: {
          layerId: 'hero-title',
          text: 'YENİ SÜRÜM',
          fontSize: 88,
          colorHex: '#FFFFFF',
        },
      },
      {
        commandId: 'layer.set_style',
        actor: 'ai_agent',
        correlationId: 'corr-ghost-3',
        params: {
          layerId: 'hero-title',
          dropShadow: { color: '#000000', blur: 16, offsetX: 0, offsetY: 6, opacity: 0.75 },
        },
      },
      {
        commandId: 'color.apply_60_30_10',
        actor: 'ai_agent',
        correlationId: 'corr-ghost-4',
        params: {
          primaryHex: '#0F172A',
          secondaryHex: '#1E293B',
          accentHex: '#F97316',
        },
      },
    ];

    return {
      patchId: 'ghost-patch-001',
      summary: 'Thumbnail başlık ve 60-30-10 renk uyumu',
      rationale: 'Kontrastı ve odak hiyerarşisini artırmak için 4 komutluk taslak',
      commands,
      status: 'pending',
    };
  }

  it('stages preview in isolation, restores untouched hash on reject, and commits atomically with Undo/Redo on accept', () => {
    const liveBus = new CommandBus();
    const manager = new GhostPreviewManager(liveBus);
    let committedDoc = createEmptySceneDocument('doc-ghost', 'Kapak Tasarımı', 'thumbnail', 1280, 720);
    const initialHash = computeSceneHash(committedDoc);

    expect(manager.hasPending()).toBe(false);
    expect(manager.getPending()).toBeNull();

    const patch = buildMultiCommandPatch();

    // 1. Stage multi-command GhostPatch
    const stageResult = manager.stage(patch, committedDoc);
    expect(stageResult.ok).toBe(true);
    expect(stageResult.staged).not.toBeNull();
    expect(manager.hasPending()).toBe(true);

    const staged = manager.getPending()!;
    expect(staged.patchId).toBe(patch.patchId);
    expect(staged.beforeHash).toBe(initialHash);
    expect(staged.previewHash).not.toBe(initialHash);
    expect(staged.previewDoc.layers).toHaveLength(2);
    expect(staged.previewDoc.backgroundHex).toBe('#0F172A');
    expect(staged.ghostPatches).toHaveLength(4);

    // Committed document & liveBus history MUST remain completely untouched while staged.
    expect(computeSceneHash(committedDoc)).toBe(initialHash);
    expect(committedDoc.layers).toHaveLength(0);
    expect(liveBus.getHistoryLength()).toBe(0);
    expect(liveBus.canUndo()).toBe(false);

    // 2. Reject staged GhostPatch -> untouched initial hash restored
    const rejectedDoc = manager.reject();
    expect(rejectedDoc).not.toBeNull();
    expect(computeSceneHash(rejectedDoc!)).toBe(initialHash);
    expect(manager.hasPending()).toBe(false);
    expect(manager.getPending()).toBeNull();
    expect(liveBus.getHistoryLength()).toBe(0);

    // 3. Stage again and Accept onto live CommandBus
    const restage = manager.stage(patch, committedDoc);
    expect(restage.ok).toBe(true);
    const expectedPreviewHash = restage.staged!.previewHash;

    const accepted = manager.accept(liveBus, committedDoc);
    expect(accepted.error).toBeUndefined();
    expect(accepted.appliedCount).toBe(4);
    expect(accepted.afterHash).toBe(expectedPreviewHash);
    expect(computeSceneHash(accepted.nextDoc)).toBe(expectedPreviewHash);
    expect(accepted.nextDoc.layers).toHaveLength(2);
    expect(accepted.nextDoc.backgroundHex).toBe('#0F172A');
    expect(manager.hasPending()).toBe(false);
    expect(liveBus.getHistoryLength()).toBe(4);
    expect(liveBus.canUndo()).toBe(true);

    committedDoc = accepted.nextDoc;

    // 4. Undo all 4 committed commands on liveBus -> rolls back cleanly to exact initialHash
    for (let step = 0; step < 4; step += 1) {
      const undoRes = liveBus.undo(committedDoc);
      expect(undoRes.nextDoc).not.toBeNull();
      committedDoc = undoRes.nextDoc!;
    }
    expect(computeSceneHash(committedDoc)).toBe(initialHash);
    expect(committedDoc.layers).toHaveLength(0);
    expect(liveBus.canUndo()).toBe(false);
    expect(liveBus.getRedoLength()).toBe(4);

    // 5. Redo all 4 commands -> restores exact accepted afterHash
    for (let step = 0; step < 4; step += 1) {
      const redoRes = liveBus.redo(committedDoc);
      expect(redoRes.nextDoc).not.toBeNull();
      committedDoc = redoRes.nextDoc!;
    }
    expect(computeSceneHash(committedDoc)).toBe(expectedPreviewHash);
  });

  it('rejects invalid patches cleanly during stage and preserves atomicity if accept fails against a diverged doc', () => {
    const liveBus = new CommandBus();
    const manager = new GhostPreviewManager(liveBus);
    const doc = createEmptySceneDocument('doc-atomic', 'Atomiklik Testi');

    const badStage = manager.stage(
      {
        patchId: 'bad-patch',
        summary: 'Geçersiz katman silme',
        rationale: 'Olmayan katmanı silmeyi dener',
        commands: [
          {
            commandId: 'layer.delete',
            actor: 'ai_agent',
            params: { layerId: 'missing-layer-xyz' },
          },
        ],
      },
      doc,
    );
    expect(badStage.ok).toBe(false);
    expect(badStage.staged).toBeNull();
    expect(badStage.error).toContain('Layer not found');
    expect(manager.hasPending()).toBe(false);

    // Stage a valid patch creating 'dup-layer', then diverge committed doc by already creating 'dup-layer'.
    const validStage = manager.stage(
      {
        patchId: 'conflict-patch',
        summary: 'İki adımlı çakışan yama',
        rationale: 'Atomik geri alma doğrulaması',
        commands: [
          {
            commandId: 'layer.create',
            actor: 'ai_agent',
            params: { layerId: 'step-1-layer', name: 'Adım 1' },
          },
          {
            commandId: 'layer.create',
            actor: 'ai_agent',
            params: { layerId: 'dup-layer', name: 'Çakışan Katman' },
          },
        ],
      },
      doc,
    );
    expect(validStage.ok).toBe(true);

    const divergedOutcome = liveBus.execute(
      {
        commandId: 'layer.create',
        actor: 'user',
        params: { layerId: 'dup-layer', name: 'Kullanıcı Katmanı' },
      },
      doc,
    );
    const divergedDoc = divergedOutcome.nextDoc;
    const divergedHash = computeSceneHash(divergedDoc);
    expect(liveBus.getHistoryLength()).toBe(1);

    const acceptAttempt = manager.accept(liveBus, divergedDoc);
    expect(acceptAttempt.appliedCount).toBe(0);
    expect(acceptAttempt.error).toContain('Layer ID already exists');
    expect(acceptAttempt.afterHash).toBe(divergedHash);
    // Neither step-1-layer nor dup-layer should have polluted liveBus.
    expect(liveBus.getHistoryLength()).toBe(1);
    expect(acceptAttempt.nextDoc.layers).toHaveLength(1);
  });
});
