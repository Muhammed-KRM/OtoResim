import type {
  ShapeKind,
  SketchSemanticColor,
} from '../commands/handlers/layerCommands.js';

export type ToolId =
  | 'move'
  | 'brush'
  | 'pen'
  | 'text'
  | 'shape'
  | 'sketch_guide'
  | 'hand'
  | 'zoom';

export interface ToolOptions {
  brushColor: string;
  brushSize: number;
  sketchSemanticColor: SketchSemanticColor;
  shapeKind: ShapeKind;
}

export const TOOL_SHORTCUTS: Readonly<Record<string, ToolId>> = {
  v: 'move',
  b: 'brush',
  p: 'pen',
  t: 'text',
  u: 'shape',
  g: 'sketch_guide',
  h: 'hand',
  z: 'zoom',
};

const TOOL_TO_SHORTCUT: Readonly<Record<ToolId, string>> = {
  move: 'V',
  brush: 'B',
  pen: 'P',
  text: 'T',
  shape: 'U',
  sketch_guide: 'G',
  hand: 'H',
  zoom: 'Z',
};

/**
 * Manages the active studio tool state machine, keyboard shortcuts, and tool options.
 */
export class ToolManager {
  private activeTool: ToolId;
  private options: ToolOptions;

  constructor(initialTool: ToolId = 'move', initialOptions: Partial<ToolOptions> = {}) {
    this.activeTool = initialTool;
    this.options = {
      brushColor: initialOptions.brushColor ?? '#2563EB',
      brushSize: initialOptions.brushSize ?? 8,
      sketchSemanticColor: initialOptions.sketchSemanticColor ?? '#FF0000',
      shapeKind: initialOptions.shapeKind ?? 'rect',
    };
  }

  getActiveTool(): ToolId {
    return this.activeTool;
  }

  setActiveTool(tool: ToolId): ToolId {
    this.activeTool = tool;
    return this.activeTool;
  }

  /**
   * Resolves a single-key shortcut and switches the active tool if matched.
   */
  handleKeyDown(key: string): ToolId | null {
    const normalized = key.trim().toLowerCase();
    const matched = TOOL_SHORTCUTS[normalized];
    if (!matched) {
      return null;
    }
    this.activeTool = matched;
    return matched;
  }

  getShortcutForTool(tool: ToolId): string {
    return TOOL_TO_SHORTCUT[tool];
  }

  getOptions(): ToolOptions {
    return { ...this.options };
  }

  setOptions(patch: Partial<ToolOptions>): ToolOptions {
    if (typeof patch.brushColor === 'string' && patch.brushColor.trim().length > 0) {
      this.options.brushColor = patch.brushColor;
    }
    if (typeof patch.brushSize === 'number' && Number.isFinite(patch.brushSize) && patch.brushSize > 0) {
      this.options.brushSize = patch.brushSize;
    }
    if (patch.sketchSemanticColor !== undefined) {
      this.options.sketchSemanticColor = patch.sketchSemanticColor;
    }
    if (patch.shapeKind !== undefined) {
      this.options.shapeKind = patch.shapeKind;
    }
    return this.getOptions();
  }
}
