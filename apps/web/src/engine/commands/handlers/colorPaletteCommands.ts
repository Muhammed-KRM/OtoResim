import DOMPurify from 'dompurify';
import { produce } from 'immer';
import type { SceneDocument } from '@otoresim/shared-schema';

export type ColorHarmonyScheme =
  | 'complementary'
  | 'analogous'
  | 'triadic'
  | 'split_complementary';

export interface Palette603010 {
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
}

export interface ApplyPalette603010Options {
  applyToBackground?: boolean;
  assignments?: Record<string, 'primary' | 'secondary' | 'accent'>;
}

export interface SanitizeSvgResult {
  cleanSvg: string;
  strippedDangerousContent: boolean;
  removedPatterns: string[];
}

export const SVG_SAFE_ALLOWED_TAGS: readonly string[] = [
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'polygon',
  'polyline',
  'line',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'text',
  'tspan',
  'clipPath',
  'mask',
  'filter',
  'feGaussianBlur',
  'feDropShadow',
  'feOffset',
  'feBlend',
  'feMerge',
  'feMergeNode',
  'title',
  'desc',
];

export const SVG_FORBIDDEN_TAGS: readonly string[] = [
  'script',
  'iframe',
  'object',
  'embed',
  'foreignObject',
  'foreignobject',
  'applet',
  'form',
  'input',
  'button',
  'textarea',
  'audio',
  'video',
  'link',
  'meta',
  'base',
  'style',
];

export const SVG_SAFE_ALLOWED_ATTR: readonly string[] = [
  'xmlns',
  'viewBox',
  'width',
  'height',
  'id',
  'class',
  'd',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'transform',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'points',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'filter',
  'clip-path',
  'mask',
  'stdDeviation',
  'dx',
  'dy',
  'flood-color',
  'flood-opacity',
  'in',
  'in2',
  'mode',
  'result',
  'role',
  'aria-label',
  'data-role',
  'data-layer-role',
];

