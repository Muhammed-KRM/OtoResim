/**
 * Canli 0ms CIE-LAB renk sicakligi uyumu ve yonlu rim highlight icin
 * CanvasKit SkSL fragment shader kaynagi ve CPU Canvas 2D geri dusus motoru (T17).
 */

export const RELIGHT_SKSL_SOURCE = /* glsl */ `
uniform shader uImage;
uniform float2 uResolution;
uniform float uStrength;
uniform float3 uTargetLab;
uniform float3 uRimColor;
uniform float uLightAngleRad;

half4 main(float2 fragCoord) {
  half4 src = uImage.eval(fragCoord);
  if (src.a <= 0.001) {
    return src;
  }

  float strength = clamp(uStrength, 0.0, 1.0);
  half3 rgb = src.rgb / max(src.a, half(0.001));

  // Hedef CIE-LAB a*/b* bilesenlerinden normalize sicaklik ve ton kaymasi
  float shiftA = clamp(uTargetLab.y / 127.0, -1.0, 1.0);
  float shiftB = clamp(uTargetLab.z / 127.0, -1.0, 1.0);
  float targetLum = clamp(uTargetLab.x / 100.0, 0.0, 1.0);

  half3 warmed = rgb;
  warmed.r = clamp(warmed.r + half(strength * (0.20 * shiftB + 0.14 * shiftA)), half(0.0), half(1.0));
  warmed.g = clamp(warmed.g + half(strength * (0.06 * shiftB - 0.10 * shiftA)), half(0.0), half(1.0));
  warmed.b = clamp(warmed.b + half(strength * (-0.22 * shiftB - 0.04 * shiftA)), half(0.0), half(1.0));

  float srcLum = dot(float3(rgb), float3(0.2126, 0.7152, 0.0722));
  float lumDelta = (targetLum - srcLum) * 0.22 * strength;
  warmed = clamp(warmed + half3(half(lumDelta)), half3(0.0), half3(1.0));

  // Isik yonunde dis kenar rim highlight orneklemesi
  float2 dir = float2(cos(uLightAngleRad), sin(uLightAngleRad));
  float2 stepPx = dir * 2.0;
  half4 outerSample = uImage.eval(clamp(fragCoord - stepPx, float2(0.0), uResolution));
  float edgeFactor = clamp(float(src.a - outerSample.a), 0.0, 1.0);
  float rimMix = clamp(edgeFactor * strength * 0.55, 0.0, 0.65);

  half3 finalRgb = mix(warmed, half3(uRimColor), half(rimMix));
  return half4(finalRgb * src.a, src.a);
}
`;

export interface Canvas2dRelightOptions {
  warmShift: number;
  rimColorHex: string;
  lightAngleDeg: number;
  strength: number;
}

export interface NormalizedRelightConfig extends Canvas2dRelightOptions {
  enabled: boolean;
  rimRgbNormalized: [number, number, number];
  targetLab: [number, number, number];
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace('#', '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  if (full.length < 6) {
    return [255, 224, 178];
  }
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return [255, 224, 178];
  }
  return [r, g, b];
}

/**
 * Normalizes `layer.data.relight` (from either `RelightControlsSection` or `relight.live_apply`)
 * into a unified shader configuration. Returns null if relight is absent or disabled.
 */
export function normalizeRelightConfig(raw: unknown): NormalizedRelightConfig | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.enabled === false) {
    return null;
  }

  const rawStrength =
    typeof obj.strength === 'number'
      ? obj.strength
      : typeof obj.rimStrength === 'number'
        ? obj.rimStrength
        : 0.5;
  const normStrength = Number.isFinite(rawStrength)
    ? Math.max(0, Math.min(1, rawStrength > 1 ? rawStrength / 100 : rawStrength))
    : 0;

  if (normStrength <= 0 && obj.enabled !== true) {
    return null;
  }

  const rawWarm =
    typeof obj.warmShift === 'number'
      ? obj.warmShift
      : typeof obj.temperature === 'number'
        ? obj.temperature
        : 0;
  const normWarm = Number.isFinite(rawWarm)
    ? Math.max(-1, Math.min(1, Math.abs(rawWarm) > 1 ? rawWarm / 100 : rawWarm))
    : 0;

  const lightAngleDeg =
    typeof obj.lightAngleDeg === 'number' && Number.isFinite(obj.lightAngleDeg)
      ? obj.lightAngleDeg
      : 45;
  const rimColorHex =
    typeof obj.rimColorHex === 'string' && obj.rimColorHex.trim()
      ? obj.rimColorHex.trim()
      : '#60A5FA';

  const [r, g, b] = parseHexRgb(rimColorHex);
  const targetLab: [number, number, number] =
    Array.isArray(obj.targetLab) && obj.targetLab.length >= 3
      ? [
          Number(obj.targetLab[0]) || 65,
          Number(obj.targetLab[1]) || 0,
          Number(obj.targetLab[2]) || 0,
        ]
      : [65, normWarm * 24, normWarm * 58];

  return {
    enabled: true,
    warmShift: normWarm,
    strength: normStrength,
    lightAngleDeg,
    rimColorHex,
    rimRgbNormalized: [r / 255, g / 255, b / 255],
    targetLab,
  };
}

