import { produce } from 'immer';
import {
  BLEND_MODES,
  WORKSPACE_MODES,
  type BlendMode,
  type CommandPayload,
  type GhostPatch,
  type LayerNode,
  type LayerStyle,
  type LayerTransform,
  type LayerType,
  type SceneDocument,
  type WorkspaceMode,
} from '@otoresim/shared-schema';

export const SKETCH_SEMANTIC_COLORS = [
  '#FF0000',
  '#0066FF',
  '#00C853',
  '#FFD600',
  '#9C27B0',
] as const;

export type SketchSemanticColor = (typeof SKETCH_SEMANTIC_COLORS)[number];
export type ShapeKind =
  | 'rect'
  | 'ellipse'
  | 'circle'
  | 'rounded_rect'
  | 'polygon'
  | 'hexagon'
  | 'triangle'
  | 'star';

const VALID_SHAPE_KINDS: readonly ShapeKind[] = [
  'rect',
  'ellipse',
  'circle',
  'rounded_rect',
  'polygon',
  'hexagon',
  'triangle',
  'star',
];

const VALID_LAYER_TYPES: readonly LayerType[] = [
  'raster',
  'vector',
  'text',
  'shape',
  'sketch_guide',
  'adjustment',
  'mask',
];

const VALID_WORKSPACE_MODES: readonly WorkspaceMode[] = WORKSPACE_MODES.map((m) => m.id);

export interface CommandHandlerResult {
  nextDoc: SceneDocument;
  mutatedLayerIds: string[];
  summary: string;
  ghostPatches: GhostPatch[];
}

export type CommandHandler<TParams extends Record<string, unknown> = Record<string, unknown>> = (
  doc: SceneDocument,
  payload: CommandPayload<TParams>,
) => CommandHandlerResult;

/**
 * Generates a collision-free deterministic layer identifier using the document version.
 */
export function buildLayerId(doc: SceneDocument, prefix: string, explicitId?: unknown): string {
  if (typeof explicitId === 'string' && explicitId.trim().length > 0) {
    const trimmed = explicitId.trim();
    if (doc.layers.some((layer) => layer.id === trimmed)) {
      throw new Error(`Layer ID already exists: ${trimmed}`);
    }
    return trimmed;
  }

  let candidate = `${prefix}-${doc.version}-${doc.layers.length + 1}`;
  let suffix = 1;
  while (doc.layers.some((layer) => layer.id === candidate)) {
    suffix += 1;
    candidate = `${prefix}-${doc.version}-${doc.layers.length + suffix}`;
  }
  return candidate;
}

/**
 * Validates and builds a normalized LayerTransform from partial input.
 */
export function normalizeTransform(raw?: Partial<LayerTransform>): LayerTransform {
  return {
    x: typeof raw?.x === 'number' && Number.isFinite(raw.x) ? raw.x : 0,
    y: typeof raw?.y === 'number' && Number.isFinite(raw.y) ? raw.y : 0,
    scaleX: typeof raw?.scaleX === 'number' && Number.isFinite(raw.scaleX) ? raw.scaleX : 1,
    scaleY: typeof raw?.scaleY === 'number' && Number.isFinite(raw.scaleY) ? raw.scaleY : 1,
    rotationDeg:
      typeof raw?.rotationDeg === 'number' && Number.isFinite(raw.rotationDeg)
        ? raw.rotationDeg
        : 0,
    ...(typeof raw?.skewXDeg === 'number' && Number.isFinite(raw.skewXDeg)
      ? { skewXDeg: raw.skewXDeg }
      : {}),
  };
}

/**
 * Validates a Photoshop-compatible blend mode.
 */
export function assertBlendMode(value: unknown): BlendMode {
  if (typeof value !== 'string' || !BLEND_MODES.includes(value as BlendMode)) {
    throw new Error(`Invalid blendMode: ${String(value)}`);
  }
  return value as BlendMode;
}

/**
 * Validates opacity in [0, 1].
 */
export function assertOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`Invalid opacity (expected 0..1): ${String(value)}`);
  }
  return value;
}

/**
 * Finds a layer index or throws a descriptive error when missing.
 */
