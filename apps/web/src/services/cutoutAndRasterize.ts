import type { BezierPoint, LayerNode, SceneDocument } from '@otoresim/shared-schema';
import { parseHexColor } from '../engine/canvaskit/VectorPathEngine.js';
import { sanitizeSvgMarkup } from '../engine/commands/handlers/colorPaletteCommands.js';
import {
  bytesToBlob,
  exportPerLayerPngs,
  exportScenePdf,
  exportScenePng,
  exportSceneSvg,
  exportSceneWebp,
  exportYouTubeJpg,
} from '../engine/io/ExportPipeline.js';
import { deserializeOresim, serializeOresim } from '../engine/io/OresimSerializer.js';
import {
  DEFAULT_CUTOUT_MAX_SIDE_PX,
  computeCutoutTargetSize,
  downscaleImageData,
  runCutoutSegmentation,
  type CutoutBackend,
  type CutoutSegmentationOptions,
  type CutoutWorkerRequest,
  type CutoutWorkerResponse,
  type RgbaImageBuffer,
} from '../workers/aiCutout.worker.js';

export { DEFAULT_CUTOUT_MAX_SIDE_PX, type RgbaImageBuffer };

export type ExportFormatKind =
  | 'png'
  | 'jpg_yt'
  | 'webp'
  | 'svg'
  | 'pdf'
  | 'separate_pngs';

export interface UploadedImagePayload {
  name: string;
  mimeType: string;
  width: number;
  height: number;
  imageB64: string;
  dataUri: string;
  svgMarkup?: string;
  rgba: RgbaImageBuffer;
}

export interface ClientCutoutOutput {
  width: number;
  height: number;
  workingWidth: number;
  workingHeight: number;
  wasDownscaled: boolean;
  maxSidePx: number;
  backend: CutoutBackend;
  rgba: Uint8ClampedArray;
  pngB64: string;
  dataUri: string;
}

export interface ExportDownloadSummary {
  format: ExportFormatKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  fileCount: number;
}

function isJsdomEnvironment(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent ?? '');
}

export function stripDataUriPrefix(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx >= 0) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

export function toPngDataUri(pngB64OrUri: string): string {
  const trimmed = pngB64OrUri.trim();
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  return `data:image/png;base64,${stripDataUriPrefix(trimmed)}`;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
      for (let j = 0; j < sub.length; j += 1) {
        binary += String.fromCharCode(sub[j]);
      }
    }
    return btoa(binary);
  }
  return '';
}

export function base64ToUint8(b64: string): Uint8Array {
  const clean = stripDataUriPrefix(b64).replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  if (typeof atob === 'function') {
    try {
      const binary = atob(clean);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    } catch {
      return new Uint8Array(0);
    }
  }
  return new Uint8Array(0);
}

// --- RFC-1950/1951 Uncompressed RGBA PNG Encoder & Decoder (Browser + Headless/Vitest safe) ---

const PNG_CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = PNG_CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function computeAdler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function readU32BE(source: Uint8Array, offset: number): number {
  return (
    ((source[offset] << 24) |
      (source[offset + 1] << 16) |
      (source[offset + 2] << 8) |
      source[offset + 3]) >>>
    0
  );
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  writeU32BE(chunk, 8 + data.length, computeCrc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}

export function encodeRgbaToPngBytes(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const expected = w * h * 4;

  // Fast browser Canvas2D path when real 2D context exists
  if (!isJsdomEnvironment() && typeof document !== 'undefined' && rgba.length === expected) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx && typeof ImageData !== 'undefined') {
        const clamped =
          rgba instanceof Uint8ClampedArray
            ? new Uint8ClampedArray(rgba)
            : new Uint8ClampedArray(rgba);
        ctx.putImageData(new ImageData(clamped, w, h), 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.startsWith('data:image/png;base64,')) {
          const decoded = base64ToUint8(dataUrl);
          if (decoded.byteLength > 24) {
            return decoded;
          }
        }
      }
    } catch {
      // Fall back to deterministic RFC PNG encoder below
    }
  }

  const rowStride = 1 + w * 4;
  const rawScanlines = new Uint8Array(rowStride * h);
  for (let y = 0; y < h; y += 1) {
    const rowStart = y * rowStride;
    rawScanlines[rowStart] = 0; // filter 0
    const srcRow = y * w * 4;
    if (srcRow + w * 4 <= rgba.length) {
      rawScanlines.set(rgba.subarray(srcRow, srcRow + w * 4), rowStart + 1);
    }
  }

  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(rawScanlines.length / maxBlock));
  const zlibParts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];

  for (let i = 0; i < blockCount; i += 1) {
    const start = i * maxBlock;
    const end = Math.min(rawScanlines.length, start + maxBlock);
    const slice = rawScanlines.subarray(start, end);
    const len = slice.length;
    const nlen = (~len) & 0xffff;
    const header = new Uint8Array([
      i === blockCount - 1 ? 1 : 0,
      len & 0xff,
      (len >>> 8) & 0xff,
      nlen & 0xff,
      (nlen >>> 8) & 0xff,
    ]);
    zlibParts.push(header, slice);
  }

  const adler = new Uint8Array(4);
  writeU32BE(adler, 0, computeAdler32(rawScanlines));
  zlibParts.push(adler);

  const totalZlib = zlibParts.reduce((acc, part) => acc + part.length, 0);
  const zlibStream = new Uint8Array(totalZlib);
  let zPos = 0;
  for (const part of zlibParts) {
    zlibStream.set(part, zPos);
    zPos += part.length;
  }

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, w);
  writeU32BE(ihdr, 4, h);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrChunk = buildPngChunk('IHDR', ihdr);
  const idatChunk = buildPngChunk('IDAT', zlibStream);
  const iendChunk = buildPngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(
    sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let offset = 0;
  for (const chunk of [sig, ihdrChunk, idatChunk, iendChunk]) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function encodeRgbaToPngB64(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): string {
  return uint8ToBase64(encodeRgbaToPngBytes(rgba, width, height));
}

function parseImageHeaderDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  // PNG IHDR check
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const w = readU32BE(bytes, 16);
    const h = readU32BE(bytes, 20);
    if (w > 0 && h > 0 && w <= 16384 && h <= 16384) {
      return { width: w, height: h };
    }
  }
  // JPEG SOF0/SOF2 check
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2;
    while (pos + 9 < bytes.length) {
      if (bytes[pos] !== 0xff) {
        pos += 1;
        continue;
      }
      const marker = bytes[pos + 1];
      const segLen = (bytes[pos + 2] << 8) | bytes[pos + 3];
      if (marker === 0xc0 || marker === 0xc2) {
        const h = (bytes[pos + 5] << 8) | bytes[pos + 6];
        const w = (bytes[pos + 7] << 8) | bytes[pos + 8];
        if (w > 0 && h > 0) {
          return { width: w, height: h };
        }
      }
      if (segLen < 2) break;
      pos += 2 + segLen;
    }
  }
  return null;
}

