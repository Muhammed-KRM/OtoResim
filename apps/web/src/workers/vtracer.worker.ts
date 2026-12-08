/**
 * Deterministic Raster-to-SVG Contour Vectorizer Worker (VTracer pipeline, Faz 5).
 *
 * Converts an RGBA raster image (e.g., sketch or badge artwork) into multi-path
 * vector SVG markup via:
 * 1. Deterministic RGB color quantization.
 * 2. 4-connected component labeling (non-recursive BFS).
 * 3. Exact directed boundary-edge contour extraction with collinear simplification.
 * 4. Strict DOMPurify SVG XSS sanitization (forbids script, foreignObject, on*, external URLs).
 */

import { sanitizeSvgMarkup } from '../engine/commands/handlers/colorPaletteCommands.js';

export interface VTracerOptions {
  colorQuantize?: number;
  maxPaths?: number;
  alphaThreshold?: number;
  minAreaPx?: number;
}

export interface TracedSvgPath {
  colorHex: string;
  d: string;
  area: number;
  bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface VTracerResult {
  svg: string;
  paths: TracedSvgPath[];
  width: number;
  height: number;
}

export interface VTracerWorkerRequest {
  id: string;
  type: 'trace_svg';
  rgba: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  options?: VTracerOptions;
}

export type VTracerWorkerResponse =
  | {
      id: string;
      type: 'trace_svg_result';
      ok: true;
      result: VTracerResult;
    }
  | {
      id: string;
      type: 'trace_svg_error';
      ok: false;
      error: string;
    };

interface Point2D {
  x: number;
  y: number;
}

interface DirectedEdge {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  used: boolean;
}

interface ComponentAccum {
  id: number;
  area: number;
  sumR: number;
  sumG: number;
  sumB: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixels: number[];
}

function assertValidInputs(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): void {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error(`Invalid raster dimensions: ${width}x${height}`);
  }
  const expectedLength = width * height * 4;
  if (!(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array)) {
    throw new Error('RGBA buffer must be a Uint8ClampedArray or Uint8Array');
  }
  if (rgba.length !== expectedLength) {
    throw new Error(
      `RGBA buffer length mismatch: expected ${expectedLength} bytes for ${width}x${height}, got ${rgba.length}`,
    );
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    clampByte(r).toString(16).padStart(2, '0') +
    clampByte(g).toString(16).padStart(2, '0') +
    clampByte(b).toString(16).padStart(2, '0')
  ).toUpperCase();
}

function simplifyClosedPolygon(points: Point2D[]): Point2D[] {
  if (points.length <= 3) {
    return points;
  }

  let current = points;
  let changed = true;
  while (changed && current.length >= 3) {
    changed = false;
    const next: Point2D[] = [];
    const n = current.length;
    for (let i = 0; i < n; i += 1) {
      const prev = current[(i - 1 + n) % n];
      const curr = current[i];
      const succ = current[(i + 1) % n];
      const dx1 = curr.x - prev.x;
      const dy1 = curr.y - prev.y;
      const dx2 = succ.x - curr.x;
      const dy2 = succ.y - curr.y;
      const cross = dx1 * dy2 - dy1 * dx2;
      if (cross === 0) {
        changed = true;
        continue;
      }
      next.push(curr);
    }
    current = next;
  }

  return current;
}