export function findLayerIndexOrThrow(doc: SceneDocument, layerId: unknown): number {
  if (typeof layerId !== 'string' || layerId.trim().length === 0) {
    throw new Error('Missing required parameter: layerId');
  }
  const index = doc.layers.findIndex((layer) => layer.id === layerId);
  if (index === -1) {
    throw new Error(`Layer not found: ${layerId}`);
  }
  return index;
}

function assertLayerType(value: unknown): LayerType {
  if (value === undefined) return 'raster';
  if (typeof value !== 'string' || !VALID_LAYER_TYPES.includes(value as LayerType)) {
    throw new Error(`Invalid layer type: ${String(value)}`);
  }
  return value as LayerType;
}

function assertSketchColor(value: unknown): SketchSemanticColor {
  if (value === undefined) return '#FF0000';
  if (
    typeof value !== 'string' ||
    !SKETCH_SEMANTIC_COLORS.includes(value as SketchSemanticColor)
  ) {
    throw new Error(
      `Invalid sketchSemanticColor: ${String(value)}. Expected one of ${SKETCH_SEMANTIC_COLORS.join(', ')}`,
    );
  }
  return value as SketchSemanticColor;
}

function assertShapeKind(value: unknown): ShapeKind {
  if (value === undefined) return 'rect';
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (VALID_SHAPE_KINDS.includes(normalized as ShapeKind)) {
      return normalized as ShapeKind;
    }
    return 'rect';
  }
  throw new Error(`Invalid shapeKind: ${String(value)}. Expected 'rect' or 'ellipse'`);
}

/**
 * Creates a new layer (raster, shape, sketch_guide, mask, adjustment, etc.).
 */