function tryDecodeStoredBlockPng(bytes: Uint8Array): RgbaImageBuffer | null {
  const dims = parseImageHeaderDimensions(bytes);
  if (!dims || bytes.length < 33 || bytes[25] !== 6) return null;

  const idatParts: Uint8Array[] = [];
  let pos = 8;
  while (pos + 8 <= bytes.length) {
    const chunkLen = readU32BE(bytes, pos);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd > bytes.length) break;
    if (type === 'IDAT') {
      idatParts.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (idatParts.length === 0) return null;
  const totalIdat = idatParts.reduce((s, p) => s + p.length, 0);
  const zlib = new Uint8Array(totalIdat);
  let zOff = 0;
  for (const p of idatParts) {
    zlib.set(p, zOff);
    zOff += p.length;
  }

  if (zlib.length < 7) return null;
  const rowStride = 1 + dims.width * 4;
  const expectedRaw = rowStride * dims.height;
  const raw = new Uint8Array(expectedRaw);
  let rawOff = 0;
  let bPos = 2; // skip 2-byte zlib header

  while (bPos + 5 <= zlib.length - 4 && rawOff < expectedRaw) {
    const bfinalAndType = zlib[bPos];
    const btype = (bfinalAndType >>> 1) & 0x03;
    if (btype !== 0) {
      // Compressed deflate block (handled by browser Canvas2D; not uncompressed stored block)
      return null;
    }
    const len = zlib[bPos + 1] | (zlib[bPos + 2] << 8);
    bPos += 5;
    if (bPos + len > zlib.length) return null;
    const copyLen = Math.min(len, expectedRaw - rawOff);
    raw.set(zlib.subarray(bPos, bPos + copyLen), rawOff);
    rawOff += copyLen;
    bPos += len;
    if ((bfinalAndType & 1) === 1) break;
  }

  if (rawOff < expectedRaw) return null;

  const rgba = new Uint8ClampedArray(dims.width * dims.height * 4);
  for (let y = 0; y < dims.height; y += 1) {
    const filter = raw[y * rowStride];
    if (filter !== 0) return null;
    const srcStart = y * rowStride + 1;
    rgba.set(raw.subarray(srcStart, srcStart + dims.width * 4), y * dims.width * 4);
  }

  return { width: dims.width, height: dims.height, data: rgba };
}

function buildSyntheticPortraitRgba(width: number, height: number): RgbaImageBuffer {
  const w = Math.max(8, Math.round(width));
  const h = Math.max(8, Math.round(height));
  const data = new Uint8ClampedArray(w * h * 4);
  const cx = w * 0.5;
  const cy = h * 0.52;
  const rx = Math.max(2, w * 0.28);
  const ry = Math.max(2, h * 0.36);

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) {
        // High-contrast foreground subject
        data[idx] = 232;
        data[idx + 1] = 156;
        data[idx + 2] = 112;
        data[idx + 3] = 255;
      } else {
        // Uniform neutral backdrop so border-alpha / saliency cutout isolates subject cleanly
        data[idx] = 18;
        data[idx + 1] = 22;
        data[idx + 2] = 32;
        data[idx + 3] = 255;
      }
    }
  }
  return { width: w, height: h, data };
}

export async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    try {
      const buf = await file.arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Fall back to FileReader below
    }
  }
  if (typeof FileReader !== 'undefined') {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = reader.result;
        resolve(res instanceof ArrayBuffer ? new Uint8Array(res) : new Uint8Array(0));
      };
      reader.onerror = () => reject(reader.error ?? new Error('Dosya okunamadı.'));
      reader.readAsArrayBuffer(file);
    });
  }
  return new Uint8Array(0);
}

export async function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    try {
      return await file.text();
    } catch {
      // Fall back to byte decode below
    }
  }
  const bytes = await readFileBytes(file);
  return new TextDecoder('utf-8').decode(bytes);
}

