import { describe, expect, it } from 'vitest';
import {
  BLEND_MODES,
  WORKSPACE_MODES,
  createEmptySceneDocument,
  type CommandPayload,
} from '../src/index.js';

describe('@otoresim/shared-schema', () => {
  it('exposes all 27 Photoshop-compatible blend modes', () => {
    expect(BLEND_MODES).toHaveLength(27);
    expect(BLEND_MODES).toContain('multiply');
    expect(BLEND_MODES).toContain('luminosity');
  });

  it('creates a valid empty SceneDocument with defaults', () => {
    const doc = createEmptySceneDocument('proj-1', 'Test Sahnesi', 'thumbnail');
    expect(doc.id).toBe('proj-1');
    expect(doc.mode).toBe('thumbnail');
    expect(doc.width).toBe(1920);
    expect(doc.height).toBe(1080);
    expect(doc.version).toBe(1);
    expect(doc.layers).toEqual([]);
  });

  it('defines all 4 workspace modes and command payload structure', () => {
    expect(WORKSPACE_MODES.map((m) => m.id)).toEqual(['free', 'thumbnail', 'character', 'logo']);
    const cmd: CommandPayload = {
      commandId: 'text.warp_edge',
      actor: 'ai_agent',
      params: { layerId: 'l1', bendDeg: -5 },
    };
    expect(cmd.actor).toBe('ai_agent');
  });
});
