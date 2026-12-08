import type { BezierPoint } from '@otoresim/shared-schema';

export interface Point2D {
  x: number;
  y: number;
}

export interface Bounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

const EPSILON = 1e-6;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function formatCoord(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function isStraightSegment(p0: BezierPoint, p1: BezierPoint): boolean {
  return (
    Math.abs(p0.outX - p0.x) <= EPSILON &&
    Math.abs(p0.outY - p0.y) <= EPSILON &&
    Math.abs(p1.inX - p1.x) <= EPSILON &&
    Math.abs(p1.inY - p1.y) <= EPSILON
  );
}

/**
 * Parses a CSS hex color string (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`) into 0-255 RGBA channels.
 * Returns null for empty, `'none'`, or `'transparent'` values.
 */
export function parseHexColor(hex: string | null | undefined): RgbaColor | null {
  if (!hex) return null;
  const normalized = hex.trim().toLowerCase();
  if (!normalized || normalized === 'none' || normalized === 'transparent') {
    return null;
  }
  if (!normalized.startsWith('#')) {
    return { r: 255, g: 255, b: 255, a: 255 };
  }

  const raw = normalized.slice(1);
  if (raw.length === 3 || raw.length === 4) {
    const r = parseInt(raw[0] + raw[0], 16);
    const g = parseInt(raw[1] + raw[1], 16);
    const b = parseInt(raw[2] + raw[2], 16);
    const a = raw.length === 4 ? parseInt(raw[3] + raw[3], 16) : 255;
    if ([r, g, b, a].some(Number.isNaN)) return null;
    return { r, g, b, a };
  }

  if (raw.length === 6 || raw.length === 8) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) : 255;
    if ([r, g, b, a].some(Number.isNaN)) return null;
    return { r, g, b, a };
  }

  return null;
}

/**
 * Evaluates a cubic Bezier curve at parameter `t` in [0, 1].
 */
export function evaluateCubicBezier(
  p0: Point2D,
  c1: Point2D,
  c2: Point2D,
  p1: Point2D,
  t: number,
): Point2D {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  const b0 = u2 * u;
  const b1 = 3 * u2 * t;
  const b2 = 3 * u * t2;
  const b3 = t2 * t;

  return {
    x: b0 * p0.x + b1 * c1.x + b2 * c2.x + b3 * p1.x,
    y: b0 * p0.y + b1 * c1.y + b2 * c2.y + b3 * p1.y,
  };
}

/**
 * Flattens an open or closed sequence of `BezierPoint` anchors into sampled 2D polyline points.
 */
export function sampleBezierPath(
  points: BezierPoint[],
  closed = false,
  segmentsPerSpan = 16,
): Array<{ x: number; y: number }> {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ x: points[0].x, y: points[0].y }];

  const steps = Math.max(1, Math.floor(segmentsPerSpan));
  const spanCount = closed ? points.length : points.length - 1;
  const sampled: Point2D[] = [{ x: points[0].x, y: points[0].y }];

  for (let i = 0; i < spanCount; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    const straight = isStraightSegment(p0, p1);
    const isClosingFinalStep = closed && i === spanCount - 1;
    const endStep = isClosingFinalStep ? steps - 1 : steps;

    for (let s = 1; s <= endStep; s++) {
      const t = s / steps;
      if (straight) {
        sampled.push({
          x: p0.x + (p1.x - p0.x) * t,
          y: p0.y + (p1.y - p0.y) * t,
        });
      } else {
        sampled.push(
          evaluateCubicBezier(
            p0,
            { x: p0.outX, y: p0.outY },
            { x: p1.inX, y: p1.inY },
            p1,
            t,
          ),
        );
      }
    }
  }

  return sampled;
}

/**
 * Computes the axis-aligned bounding box of a 2D point list.
 */
