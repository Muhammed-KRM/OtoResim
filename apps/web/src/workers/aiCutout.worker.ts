/**
 * Client-side WebGPU / WASM AI Cutout Web Worker (T11).
 *
 * Enforces the <= 1536px longest-edge memory ceiling for 4 GB VRAM / 16 GB RAM safety:
 * 1. Downscales high-resolution inputs (e.g. 4000x3000 -> 1536x1152) before segmentation.
 * 2. Attempts lazy dynamic @huggingface/transformers (WebGPU -> WASM) segmentation when available.
 * 3. Falls back deterministically to foreground/saliency alpha matte estimation in CPU/Node/Vitest
 *    environments without downloaded weights.
 * 4. Upscales the resulting alpha mask back to the full original resolution without mutating the
 *    caller's RGBA buffer in-place.
 */

export const DEFAULT_CUTOUT_MAX_SIDE_PX = 1536;
export const DEFAULT_CUTOUT_MODEL_ID = 'briaai/RMBG-1.4';

export interface RgbaImageBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CutoutTargetSize {
  width: number;
  height: number;
  scale: number;
  downscaled: boolean;
}

export interface DownscaledImageResult extends RgbaImageBuffer {
  scale: number;
  downscaled: boolean;
}

export type CutoutBackend = 'webgpu' | 'wasm' | 'fallback_saliency';

export interface CutoutSegmentationOptions {
  maxSidePx?: number;
  modelId?: string;
  preferWebGpu?: boolean;
  forceFallback?: boolean;
  onWorkingImageReady?: (working: {
    width: number;
    height: number;
    scale: number;
    downscaled: boolean;
  }) => void;
}

export interface CutoutSegmentationResult {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  alphaMask: Uint8ClampedArray;
  maskWidth: number;
  maskHeight: number;
  workingWidth: number;
  workingHeight: number;
  wasDownscaled: boolean;
  maxSidePx: number;
  backend: CutoutBackend;
  modelId: string;
  durationMs: number;
}

export interface CutoutWorkerRequest {
  id: string;
  type: 'cutout';
  imageData: RgbaImageBuffer;
  options?: CutoutSegmentationOptions;
}

export type CutoutWorkerResponse =
  | {
      id: string;
      type: 'cutout_result';
      ok: true;
      result: CutoutSegmentationResult;
    }
  | {
      id: string;
      type: 'cutout_error';
      ok: false;
      error: string;
    };