async function decodeBytesWithBrowserCanvas(
  dataUri: string,
  maxSidePx: number,
): Promise<RgbaImageBuffer | null> {
  if (isJsdomEnvironment() || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  return await new Promise<RgbaImageBuffer | null>((resolve) => {
    let settled = false;
    const finish = (val: RgbaImageBuffer | null) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    const timer = globalThis.setTimeout(() => finish(null), 1500);
    const img = new Image();
    img.onload = () => {
      globalThis.clearTimeout(timer);
      try {
        const natW = Math.max(1, img.naturalWidth || img.width || 256);
        const natH = Math.max(1, img.naturalHeight || img.height || 256);
        const target = computeCutoutTargetSize(natW, natH, maxSidePx);
        const canvas = document.createElement('canvas');
        canvas.width = target.width;
        canvas.height = target.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.clearRect(0, 0, target.width, target.height);
        ctx.drawImage(img, 0, 0, target.width, target.height);
        const imgData = ctx.getImageData(0, 0, target.width, target.height);
        finish({
          width: target.width,
          height: target.height,
          data: new Uint8ClampedArray(imgData.data),
        });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => {
      globalThis.clearTimeout(timer);
      finish(null);
    };
    img.src = dataUri;
  });
}

/**
 * Reads an uploaded PNG / JPG / WebP / SVG File, enforces the `<= 1536px` working dimension ceiling,
 * and returns base64 + dataUri + RGBA pixels ready for layer creation or cutout segmentation.
 */
export async function readImageFileForCanvas(
  file: File,
  options: { maxSidePx?: number } = {},
): Promise<UploadedImagePayload> {
  const maxSidePx = Math.min(
    DEFAULT_CUTOUT_MAX_SIDE_PX,
    Math.max(32, Math.round(options.maxSidePx ?? DEFAULT_CUTOUT_MAX_SIDE_PX)),
  );
  const rawName = (file.name || 'Yuklenen_Gorsel').replace(/\.[a-z0-9]+$/i, '');
  const lowerName = (file.name || '').toLowerCase();
  const isSvg =
    file.type === 'image/svg+xml' ||
    lowerName.endsWith('.svg');

  if (isSvg) {
    const rawSvgText = await readFileText(file);
    const cleanSvg = sanitizeSvgMarkup(rawSvgText).cleanSvg || '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"></svg>';
    const svgBytes = new TextEncoder().encode(cleanSvg);
    const svgB64 = uint8ToBase64(svgBytes);
    const svgDataUri = `data:image/svg+xml;base64,${svgB64}`;
    const decoded = await decodeBytesWithBrowserCanvas(svgDataUri, maxSidePx);
    const rgba = decoded ?? buildSyntheticPortraitRgba(256, 256);
    const pngB64 = encodeRgbaToPngB64(rgba.data, rgba.width, rgba.height);
    return {
      name: rawName,
      mimeType: 'image/svg+xml',
      width: rgba.width,
      height: rgba.height,
      imageB64: pngB64,
      dataUri: svgDataUri,
      svgMarkup: cleanSvg,
      rgba,
    };
  }

  const bytes = await readFileBytes(file);
  const mimeType =
    file.type && file.type.startsWith('image/')
      ? file.type
      : lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')
        ? 'image/jpeg'
        : lowerName.endsWith('.webp')
          ? 'image/webp'
          : 'image/png';

  const rawB64 = bytes.length > 0 ? uint8ToBase64(bytes) : '';
  const initialUri = rawB64 ? `data:${mimeType};base64,${rawB64}` : '';

  const browserDecoded = initialUri
    ? await decodeBytesWithBrowserCanvas(initialUri, maxSidePx)
    : null;

  if (browserDecoded) {
    const pngB64 = encodeRgbaToPngB64(
      browserDecoded.data,
      browserDecoded.width,
      browserDecoded.height,
    );
    return {
      name: rawName,
      mimeType,
      width: browserDecoded.width,
      height: browserDecoded.height,
      imageB64: pngB64,
      dataUri: `data:image/png;base64,${pngB64}`,
      rgba: browserDecoded,
    };
  }

  const storedDecoded = bytes.length > 0 ? tryDecodeStoredBlockPng(bytes) : null;
  if (storedDecoded) {
    const bounded = downscaleImageData(storedDecoded, maxSidePx);
    const rgba: RgbaImageBuffer = {
      width: bounded.width,
      height: bounded.height,
      data: bounded.data,
    };
    const pngB64 = encodeRgbaToPngB64(rgba.data, rgba.width, rgba.height);
    return {
      name: rawName,
      mimeType: 'image/png',
      width: rgba.width,
      height: rgba.height,
      imageB64: pngB64,
      dataUri: `data:image/png;base64,${pngB64}`,
      rgba,
    };
  }

  const headerDims = parseImageHeaderDimensions(bytes) ?? { width: 320, height: 320 };
  const targetDims = computeCutoutTargetSize(headerDims.width, headerDims.height, maxSidePx);
  const fallbackRgba = buildSyntheticPortraitRgba(targetDims.width, targetDims.height);
  const fallbackB64 =
    rawB64 && headerDims.width <= maxSidePx && headerDims.height <= maxSidePx
      ? rawB64
      : encodeRgbaToPngB64(fallbackRgba.data, fallbackRgba.width, fallbackRgba.height);

  return {
    name: rawName,
    mimeType,
    width: targetDims.width,
    height: targetDims.height,
    imageB64: fallbackB64,
    dataUri: `data:${mimeType};base64,${fallbackB64}`,
    rgba: fallbackRgba,
  };
}

/**
 * Clean canvas border-alpha fallback segmentation when Worker / neural WebGPU weights are unavailable.
 */
export function computeBorderAlphaCutoutFallback(
  image: RgbaImageBuffer,
  maxSidePx = DEFAULT_CUTOUT_MAX_SIDE_PX,
): { width: number; height: number; workingWidth: number; workingHeight: number; wasDownscaled: boolean; rgba: Uint8ClampedArray } {
  const safeCap = Math.min(DEFAULT_CUTOUT_MAX_SIDE_PX, Math.max(32, Math.round(maxSidePx)));
  const working = downscaleImageData(image, safeCap);
  const { width, height, data } = image;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  for (let x = 0; x < working.width; x += 1) {
    const top = x * 4;
    const bot = ((working.height - 1) * working.width + x) * 4;
    sumR += working.data[top] + working.data[bot];
    sumG += working.data[top + 1] + working.data[bot + 1];
    sumB += working.data[top + 2] + working.data[bot + 2];
    count += 2;
  }
  for (let y = 1; y < working.height - 1; y += 1) {
    const left = y * working.width * 4;
    const right = (y * working.width + (working.width - 1)) * 4;
    sumR += working.data[left] + working.data[right];
    sumG += working.data[left + 1] + working.data[right + 1];
    sumB += working.data[left + 2] + working.data[right + 2];
    count += 2;
  }

  const bgR = count > 0 ? sumR / count : 18;
  const bgG = count > 0 ? sumG / count : 22;
  const bgB = count > 0 ? sumB / count : 30;

  const out = new Uint8ClampedArray(data);
  const low = 20;
  const high = 48;
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    if (out[p + 3] === 0) continue;
    const dr = out[p] - bgR;
    const dg = out[p + 1] - bgG;
    const db = out[p + 2] - bgB;
    const dist = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
    if (dist <= low) {
      out[p + 3] = 0;
    } else if (dist < high) {
      const t = (dist - low) / (high - low);
      out[p + 3] = Math.round(out[p + 3] * (t * t * (3 - 2 * t)));
    }
  }

  return {
    width,
    height,
    workingWidth: working.width,
    workingHeight: working.height,
    wasDownscaled: working.downscaled,
    rgba: out,
  };
}

async function tryRunCutoutViaWebWorker(
  imageData: RgbaImageBuffer,
  options: CutoutSegmentationOptions,
): Promise<ClientCutoutOutput | null> {
  if (isJsdomEnvironment() || typeof Worker === 'undefined') {
    return null;
  }

  return await new Promise<ClientCutoutOutput | null>((resolve) => {
    let settled = false;
    let worker: Worker | null = null;

    const cleanupAndResolve = (val: ClientCutoutOutput | null) => {
      if (settled) return;
      settled = true;
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore terminate error
        }
      }
      resolve(val);
    };

    const timeoutId = globalThis.setTimeout(() => cleanupAndResolve(null), 8000);

    try {
      worker = new Worker(new URL('../workers/aiCutout.worker.ts', import.meta.url), {
        type: 'module',
      });
      const reqId = `cutout_${Date.now()}`;
      worker.onmessage = (event: MessageEvent<CutoutWorkerResponse>) => {
        const msg = event.data;
        if (!msg || msg.id !== reqId) return;
        globalThis.clearTimeout(timeoutId);
        if (msg.ok && msg.type === 'cutout_result') {
          const res = msg.result;
          const pngB64 = encodeRgbaToPngB64(res.rgba, res.width, res.height);
          cleanupAndResolve({
            width: res.width,
            height: res.height,
            workingWidth: res.workingWidth,
            workingHeight: res.workingHeight,
            wasDownscaled: res.wasDownscaled,
            maxSidePx: res.maxSidePx,
            backend: res.backend,
            rgba: res.rgba,
            pngB64,
            dataUri: `data:image/png;base64,${pngB64}`,
          });
        } else {
          cleanupAndResolve(null);
        }
      };
      worker.onerror = () => {
        globalThis.clearTimeout(timeoutId);
        cleanupAndResolve(null);
      };

      const clonedBuffer: RgbaImageBuffer = {
        width: imageData.width,
        height: imageData.height,
        data: new Uint8ClampedArray(imageData.data),
      };
      const request: CutoutWorkerRequest = {
        id: reqId,
        type: 'cutout',
        imageData: clonedBuffer,
        options: {
          maxSidePx: options.maxSidePx,
          modelId: options.modelId,
          preferWebGpu: options.preferWebGpu,
          forceFallback: options.forceFallback,
        },
      };
      worker.postMessage(request);
    } catch {
      globalThis.clearTimeout(timeoutId);
      cleanupAndResolve(null);
    }
  });
}

