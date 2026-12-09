import type {
  BezierPoint,
  CommandPayload,
  LayerNode,
  LayerTransform,
} from '@otoresim/shared-schema';
import type { ToolId, ToolOptions } from './ToolManager.js';
import {
  docToLayerLocal,
  getLayerLocalBounds,
  hitTestBezierHandles,
  hitTestLayers,
  hitTestTransformHandles,
  layerLocalToDoc,
  type LayerLocalBounds,
  type TransformHandleId,
} from './HitTestEngine.js';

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

export type TransientOverlay =
  | {
      kind: 'layer_transform';
      layerId: string;
      transform: Partial<LayerTransform>;
      activeHandle?: TransformHandleId;
    }
  | {
      kind: 'bezier_bend';
      layerId: string;
      pointIndex: number;
      handle: 'anchor' | 'in' | 'out';
      bezierPoints: BezierPoint[];
    }
  | {
      kind: 'stroke';
      tool: 'brush' | 'sketch_guide' | 'eraser';
      color: string;
      size: number;
      points: StrokeSample[];
    }
  | {
      kind: 'box';
      tool: 'shape' | 'marquee' | 'crop' | 'region_ask';
      box: { x: number; y: number; width: number; height: number };
      shapeKind?: string;
      fillHex?: string;
      strokeHex?: string;
    };

export type TransientPatch = TransientOverlay;

export interface PointerControllerContext {
  getActiveTool: () => ToolId;
  getToolOptions: () => ToolOptions;
  getSelectedLayer: () => LayerNode | null;
  getViewport: () => ViewportState;
  dispatch: (payload: CommandPayload) => unknown;
  onViewportChange: (nextViewport: Partial<ViewportState>) => void;
  getLayers?: () => readonly LayerNode[];
  onSelectLayer?: (layerId: string | null) => void;
  onTransientPatch?: (patch: TransientOverlay | null) => void;
  onPickColor?: (info: {
    x: number;
    y: number;
    layer: LayerNode | null;
    hex: string | null;
  }) => void;
  onSmartCutoutAt?: (info: { x: number; y: number; layer: LayerNode | null }) => void;
  onRegionSelect?: (info: {
    tool: 'marquee' | 'crop' | 'region_ask';
    box: { x: number; y: number; width: number; height: number };
  }) => void;
}

interface MoveGestureState {
  layer: LayerNode;
  mode: 'body' | TransformHandleId;
  initialTransform: LayerTransform;
  initialBounds: LayerLocalBounds;
}

interface BezierBendState {
  layer: LayerNode;
  pointIndex: number;
  handle: 'anchor' | 'in' | 'out';
  initialPoints: BezierPoint[];
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const MIN_SCALE = 0.05;

function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(zoom.toFixed(4))));
}

function clampScale(scale: number): number {
  const sign = scale < 0 ? -1 : 1;
  return sign * Math.max(MIN_SCALE, Math.min(64, Math.abs(scale)));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function normalizeBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { x: number; y: number; width: number; height: number } {
  return {
    x: Math.min(ax, bx),
    y: Math.min(ay, by),
    width: Math.abs(bx - ax),
    height: Math.abs(by - ay),
  };
}

function extractColorFromLayer(layer: LayerNode | null): string | null {
  if (!layer) return null;
  const data = layer.data ?? {};
  const candidates = [
    data.fillHex,
    data.fill,
    data.strokeColor,
    data.colorHex,
    data.color,
    data.sketchSemanticColor,
    layer.styles?.stroke?.color,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().startsWith('#')) {
      return c.trim().toUpperCase();
    }
  }
  return null;
}

function extractBezierPointsFromLayer(layer: LayerNode | null): BezierPoint[] | null {
  if (!layer || layer.type !== 'vector') return null;
  const raw = layer.data?.bezierPoints ?? layer.data?.vectorPath ?? layer.data?.points;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return (raw as BezierPoint[]).map((pt) => ({ ...pt }));
}

/**
 * Translates unified mouse/touch/stylus pointer gestures into live 60 FPS transient previews,
 * layer hit-testing/selection, and deterministic CommandPayloads without DOM coupling.
 */
