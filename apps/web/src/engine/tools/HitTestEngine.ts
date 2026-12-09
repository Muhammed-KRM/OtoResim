import type { BezierPoint, LayerNode } from '@otoresim/shared-schema';
import {
  computePolygonBounds,
  hitTestBezierPoints,
  isPointInPolygon,
  sampleBezierPath,
  type Point2D,
} from '../canvaskit/VectorPathEngine.js';

export type TransformHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';

export interface LayerLocalBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TransformHandlePosition {
  id: TransformHandleId;
  localX: number;
  localY: number;
  docX: number;
  docY: number;
}

export interface TransformHandleHit {
  handle: TransformHandleId;
  localX: number;
  localY: number;
  docX: number;
  docY: number;
}

export interface BezierHandleHit {
  pointIndex: number;
  handle: 'anchor' | 'in' | 'out';
  localX: number;
  localY: number;
  docX: number;
  docY: number;
}

export interface HitTestOptions {
  /** Tolerance in document coordinates for strokes/paths/bounds (default 6). */
  tolerance?: number;
  /** Minimum alpha (0..255) considered opaque on raster pixel masks (default 8). */
  alphaThreshold?: number;
  /** Whether locked layers can be hit (default false). */
  includeLocked?: boolean;
  /** Optional external alpha sampler returning 0..255 in layer-local pixel coordinates. */
  sampleAlpha?: (layer: LayerNode, localX: number, localY: number) => number | null;
}

export interface LayerHitDetail {
  layer: LayerNode;
  index: number;
  localPoint: Point2D;
}

const EPSILON = 1e-6;
const ROTATE_HANDLE_SCREEN_OFFSET_PX = 26;

function extractBezierPoints(data: Record<string, unknown>): BezierPoint[] | null {
  const raw = data.bezierPoints ?? data.vectorPath ?? data.points;
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  return raw as BezierPoint[];
}

function extractStrokes(data: Record<string, unknown>): Array<{ x: number; y: number; pressure?: number }> | null {
  if (!Array.isArray(data.strokes) || data.strokes.length === 0) {
    return null;
  }
  return data.strokes as Array<{ x: number; y: number; pressure?: number }>;
}

function computeRegularPolygonVertices(sides: number, width: number, height: number): Point2D[] {
  const cx = width / 2;
  const cy = height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const pts: Point2D[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
    pts.push({
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  }
  return pts;
}

function distanceToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPSILON) {
    const ox = px - ax;
    const oy = py - ay;
    return ox * ox + oy * oy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const rx = px - projX;
  const ry = py - projY;
  return rx * rx + ry * ry;
}

/**
 * Converts a point from layer-local space to document space using the exact transform order
 * applied by SkiaRenderer: translate(x, y) -> rotate(rotationDeg) -> skewX(skewXDeg) -> scale(scaleX, scaleY).
 */
export function layerLocalToDoc(layer: LayerNode, localX: number, localY: number): Point2D {
  const { x, y, scaleX, scaleY, rotationDeg, skewXDeg } = layer.transform;
  const sx = localX * scaleX;
  const sy = localY * scaleY;
  const skewK = skewXDeg ? Math.tan((skewXDeg * Math.PI) / 180) : 0;
  const skewedX = sx + skewK * sy;
  const skewedY = sy;

  if (rotationDeg === 0) {
    return { x: x + skewedX, y: y + skewedY };
  }

  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: x + skewedX * cos - skewedY * sin,
    y: y + skewedX * sin + skewedY * cos,
  };
}

/**
 * Converts a point in document space into layer-local space via the inverse affine transform.
 * Returns null if the layer has a degenerate (zero) scale.
 */
export function docToLayerLocal(layer: LayerNode, docX: number, docY: number): Point2D | null {
  const { x, y, scaleX, scaleY, rotationDeg, skewXDeg } = layer.transform;
  if (Math.abs(scaleX) <= EPSILON || Math.abs(scaleY) <= EPSILON) {
    return null;
  }

  const px = docX - x;
  const py = docY - y;

  let rx = px;
  let ry = py;
  if (rotationDeg !== 0) {
    const rad = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    rx = px * cos + py * sin;
    ry = -px * sin + py * cos;
  }

  const skewK = skewXDeg ? Math.tan((skewXDeg * Math.PI) / 180) : 0;
  const unskewedX = rx - skewK * ry;
  const unskewedY = ry;

  return {
    x: unskewedX / scaleX,
    y: unskewedY / scaleY,
  };
}

/**
 * Computes the axis-aligned bounding box of a layer in its own local coordinate space,
 * matching the geometry drawn by SkiaRenderer.
 */
