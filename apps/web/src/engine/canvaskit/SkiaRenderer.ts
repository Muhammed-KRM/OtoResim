import {
  BLEND_MODES,
  type BezierPoint,
  type BlendMode,
  type LayerNode,
  type SceneDocument,
} from '@otoresim/shared-schema';
import {
  buildSkiaPath,
  computePolygonBounds,
  parseHexColor,
  sampleBezierPath,
} from './VectorPathEngine.js';
import { drawWarpedText, type TextWarpConfig } from './TextWarpEngine.js';

export type RenderBackend = 'canvaskit_webgl' | 'canvaskit_cpu' | 'fallback_2d';

export interface RenderStats {
  renderMs: number;
  layerCount: number;
  backend: RenderBackend;
}

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface SkiaRendererOptions {
  wasmUrl?: string;
  canvasKitInstance?: any;
}

const BLEND_MODE_CK_KEYS: Record<BlendMode, string> = {
  normal: 'SrcOver',
  dissolve: 'SrcOver',
  darken: 'Darken',
  multiply: 'Multiply',
  color_burn: 'ColorBurn',
  linear_burn: 'ColorBurn',
  darker_color: 'Darken',
  lighten: 'Lighten',
  screen: 'Screen',
  color_dodge: 'ColorDodge',
  linear_dodge: 'Plus',
  lighter_color: 'Lighten',
  overlay: 'Overlay',
  soft_light: 'SoftLight',
  hard_light: 'HardLight',
  vivid_light: 'HardLight',
  linear_light: 'Overlay',
  pin_light: 'HardLight',
  hard_mix: 'HardLight',
  difference: 'Difference',
  exclusion: 'Exclusion',
  subtract: 'Difference',
  divide: 'ColorDodge',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
};

const BLEND_MODE_COMPOSITE_OPS: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  dissolve: 'source-over',
  darken: 'darken',
  multiply: 'multiply',
  color_burn: 'color-burn',
  linear_burn: 'color-burn',
  darker_color: 'darken',
  lighten: 'lighten',
  screen: 'screen',
  color_dodge: 'color-dodge',
  linear_dodge: 'lighter',
  lighter_color: 'lighten',
  overlay: 'overlay',
  soft_light: 'soft-light',
  hard_light: 'hard-light',
  vivid_light: 'hard-light',
  linear_light: 'overlay',
  pin_light: 'hard-light',
  hard_mix: 'hard-light',
  difference: 'difference',
  exclusion: 'exclusion',
  subtract: 'difference',
  divide: 'color-dodge',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};

/**
 * Maps all 27 OtoResim/Photoshop `BlendMode` values to CanvasKit `ck.BlendMode` enum entries.
 */
export function mapBlendModeToCanvasKit(ck: any, mode: BlendMode): any {
  const key = BLEND_MODE_CK_KEYS[mode] ?? 'SrcOver';
  return ck?.BlendMode?.[key] ?? ck?.BlendMode?.SrcOver ?? null;
}

/**
 * Maps all 27 OtoResim/Photoshop `BlendMode` values to Canvas 2D `GlobalCompositeOperation`.
 */
export function mapBlendModeToCompositeOp(mode: BlendMode): GlobalCompositeOperation {
  return BLEND_MODE_COMPOSITE_OPS[mode] ?? 'source-over';
}

/**
 * Safely loads `canvaskit-wasm` from `wasmUrl`. Returns `null` in headless/jsdom or offline environments
 * so the renderer can fall back to CPU Canvas 2D without throwing.
 */