function assertPositiveDimension(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number (received ${String(value)})`);
  }
}

function assertValidRgbaBuffer(imageData: RgbaImageBuffer): void {
  assertPositiveDimension('width', imageData.width);
  assertPositiveDimension('height', imageData.height);
  if (!Number.isInteger(imageData.width) || !Number.isInteger(imageData.height)) {
    throw new Error(
      `RGBA dimensions must be integers (received ${imageData.width}x${imageData.height})`,
    );
  }
  const expectedBytes = imageData.width * imageData.height * 4;
  if (!(imageData.data instanceof Uint8ClampedArray) || imageData.data.length !== expectedBytes) {
    throw new Error(
      `RGBA buffer length mismatch: expected ${expectedBytes} bytes for ${imageData.width}x${imageData.height}, got ${imageData.data?.length ?? 0}`,
    );
  }
}

/**
 * Computes the safe segmentation working dimensions under the <= maxSidePx (default 1536px)
 * longest-edge VRAM/RAM ceiling while preserving aspect ratio.
 */
export function computeCutoutTargetSize(
  width: number,
  height: number,
  maxSidePx = DEFAULT_CUTOUT_MAX_SIDE_PX,
): CutoutTargetSize {
  assertPositiveDimension('width', width);
  assertPositiveDimension('height', height);
  assertPositiveDimension('maxSidePx', maxSidePx);

  const longestSide = Math.max(width, height);
  if (longestSide <= maxSidePx) {
    return {
      width: Math.round(width),
      height: Math.round(height),
      scale: 1,
      downscaled: false,
    };
  }

  const scale = maxSidePx / longestSide;
  const targetWidth = width >= height ? Math.round(maxSidePx) : Math.max(1, Math.round(width * scale));
  const targetHeight =
    height > width ? Math.round(maxSidePx) : Math.max(1, Math.round(height * scale));

  return {
    width: targetWidth,
    height: targetHeight,
    scale,
    downscaled: true,
  };
}

/**
 * Cleanly downscales an RGBA image buffer so its longest edge is <= maxSidePx using
 * bilinear interpolation. Returns a fresh buffer without mutating the input.
 */
export function downscaleImageData(
  imageData: RgbaImageBuffer,
  maxSidePx = DEFAULT_CUTOUT_MAX_SIDE_PX,
): DownscaledImageResult {
  assertValidRgbaBuffer(imageData);
  const target = computeCutoutTargetSize(imageData.width, imageData.height, maxSidePx);

  if (!target.downscaled) {
    return {
      width: imageData.width,
      height: imageData.height,
      data: new Uint8ClampedArray(imageData.data),
      scale: 1,
      downscaled: false,
    };
  }

  const srcW = imageData.width;
  const srcH = imageData.height;
  const dstW = target.width;
  const dstH = target.height;
  const src = imageData.data;
  const dst = new Uint8ClampedArray(dstW * dstH * 4);

  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  const x0Arr = new Int32Array(dstW);
  const x1Arr = new Int32Array(dstW);
  const wxArr = new Int32Array(dstW);

  for (let x = 0; x < dstW; x += 1) {
    const srcX = Math.min(srcW - 1, Math.max(0, (x + 0.5) * xRatio - 0.5));
    const x0 = Math.floor(srcX);
    x0Arr[x] = x0;
    x1Arr[x] = Math.min(srcW - 1, x0 + 1);
    wxArr[x] = Math.round((srcX - x0) * 256);
  }

  for (let y = 0; y < dstH; y += 1) {
    const srcY = Math.min(srcH - 1, Math.max(0, (y + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(srcY);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const wy = Math.round((srcY - y0) * 256);
    const invWy = 256 - wy;

    const srcRow0 = y0 * srcW * 4;
    const srcRow1 = y1 * srcW * 4;
    const dstRow = y * dstW * 4;

    for (let x = 0; x < dstW; x += 1) {
      const wx = wxArr[x];
      const invWx = 256 - wx;
      const w00 = invWx * invWy;
      const w10 = wx * invWy;
      const w01 = invWx * wy;
      const w11 = wx * wy;

      const idx00 = srcRow0 + x0Arr[x] * 4;
      const idx10 = srcRow0 + x1Arr[x] * 4;
      const idx01 = srcRow1 + x0Arr[x] * 4;
      const idx11 = srcRow1 + x1Arr[x] * 4;
      const dstIdx = dstRow + x * 4;

      dst[dstIdx] = (src[idx00] * w00 + src[idx10] * w10 + src[idx01] * w01 + src[idx11] * w11 + 32768) >>> 16;
      dst[dstIdx + 1] =
        (src[idx00 + 1] * w00 + src[idx10 + 1] * w10 + src[idx01 + 1] * w01 + src[idx11 + 1] * w11 + 32768) >>> 16;
      dst[dstIdx + 2] =
        (src[idx00 + 2] * w00 + src[idx10 + 2] * w10 + src[idx01 + 2] * w01 + src[idx11 + 2] * w11 + 32768) >>> 16;
      dst[dstIdx + 3] =
        (src[idx00 + 3] * w00 + src[idx10 + 3] * w10 + src[idx01 + 3] * w01 + src[idx11 + 3] * w11 + 32768) >>> 16;
    }
  }

  return {
    width: dstW,
    height: dstH,
    data: dst,
    scale: target.scale,
    downscaled: true,
  };
}

/**
 * Upscales a single-channel alpha mask back to the full original resolution using bilinear
 * interpolation and applies it onto a fresh copy of the original RGBA buffer (non-mutating).
 */
export function upscaleAndApplyAlphaMask(
  originalRgba: RgbaImageBuffer,
  maskWidth: number,
  maskHeight: number,
  alphaMask: Uint8Array | Uint8ClampedArray,
): Uint8ClampedArray {
  assertValidRgbaBuffer(originalRgba);
  assertPositiveDimension('maskWidth', maskWidth);
  assertPositiveDimension('maskHeight', maskHeight);

  if (!Number.isInteger(maskWidth) || !Number.isInteger(maskHeight)) {
    throw new Error(`Mask dimensions must be integers (received ${maskWidth}x${maskHeight})`);
  }
  const expectedMaskLen = maskWidth * maskHeight;
  if (alphaMask.length !== expectedMaskLen) {
    throw new Error(
      `Alpha mask length mismatch: expected ${expectedMaskLen} for ${maskWidth}x${maskHeight}, got ${alphaMask.length}`,
    );
  }

  const dstW = originalRgba.width;
  const dstH = originalRgba.height;
  // Clone original pixels so caller buffer is never mutated in-place.
  const output = new Uint8ClampedArray(originalRgba.data);

  if (maskWidth === dstW && maskHeight === dstH) {
    for (let i = 0, p = 3; i < expectedMaskLen; i += 1, p += 4) {
      const origA = output[p];
      const maskA = alphaMask[i];
      output[p] = origA === 255 ? maskA : Math.round((origA * maskA) / 255);
    }
    return output;
  }

  const xRatio = maskWidth / dstW;
  const yRatio = maskHeight / dstH;

  const x0Arr = new Int32Array(dstW);
  const x1Arr = new Int32Array(dstW);
  const wxArr = new Int32Array(dstW);

  for (let x = 0; x < dstW; x += 1) {
    const srcX = Math.min(maskWidth - 1, Math.max(0, (x + 0.5) * xRatio - 0.5));
    const x0 = Math.floor(srcX);
    x0Arr[x] = x0;
    x1Arr[x] = Math.min(maskWidth - 1, x0 + 1);
    wxArr[x] = Math.round((srcX - x0) * 256);
  }

  for (let y = 0; y < dstH; y += 1) {
    const srcY = Math.min(maskHeight - 1, Math.max(0, (y + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(srcY);
    const y1 = Math.min(maskHeight - 1, y0 + 1);
    const wy = Math.round((srcY - y0) * 256);
    const invWy = 256 - wy;

    const maskRow0 = y0 * maskWidth;
    const maskRow1 = y1 * maskWidth;
    let outAlphaIdx = y * dstW * 4 + 3;

    for (let x = 0; x < dstW; x += 1, outAlphaIdx += 4) {
      const x0 = x0Arr[x];
      const x1 = x1Arr[x];
      const wx = wxArr[x];
      const invWx = 256 - wx;

      const top = alphaMask[maskRow0 + x0] * invWx + alphaMask[maskRow0 + x1] * wx;
      const bot = alphaMask[maskRow1 + x0] * invWx + alphaMask[maskRow1 + x1] * wx;
      const upscaled = (top * invWy + bot * wy + 32768) >>> 16;

      const origA = output[outAlphaIdx];
      output[outAlphaIdx] = origA === 255 ? upscaled : ((origA * upscaled + 127) / 255) | 0;
    }
  }

  return output;
}

/**
 * Deterministic foreground/saliency alpha matte fallback used when WebGPU/WASM neural
 * segmentation weights are unavailable (e.g., offline Vitest/Node/CPU runs).
 */
export function computeDeterministicSaliencyMask(working: RgbaImageBuffer): Uint8ClampedArray {
  const { width, height, data } = working;
  const totalPixels = width * height;
  const mask = new Uint8ClampedArray(totalPixels);

  // Sample perimeter border pixels to estimate the dominant background color.
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let borderCount = 0;

  const sampleStepX = Math.max(1, Math.floor(width / 128));
  const sampleStepY = Math.max(1, Math.floor(height / 128));

  for (let x = 0; x < width; x += sampleStepX) {
    const topIdx = x * 4;
    const botIdx = ((height - 1) * width + x) * 4;
    sumR += data[topIdx] + data[botIdx];
    sumG += data[topIdx + 1] + data[botIdx + 1];
    sumB += data[topIdx + 2] + data[botIdx + 2];
    borderCount += 2;
  }

  for (let y = 1; y < height - 1; y += sampleStepY) {
    const leftIdx = y * width * 4;
    const rightIdx = (y * width + (width - 1)) * 4;
    sumR += data[leftIdx] + data[rightIdx];
    sumG += data[leftIdx + 1] + data[rightIdx + 1];
    sumB += data[leftIdx + 2] + data[rightIdx + 2];
    borderCount += 2;
  }

  const bgR = borderCount > 0 ? sumR / borderCount : 0;
  const bgG = borderCount > 0 ? sumG / borderCount : 0;
  const bgB = borderCount > 0 ? sumB / borderCount : 0;

  let borderDistSum = 0;
  for (let x = 0; x < width; x += sampleStepX) {
    const topIdx = x * 4;
    const botIdx = ((height - 1) * width + x) * 4;
    borderDistSum += Math.hypot(
      (data[topIdx] - bgR) * 0.55,
      (data[topIdx + 1] - bgG) * 0.77,
      (data[topIdx + 2] - bgB) * 0.34,
    );
    borderDistSum += Math.hypot(
      (data[botIdx] - bgR) * 0.55,
      (data[botIdx + 1] - bgG) * 0.77,
      (data[botIdx + 2] - bgB) * 0.34,
    );
  }

  const borderSamples = Math.max(1, Math.ceil(width / sampleStepX) * 2);
  const borderMeanDist = borderDistSum / borderSamples;

  // Quick contrast check across an interior grid to decide color-contrast vs radial saliency.
  let maxContrast = 0;
  const probeStepX = Math.max(1, Math.floor(width / 32));
  const probeStepY = Math.max(1, Math.floor(height / 32));
  for (let y = 0; y < height; y += probeStepY) {
    for (let x = 0; x < width; x += probeStepX) {
      const idx = (y * width + x) * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      const dist = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
      if (dist > maxContrast) {
        maxContrast = dist;
      }
    }
  }

  if (maxContrast <= 18) {
    // Uniform/low-contrast fallback: deterministic soft radial center saliency mask.
    const invW = 1 / width;
    const invH = 1 / height;
    for (let y = 0; y < height; y += 1) {
      const ny = (y + 0.5) * invH - 0.5;
      const ny2 = ny * ny;
      const rowOffset = y * width;
      for (let x = 0; x < width; x += 1) {
        const nx = (x + 0.5) * invW - 0.5;
        const r = Math.sqrt(nx * nx + ny2);
        const t = Math.max(0, Math.min(1, (0.45 - r) / 0.18));
        mask[rowOffset + x] = Math.round(t * 255);
      }
    }
    return mask;
  }

  const lowThreshold = Math.max(14, Math.min(55, borderMeanDist * 1.8 + 14));
  const highThreshold = lowThreshold + 24;
  const invBand = 1 / (highThreshold - lowThreshold);

  for (let i = 0, p = 0; i < totalPixels; i += 1, p += 4) {
    const srcAlpha = data[p + 3];
    if (srcAlpha === 0) {
      mask[i] = 0;
      continue;
    }
    const dr = data[p] - bgR;
    const dg = data[p + 1] - bgG;
    const db = data[p + 2] - bgB;
    const dist = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);

    if (dist <= lowThreshold) {
      mask[i] = 0;
    } else if (dist >= highThreshold) {
      mask[i] = 255;
    } else {
      const t = (dist - lowThreshold) * invBand;
      // Smoothstep curve for clean anti-aliased edge transition.
      const smooth = t * t * (3 - 2 * t);
      mask[i] = Math.round(smooth * 255);
    }
  }

  return mask;
}

interface TransformersPipelineOutputItem {
  mask?: {
    width: number;
    height: number;
    data: Uint8Array | Uint8ClampedArray;
  };
}

interface TransformersModuleLike {
  pipeline?: (
    task: string,
    model: string,
    options?: Record<string, unknown>,
  ) => Promise<(input: unknown) => Promise<TransformersPipelineOutputItem | TransformersPipelineOutputItem[]>>;
  RawImage?: new (
    data: Uint8ClampedArray,
    width: number,
    height: number,
    channels: number,
  ) => unknown;
}

let cachedTransformersModule: TransformersModuleLike | null | undefined;

async function tryLoadTransformersModule(): Promise<TransformersModuleLike | null> {
  if (cachedTransformersModule !== undefined) {
    return cachedTransformersModule;
  }
  try {
    // Dynamic specifier avoids static bundler/typecheck resolution when optional weights package is absent.
    const moduleName: string = '@huggingface/transformers';
    const loaded = (await import(/* @vite-ignore */ moduleName)) as TransformersModuleLike;
    cachedTransformersModule = loaded && typeof loaded.pipeline === 'function' ? loaded : null;
  } catch {
    cachedTransformersModule = null;
  }
  return cachedTransformersModule;
}

function hasWebGpuRuntime(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as Navigator & { gpu?: unknown }).gpu);
}

async function tryNeuralSegmentation(
  working: RgbaImageBuffer,
  modelId: string,
  preferWebGpu: boolean,
): Promise<{ mask: Uint8ClampedArray; width: number; height: number; backend: 'webgpu' | 'wasm' } | null> {
  const transformers = await tryLoadTransformersModule();
  if (!transformers?.pipeline || !transformers.RawImage) {
    return null;
  }

  const devices: Array<'webgpu' | 'wasm'> =
    preferWebGpu && hasWebGpuRuntime() ? ['webgpu', 'wasm'] : ['wasm'];

  for (const device of devices) {
    try {
      const segmenter = await transformers.pipeline('image-segmentation', modelId, { device });
      const rawImage = new transformers.RawImage(working.data, working.width, working.height, 4);
      const output = await segmenter(rawImage);
      const first = Array.isArray(output) ? output[0] : output;
      const maskObj = first?.mask;
      if (
        maskObj &&
        maskObj.width > 0 &&
        maskObj.height > 0 &&
        maskObj.data.length === maskObj.width * maskObj.height
      ) {
        return {
          mask: new Uint8ClampedArray(maskObj.data),
          width: maskObj.width,
          height: maskObj.height,
          backend: device,
        };
      }
    } catch {
      // Try next execution backend or fall back to deterministic saliency mask.
    }
  }

  return null;
}

/**
 * Runs memory-bounded cutout segmentation:
 * - Enforces <= maxSidePx (default 1536px) longest-edge downscale prior to segmentation.
 * - Lazily tries WebGPU / WASM @huggingface/transformers if installed and available.
 * - Deterministically falls back to foreground/saliency matte in CPU/Node/Vitest environments.
 * - Upscales and applies the alpha matte cleanly onto the full-resolution original RGBA pixels.
 */
export async function runCutoutSegmentation(
  originalRgba: RgbaImageBuffer,
  options: CutoutSegmentationOptions = {},
): Promise<CutoutSegmentationResult> {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  assertValidRgbaBuffer(originalRgba);

  const maxSidePx = options.maxSidePx ?? DEFAULT_CUTOUT_MAX_SIDE_PX;
  const modelId = options.modelId ?? DEFAULT_CUTOUT_MODEL_ID;
  const preferWebGpu = options.preferWebGpu ?? true;
  const forceFallback = options.forceFallback ?? false;

  const working = downscaleImageData(originalRgba, maxSidePx);
  options.onWorkingImageReady?.({
    width: working.width,
    height: working.height,
    scale: working.scale,
    downscaled: working.downscaled,
  });

  let maskWidth = working.width;
  let maskHeight = working.height;
  let alphaMask: Uint8ClampedArray;
  let backend: CutoutBackend;

  const neural = forceFallback
    ? null
    : await tryNeuralSegmentation(working, modelId, preferWebGpu);

  if (neural) {
    alphaMask = neural.mask;
    maskWidth = neural.width;
    maskHeight = neural.height;
    backend = neural.backend;
  } else {
    alphaMask = computeDeterministicSaliencyMask(working);
    backend = 'fallback_saliency';
  }

  const rgba = upscaleAndApplyAlphaMask(originalRgba, maskWidth, maskHeight, alphaMask);
  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    width: originalRgba.width,
    height: originalRgba.height,
    rgba,
    alphaMask,
    maskWidth,
    maskHeight,
    workingWidth: working.width,
    workingHeight: working.height,
    wasDownscaled: working.downscaled,
    maxSidePx,
    backend,
    modelId,
    durationMs: Math.max(0, Number((endMs - startMs).toFixed(3))),
  };
}

// Guarded Web Worker message loop (safe to import in Node/Vitest/main-thread modules).
declare const WorkerGlobalScope: unknown;

interface CutoutWorkerGlobalScope {
  onmessage: ((event: MessageEvent<CutoutWorkerRequest>) => void) | null;
  postMessage: (message: CutoutWorkerResponse, transfer?: Transferable[]) => void;
}

if (typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined') {
  const workerSelf = self as unknown as CutoutWorkerGlobalScope;
  workerSelf.onmessage = (event: MessageEvent<CutoutWorkerRequest>) => {
    const payload = event.data;
    if (!payload || payload.type !== 'cutout') {
      return;
    }

    void runCutoutSegmentation(payload.imageData, payload.options)
      .then((result) => {
        const response: CutoutWorkerResponse = {
          id: payload.id,
          type: 'cutout_result',
          ok: true,
          result,
        };
        workerSelf.postMessage(response, [result.rgba.buffer, result.alphaMask.buffer]);
      })
      .catch((error: unknown) => {
        const response: CutoutWorkerResponse = {
          id: payload.id,
          type: 'cutout_error',
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
        workerSelf.postMessage(response);
      });
  };
}