export function getLayerLocalBounds(layer: LayerNode): LayerLocalBounds {
  const data = layer.data ?? {};
  const bezierPoints = extractBezierPoints(data);
  if (bezierPoints) {
    const sampled = sampleBezierPath(bezierPoints, Boolean(data.closed ?? true), 8);
    const bounds = computePolygonBounds(sampled);
    return {
      x: bounds.minX,
      y: bounds.minY,
      width: Math.max(1, bounds.width),
      height: Math.max(1, bounds.height),
    };
  }

  const strokes = extractStrokes(data);
  if (strokes && typeof data.width !== 'number' && typeof data.height !== 'number') {
    const strokePad = Math.max(4, (typeof data.strokeSize === 'number' ? data.strokeSize : 8) / 2);
    const bounds = computePolygonBounds(strokes);
    return {
      x: bounds.minX - strokePad,
      y: bounds.minY - strokePad,
      width: Math.max(1, bounds.width + strokePad * 2),
      height: Math.max(1, bounds.height + strokePad * 2),
    };
  }

  const radius = typeof data.radius === 'number' ? data.radius : 0;
  if (radius > 0 && typeof data.width !== 'number' && typeof data.height !== 'number') {
    return { x: -radius, y: -radius, width: radius * 2, height: radius * 2 };
  }

  if (layer.type === 'text') {
    const fontSize = typeof data.fontSize === 'number' ? data.fontSize : 32;
    const text = typeof data.text === 'string' ? data.text : layer.name;
    const defaultWidth = text ? Math.max(40, text.length * fontSize * 0.62) : 160;
    const width =
      typeof data.width === 'number'
        ? data.width
        : typeof data.boundsWidth === 'number'
          ? data.boundsWidth
          : defaultWidth;
    const height = typeof data.height === 'number' ? data.height : fontSize * 1.25;
    return {
      x: 0,
      y: -fontSize,
      width: Math.max(1, width),
      height: Math.max(1, height),
    };
  }

  const defaultW = layer.type === 'raster' ? 256 : 160;
  const defaultH = layer.type === 'raster' ? 256 : 100;
  const width =
    typeof data.width === 'number'
      ? data.width
      : typeof data.boundsWidth === 'number'
        ? data.boundsWidth
        : defaultW;
  const height = typeof data.height === 'number' ? data.height : defaultH;
  return {
    x: 0,
    y: 0,
    width: Math.max(1, width),
    height: Math.max(1, height),
  };
}

function sampleLayerAlpha(
  layer: LayerNode,
  localX: number,
  localY: number,
  bounds: LayerLocalBounds,
  options?: HitTestOptions,
): number | null {
  if (options?.sampleAlpha) {
    const sampled = options.sampleAlpha(layer, localX, localY);
    if (sampled !== null) return sampled;
  }

  const data = layer.data ?? {};
  const alphaMask = data.alphaMask;
  const rgba = data.rgba ?? data.rgbaData ?? data.pixels;
  const maskWidth =
    typeof data.pixelWidth === 'number'
      ? data.pixelWidth
      : typeof data.width === 'number'
        ? data.width
        : Math.round(bounds.width);
  const maskHeight =
    typeof data.pixelHeight === 'number'
      ? data.pixelHeight
      : typeof data.height === 'number'
        ? data.height
        : Math.round(bounds.height);

  if (maskWidth <= 0 || maskHeight <= 0) return null;

  const px = Math.floor(((localX - bounds.x) / Math.max(1, bounds.width)) * maskWidth);
  const py = Math.floor(((localY - bounds.y) / Math.max(1, bounds.height)) * maskHeight);
  if (px < 0 || px >= maskWidth || py < 0 || py >= maskHeight) {
    return 0;
  }

  if (
    alphaMask instanceof Uint8Array ||
    alphaMask instanceof Uint8ClampedArray ||
    Array.isArray(alphaMask)
  ) {
    const idx = py * maskWidth + px;
    if (idx >= 0 && idx < alphaMask.length) {
      return Number(alphaMask[idx]);
    }
  }

  if (rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray || Array.isArray(rgba)) {
    const idx = (py * maskWidth + px) * 4 + 3;
    if (idx >= 0 && idx < rgba.length) {
      return Number(rgba[idx]);
    }
  }

  return null;
}