export class PointerController {
  private readonly ctx: PointerControllerContext;
  private isDragging = false;
  private activeGestureTool: ToolId | null = null;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private moveState: MoveGestureState | null = null;
  private bendState: BezierBendState | null = null;
  private initialViewport: ViewportState | null = null;
  private strokePoints: StrokeSample[] = [];
  private pendingPenPoints: BezierPoint[] = [];

  constructor(ctx: PointerControllerContext) {
    this.ctx = ctx;
  }

  private resolveLayerAt(x: number, y: number): LayerNode | null {
    const layers = this.ctx.getLayers?.();
    if (layers) {
      return hitTestLayers(layers, x, y);
    }
    return this.ctx.getSelectedLayer();
  }

  private computeMoveTransform(
    state: MoveGestureState,
    input: PointerInput,
  ): Partial<LayerTransform> | null {
    const { layer, mode, initialTransform, initialBounds } = state;
    const dx = input.x - this.startX;
    const dy = input.y - this.startY;

    if (mode === 'body') {
      if (dx === 0 && dy === 0) return null;
      return {
        x: round2(initialTransform.x + dx),
        y: round2(initialTransform.y + dy),
      };
    }

    if (mode === 'rotate') {
      if (dx === 0 && dy === 0) return null;
      const centerLocalX = initialBounds.x + initialBounds.width / 2;
      const centerLocalY = initialBounds.y + initialBounds.height / 2;
      const centerDoc = layerLocalToDoc(layer, centerLocalX, centerLocalY);

      const startAngle = Math.atan2(this.startY - centerDoc.y, this.startX - centerDoc.x);
      const curAngle = Math.atan2(input.y - centerDoc.y, input.x - centerDoc.x);
      let deltaDeg = ((curAngle - startAngle) * 180) / Math.PI;
      let nextRotation = initialTransform.rotationDeg + deltaDeg;
      if (input.shiftKey) {
        nextRotation = Math.round(nextRotation / 15) * 15;
        deltaDeg = nextRotation - initialTransform.rotationDeg;
      }

      const deltaRad = (deltaDeg * Math.PI) / 180;
      const ox = centerDoc.x - initialTransform.x;
      const oy = centerDoc.y - initialTransform.y;
      const cos = Math.cos(deltaRad);
      const sin = Math.sin(deltaRad);
      const nextX = centerDoc.x - (ox * cos - oy * sin);
      const nextY = centerDoc.y - (ox * sin + oy * cos);

      return {
        x: round2(nextX),
        y: round2(nextY),
        rotationDeg: round2(nextRotation),
      };
    }

    const startLocal = docToLayerLocal(layer, this.startX, this.startY);
    const curLocal = docToLayerLocal(layer, input.x, input.y);
    if (!startLocal || !curLocal) return null;

    const dxLocal = curLocal.x - startLocal.x;
    const dyLocal = curLocal.y - startLocal.y;
    if (Math.abs(dxLocal) < 1e-4 && Math.abs(dyLocal) < 1e-4) return null;

    const baseW = Math.max(1, initialBounds.width);
    const baseH = Math.max(1, initialBounds.height);

    let factorX = 1;
    let factorY = 1;
    let anchorLocalX = initialBounds.x;
    let anchorLocalY = initialBounds.y;

    const affectsRight = mode === 'e' || mode === 'ne' || mode === 'se';
    const affectsLeft = mode === 'w' || mode === 'nw' || mode === 'sw';
    const affectsBottom = mode === 's' || mode === 'se' || mode === 'sw';
    const affectsTop = mode === 'n' || mode === 'ne' || mode === 'nw';

    if (affectsRight) {
      factorX = 1 + dxLocal / baseW;
      anchorLocalX = initialBounds.x;
    } else if (affectsLeft) {
      factorX = 1 - dxLocal / baseW;
      anchorLocalX = initialBounds.x + initialBounds.width;
    }

    if (affectsBottom) {
      factorY = 1 + dyLocal / baseH;
      anchorLocalY = initialBounds.y;
    } else if (affectsTop) {
      factorY = 1 - dyLocal / baseH;
      anchorLocalY = initialBounds.y + initialBounds.height;
    }

    const isCorner = (affectsLeft || affectsRight) && (affectsTop || affectsBottom);
    if (input.shiftKey && isCorner) {
      const uniform =
        Math.abs(factorX - 1) >= Math.abs(factorY - 1) ? factorX : factorY;
      factorX = uniform;
      factorY = uniform;
    }

    const nextScaleX = clampScale(initialTransform.scaleX * factorX);
    const nextScaleY = clampScale(initialTransform.scaleY * factorY);

    const anchorDocBefore = layerLocalToDoc(layer, anchorLocalX, anchorLocalY);
    const scaledTempLayer: LayerNode = {
      ...layer,
      transform: {
        ...initialTransform,
        scaleX: nextScaleX,
        scaleY: nextScaleY,
      },
    };
    const anchorDocAfter = layerLocalToDoc(scaledTempLayer, anchorLocalX, anchorLocalY);

    return {
      x: round2(initialTransform.x + (anchorDocBefore.x - anchorDocAfter.x)),
      y: round2(initialTransform.y + (anchorDocBefore.y - anchorDocAfter.y)),
      scaleX: round2(nextScaleX),
      scaleY: round2(nextScaleY),
    };
  }

