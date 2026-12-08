import type { BezierPoint, CommandPayload, LayerNode } from '@otoresim/shared-schema';
import type { ToolId, ToolOptions } from './ToolManager.js';

export interface PointerInput {
  x: number;
  y: number;
  pressure?: number;
  shiftKey?: boolean;
  altKey?: boolean;
  button?: number;
}

export interface WheelInput {
  deltaY: number;
  deltaX?: number;
  x: number;
  y: number;
  ctrlKey?: boolean;
}

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface StrokeSample {
  x: number;
  y: number;
  pressure: number;
}

export interface PointerControllerContext {
  getActiveTool: () => ToolId;
  getToolOptions: () => ToolOptions;
  getSelectedLayer: () => LayerNode | null;
  getViewport: () => ViewportState;
  dispatch: (payload: CommandPayload) => unknown;
  onViewportChange: (nextViewport: Partial<ViewportState>) => void;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(zoom.toFixed(4))));
}

/**
 * Translates unified mouse/touch/stylus pointer gestures into CommandPayloads
 * and viewport pan/zoom updates without depending on CanvasKit or DOM elements.
 */
export class PointerController {
  private readonly ctx: PointerControllerContext;
  private isDragging = false;
  private activeGestureTool: ToolId | null = null;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private initialLayerTransform: { x: number; y: number } | null = null;
  private initialViewport: ViewportState | null = null;
  private strokePoints: StrokeSample[] = [];
  private pendingPenPoints: BezierPoint[] = [];

  constructor(ctx: PointerControllerContext) {
    this.ctx = ctx;
  }

  onPointerDown(input: PointerInput): void {
    const tool = this.ctx.getActiveTool();
    this.isDragging = true;
    this.activeGestureTool = tool;
    this.startX = input.x;
    this.startY = input.y;
    this.lastX = input.x;
    this.lastY = input.y;

    if (tool === 'move') {
      const selected = this.ctx.getSelectedLayer();
      this.initialLayerTransform = selected
        ? { x: selected.transform.x, y: selected.transform.y }
        : null;
      return;
    }

    if (tool === 'brush' || tool === 'sketch_guide') {
      this.strokePoints = [{ x: input.x, y: input.y, pressure: input.pressure ?? 1 }];
      return;
    }

    if (tool === 'pen') {
      this.pendingPenPoints.push({
        x: input.x,
        y: input.y,
        inX: input.x,
        inY: input.y,
        outX: input.x,
        outY: input.y,
      });
      return;
    }

    if (tool === 'hand') {
      this.initialViewport = { ...this.ctx.getViewport() };
      return;
    }

    if (tool === 'zoom') {
      const vp = this.ctx.getViewport();
      const factor = input.altKey ? 0.8 : 1.25;
      const nextZoom = clampZoom(vp.zoom * factor);
      this.ctx.onViewportChange({ zoom: nextZoom });
    }
  }

  onPointerMove(input: PointerInput): void {
    if (!this.isDragging || !this.activeGestureTool) return;
    this.lastX = input.x;
    this.lastY = input.y;

    if (this.activeGestureTool === 'brush' || this.activeGestureTool === 'sketch_guide') {
      this.strokePoints.push({ x: input.x, y: input.y, pressure: input.pressure ?? 1 });
      return;
    }

    if (this.activeGestureTool === 'pen' && this.pendingPenPoints.length > 0) {
      const lastPt = this.pendingPenPoints[this.pendingPenPoints.length - 1];
      const dx = input.x - lastPt.x;
      const dy = input.y - lastPt.y;
      lastPt.outX = lastPt.x + dx;
      lastPt.outY = lastPt.y + dy;
      lastPt.inX = lastPt.x - dx;
      lastPt.inY = lastPt.y - dy;
      return;
    }

    if (this.activeGestureTool === 'hand' && this.initialViewport) {
      const dx = input.x - this.startX;
      const dy = input.y - this.startY;
      this.ctx.onViewportChange({
        panX: this.initialViewport.panX + dx,
        panY: this.initialViewport.panY + dy,
      });
    }
  }