function hitTestStrokes(
  localX: number,
  localY: number,
  strokes: Array<{ x: number; y: number }>,
  strokeSize: number,
  tolerance: number,
): boolean {
  const radius = Math.max(2, strokeSize / 2) + tolerance;
  const radiusSq = radius * radius;
  if (strokes.length === 1) {
    const dx = localX - strokes[0].x;
    const dy = localY - strokes[0].y;
    return dx * dx + dy * dy <= radiusSq;
  }
  for (let i = 0; i < strokes.length - 1; i += 1) {
    const a = strokes[i];
    const b = strokes[i + 1];
    if (distanceToSegmentSq(localX, localY, a.x, a.y, b.x, b.y) <= radiusSq) {
      return true;
    }
  }
  return false;
}

/**
 * Hit-tests a single layer against document coordinates `(docX, docY)` using inverse-affine
 * transformation and geometry/alpha checks.
 */
export function hitTestSingleLayer(
  layer: LayerNode,
  docX: number,
  docY: number,
  options?: HitTestOptions,
): Point2D | null {
  const local = docToLayerLocal(layer, docX, docY);
  if (!local) return null;

  const data = layer.data ?? {};
  const tol = Math.max(0, options?.tolerance ?? 6);
  const alphaThreshold = options?.alphaThreshold ?? 8;

  if (layer.type === 'vector') {
    const bezierPoints = extractBezierPoints(data);
    if (bezierPoints) {
      const closed = Boolean(data.closed ?? true);
      return hitTestBezierPoints(local.x, local.y, bezierPoints, closed, tol) ? local : null;
    }
  }

  const strokes = extractStrokes(data);
  if (
    strokes &&
    (layer.type === 'sketch_guide' ||
      (layer.type === 'raster' &&
        !data.imageB64 &&
        !data.rgbaB64 &&
        !data.dataUri &&
        !data.src &&
        !data.skImage))
  ) {
    const strokeSize = typeof data.strokeSize === 'number' ? data.strokeSize : 8;
    return hitTestStrokes(local.x, local.y, strokes, strokeSize, tol) ? local : null;
  }

  const bounds = getLayerLocalBounds(layer);
  if (
    local.x < bounds.x - tol ||
    local.x > bounds.x + bounds.width + tol ||
    local.y < bounds.y - tol ||
    local.y > bounds.y + bounds.height + tol
  ) {
    return null;
  }

  if (layer.type === 'shape') {
    const shape =
      typeof data.shape === 'string'
        ? data.shape
        : typeof data.shapeKind === 'string'
          ? data.shapeKind
          : 'rect';
    if (shape === 'circle') {
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      const r =
        (typeof data.radius === 'number' ? data.radius : Math.min(bounds.width, bounds.height) / 2) +
        tol;
      const dx = local.x - cx;
      const dy = local.y - cy;
      return dx * dx + dy * dy <= r * r ? local : null;
    }
    if (shape === 'ellipse') {
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      const rx = Math.max(1, bounds.width / 2 + tol);
      const ry = Math.max(1, bounds.height / 2 + tol);
      const nx = (local.x - cx) / rx;
      const ny = (local.y - cy) / ry;
      return nx * nx + ny * ny <= 1 ? local : null;
    }
    if (shape === 'triangle' || shape === 'hexagon' || shape === 'polygon') {
      const sides = shape === 'triangle' ? 3 : 6;
      const poly = computeRegularPolygonVertices(sides, bounds.width, bounds.height).map((p) => ({
        x: p.x + bounds.x,
        y: p.y + bounds.y,
      }));
      if (isPointInPolygon(local.x, local.y, poly)) {
        return local;
      }
      for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        if (distanceToSegmentSq(local.x, local.y, a.x, a.y, b.x, b.y) <= tol * tol) {
          return local;
        }
      }
      return null;
    }
  }

  if (layer.type === 'raster') {
    const alpha = sampleLayerAlpha(layer, local.x, local.y, bounds, options);
    if (alpha !== null && alpha <= alphaThreshold) {
      return null;
    }
  }

  return local;
}

/**
 * Hit-tests layers in reverse Z-order (topmost `layers.length - 1` down to `0`),
 * skipping hidden, zero-opacity, and (by default) locked layers.
 */
export function hitTestLayersDetailed(
  layers: readonly LayerNode[],
  x: number,
  y: number,
  options?: HitTestOptions,
): LayerHitDetail | null {
  const includeLocked = options?.includeLocked ?? false;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i];
    if (!layer.visible || layer.opacity <= 0) continue;
    if (!includeLocked && layer.locked) continue;

    const localPoint = hitTestSingleLayer(layer, x, y, options);
    if (localPoint) {
      return { layer, index: i, localPoint };
    }
  }
  return null;
}

/**
 * Returns the topmost visible, unlocked layer at document coordinates `(x, y)`, or `null`.
 */
