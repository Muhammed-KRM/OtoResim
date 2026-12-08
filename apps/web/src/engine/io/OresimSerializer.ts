import {
  BLEND_MODES,
  type BlendMode,
  type LayerNode,
  type LayerStyle,
  type LayerTransform,
  type LayerType,
  type SceneDocument,
  type WorkspaceMode,
} from '@otoresim/shared-schema';

export const ORESIM_FORMAT = 'otoresim-scene' as const;
export const ORESIM_SCHEMA_VERSION = 1 as const;

export interface OresimEnvelope {
  format: typeof ORESIM_FORMAT;
  schemaVersion: typeof ORESIM_SCHEMA_VERSION;
  document: SceneDocument;
}

const VALID_MODES: ReadonlySet<string> = new Set<WorkspaceMode>([
  'free',
  'thumbnail',
  'character',
  'logo',
]);

const VALID_LAYER_TYPES: ReadonlySet<string> = new Set<LayerType>([
  'raster',
  'vector',
  'text',
  'shape',
  'sketch_guide',
  'adjustment',
  'mask',
]);

const VALID_BLEND_MODES: ReadonlySet<string> = new Set<BlendMode>(BLEND_MODES);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertFiniteNumber(value: unknown, fieldPath: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid .oresim field "${fieldPath}": expected finite number`);
  }
  return value;
}

function normalizeJsonSafeValue(value: unknown): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (value instanceof Uint8Array || value instanceof Uint8ClampedArray) {
    return Array.from(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeJsonSafeValue(item));
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined && typeof v !== 'function') {
        out[k] = normalizeJsonSafeValue(v);
      }
    }
    return out;
  }
  return undefined;
}

function validateTransform(raw: unknown, layerIndex: number): LayerTransform {
  if (!isPlainRecord(raw)) {
    throw new Error(`Invalid .oresim layer[${layerIndex}].transform: expected object`);
  }
  const transform: LayerTransform = {
    x: assertFiniteNumber(raw.x, `layers[${layerIndex}].transform.x`),
    y: assertFiniteNumber(raw.y, `layers[${layerIndex}].transform.y`),
    scaleX: assertFiniteNumber(raw.scaleX, `layers[${layerIndex}].transform.scaleX`),
    scaleY: assertFiniteNumber(raw.scaleY, `layers[${layerIndex}].transform.scaleY`),
    rotationDeg: assertFiniteNumber(
      raw.rotationDeg,
      `layers[${layerIndex}].transform.rotationDeg`,
    ),
  };
  if (raw.skewXDeg !== undefined) {
    transform.skewXDeg = assertFiniteNumber(
      raw.skewXDeg,
      `layers[${layerIndex}].transform.skewXDeg`,
    );
  }
  return transform;
}

function validateStyles(raw: unknown, layerIndex: number): LayerStyle | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainRecord(raw)) {
    throw new Error(`Invalid .oresim layer[${layerIndex}].styles: expected object`);
  }

  const styles: LayerStyle = {};

  if (raw.stroke !== undefined) {
    if (!isPlainRecord(raw.stroke) || typeof raw.stroke.color !== 'string') {
      throw new Error(`Invalid .oresim layer[${layerIndex}].styles.stroke`);
    }
    styles.stroke = {
      color: raw.stroke.color,
      width: assertFiniteNumber(raw.stroke.width, `layers[${layerIndex}].styles.stroke.width`),
    };
  }

  if (raw.dropShadow !== undefined) {
    if (!isPlainRecord(raw.dropShadow) || typeof raw.dropShadow.color !== 'string') {
      throw new Error(`Invalid .oresim layer[${layerIndex}].styles.dropShadow`);
    }
    styles.dropShadow = {
      color: raw.dropShadow.color,
      blur: assertFiniteNumber(raw.dropShadow.blur, `layers[${layerIndex}].styles.dropShadow.blur`),
      offsetX: assertFiniteNumber(
        raw.dropShadow.offsetX,
        `layers[${layerIndex}].styles.dropShadow.offsetX`,
      ),
      offsetY: assertFiniteNumber(
        raw.dropShadow.offsetY,
        `layers[${layerIndex}].styles.dropShadow.offsetY`,
      ),
      opacity: assertFiniteNumber(
        raw.dropShadow.opacity,
        `layers[${layerIndex}].styles.dropShadow.opacity`,
      ),
    };
  }

  if (raw.outerGlow !== undefined) {
    if (!isPlainRecord(raw.outerGlow) || typeof raw.outerGlow.color !== 'string') {
      throw new Error(`Invalid .oresim layer[${layerIndex}].styles.outerGlow`);
    }
    styles.outerGlow = {
      color: raw.outerGlow.color,
      blur: assertFiniteNumber(raw.outerGlow.blur, `layers[${layerIndex}].styles.outerGlow.blur`),
      strength: assertFiniteNumber(
        raw.outerGlow.strength,
        `layers[${layerIndex}].styles.outerGlow.strength`,
      ),
    };
  }

  if (raw.blurPx !== undefined) {
    styles.blurPx = assertFiniteNumber(raw.blurPx, `layers[${layerIndex}].styles.blurPx`);
  }

  return styles;
}

function validateLayer(raw: unknown, index: number): LayerNode {
  if (!isPlainRecord(raw)) {
    throw new Error(`Invalid .oresim layer[${index}]: expected object`);
  }
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new Error(`Invalid .oresim layer[${index}].id: expected non-empty string`);
  }
  if (typeof raw.name !== 'string') {
    throw new Error(`Invalid .oresim layer[${index}].name: expected string`);
  }
  if (typeof raw.type !== 'string' || !VALID_LAYER_TYPES.has(raw.type)) {
    throw new Error(`Invalid .oresim layer[${index}].type: "${String(raw.type)}"`);
  }
  if (typeof raw.visible !== 'boolean') {
    throw new Error(`Invalid .oresim layer[${index}].visible: expected boolean`);
  }
  if (typeof raw.locked !== 'boolean') {
    throw new Error(`Invalid .oresim layer[${index}].locked: expected boolean`);
  }

  const opacity = assertFiniteNumber(raw.opacity, `layers[${index}].opacity`);
  if (opacity < 0 || opacity > 1) {
    throw new Error(`Invalid .oresim layer[${index}].opacity: expected value in [0, 1]`);
  }

  if (typeof raw.blendMode !== 'string' || !VALID_BLEND_MODES.has(raw.blendMode)) {
    throw new Error(`Invalid .oresim layer[${index}].blendMode: "${String(raw.blendMode)}"`);
  }

  const layer: LayerNode = {
    id: raw.id,
    name: raw.name,
    type: raw.type as LayerType,
    visible: raw.visible,
    locked: raw.locked,
    opacity,
    blendMode: raw.blendMode as BlendMode,
    transform: validateTransform(raw.transform, index),
  };

  if (raw.semanticRole !== undefined) {
    if (typeof raw.semanticRole !== 'string') {
      throw new Error(`Invalid .oresim layer[${index}].semanticRole: expected string`);
    }
    layer.semanticRole = raw.semanticRole;
  }

  if (raw.maskLayerId !== undefined) {
    if (typeof raw.maskLayerId !== 'string') {
      throw new Error(`Invalid .oresim layer[${index}].maskLayerId: expected string`);
    }
    layer.maskLayerId = raw.maskLayerId;
  }

  const styles = validateStyles(raw.styles, index);
  if (styles !== undefined) {
    layer.styles = styles;
  }

  if (raw.data !== undefined) {
    if (!isPlainRecord(raw.data)) {
      throw new Error(`Invalid .oresim layer[${index}].data: expected object`);
    }
    layer.data = normalizeJsonSafeValue(raw.data) as Record<string, unknown>;
  }

  return layer;
}

function validateSceneDocument(raw: unknown): SceneDocument {
  if (!isPlainRecord(raw)) {
    throw new Error('Invalid .oresim document: expected object');
  }
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new Error('Invalid .oresim document.id: expected non-empty string');
  }
  if (typeof raw.name !== 'string') {
    throw new Error('Invalid .oresim document.name: expected string');
  }
  if (typeof raw.mode !== 'string' || !VALID_MODES.has(raw.mode)) {
    throw new Error(`Invalid .oresim document.mode: "${String(raw.mode)}"`);
  }

  const width = assertFiniteNumber(raw.width, 'document.width');
  const height = assertFiniteNumber(raw.height, 'document.height');
  if (width <= 0 || height <= 0) {
    throw new Error('Invalid .oresim document dimensions: width and height must be > 0');
  }

  const version = assertFiniteNumber(raw.version, 'document.version');
  if (typeof raw.backgroundHex !== 'string' || raw.backgroundHex.length === 0) {
    throw new Error('Invalid .oresim document.backgroundHex: expected color string');
  }
  if (!Array.isArray(raw.layers)) {
    throw new Error('Invalid .oresim document.layers: expected array');
  }

  return {
    id: raw.id,
    name: raw.name,
    mode: raw.mode as WorkspaceMode,
    width,
    height,
    version,
    backgroundHex: raw.backgroundHex,
    layers: raw.layers.map((layer, index) => validateLayer(layer, index)),
  };
}

/**
 * Serializes a `SceneDocument` into a versioned `.oresim` JSON envelope.
 */
export function serializeOresim(doc: SceneDocument): string {
  const validatedDoc = validateSceneDocument(doc);
  const envelope: OresimEnvelope = {
    format: ORESIM_FORMAT,
    schemaVersion: ORESIM_SCHEMA_VERSION,
    document: validatedDoc,
  };
  return JSON.stringify(envelope, null, 2);
}

/**
 * Parses and validates a `.oresim` JSON string back into a `SceneDocument`.
 * Throws a descriptive `Error` on malformed JSON or invalid schema fields.
 */
export function deserializeOresim(rawJson: string): SceneDocument {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    throw new Error('Invalid .oresim input: expected non-empty JSON string');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid .oresim JSON: ${message}`);
  }

  if (!isPlainRecord(parsed)) {
    throw new Error('Invalid .oresim envelope: expected JSON object');
  }
  if (parsed.format !== ORESIM_FORMAT) {
    throw new Error(
      `Invalid .oresim format: expected "${ORESIM_FORMAT}", got "${String(parsed.format)}"`,
    );
  }
  if (parsed.schemaVersion !== ORESIM_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported .oresim schemaVersion: expected ${ORESIM_SCHEMA_VERSION}, got ${String(parsed.schemaVersion)}`,
    );
  }

  return validateSceneDocument(parsed.document);
}
