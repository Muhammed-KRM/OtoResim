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

export type TextWarpPreset =
  | 'none'
  | 'arc'
  | 'arch'
  | 'wave'
  | 'flag'
  | 'bulge'
  | 'fish'
  | 'perspective';

export interface TextWarpConfig {
  preset: TextWarpPreset;
  bend: number;
  horizontalDistort: number;
  verticalDistort: number;
  curvePoints?: BezierPoint[];
}

const VALID_WARP_PRESETS: readonly TextWarpPreset[] = [
  'none',
  'arc',
  'arch',
  'wave',
  'flag',
  'bulge',
  'fish',
  'perspective',
];

function normalizeWarpConfig(
  raw: unknown,
  fallback: TextWarpConfig = {
    preset: 'none',
    bend: 0,
    horizontalDistort: 0,
    verticalDistort: 0,
  },
): TextWarpConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  const src = raw as Record<string, unknown>;
  const preset = src.preset ?? fallback.preset;
  if (typeof preset !== 'string' || !VALID_WARP_PRESETS.includes(preset as TextWarpPreset)) {
    throw new Error(`Invalid text warp preset: ${String(preset)}`);
  }

  const bend = src.bend !== undefined ? Number(src.bend) : fallback.bend;
  const horizontalDistort =
    src.horizontalDistort !== undefined
      ? Number(src.horizontalDistort)
      : fallback.horizontalDistort;
  const verticalDistort =
    src.verticalDistort !== undefined ? Number(src.verticalDistort) : fallback.verticalDistort;

  if (!Number.isFinite(bend) || !Number.isFinite(horizontalDistort) || !Number.isFinite(verticalDistort)) {
    throw new Error('Text warp distortion parameters must be finite numbers');
  }

  return {
    preset: preset as TextWarpPreset,
    bend,
    horizontalDistort,
    verticalDistort,
    ...(Array.isArray(src.curvePoints) ? { curvePoints: src.curvePoints as BezierPoint[] } : {}),
  };
}

/**
 * Creates a non-destructive editable text layer with typography and warp metadata.
 */
export const handleTextCreate: CommandHandler = (doc, payload) => {
  const params = payload.params;
  if (typeof params.text !== 'string') {
    throw new Error('text.create requires string parameter: text');
  }

  const layerId = buildLayerId(doc, 'text', params.layerId ?? params.id);
  const blendMode = params.blendMode !== undefined ? assertBlendMode(params.blendMode) : 'normal';
  const opacity = params.opacity !== undefined ? assertOpacity(params.opacity) : 1;

  const fontFamily =
    typeof params.fontFamily === 'string' && params.fontFamily.trim().length > 0
      ? params.fontFamily.trim()
      : 'Montserrat';
  const fontSize =
    typeof params.fontSize === 'number' && Number.isFinite(params.fontSize) && params.fontSize > 0
      ? params.fontSize
      : 64;
  const fontWeight =
    typeof params.fontWeight === 'number' || typeof params.fontWeight === 'string'
      ? params.fontWeight
      : 700;
  const colorHex =
    typeof params.colorHex === 'string' && params.colorHex.trim()
      ? params.colorHex.trim()
      : typeof params.color === 'string' && params.color.trim()
        ? params.color.trim()
        : '#FFFFFF';
  const align =
    params.align === 'left' || params.align === 'center' || params.align === 'right'
      ? params.align
      : 'left';
  const boundsWidth =
    typeof params.boundsWidth === 'number' &&
    Number.isFinite(params.boundsWidth) &&
    params.boundsWidth > 0
      ? params.boundsWidth
      : undefined;

  const warp = normalizeWarpConfig(params.warp);
  const transformBase =
    params.transform && typeof params.transform === 'object'
      ? (params.transform as Partial<LayerNode['transform']>)
      : {};
  const x = typeof params.x === 'number' ? params.x : transformBase.x;
  const y = typeof params.y === 'number' ? params.y : transformBase.y;

  const name =
    typeof params.name === 'string' && params.name.trim().length > 0
      ? params.name.trim()
      : params.text.trim().slice(0, 24) || `Metin ${doc.layers.length + 1}`;

  const layer: LayerNode = {
    id: layerId,
    name,
    type: 'text',
    ...(typeof params.semanticRole === 'string' ? { semanticRole: params.semanticRole } : {}),
    visible: typeof params.visible === 'boolean' ? params.visible : true,
    locked: typeof params.locked === 'boolean' ? params.locked : false,
    opacity,
    blendMode,
    transform: normalizeTransform({ ...transformBase, x, y }),
    data: {
      text: params.text,
      fontFamily,
      fontSize,
      fontWeight,
      colorHex,
      align,
      ...(boundsWidth !== undefined ? { boundsWidth } : {}),
      warp,
      metadata: { warp },
    },
  };

  const nextDoc = produce(doc, (draft) => {
    draft.layers.push(layer);
  });

  return {
    nextDoc,
    mutatedLayerIds: [layerId],
    summary: `Metin katmanı oluşturuldu: "${params.text}"`,
    ghostPatches: [],
  };
};

/**
 * Updates text content, typography styling, and/or warp deformation on a text layer.
 */
export const handleTextWarpEdge: CommandHandler = (doc, payload) => {
  const params = payload.params;
  const index = findLayerIndexOrThrow(doc, params.layerId);
  const target = doc.layers[index];

  if (target.type !== 'text') {
    throw new Error(`Layer ${target.id} is type '${target.type}', expected 'text'`);
  }

  const existingWarp = normalizeWarpConfig(target.data?.warp);
  const warpInput =
    params.warp && typeof params.warp === 'object'
      ? params.warp
      : {
          ...(params.preset !== undefined ? { preset: params.preset } : {}),
          ...(params.bend !== undefined ? { bend: params.bend } : {}),
          ...(params.horizontalDistort !== undefined
            ? { horizontalDistort: params.horizontalDistort }
            : {}),
          ...(params.verticalDistort !== undefined
            ? { verticalDistort: params.verticalDistort }
            : {}),
          ...(params.curvePoints !== undefined ? { curvePoints: params.curvePoints } : {}),
        };

  const nextWarp = normalizeWarpConfig(warpInput, existingWarp);

  const nextDoc = produce(doc, (draft) => {
    const layer = draft.layers[index];
    const currentData = { ...(layer.data ?? {}) };

    if (typeof params.text === 'string') {
      currentData.text = params.text;
    }
    if (typeof params.fontFamily === 'string' && params.fontFamily.trim().length > 0) {
      currentData.fontFamily = params.fontFamily.trim();
    }
    if (typeof params.fontSize === 'number' && Number.isFinite(params.fontSize) && params.fontSize > 0) {
      currentData.fontSize = params.fontSize;
    }
    if (typeof params.colorHex === 'string') {
      currentData.colorHex = params.colorHex;
    }

    currentData.warp = nextWarp;
    currentData.metadata = {
      ...((currentData.metadata as Record<string, unknown> | undefined) ?? {}),
      warp: nextWarp,
    };
    layer.data = currentData;
  });

  return {
    nextDoc,
    mutatedLayerIds: [target.id],
    summary: `Metin/warp güncellendi: ${target.id} (${nextWarp.preset}, bend=${nextWarp.bend})`,
    ghostPatches: [],
  };
};
