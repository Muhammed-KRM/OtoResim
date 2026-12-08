import type {
  ColorSketchLegendItem,
  CommandActor,
  CommandPayload,
} from '@otoresim/shared-schema';
import {
  SKETCH_SEMANTIC_COLORS,
  type SketchSemanticColor,
} from '../commands/handlers/layerCommands.js';
import { FALLBACK_PNG_1X1_B64 } from './RegionAskTool.js';

export const COLOR_SKETCH_SHORTCUT = 'K' as const;

export type ColorSketchSemanticRole =
  | 'object_focus'
  | 'light_direction'
  | 'pose_limb'
  | 'accessory'
  | 'key_highlight'
  | 'atmosphere';

export interface ColorSketchLegendEntry extends ColorSketchLegendItem {
  colorHex: SketchSemanticColor;
  label: string;
  semanticRole: ColorSketchSemanticRole;
  description: string;
}

export const COLOR_SKETCH_LEGEND: readonly ColorSketchLegendEntry[] = [
  {
    colorHex: '#FF0000',
    colorName: 'Kırmızı',
    label: 'Ana Nesne / Odak',
    promptLabel: 'object_focus',
    semanticRole: 'object_focus',
    targetRole: 'object',
    description: 'Ana karakter veya odak nesne konumu',
  },
  {
    colorHex: '#0066FF',
    colorName: 'Mavi',
    label: 'Işık Yönü / Poz Uzvu',
    promptLabel: 'light_direction',
    semanticRole: 'light_direction',
    targetRole: 'light_direction',
    description: 'Ana ışık yönü oku veya poz/uzuv yönlendirmesi',
  },
  {
    colorHex: '#00C853',
    colorName: 'Yeşil',
    label: 'Aksesuar / İkincil Nesne',
    promptLabel: 'accessory',
    semanticRole: 'accessory',
    targetRole: 'object',
    description: 'Aksesuar, el objesi veya ikincil öğe yerleşimi',
  },
  {
    colorHex: '#FFD600',
    colorName: 'Sarı',
    label: 'Anahtar Vurgu / Parlama',
    promptLabel: 'key_highlight',
    semanticRole: 'key_highlight',
    targetRole: 'object',
    description: 'Önemli vurgu alanı, rim ışık veya odak parlaması',
  },
  {
    colorHex: '#9C27B0',
    colorName: 'Mor',
    label: 'Atmosfer / Efekt',
    promptLabel: 'atmosphere',
    semanticRole: 'atmosphere',
    targetRole: 'object',
    description: 'Sis, arka plan atmosferi veya stilize efekt bölgesi',
  },
] as const;

export interface ColorSketchPoint {
  x: number;
  y: number;
  pressure: number;
}

export interface ColorSketchSegment {
  id: string;
  semanticRole: ColorSketchSemanticRole | string;
  colorHex: SketchSemanticColor;
  strokeSize: number;
  points: ColorSketchPoint[];
}

export interface SketchToLayersLegendPayload {
  color_hex: string;
  colorHex: string;
  label: string;
  promptLabel: string;
  semantic_role: string;
  semanticRole: string;
}

export interface SketchToLayersRequestPayload {
  projectId: string;
  sketchPngB64: string;
  backgroundPngB64?: string;
  width: number;
  height: number;
  legend: SketchToLayersLegendPayload[];
  segments: ColorSketchSegment[];
}

export interface ExportSketchOptions {
  projectId?: string;
  width?: number;
  height?: number;
  backgroundPngB64?: string;
  canvasEl?: HTMLCanvasElement | null;
}

export interface BuildSketchCommandOptions {
  layerId?: string;
  name?: string;
  actor?: CommandActor;
  correlationId?: string;
  segment?: ColorSketchSegment;
}

