import DOMPurify from 'dompurify';
import { produce } from 'immer';
import type { BezierPoint, LayerNode } from '@otoresim/shared-schema';
import {
  assertBlendMode,
  assertOpacity,
  buildLayerId,
  findLayerIndexOrThrow,
  normalizeTransform,
  type CommandHandler,
} from './layerCommands.js';

export type BooleanPathOp = 'unite' | 'subtract' | 'intersect' | 'exclude';
const VALID_BOOLEAN_OPS: readonly BooleanPathOp[] = ['unite', 'subtract', 'intersect', 'exclude'];

function validateBezierPoints(raw: unknown): BezierPoint[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Vector path requires a non-empty BezierPoint[] array');
  }
  return raw.map((pt, idx) => {
    if (!pt || typeof pt !== 'object') {
      throw new Error(`Invalid BezierPoint at index ${idx}`);
    }
    const candidate = pt as Record<string, unknown>;
    const x = Number(candidate.x);
    const y = Number(candidate.y);
    const inX = candidate.inX !== undefined ? Number(candidate.inX) : x;
    const inY = candidate.inY !== undefined ? Number(candidate.inY) : y;
    const outX = candidate.outX !== undefined ? Number(candidate.outX) : x;
    const outY = candidate.outY !== undefined ? Number(candidate.outY) : y;

    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(inX) ||
      !Number.isFinite(inY) ||
      !Number.isFinite(outX) ||
      !Number.isFinite(outY)
    ) {
      throw new Error(`BezierPoint coordinates must be finite numbers at index ${idx}`);
    }

    return { x, y, inX, inY, outX, outY };
  });
}

function sanitizeSvgMarkup(rawSvg: string): string {
  const sanitized = DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject'],
  });
  return sanitized.trim();
}

/**
 * Creates a new vector layer with BezierPoint[] geometry and stroke/fill styling.
 */
export const handlePathCreateBezier: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const points = validateBezierPoints(params.points ?? params.vectorPath);
  const layerId = buildLayerId(doc, 'vector', params.layerId ?? params.id);
  const closed = Boolean(params.closed);
  const blendMode = params.blendMode !== undefined ? assertBlendMode(params.blendMode) : 'normal';
  const opacity = params.opacity !== undefined ? assertOpacity(params.opacity) : 1;

  const fillHex = typeof params.fillHex === 'string' ? params.fillHex : 'transparent';
  const strokeHex = typeof params.strokeHex === 'string' ? params.strokeHex : '#FFFFFF';
  const strokeWidth =
    typeof params.strokeWidth === 'number' && Number.isFinite(params.strokeWidth)
      ? Math.max(0, params.strokeWidth)
      : 2;

  const svgMarkup =
    typeof params.svgMarkup === 'string' ? sanitizeSvgMarkup(params.svgMarkup) : undefined;

  const name =
    typeof params.name === 'string' && params.name.trim().length > 0
      ? params.name.trim()
      : `Vektör Yol ${doc.layers.length + 1}`;

  const layer: LayerNode = {
    id: layerId,
    name,
    type: 'vector',
    ...(typeof params.semanticRole === 'string' ? { semanticRole: params.semanticRole } : {}),
    visible: typeof params.visible === 'boolean' ? params.visible : true,
    locked: typeof params.locked === 'boolean' ? params.locked : false,
    opacity,
    blendMode,
    transform: normalizeTransform(
      params.transform && typeof params.transform === 'object'
        ? (params.transform as Partial<LayerNode['transform']>)
        : undefined,
    ),
    styles: {
      stroke: { color: strokeHex, width: strokeWidth },
    },
    data: {
      vectorPath: points,
      points,
      closed,
      fillHex,
      strokeHex,
      strokeWidth,
      ...(svgMarkup ? { svgMarkup } : {}),
    },
  };

  const nextDoc = produce(doc, (draft) => {
    draft.layers.push(layer);
  });

  return {
    nextDoc,
    mutatedLayerIds: [layerId],
    summary: `Bezier vektör yolu oluşturuldu: ${name} (${points.length} düğüm)`,
    ghostPatches: [],
  };
};

/**
 * Updates or bends Bezier points on an existing vector layer.
 */