const DANGEROUS_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp }> = [
  { name: 'script_tag', regex: /<\s*script\b/i },
  { name: 'iframe_tag', regex: /<\s*iframe\b/i },
  { name: 'foreignObject_tag', regex: /<\s*foreignobject\b/i },
  { name: 'object_or_embed_tag', regex: /<\s*(?:object|embed|applet)\b/i },
  { name: 'event_handler_attr', regex: /\son[a-z]+\s*=/i },
  { name: 'javascript_uri', regex: /javascript\s*:/i },
  { name: 'vbscript_uri', regex: /vbscript\s*:/i },
  { name: 'data_uri', regex: /data\s*:\s*(?:text\/html|image\/svg\+xml|application\/)/i },
  {
    name: 'external_url_ref',
    regex: /(?:href|xlink:href|src)\s*=\s*["']\s*(?:https?:|\/\/)/i,
  },
  {
    name: 'external_css_url',
    regex: /url\(\s*["']?\s*(?:https?:|\/\/|javascript:|data:)/i,
  },
];

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function normalizeHexColor(value: string, label: string): string {
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) {
    throw new Error(`Invalid ${label} hex color: ${value}`);
  }
  if (trimmed.length === 4) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return trimmed.toUpperCase();
}

function stripDangerousFallback(markup: string): string {
  let clean = markup;

  // Strip forbidden paired elements together with their inner contents.
  const pairedForbidden = [
    'script',
    'iframe',
    'foreignObject',
    'object',
    'embed',
    'applet',
    'style',
  ];
  for (const tag of pairedForbidden) {
    const pairedRe = new RegExp(`<\\s*${tag}\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*${tag}\\s*>`, 'gi');
    const selfClosingRe = new RegExp(`<\\s*${tag}\\b[^>]*\\/?>`, 'gi');
    clean = clean.replace(pairedRe, '').replace(selfClosingRe, '');
  }

  // Strip inline event handler attributes (onload, onerror, onclick, ...).
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip href/xlink:href/src attributes that point to scripts or external URLs.
  clean = clean.replace(
    /\s+(?:xlink:)?(?:href|src)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    '',
  );

  // Strip external or script url(...) references inside presentation attributes.
  clean = clean.replace(
    /\s+[a-z-]+\s*=\s*["'][^"']*url\(\s*["']?\s*(?:https?:|\/\/|javascript:|data:)[^)]*\)[^"']*["']/gi,
    '',
  );

  // Strip any remaining javascript:/vbscript: attribute values.
  clean = clean.replace(
    /\s+[a-z-]+\s*=\s*(?:"[^"]*(?:javascript|vbscript)\s*:[^"]*"|'[^']*(?:javascript|vbscript)\s*:[^']*')/gi,
    '',
  );

  return clean.trim();
}

function stripUnsafeUrlAttributesFromSvg(svg: string): string {
  // Ensures even allowed presentation attributes (fill, stroke, filter, clip-path, mask)
  // never contain external URLs or javascript: schemes, only local #id references.
  return svg
    .replace(
      /\s+(?:fill|stroke|filter|clip-path|mask)\s*=\s*["']\s*url\(\s*["']?(?!#)[^)]*\)[^"']*["']/gi,
      '',
    )
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .trim();
}

/**
 * Sanitizes raw SVG markup against XSS attacks (T25).
 *
 * Uses DOMPurify with a strict SVG-safe allowlist (forbidding `<script>`, `<iframe>`,
 * `<foreignObject>`, `on*` event attributes, `javascript:` URIs, and external URLs)
 * and pairs it with a deterministic fallback for DOM-less Web Worker runtimes.
 */
export function sanitizeSvgMarkup(rawSvg: string): SanitizeSvgResult {
  if (typeof rawSvg !== 'string') {
    return {
      cleanSvg: '',
      strippedDangerousContent: false,
      removedPatterns: [],
    };
  }

  const trimmedInput = rawSvg.trim();
  if (trimmedInput.length === 0) {
    return {
      cleanSvg: '',
      strippedDangerousContent: false,
      removedPatterns: [],
    };
  }

  const removedPatterns: string[] = [];
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.regex.test(trimmedInput)) {
      removedPatterns.push(pattern.name);
    }
  }

  // Pre-strip forbidden containers so DOMPurify never leaks inner script/foreignObject text.
  const preCleaned = trimmedInput
    .replace(/<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\s*iframe\b[^>]*>[\s\S]*?<\s*\/\s*iframe\s*>/gi, '')
    .replace(/<\s*foreignobject\b[^>]*>[\s\S]*?<\s*\/\s*foreignobject\s*>/gi, '');

  let sanitized: string;
  if (typeof DOMPurify?.sanitize === 'function' && DOMPurify.isSupported) {
    sanitized = DOMPurify.sanitize(preCleaned, {
      ALLOWED_TAGS: [...SVG_SAFE_ALLOWED_TAGS],
      ALLOWED_ATTR: [...SVG_SAFE_ALLOWED_ATTR],
      FORBID_TAGS: [...SVG_FORBIDDEN_TAGS],
      FORBID_ATTR: [
        'onload',
        'onerror',
        'onclick',
        'onmouseover',
        'onfocus',
        'onblur',
        'href',
        'xlink:href',
        'src',
        'style',
      ],
      KEEP_CONTENT: false,
    });
    sanitized = stripUnsafeUrlAttributesFromSvg(sanitized);
  } else {
    sanitized = stripUnsafeUrlAttributesFromSvg(stripDangerousFallback(preCleaned));
  }

  const cleanSvg = sanitized.trim();
  const strippedDangerousContent = removedPatterns.length > 0;

  return {
    cleanSvg,
    strippedDangerousContent,
    removedPatterns,
  };
}

function hexToHsl(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex, 'primaryHex');
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;
  if (delta !== 0) {
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    switch (max) {
      case r:
        h = ((g - b) / delta + (g < b ? 6 : 0)) * 60;
        break;
      case g:
        h = ((b - r) / delta + 2) * 60;
        break;
      default:
        h = ((r - g) / delta + 4) * 60;
        break;
    }
  }

  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const light = Math.max(0, Math.min(1, l));

  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hue < 60) {
    [r1, g1, b1] = [c, x, 0];
  } else if (hue < 120) {
    [r1, g1, b1] = [x, c, 0];
  } else if (hue < 180) {
    [r1, g1, b1] = [0, c, x];
  } else if (hue < 240) {
    [r1, g1, b1] = [0, x, c];
  } else if (hue < 300) {
    [r1, g1, b1] = [x, 0, c];
  } else {
    [r1, g1, b1] = [c, 0, x];
  }

  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();

  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

/**
 * Computes a deterministic 60-30-10 color harmony palette from a primary hex color.
 */