export interface CustomLegendInput {
  colorHex: string;
  label?: string;
  promptLabel?: string;
  semanticRole?: string;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clampPressure(pressure: unknown): number {
  const num = finiteOr(pressure, 1);
  return Math.max(0.05, Math.min(1, Number(num.toFixed(3))));
}

function stripPngDataUriPrefix(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

export function normalizeSketchColor(colorHex: string): SketchSemanticColor {
  const upper = colorHex.trim().toUpperCase();
  const matched = SKETCH_SEMANTIC_COLORS.find((c) => c === upper);
  if (!matched) {
    throw new Error(
      `Unsupported sketch color: ${colorHex}. Expected one of ${SKETCH_SEMANTIC_COLORS.join(', ')}`,
    );
  }
  return matched;
}

export function findLegendEntryByColor(colorHex: string): ColorSketchLegendEntry {
  const normalized = normalizeSketchColor(colorHex);
  const found = COLOR_SKETCH_LEGEND.find((entry) => entry.colorHex === normalized);
  return found ?? COLOR_SKETCH_LEGEND[0];
}

function renderSegmentsToPngB64(
  segments: readonly ColorSketchSegment[],
  width: number,
  height: number,
  sourceCanvas?: HTMLCanvasElement | null,
): string {
  if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    try {
      const dataUrl = sourceCanvas.toDataURL('image/png');
      if (typeof dataUrl === 'string' && dataUrl.includes('base64,')) {
        const b64 = stripPngDataUriPrefix(dataUrl);
        if (b64.length > 0) {
          return b64;
        }
      }
    } catch {
      // Headless/jsdom ortamında yedek kanvas veya deterministik 1x1 PNG kullanılır
    }
  }

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return FALLBACK_PNG_1X1_B64;
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(16, Math.round(width));
    canvas.height = Math.max(16, Math.round(height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return FALLBACK_PNG_1X1_B64;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const seg of segments) {
      if (seg.points.length === 0) continue;
      ctx.strokeStyle = seg.colorHex;
      ctx.fillStyle = seg.colorHex;
      const baseSize = Math.max(2, seg.strokeSize);

      if (seg.points.length === 1) {
        const p = seg.points[0];
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1, (baseSize * p.pressure) / 2), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      ctx.beginPath();
      ctx.moveTo(seg.points[0].x, seg.points[0].y);
      for (let i = 1; i < seg.points.length; i += 1) {
        const pt = seg.points[i];
        ctx.lineWidth = Math.max(1, baseSize * pt.pressure);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    }

    const dataUrl = canvas.toDataURL('image/png');
    if (typeof dataUrl === 'string' && dataUrl.includes('base64,')) {
      const b64 = stripPngDataUriPrefix(dataUrl);
      if (b64.length > 0) {
        return b64;
      }
    }
  } catch {
    // jsdom veya desteklenmeyen Canvas2D ortamında deterministik yedek döndürülür
  }

  return FALLBACK_PNG_1X1_B64;
}

/**
 * Color Sketch Tool (Shortcut K) for Faz 3:
 * Tracks multi-color semantic strokes (#FF0000 object_focus, #0066FF light_direction / pose_limb,
 * #00C853 accessory, #FFD600 key_highlight, #9C27B0 atmosphere), emits `add_sketch_guide`
 * (`layer.create`) CommandPayloads, and exports payloads for `/api/vision/sketch-to-layers`.
 */
export class ColorSketchTool {
  private activeColorHex: SketchSemanticColor;
  private activeSemanticRoleOverride: ColorSketchSemanticRole | null = null;
  private strokeSize: number;
  private activeSegment: ColorSketchSegment | null = null;
  private segments: ColorSketchSegment[] = [];
  private segmentCounter = 0;

  constructor(initialColorHex: SketchSemanticColor = '#FF0000', strokeSize = 10) {
    this.activeColorHex = normalizeSketchColor(initialColorHex);
    this.strokeSize = Math.max(1, finiteOr(strokeSize, 10));
  }

  getActiveColor(): SketchSemanticColor {
    return this.activeColorHex;
  }

  setActiveColor(colorHex: string, semanticRoleOverride?: ColorSketchSemanticRole): SketchSemanticColor {
    this.activeColorHex = normalizeSketchColor(colorHex);
    this.activeSemanticRoleOverride = semanticRoleOverride ?? null;
    return this.activeColorHex;
  }

  getActiveSemanticRole(): ColorSketchSemanticRole {
    if (this.activeSemanticRoleOverride) {
      return this.activeSemanticRoleOverride;
    }
    return findLegendEntryByColor(this.activeColorHex).semanticRole;
  }

  getStrokeSize(): number {
    return this.strokeSize;
  }

  setStrokeSize(size: number): number {
    this.strokeSize = Math.max(1, Math.min(128, finiteOr(size, this.strokeSize)));
    return this.strokeSize;
  }

  isDrawing(): boolean {
    return this.activeSegment !== null;
  }

  startStroke(
    x: number,
    y: number,
    pressure = 1,
    options?: { colorHex?: string; semanticRole?: ColorSketchSemanticRole; strokeSize?: number },
  ): ColorSketchSegment {
    const colorHex = options?.colorHex
      ? normalizeSketchColor(options.colorHex)
      : this.activeColorHex;
    const semanticRole =
      options?.semanticRole ??
      (options?.colorHex ? findLegendEntryByColor(colorHex).semanticRole : this.getActiveSemanticRole());
    const size =
      options?.strokeSize !== undefined
        ? Math.max(1, finiteOr(options.strokeSize, this.strokeSize))
        : this.strokeSize;

    this.segmentCounter += 1;
    const segment: ColorSketchSegment = {
      id: `sketch-seg-${this.segmentCounter}`,
      semanticRole,
      colorHex,
      strokeSize: size,
      points: [
        {
          x: Number(finiteOr(x, 0).toFixed(2)),
          y: Number(finiteOr(y, 0).toFixed(2)),
          pressure: clampPressure(pressure),
        },
      ],
    };

    this.activeSegment = segment;
    return {
      ...segment,
      points: segment.points.map((pt) => ({ ...pt })),
    };
  }

  addPoint(x: number, y: number, pressure = 1): ColorSketchSegment | null {
    if (!this.activeSegment) {
      return null;
    }

    this.activeSegment.points.push({
      x: Number(finiteOr(x, 0).toFixed(2)),
      y: Number(finiteOr(y, 0).toFixed(2)),
      pressure: clampPressure(pressure),
    });

    return {
      ...this.activeSegment,
      points: this.activeSegment.points.map((pt) => ({ ...pt })),
    };
  }

  endStroke(x?: number, y?: number, pressure?: number): ColorSketchSegment | null {
    if (!this.activeSegment) {
      return null;
    }

    if (x !== undefined && y !== undefined) {
      this.activeSegment.points.push({
        x: Number(finiteOr(x, 0).toFixed(2)),
        y: Number(finiteOr(y, 0).toFixed(2)),
        pressure: clampPressure(pressure ?? 1),
      });
    }

    const completed: ColorSketchSegment = {
      ...this.activeSegment,
      points: this.activeSegment.points.map((pt) => ({ ...pt })),
    };
    this.segments.push(completed);
    this.activeSegment = null;
    return {
      ...completed,
      points: completed.points.map((pt) => ({ ...pt })),
    };
  }

  cancelStroke(): void {
    this.activeSegment = null;
  }

  getActiveSegment(): ColorSketchSegment | null {
    if (!this.activeSegment) return null;
    return {
      ...this.activeSegment,
      points: this.activeSegment.points.map((pt) => ({ ...pt })),
    };
  }

  getSegments(): ColorSketchSegment[] {
    return this.segments.map((seg) => ({
      ...seg,
      points: seg.points.map((pt) => ({ ...pt })),
    }));
  }

  undoLastSegment(): ColorSketchSegment | null {
    const popped = this.segments.pop();
    return popped ?? null;
  }

  clear(): void {
    this.activeSegment = null;
    this.segments = [];
  }

  /**
   * Builds a `layer.create` CommandPayload (`action: 'add_sketch_guide'`, `type: 'sketch_guide'`)
   * compatible with `handleLayerCreate` and the OtoResim CommandBus.
   */
  buildAddSketchGuideCommand(options: BuildSketchCommandOptions = {}): CommandPayload {
    const targetSegments: ColorSketchSegment[] = options.segment
      ? [options.segment]
      : this.segments.length > 0
        ? this.getSegments()
        : this.activeSegment
          ? [this.getActiveSegment()!]
          : [];

    if (targetSegments.length === 0) {
      throw new Error('Cannot build add_sketch_guide command without at least one stroke segment');
    }

    const flattenedPoints = targetSegments.flatMap((seg) =>
      seg.points.map((pt) => ({ x: pt.x, y: pt.y, pressure: pt.pressure })),
    );
    if (flattenedPoints.length === 0) {
      throw new Error('Sketch segments must contain at least one point');
    }

    const primarySegment = targetSegments[targetSegments.length - 1];
    const legendEntry = findLegendEntryByColor(primarySegment.colorHex);
    const layerName =
      typeof options.name === 'string' && options.name.trim().length > 0
        ? options.name.trim()
        : `Renk Eskizi · ${legendEntry.label}`;

    return {
      commandId: 'layer.create',
      actor: options.actor ?? 'user',
      ...(options.correlationId ? { correlationId: options.correlationId } : {}),
      params: {
        action: 'add_sketch_guide',
        type: 'sketch_guide',
        ...(options.layerId ? { layerId: options.layerId } : {}),
        name: layerName,
        semanticRole: primarySegment.semanticRole,
        sketchSemanticColor: primarySegment.colorHex,
        strokeSize: primarySegment.strokeSize,
        strokes: flattenedPoints,
        data: {
          action: 'add_sketch_guide',
          sketchSemanticColor: primarySegment.colorHex,
          semanticRole: primarySegment.semanticRole,
          segments: targetSegments,
        },
      },
    };
  }

  /**
   * Exports active/recorded multi-color sketch segments and legend metadata
   * for backend `POST /api/vision/sketch-to-layers`.
   */
  exportSketchPayload(
    legend?: ReadonlyArray<CustomLegendInput>,
    options: ExportSketchOptions = {},
  ): SketchToLayersRequestPayload {
    const width = Math.max(16, Math.round(finiteOr(options.width, 1920)));
    const height = Math.max(16, Math.round(finiteOr(options.height, 1080)));
    const segments = this.getSegments();

    const activeColors = new Set(segments.map((seg) => seg.colorHex.toUpperCase()));
    const sourceLegend: ReadonlyArray<CustomLegendInput> =
      legend && legend.length > 0
        ? legend
        : COLOR_SKETCH_LEGEND.filter(
            (entry) => activeColors.size === 0 || activeColors.has(entry.colorHex),
          );

    const normalizedLegend: SketchToLayersLegendPayload[] = sourceLegend.map((entry) => {
      const normalizedHex = normalizeSketchColor(entry.colorHex);
      const fallback = findLegendEntryByColor(normalizedHex);
      const label = entry.label?.trim() || entry.promptLabel?.trim() || fallback.label;
      const semanticRole = entry.semanticRole?.trim() || fallback.semanticRole;
      return {
        color_hex: normalizedHex,
        colorHex: normalizedHex,
        label,
        promptLabel: entry.promptLabel?.trim() || label,
        semantic_role: semanticRole,
        semanticRole,
      };
    });

    const sketchPngB64 = renderSegmentsToPngB64(segments, width, height, options.canvasEl);

    return {
      projectId: options.projectId?.trim() || 'local-draft',
      sketchPngB64,
      ...(options.backgroundPngB64 ? { backgroundPngB64: options.backgroundPngB64 } : {}),
      width,
      height,
      legend: normalizedLegend,
      segments,
    };
  }
}