export function hitTestLayers(
  layers: readonly LayerNode[],
  x: number,
  y: number,
  options?: HitTestOptions,
): LayerNode | null {
  return hitTestLayersDetailed(layers, x, y, options)?.layer ?? null;
}

/**
 * Computes all 8 resize handles + top rotate handle positions in both local and document space.
 */
export function getTransformHandlePositions(
  layer: LayerNode,
  zoom = 1,
): TransformHandlePosition[] {
  const bounds = getLayerLocalBounds(layer);
  const left = bounds.x;
  const top = bounds.y;
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const midX = bounds.x + bounds.width / 2;
  const midY = bounds.y + bounds.height / 2;

  const safeZoom = Math.max(0.1, zoom);
  const safeScaleY = Math.max(0.1, Math.abs(layer.transform.scaleY));
  const rotateOffsetLocal = ROTATE_HANDLE_SCREEN_OFFSET_PX / (safeZoom * safeScaleY);

  const specs: Array<{ id: TransformHandleId; lx: number; ly: number }> = [
    { id: 'rotate', lx: midX, ly: top - rotateOffsetLocal },
    { id: 'nw', lx: left, ly: top },
    { id: 'n', lx: midX, ly: top },
    { id: 'ne', lx: right, ly: top },
    { id: 'e', lx: right, ly: midY },
    { id: 'se', lx: right, ly: bottom },
    { id: 's', lx: midX, ly: bottom },
    { id: 'sw', lx: left, ly: bottom },
    { id: 'w', lx: left, ly: midY },
  ];

  return specs.map((spec) => {
    const doc = layerLocalToDoc(layer, spec.lx, spec.ly);
    return {
      id: spec.id,
      localX: spec.lx,
      localY: spec.ly,
      docX: doc.x,
      docY: doc.y,
    };
  });
}

/**
 * Hit-tests the 8 resize handles and top rotate handle of a selected layer.
 */
export function hitTestTransformHandles(
  layer: LayerNode,
  x: number,
  y: number,
  options?: { zoom?: number; handleRadiusPx?: number },
): TransformHandleHit | null {
  if (!layer.visible || layer.locked) return null;
  const zoom = Math.max(0.1, options?.zoom ?? 1);
  const hitRadius = (options?.handleRadiusPx ?? 10) / zoom;
  const hitRadiusSq = hitRadius * hitRadius;

  const handles = getTransformHandlePositions(layer, zoom);
  let best: TransformHandleHit | null = null;
  let bestDistSq = Infinity;

  for (const h of handles) {
    const dx = x - h.docX;
    const dy = y - h.docY;
    const distSq = dx * dx + dy * dy;
    if (distSq <= hitRadiusSq && distSq < bestDistSq) {
      bestDistSq = distSq;
      best = {
        handle: h.id,
        localX: h.localX,
        localY: h.localY,
        docX: h.docX,
        docY: h.docY,
      };
    }
  }

  return best;
}

/**
 * Hit-tests Bezier anchor and control handles (`in`, `out`, `anchor`) of a vector layer.
 */
export function hitTestBezierHandles(
  layer: LayerNode,
  x: number,
  y: number,
  options?: { zoom?: number; handleRadiusPx?: number },
): BezierHandleHit | null {
  if (!layer.visible || layer.locked) return null;
  const points = extractBezierPoints(layer.data ?? {});
  if (!points) return null;

  const zoom = Math.max(0.1, options?.zoom ?? 1);
  const hitRadius = (options?.handleRadiusPx ?? 10) / zoom;
  const hitRadiusSq = hitRadius * hitRadius;

  let best: BezierHandleHit | null = null;
  let bestDistSq = Infinity;

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    const candidates: Array<{ handle: 'in' | 'out' | 'anchor'; lx: number; ly: number }> = [];
    if (Math.hypot(pt.inX - pt.x, pt.inY - pt.y) > 0.5) {
      candidates.push({ handle: 'in', lx: pt.inX, ly: pt.inY });
    }
    if (Math.hypot(pt.outX - pt.x, pt.outY - pt.y) > 0.5) {
      candidates.push({ handle: 'out', lx: pt.outX, ly: pt.outY });
    }
    candidates.push({ handle: 'anchor', lx: pt.x, ly: pt.y });

    for (const c of candidates) {
      const doc = layerLocalToDoc(layer, c.lx, c.ly);
      const dx = x - doc.x;
      const dy = y - doc.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= hitRadiusSq && distSq < bestDistSq) {
        bestDistSq = distSq;
        best = {
          pointIndex: i,
          handle: c.handle,
          localX: c.lx,
          localY: c.ly,
          docX: doc.x,
          docY: doc.y,
        };
      }
    }
  }

  return best;
}