export async function loadCanvasKit(wasmUrl = '/wasm/canvaskit.wasm'): Promise<any | null> {
  try {
    const mod = await import('canvaskit-wasm');
    const initFn = (typeof mod.default === 'function' ? mod.default : mod) as unknown as (
      opts?: { locateFile?: (file: string) => string },
    ) => Promise<any>;
    if (typeof initFn !== 'function') return null;

    // Emscripten's Node loader leaves an unreturned rejected promise if fs.readFile fails.
    const nodeProc = (globalThis as { process?: { versions?: { node?: string } } }).process;
    const isNodeRuntime = typeof nodeProc?.versions?.node === 'string';
    const isMockedFn = typeof (initFn as { mock?: unknown }).mock === 'object';
    if (isNodeRuntime && !isMockedFn) {
      const nodeFsSpecifier = `node:${'fs'}`;
      const fsMod = (await import(/* @vite-ignore */ nodeFsSpecifier)) as {
        existsSync?: (path: string) => boolean;
      };
      if (typeof fsMod.existsSync === 'function' && !fsMod.existsSync(wasmUrl)) {
        return null;
      }
    }

    const ck = await initFn({
      locateFile: () => wasmUrl,
    });
    if (!ck || typeof ck.Paint !== 'function') return null;
    return ck;
  } catch {
    return null;
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function toSkiaColor(ck: any, hex: string, alphaMultiplier = 1): any {
  const parsed = parseHexColor(hex) ?? { r: 255, g: 255, b: 255, a: 255 };
  const alpha = Math.max(0, Math.min(1, (parsed.a / 255) * alphaMultiplier));
  if (typeof ck.Color4f === 'function') {
    return ck.Color4f(parsed.r / 255, parsed.g / 255, parsed.b / 255, alpha);
  }
  if (typeof ck.Color === 'function') {
    return ck.Color(parsed.r, parsed.g, parsed.b, alpha);
  }
  return Float32Array.of(parsed.r / 255, parsed.g / 255, parsed.b / 255, alpha);
}

function toRect(ck: any, left: number, top: number, right: number, bottom: number): any {
  if (typeof ck.LTRBRect === 'function') {
    return ck.LTRBRect(left, top, right, bottom);
  }
  return Float32Array.of(left, top, right, bottom);
}

function resolveLayerFillHex(layer: LayerNode): string {
  const data = layer.data ?? {};
  if (typeof data.fillHex === 'string') return data.fillHex;
  if (typeof data.fill === 'string') return data.fill;
  if (typeof data.colorHex === 'string') return data.colorHex;
  if (typeof data.color === 'string') return data.color;
  return '#3B82F6';
}

interface ParsedSvgPathSpec {
  d: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
}

function extractAttr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'));
  return m?.[1]?.trim();
}

function extractSvgPathSpecs(data: Record<string, unknown>): ParsedSvgPathSpec[] {
  const specs: ParsedSvgPathSpec[] = [];
  const directPath =
    (typeof data.svgPath === 'string' && data.svgPath.trim()) ||
    (typeof data.path === 'string' && data.path.trim()) ||
    (typeof data.d === 'string' && data.d.trim()) ||
    '';
  if (directPath) {
    specs.push({
      d: directPath,
      fill: typeof data.fillHex === 'string' ? data.fillHex : undefined,
      stroke: typeof data.strokeHex === 'string' ? data.strokeHex : undefined,
      strokeWidth: typeof data.strokeWidth === 'number' ? data.strokeWidth : undefined,
    });
  }

  const markup = typeof data.svgMarkup === 'string' ? data.svgMarkup : '';
  if (!markup) return specs;

  for (const match of markup.matchAll(/<path\b[^>]*>/gi)) {
    const tag = match[0];
    const d = extractAttr(tag, 'd');
    if (d) {
      const sw = Number(extractAttr(tag, 'stroke-width'));
      specs.push({
        d,
        fill: extractAttr(tag, 'fill'),
        stroke: extractAttr(tag, 'stroke'),
        strokeWidth: Number.isFinite(sw) && sw > 0 ? sw : undefined,
      });
    }
  }

  for (const match of markup.matchAll(/<polygon\b[^>]*>/gi)) {
    const tag = match[0];
    const pts = extractAttr(tag, 'points');
    if (pts) {
      const nums = pts.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
      if (nums.length >= 6) {
        let d = `M ${nums[0]} ${nums[1]}`;
        for (let i = 2; i + 1 < nums.length; i += 2) {
          d += ` L ${nums[i]} ${nums[i + 1]}`;
        }
        d += ' Z';
        const sw = Number(extractAttr(tag, 'stroke-width'));
        specs.push({
          d,
          fill: extractAttr(tag, 'fill'),
          stroke: extractAttr(tag, 'stroke'),
          strokeWidth: Number.isFinite(sw) && sw > 0 ? sw : undefined,
        });
      }
    }
  }

  for (const match of markup.matchAll(/<circle\b[^>]*>/gi)) {
    const tag = match[0];
    const cx = Number(extractAttr(tag, 'cx') ?? 0);
    const cy = Number(extractAttr(tag, 'cy') ?? 0);
    const r = Number(extractAttr(tag, 'r') ?? 0);
    if (Number.isFinite(r) && r > 0) {
      const d = `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
      const sw = Number(extractAttr(tag, 'stroke-width'));
      specs.push({
        d,
        fill: extractAttr(tag, 'fill'),
        stroke: extractAttr(tag, 'stroke'),
        strokeWidth: Number.isFinite(sw) && sw > 0 ? sw : undefined,
      });
    }
  }

  for (const match of markup.matchAll(/<rect\b[^>]*>/gi)) {
    const tag = match[0];
    const x = Number(extractAttr(tag, 'x') ?? 0);
    const y = Number(extractAttr(tag, 'y') ?? 0);
    const w = Number(extractAttr(tag, 'width') ?? 0);
    const h = Number(extractAttr(tag, 'height') ?? 0);
    if (w > 0 && h > 0) {
      const d = `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
      const sw = Number(extractAttr(tag, 'stroke-width'));
      specs.push({
        d,
        fill: extractAttr(tag, 'fill'),
        stroke: extractAttr(tag, 'stroke'),
        strokeWidth: Number.isFinite(sw) && sw > 0 ? sw : undefined,
      });
    }
  }

  return specs;
}

function buildRegularPolygonSvgPath(sides: number, width: number, height: number): string {
  const cx = width / 2;
  const cy = height / 2;
  const rx = width / 2;
  const ry = height / 2;
  let d = '';
  for (let i = 0; i < sides; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
    const px = cx + rx * Math.cos(angle);
    const py = cy + ry * Math.sin(angle);
    d += i === 0 ? `M ${px.toFixed(2)} ${py.toFixed(2)}` : ` L ${px.toFixed(2)} ${py.toFixed(2)}`;
  }
  return `${d} Z`;
}

function createSkiaStrokePaint(
  ck: any,
  colorHex: string,
  width: number,
  opacity: number,
  disposables: Array<{ delete?: () => void }>,
): any {
  const strokePaint = new ck.Paint();
  disposables.push(strokePaint);
  strokePaint.setAntiAlias?.(true);
  if (ck.PaintStyle?.Stroke !== undefined) {
    strokePaint.setStyle?.(ck.PaintStyle.Stroke);
  }
  strokePaint.setStrokeWidth?.(width);
  strokePaint.setColor?.(toSkiaColor(ck, colorHex, opacity));
  return strokePaint;
}

function estimateLayerBounds(layer: LayerNode): { x: number; y: number; width: number; height: number } {
  const data = layer.data ?? {};
  const bezierPoints = Array.isArray(data.bezierPoints) ? (data.bezierPoints as BezierPoint[]) : null;
  if (bezierPoints && bezierPoints.length > 0) {
    const sampled = sampleBezierPath(bezierPoints, Boolean(data.closed ?? true), 8);
    const bounds = computePolygonBounds(sampled);
    return {
      x: bounds.minX,
      y: bounds.minY,
      width: Math.max(1, bounds.width),
      height: Math.max(1, bounds.height),
    };
  }

  const radius = typeof data.radius === 'number' ? data.radius : 0;
  if (radius > 0) {
    return { x: -radius, y: -radius, width: radius * 2, height: radius * 2 };
  }

  const fontSize = typeof data.fontSize === 'number' ? data.fontSize : 32;
  const text = typeof data.text === 'string' ? data.text : '';
  const defaultWidth = text ? Math.max(40, text.length * fontSize * 0.62) : 160;
  const width = typeof data.width === 'number' ? data.width : typeof data.boundsWidth === 'number' ? data.boundsWidth : defaultWidth;
  const height = typeof data.height === 'number' ? data.height : text ? fontSize * 1.25 : 100;
  return {
    x: 0,
    y: text ? -fontSize : 0,
    width: Math.max(1, width),
    height: Math.max(1, height),
  };
}

function createBenchmarkMockCanvasKit(): any {
  const noop = () => undefined;
  const makeMockCanvas = () => ({
    clear: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    skew: noop,
    drawRect: noop,
    drawRRect: noop,
    drawOval: noop,
    drawCircle: noop,
    drawPath: noop,
    drawText: noop,
    drawImage: noop,
  });

  const makeMockPaint = () => ({
    setColor: noop,
    setAntiAlias: noop,
    setBlendMode: noop,
    setStyle: noop,
    setStrokeWidth: noop,
    setAlphaf: noop,
    setMaskFilter: noop,
    setImageFilter: noop,
    delete: noop,
  });

  const makeMockPathBuilder = () => ({
    moveTo: noop,
    lineTo: noop,
    cubicTo: noop,
    close: noop,
    detachAndDelete: () => ({ delete: noop }),
  });

  const blendModeEnum = Object.fromEntries(
    Object.values(BLEND_MODE_CK_KEYS).map((k, idx) => [k, idx]),
  );

  return {
    Color4f: (r: number, g: number, b: number, a = 1) => Float32Array.of(r, g, b, a),
    LTRBRect: (l: number, t: number, r: number, b: number) => Float32Array.of(l, t, r, b),
    BlendMode: blendModeEnum,
    PaintStyle: { Fill: 0, Stroke: 1 },
    Paint: function MockPaint(this: any) {
      return makeMockPaint();
    },
    PathBuilder: function MockPathBuilder(this: any) {
      return makeMockPathBuilder();
    },
    Font: function MockFont(this: any) {
      return { delete: noop };
    },
    MakeSurface: () => ({
      getCanvas: makeMockCanvas,
      flush: noop,
      delete: noop,
    }),
  };
}

/**
 * Skia/CanvasKit hybrid scene renderer with automatic Canvas 2D fallback, viewport transforms,
 * coalesced `requestAnimationFrame` redraw loop, and strict WASM resource cleanup.
 */
export class SkiaRenderer {
  private canvasEl: HTMLCanvasElement | null;
  private wasmUrl: string;
  private ck: any;
  private surface: any = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private backend: RenderBackend = 'fallback_2d';
  private viewport: ViewportState = { panX: 0, panY: 0, zoom: 1 };
  private rafId: number | null = null;
  private rafIsTimeout = false;
  private renderLoopGetter: (() => SceneDocument | null) | null = null;
  private renderLoopOnFrame: ((stats: RenderStats) => void) | null = null;
  private disposed = false;
  private onContextLostHandler: ((e: Event) => void) | null = null;
  private onContextRestoredHandler: (() => void) | null = null;
  private readonly decodedImageCache = new Map<string, HTMLImageElement>();
  private readonly requestedFontFamilies = new Set<string>();
  private lastSceneRef: SceneDocument | null = null;
  private lastSelectedId: string | null | undefined = null;

  constructor(canvas?: HTMLCanvasElement | null, options?: SkiaRendererOptions) {
    this.canvasEl = canvas ?? null;
    this.wasmUrl = options?.wasmUrl ?? '/wasm/canvaskit.wasm';
    this.ck = options?.canvasKitInstance ?? null;
  }

  async init(): Promise<RenderBackend> {
    this.disposed = false;
    if (!this.ck) {
      this.ck = await loadCanvasKit(this.wasmUrl);
    }

    if (this.ck) {
      const created = this.createSkiaSurface();
      if (created) {
        this.surface = created.surface;
        this.backend = created.backend;
        this.attachContextListeners();
        return this.backend;
      }
    }

    if (this.canvasEl && typeof this.canvasEl.getContext === 'function') {
      const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
      const hasCustomContext =
        typeof HTMLCanvasElement === 'undefined' ||
        this.canvasEl.getContext !== HTMLCanvasElement.prototype.getContext ||
        'mock' in this.canvasEl.getContext;
      if (!isJsdom || hasCustomContext) {
        try {
          this.ctx2d = this.canvasEl.getContext('2d');
        } catch {
          this.ctx2d = null;
        }
      }
    }
    this.backend = 'fallback_2d';
    return this.backend;
  }

  private triggerAsyncRedraw(): void {
    if (this.disposed) return;
    const doc = this.renderLoopGetter?.() ?? this.lastSceneRef;
    if (doc) {
      this.renderScene(doc, { selectedLayerId: this.lastSelectedId });
    }
  }

  private ensureGoogleFontLoaded(fontFamily: string): void {
    if (typeof document === 'undefined' || !fontFamily) return;
    const clean = fontFamily.replace(/["']/g, '').trim();
    if (
      !clean ||
      /^(sans-serif|serif|monospace|system-ui|arial|helvetica|roboto|inter|montserrat)$/i.test(clean)
    ) {
      return;
    }
    if (this.requestedFontFamilies.has(clean)) return;
    this.requestedFontFamilies.add(clean);

    const id = `otoresim-gfont-${clean.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (!document.getElementById(id) && document.head) {
      const link = document.createElement('link');
      link.id = id;
      link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(clean).replace(/%20/g, '+')}:wght@400;600;700;800&display=swap`;
      document.head.appendChild(link);
    }
    if (document.fonts && typeof document.fonts.load === 'function') {
      void document.fonts
        .load(`700 32px "${clean}"`)
        .then(() => this.triggerAsyncRedraw())
        .catch(() => {});
    }
  }

  private resolveRasterImageElement(data: Record<string, unknown>): HTMLImageElement | null {
    if (typeof Image === 'undefined') return null;
    const rawDataUri =
      (typeof data.dataUri === 'string' && data.dataUri.trim()) ||
      (typeof data.src === 'string' && data.src.trim()) ||
      '';
    const rawB64 =
      (typeof data.imageB64 === 'string' && data.imageB64.trim()) ||
      (typeof data.pngB64 === 'string' && data.pngB64.trim()) ||
      '';
    const mime = typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : 'image/png';
    const src = rawDataUri || (rawB64 ? `data:${mime};base64,${rawB64}` : '');
    if (!src) return null;

    const cached = this.decodedImageCache.get(src);
    if (cached) {
      return cached.complete && cached.naturalWidth > 0 ? cached : null;
    }

    const img = new Image();
    img.onload = () => {
      this.triggerAsyncRedraw();
    };
    img.src = src;
    this.decodedImageCache.set(src, img);
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  private createSkiaSurface(): { surface: any; backend: 'canvaskit_webgl' | 'canvaskit_cpu' } | null {
    if (!this.ck) return null;

    if (this.canvasEl) {
      if (typeof this.ck.MakeWebGLCanvasSurface === 'function') {
        try {
          const glSurface = this.ck.MakeWebGLCanvasSurface(this.canvasEl);
          if (glSurface) {
            return { surface: glSurface, backend: 'canvaskit_webgl' };
          }
        } catch {
          // Fall through to software/CPU surface.
        }
      }

      if (typeof this.ck.MakeSWCanvasSurface === 'function') {
        try {
          const swSurface = this.ck.MakeSWCanvasSurface(this.canvasEl);
          if (swSurface) {
            return { surface: swSurface, backend: 'canvaskit_cpu' };
          }
        } catch {
          // Fall through to headless surface.
        }
      }
    }

    if (typeof this.ck.MakeSurface === 'function') {
      try {
        const w = Math.max(1, this.canvasEl?.width || 1920);
        const h = Math.max(1, this.canvasEl?.height || 1080);
        const memSurface = this.ck.MakeSurface(w, h);
        if (memSurface) {
          return { surface: memSurface, backend: 'canvaskit_cpu' };
        }
      } catch {
        return null;
      }
    }

    return null;
  }

  private attachContextListeners(): void {
    if (!this.canvasEl || typeof this.canvasEl.addEventListener !== 'function') return;
    this.detachContextListeners();

    this.onContextLostHandler = (event: Event) => {
      event.preventDefault?.();
    };
    this.onContextRestoredHandler = () => {
      if (this.disposed) return;
      this.releaseSurface();
      const restored = this.createSkiaSurface();
      if (restored) {
        this.surface = restored.surface;
        this.backend = restored.backend;
      }
      this.requestRedraw();
    };

    this.canvasEl.addEventListener('webglcontextlost', this.onContextLostHandler);
    this.canvasEl.addEventListener('webglcontextrestored', this.onContextRestoredHandler);
  }

  private detachContextListeners(): void {
    if (!this.canvasEl || typeof this.canvasEl.removeEventListener !== 'function') return;
    if (this.onContextLostHandler) {
      this.canvasEl.removeEventListener('webglcontextlost', this.onContextLostHandler);
      this.onContextLostHandler = null;
    }
    if (this.onContextRestoredHandler) {
      this.canvasEl.removeEventListener('webglcontextrestored', this.onContextRestoredHandler);
      this.onContextRestoredHandler = null;
    }
  }

  setViewport(panX: number, panY: number, zoom: number): void {
    const safeZoom = Number.isFinite(zoom) ? Math.max(0.05, Math.min(64, zoom)) : 1;
    this.viewport = {
      panX: Number.isFinite(panX) ? panX : 0,
      panY: Number.isFinite(panY) ? panY : 0,
      zoom: safeZoom,
    };
  }

  getViewport(): ViewportState {
    return { ...this.viewport };
  }

  screenToDoc(screenX: number, screenY: number): { x: number; y: number } {
    return {
      x: (screenX - this.viewport.panX) / this.viewport.zoom,
      y: (screenY - this.viewport.panY) / this.viewport.zoom,
    };
  }

  docToScreen(docX: number, docY: number): { x: number; y: number } {
    return {
      x: docX * this.viewport.zoom + this.viewport.panX,
      y: docY * this.viewport.zoom + this.viewport.panY,
    };
  }

  renderScene(
    doc: SceneDocument,
    options?: { selectedLayerId?: string | null },
  ): RenderStats {
    this.lastSceneRef = doc;
    this.lastSelectedId = options?.selectedLayerId ?? null;
    const t0 = nowMs();
    let layerCount = 0;

    if (this.ck && this.surface) {
      layerCount = this.renderWithCanvasKit(doc, options?.selectedLayerId ?? null);
    } else if (this.ctx2d) {
      layerCount = this.renderWithCanvas2D(doc, options?.selectedLayerId ?? null);
    } else {
      for (const layer of doc.layers) {
        if (layer.visible && layer.opacity > 0) {
          layerCount++;
        }
      }
    }

    return {
      renderMs: Math.max(0, nowMs() - t0),
      layerCount,
      backend: this.backend,
    };
  }

  private renderWithCanvasKit(doc: SceneDocument, selectedLayerId: string | null): number {
    const ck = this.ck;
    const canvas = this.surface.getCanvas();
    let layerCount = 0;

    if (typeof canvas.clear === 'function') {
      canvas.clear(toSkiaColor(ck, '#0B0D11', 1));
    }

    canvas.save();
    canvas.translate(this.viewport.panX, this.viewport.panY);
    canvas.scale(this.viewport.zoom, this.viewport.zoom);

    const bgPaint = new ck.Paint();
    try {
      bgPaint.setAntiAlias?.(true);
      bgPaint.setColor?.(toSkiaColor(ck, doc.backgroundHex || '#111318', 1));
      if (ck.PaintStyle?.Fill !== undefined) {
        bgPaint.setStyle?.(ck.PaintStyle.Fill);
      }
      canvas.drawRect?.(toRect(ck, 0, 0, doc.width, doc.height), bgPaint);
    } finally {
      bgPaint.delete?.();
    }

    for (const layer of doc.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      layerCount++;
      this.drawSkiaLayer(canvas, layer, selectedLayerId === layer.id);
    }

    canvas.restore();
    this.surface.flush?.();
    return layerCount;
  }

  private drawSkiaLayer(canvas: any, layer: LayerNode, isSelected: boolean): void {
    const ck = this.ck;
    const opacity = Math.max(0, Math.min(1, layer.opacity));
    const fillHex = resolveLayerFillHex(layer);

    const paint = new ck.Paint();
    const disposables: Array<{ delete?: () => void }> = [paint];
    let blurFilter: any = null;
    let shadowFilter: any = null;

    canvas.save();
    try {
      const { x, y, scaleX, scaleY, rotationDeg, skewXDeg } = layer.transform;
      canvas.translate(x, y);
      if (rotationDeg !== 0) {
        canvas.rotate?.(rotationDeg, 0, 0);
      }
      if (skewXDeg) {
        canvas.skew?.(Math.tan((skewXDeg * Math.PI) / 180), 0);
      }
      if (scaleX !== 1 || scaleY !== 1) {
        canvas.scale(scaleX, scaleY);
      }

      paint.setAntiAlias?.(true);
      paint.setColor?.(toSkiaColor(ck, fillHex, opacity));
      const ckBlend = mapBlendModeToCanvasKit(ck, layer.blendMode);
      if (ckBlend !== null && ckBlend !== undefined) {
        paint.setBlendMode?.(ckBlend);
      }
      if (ck.PaintStyle?.Fill !== undefined) {
        paint.setStyle?.(ck.PaintStyle.Fill);
      }

      if (layer.styles?.blurPx && layer.styles.blurPx > 0 && ck.MaskFilter?.MakeBlur && ck.BlurStyle) {
        blurFilter = ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, layer.styles.blurPx, true);
        if (blurFilter) {
          paint.setMaskFilter?.(blurFilter);
          disposables.push(blurFilter);
        }
      }

      if (layer.styles?.dropShadow && ck.ImageFilter?.MakeDropShadow) {
        const ds = layer.styles.dropShadow;
        shadowFilter = ck.ImageFilter.MakeDropShadow(
          ds.offsetX,
          ds.offsetY,
          ds.blur,
          ds.blur,
          toSkiaColor(ck, ds.color, ds.opacity),
          null,
        );
        if (shadowFilter) {
          paint.setImageFilter?.(shadowFilter);
          disposables.push(shadowFilter);
        }
      }

      this.renderLayerGeometrySkia(canvas, layer, paint, opacity, disposables);

      if (isSelected) {
        this.drawSkiaSelectionBox(canvas, layer, disposables);
      }
    } finally {
      if (blurFilter) paint.setMaskFilter?.(null);
      if (shadowFilter) paint.setImageFilter?.(null);
      for (let i = disposables.length - 1; i >= 0; i--) {
        disposables[i]?.delete?.();
      }
      canvas.restore();
    }
  }

  private renderLayerGeometrySkia(
    canvas: any,
    layer: LayerNode,
    paint: any,
    opacity: number,
    disposables: Array<{ delete?: () => void }>,
  ): void {
    const ck = this.ck;
    const data = layer.data ?? {};

    switch (layer.type) {
      case 'vector': {
        const points = Array.isArray(data.bezierPoints) ? (data.bezierPoints as BezierPoint[]) : [];
        const closed = Boolean(data.closed ?? true);
        if (points.length > 0) {
          const skPath = buildSkiaPath(ck, points, closed);
          if (skPath) {
            disposables.push(skPath);
            if (data.fillHex !== 'none') {
              canvas.drawPath?.(skPath, paint);
            }
            const stroke = layer.styles?.stroke ?? (
              typeof data.strokeHex === 'string'
                ? { color: data.strokeHex, width: typeof data.strokeWidth === 'number' ? data.strokeWidth : 2 }
                : null
            );
            if (stroke && stroke.width > 0) {
              const strokePaint = createSkiaStrokePaint(ck, stroke.color, stroke.width, opacity, disposables);
              canvas.drawPath?.(skPath, strokePaint);
            }
          }
          break;
        }

        const svgSpecs = extractSvgPathSpecs(data);
        for (const spec of svgSpecs) {
          const skPath = ck.Path?.MakeFromSVGString ? ck.Path.MakeFromSVGString(spec.d) : null;
          if (!skPath) continue;
          disposables.push(skPath);

          const resolvedFill = spec.fill ?? (typeof data.fillHex === 'string' ? data.fillHex : undefined);
          if (resolvedFill !== 'none') {
            if (resolvedFill && resolvedFill.startsWith('#')) {
              const customFill = new ck.Paint();
              disposables.push(customFill);
              customFill.setAntiAlias?.(true);
              customFill.setColor?.(toSkiaColor(ck, resolvedFill, opacity));
              canvas.drawPath?.(skPath, customFill);
            } else {
              canvas.drawPath?.(skPath, paint);
            }
          }

          const strokeColor =
            (spec.stroke && spec.stroke !== 'none' ? spec.stroke : undefined) ??
            layer.styles?.stroke?.color ??
            (typeof data.strokeHex === 'string' && data.strokeHex !== 'none' ? data.strokeHex : undefined);
          const strokeWidth =
            spec.strokeWidth ??
            layer.styles?.stroke?.width ??
            (typeof data.strokeWidth === 'number' ? data.strokeWidth : 2);
          if (strokeColor && strokeWidth > 0) {
            const strokePaint = createSkiaStrokePaint(ck, strokeColor, strokeWidth, opacity, disposables);
            canvas.drawPath?.(skPath, strokePaint);
          }
        }
        break;
      }

      case 'shape': {
        const shape =
          typeof data.shape === 'string'
            ? data.shape
            : typeof data.shapeKind === 'string'
              ? data.shapeKind
              : 'rect';
        const width = typeof data.width === 'number' ? data.width : 120;
        const height = typeof data.height === 'number' ? data.height : 120;
        const radius = typeof data.radius === 'number' ? data.radius : Math.min(width, height) / 2;

        if (shape === 'circle' && typeof canvas.drawCircle === 'function') {
          canvas.drawCircle(width / 2, height / 2, radius, paint);
        } else if (shape === 'ellipse' && typeof canvas.drawOval === 'function') {
          canvas.drawOval(toRect(ck, 0, 0, width, height), paint);
        } else if (
          (shape === 'hexagon' || shape === 'polygon' || shape === 'triangle') &&
          ck.Path?.MakeFromSVGString
        ) {
          const sides = shape === 'triangle' ? 3 : 6;
          const polyPath = ck.Path.MakeFromSVGString(buildRegularPolygonSvgPath(sides, width, height));
          if (polyPath) {
            disposables.push(polyPath);
            canvas.drawPath?.(polyPath, paint);
          } else {
            canvas.drawRect?.(toRect(ck, 0, 0, width, height), paint);
          }
        } else if (
          typeof data.cornerRadius === 'number' &&
          data.cornerRadius > 0 &&
          typeof ck.RRectXY === 'function' &&
          typeof canvas.drawRRect === 'function'
        ) {
          canvas.drawRRect(ck.RRectXY(toRect(ck, 0, 0, width, height), data.cornerRadius, data.cornerRadius), paint);
        } else {
          canvas.drawRect?.(toRect(ck, 0, 0, width, height), paint);
        }

        if (layer.styles?.stroke && layer.styles.stroke.width > 0) {
          const strokePaint = createSkiaStrokePaint(
            ck,
            layer.styles.stroke.color,
            layer.styles.stroke.width,
            opacity,
            disposables,
          );
          canvas.drawRect?.(toRect(ck, 0, 0, width, height), strokePaint);
        }
        break;
      }

      case 'text': {
        const text = typeof data.text === 'string' ? data.text : layer.name;
        const fontSize = typeof data.fontSize === 'number' ? data.fontSize : 32;
        const boundsWidth = typeof data.boundsWidth === 'number' ? data.boundsWidth : Math.max(400, text.length * fontSize * 0.72);
        const fontFamily = typeof data.fontFamily === 'string' ? data.fontFamily : 'Cinzel Decorative';
        const fontWeight = typeof data.fontWeight === 'string' ? data.fontWeight : '700';
        const warp = data.warp as TextWarpConfig | undefined;

        if (
          typeof document !== 'undefined' &&
          typeof ck.MakeImageFromCanvasImageSource === 'function' &&
          typeof canvas.drawImage === 'function'
        ) {
          this.ensureGoogleFontLoaded(fontFamily);
          const offscreen = document.createElement('canvas');
          const pad = Math.ceil(fontSize * 0.6);
          offscreen.width = Math.max(64, Math.ceil(boundsWidth + pad * 2));
          offscreen.height = Math.max(48, Math.ceil(fontSize * 2.2 + pad * 2));
          const ctx2d = offscreen.getContext('2d');
          if (ctx2d) {
            ctx2d.clearRect(0, 0, offscreen.width, offscreen.height);
            ctx2d.fillStyle = resolveLayerFillHex(layer);
            ctx2d.font = `${fontWeight} ${fontSize}px "${fontFamily}", Georgia, serif`;
            ctx2d.textBaseline = 'alphabetic';
            const baseY = pad + fontSize;
            if (warp && warp.preset !== 'none') {
              drawWarpedText(ctx2d, null, ctx2d.font, text, pad, baseY, boundsWidth, fontSize, warp);
            } else {
              ctx2d.fillText(text, pad, baseY);
            }
            const skImg = ck.MakeImageFromCanvasImageSource(offscreen);
            if (skImg) {
              disposables.push(skImg);
              canvas.drawImage(skImg, -pad, -baseY, paint);
              break;
            }
          }
        }

        const font = typeof ck.Font === 'function' ? new ck.Font(null, fontSize) : null;
        if (font) disposables.push(font);

        if (warp && warp.preset !== 'none') {
          drawWarpedText(canvas, paint, font, text, 0, 0, boundsWidth, fontSize, warp);
        } else {
          canvas.drawText?.(text, 0, 0, paint, font);
        }
        break;
      }

      case 'raster': {
        const width = typeof data.width === 'number' ? data.width : 256;
        const height = typeof data.height === 'number' ? data.height : 256;
        if (data.skImage && typeof canvas.drawImage === 'function') {
          canvas.drawImage(data.skImage, 0, 0, paint);
          break;
        }
        const rasterImg = this.resolveRasterImageElement(data);
        if (
          rasterImg &&
          typeof ck.MakeImageFromCanvasImageSource === 'function' &&
          typeof canvas.drawImage === 'function'
        ) {
          const skImg = ck.MakeImageFromCanvasImageSource(rasterImg);
          if (skImg) {
            disposables.push(skImg);
            if (typeof canvas.drawImageRect === 'function') {
              const srcW = rasterImg.naturalWidth || width;
              const srcH = rasterImg.naturalHeight || height;
              canvas.drawImageRect(
                skImg,
                toRect(ck, 0, 0, srcW, srcH),
                toRect(ck, 0, 0, width, height),
                paint,
              );
            } else {
              const sx = width / Math.max(1, rasterImg.naturalWidth || width);
              const sy = height / Math.max(1, rasterImg.naturalHeight || height);
              canvas.save?.();
              canvas.scale?.(sx, sy);
              canvas.drawImage(skImg, 0, 0, paint);
              canvas.restore?.();
            }
            break;
          }
        }
        canvas.drawRect?.(toRect(ck, 0, 0, width, height), paint);
        break;
      }

      case 'sketch_guide': {
        const points = Array.isArray(data.bezierPoints) ? (data.bezierPoints as BezierPoint[]) : [];
        if (ck.PaintStyle?.Stroke !== undefined) {
          paint.setStyle?.(ck.PaintStyle.Stroke);
        }
        paint.setStrokeWidth?.(2);
        if (points.length > 0) {
          const skPath = buildSkiaPath(ck, points, Boolean(data.closed ?? false));
          if (skPath) {
            disposables.push(skPath);
            canvas.drawPath?.(skPath, paint);
          }
        } else {
          const width = typeof data.width === 'number' ? data.width : 160;
          const height = typeof data.height === 'number' ? data.height : 160;
          canvas.drawRect?.(toRect(ck, 0, 0, width, height), paint);
        }
        break;
      }

      case 'adjustment':
      case 'mask': {
        const bounds = estimateLayerBounds(layer);
        paint.setColor?.(toSkiaColor(ck, resolveLayerFillHex(layer), opacity * 0.25));
        canvas.drawRect?.(
          toRect(ck, bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height),
          paint,
        );
        break;
      }
    }
  }

  private drawSkiaSelectionBox(
    canvas: any,
    layer: LayerNode,
    disposables: Array<{ delete?: () => void }>,
  ): void {
    const ck = this.ck;
    const bounds = estimateLayerBounds(layer);
    const selPaint = createSkiaStrokePaint(
      ck,
      '#2563EB',
      Math.max(1, 2 / this.viewport.zoom),
      1,
      disposables,
    );
    canvas.drawRect?.(
      toRect(ck, bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height),
      selPaint,
    );
  }

  private renderWithCanvas2D(doc: SceneDocument, selectedLayerId: string | null): number {
    const ctx = this.ctx2d;
    if (!ctx) return 0;

    let layerCount = 0;
    const canvasWidth = this.canvasEl?.width ?? doc.width;
    const canvasHeight = this.canvasEl?.height ?? doc.height;

    ctx.save();
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    ctx.fillStyle = '#0B0D11';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    ctx.translate(this.viewport.panX, this.viewport.panY);
    ctx.scale(this.viewport.zoom, this.viewport.zoom);

    ctx.fillStyle = doc.backgroundHex || '#111318';
    ctx.fillRect(0, 0, doc.width, doc.height);

    for (const layer of doc.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      layerCount++;
      this.drawCanvas2DLayer(ctx, layer, selectedLayerId === layer.id);
    }

    ctx.restore();
    return layerCount;
  }

  private drawCanvas2DLayer(
    ctx: CanvasRenderingContext2D,
    layer: LayerNode,
    isSelected: boolean,
  ): void {
    const data = layer.data ?? {};
    const fillHex = resolveLayerFillHex(layer);

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    ctx.globalCompositeOperation = mapBlendModeToCompositeOp(layer.blendMode);

    const { x, y, scaleX, scaleY, rotationDeg, skewXDeg } = layer.transform;
    ctx.translate(x, y);
    if (rotationDeg !== 0) {
      ctx.rotate((rotationDeg * Math.PI) / 180);
    }
    if (skewXDeg) {
      ctx.transform(1, 0, Math.tan((skewXDeg * Math.PI) / 180), 1, 0, 0);
    }
    if (scaleX !== 1 || scaleY !== 1) {
      ctx.scale(scaleX, scaleY);
    }

    ctx.fillStyle = fillHex;
    ctx.strokeStyle = layer.styles?.stroke?.color ?? '#E5E7EB';
    ctx.lineWidth = layer.styles?.stroke?.width ?? 2;

    if (layer.type === 'vector') {
      const points = Array.isArray(data.bezierPoints) ? (data.bezierPoints as BezierPoint[]) : [];
      const closed = Boolean(data.closed ?? true);
      const sampled = sampleBezierPath(points, closed, 16);
      if (sampled.length > 0) {
        ctx.beginPath();
        ctx.moveTo(sampled[0].x, sampled[0].y);
        for (let i = 1; i < sampled.length; i++) {
          ctx.lineTo(sampled[i].x, sampled[i].y);
        }
        if (closed) ctx.closePath();
        if (data.fillHex !== 'none') ctx.fill();
        if (layer.styles?.stroke || typeof data.strokeHex === 'string') {
          ctx.strokeStyle = layer.styles?.stroke?.color ?? String(data.strokeHex);
          ctx.stroke();
        }
      } else if (typeof Path2D !== 'undefined') {
        const svgSpecs = extractSvgPathSpecs(data);
        for (const spec of svgSpecs) {
          const path2d = new Path2D(spec.d);
          const resolvedFill = spec.fill ?? (typeof data.fillHex === 'string' ? data.fillHex : undefined);
          if (resolvedFill !== 'none') {
            if (resolvedFill && resolvedFill.startsWith('#')) {
              ctx.fillStyle = resolvedFill;
            }
            ctx.fill(path2d);
          }
          const strokeColor =
            (spec.stroke && spec.stroke !== 'none' ? spec.stroke : undefined) ??
            layer.styles?.stroke?.color ??
            (typeof data.strokeHex === 'string' && data.strokeHex !== 'none' ? data.strokeHex : undefined);
          if (strokeColor) {
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = spec.strokeWidth ?? layer.styles?.stroke?.width ?? 2;
            ctx.stroke(path2d);
          }
        }
      }
    } else if (layer.type === 'text') {
      const text = typeof data.text === 'string' ? data.text : layer.name;
      const fontSize = typeof data.fontSize === 'number' ? data.fontSize : 32;
      const boundsWidth = typeof data.boundsWidth === 'number' ? data.boundsWidth : 400;
      const fontFamily = typeof data.fontFamily === 'string' ? data.fontFamily : 'Cinzel Decorative';
      const fontWeight = typeof data.fontWeight === 'string' ? data.fontWeight : '700';
      const warp = data.warp as TextWarpConfig | undefined;
      this.ensureGoogleFontLoaded(fontFamily);
      ctx.font = `${fontWeight} ${fontSize}px "${fontFamily}", Georgia, serif`;
      if (warp && warp.preset !== 'none') {
        drawWarpedText(ctx, null, ctx.font, text, 0, 0, boundsWidth, fontSize, warp);
      } else {
        ctx.fillText(text, 0, 0);
      }
    } else if (layer.type === 'raster') {
      const width = typeof data.width === 'number' ? data.width : 256;
      const height = typeof data.height === 'number' ? data.height : 256;
      const rasterImg = this.resolveRasterImageElement(data);
      if (rasterImg) {
        ctx.drawImage(rasterImg, 0, 0, width, height);
      } else {
        ctx.fillRect(0, 0, width, height);
      }
    } else {
      const bounds = estimateLayerBounds(layer);
      if (layer.type === 'sketch_guide') {
        ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
      } else {
        ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
      }
    }

    if (isSelected) {
      const bounds = estimateLayerBounds(layer);
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = Math.max(1, 2 / this.viewport.zoom);
      ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    }

    ctx.restore();
  }

  setRenderLoop(
    getScene: () => SceneDocument | null,
    onFrame?: (stats: RenderStats) => void,
  ): void {
    this.renderLoopGetter = getScene;
    this.renderLoopOnFrame = onFrame ?? null;
    this.requestRedraw();
  }

  requestRedraw(): void {
    if (this.disposed || this.rafId !== null || !this.renderLoopGetter) return;

    const flushFrame = () => {
      this.rafId = null;
      this.rafIsTimeout = false;
      if (this.disposed || !this.renderLoopGetter) return;
      const doc = this.renderLoopGetter();
      if (doc) {
        const stats = this.renderScene(doc);
        this.renderLoopOnFrame?.(stats);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.rafIsTimeout = false;
      this.rafId = requestAnimationFrame(flushFrame);
    } else {
      this.rafIsTimeout = true;
      this.rafId = setTimeout(flushFrame, 16) as unknown as number;
    }
  }

  private releaseSurface(): void {
    if (!this.surface) return;
    if (typeof this.surface.Ve === 'number' && typeof this.surface.dispose === 'function') {
      this.surface.dispose();
    } else if (typeof this.surface.delete === 'function') {
      this.surface.delete();
    } else if (typeof this.surface.dispose === 'function') {
      this.surface.dispose();
    }
    this.surface = null;
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      if (this.rafIsTimeout) {
        clearTimeout(this.rafId);
      } else if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;
      this.rafIsTimeout = false;
    }

    this.detachContextListeners();
    this.renderLoopGetter = null;
    this.renderLoopOnFrame = null;
    this.releaseSurface();
    this.ctx2d = null;
  }

  static runRenderBenchmark(
    layerCount = 10,
  ): { elapsedMs: number; avgFrameMs: number; layersRendered: number } {
    const count = Math.max(1, Math.floor(layerCount));
    const mockCk = createBenchmarkMockCanvasKit();
    const renderer = new SkiaRenderer(null, { canvasKitInstance: mockCk });
    renderer.surface = mockCk.MakeSurface(1920, 1080);
    renderer.backend = 'canvaskit_cpu';

    const layers: LayerNode[] = [];
    for (let i = 0; i < count; i++) {
      const kind = i % 5;
      if (kind === 0) {
        layers.push({
          id: `bench-vec-${i}`,
          name: `Vector ${i}`,
          type: 'vector',
          visible: true,
          locked: false,
          opacity: 0.9,
          blendMode: BLEND_MODES[i % BLEND_MODES.length],
          transform: { x: i * 15, y: i * 10, scaleX: 1, scaleY: 1, rotationDeg: i * 3 },
          data: {
            closed: true,
            fillHex: '#2563EB',
            bezierPoints: [
              { x: 0, y: 0, inX: 0, inY: 0, outX: 40, outY: 0 },
              { x: 100, y: 0, inX: 60, inY: 0, outX: 100, outY: 40 },
              { x: 100, y: 100, inX: 100, inY: 60, outX: 0, outY: 100 },
            ],
          },
        });
      } else if (kind === 1) {
        layers.push({
          id: `bench-txt-${i}`,
          name: `Text ${i}`,
          type: 'text',
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          transform: { x: 50 + i * 10, y: 120 + i * 8, scaleX: 1, scaleY: 1, rotationDeg: 0 },
          data: {
            text: 'OTORESIM',
            fontSize: 36,
            boundsWidth: 400,
            colorHex: '#FFFFFF',
            warp: { preset: 'arc', bend: 45 },
          },
        });
      } else if (kind === 2) {
        layers.push({
          id: `bench-shp-${i}`,
          name: `Shape ${i}`,
          type: 'shape',
          visible: true,
          locked: false,
          opacity: 0.85,
          blendMode: 'multiply',
          transform: { x: 20 * i, y: 30 * i, scaleX: 1, scaleY: 1, rotationDeg: 0 },
          data: { shape: 'rect', width: 200, height: 120, fillHex: '#10B981' },
        });
      } else if (kind === 3) {
        layers.push({
          id: `bench-rst-${i}`,
          name: `Raster ${i}`,
          type: 'raster',
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'screen',
          transform: { x: 10 * i, y: 15 * i, scaleX: 1, scaleY: 1, rotationDeg: 0 },
          data: { width: 256, height: 256, fillHex: '#F59E0B' },
        });
      } else {
        layers.push({
          id: `bench-skg-${i}`,
          name: `Guide ${i}`,
          type: 'sketch_guide',
          visible: true,
          locked: false,
          opacity: 0.7,
          blendMode: 'normal',
          transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
          data: { width: 320, height: 180, colorHex: '#EC4899' },
        });
      }
    }

    const doc: SceneDocument = {
      id: 'bench-scene',
      name: 'Benchmark',
      mode: 'free',
      width: 1920,
      height: 1080,
      version: 1,
      backgroundHex: '#111318',
      layers,
    };

    const frames = 10;
    const t0 = nowMs();
    for (let f = 0; f < frames; f++) {
      renderer.renderScene(doc, { selectedLayerId: layers[0].id });
    }
    const elapsedMs = Math.max(0.001, nowMs() - t0);
    renderer.dispose();

    return {
      elapsedMs,
      avgFrameMs: elapsedMs / frames,
      layersRendered: count,
    };
  }
}
