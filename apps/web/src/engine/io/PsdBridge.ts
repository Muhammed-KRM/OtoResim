import {
  initializeCanvas,
  readPsd,
  writePsd,
  type BlendMode as PsdBlendMode,
  type Color as PsdColor,
  type Justification,
  type Layer as PsdLayer,
  type LayerEffectsInfo,
  type LayerTextData,
  type PixelData,
  type Psd,
  type WarpStyle,
} from 'ag-psd';
import {
  BLEND_MODES,
  type BezierPoint,
  type BlendMode,
  type LayerNode,
  type LayerStyle,
  type LayerTransform,
  type SceneDocument,
} from '@otoresim/shared-schema';
import { parseHexColor } from '../canvaskit/VectorPathEngine.js';

const OTORESIM_TO_PSD_BLEND: Record<BlendMode, PsdBlendMode> = {
  normal: 'normal',
  dissolve: 'dissolve',
  darken: 'darken',
  multiply: 'multiply',
  color_burn: 'color burn',
  linear_burn: 'linear burn',
  darker_color: 'darker color',
  lighten: 'lighten',
  screen: 'screen',
  color_dodge: 'color dodge',
  linear_dodge: 'linear dodge',
  lighter_color: 'lighter color',
  overlay: 'overlay',
  soft_light: 'soft light',
  hard_light: 'hard light',
  vivid_light: 'vivid light',
  linear_light: 'linear light',
  pin_light: 'pin light',
  hard_mix: 'hard mix',
  difference: 'difference',
  exclusion: 'exclusion',
  subtract: 'subtract',
  divide: 'divide',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};

const PSD_TO_OTORESIM_BLEND: Record<string, BlendMode> = Object.fromEntries(
  (Object.entries(OTORESIM_TO_PSD_BLEND) as Array<[BlendMode, PsdBlendMode]>).map(
    ([oto, psd]) => [psd, oto],
  ),
);

const OTORESIM_WARP_TO_PSD: Record<string, WarpStyle> = {
  none: 'none',
  arc: 'arc',
  arch: 'arch',
  wave: 'wave',
  flag: 'flag',
  bulge: 'bulge',
  fish: 'fish',
  perspective: 'inflate',
};

const PSD_WARP_TO_OTORESIM: Record<string, string> = {
  none: 'none',
  arc: 'arc',
  arch: 'arch',
  wave: 'wave',
  flag: 'flag',
  bulge: 'bulge',
  fish: 'fish',
  inflate: 'perspective',
};

let canvasAdapterInitialized = false;

function ensureHeadlessCanvasReady(): void {
  if (canvasAdapterInitialized) return;

  let supportsCanvas2d = false;
  const isJsdom =
    typeof navigator !== 'undefined' &&
    typeof navigator.userAgent === 'string' &&
    /jsdom/i.test(navigator.userAgent);

  if (!isJsdom && typeof document !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const probe = document.createElement('canvas');
      const ctx = probe.getContext('2d');
      if (ctx && typeof ctx.createImageData === 'function') {
        supportsCanvas2d = true;
      }
    } catch {
      supportsCanvas2d = false;
    }
  }

  if (!supportsCanvas2d) {
    initializeCanvas(
      (width: number, height: number) =>
        ({
          width: Math.max(1, width),
          height: Math.max(1, height),
          getContext: () => null,
        }) as unknown as HTMLCanvasElement,
      (width: number, height: number) => {
        const w = Math.max(1, Math.round(width));
        const h = Math.max(1, Math.round(height));
        return {
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        } as unknown as ImageData;
      },
    );
  }

  canvasAdapterInitialized = true;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0').toUpperCase();
}

function hexToPsdRgb(hex: string | undefined, fallback = '#FFFFFF'): { r: number; g: number; b: number } {
  const parsed = parseHexColor(hex) ?? parseHexColor(fallback) ?? { r: 255, g: 255, b: 255, a: 255 };
  return { r: parsed.r, g: parsed.g, b: parsed.b };
}