export function computePolygonBounds(pts: Point2D[]): Bounds2D {
  if (pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }

  let minX = pts[0].x;
  let minY = pts[0].y;
  let maxX = pts[0].x;
  let maxY = pts[0].y;

  for (let i = 1; i < pts.length; i++) {
    const { x, y } = pts[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Tests whether `(x, y)` lies inside a polygon using the even-odd ray-casting rule.
 */
export function isPointInPolygon(x: number, y: number, pts: Point2D[]): boolean {
  if (pts.length < 3) return false;

  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;

    const crossesY = (yi > y) !== (yj > y);
    if (crossesY) {
      const intersectX = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (x < intersectX) {
        inside = !inside;
      }
    }
  }

  return inside;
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
 * Hit-tests a Bezier path against `(x, y)`, checking interior fill (when closed) and stroke tolerance.
 */
export function hitTestBezierPoints(
  x: number,
  y: number,
  points: BezierPoint[],
  closed = false,
  tolerance = 6,
): boolean {
  if (points.length === 0) return false;
  const tol = Math.max(0, tolerance);
  const tolSq = tol * tol;

  if (points.length === 1) {
    const dx = x - points[0].x;
    const dy = y - points[0].y;
    return dx * dx + dy * dy <= tolSq;
  }

  const sampled = sampleBezierPath(points, closed, 24);
  if (closed && isPointInPolygon(x, y, sampled)) {
    return true;
  }

  const segCount = closed ? sampled.length : sampled.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = sampled[i];
    const b = sampled[(i + 1) % sampled.length];
    if (distanceToSegmentSq(x, y, a.x, a.y, b.x, b.y) <= tolSq) {
      return true;
    }
  }

  return false;
}

/**
 * Serializes `BezierPoint` anchors into a normalized SVG path `d` string.
 */
export function bezierPointsToSvgPath(points: BezierPoint[], closed = false): string {
  if (points.length === 0) return '';

  const cmds: string[] = [`M ${formatCoord(points[0].x)} ${formatCoord(points[0].y)}`];
  if (points.length === 1) {
    if (closed) cmds.push('Z');
    return cmds.join(' ');
  }

  const spanCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < spanCount; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    const straight = isStraightSegment(p0, p1);
    const isClosingSpan = closed && i === spanCount - 1;

    if (straight) {
      if (!isClosingSpan) {
        cmds.push(`L ${formatCoord(p1.x)} ${formatCoord(p1.y)}`);
      }
    } else {
      cmds.push(
        `C ${formatCoord(p0.outX)} ${formatCoord(p0.outY)} ${formatCoord(p1.inX)} ${formatCoord(p1.inY)} ${formatCoord(p1.x)} ${formatCoord(p1.y)}`,
      );
    }
  }

  if (closed) {
    cmds.push('Z');
  }

  return cmds.join(' ');
}

function populatePathTarget(target: any, points: BezierPoint[], closed: boolean): void {
  if (points.length === 0) return;
  target.moveTo(points[0].x, points[0].y);
  const spanCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < spanCount; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    if (isStraightSegment(p0, p1)) {
      if (!(closed && i === spanCount - 1)) {
        target.lineTo(p1.x, p1.y);
      }
    } else {
      target.cubicTo(p0.outX, p0.outY, p1.inX, p1.inY, p1.x, p1.y);
    }
  }
  if (closed) {
    target.close();
  }
}

/**
 * Builds a CanvasKit `Path` using `PathBuilder` (CanvasKit 0.42+), mutable `Path` mocks, or SVG fallback.
 */
export function buildSkiaPath(ck: any, points: BezierPoint[], closed = false): any {
  if (!ck) return null;

  if (typeof ck.PathBuilder === 'function') {
    const builder = new ck.PathBuilder();
    populatePathTarget(builder, points, closed);
    if (typeof builder.detachAndDelete === 'function') {
      return builder.detachAndDelete();
    }
    const built = builder.detach();
    builder.delete?.();
    return built;
  }

  if (typeof ck.Path === 'function') {
    const path = new ck.Path();
    if (typeof path?.moveTo === 'function') {
      populatePathTarget(path, points, closed);
      return path;
    }
    path?.delete?.();
  }

  if (typeof ck.Path?.MakeFromSVGString === 'function') {
    return ck.Path.MakeFromSVGString(bezierPointsToSvgPath(points, closed));
  }

  return null;
}