  onPointerUp(input: PointerInput): void {
    if (!this.isDragging || !this.activeGestureTool) return;
    const tool = this.activeGestureTool;
    const endX = input.x ?? this.lastX;
    const endY = input.y ?? this.lastY;
    const options = this.ctx.getToolOptions();

    try {
      if (tool === 'move') {
        const selected = this.ctx.getSelectedLayer();
        const dx = endX - this.startX;
        const dy = endY - this.startY;
        if (selected && this.initialLayerTransform && (dx !== 0 || dy !== 0)) {
          this.ctx.dispatch({
            commandId: 'layer.update',
            actor: 'user',
            params: {
              layerId: selected.id,
              transform: {
                x: this.initialLayerTransform.x + dx,
                y: this.initialLayerTransform.y + dy,
              },
            },
          });
        }
      } else if (tool === 'brush') {
        const points =
          this.strokePoints.length > 0
            ? [...this.strokePoints]
            : [{ x: endX, y: endY, pressure: input.pressure ?? 1 }];
        this.ctx.dispatch({
          commandId: 'layer.create',
          actor: 'user',
          params: {
            type: 'raster',
            name: 'Fırça Çizimi',
            data: {
              strokeColor: options.brushColor,
              strokeSize: options.brushSize,
              strokes: points,
            },
          },
        });
      } else if (tool === 'sketch_guide') {
        const points =
          this.strokePoints.length > 0
            ? [...this.strokePoints]
            : [{ x: endX, y: endY, pressure: input.pressure ?? 1 }];
        this.ctx.dispatch({
          commandId: 'layer.create',
          actor: 'user',
          params: {
            type: 'sketch_guide',
            name: `Eskiz (${options.sketchSemanticColor})`,
            sketchSemanticColor: options.sketchSemanticColor,
            strokeSize: options.brushSize,
            strokes: points,
          },
        });
      } else if (tool === 'shape') {
        const rawW = Math.abs(endX - this.startX);
        const rawH = Math.abs(endY - this.startY);
        const width = rawW >= 4 ? rawW : 120;
        const height = rawH >= 4 ? rawH : 120;
        const x = rawW >= 4 ? Math.min(this.startX, endX) : endX;
        const y = rawH >= 4 ? Math.min(this.startY, endY) : endY;

        this.ctx.dispatch({
          commandId: 'layer.create',
          actor: 'user',
          params: {
            type: 'shape',
            shapeKind: options.shapeKind,
            x,
            y,
            width,
            height,
            fillHex: options.brushColor,
            strokeHex: '#FFFFFF',
            strokeWidth: 2,
          },
        });
      } else if (tool === 'text') {
        this.ctx.dispatch({
          commandId: 'text.create',
          actor: 'user',
          params: {
            text: 'Yeni Metin',
            x: endX,
            y: endY,
            colorHex: options.brushColor,
            fontSize: 48,
          },
        });
      }
    } finally {
      this.isDragging = false;
      this.activeGestureTool = null;
      this.initialLayerTransform = null;
      this.initialViewport = null;
      this.strokePoints = [];
    }
  }

  onWheel(input: WheelInput): void {
    const vp = this.ctx.getViewport();
    const zoomFactor = input.deltaY < 0 ? 1.1 : 0.9;
    const nextZoom = clampZoom(vp.zoom * zoomFactor);

    if (nextZoom === vp.zoom) {
      return;
    }

    const scaleRatio = nextZoom / vp.zoom;
    const nextPanX = input.x - (input.x - vp.panX) * scaleRatio;
    const nextPanY = input.y - (input.y - vp.panY) * scaleRatio;

    this.ctx.onViewportChange({
      zoom: nextZoom,
      panX: Number(nextPanX.toFixed(2)),
      panY: Number(nextPanY.toFixed(2)),
    });
  }

  /**
   * Commits accumulated pen Bezier points as a vector layer via path.create_bezier.
   */
  commitPenPath(closed = false): BezierPoint[] {
    if (this.pendingPenPoints.length === 0) {
      return [];
    }
    const committed = this.pendingPenPoints.map((pt) => ({ ...pt }));
    const options = this.ctx.getToolOptions();
    this.ctx.dispatch({
      commandId: 'path.create_bezier',
      actor: 'user',
      params: {
        points: committed,
        closed,
        strokeHex: options.brushColor,
        strokeWidth: options.brushSize,
      },
    });
    this.pendingPenPoints = [];
    return committed;
  }

  /**
   * Discards any uncommitted pen path points.
   */
  cancelPenPath(): void {
    this.pendingPenPoints = [];
  }

  getPendingPenPoints(): BezierPoint[] {
    return this.pendingPenPoints.map((pt) => ({ ...pt }));
  }
}