export const handleLayerCreate: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const type = assertLayerType(params.type);
  const layerId = buildLayerId(doc, type, params.layerId ?? params.id);
  const blendMode = params.blendMode !== undefined ? assertBlendMode(params.blendMode) : 'normal';
  const opacity = params.opacity !== undefined ? assertOpacity(params.opacity) : 1;
  const visible = typeof params.visible === 'boolean' ? params.visible : true;
  const locked = typeof params.locked === 'boolean' ? params.locked : false;

  const rawData =
    params.data && typeof params.data === 'object' && !Array.isArray(params.data)
      ? { ...(params.data as Record<string, unknown>) }
      : {};

  let transformInput: Partial<LayerTransform> | undefined =
    params.transform && typeof params.transform === 'object'
      ? (params.transform as Partial<LayerTransform>)
      : undefined;

  if (typeof params.x === 'number' || typeof params.y === 'number') {
    transformInput = {
      ...transformInput,
      ...(typeof params.x === 'number' ? { x: params.x } : {}),
      ...(typeof params.y === 'number' ? { y: params.y } : {}),
    };
  }

  if (
    rawData.fillHex === undefined &&
    (params.fillHex !== undefined ||
      params.fillColor !== undefined ||
      rawData.fillColor !== undefined ||
      params.fill !== undefined ||
      rawData.fill !== undefined ||
      params.colorHex !== undefined ||
      rawData.colorHex !== undefined ||
      params.color !== undefined ||
      rawData.color !== undefined ||
      params.backgroundColor !== undefined ||
      rawData.backgroundColor !== undefined ||
      params.bgHex !== undefined ||
      rawData.bgHex !== undefined)
  ) {
    rawData.fillHex = String(
      params.fillHex ??
        params.fillColor ??
        rawData.fillColor ??
        params.fill ??
        rawData.fill ??
        params.colorHex ??
        rawData.colorHex ??
        params.color ??
        rawData.color ??
        params.backgroundColor ??
        rawData.backgroundColor ??
        params.bgHex ??
        rawData.bgHex,
    );
  }

  if (type === 'shape') {
    const shapeKind = assertShapeKind(params.shapeKind ?? params.shape ?? rawData.shapeKind ?? rawData.shape);
    const width = Number(params.width ?? rawData.width ?? 120);
    const height = Number(params.height ?? rawData.height ?? 120);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
      throw new Error('Shape layer requires positive numeric width and height');
    }
    const x = Number(params.x ?? transformInput?.x ?? 0);
    const y = Number(params.y ?? transformInput?.y ?? 0);
    transformInput = { ...transformInput, x, y };
    rawData.shapeKind = shapeKind;
    rawData.shape = shapeKind;
    rawData.width = width;
    rawData.height = height;
    rawData.fillHex = String(params.fillHex ?? params.fillColor ?? rawData.fillHex ?? '#1E1E24');
    const resolvedStroke =
      params.strokeHex ??
      params.strokeColor ??
      rawData.strokeHex ??
      rawData.strokeColor ??
      rawData.stroke;
    if (resolvedStroke !== undefined) {
      rawData.strokeHex = String(resolvedStroke);
    }
    if (params.strokeWidth !== undefined || rawData.strokeWidth !== undefined) {
      rawData.strokeWidth = Number(params.strokeWidth ?? rawData.strokeWidth ?? 2);
    }
  }

  if (type === 'sketch_guide') {
    const sketchSemanticColor = assertSketchColor(
      params.sketchSemanticColor ?? rawData.sketchSemanticColor,
    );
    const strokes = params.strokes ?? params.points ?? rawData.strokes ?? rawData.points;
    if (!Array.isArray(strokes) || strokes.length === 0) {
      throw new Error('Sketch guide layer requires non-empty stroke points');
    }
    rawData.sketchSemanticColor = sketchSemanticColor;
    rawData.strokes = strokes;
    if (params.strokeSize !== undefined) {
      rawData.strokeSize = Number(params.strokeSize);
    }
  }

  const defaultNames: Record<LayerType, string> = {
    raster: 'Yeni Katman',
    vector: 'Vektör Katmanı',
    text: 'Metin Katmanı',
    shape: rawData.shapeKind === 'ellipse' ? 'Elips Şekil' : 'Dikdörtgen Şekil',
    sketch_guide: 'Renk Eskiz Rehberi',
    adjustment: 'Ayar Katmanı',
    mask: 'Maske Katmanı',
  };

  const name =
    typeof params.name === 'string' && params.name.trim().length > 0
      ? params.name.trim()
      : `${defaultNames[type]} ${doc.layers.length + 1}`;

  const newLayer: LayerNode = {
    id: layerId,
    name,
    type,
    ...(typeof params.semanticRole === 'string' ? { semanticRole: params.semanticRole } : {}),
    visible,
    locked,
    opacity,
    blendMode,
    transform: normalizeTransform(transformInput),
    ...(params.styles && typeof params.styles === 'object'
      ? { styles: { ...(params.styles as LayerStyle) } }
      : {}),
    ...(typeof params.maskLayerId === 'string' ? { maskLayerId: params.maskLayerId } : {}),
    ...(Object.keys(rawData).length > 0 ? { data: rawData } : {}),
  };

  const insertIndex =
    typeof params.index === 'number' && Number.isInteger(params.index)
      ? Math.max(0, Math.min(doc.layers.length, params.index))
      : doc.layers.length;

  const nextDoc = produce(doc, (draft) => {
    draft.layers.splice(insertIndex, 0, newLayer);
  });

  return {
    nextDoc,
    mutatedLayerIds: [layerId],
    summary: `Katman oluşturuldu: ${name} (${type})`,
    ghostPatches: [],
  };
};

/**
 * Updates layer properties (visibility, lock, opacity, blendMode, transform, data)
 * or scene-level workspace mode / background color.
 */
