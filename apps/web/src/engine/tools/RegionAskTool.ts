import type { LayerNode } from '@otoresim/shared-schema';

export interface RegionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BuildRegionAskPayloadInput {
  projectId: string;
  question: string;
  box: RegionBox;
  layers: readonly LayerNode[];
  canvasEl?: HTMLCanvasElement | null;
  deepThink?: boolean;
  maxGlobalSidePx?: number;
  documentWidth?: number;
  documentHeight?: number;
}

export interface RegionAskPayload {
  projectId: string;
  question: string;
  globalPngB64: string;
  cropPngB64: string;
  regionLayersJson: LayerNode[];
  box: RegionBox;
  deepThink: boolean;
}

export interface IntersectLayerOptions {
  includeHidden?: boolean;
}

const DEFAULT_MAX_GLOBAL_SIDE_PX = 1024;
const DEFAULT_FALLBACK_LAYER_SIZE = 120;

/**
 * Deterministic 1x1 transparent PNG (base64 without data-URI prefix) used safely
 * in headless/jsdom environments where Canvas2D image encoding is unavailable.
 */
export const FALLBACK_PNG_1X1_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function stripPngDataUriPrefix(dataUrl: string): string {
  const prefix = 'data:image/png;base64,';
  if (dataUrl.startsWith(prefix)) {
    return dataUrl.slice(prefix.length);
  }
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Normalizes any two drag corners in document coordinates into a non-negative RegionBox.
 */
export function normalizeRegionBox(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): RegionBox {
  const sx = finiteOr(startX, 0);
  const sy = finiteOr(startY, 0);
  const ex = finiteOr(endX, sx);
  const ey = finiteOr(endY, sy);

  const x = Math.min(sx, ex);
  const y = Math.min(sy, ey);
  const width = Math.abs(ex - sx);
  const height = Math.abs(ey - sy);

  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
    width: Number(width.toFixed(2)),
    height: Number(height.toFixed(2)),
  };
}

function boxesIntersect(a: RegionBox, b: RegionBox): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

interface PointLike {
  x: number;
  y: number;
}

function extractPointBounds(points: unknown): RegionBox | null {
  if (!Array.isArray(points) || points.length === 0) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let count = 0;

  for (const item of points) {
    if (!item || typeof item !== 'object') continue;
    const pt = item as Partial<PointLike>;
    if (
      typeof pt.x === 'number' &&
      Number.isFinite(pt.x) &&
      typeof pt.y === 'number' &&
      Number.isFinite(pt.y)
    ) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
      count += 1;
    }
  }

  if (count === 0) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Estimates a layer's axis-aligned bounding box in document coordinates.
 */
export function estimateLayerBounds(layer: LayerNode): RegionBox {
  const tx = finiteOr(layer.transform?.x, 0);
  const ty = finiteOr(layer.transform?.y, 0);
  const sx = Math.abs(finiteOr(layer.transform?.scaleX, 1)) || 1;
  const sy = Math.abs(finiteOr(layer.transform?.scaleY, 1)) || 1;
  const data = layer.data ?? {};

  const explicitWidth = finiteOr(data.width, Number.NaN);
  const explicitHeight = finiteOr(data.height, Number.NaN);
  if (
    Number.isFinite(explicitWidth) &&
    explicitWidth > 0 &&
    Number.isFinite(explicitHeight) &&
    explicitHeight > 0
  ) {
    return {
      x: tx,
      y: ty,
      width: explicitWidth * sx,
      height: explicitHeight * sy,
    };
  }

  if (layer.type === 'vector') {
    const ptBounds = extractPointBounds(data.vectorPath ?? data.points);
    if (ptBounds) {
      const strokePad = finiteOr(data.strokeWidth, 2);
      return {
        x: tx + ptBounds.x * sx - strokePad,
        y: ty + ptBounds.y * sy - strokePad,
        width: ptBounds.width * sx + strokePad * 2,
        height: ptBounds.height * sy + strokePad * 2,
      };
    }
  }

  if (layer.type === 'sketch_guide' || layer.type === 'raster') {
    const strokeBounds = extractPointBounds(data.strokes ?? data.points);
    if (strokeBounds) {
      const radius = Math.max(2, finiteOr(data.strokeSize, 8) / 2);
      return {
        x: tx + strokeBounds.x * sx - radius,
        y: ty + strokeBounds.y * sy - radius,
        width: strokeBounds.width * sx + radius * 2,
        height: strokeBounds.height * sy + radius * 2,
      };
    }
  }

  if (layer.type === 'text') {
    const text = typeof data.text === 'string' ? data.text : layer.name;
    const fontSize = Math.max(8, finiteOr(data.fontSize, 48));
    const lines = text.split('\n');
    const longestLine = Math.max(1, ...lines.map((line) => line.length));
    const estimatedWidth = Math.max(fontSize, longestLine * fontSize * 0.6) * sx;
    const estimatedHeight = Math.max(fontSize, lines.length * fontSize * 1.25) * sy;
    return {
      x: tx,
      y: ty,
      width: estimatedWidth,
      height: estimatedHeight,
    };
  }

  return {
    x: tx,
    y: ty,
    width: DEFAULT_FALLBACK_LAYER_SIZE * sx,
    height: DEFAULT_FALLBACK_LAYER_SIZE * sy,
  };
}

