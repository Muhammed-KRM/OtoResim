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
  horizontalDistort?: number;
  verticalDistort?: number;
}

export interface WarpedGlyphTransform {
  char: string;
  index: number;
  x: number;
  y: number;
  rotationRad: number;
  scaleX: number;
  scaleY: number;
}

function clampDistortion(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-100, Math.min(100, value)) / 100;
}

/**
 * Computes deterministic per-glyph coordinates, rotations (radians), and scale factors
 * for all 8 text warp presets. Preserves Unicode/Turkish codepoints via `Array.from(text)`.
 */
export function computeWarpedGlyphTransforms(
  text: string,
  config: TextWarpConfig,
  boundsWidth: number,
  fontSize: number,
): WarpedGlyphTransform[] {
  const chars = Array.from(text);
  const count = chars.length;
  if (count === 0) return [];

  const safeBoundsWidth = Math.max(1, Number.isFinite(boundsWidth) ? boundsWidth : 1);
  const safeFontSize = Math.max(1, Number.isFinite(fontSize) ? fontSize : 1);
  const charAdvance = Math.min(safeFontSize * 0.62, safeBoundsWidth / count);
  const totalWidth = charAdvance * count;
  const centerX = totalWidth / 2;
  const halfSpan = Math.max(charAdvance * 0.5, totalWidth / 2);

  const bendNorm = clampDistortion(config.bend);
  const hDist = clampDistortion(config.horizontalDistort);
  const vDist = clampDistortion(config.verticalDistort);

  const isZeroWarp =
    config.preset === 'none' || (bendNorm === 0 && hDist === 0 && vDist === 0);

  return chars.map((char, index) => {
    const baseX = (index + 0.5) * charAdvance;
    if (isZeroWarp) {
      return {
        char,
        index,
        x: baseX,
        y: 0,
        rotationRad: 0,
        scaleX: 1,
        scaleY: 1,
      };
    }

    // Center-sampled u in (-1, 1) avoids simultaneous zero crossings for short strings (e.g. 3 chars).
    const u = count === 1 ? 0 : ((index + 0.5) / count) * 2 - 1;
    let x = baseX;
    let y = 0;
    let rotationRad = 0;
    let scaleX = 1;
    let scaleY = 1;

    switch (config.preset) {
      case 'arc': {
        const sweep = bendNorm * Math.PI * 0.6;
        if (Math.abs(sweep) > 1e-5) {
          const radius = halfSpan / (sweep / 2);
          const phi = u * (sweep / 2);
          const endDrop = radius * (1 - Math.cos(sweep / 2));
          x = centerX + radius * Math.sin(phi);
          y = radius * (1 - Math.cos(phi)) - 0.5 * endDrop;
          rotationRad = phi;
        }
        break;
      }

      case 'arch': {
        const amplitude = bendNorm * safeFontSize * 1.1;
        y = -amplitude * (0.5 - u * u);
        scaleY = Math.max(0.25, 1 - 0.12 * Math.abs(bendNorm) * u * u);
        break;
      }

      case 'wave': {
        const amplitude = bendNorm * safeFontSize * 0.85;
        y = -amplitude * Math.sin(Math.PI * u);
        const slope = (-amplitude * Math.PI * Math.cos(Math.PI * u)) / halfSpan;
        rotationRad = Math.atan(slope);
        scaleX = Math.max(0.25, 1 + 0.1 * bendNorm * Math.cos(Math.PI * u));
        break;
      }

      case 'flag': {
        const freq = Math.PI * 1.25;
        const amplitude = bendNorm * safeFontSize * 0.85;
        y = -amplitude * Math.sin(freq * u);
        const slope = (-amplitude * freq * Math.cos(freq * u)) / halfSpan;
        rotationRad = Math.atan(slope) * 0.35;
        scaleY = Math.max(0.25, 1 + 0.15 * bendNorm * Math.cos(freq * u));
        break;
      }

      case 'bulge': {
        const envelope = Math.cos((Math.PI / 2) * u);
        scaleY = Math.max(0.25, 1 + bendNorm * 0.75 * envelope);
        scaleX = Math.max(0.25, 1 + bendNorm * 0.25 * envelope);
        y = -bendNorm * safeFontSize * 0.25 * envelope;
        break;
      }

      case 'fish': {
        const envelope = Math.sin(Math.PI * (u + 0.35));
        scaleY = Math.max(0.25, 1 + bendNorm * 0.65 * envelope);
        scaleX = Math.max(0.25, 1 + bendNorm * 0.2 * Math.cos(Math.PI * u));
        y = -bendNorm * safeFontSize * 0.35 * Math.sin(Math.PI * u);
        const slope = (-bendNorm * safeFontSize * 0.35 * Math.PI * Math.cos(Math.PI * u)) / halfSpan;
        rotationRad = Math.atan(slope) * 0.5;
        break;
      }

      case 'perspective': {
        const taper = Math.max(0.2, 1 - bendNorm * 0.55 * u);
        scaleX = taper;
        scaleY = taper;
        x = centerX + (baseX - centerX) * (1 - bendNorm * 0.15 * u);
        y = bendNorm * safeFontSize * 0.3 * u;
        rotationRad = bendNorm * 0.12 * u;
        break;
      }

      case 'none':
      default:
        break;
    }

    if (hDist !== 0) {
      x += hDist * halfSpan * 0.25 * (1 - u * u);
      scaleX = Math.max(0.2, scaleX * (1 + hDist * 0.4 * u));
    }

    if (vDist !== 0) {
      y += vDist * safeFontSize * 0.4 * u;
      scaleY = Math.max(0.2, scaleY * (1 + vDist * 0.4 * u));
    }

    return {
      char,
      index,
      x,
      y,
      rotationRad,
      scaleX,
      scaleY,
    };
  });
}

/**
 * Renders warped text onto either a CanvasKit `Canvas` or a standard 2D `CanvasRenderingContext2D`.
 */
export function drawWarpedText(
  canvas: any,
  paint: any,
  font: any,
  text: string,
  originX: number,
  originY: number,
  boundsWidth: number,
  fontSize: number,
  config: TextWarpConfig,
): void {
  if (!canvas || !text) return;

  const glyphs = computeWarpedGlyphTransforms(text, config, boundsWidth, fontSize);
  if (glyphs.length === 0) return;

  const isCanvasKit = typeof canvas.drawText === 'function';
  const isCanvas2D = !isCanvasKit && typeof canvas.fillText === 'function';
  if (!isCanvasKit && !isCanvas2D) return;

  if (isCanvas2D && typeof font === 'string' && font.length > 0) {
    canvas.font = font;
  }

  for (const glyph of glyphs) {
    canvas.save();
    canvas.translate(originX + glyph.x, originY + glyph.y);

    if (glyph.rotationRad !== 0) {
      if (isCanvasKit) {
        canvas.rotate((glyph.rotationRad * 180) / Math.PI, 0, 0);
      } else {
        canvas.rotate(glyph.rotationRad);
      }
    }

    if (glyph.scaleX !== 1 || glyph.scaleY !== 1) {
      canvas.scale(glyph.scaleX, glyph.scaleY);
    }

    if (isCanvasKit) {
      canvas.drawText(glyph.char, 0, 0, paint, font);
    } else {
      canvas.fillText(glyph.char, 0, 0);
    }

    canvas.restore();
  }
}