export const handleLayerUpdate: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const hasWorkspaceMode = params.workspaceMode !== undefined || params.mode !== undefined;
  const hasBackgroundHex = typeof params.backgroundHex === 'string';
  const hasLayerId = typeof params.layerId === 'string' && params.layerId.trim().length > 0;

  if (!hasLayerId && !hasWorkspaceMode && !hasBackgroundHex) {
    throw new Error('layer.update requires layerId or scene-level workspaceMode/backgroundHex');
  }

  let nextMode: WorkspaceMode | undefined;
  if (hasWorkspaceMode) {
    const candidateMode = params.workspaceMode ?? params.mode;
    if (
      typeof candidateMode !== 'string' ||
      !VALID_WORKSPACE_MODES.includes(candidateMode as WorkspaceMode)
    ) {
      throw new Error(`Invalid workspaceMode: ${String(candidateMode)}`);
    }
    nextMode = candidateMode as WorkspaceMode;
  }

  let layerIndex = -1;
  let targetLayerId: string | undefined;
  if (hasLayerId) {
    layerIndex = findLayerIndexOrThrow(doc, params.layerId);
    targetLayerId = doc.layers[layerIndex]?.id;
  }

  const nextDoc = produce(doc, (draft) => {
    if (nextMode !== undefined) {
      draft.mode = nextMode;
    }
    if (hasBackgroundHex) {
      draft.backgroundHex = String(params.backgroundHex);
    }
    if (typeof params.sceneName === 'string' && params.sceneName.trim().length > 0) {
      draft.name = params.sceneName.trim();
    }

    if (layerIndex !== -1) {
      const layer = draft.layers[layerIndex];
      if (typeof params.name === 'string' && params.name.trim().length > 0) {
        layer.name = params.name.trim();
      }
      if (typeof params.visible === 'boolean') {
        layer.visible = params.visible;
      }
      if (typeof params.locked === 'boolean') {
        layer.locked = params.locked;
      }
      if (params.opacity !== undefined) {
        layer.opacity = assertOpacity(params.opacity);
      }
      if (params.blendMode !== undefined) {
        layer.blendMode = assertBlendMode(params.blendMode);
      }
      if (typeof params.semanticRole === 'string') {
        layer.semanticRole = params.semanticRole;
      }
      if (params.maskLayerId !== undefined) {
        layer.maskLayerId =
          typeof params.maskLayerId === 'string' ? params.maskLayerId : undefined;
      }
      if (params.transform && typeof params.transform === 'object') {
        const patch = params.transform as Partial<LayerTransform>;
        layer.transform = normalizeTransform({ ...layer.transform, ...patch });
      }
      if (params.data && typeof params.data === 'object' && !Array.isArray(params.data)) {
        layer.data = { ...(layer.data ?? {}), ...(params.data as Record<string, unknown>) };
      }
    }
  });

  return {
    nextDoc,
    mutatedLayerIds: targetLayerId ? [targetLayerId] : [],
    summary: targetLayerId
      ? `Katman güncellendi: ${targetLayerId}`
      : `Sahne ayarları güncellendi (${nextMode ?? doc.mode})`,
    ghostPatches: [],
  };
};

/**
 * Deletes an existing layer by layerId.
 */
export const handleLayerDelete: CommandHandler = (doc, payload) => {
  const index = findLayerIndexOrThrow(doc, payload.params.layerId);
  const removedId = doc.layers[index].id;

  const nextDoc = produce(doc, (draft) => {
    draft.layers.splice(index, 1);
    for (const layer of draft.layers) {
      if (layer.maskLayerId === removedId) {
        delete layer.maskLayerId;
      }
    }
  });

  return {
    nextDoc,
    mutatedLayerIds: [removedId],
    summary: `Katman silindi: ${removedId}`,
    ghostPatches: [],
  };
};

/**
 * Reorders layers either by explicit orderedIds array or by moving layerId to toIndex.
 */
export const handleLayerReorder: CommandHandler = (doc, payload) => {
  const params = payload.params;

  if (Array.isArray(params.orderedIds)) {
    const orderedIds = params.orderedIds.map((id) => String(id));
    if (orderedIds.length !== doc.layers.length) {
      throw new Error('orderedIds length must match existing layer count');
    }
    const byId = new Map(doc.layers.map((layer) => [layer.id, layer]));
    const reordered: LayerNode[] = [];
    const seen = new Set<string>();
    for (const id of orderedIds) {
      if (seen.has(id)) {
        throw new Error(`Duplicate layer ID in orderedIds: ${id}`);
      }
      const found = byId.get(id);
      if (!found) {
        throw new Error(`Layer not found in orderedIds: ${id}`);
      }
      seen.add(id);
      reordered.push(found);
    }

    const nextDoc = produce(doc, (draft) => {
      draft.layers = reordered;
    });

    return {
      nextDoc,
      mutatedLayerIds: orderedIds,
      summary: `Katman sırası güncellendi (${orderedIds.length} katman)`,
      ghostPatches: [],
    };
  }

  const fromIndex = findLayerIndexOrThrow(doc, params.layerId);
  const toIndex = params.toIndex;
  if (
    typeof toIndex !== 'number' ||
    !Number.isInteger(toIndex) ||
    toIndex < 0 ||
    toIndex >= doc.layers.length
  ) {
    throw new Error(`Invalid toIndex: ${String(toIndex)}`);
  }

  const movedId = doc.layers[fromIndex].id;
  const nextDoc = produce(doc, (draft) => {
    const [moved] = draft.layers.splice(fromIndex, 1);
    draft.layers.splice(toIndex, 0, moved);
  });

  return {
    nextDoc,
    mutatedLayerIds: [movedId],
    summary: `Katman taşındı: ${movedId} (${fromIndex} -> ${toIndex})`,
    ghostPatches: [],
  };
};

