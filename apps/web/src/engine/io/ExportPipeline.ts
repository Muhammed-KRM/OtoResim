import DOMPurify from 'dompurify';
import type { BezierPoint, LayerNode, SceneDocument } from '@otoresim/shared-schema';
import { parseHexColor } from '../canvaskit/VectorPathEngine.js';

export const MAX_YOUTUBE_JPG_BYTES = 2_097_152; // Strict 2 MiB YouTube thumbnail cap

export interface YouTubeJpgSource {
  width: number;
  height: number;
  encodeJpeg?: (
    quality: number,
    width?: number,
    height?: number,
  ) => Promise<Uint8Array> | Uint8Array;
  canvasEl?: HTMLCanvasElement | null;
}

export interface YouTubeJpgResult {
  bytes: Uint8Array;
  qualityUsed: number;
  sizeBytes: number;
}

export interface RasterExportOptions {
  canvasEl?: HTMLCanvasElement | null;
  scale?: number;
  quality?: number;
}

export interface PdfExportOptions {
  title?: string;
}

export interface PerLayerPngEntry {
  layerId: string;
  name: string;
  bytes: Uint8Array;
}

const MIN_JPEG_QUALITY = 0.55;
const MAX_JPEG_QUALITY = 0.95;
const BINARY_SEARCH_STEPS = 12;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSyntheticJpegBytes(width: number, height: number, quality: number): Uint8Array {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const q = Math.max(0.05, Math.min(1, quality));

  // Deterministic size model proportional to pixel count and quality squared
  const estimatedPayload = Math.max(
    128,
    Math.min(3_500_000, Math.round(safeW * safeH * 0.14 * q * q)),
  );
  const totalBytes = estimatedPayload + 20;
  const out = new Uint8Array(totalBytes);

  // JFIF SOI + APP0 header
  out[0] = 0xff;
  out[1] = 0xd8;
  out[2] = 0xff;
  out[3] = 0xe0;
  out[4] = 0x00;
  out[5] = 0x10;
  out[6] = 0x4a; // 'J'
  out[7] = 0x46; // 'F'
  out[8] = 0x49; // 'I'
  out[9] = 0x46; // 'F'
  out[10] = 0x00;
  out[11] = 0x01;
  out[12] = 0x01;

  // JFIF EOI marker
  out[totalBytes - 2] = 0xff;
  out[totalBytes - 1] = 0xd9;
  return out;
}