function psdColorToHex(color: PsdColor | undefined, fallback = '#FFFFFF'): string {
  if (!color || typeof color !== 'object') return fallback;
  if ('r' in color && 'g' in color && 'b' in color) {
    return `#${toHexByte(color.r)}${toHexByte(color.g)}${toHexByte(color.b)}`;
  }
  if ('fr' in color && 'fg' in color && 'fb' in color) {
    return `#${toHexByte(color.fr * 255)}${toHexByte(color.fg * 255)}${toHexByte(color.fb * 255)}`;
  }
  if ('k' in color) {
    const v = clampByte(color.k);
    return `#${toHexByte(v)}${toHexByte(v)}${toHexByte(v)}`;
  }
  return fallback;
}

function createSolidPixelData(
  width: number,
  height: number,
  rgba: { r: number; g: number; b: number; a: number },
): PixelData {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const buf = new Uint8ClampedArray(w * h * 4);
  const view32 = new Uint32Array(buf.buffer);
  // Little-endian RGBA packed value; fallback loop if big-endian
  const isLittleEndian = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 4;
  if (isLittleEndian) {
    const packed =
      ((clampByte(rgba.a) << 24) |
        (clampByte(rgba.b) << 16) |
        (clampByte(rgba.g) << 8) |
        clampByte(rgba.r)) >>>
      0;
    view32.fill(packed);
  } else {
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = clampByte(rgba.r);
      buf[i + 1] = clampByte(rgba.g);
      buf[i + 2] = clampByte(rgba.b);
      buf[i + 3] = clampByte(rgba.a);
    }
  }
  return { width: w, height: h, data: buf };
}

function extractLayerImageData(layer: LayerNode, doc: SceneDocument): {
  left: number;
  top: number;
  imageData: PixelData;
} {
  const data = layer.data ?? {};
  const left = Math.round(layer.transform.x);
  const top = Math.round(layer.transform.y);

  const rawImg = data.imageData as
    | { width?: unknown; height?: unknown; data?: unknown }
    | undefined;
  if (
    rawImg &&
    typeof rawImg === 'object' &&
    typeof rawImg.width === 'number' &&
    typeof rawImg.height === 'number' &&
    rawImg.width > 0 &&
    rawImg.height > 0 &&
    (rawImg.data instanceof Uint8ClampedArray ||
      rawImg.data instanceof Uint8Array ||
      Array.isArray(rawImg.data))
  ) {
    const w = Math.round(rawImg.width);
    const h = Math.round(rawImg.height);
    const pixels =
      rawImg.data instanceof Uint8ClampedArray
        ? new Uint8ClampedArray(rawImg.data)
        : new Uint8ClampedArray(rawImg.data);
    if (pixels.length >= w * h * 4) {
      return {
        left,
        top,
        imageData: {
          width: w,
          height: h,
          data: pixels.subarray(0, w * h * 4),
        },
      };
    }
  }

  let width = typeof data.width === 'number' && data.width > 0 ? Math.round(data.width) : 0;
  let height = typeof data.height === 'number' && data.height > 0 ? Math.round(data.height) : 0;

  if ((width <= 0 || height <= 0) && layer.type === 'vector') {
    const pts = (Array.isArray(data.bezierPoints)
      ? data.bezierPoints
      : Array.isArray(data.vectorPath)
        ? data.vectorPath
        : Array.isArray(data.points)
          ? data.points
          : []) as BezierPoint[];
    if (pts.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x, p.inX, p.outX);
        minY = Math.min(minY, p.y, p.inY, p.outY);
        maxX = Math.max(maxX, p.x, p.inX, p.outX);
        maxY = Math.max(maxY, p.y, p.inY, p.outY);
      }
      width = Math.max(1, Math.round(maxX - minX));
      height = Math.max(1, Math.round(maxY - minY));
    }
  }

  if ((width <= 0 || height <= 0) && layer.type === 'text') {
    const text = typeof data.text === 'string' ? data.text : layer.name;
    const fontSize = typeof data.fontSize === 'number' && data.fontSize > 0 ? data.fontSize : 48;
    width = Math.min(doc.width, Math.max(64, Math.round(text.length * fontSize * 0.6)));
    height = Math.min(doc.height, Math.max(32, Math.round(fontSize * 1.4)));
  }

  if (width <= 0) width = Math.min(doc.width, 64);
  if (height <= 0) height = Math.min(doc.height, 64);

  // Keep synthesized fallback raster bounds reasonable for headless round-trips
  width = Math.max(1, Math.min(4096, width));
  height = Math.max(1, Math.min(4096, height));

  const fillHex =
    (typeof data.fillHex === 'string' && data.fillHex) ||
    (typeof data.colorHex === 'string' && data.colorHex) ||
    '#3B82F6';
  const parsed = parseHexColor(fillHex) ?? { r: 59, g: 130, b: 246, a: 255 };

  return {
    left,
    top,
    imageData: createSolidPixelData(width, height, parsed),
  };
}