/**
 * Sets or merges non-destructive LayerStyle (stroke, dropShadow, outerGlow, blurPx) and blend/opacity.
 */
export const handleLayerSetStyle: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const index = findLayerIndexOrThrow(doc, params.layerId);
  const layerId = doc.layers[index].id;

  const hasStylePatch =
    params.styles !== undefined ||
    params.stroke !== undefined ||
    params.dropShadow !== undefined ||
    params.outerGlow !== undefined ||
    params.blurPx !== undefined;

  if (!hasStylePatch && params.blendMode === undefined && params.opacity === undefined) {
    throw new Error('layer.set_style requires at least one style, blendMode, or opacity update');
  }

  const nextDoc = produce(doc, (draft) => {
    const layer = draft.layers[index];
    const currentStyle: LayerStyle = { ...(layer.styles ?? {}) };
    if (params.styles && typeof params.styles === 'object') {
      Object.assign(currentStyle, params.styles as LayerStyle);
    }
    if (params.stroke !== undefined) {
      currentStyle.stroke = params.stroke as LayerStyle['stroke'];
    }
    if (params.dropShadow !== undefined) {
      currentStyle.dropShadow = params.dropShadow as LayerStyle['dropShadow'];
    }
    if (params.outerGlow !== undefined) {
      currentStyle.outerGlow = params.outerGlow as LayerStyle['outerGlow'];
    }
    if (params.blurPx !== undefined) {
      if (typeof params.blurPx !== 'number' || !Number.isFinite(params.blurPx) || params.blurPx < 0) {
        throw new Error(`Invalid blurPx: ${String(params.blurPx)}`);
      }
      currentStyle.blurPx = params.blurPx;
    }
    layer.styles = currentStyle;

    if (params.blendMode !== undefined) {
      layer.blendMode = assertBlendMode(params.blendMode);
    }
    if (params.opacity !== undefined) {
      layer.opacity = assertOpacity(params.opacity);
    }
  });

  return {
    nextDoc,
    mutatedLayerIds: [layerId],
    summary: `Katman stili güncellendi: ${layerId}`,
    ghostPatches: [],
  };
};

/**
 * Applies a 60-30-10 color harmony palette deterministically across scene and target layers.
 */