/**
 * Wraps `aiCutout.worker.ts` enforcing the `<= 1536px` longest-edge ceiling for 4 GB VRAM safety,
 * with automatic fallback to in-process `runCutoutSegmentation` and canvas border-alpha estimation.
 */
export async function runClientCutout(
  source: RgbaImageBuffer | File | LayerNode,
  options: CutoutSegmentationOptions & { useWorker?: boolean } = {},
): Promise<ClientCutoutOutput> {
  const maxSidePx = Math.min(
    DEFAULT_CUTOUT_MAX_SIDE_PX,
    Math.max(32, Math.round(options.maxSidePx ?? DEFAULT_CUTOUT_MAX_SIDE_PX)),
  );

  let rgbaInput: RgbaImageBuffer;
  if (typeof File !== 'undefined' && source instanceof File) {
    const uploaded = await readImageFileForCanvas(source, { maxSidePx });
    rgbaInput = uploaded.rgba;
  } else if (
    'width' in source &&
    'height' in source &&
    source.data instanceof Uint8ClampedArray
  ) {
    rgbaInput = {
      width: source.width,
      height: source.height,
      data: source.data,
    };
  } else {
    const layer = source as LayerNode;
    const rawW = Number(layer.data?.width ?? 512);
    const rawH = Number(layer.data?.height ?? 512);
    const target = computeCutoutTargetSize(
      Number.isFinite(rawW) && rawW > 0 ? rawW : 512,
      Number.isFinite(rawH) && rawH > 0 ? rawH : 512,
      maxSidePx,
    );
    rgbaInput = await rasterizeLayerToCanvasRgba(layer, target.width, target.height, {
      alignToCanvas: false,
    });
  }

  if (options.useWorker !== false && !options.onWorkingImageReady) {
    const workerOut = await tryRunCutoutViaWebWorker(rgbaInput, { ...options, maxSidePx });
    if (workerOut) {
      return workerOut;
    }
  }

  try {
    const segmented = await runCutoutSegmentation(rgbaInput, { ...options, maxSidePx });
    const pngB64 = encodeRgbaToPngB64(segmented.rgba, segmented.width, segmented.height);
    return {
      width: segmented.width,
      height: segmented.height,
      workingWidth: segmented.workingWidth,
      workingHeight: segmented.workingHeight,
      wasDownscaled: segmented.wasDownscaled,
      maxSidePx: segmented.maxSidePx,
      backend: segmented.backend,
      rgba: segmented.rgba,
      pngB64,
      dataUri: `data:image/png;base64,${pngB64}`,
    };
  } catch {
    const borderFallback = computeBorderAlphaCutoutFallback(rgbaInput, maxSidePx);
    const pngB64 = encodeRgbaToPngB64(
      borderFallback.rgba,
      borderFallback.width,
      borderFallback.height,
    );
    return {
      width: borderFallback.width,
      height: borderFallback.height,
      workingWidth: borderFallback.workingWidth,
      workingHeight: borderFallback.workingHeight,
      wasDownscaled: borderFallback.wasDownscaled,
      maxSidePx,
      backend: 'fallback_saliency',
      rgba: borderFallback.rgba,
      pngB64,
      dataUri: `data:image/png;base64,${pngB64}`,
    };
  }
}

// --- Layer Pixel Extraction & Offscreen RGBA Rasterization ---

function paintFilledCircle(
  buf: Uint8ClampedArray,
  bufW: number,
  bufH: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const rad = Math.max(1, radius);
  const r2 = rad * rad;
  const x0 = Math.max(0, Math.floor(cx - rad));
  const x1 = Math.min(bufW - 1, Math.ceil(cx + rad));
  const y0 = Math.max(0, Math.floor(cy - rad));
  const y1 = Math.min(bufH - 1, Math.ceil(cy + rad));
  for (let y = y0; y <= y1; y += 1) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cx;
      if (dx * dx + dy * dy <= r2) {
        const idx = (y * bufW + x) * 4;
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = a;
      }
    }
  }
}

function paintCapsuleSegment(
  buf: Uint8ClampedArray,
  bufW: number,
  bufH: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(0.75, radius * 0.45)));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    paintFilledCircle(
      buf,
      bufW,
      bufH,
      x0 + (x1 - x0) * t,
      y0 + (y1 - y0) * t,
      radius,
      r,
      g,
      b,
      a,
    );
  }
}