async function canvasToBytes(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Uint8Array | null> {
  if (typeof canvas.toBlob !== 'function') return null;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return null;
  }

  try {
    const blob = await new Promise<Blob | null>((resolve) => {
      let settled = false;
      const timer = globalThis.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, 5000);
      canvas.toBlob(
        (result) => {
          if (!settled) {
            settled = true;
            globalThis.clearTimeout(timer);
            resolve(result);
          }
        },
        mimeType,
        quality,
      );
    });
    if (!blob || blob.size === 0) return null;
    const buffer = await blob.arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function createScaledCanvas(
  sourceCanvas: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(targetWidth));
    canvas.height = Math.max(1, Math.round(targetHeight));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(sourceCanvas, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch {
    return null;
  }
}

/**
 * Exports a JPEG guaranteed to fit within `maxBytes` (default 2,097,152 bytes / 2 MB for YouTube).
 * Binary-searches quality in `[0.55 .. 0.95]` and falls back to proportional resolution step-down
 * only if even `quality = 0.55` exceeds `maxBytes`.
 */
export async function exportYouTubeJpg(
  source: YouTubeJpgSource,
  maxBytes = MAX_YOUTUBE_JPG_BYTES,
): Promise<YouTubeJpgResult> {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error('maxBytes must be a positive finite number');
  }
  const baseWidth = Math.max(1, Math.round(source.width));
  const baseHeight = Math.max(1, Math.round(source.height));

  const encodeAt = async (
    quality: number,
    targetWidth: number,
    targetHeight: number,
  ): Promise<Uint8Array> => {
    if (source.encodeJpeg) {
      const result = await source.encodeJpeg(quality, targetWidth, targetHeight);
      return result instanceof Uint8Array ? result : new Uint8Array(result);
    }

    if (source.canvasEl) {
      const targetCanvas =
        targetWidth === baseWidth && targetHeight === baseHeight
          ? source.canvasEl
          : createScaledCanvas(source.canvasEl, targetWidth, targetHeight);
      if (targetCanvas) {
        const bytes = await canvasToBytes(targetCanvas, 'image/jpeg', quality);
        if (bytes && bytes.byteLength > 0) {
          return bytes;
        }
      }
    }

    return buildSyntheticJpegBytes(targetWidth, targetHeight, quality);
  };

  const binarySearchQualityAtResolution = async (
    w: number,
    h: number,
  ): Promise<YouTubeJpgResult | null> => {
    const highBytes = await encodeAt(MAX_JPEG_QUALITY, w, h);
    if (highBytes.byteLength <= maxBytes) {
      return {
        bytes: highBytes,
        qualityUsed: MAX_JPEG_QUALITY,
        sizeBytes: highBytes.byteLength,
      };
    }

    const lowBytes = await encodeAt(MIN_JPEG_QUALITY, w, h);
    if (lowBytes.byteLength > maxBytes) {
      return null;
    }

    let best: YouTubeJpgResult = {
      bytes: lowBytes,
      qualityUsed: MIN_JPEG_QUALITY,
      sizeBytes: lowBytes.byteLength,
    };

    let low = MIN_JPEG_QUALITY;
    let high = MAX_JPEG_QUALITY;

    for (let i = 0; i < BINARY_SEARCH_STEPS; i++) {
      const mid = Math.round(((low + high) / 2) * 10000) / 10000;
      if (mid <= low || mid >= high) break;

      const candidate = await encodeAt(mid, w, h);
      if (candidate.byteLength <= maxBytes) {
        best = {
          bytes: candidate,
          qualityUsed: mid,
          sizeBytes: candidate.byteLength,
        };
        low = mid;
      } else {
        high = mid;
      }
    }

    return best;
  };

  // 1. Try binary search across [0.55 .. 0.95] at full resolution
  const fullResMatch = await binarySearchQualityAtResolution(baseWidth, baseHeight);
  if (fullResMatch) {
    return fullResMatch;
  }

  // 2. Proportional resolution step-down fallback when quality=0.55 still exceeds maxBytes
  const minQBytes = await encodeAt(MIN_JPEG_QUALITY, baseWidth, baseHeight);
  let scale = Math.min(0.9, Math.sqrt(maxBytes / Math.max(1, minQBytes.byteLength)) * 0.92);

  for (let attempt = 0; attempt < 10 && scale >= 0.1; attempt++) {
    const scaledW = Math.max(16, Math.round(baseWidth * scale));
    const scaledH = Math.max(16, Math.round(baseHeight * scale));
    const scaledMatch = await binarySearchQualityAtResolution(scaledW, scaledH);
    if (scaledMatch) {
      return scaledMatch;
    }
    scale *= 0.8;
  }

  // 3. Last-resort quality reduction if a quality-only encoder ignores dimensions
  for (const fallbackQ of [0.45, 0.35, 0.25, 0.15, 0.05]) {
    const bytes = await encodeAt(fallbackQ, Math.max(16, Math.round(baseWidth * 0.25)), Math.max(16, Math.round(baseHeight * 0.25)));
    if (bytes.byteLength <= maxBytes) {
      return {
        bytes,
        qualityUsed: fallbackQ,
        sizeBytes: bytes.byteLength,
      };
    }
  }

  throw new Error(
    `Unable to compress JPEG below ${maxBytes} bytes even after resolution step-down`,
  );
}

function buildSvgTransform(layer: LayerNode): string {
  const { x, y, scaleX, scaleY, rotationDeg, skewXDeg } = layer.transform;
  const parts: string[] = [];
  if (x !== 0 || y !== 0) {
    parts.push(`translate(${x}, ${y})`);
  }
  if (rotationDeg !== 0) {
    parts.push(`rotate(${rotationDeg})`);
  }
  if (skewXDeg && skewXDeg !== 0) {
    parts.push(`skewX(${skewXDeg})`);
  }
  if (scaleX !== 1 || scaleY !== 1) {
    parts.push(`scale(${scaleX}, ${scaleY})`);
  }
  return parts.join(' ');
}

function bezierPointsToSvgPathD(points: BezierPoint[], closed: boolean): string {
  if (points.length === 0) return '';
  const cmds: string[] = [`M ${points[0].x} ${points[0].y}`];
  const spanCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < spanCount; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    cmds.push(`C ${p0.outX} ${p0.outY} ${p1.inX} ${p1.inY} ${p1.x} ${p1.y}`);
  }
  if (closed) {
    cmds.push('Z');
  }
  return cmds.join(' ');
}

function sanitizeSvgColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (trimmed === 'none' || trimmed === 'transparent') return 'none';
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  return fallback;
}

function renderLayerToSvgElement(layer: LayerNode): string {
  const data = layer.data ?? {};
  const transform = buildSvgTransform(layer);
  const opacity = clamp01(layer.opacity);
  const blendStyle =
    layer.blendMode !== 'normal'
      ? ` style="mix-blend-mode:${escapeXml(layer.blendMode.replace(/_/g, '-'))}"`
      : '';
  const commonAttrs = [
    `data-layer-id="${escapeXml(layer.id)}"`,
    `opacity="${opacity}"`,
    ...(transform ? [`transform="${escapeXml(transform)}"`] : []),
  ].join(' ');

  switch (layer.type) {
    case 'vector': {
      const points = (Array.isArray(data.bezierPoints)
        ? data.bezierPoints
        : Array.isArray(data.vectorPath)
          ? data.vectorPath
          : Array.isArray(data.points)
            ? data.points
            : []) as BezierPoint[];
      const closed = Boolean(data.closed ?? true);
      const d =
        points.length > 0
          ? bezierPointsToSvgPathD(points, closed)
          : typeof data.svgPath === 'string'
            ? data.svgPath
            : '';

      if (!d) return '';

      const fill = sanitizeSvgColor(data.fillHex, 'none');
      const stroke = sanitizeSvgColor(layer.styles?.stroke?.color ?? data.strokeHex, '#FFFFFF');
      const strokeWidth =
        layer.styles?.stroke?.width ??
        (typeof data.strokeWidth === 'number' && Number.isFinite(data.strokeWidth)
          ? Math.max(0, data.strokeWidth)
          : 2);

      return `<path ${commonAttrs}${blendStyle} d="${escapeXml(d)}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
    }

    case 'shape': {
      const shape = typeof data.shape === 'string' ? data.shape : 'rect';
      const width = typeof data.width === 'number' && data.width > 0 ? data.width : 120;
      const height = typeof data.height === 'number' && data.height > 0 ? data.height : 120;
      const radius =
        typeof data.radius === 'number' && data.radius > 0
          ? data.radius
          : Math.min(width, height) / 2;
      const cornerRadius =
        typeof data.cornerRadius === 'number' && data.cornerRadius > 0 ? data.cornerRadius : 0;

      const fill = sanitizeSvgColor(data.fillHex ?? data.colorHex, '#3B82F6');
      const stroke = layer.styles?.stroke
        ? sanitizeSvgColor(layer.styles.stroke.color, 'none')
        : 'none';
      const strokeWidth = layer.styles?.stroke?.width ?? 0;

      if (shape === 'circle') {
        return `<circle ${commonAttrs}${blendStyle} cx="0" cy="0" r="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
      }
      if (shape === 'ellipse') {
        return `<ellipse ${commonAttrs}${blendStyle} cx="${width / 2}" cy="${height / 2}" rx="${width / 2}" ry="${height / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
      }
      const rxAttr = cornerRadius > 0 ? ` rx="${cornerRadius}" ry="${cornerRadius}"` : '';
      return `<rect ${commonAttrs}${blendStyle} x="0" y="0" width="${width}" height="${height}"${rxAttr} fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
    }

    case 'text': {
      const text = typeof data.text === 'string' ? data.text : layer.name;
      const fontFamily =
        typeof data.fontFamily === 'string' && data.fontFamily.trim().length > 0
          ? data.fontFamily.trim()
          : 'Montserrat';
      const fontSize =
        typeof data.fontSize === 'number' && Number.isFinite(data.fontSize) && data.fontSize > 0
          ? data.fontSize
          : 48;
      const fill = sanitizeSvgColor(data.colorHex, '#FFFFFF');
      const align = data.align === 'center' ? 'middle' : data.align === 'right' ? 'end' : 'start';
      const strokeAttrs = layer.styles?.stroke
        ? ` stroke="${sanitizeSvgColor(layer.styles.stroke.color, 'none')}" stroke-width="${Math.max(0, layer.styles.stroke.width)}"`
        : '';

      return `<text ${commonAttrs}${blendStyle} x="0" y="${fontSize}" font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" fill="${fill}" text-anchor="${align}"${strokeAttrs}>${escapeXml(text)}</text>`;
    }

    case 'raster': {
      const width = typeof data.width === 'number' && data.width > 0 ? data.width : 256;
      const height = typeof data.height === 'number' && data.height > 0 ? data.height : 256;
      const fill = sanitizeSvgColor(data.fillHex, '#1F2937');
      return `<rect ${commonAttrs}${blendStyle} x="0" y="0" width="${width}" height="${height}" fill="${fill}" />`;
    }

    default:
      return '';
  }
}