export const handleColorApply603010: CommandHandler = (doc, payload) => {
  const params = payload.params;
  if (
    typeof params.primaryHex !== 'string' ||
    typeof params.secondaryHex !== 'string' ||
    typeof params.accentHex !== 'string'
  ) {
    throw new Error('color.apply_60_30_10 requires primaryHex, secondaryHex, and accentHex');
  }

  const palette = {
    primaryHex: params.primaryHex,
    secondaryHex: params.secondaryHex,
    accentHex: params.accentHex,
  };

  const mutatedLayerIds: string[] = [];
  const nextDoc = produce(doc, (draft) => {
    if (params.applyToBackground !== false) {
      draft.backgroundHex = palette.primaryHex;
    }
    const roleMap =
      params.assignments && typeof params.assignments === 'object'
        ? (params.assignments as Record<string, 'primary' | 'secondary' | 'accent'>)
        : undefined;

    for (const layer of draft.layers) {
      const role = roleMap?.[layer.id];
      const assignedColor =
        role === 'primary'
          ? palette.primaryHex
          : role === 'secondary'
            ? palette.secondaryHex
            : role === 'accent'
              ? palette.accentHex
              : undefined;

      if (assignedColor || layer.type === 'shape' || layer.type === 'text') {
        const isBackground =
          layer.semanticRole === 'background' || layer.semanticRole === 'backdrop';
        const resolved =
          assignedColor ??
          (isBackground
            ? palette.primaryHex
            : layer.type === 'text'
              ? palette.accentHex
              : palette.secondaryHex);
        layer.data = {
          ...(layer.data ?? {}),
          palette603010: palette,
          ...(layer.type === 'text' ? { colorHex: resolved } : { fillHex: resolved }),
        };
        mutatedLayerIds.push(layer.id);
      }
    }
  });

  return {
    nextDoc,
    mutatedLayerIds,
    summary: `60-30-10 renk paleti uygulandı (${palette.primaryHex} / ${palette.secondaryHex} / ${palette.accentHex})`,
    ghostPatches: [],
  };
};

/**
 * Applies deterministic live relighting shader parameters (CIE-LAB temperature + rim light) to a layer.
 */
export const handleRelightLiveApply: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const index = findLayerIndexOrThrow(doc, params.layerId);
  const layerId = doc.layers[index].id;

  const temperature = typeof params.temperature === 'number' ? params.temperature : 0;
  const rimStrength = typeof params.rimStrength === 'number' ? params.rimStrength : 0.35;
  const lightAngleDeg = typeof params.lightAngleDeg === 'number' ? params.lightAngleDeg : 45;
  const rimColorHex = typeof params.rimColorHex === 'string' ? params.rimColorHex : '#60A5FA';

  const nextDoc = produce(doc, (draft) => {
    const layer = draft.layers[index];
    layer.data = {
      ...(layer.data ?? {}),
      relight: {
        temperature,
        rimStrength,
        lightAngleDeg,
        rimColorHex,
        shadowOpacity: typeof params.shadowOpacity === 'number' ? params.shadowOpacity : 0.4,
      },
    };
  });

  return {
    nextDoc,
    mutatedLayerIds: [layerId],
    summary: `Canlı ışık uyumu uygulandı: ${layerId}`,
    ghostPatches: [],
  };
};

/**
 * Records or applies 1.6x localized crop-inpaint operation metadata on a target layer or canvas.
 */
export const handleCanvasCropInpaint: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const cropBox = params.cropBox as
    | { x?: unknown; y?: unknown; width?: unknown; height?: unknown }
    | undefined;

  if (
    !cropBox ||
    typeof cropBox.x !== 'number' ||
    typeof cropBox.y !== 'number' ||
    typeof cropBox.width !== 'number' ||
    typeof cropBox.height !== 'number' ||
    cropBox.width <= 0 ||
    cropBox.height <= 0
  ) {
    throw new Error('canvas.crop_inpaint requires valid cropBox { x, y, width, height }');
  }

  let layerIndex = -1;
  if (params.targetLayerId !== undefined) {
    layerIndex = findLayerIndexOrThrow(doc, params.targetLayerId);
  }

  const mutatedLayerIds: string[] = [];
  const nextDoc = produce(doc, (draft) => {
    if (params.resizeCanvas === true) {
      draft.width = Math.max(16, Math.round(cropBox.width as number));
      draft.height = Math.max(16, Math.round(cropBox.height as number));
    }
    if (layerIndex !== -1) {
      const layer = draft.layers[layerIndex];
      layer.data = {
        ...(layer.data ?? {}),
        lastInpaint: {
          cropBox,
          patchedAssetKey:
            typeof params.patchedAssetKey === 'string' ? params.patchedAssetKey : undefined,
          prompt: typeof params.prompt === 'string' ? params.prompt : undefined,
        },
      };
      mutatedLayerIds.push(layer.id);
    }
  });

  return {
    nextDoc,
    mutatedLayerIds,
    summary: `Lokal kırpım/inpaint uygulandı (${cropBox.width}x${cropBox.height})`,
    ghostPatches: [],
  };
};