/**
 * CanvasKit RuntimeEffect mevcutsa SkSL relight shader'ini derler; yoksa null dondurur.
 */
export function compileLiveRelightShader(ck: any): any | null {
  try {
    return ck?.RuntimeEffect?.Make?.(RELIGHT_SKSL_SOURCE) ?? null;
  } catch {
    return null;
  }
}

/**
 * Builds a CanvasKit SkSL RuntimeEffect shader bound to `skImage` for 0ms GPU relighting.
 */
export function createLiveRelightSkiaShader(
  ck: any,
  effect: any,
  skImage: any,
  width: number,
  height: number,
  config: NormalizedRelightConfig,
): { shader: any; imageShader: any } | null {
  if (!ck || !effect || !skImage) return null;
  if (
    typeof skImage.makeShaderOptions !== 'function' ||
    typeof effect.makeShaderWithChildren !== 'function'
  ) {
    return null;
  }
  try {
    const clampMode = ck.TileMode?.Clamp ?? 0;
    const filterMode = ck.FilterMode?.Linear ?? 1;
    const mipmapMode = ck.MipmapMode?.None ?? 0;
    const imageShader = skImage.makeShaderOptions(clampMode, clampMode, filterMode, mipmapMode);
    if (!imageShader) return null;

    const uniforms = [
      width,
      height,
      config.strength,
      config.targetLab[0],
      config.targetLab[1],
      config.targetLab[2],
      config.rimRgbNormalized[0],
      config.rimRgbNormalized[1],
      config.rimRgbNormalized[2],
      (config.lightAngleDeg * Math.PI) / 180,
    ];
    const shader = effect.makeShaderWithChildren(uniforms, [imageShader]);
    if (!shader) {
      imageShader.delete?.();
      return null;
    }
    return { shader, imageShader };
  } catch {
    return null;
  }
}

/**
 * WebGL/SkSL olmadiginda 0ms Canvas 2D piksel tamponu uzerinde renk sicakligi
 * ve yonlu rim highlight uygular; her pikselin alpha baytini birebir korur.
 */
export function applyCanvas2dRelightTint(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: Canvas2dRelightOptions,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return out;
  }

  const strength = Math.max(0, Math.min(1, options.strength));
  if (strength <= 0) {
    return out;
  }

  const rawWarm = options.warmShift;
  const normWarm = Math.max(-1, Math.min(1, Math.abs(rawWarm) > 1 ? rawWarm / 100 : rawWarm));
  const [rimR, rimG, rimB] = parseHexRgb(options.rimColorHex);

  const rad = (options.lightAngleDeg * Math.PI) / 180;
  const dx = Math.round(Math.cos(rad));
  const dy = Math.round(Math.sin(rad));

  const rShift = normWarm * strength * 42;
  const gShift = normWarm * strength * 14;
  const bShift = -normWarm * strength * 46;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const alpha = rgba[idx + 3];
      out[idx + 3] = alpha;

      if (alpha === 0) {
        continue;
      }

      let r = rgba[idx] + rShift;
      let g = rgba[idx + 1] + gShift;
      let b = rgba[idx + 2] + bShift;

      const nx = x - dx;
      const ny = y - dy;
      const neighborAlpha =
        nx >= 0 && nx < width && ny >= 0 && ny < height
          ? rgba[(ny * width + nx) * 4 + 3]
          : 0;

      if (alpha > neighborAlpha) {
        const edgeRatio = (alpha - neighborAlpha) / 255;
        const rimWeight = Math.min(0.6, edgeRatio * strength * 0.45);
        r = r * (1 - rimWeight) + rimR * rimWeight;
        g = g * (1 - rimWeight) + rimG * rimWeight;
        b = b * (1 - rimWeight) + rimB * rimWeight;
      }

      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
    }
  }

  return out;
}