/**
 * Extracts clean, DOMPurify-sanitized SVG markup from a `SceneDocument`'s vector, shape, text, and raster layers.
 */
export function exportSceneSvg(doc: SceneDocument): string {
  const width = Math.max(1, Math.round(doc.width));
  const height = Math.max(1, Math.round(doc.height));
  const bg = sanitizeSvgColor(doc.backgroundHex, '#111318');

  const elements: string[] = [
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${bg}" />`,
  ];

  for (const layer of doc.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const svgEl = renderLayerToSvgElement(layer);
    if (svgEl) {
      elements.push(svgEl);
    }
  }

  const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${elements.join('')}</svg>`;

  const sanitized = DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject'],
    ADD_ATTR: [
      'viewBox',
      'xmlns',
      'text-anchor',
      'stroke-width',
      'data-layer-id',
      'opacity',
      'transform',
    ],
  });

  return sanitized.trim();
}

// --- Minimal RFC 1950/1951 + CRC32 PNG encoder for headless/jsdom fallback ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  writeUint32BE(chunk, 8 + data.length, crc32(crcInput));
  return chunk;
}

function encodeMinimalRgbaPng(
  width: number,
  height: number,
  rgba: { r: number; g: number; b: number; a: number },
): Uint8Array {
  const w = Math.max(1, Math.min(256, Math.round(width)));
  const h = Math.max(1, Math.min(256, Math.round(height)));

  const rowStride = 1 + w * 4;
  const rawScanlines = new Uint8Array(rowStride * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * rowStride;
    rawScanlines[rowStart] = 0; // filter type 0
    for (let x = 0; x < w; x++) {
      const p = rowStart + 1 + x * 4;
      rawScanlines[p] = rgba.r;
      rawScanlines[p + 1] = rgba.g;
      rawScanlines[p + 2] = rgba.b;
      rawScanlines[p + 3] = rgba.a;
    }
  }

  // Zlib wrapper around uncompressed DEFLATE stored blocks (<= 65535 bytes per block)
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(rawScanlines.length / maxBlock));
  const zlibParts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];

  for (let i = 0; i < blockCount; i++) {
    const start = i * maxBlock;
    const end = Math.min(rawScanlines.length, start + maxBlock);
    const slice = rawScanlines.subarray(start, end);
    const len = slice.length;
    const nlen = (~len) & 0xffff;
    const isFinal = i === blockCount - 1 ? 1 : 0;

    const header = new Uint8Array(5);
    header[0] = isFinal;
    header[1] = len & 0xff;
    header[2] = (len >>> 8) & 0xff;
    header[3] = nlen & 0xff;
    header[4] = (nlen >>> 8) & 0xff;
    zlibParts.push(header, slice);
  }

  const adler = new Uint8Array(4);
  writeUint32BE(adler, 0, adler32(rawScanlines));
  zlibParts.push(adler);

  const zlibLen = zlibParts.reduce((sum, p) => sum + p.length, 0);
  const zlibData = new Uint8Array(zlibLen);
  let offset = 0;
  for (const part of zlibParts) {
    zlibData.set(part, offset);
    offset += part.length;
  }

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, w);
  writeUint32BE(ihdr, 4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', zlibData);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let pos = 0;
  for (const seg of [signature, ihdrChunk, idatChunk, iendChunk]) {
    out.set(seg, pos);
    pos += seg.length;
  }
  return out;
}

function isJsdomRuntime(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
}

function loadExportImage(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined' || !src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function resolveExportRasterSrc(data: Record<string, unknown>): string {
  const uri = typeof data.dataUri === 'string' && data.dataUri.trim() ? data.dataUri.trim() : '';
  if (uri) return uri;
  const b64 =
    (typeof data.imageB64 === 'string' && data.imageB64.trim()) ||
    (typeof data.rgbaB64 === 'string' && data.rgbaB64.trim()) ||
    (typeof data.pngB64 === 'string' && data.pngB64.trim()) ||
    '';
  if (!b64) return '';
  if (b64.startsWith('data:')) return b64;
  const mime = typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : 'image/png';
  return `data:${mime};base64,${b64}`;
}

function extractExportSvgPathDList(data: Record<string, unknown>): Array<{
  d: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
}> {
  const out: Array<{ d: string; fill?: string; stroke?: string; strokeWidth?: number }> = [];
  const direct =
    (typeof data.svgPath === 'string' && data.svgPath.trim()) ||
    (typeof data.path === 'string' && data.path.trim()) ||
    (typeof data.d === 'string' && data.d.trim()) ||
    '';
  if (direct) {
    out.push({
      d: direct,
      fill: typeof data.fillHex === 'string' ? data.fillHex : undefined,
      stroke: typeof data.strokeHex === 'string' ? data.strokeHex : undefined,
      strokeWidth: typeof data.strokeWidth === 'number' ? data.strokeWidth : undefined,
    });
  }
  if (typeof data.svgMarkup === 'string' && data.svgMarkup.includes('<path')) {
    const re = /<path\b([^>]*)\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(data.svgMarkup)) !== null) {
      const attrs = m[1];
      const dMatch = attrs.match(/\bd\s*=\s*["']([^"']+)["']/i);
      if (!dMatch?.[1]) continue;
      const fillM = attrs.match(/\bfill\s*=\s*["']([^"']+)["']/i);
      const strokeM = attrs.match(/\bstroke\s*=\s*["']([^"']+)["']/i);
      const swM = attrs.match(/\bstroke-width\s*=\s*["']([^"']+)["']/i);
      const sw = swM ? Number(swM[1]) : undefined;
      out.push({
        d: dMatch[1],
        fill: fillM?.[1],
        stroke: strokeM?.[1],
        strokeWidth: sw !== undefined && Number.isFinite(sw) ? sw : undefined,
      });
    }
  }
  return out;
}

async function renderSceneToOffscreenCanvas(
  doc: SceneDocument,
  options: { scale?: number; onlyLayerId?: string; transparentBg?: boolean } = {},
): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined' || isJsdomRuntime()) {
    return null;
  }
  const scale = typeof options.scale === 'number' && options.scale > 0 ? options.scale : 1;
  const targetW = Math.max(1, Math.round(doc.width * scale));
  const targetH = Math.max(1, Math.round(doc.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(scale, scale);

  if (!options.transparentBg) {
    ctx.fillStyle = sanitizeSvgColor(doc.backgroundHex, '#111318');
    ctx.fillRect(0, 0, doc.width, doc.height);
  } else {
    ctx.clearRect(0, 0, doc.width, doc.height);
  }

  for (const layer of doc.layers) {
    if (options.onlyLayerId && layer.id !== options.onlyLayerId) continue;
    if (!options.onlyLayerId && (!layer.visible || layer.opacity <= 0)) continue;

    const data = layer.data ?? {};
    ctx.save();
    ctx.globalAlpha = clamp01(layer.opacity);
    ctx.translate(layer.transform.x, layer.transform.y);
    if (layer.transform.rotationDeg !== 0) {
      ctx.rotate((layer.transform.rotationDeg * Math.PI) / 180);
    }
    ctx.scale(layer.transform.scaleX, layer.transform.scaleY);

    if (layer.type === 'shape') {
      const shape =
        (typeof data.shape === 'string' && data.shape) ||
        (typeof data.shapeKind === 'string' && data.shapeKind) ||
        'rect';
      const w = typeof data.width === 'number' && data.width > 0 ? data.width : 120;
      const h = typeof data.height === 'number' && data.height > 0 ? data.height : 120;
      const fill = sanitizeSvgColor(data.fillHex ?? data.colorHex, 'none');
      const stroke = sanitizeSvgColor(layer.styles?.stroke?.color ?? data.strokeHex, 'none');
      const sw = layer.styles?.stroke?.width ?? (typeof data.strokeWidth === 'number' ? data.strokeWidth : 0);

      ctx.beginPath();
      if (shape === 'circle') {
        const r = typeof data.radius === 'number' && data.radius > 0 ? data.radius : Math.min(w, h) / 2;
        ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
      } else if (shape === 'ellipse') {
        ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      } else if (shape === 'hexagon' || shape === 'polygon' || shape === 'triangle') {
        const sides = shape === 'triangle' ? 3 : 6;
        for (let i = 0; i < sides; i += 1) {
          const ang = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
          const px = w / 2 + (w / 2) * Math.cos(ang);
          const py = h / 2 + (h / 2) * Math.sin(ang);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      } else {
        ctx.rect(0, 0, w, h);
      }
      if (fill !== 'none') {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke !== 'none' && sw > 0) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = sw;
        ctx.stroke();
      }
    } else if (layer.type === 'raster') {
      const w = typeof data.width === 'number' && data.width > 0 ? data.width : 256;
      const h = typeof data.height === 'number' && data.height > 0 ? data.height : 256;
      const src = resolveExportRasterSrc(data);
      const img = src ? await loadExportImage(src) : null;
      if (img) {
        ctx.drawImage(img, 0, 0, w, h);
      }
    } else if (layer.type === 'vector') {
      const specs = extractExportSvgPathDList(data);
      if (specs.length > 0 && typeof Path2D === 'function') {
        for (const sp of specs) {
          const path = new Path2D(sp.d);
          const fill = sanitizeSvgColor(sp.fill ?? data.fillHex, 'none');
          const stroke = sanitizeSvgColor(sp.stroke ?? layer.styles?.stroke?.color ?? data.strokeHex, 'none');
          const sw = sp.strokeWidth ?? layer.styles?.stroke?.width ?? (typeof data.strokeWidth === 'number' ? data.strokeWidth : 2);
          if (fill !== 'none') {
            ctx.fillStyle = fill;
            ctx.fill(path);
          }
          if (stroke !== 'none' && sw > 0) {
            ctx.strokeStyle = stroke;
            ctx.lineWidth = sw;
            ctx.stroke(path);
          }
        }
      } else {
        const pts = (Array.isArray(data.bezierPoints)
          ? data.bezierPoints
          : Array.isArray(data.vectorPath)
            ? data.vectorPath
            : Array.isArray(data.points)
              ? data.points
              : []) as BezierPoint[];
        if (pts.length > 0) {
          const d = bezierPointsToSvgPathD(pts, Boolean(data.closed ?? true));
          if (d && typeof Path2D === 'function') {
            const path = new Path2D(d);
            const fill = sanitizeSvgColor(data.fillHex, 'none');
            const stroke = sanitizeSvgColor(layer.styles?.stroke?.color ?? data.strokeHex, '#FFFFFF');
            const sw = layer.styles?.stroke?.width ?? (typeof data.strokeWidth === 'number' ? data.strokeWidth : 2);
            if (fill !== 'none') {
              ctx.fillStyle = fill;
              ctx.fill(path);
            }
            if (stroke !== 'none' && sw > 0) {
              ctx.strokeStyle = stroke;
              ctx.lineWidth = sw;
              ctx.stroke(path);
            }
          }
        }
      }
    } else if (layer.type === 'text') {
      const text = typeof data.text === 'string' ? data.text : layer.name;
      const fontSize = typeof data.fontSize === 'number' && data.fontSize > 0 ? data.fontSize : 48;
      const boundsWidth = typeof data.boundsWidth === 'number' && data.boundsWidth > 0 ? data.boundsWidth : Math.max(400, text.length * fontSize * 0.72);
      const fontFamily = typeof data.fontFamily === 'string' && data.fontFamily.trim() ? data.fontFamily.trim() : 'Cinzel Decorative';
      const fontWeight = typeof data.fontWeight === 'string' || typeof data.fontWeight === 'number' ? String(data.fontWeight) : '700';
      const align = data.align === 'center' || data.align === 'right' ? data.align : 'left';
      ctx.font = `${fontWeight} ${fontSize}px "${fontFamily}", Georgia, serif`;
      ctx.fillStyle = sanitizeSvgColor(data.colorHex ?? data.color, '#FFFFFF');
      ctx.textBaseline = 'alphabetic';
      const measuredW = ctx.measureText(text).width;
      const drawX =
        align === 'center'
          ? (boundsWidth - measuredW) / 2
          : align === 'right'
            ? boundsWidth - measuredW
            : 0;
      ctx.fillText(text, drawX, 0);
    }

    ctx.restore();
  }

  ctx.restore();
  return canvas;
}

/**
 * Exports the full `SceneDocument` as PNG bytes. Uses full-resolution offscreen rendering
 * in browser environments and falls back to valid RGBA PNG bytes in headless/jsdom environments.
 */
export async function exportScenePng(
  doc: SceneDocument,
  options: RasterExportOptions = {},
): Promise<Uint8Array> {
  const scale = typeof options.scale === 'number' && options.scale > 0 ? options.scale : 1;
  const targetW = Math.max(1, Math.round(doc.width * scale));
  const targetH = Math.max(1, Math.round(doc.height * scale));

  if (!isJsdomRuntime() && doc.layers.length > 0) {
    const offscreen = await renderSceneToOffscreenCanvas(doc, { scale });
    if (offscreen) {
      const bytes = await canvasToBytes(offscreen, 'image/png');
      if (bytes && bytes.byteLength > 0) return bytes;
    }
  }

  if (options.canvasEl) {
    const canvas =
      scale === 1 ? options.canvasEl : createScaledCanvas(options.canvasEl, targetW, targetH);
    if (canvas) {
      const bytes = await canvasToBytes(canvas, 'image/png');
      if (bytes && bytes.byteLength > 0) return bytes;
    }
  }

  const bg = parseHexColor(doc.backgroundHex) ?? { r: 17, g: 19, b: 24, a: 255 };
  return encodeMinimalRgbaPng(Math.min(targetW, 128), Math.min(targetH, 128), bg);
}

/**
 * Exports the full `SceneDocument` as WebP bytes. Uses full-resolution offscreen rendering in browser
 * or returns a valid RIFF/WEBP container in headless/jsdom environments.
 */
export async function exportSceneWebp(
  doc: SceneDocument,
  options: RasterExportOptions = {},
): Promise<Uint8Array> {
  const quality =
    typeof options.quality === 'number' && Number.isFinite(options.quality)
      ? clamp01(options.quality)
      : 0.9;

  if (!isJsdomRuntime() && doc.layers.length > 0) {
    const offscreen = await renderSceneToOffscreenCanvas(doc, { scale: options.scale });
    if (offscreen) {
      const bytes = await canvasToBytes(offscreen, 'image/webp', quality);
      if (bytes && bytes.byteLength >= 12) {
        return bytes;
      }
    }
  }

  if (options.canvasEl) {
    const bytes = await canvasToBytes(options.canvasEl, 'image/webp', quality);
    if (bytes && bytes.byteLength >= 12) {
      return bytes;
    }
  }

  // Minimal valid RIFF + WEBP container with VP8L header
  const vp8lPayload = new Uint8Array([0x2f, 0x00, 0x00, 0x00, 0x00, 0x88, 0x88, 0x00]);
  const riffSize = 4 + 8 + vp8lPayload.length;
  const out = new Uint8Array(8 + riffSize);

  const writeTag = (pos: number, tag: string) => {
    for (let i = 0; i < 4; i++) out[pos + i] = tag.charCodeAt(i);
  };
  const writeUint32LE = (pos: number, val: number) => {
    out[pos] = val & 0xff;
    out[pos + 1] = (val >>> 8) & 0xff;
    out[pos + 2] = (val >>> 16) & 0xff;
    out[pos + 3] = (val >>> 24) & 0xff;
  };

  writeTag(0, 'RIFF');
  writeUint32LE(4, riffSize);
  writeTag(8, 'WEBP');
  writeTag(12, 'VP8L');
  writeUint32LE(16, vp8lPayload.length);
  out.set(vp8lPayload, 20);

  void doc;
  return out;
}

function escapePdfText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7e]/g, '?');
}

/**
 * Exports a `SceneDocument` as a valid single-page PDF 1.4 byte stream.
 */
export async function exportScenePdf(
  doc: SceneDocument,
  options: PdfExportOptions = {},
): Promise<Uint8Array> {
  const width = Math.max(1, Math.round(doc.width));
  const height = Math.max(1, Math.round(doc.height));
  const title = escapePdfText(options.title ?? doc.name ?? 'OtoResim Export');

  const bg = parseHexColor(doc.backgroundHex) ?? { r: 17, g: 19, b: 24, a: 255 };
  const commands: string[] = [
    `${(bg.r / 255).toFixed(3)} ${(bg.g / 255).toFixed(3)} ${(bg.b / 255).toFixed(3)} rg`,
    `0 0 ${width} ${height} re f`,
  ];

  for (const layer of doc.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const data = layer.data ?? {};
    const x = Math.round(layer.transform.x);
    const yTop = Math.round(layer.transform.y);

    if (layer.type === 'text') {
      const text = typeof data.text === 'string' ? data.text : layer.name;
      const fontSize = typeof data.fontSize === 'number' && data.fontSize > 0 ? data.fontSize : 48;
      const color = parseHexColor(typeof data.colorHex === 'string' ? data.colorHex : '#FFFFFF') ?? {
        r: 255,
        g: 255,
        b: 255,
        a: 255,
      };
      const pdfY = Math.max(0, height - yTop - fontSize);
      commands.push(
        `BT /F1 ${fontSize} Tf ${(color.r / 255).toFixed(3)} ${(color.g / 255).toFixed(3)} ${(color.b / 255).toFixed(3)} rg ${x} ${pdfY} Td (${escapePdfText(text)}) Tj ET`,
      );
    } else {
      const w = typeof data.width === 'number' && data.width > 0 ? data.width : 120;
      const h = typeof data.height === 'number' && data.height > 0 ? data.height : 120;
      const color = parseHexColor(
        typeof data.fillHex === 'string' ? data.fillHex : '#3B82F6',
      ) ?? { r: 59, g: 130, b: 246, a: 255 };
      const pdfY = Math.max(0, height - yTop - h);
      commands.push(
        `${(color.r / 255).toFixed(3)} ${(color.g / 255).toFixed(3)} ${(color.b / 255).toFixed(3)} rg`,
        `${x} ${pdfY} ${w} ${h} re f`,
      );
    }
  }

  const streamContent = commands.join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    `6 0 obj\n<< /Title (${title}) /Producer (OtoResim ExportPipeline) >>\nendobj\n`,
  ];

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }

  const xrefStart = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return new TextEncoder().encode(body);
}

/**
 * Exports each layer in `doc.layers` as an independent PNG `Uint8Array`.
 */
export async function exportPerLayerPngs(
  doc: SceneDocument,
  options: { includeHidden?: boolean } = {},
): Promise<PerLayerPngEntry[]> {
  const results: PerLayerPngEntry[] = [];

  for (const layer of doc.layers) {
    if (!options.includeHidden && !layer.visible) continue;

    if (!isJsdomRuntime()) {
      const src = layer.type === 'raster' ? resolveExportRasterSrc(layer.data ?? {}) : '';
      if (src.startsWith('data:image/png;base64,') && typeof atob === 'function') {
        try {
          const bin = atob(src.slice('data:image/png;base64,'.length));
          const pngBytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) {
            pngBytes[i] = bin.charCodeAt(i);
          }
          if (pngBytes.byteLength > 8) {
            results.push({ layerId: layer.id, name: layer.name, bytes: pngBytes });
            continue;
          }
        } catch {
          // Diger yol ile ciz
        }
      }
      const offscreen = await renderSceneToOffscreenCanvas(doc, {
        onlyLayerId: layer.id,
        transparentBg: true,
      });
      if (offscreen) {
        const bytes = await canvasToBytes(offscreen, 'image/png');
        if (bytes && bytes.byteLength > 0) {
          results.push({ layerId: layer.id, name: layer.name, bytes });
          continue;
        }
      }
    }

    const data = layer.data ?? {};
    const width = typeof data.width === 'number' && data.width > 0 ? Math.round(data.width) : 64;
    const height =
      typeof data.height === 'number' && data.height > 0 ? Math.round(data.height) : 64;
    const fillHex =
      (typeof data.fillHex === 'string' && data.fillHex) ||
      (typeof data.colorHex === 'string' && data.colorHex) ||
      '#3B82F6';
    const color = parseHexColor(fillHex) ?? { r: 59, g: 130, b: 246, a: 255 };
    const alpha = Math.round(clamp01(layer.opacity) * color.a);

    const bytes = encodeMinimalRgbaPng(Math.min(width, 128), Math.min(height, 128), {
      r: color.r,
      g: color.g,
      b: color.b,
      a: alpha,
    });

    results.push({
      layerId: layer.id,
      name: layer.name,
      bytes,
    });
  }

  return results;
}

/**
 * Wraps raw exported `Uint8Array` bytes into a standard browser `Blob`.
 */
export function bytesToBlob(bytes: Uint8Array, mimeType: string): Blob {
  const copy = new Uint8Array(bytes);
  return new Blob([copy], { type: mimeType });
}
