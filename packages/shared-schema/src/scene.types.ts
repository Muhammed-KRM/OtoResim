export const BLEND_MODES = [
  'normal',
  'dissolve',
  'darken',
  'multiply',
  'color_burn',
  'linear_burn',
  'darker_color',
  'lighten',
  'screen',
  'color_dodge',
  'linear_dodge',
  'lighter_color',
  'overlay',
  'soft_light',
  'hard_light',
  'vivid_light',
  'linear_light',
  'pin_light',
  'hard_mix',
  'difference',
  'exclusion',
  'subtract',
  'divide',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const;

export type BlendMode = (typeof BLEND_MODES)[number];

export type LayerType =
  | 'raster'
  | 'vector'
  | 'text'
  | 'shape'
  | 'sketch_guide'
  | 'adjustment'
  | 'mask';

export type WorkspaceMode = 'free' | 'thumbnail' | 'character' | 'logo';

export interface LayerTransform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotationDeg: number;
  skewXDeg?: number;
}

export interface BezierPoint {
  x: number;
  y: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
}

export interface LayerStyle {
  stroke?: { color: string; width: number };
  dropShadow?: { color: string; blur: number; offsetX: number; offsetY: number; opacity: number };
  outerGlow?: { color: string; blur: number; strength: number };
  blurPx?: number;
}

export interface LayerNode {
  id: string;
  name: string;
  type: LayerType;
  semanticRole?: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  transform: LayerTransform;
  styles?: LayerStyle;
  maskLayerId?: string;
  data?: Record<string, unknown>;
}

export interface SceneDocument {
  id: string;
  name: string;
  mode: WorkspaceMode;
  width: number;
  height: number;
  version: number;
  backgroundHex: string;
  layers: LayerNode[];
}

export function createEmptySceneDocument(
  id: string,
  name: string,
  mode: WorkspaceMode = 'free',
  width = 1920,
  height = 1080,
): SceneDocument {
  return {
    id,
    name,
    mode,
    width,
    height,
    version: 1,
    backgroundHex: '#111318',
    layers: [],
  };
}