function blendPixelOver(
  buf: Uint8ClampedArray,
  offset: number,
  color: RgbaColor,
  coverage: number,
): void {
  const srcA = (color.a / 255) * Math.max(0, Math.min(1, coverage));
  if (srcA <= 0) return;

  const dstR = buf[offset];
  const dstG = buf[offset + 1];
  const dstB = buf[offset + 2];
  const dstA = buf[offset + 3] / 255;

  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;

  buf[offset] = clampByte((color.r * srcA + dstR * dstA * (1 - srcA)) / outA);
  buf[offset + 1] = clampByte((color.g * srcA + dstG * dstA * (1 - srcA)) / outA);
  buf[offset + 2] = clampByte((color.b * srcA + dstB * dstA * (1 - srcA)) / outA);
  buf[offset + 3] = clampByte(outA * 255);
}

/**
 * Pure CPU scanline + stroke rasterizer producing an RGBA `Uint8ClampedArray` for jsdom/headless validation.
 */
export function rasterizeVectorToImageData(
  width: number,
  height: number,
  points: BezierPoint[],
  closed = true,
  fillHex: string | null = '#2563EB',
  strokeHex: string | null = null,
  strokeWidth = 1,
): Uint8ClampedArray {
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (w <= 0 || h <= 0) return new Uint8ClampedArray(0);

  const buffer = new Uint8ClampedArray(w * h * 4);
  const poly = sampleBezierPath(points, closed, 24);
  if (poly.length === 0) return buffer;

  const fillColor = parseHexColor(fillHex);
  const strokeColor = parseHexColor(strokeHex);

  if (closed && fillColor && fillColor.a > 0 && poly.length >= 3) {
    const bounds = computePolygonBounds(poly);
    const minRow = Math.max(0, Math.floor(bounds.minY));
    const maxRow = Math.min(h - 1, Math.ceil(bounds.maxY));
    const intersections: number[] = [];

    for (let py = minRow; py <= maxRow; py++) {
      const sy = py + 0.5;
      intersections.length = 0;

      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const yi = poly[i].y;
        const yj = poly[j].y;
        if ((yi > sy) !== (yj > sy)) {
          const xi = poly[i].x;
          const xj = poly[j].x;
          intersections.push(((xj - xi) * (sy - yi)) / (yj - yi) + xi);
        }
      }

      intersections.sort((a, b) => a - b);
      for (let k = 0; k + 1 < intersections.length; k += 2) {
        const xStart = Math.max(0, Math.ceil(intersections[k] - 0.5));
        const xEnd = Math.min(w - 1, Math.floor(intersections[k + 1] - 0.5));
        for (let px = xStart; px <= xEnd; px++) {
          blendPixelOver(buffer, (py * w + px) * 4, fillColor, 1);
        }
      }
    }
  }

  if (strokeColor && strokeColor.a > 0 && strokeWidth > 0 && poly.length >= 2) {
    const halfStroke = Math.max(0.5, strokeWidth / 2);
    const outerRadius = halfStroke + 0.5;
    const segCount = closed ? poly.length : poly.length - 1;

    for (let i = 0; i < segCount; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const minX = Math.max(0, Math.floor(Math.min(a.x, b.x) - outerRadius));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + outerRadius));
      const minY = Math.max(0, Math.floor(Math.min(a.y, b.y) - outerRadius));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + outerRadius));

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const dist = Math.sqrt(distanceToSegmentSq(px + 0.5, py + 0.5, a.x, a.y, b.x, b.y));
          if (dist <= halfStroke) {
            blendPixelOver(buffer, (py * w + px) * 4, strokeColor, 1);
          } else if (dist < outerRadius) {
            const coverage = outerRadius - dist;
            blendPixelOver(buffer, (py * w + px) * 4, strokeColor, coverage);
          }
        }
      }
    }
  }

  return buffer;
}