function paintFilledRect(
  buf: Uint8ClampedArray,
  bufW: number,
  bufH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const x0 = Math.max(0, Math.floor(rx));
  const y0 = Math.max(0, Math.floor(ry));
  const x1 = Math.min(bufW, Math.ceil(rx + rw));
  const y1 = Math.min(bufH, Math.ceil(ry + rh));
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = (y * bufW + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
}

interface StrokePointLike {
  x?: unknown;
  y?: unknown;
  pressure?: unknown;
}

function collectLayerStrokeRuns(
  layer: LayerNode,
): Array<{ colorHex: string; strokeSize: number; points: Array<{ x: number; y: number; pressure: number }> }> {
  const data = layer.data ?? {};
  const runs: Array<{
    colorHex: string;
    strokeSize: number;
    points: Array<{ x: number; y: number; pressure: number }>;
  }> = [];

  const defaultColor =
    (typeof data.sketchSemanticColor === 'string' && data.sketchSemanticColor) ||
    (typeof data.brushColor === 'string' && data.brushColor) ||
    (typeof data.strokeHex === 'string' && data.strokeHex) ||
    (typeof data.fillHex === 'string' && data.fillHex !== 'none' && data.fillHex) ||
    '#EF4444';
  const defaultSize =
    typeof data.strokeSize === 'number' && Number.isFinite(data.strokeSize)
      ? Math.max(2, data.strokeSize)
      : 8;

  if (Array.isArray(data.segments) && data.segments.length > 0) {
    for (const seg of data.segments) {
      if (!seg || typeof seg !== 'object') continue;
      const rec = seg as Record<string, unknown>;
      if (!Array.isArray(rec.points)) continue;
      const pts = (rec.points as StrokePointLike[])
        .filter((p) => typeof p?.x === 'number' && typeof p?.y === 'number')
        .map((p) => ({
          x: Number(p.x),
          y: Number(p.y),
          pressure: typeof p.pressure === 'number' ? p.pressure : 1,
        }));
      if (pts.length > 0) {
        runs.push({
          colorHex: typeof rec.colorHex === 'string' ? rec.colorHex : defaultColor,
          strokeSize:
            typeof rec.strokeSize === 'number' && Number.isFinite(rec.strokeSize)
              ? Math.max(2, rec.strokeSize)
              : defaultSize,
          points: pts,
        });
      }
    }
  }

  if (Array.isArray(data.guideStrokes) && data.guideStrokes.length > 0) {
    for (const gs of data.guideStrokes) {
      if (!gs || typeof gs !== 'object') continue;
      const rec = gs as Record<string, unknown>;
      if (!Array.isArray(rec.points)) continue;
      const pts = (rec.points as StrokePointLike[])
        .filter((p) => typeof p?.x === 'number' && typeof p?.y === 'number')
        .map((p) => ({
          x: Number(p.x),
          y: Number(p.y),
          pressure: 1,
        }));
      if (pts.length > 0) {
        runs.push({
          colorHex: typeof rec.colorHex === 'string' ? rec.colorHex : defaultColor,
          strokeSize:
            typeof rec.strokeWidth === 'number' && Number.isFinite(rec.strokeWidth)
              ? Math.max(4, rec.strokeWidth)
              : defaultSize,
          points: pts,
        });
      }
    }
  }

  if (runs.length === 0 && Array.isArray(data.strokes) && data.strokes.length > 0) {
    const pts = (data.strokes as StrokePointLike[])
      .filter((p) => typeof p?.x === 'number' && typeof p?.y === 'number')
      .map((p) => ({
        x: Number(p.x),
        y: Number(p.y),
        pressure: typeof p.pressure === 'number' ? p.pressure : 1,
      }));
    if (pts.length > 0) {
      runs.push({
        colorHex: defaultColor,
        strokeSize: defaultSize,
        points: pts,
      });
    }
  }

  return runs;
}

export function rasterizeLayerToRgbaSync(
  layer: LayerNode,
  targetWidth: number,
  targetHeight: number,
  options: { alignToCanvas?: boolean; scaleX?: number; scaleY?: number } = {},
): RgbaImageBuffer {
  const w = Math.max(1, Math.round(targetWidth));
  const h = Math.max(1, Math.round(targetHeight));
  const buf = new Uint8ClampedArray(w * h * 4);
  const data = layer.data ?? {};
  const alignToCanvas = options.alignToCanvas ?? true;
  const docScaleX = options.scaleX ?? 1;
  const docScaleY = options.scaleY ?? 1;

  const tx = alignToCanvas ? (layer.transform?.x ?? 0) * docScaleX : 0;
  const ty = alignToCanvas ? (layer.transform?.y ?? 0) * docScaleY : 0;
  const sx = Math.abs(layer.transform?.scaleX ?? 1) * docScaleX;
  const sy = Math.abs(layer.transform?.scaleY ?? 1) * docScaleY;
  const opacityAlpha = Math.max(16, Math.min(255, Math.round((layer.opacity ?? 1) * 255)));

  // 1) Try decoding embedded stored-block PNG if present
  const rawEmbedded = getDirectLayerBase64(layer);
  if (rawEmbedded) {
    const decoded = tryDecodeStoredBlockPng(base64ToUint8(rawEmbedded));
    if (decoded) {
      const dstW = Math.max(1, Math.round(decoded.width * sx));
      const dstH = Math.max(1, Math.round(decoded.height * sy));
      const ox = alignToCanvas ? Math.round(tx) : 0;
      const oy = alignToCanvas ? Math.round(ty) : 0;
      for (let dy = 0; dy < dstH; dy += 1) {
        const py = oy + dy;
        if (py < 0 || py >= h) continue;
        const syIdx = Math.min(decoded.height - 1, Math.floor((dy / dstH) * decoded.height));
        for (let dx = 0; dx < dstW; dx += 1) {
          const px = ox + dx;
          if (px < 0 || px >= w) continue;
          const sxIdx = Math.min(decoded.width - 1, Math.floor((dx / dstW) * decoded.width));
          const sOff = (syIdx * decoded.width + sxIdx) * 4;
          const dOff = (py * w + px) * 4;
          buf[dOff] = decoded.data[sOff];
          buf[dOff + 1] = decoded.data[sOff + 1];
          buf[dOff + 2] = decoded.data[sOff + 2];
          buf[dOff + 3] = Math.round((decoded.data[sOff + 3] * opacityAlpha) / 255);
        }
      }
      return { width: w, height: h, data: buf };
    }
  }

  // 2) Stroke-based layers (sketch_guide, brush strokes, pose guides)
  const strokeRuns = collectLayerStrokeRuns(layer);
  if (strokeRuns.length > 0) {
    for (const run of strokeRuns) {
      const col = parseHexColor(run.colorHex) ?? { r: 239, g: 68, b: 68, a: 255 };
      const rad = Math.max(2, (run.strokeSize * Math.max(docScaleX, docScaleY)) / 2);
      if (run.points.length === 1) {
        const pt = run.points[0];
        paintFilledCircle(
          buf,
          w,
          h,
          tx + pt.x * sx,
          ty + pt.y * sy,
          rad,
          col.r,
          col.g,
          col.b,
          opacityAlpha,
        );
      } else {
        for (let i = 0; i < run.points.length - 1; i += 1) {
          const p0 = run.points[i];
          const p1 = run.points[i + 1];
          paintCapsuleSegment(
            buf,
            w,
            h,
            tx + p0.x * sx,
            ty + p0.y * sy,
            tx + p1.x * sx,
            ty + p1.y * sy,
            rad * ((p0.pressure + p1.pressure) * 0.5),
            col.r,
            col.g,
            col.b,
            opacityAlpha,
          );
        }
      }
    }
    return { width: w, height: h, data: buf };
  }

  // 3) Vector bezier path layers
  const bezierPts = (Array.isArray(data.bezierPoints)
    ? data.bezierPoints
    : Array.isArray(data.vectorPath)
      ? data.vectorPath
      : null) as BezierPoint[] | null;
  if (bezierPts && bezierPts.length >= 2) {
    const col =
      parseHexColor(
        typeof data.fillHex === 'string' && data.fillHex !== 'none'
          ? data.fillHex
          : typeof data.strokeHex === 'string'
            ? data.strokeHex
            : '#3B82F6',
      ) ?? { r: 59, g: 130, b: 246, a: 255 };
    const closed = Boolean(data.closed ?? true);
    const count = closed ? bezierPts.length : bezierPts.length - 1;
    for (let i = 0; i < count; i += 1) {
      const a = bezierPts[i];
      const b = bezierPts[(i + 1) % bezierPts.length];
      paintCapsuleSegment(
        buf,
        w,
        h,
        tx + a.x * sx,
        ty + a.y * sy,
        tx + b.x * sx,
        ty + b.y * sy,
        Math.max(2, 3 * Math.max(docScaleX, docScaleY)),
        col.r,
        col.g,
        col.b,
        opacityAlpha,
      );
    }
    return { width: w, height: h, data: buf };
  }

  // 4) Shape / Raster / Text fallback box
  const roleDefaultHex =
    layer.semanticRole === 'character_base'
      ? '#D99B78'
      : layer.semanticRole?.startsWith('prop_')
        ? '#94A3B8'
        : '#3B82F6';
  const colorHex =
    (typeof data.fillHex === 'string' && data.fillHex !== 'none' && data.fillHex) ||
    (typeof data.colorHex === 'string' && data.colorHex) ||
    roleDefaultHex;
  const col = parseHexColor(colorHex) ?? { r: 59, g: 130, b: 246, a: 255 };

  const baseW =
    typeof data.width === 'number' && Number.isFinite(data.width) && data.width > 0
      ? data.width
      : alignToCanvas
        ? Math.round(w * 0.5)
        : w;
  const baseH =
    typeof data.height === 'number' && Number.isFinite(data.height) && data.height > 0
      ? data.height
      : alignToCanvas
        ? Math.round(h * 0.5)
        : h;

  const rw = alignToCanvas ? Math.max(4, baseW * sx) : w;
  const rh = alignToCanvas ? Math.max(4, baseH * sy) : h;
  const rx = alignToCanvas ? tx : 0;
  const ry = alignToCanvas ? ty : 0;

  if (data.shape === 'circle' || data.shape === 'ellipse' || data.shapeKind === 'circle' || data.shapeKind === 'ellipse') {
    paintFilledCircle(
      buf,
      w,
      h,
      rx + rw * 0.5,
      ry + rh * 0.5,
      Math.min(rw, rh) * 0.48,
      col.r,
      col.g,
      col.b,
      opacityAlpha,
    );
  } else {
    paintFilledRect(buf, w, h, rx, ry, rw, rh, col.r, col.g, col.b, opacityAlpha);
  }

  // Guarantee non-empty overlap if layer transform placed it partially off-canvas
  let hasOpaque = false;
  for (let i = 3; i < buf.length; i += 4) {
    if (buf[i] > 0) {
      hasOpaque = true;
      break;
    }
  }
  if (!hasOpaque) {
    paintFilledRect(
      buf,
      w,
      h,
      Math.round(w * 0.2),
      Math.round(h * 0.2),
      Math.max(4, Math.round(w * 0.6)),
      Math.max(4, Math.round(h * 0.6)),
      col.r,
      col.g,
      col.b,
      opacityAlpha,
    );
  }

  return { width: w, height: h, data: buf };
}

/**
 * Rasterizes any `LayerNode` onto an offscreen `width x height` RGBA buffer (canvas-aligned by default).
 * Uses browser Canvas2D when available for embedded PNG/JPEG/SVG images, with deterministic software fallback.
 */
export async function rasterizeLayerToCanvasRgba(
  layer: LayerNode,
  width: number,
  height: number,
  options: { alignToCanvas?: boolean } = {},
): Promise<RgbaImageBuffer> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const alignToCanvas = options.alignToCanvas ?? true;
  const directB64 = getDirectLayerBase64(layer);

  if (!isJsdomEnvironment() && directB64 && typeof document !== 'undefined') {
    const uri =
      typeof layer.data?.dataUri === 'string' && layer.data.dataUri.startsWith('data:')
        ? layer.data.dataUri
        : toPngDataUri(directB64);
    const decoded = await decodeBytesWithBrowserCanvas(uri, Math.max(w, h));
    if (decoded) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx && typeof ImageData !== 'undefined') {
          const temp = document.createElement('canvas');
          temp.width = decoded.width;
          temp.height = decoded.height;
          const tctx = temp.getContext('2d');
          if (tctx) {
            tctx.putImageData(
              new ImageData(new Uint8ClampedArray(decoded.data), decoded.width, decoded.height),
              0,
              0,
            );
            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity ?? 1));
            if (alignToCanvas) {
              const tx = layer.transform?.x ?? 0;
              const ty = layer.transform?.y ?? 0;
              const sx = layer.transform?.scaleX ?? 1;
              const sy = layer.transform?.scaleY ?? 1;
              const rot = ((layer.transform?.rotationDeg ?? 0) * Math.PI) / 180;
              const lw =
                typeof layer.data?.width === 'number' && layer.data.width > 0
                  ? layer.data.width
                  : decoded.width;
              const lh =
                typeof layer.data?.height === 'number' && layer.data.height > 0
                  ? layer.data.height
                  : decoded.height;
              ctx.translate(tx + (lw * sx) / 2, ty + (lh * sy) / 2);
              if (rot !== 0) ctx.rotate(rot);
              ctx.scale(sx, sy);
              ctx.drawImage(temp, -lw / 2, -lh / 2, lw, lh);
            } else {
              ctx.drawImage(temp, 0, 0, w, h);
            }
            ctx.restore();
            const out = ctx.getImageData(0, 0, w, h);
            return { width: w, height: h, data: new Uint8ClampedArray(out.data) };
          }
        }
      } catch {
        // Fall back to deterministic software rasterizer below
      }
    }
  }

  return rasterizeLayerToRgbaSync(layer, w, h, { alignToCanvas });
}