function buildContourPathData(
  component: ComponentAccum,
  labels: Int32Array,
  width: number,
  height: number,
): string {
  const compId = component.id;
  const edges: DirectedEdge[] = [];
  const stride = width + 1;
  const outgoing = new Map<number, number[]>();

  const pushEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const edgeIndex = edges.length;
    edges.push({ x0, y0, x1, y1, used: false });
    const startKey = y0 * stride + x0;
    const list = outgoing.get(startKey);
    if (list) {
      list.push(edgeIndex);
    } else {
      outgoing.set(startKey, [edgeIndex]);
    }
  };

  for (let i = 0; i < component.pixels.length; i += 1) {
    const pixelIdx = component.pixels[i];
    const y = Math.floor(pixelIdx / width);
    const x = pixelIdx - y * width;

    // Top boundary edge: left -> right
    if (y === 0 || labels[pixelIdx - width] !== compId) {
      pushEdge(x, y, x + 1, y);
    }
    // Right boundary edge: top -> bottom
    if (x === width - 1 || labels[pixelIdx + 1] !== compId) {
      pushEdge(x + 1, y, x + 1, y + 1);
    }
    // Bottom boundary edge: right -> left
    if (y === height - 1 || labels[pixelIdx + width] !== compId) {
      pushEdge(x + 1, y + 1, x, y + 1);
    }
    // Left boundary edge: bottom -> top
    if (x === 0 || labels[pixelIdx - 1] !== compId) {
      pushEdge(x, y + 1, x, y);
    }
  }

  const loopStrings: string[] = [];

  for (let i = 0; i < edges.length; i += 1) {
    const first = edges[i];
    if (first.used) {
      continue;
    }

    const polygon: Point2D[] = [];
    let currentEdge: DirectedEdge | undefined = first;
    const startX = first.x0;
    const startY = first.y0;
    let safety = edges.length + 1;

    while (currentEdge && !currentEdge.used && safety > 0) {
      safety -= 1;
      currentEdge.used = true;
      polygon.push({ x: currentEdge.x0, y: currentEdge.y0 });

      const nextX = currentEdge.x1;
      const nextY = currentEdge.y1;
      if (nextX === startX && nextY === startY) {
        break;
      }

      const candidates = outgoing.get(nextY * stride + nextX);
      let chosen: DirectedEdge | undefined;
      if (candidates && candidates.length > 0) {
        const prevDx = currentEdge.x1 - currentEdge.x0;
        const prevDy = currentEdge.y1 - currentEdge.y0;

        // Deterministic turn preference at saddle vertices (prefer right-hand turn, then straight).
        let bestScore = -Infinity;
        for (let c = 0; c < candidates.length; c += 1) {
          const cand = edges[candidates[c]];
          if (cand.used) continue;
          const dx = cand.x1 - cand.x0;
          const dy = cand.y1 - cand.y0;
          const cross = prevDx * dy - prevDy * dx;
          const dot = prevDx * dx + prevDy * dy;
          const score = cross > 0 ? 3 : dot > 0 ? 2 : 1;
          if (score > bestScore) {
            bestScore = score;
            chosen = cand;
          }
        }
      }
      currentEdge = chosen;
    }

    const simplified = simplifyClosedPolygon(polygon);
    if (simplified.length >= 3) {
      const commands = simplified.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`);
      loopStrings.push(`${commands.join(' ')} Z`);
    }
  }

  if (loopStrings.length === 0) {
    const x0 = component.minX;
    const y0 = component.minY;
    const x1 = component.maxX + 1;
    const y1 = component.maxY + 1;
    return `M${x0} ${y0} L${x1} ${y0} L${x1} ${y1} L${x0} ${y1} Z`;
  }

  return loopStrings.join(' ');
}

/**
 * Deterministically vectorizes an RGBA raster image into multi-path SVG contours,
 * sanitized through DOMPurify to prevent any XSS vectors.
 */
export function traceRasterToSvgLayers(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: VTracerOptions = {},
): VTracerResult {
  assertValidInputs(rgba, width, height);

  const levels = Math.max(2, Math.min(64, Math.round(options.colorQuantize ?? 8)));
  const maxPaths = Math.max(1, Math.min(256, Math.round(options.maxPaths ?? 32)));
  const alphaThreshold = Math.max(1, Math.min(255, Math.round(options.alphaThreshold ?? 24)));
  const minAreaPx = Math.max(1, Math.round(options.minAreaPx ?? 1));

  const totalPixels = width * height;
  const quantKeys = new Int32Array(totalPixels);
  quantKeys.fill(-1);

  const scale = (levels - 1) / 255;
  for (let i = 0, p = 0; i < totalPixels; i += 1, p += 4) {
    if (rgba[p + 3] < alphaThreshold) {
      continue;
    }
    const qr = Math.round(rgba[p] * scale);
    const qg = Math.round(rgba[p + 1] * scale);
    const qb = Math.round(rgba[p + 2] * scale);
    quantKeys[i] = (qr << 12) | (qg << 6) | qb;
  }

  const labels = new Int32Array(totalPixels);
  labels.fill(-1);
  const queue = new Int32Array(totalPixels);
  const components: ComponentAccum[] = [];

  for (let start = 0; start < totalPixels; start += 1) {
    const targetKey = quantKeys[start];
    if (targetKey === -1 || labels[start] !== -1) {
      continue;
    }

    const compId = components.length;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    labels[start] = compId;

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    const pixels: number[] = [];

    while (head < tail) {
      const idx = queue[head];
      head += 1;
      pixels.push(idx);

      const y = Math.floor(idx / width);
      const x = idx - y * width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const p = idx * 4;
      sumR += rgba[p];
      sumG += rgba[p + 1];
      sumB += rgba[p + 2];

      // 4-connected neighbors
      if (x > 0) {
        const left = idx - 1;
        if (labels[left] === -1 && quantKeys[left] === targetKey) {
          labels[left] = compId;
          queue[tail] = left;
          tail += 1;
        }
      }
      if (x + 1 < width) {
        const right = idx + 1;
        if (labels[right] === -1 && quantKeys[right] === targetKey) {
          labels[right] = compId;
          queue[tail] = right;
          tail += 1;
        }
      }
      if (y > 0) {
        const up = idx - width;
        if (labels[up] === -1 && quantKeys[up] === targetKey) {
          labels[up] = compId;
          queue[tail] = up;
          tail += 1;
        }
      }
      if (y + 1 < height) {
        const down = idx + width;
        if (labels[down] === -1 && quantKeys[down] === targetKey) {
          labels[down] = compId;
          queue[tail] = down;
          tail += 1;
        }
      }
    }

    if (pixels.length >= minAreaPx) {
      components.push({
        id: compId,
        area: pixels.length,
        sumR,
        sumG,
        sumB,
        minX,
        minY,
        maxX,
        maxY,
        pixels,
      });
    }
  }

  // Largest areas first so outer frame/background layers sit underneath smaller inner emblems.
  components.sort((a, b) => {
    if (b.area !== a.area) return b.area - a.area;
    if (a.minY !== b.minY) return a.minY - b.minY;
    return a.minX - b.minX;
  });

  const selected = components.slice(0, maxPaths);
  const paths: TracedSvgPath[] = selected.map((comp) => {
    const colorHex = rgbToHex(comp.sumR / comp.area, comp.sumG / comp.area, comp.sumB / comp.area);
    const d = buildContourPathData(comp, labels, width, height);
    return {
      colorHex,
      d,
      area: comp.area,
      bbox: {
        x: comp.minX,
        y: comp.minY,
        width: comp.maxX - comp.minX + 1,
        height: comp.maxY - comp.minY + 1,
      },
    };
  });

  const pathElements = paths
    .map((item) => `<path d="${item.d}" fill="${item.colorHex}" fill-rule="evenodd" />`)
    .join('');

  const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${pathElements}</svg>`;
  const { cleanSvg } = sanitizeSvgMarkup(rawSvg);

  return {
    svg: cleanSvg,
    paths,
    width,
    height,
  };
}

// Guarded Web Worker message loop (safe to import in Node/Vitest/main-thread modules).
declare const WorkerGlobalScope: unknown;

interface VTracerWorkerGlobalScope {
  onmessage: ((event: MessageEvent<VTracerWorkerRequest>) => void) | null;
  postMessage: (message: VTracerWorkerResponse) => void;
}

if (typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined') {
  const workerSelf = self as unknown as VTracerWorkerGlobalScope;
  workerSelf.onmessage = (event: MessageEvent<VTracerWorkerRequest>) => {
    const payload = event.data;
    if (!payload || payload.type !== 'trace_svg') {
      return;
    }

    try {
      const result = traceRasterToSvgLayers(
        payload.rgba,
        payload.width,
        payload.height,
        payload.options,
      );
      const response: VTracerWorkerResponse = {
        id: payload.id,
        type: 'trace_svg_result',
        ok: true,
        result,
      };
      workerSelf.postMessage(response);
    } catch (error: unknown) {
      const response: VTracerWorkerResponse = {
        id: payload.id,
        type: 'trace_svg_error',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
      workerSelf.postMessage(response);
    }
  };
}