function mapLayerStylesToPsdEffects(styles: LayerStyle | undefined): LayerEffectsInfo | undefined {
  if (!styles) return undefined;
  const effects: LayerEffectsInfo = {};
  let hasAny = false;

  if (styles.dropShadow) {
    const ds = styles.dropShadow;
    const distance = Math.hypot(ds.offsetX, ds.offsetY);
    const angle = Math.round((Math.atan2(ds.offsetY, ds.offsetX) * 180) / Math.PI);
    effects.dropShadow = [
      {
        enabled: true,
        present: true,
        showInDialog: true,
        color: hexToPsdRgb(ds.color, '#000000'),
        opacity: clamp01(ds.opacity),
        size: { units: 'Pixels', value: Math.max(0, ds.blur) },
        distance: { units: 'Pixels', value: Math.max(0, distance) },
        angle,
      },
    ];
    hasAny = true;
  }

  if (styles.stroke && styles.stroke.width > 0) {
    effects.stroke = [
      {
        enabled: true,
        present: true,
        showInDialog: true,
        size: { units: 'Pixels', value: Math.max(0, styles.stroke.width) },
        position: 'outside',
        fillType: 'color',
        color: hexToPsdRgb(styles.stroke.color, '#FFFFFF'),
        opacity: 1,
      },
    ];
    hasAny = true;
  }

  if (styles.outerGlow) {
    const og = styles.outerGlow;
    effects.outerGlow = {
      enabled: true,
      present: true,
      showInDialog: true,
      color: hexToPsdRgb(og.color, '#FFFFFF'),
      size: { units: 'Pixels', value: Math.max(0, og.blur) },
      opacity: clamp01(og.strength),
    };
    hasAny = true;
  }

  return hasAny ? effects : undefined;
}

function mapPsdEffectsToLayerStyles(effects: LayerEffectsInfo | undefined): LayerStyle | undefined {
  if (!effects || effects.disabled) return undefined;
  const styles: LayerStyle = {};
  let hasAny = false;

  const firstShadow = effects.dropShadow?.find((item) => item.enabled !== false);
  if (firstShadow) {
    const distance = firstShadow.distance?.value ?? 0;
    const angleRad = ((firstShadow.angle ?? 90) * Math.PI) / 180;
    styles.dropShadow = {
      color: psdColorToHex(firstShadow.color, '#000000'),
      blur: firstShadow.size?.value ?? 0,
      offsetX: Math.round(Math.cos(angleRad) * distance * 100) / 100,
      offsetY: Math.round(Math.sin(angleRad) * distance * 100) / 100,
      opacity: typeof firstShadow.opacity === 'number' ? clamp01(firstShadow.opacity) : 0.75,
    };
    hasAny = true;
  }

  const firstStroke = effects.stroke?.find((item) => item.enabled !== false);
  if (firstStroke) {
    styles.stroke = {
      color: psdColorToHex(firstStroke.color, '#FFFFFF'),
      width: firstStroke.size?.value ?? 2,
    };
    hasAny = true;
  }

  if (effects.outerGlow && effects.outerGlow.enabled !== false) {
    styles.outerGlow = {
      color: psdColorToHex(effects.outerGlow.color, '#FFFFFF'),
      blur: effects.outerGlow.size?.value ?? 0,
      strength:
        typeof effects.outerGlow.opacity === 'number'
          ? clamp01(effects.outerGlow.opacity)
          : 0.8,
    };
    hasAny = true;
  }

  return hasAny ? styles : undefined;
}