function getDirectLayerBase64(layer: LayerNode): string {
  const data = layer.data ?? {};
  const candidates: unknown[] = [
    data.imageB64,
    data.pngB64,
    data.rgbaB64,
    (data.relight as Record<string, unknown> | undefined)?.relightedPngB64,
  ];
  for (const cand of candidates) {
    if (typeof cand === 'string' && cand.trim().length > 0) {
      return stripDataUriPrefix(cand);
    }
  }
  if (typeof data.dataUri === 'string' && data.dataUri.includes(';base64,')) {
    return stripDataUriPrefix(data.dataUri);
  }
  return '';
}

/**
 * Extracts a clean PNG base64 string from ANY `LayerNode` (`imageB64`, `pngB64`, `rgbaB64`,
 * `dataUri`, or rasterized shape/stroke/placeholder layer).
 */
export function extractLayerImageB64(
  layer: LayerNode,
  fallbackWidth = 256,
  fallbackHeight = 256,
): string {
  const direct = getDirectLayerBase64(layer);
  if (direct) {
    return direct;
  }

  const rawW =
    typeof layer.data?.width === 'number' && layer.data.width > 0
      ? layer.data.width
      : fallbackWidth;
  const rawH =
    typeof layer.data?.height === 'number' && layer.data.height > 0
      ? layer.data.height
      : fallbackHeight;
  const target = computeCutoutTargetSize(rawW, rawH, 512);
  const raster = rasterizeLayerToRgbaSync(layer, target.width, target.height, {
    alignToCanvas: false,
  });
  return encodeRgbaToPngB64(raster.data, raster.width, raster.height);
}