export const handlePathBendSegment: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const index = findLayerIndexOrThrow(doc, params.layerId);
  const target = doc.layers[index];

  if (target.type !== 'vector') {
    throw new Error(`Layer ${target.id} is type '${target.type}', expected 'vector'`);
  }

  let nextPoints: BezierPoint[];

  if (params.points !== undefined || params.vectorPath !== undefined) {
    nextPoints = validateBezierPoints(params.points ?? params.vectorPath);
  } else {
    const existingRaw = target.data?.vectorPath ?? target.data?.points;
    const existingPoints = validateBezierPoints(existingRaw);
    const pointIndex = params.pointIndex;
    if (
      typeof pointIndex !== 'number' ||
      !Number.isInteger(pointIndex) ||
      pointIndex < 0 ||
      pointIndex >= existingPoints.length
    ) {
      throw new Error(`Invalid pointIndex: ${String(pointIndex)}`);
    }

    const dx = Number(params.dx ?? 0);
    const dy = Number(params.dy ?? 0);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      throw new Error('Bend delta dx/dy must be finite numbers');
    }

    const handle =
      params.handle === 'in' || params.handle === 'out' || params.handle === 'anchor'
        ? params.handle
        : 'anchor';

    nextPoints = existingPoints.map((pt, idx) => {
      if (idx !== pointIndex) return { ...pt };
      if (handle === 'in') {
        return { ...pt, inX: pt.inX + dx, inY: pt.inY + dy };
      }
      if (handle === 'out') {
        return { ...pt, outX: pt.outX + dx, outY: pt.outY + dy };
      }
      return {
        x: pt.x + dx,
        y: pt.y + dy,
        inX: pt.inX + dx,
        inY: pt.inY + dy,
        outX: pt.outX + dx,
        outY: pt.outY + dy,
      };
    });
  }

  const nextDoc = produce(doc, (draft) => {
    const layer = draft.layers[index];
    layer.data = {
      ...(layer.data ?? {}),
      vectorPath: nextPoints,
      points: nextPoints,
      ...(typeof params.closed === 'boolean' ? { closed: params.closed } : {}),
      ...(typeof params.fillHex === 'string' ? { fillHex: params.fillHex } : {}),
      ...(typeof params.strokeHex === 'string' ? { strokeHex: params.strokeHex } : {}),
      ...(typeof params.strokeWidth === 'number' ? { strokeWidth: params.strokeWidth } : {}),
    };
  });

  return {
    nextDoc,
    mutatedLayerIds: [target.id],
    summary: `Bezier noktaları güncellendi: ${target.id}`,
    ghostPatches: [],
  };
};

/**
 * Records/applies a deterministic Boolean vector operation between two layers.
 */
export const handlePathBooleanOp: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const targetIndex = findLayerIndexOrThrow(doc, params.targetLayerId);
  const sourceIndex = findLayerIndexOrThrow(doc, params.sourceLayerId);

  const op = params.op;
  if (typeof op !== 'string' || !VALID_BOOLEAN_OPS.includes(op as BooleanPathOp)) {
    throw new Error(`Invalid boolean op: ${String(op)}. Expected unite/subtract/intersect/exclude`);
  }

  const targetLayer = doc.layers[targetIndex];
  const sourceLayer = doc.layers[sourceIndex];
  const sanitizedSvgPath =
    typeof params.resultSvgPath === 'string'
      ? sanitizeSvgMarkup(params.resultSvgPath)
      : undefined;
  const resultPoints =
    params.resultPoints !== undefined ? validateBezierPoints(params.resultPoints) : undefined;

  const nextDoc = produce(doc, (draft) => {
    const target = draft.layers[targetIndex];
    const history = Array.isArray(target.data?.booleanOps)
      ? [...(target.data.booleanOps as unknown[])]
      : [];
    history.push({ op, sourceLayerId: sourceLayer.id });

    target.data = {
      ...(target.data ?? {}),
      booleanOps: history,
      ...(sanitizedSvgPath ? { svgPath: sanitizedSvgPath } : {}),
      ...(resultPoints ? { vectorPath: resultPoints, points: resultPoints } : {}),
    };

    if (params.removeSource === true && sourceIndex !== targetIndex) {
      const idxToRemove = draft.layers.findIndex((l) => l.id === sourceLayer.id);
      if (idxToRemove !== -1) {
        draft.layers.splice(idxToRemove, 1);
      }
    }
  });

  return {
    nextDoc,
    mutatedLayerIds: [targetLayer.id],
    summary: `Boolean ${op} uygulandı: ${targetLayer.id} <- ${sourceLayer.id}`,
    ghostPatches: [],
  };
};