function buildPsdTextData(layer: LayerNode): LayerTextData {
  const data = layer.data ?? {};
  const text = typeof data.text === 'string' ? data.text : layer.name;
  const fontFamily =
    typeof data.fontFamily === 'string' && data.fontFamily.trim().length > 0
      ? data.fontFamily.trim()
      : 'Montserrat';
  const fontSize =
    typeof data.fontSize === 'number' && Number.isFinite(data.fontSize) && data.fontSize > 0
      ? data.fontSize
      : 48;
  const colorHex = typeof data.colorHex === 'string' ? data.colorHex : '#FFFFFF';
  const align =
    data.align === 'center' || data.align === 'right' || data.align === 'left'
      ? (data.align as Justification)
      : 'left';

  const rad = (layer.transform.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const sx = layer.transform.scaleX || 1;
  const sy = layer.transform.scaleY || 1;

  const textData: LayerTextData = {
    text,
    transform: [
      cos * sx,
      sin * sx,
      -sin * sy,
      cos * sy,
      layer.transform.x,
      layer.transform.y,
    ],
    style: {
      font: { name: fontFamily },
      fontSize,
      fillColor: hexToPsdRgb(colorHex, '#FFFFFF'),
    },
    paragraphStyle: {
      justification: align,
    },
  };

  if (data.warp && typeof data.warp === 'object') {
    const warp = data.warp as { preset?: string; bend?: number };
    const style = OTORESIM_WARP_TO_PSD[warp.preset ?? 'none'] ?? 'none';
    textData.warp = {
      style,
      value: typeof warp.bend === 'number' && Number.isFinite(warp.bend) ? warp.bend : 0,
      perspective: 0,
      perspectiveOther: 0,
      rotate: 'horizontal',
    };
  }

  return textData;
}

function buildPsdVectorInfo(
  layer: LayerNode,
  doc: SceneDocument,
): Partial<Pick<PsdLayer, 'vectorMask' | 'vectorFill' | 'vectorStroke'>> {
  const data = layer.data ?? {};
  const points = (Array.isArray(data.bezierPoints)
    ? data.bezierPoints
    : Array.isArray(data.vectorPath)
      ? data.vectorPath
      : Array.isArray(data.points)
        ? data.points
        : []) as BezierPoint[];

  if (points.length === 0) return {};

  const closed = Boolean(data.closed ?? true);
  const fillHex = typeof data.fillHex === 'string' ? data.fillHex : '#3B82F6';
  const strokeHex =
    layer.styles?.stroke?.color ??
    (typeof data.strokeHex === 'string' ? data.strokeHex : '#FFFFFF');
  const strokeWidth =
    layer.styles?.stroke?.width ??
    (typeof data.strokeWidth === 'number' ? data.strokeWidth : 0);

  return {
    vectorMask: {
      paths: [
        {
          open: !closed,
          fillRule: 'non-zero',
          knots: points.map((pt) => ({
            linked: true,
            points: [pt.inX, pt.inY, pt.x, pt.y, pt.outX, pt.outY],
          })),
        },
      ],
    },
    vectorFill: {
      type: 'color',
      color: hexToPsdRgb(fillHex, '#3B82F6'),
    },
    vectorStroke: {
      strokeEnabled: strokeWidth > 0 && strokeHex !== 'none' && strokeHex !== 'transparent',
      fillEnabled: fillHex !== 'none' && fillHex !== 'transparent',
      lineWidth: { units: 'Pixels', value: Math.max(0, strokeWidth) },
      content: {
        type: 'color',
        color: hexToPsdRgb(strokeHex, '#FFFFFF'),
      },
    },
  };
}

/**
 * Maps an OtoResim `BlendMode` (all 27 modes) to `ag-psd`'s `BlendMode`.
 */
export function mapBlendModeToPsd(mode: BlendMode): PsdBlendMode {
  return OTORESIM_TO_PSD_BLEND[mode] ?? 'normal';
}

/**
 * Maps an `ag-psd` blend mode string back to OtoResim's `BlendMode`.
 */
export function mapPsdBlendModeToOtoResim(psdBlend: string | undefined): BlendMode {
  if (!psdBlend) return 'normal';
  const normalized = psdBlend.trim().toLowerCase();
  if (normalized === 'subtraction') return 'subtract';
  if (normalized === 'pass through') return 'normal';
  const mapped = PSD_TO_OTORESIM_BLEND[normalized];
  if (mapped) return mapped;

  const underscored = normalized.replace(/\s+/g, '_');
  if ((BLEND_MODES as readonly string[]).includes(underscored)) {
    return underscored as BlendMode;
  }
  return 'normal';
}

/**
 * Exports a `SceneDocument` to a binary Adobe Photoshop `.PSD` `Uint8Array` via `ag-psd`.
 * Uses `imageData` directly so export works identically in browser and headless Vitest/jsdom.
 */
export function exportToPsd(doc: SceneDocument): Uint8Array {
  ensureHeadlessCanvasReady();

  const width = Math.max(1, Math.round(doc.width));
  const height = Math.max(1, Math.round(doc.height));

  const children: PsdLayer[] = doc.layers.map((layer) => {
    const { left, top, imageData } = extractLayerImageData(layer, doc);
    const psdLayer: PsdLayer = {
      name: layer.name,
      opacity: clamp01(layer.opacity),
      hidden: !layer.visible,
      blendMode: mapBlendModeToPsd(layer.blendMode),
      left,
      top,
      right: left + imageData.width,
      bottom: top + imageData.height,
      imageData,
      ...(layer.locked ? { protected: { position: true } } : {}),
    };

    const effects = mapLayerStylesToPsdEffects(layer.styles);
    if (effects) {
      psdLayer.effects = effects;
    }

    if (layer.type === 'text') {
      psdLayer.text = buildPsdTextData(layer);
    } else if (layer.type === 'vector') {
      Object.assign(psdLayer, buildPsdVectorInfo(layer, doc));
    }

    return psdLayer;
  });

  const psd: Psd = {
    width,
    height,
    channels: 4,
    bitsPerChannel: 8,
    children,
    imageResources: {
      backgroundColor: hexToPsdRgb(doc.backgroundHex, '#111318'),
    },
  };

  const buffer = writePsd(psd, { generateThumbnail: false });
  return new Uint8Array(buffer);
}

function flattenPsdLayers(children: PsdLayer[] | undefined, out: PsdLayer[] = []): PsdLayer[] {
  if (!children) return out;
  for (const child of children) {
    if (child.children && child.children.length > 0) {
      flattenPsdLayers(child.children, out);
    } else {
      out.push(child);
    }
  }
  return out;
}

function extractTextTransform(psdLayer: PsdLayer): LayerTransform {
  const left = typeof psdLayer.left === 'number' && Number.isFinite(psdLayer.left) ? psdLayer.left : 0;
  const top = typeof psdLayer.top === 'number' && Number.isFinite(psdLayer.top) ? psdLayer.top : 0;

  const matrix = psdLayer.text?.transform;
  if (Array.isArray(matrix) && matrix.length >= 6) {
    const [a, b, c, d, tx, ty] = matrix;
    const scaleX = Math.hypot(a, b) || 1;
    const scaleY = Math.hypot(c, d) || 1;
    const rotationDeg = Math.round((Math.atan2(b, a) * 180) / Math.PI * 100) / 100;
    return {
      x: Number.isFinite(tx) ? tx : left,
      y: Number.isFinite(ty) ? ty : top,
      scaleX,
      scaleY,
      rotationDeg,
    };
  }

  return {
    x: left,
    y: top,
    scaleX: 1,
    scaleY: 1,
    rotationDeg: 0,
  };
}

function convertPsdLayerToOtoResim(psdLayer: PsdLayer, index: number): LayerNode {
  const id = `psd_layer_${index + 1}`;
  const name =
    typeof psdLayer.name === 'string' && psdLayer.name.trim().length > 0
      ? psdLayer.name
      : `Katman ${index + 1}`;
  const visible = !psdLayer.hidden;
  const locked = Boolean(psdLayer.protected?.all || psdLayer.protected?.position);
  const opacity = typeof psdLayer.opacity === 'number' ? clamp01(psdLayer.opacity) : 1;
  const blendMode = mapPsdBlendModeToOtoResim(psdLayer.blendMode);
  const styles = mapPsdEffectsToLayerStyles(psdLayer.effects);
  const transform = extractTextTransform(psdLayer);

  const left = typeof psdLayer.left === 'number' ? psdLayer.left : 0;
  const top = typeof psdLayer.top === 'number' ? psdLayer.top : 0;
  const right = typeof psdLayer.right === 'number' ? psdLayer.right : left;
  const bottom = typeof psdLayer.bottom === 'number' ? psdLayer.bottom : top;
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);

  if (psdLayer.text) {
    const textInfo = psdLayer.text;
    const justification = textInfo.paragraphStyle?.justification;
    const align =
      justification === 'center' || justification === 'right' || justification === 'left'
        ? justification
        : 'left';

    const data: Record<string, unknown> = {
      text: textInfo.text ?? '',
      fontFamily: textInfo.style?.font?.name ?? 'Montserrat',
      fontSize: textInfo.style?.fontSize ?? 48,
      colorHex: psdColorToHex(textInfo.style?.fillColor, '#FFFFFF'),
      align,
      width,
      height,
    };

    if (textInfo.warp) {
      data.warp = {
        preset: PSD_WARP_TO_OTORESIM[textInfo.warp.style ?? 'none'] ?? 'none',
        bend: textInfo.warp.value ?? 0,
        horizontalDistort: 0,
        verticalDistort: 0,
      };
    }

    return {
      id,
      name,
      type: 'text',
      visible,
      locked,
      opacity,
      blendMode,
      transform,
      ...(styles ? { styles } : {}),
      data,
    };
  }

  if (psdLayer.vectorMask || psdLayer.vectorFill || psdLayer.vectorStroke) {
    const firstPath = psdLayer.vectorMask?.paths?.[0];
    const bezierPoints: BezierPoint[] = firstPath
      ? firstPath.knots.map((knot) => ({
          inX: knot.points[0] ?? 0,
          inY: knot.points[1] ?? 0,
          x: knot.points[2] ?? 0,
          y: knot.points[3] ?? 0,
          outX: knot.points[4] ?? 0,
          outY: knot.points[5] ?? 0,
        }))
      : [];

    const fillHex =
      psdLayer.vectorFill && 'color' in psdLayer.vectorFill
        ? psdColorToHex(psdLayer.vectorFill.color, '#3B82F6')
        : '#3B82F6';
    const strokeContent = psdLayer.vectorStroke?.content;
    const strokeHex =
      strokeContent && 'color' in strokeContent
        ? psdColorToHex(strokeContent.color, '#FFFFFF')
        : styles?.stroke?.color ?? '#FFFFFF';
    const strokeWidth =
      psdLayer.vectorStroke?.lineWidth?.value ?? styles?.stroke?.width ?? 0;

    return {
      id,
      name,
      type: 'vector',
      visible,
      locked,
      opacity,
      blendMode,
      transform,
      ...(styles ? { styles } : {}),
      data: {
        bezierPoints,
        vectorPath: bezierPoints,
        points: bezierPoints,
        closed: firstPath ? !firstPath.open : true,
        fillHex,
        strokeHex,
        strokeWidth,
        width,
        height,
      },
    };
  }

  const data: Record<string, unknown> = {
    width: psdLayer.imageData?.width ?? width,
    height: psdLayer.imageData?.height ?? height,
    left,
    top,
    right,
    bottom,
  };

  if (psdLayer.imageData) {
    data.imageData = {
      width: psdLayer.imageData.width,
      height: psdLayer.imageData.height,
      data: new Uint8ClampedArray(psdLayer.imageData.data),
    };
  }

  return {
    id,
    name,
    type: 'raster',
    visible,
    locked,
    opacity,
    blendMode,
    transform,
    ...(styles ? { styles } : {}),
    data,
  };
}