  private computeBentPoints(
    state: BezierBendState,
    x: number,
    y: number,
  ): { points: BezierPoint[]; dxLocal: number; dyLocal: number } | null {
    const startLocal = docToLayerLocal(state.layer, this.startX, this.startY);
    const curLocal = docToLayerLocal(state.layer, x, y);
    if (!startLocal || !curLocal) return null;

    const dxLocal = round2(curLocal.x - startLocal.x);
    const dyLocal = round2(curLocal.y - startLocal.y);
    const points = state.initialPoints.map((pt, idx) => {
      if (idx !== state.pointIndex) return { ...pt };
      if (state.handle === 'in') {
        return { ...pt, inX: pt.inX + dxLocal, inY: pt.inY + dyLocal };
      }
      if (state.handle === 'out') {
        return { ...pt, outX: pt.outX + dxLocal, outY: pt.outY + dyLocal };
      }
      return {
        x: pt.x + dxLocal,
        y: pt.y + dyLocal,
        inX: pt.inX + dxLocal,
        inY: pt.inY + dyLocal,
        outX: pt.outX + dxLocal,
        outY: pt.outY + dyLocal,
      };
    });
    return { points, dxLocal, dyLocal };
  }

  onPointerDown(input: PointerInput): void {
    const tool = this.ctx.getActiveTool();
    const options = this.ctx.getToolOptions();
    const vp = this.ctx.getViewport();

    this.isDragging = true;
    this.activeGestureTool = tool;
    this.startX = input.x;
    this.startY = input.y;
    this.lastX = input.x;
    this.lastY = input.y;
    this.moveState = null;
    this.bendState = null;

    if (tool === 'move') {
      const selected = this.ctx.getSelectedLayer();
      if (selected && selected.visible && !selected.locked) {
        const handleHit = hitTestTransformHandles(selected, input.x, input.y, {
          zoom: vp.zoom,
        });
        if (handleHit) {
          this.moveState = {
            layer: selected,
            mode: handleHit.handle,
            initialTransform: { ...selected.transform },
            initialBounds: getLayerLocalBounds(selected),
          };
          return;
        }
      }

      const layers = this.ctx.getLayers?.();
      if (layers) {
        const hit = hitTestLayers(layers, input.x, input.y);
        if (hit) {
          if (hit.id !== selected?.id) {
            this.ctx.onSelectLayer?.(hit.id);
          }
          this.moveState = {
            layer: hit,
            mode: 'body',
            initialTransform: { ...hit.transform },
            initialBounds: getLayerLocalBounds(hit),
          };
        } else {
          if (selected) {
            this.ctx.onSelectLayer?.(null);
          }
          this.moveState = null;
        }
        return;
      }

      if (selected) {
        this.moveState = {
          layer: selected,
          mode: 'body',
          initialTransform: { ...selected.transform },
          initialBounds: getLayerLocalBounds(selected),
        };
      }
      return;
    }

    if (tool === 'node_bend') {
      let target = this.ctx.getSelectedLayer();
      if ((!target || target.type !== 'vector') && this.ctx.getLayers) {
        const hit = hitTestLayers(this.ctx.getLayers(), input.x, input.y);
        if (hit && hit.type === 'vector') {
          this.ctx.onSelectLayer?.(hit.id);
          target = hit;
        }
      }
      const initialPoints = extractBezierPointsFromLayer(target);
      if (target && initialPoints) {
        const hitHandle = hitTestBezierHandles(target, input.x, input.y, { zoom: vp.zoom });
        if (hitHandle) {
          this.bendState = {
            layer: target,
            pointIndex: hitHandle.pointIndex,
            handle: hitHandle.handle,
            initialPoints,
          };
        }
      }
      return;
    }

    if (tool === 'brush' || tool === 'sketch_guide' || tool === 'eraser') {
      this.strokePoints = [{ x: input.x, y: input.y, pressure: input.pressure ?? 1 }];
      this.ctx.onTransientPatch?.({
        kind: 'stroke',
        tool,
        color:
          tool === 'brush'
            ? options.brushColor
            : tool === 'sketch_guide'
              ? options.sketchSemanticColor
              : '#F87171',
        size: options.brushSize,
        points: [...this.strokePoints],
      });
      return;
    }

    if (tool === 'shape' || tool === 'marquee' || tool === 'crop' || tool === 'region_ask') {
      this.ctx.onTransientPatch?.({
        kind: 'box',
        tool,
        box: { x: input.x, y: input.y, width: 0, height: 0 },
        ...(tool === 'shape'
          ? {
              shapeKind: options.shapeKind,
              fillHex: options.brushColor,
              strokeHex: '#FFFFFF',
            }
          : {}),
      });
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

    if (tool === 'eyedropper') {
      const hit = this.resolveLayerAt(input.x, input.y);
      this.ctx.onPickColor?.({
        x: input.x,
        y: input.y,
        layer: hit,
        hex: extractColorFromLayer(hit),
      });
      return;
    }

    if (tool === 'smart_cutout') {
      const selected = this.ctx.getSelectedLayer();
      const hit = this.resolveLayerAt(input.x, input.y);
      if (hit && hit.id !== selected?.id) {
        this.ctx.onSelectLayer?.(hit.id);
      }
      this.ctx.onSmartCutoutAt?.({
        x: input.x,
        y: input.y,
        layer: hit,
      });
      return;
    }

    if (tool === 'hand') {
      this.initialViewport = { ...vp };
      return;
    }

    if (tool === 'zoom') {
      const factor = input.altKey ? 0.8 : 1.25;
      const nextZoom = clampZoom(vp.zoom * factor);
      this.ctx.onViewportChange({ zoom: nextZoom });
    }
  }

  onPointerMove(input: PointerInput): void {
    if (!this.isDragging || !this.activeGestureTool) return;
    this.lastX = input.x;
    this.lastY = input.y;
    const options = this.ctx.getToolOptions();

    if (this.activeGestureTool === 'move' && this.moveState) {
      const transform = this.computeMoveTransform(this.moveState, input);
      if (transform) {
        this.ctx.onTransientPatch?.({
          kind: 'layer_transform',
          layerId: this.moveState.layer.id,
          transform,
          ...(this.moveState.mode !== 'body' ? { activeHandle: this.moveState.mode } : {}),
        });
      }
      return;
    }

    if (this.activeGestureTool === 'node_bend' && this.bendState) {
      const bent = this.computeBentPoints(this.bendState, input.x, input.y);
      if (bent) {
        this.ctx.onTransientPatch?.({
          kind: 'bezier_bend',
          layerId: this.bendState.layer.id,
          pointIndex: this.bendState.pointIndex,
          handle: this.bendState.handle,
          bezierPoints: bent.points,
        });
      }
      return;
    }

    if (
      this.activeGestureTool === 'brush' ||
      this.activeGestureTool === 'sketch_guide' ||
      this.activeGestureTool === 'eraser'
    ) {
      this.strokePoints.push({ x: input.x, y: input.y, pressure: input.pressure ?? 1 });
      this.ctx.onTransientPatch?.({
        kind: 'stroke',
        tool: this.activeGestureTool,
        color:
          this.activeGestureTool === 'brush'
            ? options.brushColor
            : this.activeGestureTool === 'sketch_guide'
              ? options.sketchSemanticColor
              : '#F87171',
        size: options.brushSize,
        points: [...this.strokePoints],
      });
      return;
    }

    if (
      this.activeGestureTool === 'shape' ||
      this.activeGestureTool === 'marquee' ||
      this.activeGestureTool === 'crop' ||
      this.activeGestureTool === 'region_ask'
    ) {
      const box = normalizeBox(this.startX, this.startY, input.x, input.y);
      this.ctx.onTransientPatch?.({
        kind: 'box',
        tool: this.activeGestureTool,
        box,
        ...(this.activeGestureTool === 'shape'
          ? {
              shapeKind: options.shapeKind,
              fillHex: options.brushColor,
              strokeHex: '#FFFFFF',
            }
          : {}),
      });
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
      this.ctx.onTransientPatch?.(null);

      if (tool === 'move' && this.moveState) {
        const finalTransform = this.computeMoveTransform(this.moveState, {
          ...input,
          x: endX,
          y: endY,
        });
        if (finalTransform) {
          this.ctx.dispatch({
            commandId: 'layer.update',
            actor: 'user',
            params: {
              layerId: this.moveState.layer.id,
              transform: finalTransform,
            },
          });
        }
      } else if (tool === 'node_bend' && this.bendState) {
        const bent = this.computeBentPoints(this.bendState, endX, endY);
        if (bent && (bent.dxLocal !== 0 || bent.dyLocal !== 0)) {
          this.ctx.dispatch({
            commandId: 'path.bend_segment',
            actor: 'user',
            params: {
              layerId: this.bendState.layer.id,
              pointIndex: this.bendState.pointIndex,
              handle: this.bendState.handle,
              dx: bent.dxLocal,
              dy: bent.dyLocal,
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
      } else if (tool === 'eraser') {
        const points =
          this.strokePoints.length > 0
            ? [...this.strokePoints]
            : [{ x: endX, y: endY, pressure: input.pressure ?? 1 }];
        const target =
          this.ctx.getSelectedLayer() ?? this.resolveLayerAt(endX, endY);
        if (target && !target.locked) {
          const existingErasers = Array.isArray(target.data?.eraserStrokes)
            ? (target.data?.eraserStrokes as unknown[])
            : [];
          this.ctx.dispatch({
            commandId: 'layer.update',
            actor: 'user',
            params: {
              layerId: target.id,
              data: {
                ...(target.data ?? {}),
                eraserStrokes: [
                  ...existingErasers,
                  { size: options.brushSize, points },
                ],
              },
            },
          });
        }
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
      } else if (tool === 'marquee' || tool === 'crop' || tool === 'region_ask') {
        const box = normalizeBox(this.startX, this.startY, endX, endY);
        if (box.width >= 2 || box.height >= 2) {
          this.ctx.onRegionSelect?.({ tool, box });
          if (tool === 'crop' && !this.ctx.onRegionSelect && box.width >= 8 && box.height >= 8) {
            this.ctx.dispatch({
              commandId: 'canvas.crop_inpaint',
              actor: 'user',
              params: { cropBox: box, resizeCanvas: true },
            });
          } else if (tool === 'marquee' && !this.ctx.onRegionSelect && this.ctx.getLayers) {
            const hit = hitTestLayers(
              this.ctx.getLayers(),
              box.x + box.width / 2,
              box.y + box.height / 2,
            );
            this.ctx.onSelectLayer?.(hit ? hit.id : null);
          }
        }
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
      this.moveState = null;
      this.bendState = null;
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