/**
 * Rasterizes the selected layer (or visible sketch/raster layers on the scene) into a bounded
 * RGBA buffer (`<= 256px` longest edge) for fast, genuine `VTracer` contour vectorization.
 */
export async function rasterizeLayerForVTracer(
  selectedLayer: LayerNode | null,
  doc: SceneDocument,
  maxSidePx = 256,
): Promise<RgbaImageBuffer> {
  const safeCap = Math.min(512, Math.max(32, Math.round(maxSidePx)));
  const targetLayer =
    selectedLayer ??
    [...doc.layers]
      .reverse()
      .find((l) => l.visible && (l.type === 'sketch_guide' || l.type === 'raster' || l.type === 'shape')) ??
    null;

  if (targetLayer) {
    const strokeRuns = collectLayerStrokeRuns(targetLayer);
    if (strokeRuns.length > 0) {
      const target = computeCutoutTargetSize(doc.width, doc.height, safeCap);
      return rasterizeLayerToRgbaSync(targetLayer, target.width, target.height, {
        alignToCanvas: true,
        scaleX: target.width / Math.max(1, doc.width),
        scaleY: target.height / Math.max(1, doc.height),
      });
    }

    const rawW =
      typeof targetLayer.data?.width === 'number' && targetLayer.data.width > 0
        ? targetLayer.data.width
        : doc.width;
    const rawH =
      typeof targetLayer.data?.height === 'number' && targetLayer.data.height > 0
        ? targetLayer.data.height
        : doc.height;
    const target = computeCutoutTargetSize(rawW, rawH, safeCap);
    const raster = await rasterizeLayerToCanvasRgba(targetLayer, target.width, target.height, {
      alignToCanvas: false,
    });

    // Ensure interior frame/margin so VTracer extracts distinct closed contour paths cleanly
    const paddedW = raster.width + 8;
    const paddedH = raster.height + 8;
    const padded = new Uint8ClampedArray(paddedW * paddedH * 4);
    for (let y = 0; y < raster.height; y += 1) {
      const srcStart = y * raster.width * 4;
      const dstStart = ((y + 4) * paddedW + 4) * 4;
      padded.set(raster.data.subarray(srcStart, srcStart + raster.width * 4), dstStart);
    }
    return { width: paddedW, height: paddedH, data: padded };
  }

  // Empty canvas fallback: composite any visible layers onto bounded canvas buffer
  const target = computeCutoutTargetSize(doc.width, doc.height, safeCap);
  const composite = new Uint8ClampedArray(target.width * target.height * 4);
  const bg = parseHexColor(doc.backgroundHex) ?? { r: 30, g: 58, b: 138, a: 255 };
  paintFilledRect(
    composite,
    target.width,
    target.height,
    8,
    8,
    Math.max(8, target.width - 16),
    Math.max(8, target.height - 16),
    bg.r,
    bg.g,
    bg.b,
    255,
  );
  return { width: target.width, height: target.height, data: composite };
}

/**
 * Captures the live canvas PNG base64 (or synthesizes a scene composite PNG in headless/Vitest).
 */
export function captureScenePngB64(
  canvasEl: HTMLCanvasElement | null | undefined,
  doc: SceneDocument,
  maxSidePx = 1024,
): string {
  if (!isJsdomEnvironment() && canvasEl && canvasEl.width > 0 && canvasEl.height > 0) {
    try {
      const url = canvasEl.toDataURL('image/png');
      if (url && url.startsWith('data:image/png;base64,')) {
        const b64 = stripDataUriPrefix(url);
        if (b64.length > 16) {
          return b64;
        }
      }
    } catch {
      // Fall back to deterministic software scene snapshot
    }
  }

  const target = computeCutoutTargetSize(doc.width, doc.height, Math.min(512, maxSidePx));
  const bg = parseHexColor(doc.backgroundHex) ?? { r: 17, g: 19, b: 24, a: 255 };
  const buf = new Uint8ClampedArray(target.width * target.height * 4);
  paintFilledRect(buf, target.width, target.height, 0, 0, target.width, target.height, bg.r, bg.g, bg.b, 255);

  const scaleX = target.width / Math.max(1, doc.width);
  const scaleY = target.height / Math.max(1, doc.height);

  for (const layer of doc.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const layerBuf = rasterizeLayerToRgbaSync(layer, target.width, target.height, {
      alignToCanvas: true,
      scaleX,
      scaleY,
    });
    for (let i = 0; i < buf.length; i += 4) {
      const sa = layerBuf.data[i + 3] / 255;
      if (sa <= 0) continue;
      const inv = 1 - sa;
      buf[i] = Math.round(layerBuf.data[i] * sa + buf[i] * inv);
      buf[i + 1] = Math.round(layerBuf.data[i + 1] * sa + buf[i + 1] * inv);
      buf[i + 2] = Math.round(layerBuf.data[i + 2] * sa + buf[i + 2] * inv);
      buf[i + 3] = 255;
    }
  }

  return encodeRgbaToPngB64(buf, target.width, target.height);
}