/**
 * Imports a binary Adobe Photoshop `.PSD` buffer (`ArrayBuffer` or `Uint8Array`) into a `SceneDocument`.
 */
export function importFromPsd(buffer: ArrayBuffer | Uint8Array): SceneDocument {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 26) {
    throw new Error('Invalid PSD buffer: file too small');
  }
  if (
    bytes[0] !== 0x38 || // '8'
    bytes[1] !== 0x42 || // 'B'
    bytes[2] !== 0x50 || // 'P'
    bytes[3] !== 0x53 // 'S'
  ) {
    throw new Error('Invalid PSD header: expected "8BPS" signature');
  }

  ensureHeadlessCanvasReady();

  const psd = readPsd(bytes, {
    skipLayerImageData: false,
    skipCompositeImageData: true,
    useImageData: true,
  });

  const flattened = flattenPsdLayers(psd.children);
  const layers = flattened.map((layer, index) => convertPsdLayerToOtoResim(layer, index));

  return {
    id: 'psd_imported_scene',
    name: 'PSD İçe Aktarım',
    mode: 'free',
    width: Math.max(1, psd.width || 1920),
    height: Math.max(1, psd.height || 1080),
    version: 1,
    backgroundHex: psdColorToHex(psd.imageResources?.backgroundColor, '#111318'),
    layers,
  };
}