export function derivePalette603010(
  primaryHex: string,
  scheme: ColorHarmonyScheme = 'complementary',
): Palette603010 {
  const primary = normalizeHexColor(primaryHex, 'primaryHex');
  const [h, s, l] = hexToHsl(primary);
  const effectiveSat = s < 0.12 ? 0.55 : s;
  const secondaryLight = Math.max(0.22, Math.min(0.72, l < 0.35 ? l + 0.24 : l - 0.12));
  const accentLight = Math.max(0.45, Math.min(0.75, l < 0.5 ? 0.62 : 0.48));

  switch (scheme) {
    case 'analogous':
      return {
        primaryHex: primary,
        secondaryHex: hslToHex(h + 30, effectiveSat, secondaryLight),
        accentHex: hslToHex(h - 30, Math.min(1, effectiveSat + 0.12), accentLight),
      };
    case 'triadic':
      return {
        primaryHex: primary,
        secondaryHex: hslToHex(h + 120, effectiveSat, secondaryLight),
        accentHex: hslToHex(h + 240, Math.min(1, effectiveSat + 0.1), accentLight),
      };
    case 'split_complementary':
      return {
        primaryHex: primary,
        secondaryHex: hslToHex(h + 150, effectiveSat, secondaryLight),
        accentHex: hslToHex(h + 210, Math.min(1, effectiveSat + 0.1), accentLight),
      };
    case 'complementary':
    default:
      return {
        primaryHex: primary,
        secondaryHex: hslToHex(h + 180, effectiveSat, secondaryLight),
        accentHex: hslToHex(h + 180, Math.min(1, effectiveSat + 0.18), accentLight),
      };
  }
}

function resolveRoleColor(
  role: string | undefined,
  layerType: string,
  palette: Palette603010,
  explicit?: 'primary' | 'secondary' | 'accent',
): { slot: 'primary' | 'secondary' | 'accent'; hex: string } | null {
  if (explicit === 'primary') return { slot: 'primary', hex: palette.primaryHex };
  if (explicit === 'secondary') return { slot: 'secondary', hex: palette.secondaryHex };
  if (explicit === 'accent') return { slot: 'accent', hex: palette.accentHex };

  if (role === 'outer_frame' || role === 'ai_background') {
    return { slot: 'primary', hex: palette.primaryHex };
  }
  if (role === 'main_symbol' || role === 'shape_banner') {
    return { slot: 'secondary', hex: palette.secondaryHex };
  }
  if (
    role === 'effect_glow' ||
    role === 'typography' ||
    role === 'text_headline_accent' ||
    role === 'text_badge'
  ) {
    return { slot: 'accent', hex: palette.accentHex };
  }

  if (layerType === 'text') {
    return { slot: 'accent', hex: palette.accentHex };
  }
  if (layerType === 'vector' || layerType === 'shape') {
    return { slot: 'secondary', hex: palette.secondaryHex };
  }

  return null;
}

/**
 * Applies a 60-30-10 color harmony palette immutably across a SceneDocument using immer.
 */
export function applyPalette603010ToScene(
  doc: SceneDocument,
  palette: Palette603010,
  options: ApplyPalette603010Options = {},
): SceneDocument {
  const normalizedPalette: Palette603010 = {
    primaryHex: normalizeHexColor(palette.primaryHex, 'primaryHex'),
    secondaryHex: normalizeHexColor(palette.secondaryHex, 'secondaryHex'),
    accentHex: normalizeHexColor(palette.accentHex, 'accentHex'),
  };

  return produce(doc, (draft) => {
    if (options.applyToBackground !== false) {
      draft.backgroundHex = normalizedPalette.primaryHex;
    }

    for (const layer of draft.layers) {
      const resolved = resolveRoleColor(
        layer.semanticRole,
        layer.type,
        normalizedPalette,
        options.assignments?.[layer.id],
      );
      if (!resolved) {
        continue;
      }

      const nextData: Record<string, unknown> = {
        ...(layer.data ?? {}),
        palette603010: {
          ...normalizedPalette,
          assignedSlot: resolved.slot,
          ratios: { primary: 0.6, secondary: 0.3, accent: 0.1 },
        },
      };

      if (layer.type === 'text' || layer.semanticRole === 'typography') {
        nextData.colorHex = resolved.hex;
        nextData.fillHex = resolved.hex;
      } else {
        nextData.fillHex = resolved.hex;
      }

      if (layer.semanticRole === 'outer_frame') {
        nextData.strokeHex = normalizedPalette.secondaryHex;
        layer.styles = {
          ...(layer.styles ?? {}),
          stroke: {
            color: normalizedPalette.secondaryHex,
            width: layer.styles?.stroke?.width ?? 4,
          },
        };
      } else if (layer.semanticRole === 'effect_glow') {
        nextData.strokeHex = normalizedPalette.accentHex;
        layer.styles = {
          ...(layer.styles ?? {}),
          outerGlow: {
            color: normalizedPalette.accentHex,
            blur: layer.styles?.outerGlow?.blur ?? 18,
            strength: layer.styles?.outerGlow?.strength ?? 0.65,
          },
        };
      }

      if (typeof nextData.svgMarkup === 'string') {
        const { cleanSvg } = sanitizeSvgMarkup(nextData.svgMarkup);
        nextData.svgMarkup = cleanSvg;
      }

      layer.data = nextData;
    }
  });
}