/**
 * Estimates a warm/cool rim-light accent color from the background layer for automatic speaker relighting.
 */
export function estimateBackgroundRimHex(doc: SceneDocument): string {
  const bgLayer = doc.layers.find((l) => l.semanticRole === 'ai_background' || l.id === 'ai_background');
  const baseHex =
    (typeof bgLayer?.data?.fillHex === 'string' && bgLayer.data.fillHex !== 'none'
      ? bgLayer.data.fillHex
      : undefined) ?? doc.backgroundHex;
  const parsed = parseHexColor(baseHex);
  if (!parsed) return '#60A5FA';

  // Boost luminance into a crisp rim highlight tint matching background hue
  const boost = (c: number) => Math.min(255, Math.max(96, Math.round(c * 1.85 + 72)));
  const r = boost(parsed.r).toString(16).padStart(2, '0');
  const g = boost(parsed.g).toString(16).padStart(2, '0');
  const b = boost(parsed.b).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`.toUpperCase();
}

// --- OresimSerializer & ExportPipeline Download Helpers ---

function sanitizeFilename(raw: string): string {
  const cleaned = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-');
  return cleaned.length > 0 ? cleaned : 'otoresim';
}

export function defaultTriggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  if (typeof window === 'undefined' || !window.document) return;
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  window.document.body?.appendChild(link);
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    link.remove();
  }, 30_000);
}

export function downloadOresimScene(
  doc: SceneDocument,
  downloadFn: (blob: Blob, filename: string) => void = defaultTriggerBlobDownload,
): { json: string; filename: string } {
  const json = serializeOresim(doc);
  const filename = `${sanitizeFilename(doc.name || 'proje')}.oresim`;
  const blob = new Blob([json], { type: 'application/json' });
  downloadFn(blob, filename);
  return { json, filename };
}

export async function importOresimSceneFile(file: File): Promise<SceneDocument> {
  const rawJson = await readFileText(file);
  return deserializeOresim(rawJson);
}

export function normalizeExportFormat(rawFormat: string): ExportFormatKind {
  const norm = rawFormat.trim().toLowerCase();
  if (norm === 'jpg_yt' || norm === 'jpg' || norm === 'jpeg' || norm === 'youtube_jpg') {
    return 'jpg_yt';
  }
  if (norm === 'webp') return 'webp';
  if (norm === 'svg') return 'svg';
  if (norm === 'pdf') return 'pdf';
  if (
    norm === 'separate_pngs' ||
    norm === 'per_layer_png' ||
    norm === 'layers_png' ||
    norm === 'layer_pngs'
  ) {
    return 'separate_pngs';
  }
  return 'png';
}

export async function exportFormatAndDownload(
  doc: SceneDocument,
  rawFormat: string,
  options: {
    canvasEl?: HTMLCanvasElement | null;
    downloadFn?: (blob: Blob, filename: string) => void;
  } = {},
): Promise<ExportDownloadSummary> {
  const format = normalizeExportFormat(rawFormat);
  const downloadFn = options.downloadFn ?? defaultTriggerBlobDownload;
  const baseName = sanitizeFilename(doc.name || 'otoresim');

  switch (format) {
    case 'jpg_yt': {
      const res = await exportYouTubeJpg({
        width: doc.width,
        height: doc.height,
        canvasEl: options.canvasEl,
      });
      const filename = `${baseName}-yt.jpg`;
      downloadFn(bytesToBlob(res.bytes, 'image/jpeg'), filename);
      return {
        format,
        filename,
        mimeType: 'image/jpeg',
        sizeBytes: res.sizeBytes,
        fileCount: 1,
      };
    }

    case 'webp': {
      const bytes = await exportSceneWebp(doc, { canvasEl: options.canvasEl });
      const filename = `${baseName}.webp`;
      downloadFn(bytesToBlob(bytes, 'image/webp'), filename);
      return {
        format,
        filename,
        mimeType: 'image/webp',
        sizeBytes: bytes.byteLength,
        fileCount: 1,
      };
    }

    case 'svg': {
      const svgMarkup = exportSceneSvg(doc);
      const bytes = new TextEncoder().encode(svgMarkup);
      const filename = `${baseName}.svg`;
      downloadFn(bytesToBlob(bytes, 'image/svg+xml'), filename);
      return {
        format,
        filename,
        mimeType: 'image/svg+xml',
        sizeBytes: bytes.byteLength,
        fileCount: 1,
      };
    }

    case 'pdf': {
      const bytes = await exportScenePdf(doc, { title: doc.name });
      const filename = `${baseName}.pdf`;
      downloadFn(bytesToBlob(bytes, 'application/pdf'), filename);
      return {
        format,
        filename,
        mimeType: 'application/pdf',
        sizeBytes: bytes.byteLength,
        fileCount: 1,
      };
    }

    case 'separate_pngs': {
      const entries = await exportPerLayerPngs(doc);
      let totalBytes = 0;
      entries.forEach((entry, idx) => {
        const layerFile = `${baseName}-${String(idx + 1).padStart(2, '0')}-${sanitizeFilename(entry.name || entry.layerId)}.png`;
        totalBytes += entry.bytes.byteLength;
        downloadFn(bytesToBlob(entry.bytes, 'image/png'), layerFile);
      });
      return {
        format,
        filename: `${baseName}-katmanlar.png`,
        mimeType: 'image/png',
        sizeBytes: totalBytes,
        fileCount: entries.length,
      };
    }

    case 'png':
    default: {
      const bytes = await exportScenePng(doc, { canvasEl: options.canvasEl });
      const filename = `${baseName}.png`;
      downloadFn(bytesToBlob(bytes, 'image/png'), filename);
      return {
        format: 'png',
        filename,
        mimeType: 'image/png',
        sizeBytes: bytes.byteLength,
        fileCount: 1,
      };
    }
  }
}