/**
 * Returns all layers whose document-space bounding box intersects the selected RegionBox.
 */
export function findIntersectingLayers(
  layers: readonly LayerNode[],
  box: RegionBox,
  options: IntersectLayerOptions = {},
): LayerNode[] {
  const normalizedBox: RegionBox = {
    x: finiteOr(box.x, 0),
    y: finiteOr(box.y, 0),
    width: Math.max(0, finiteOr(box.width, 0)),
    height: Math.max(0, finiteOr(box.height, 0)),
  };

  return layers.filter((layer) => {
    if (!options.includeHidden && !layer.visible) {
      return false;
    }
    const bounds = estimateLayerBounds(layer);
    return boxesIntersect(bounds, normalizedBox);
  });
}

function computeScaledDimensions(
  width: number,
  height: number,
  maxSidePx: number,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxSidePx) {
    return { width: safeW, height: safeH };
  }
  const scale = maxSidePx / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function createTempCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  try {
    const el = document.createElement('canvas');
    el.width = Math.max(1, Math.round(width));
    el.height = Math.max(1, Math.round(height));
    return el;
  } catch {
    return null;
  }
}

function encodeCanvasPngB64(canvas: HTMLCanvasElement): string {
  try {
    const dataUrl = canvas.toDataURL('image/png');
    if (typeof dataUrl === 'string' && dataUrl.length > 0 && dataUrl.includes('base64,')) {
      const b64 = stripPngDataUriPrefix(dataUrl);
      if (b64.length > 0) {
        return b64;
      }
    }
  } catch {
    // jsdom veya tainted canvas ortamında deterministik yedek döndürülür
  }
  return FALLBACK_PNG_1X1_B64;
}

function captureGlobalAndCropPngB64(
  canvasEl: HTMLCanvasElement | null | undefined,
  box: RegionBox,
  maxGlobalSidePx: number,
  documentWidth?: number,
  documentHeight?: number,
): { globalPngB64: string; cropPngB64: string } {
  if (!canvasEl || canvasEl.width <= 0 || canvasEl.height <= 0) {
    return {
      globalPngB64: FALLBACK_PNG_1X1_B64,
      cropPngB64: FALLBACK_PNG_1X1_B64,
    };
  }

  let globalPngB64 = FALLBACK_PNG_1X1_B64;
  let cropPngB64 = FALLBACK_PNG_1X1_B64;

  // 1) Global snapshot scaled to <= maxGlobalSidePx (default 1024px)
  const targetGlobal = computeScaledDimensions(
    canvasEl.width,
    canvasEl.height,
    maxGlobalSidePx,
  );
  const globalCanvas = createTempCanvas(targetGlobal.width, targetGlobal.height);
  if (globalCanvas) {
    try {
      const ctx = globalCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(
          canvasEl,
          0,
          0,
          canvasEl.width,
          canvasEl.height,
          0,
          0,
          targetGlobal.width,
          targetGlobal.height,
        );
        globalPngB64 = encodeCanvasPngB64(globalCanvas);
      }
    } catch {
      globalPngB64 = FALLBACK_PNG_1X1_B64;
    }
  }

  // 2) Localized crop mapped from document coordinates to canvas pixels
  const scaleX =
    documentWidth && documentWidth > 0 ? canvasEl.width / documentWidth : 1;
  const scaleY =
    documentHeight && documentHeight > 0 ? canvasEl.height / documentHeight : 1;

  const rawSx = Math.floor(box.x * scaleX);
  const rawSy = Math.floor(box.y * scaleY);
  const rawSw = Math.max(1, Math.ceil(box.width * scaleX));
  const rawSh = Math.max(1, Math.ceil(box.height * scaleY));

  const sx = Math.max(0, Math.min(canvasEl.width - 1, rawSx));
  const sy = Math.max(0, Math.min(canvasEl.height - 1, rawSy));
  const sw = Math.max(1, Math.min(canvasEl.width - sx, rawSw));
  const sh = Math.max(1, Math.min(canvasEl.height - sy, rawSh));

  const targetCrop = computeScaledDimensions(sw, sh, maxGlobalSidePx);
  const cropCanvas = createTempCanvas(targetCrop.width, targetCrop.height);
  if (cropCanvas) {
    try {
      const ctx = cropCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(
          canvasEl,
          sx,
          sy,
          sw,
          sh,
          0,
          0,
          targetCrop.width,
          targetCrop.height,
        );
        cropPngB64 = encodeCanvasPngB64(cropCanvas);
      }
    } catch {
      cropPngB64 = FALLBACK_PNG_1X1_B64;
    }
  }

  return { globalPngB64, cropPngB64 };
}

/**
 * Builds the Visual Q&A payload containing the <=1024px global canvas PNG,
 * localized crop PNG, and intersecting layer metadata for backend `/api/agent/qa`.
 */
export function buildRegionAskPayload(
  input: BuildRegionAskPayloadInput,
): RegionAskPayload {
  const maxSide = Math.max(
    64,
    Math.round(finiteOr(input.maxGlobalSidePx, DEFAULT_MAX_GLOBAL_SIDE_PX)),
  );
  const normalizedBox: RegionBox = {
    x: Number(finiteOr(input.box.x, 0).toFixed(2)),
    y: Number(finiteOr(input.box.y, 0).toFixed(2)),
    width: Number(Math.max(1, finiteOr(input.box.width, 1)).toFixed(2)),
    height: Number(Math.max(1, finiteOr(input.box.height, 1)).toFixed(2)),
  };

  const regionLayersJson = findIntersectingLayers(input.layers, normalizedBox);
  const { globalPngB64, cropPngB64 } = captureGlobalAndCropPngB64(
    input.canvasEl,
    normalizedBox,
    maxSide,
    input.documentWidth,
    input.documentHeight,
  );

  return {
    projectId: input.projectId,
    question: input.question.trim(),
    globalPngB64,
    cropPngB64,
    regionLayersJson,
    box: normalizedBox,
    deepThink: Boolean(input.deepThink),
  };
}

/**
 * Stateful Region Ask Tool (T15 - Shortcut Q) for boxing a canvas area in document
 * coordinates and packaging visual + layer context for Visual Q&A.
 */
export class RegionAskTool {
  private dragging = false;
  private anchorX = 0;
  private anchorY = 0;
  private currentBox: RegionBox | null = null;
  private lastCompletedBox: RegionBox | null = null;

  startDrag(x: number, y: number): RegionBox {
    this.dragging = true;
    this.anchorX = finiteOr(x, 0);
    this.anchorY = finiteOr(y, 0);
    this.currentBox = normalizeRegionBox(this.anchorX, this.anchorY, this.anchorX, this.anchorY);
    return { ...this.currentBox };
  }

  updateDrag(x: number, y: number): RegionBox | null {
    if (!this.dragging) {
      return null;
    }
    this.currentBox = normalizeRegionBox(this.anchorX, this.anchorY, x, y);
    return { ...this.currentBox };
  }

  endDrag(x?: number, y?: number): RegionBox | null {
    if (!this.dragging) {
      return null;
    }
    const endX = x !== undefined ? x : (this.currentBox?.x ?? this.anchorX) + (this.currentBox?.width ?? 0);
    const endY = y !== undefined ? y : (this.currentBox?.y ?? this.anchorY) + (this.currentBox?.height ?? 0);
    const finalized = normalizeRegionBox(this.anchorX, this.anchorY, endX, endY);
    this.dragging = false;
    this.currentBox = null;
    this.lastCompletedBox = finalized;
    return { ...finalized };
  }

  cancelDrag(): void {
    this.dragging = false;
    this.currentBox = null;
  }

  isDragging(): boolean {
    return this.dragging;
  }

  getActiveBox(): RegionBox | null {
    return this.currentBox ? { ...this.currentBox } : null;
  }

  getLastBox(): RegionBox | null {
    return this.lastCompletedBox ? { ...this.lastCompletedBox } : null;
  }

  findIntersectingLayers(
    layers: readonly LayerNode[],
    box: RegionBox,
    options?: IntersectLayerOptions,
  ): LayerNode[] {
    return findIntersectingLayers(layers, box, options);
  }

  buildRegionAskPayload(input: BuildRegionAskPayloadInput): RegionAskPayload {
    return buildRegionAskPayload(input);
  }
}
