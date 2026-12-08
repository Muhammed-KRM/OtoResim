import { describe, expect, it } from 'vitest';
import {
  BLEND_MODES,
  createEmptySceneDocument,
  type BezierPoint,
  type LayerNode,
  type SceneDocument,
} from '@otoresim/shared-schema';
import {
  ORESIM_FORMAT,
  ORESIM_SCHEMA_VERSION,
  deserializeOresim,
  serializeOresim,
} from '../engine/io/OresimSerializer.js';
import {
  exportToPsd,
  importFromPsd,
  mapBlendModeToPsd,
  mapPsdBlendModeToOtoResim,
} from '../engine/io/PsdBridge.js';
import {
  MAX_YOUTUBE_JPG_BYTES,
  bytesToBlob,
  exportPerLayerPngs,
  exportScenePdf,
  exportScenePng,
  exportSceneSvg,
  exportSceneWebp,
  exportYouTubeJpg,
} from '../engine/io/ExportPipeline.js';

function createSampleBezierSquare(): BezierPoint[] {
  return [
    { x: 40, y: 40, inX: 40, inY: 40, outX: 40, outY: 40 },
    { x: 240, y: 40, inX: 240, inY: 40, outX: 240, outY: 40 },
    { x: 240, y: 180, inX: 240, inY: 180, outX: 240, outY: 180 },
    { x: 40, y: 180, inX: 40, inY: 180, outX: 40, outY: 180 },
  ];
}

function createSolidTestImageData(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return { width, height, data };
}

describe('OresimSerializer (.oresim JSON)', () => {
  it('round-trips a SceneDocument preserving all 27 blend modes, styles, transform, and data', () => {
    const doc = createEmptySceneDocument('doc_oresim_1', 'Arayış Kapak Sahnesi', 'thumbnail', 1920, 1080);
    doc.backgroundHex = '#0D1117';

    doc.layers = BLEND_MODES.map((blendMode, index): LayerNode => ({
      id: `layer_${index}`,
      name: `Katman ${index} (${blendMode})`,
      type: index % 3 === 0 ? 'vector' : index % 3 === 1 ? 'text' : 'shape',
      semanticRole: index === 0 ? 'ai_background' : undefined,
      visible: index % 5 !== 0,
      locked: index % 4 === 0,
      opacity: Math.round(((index + 1) / BLEND_MODES.length) * 100) / 100,
      blendMode,
      transform: {
        x: index * 10,
        y: index * 5,
        scaleX: 1 + index * 0.01,
        scaleY: 1,
        rotationDeg: index - 10,
        skewXDeg: index === 2 ? -5 : 0,
      },
      styles: {
        stroke: { color: '#EF4444', width: 3 },
        dropShadow: { color: '#000000', blur: 12, offsetX: 4, offsetY: 6, opacity: 0.75 },
        outerGlow: { color: '#F59E0B', blur: 8, strength: 0.5 },
        blurPx: index === 0 ? 14 : 0,
      },
      data: {
        text: `Başlık ${index}`,
        tags: ['youtube', 'arayis'],
        nested: { enabled: true, weight: index },
      },
    }));

    const raw = serializeOresim(doc);
    const parsedEnvelope = JSON.parse(raw) as {
      format: string;
      schemaVersion: number;
      document: SceneDocument;
    };

    expect(parsedEnvelope.format).toBe(ORESIM_FORMAT);
    expect(parsedEnvelope.schemaVersion).toBe(ORESIM_SCHEMA_VERSION);

    const restored = deserializeOresim(raw);
    expect(restored.id).toBe(doc.id);
    expect(restored.name).toBe(doc.name);
    expect(restored.mode).toBe('thumbnail');
    expect(restored.width).toBe(1920);
    expect(restored.height).toBe(1080);
    expect(restored.backgroundHex).toBe('#0D1117');
    expect(restored.layers).toHaveLength(27);

    for (let i = 0; i < BLEND_MODES.length; i++) {
      expect(restored.layers[i].blendMode).toBe(BLEND_MODES[i]);
      expect(restored.layers[i].styles).toEqual(doc.layers[i].styles);
      expect(restored.layers[i].transform).toEqual(doc.layers[i].transform);
      expect(restored.layers[i].data).toEqual(doc.layers[i].data);
    }
  });

  it('throws descriptive Errors on malformed JSON or invalid .oresim envelope/schema', () => {
    expect(() => deserializeOresim('')).toThrow(/non-empty/i);
    expect(() => deserializeOresim('{broken json')).toThrow(/Invalid \.oresim JSON/i);
    expect(() =>
      deserializeOresim(JSON.stringify({ format: 'wrong', schemaVersion: 1, document: {} })),
    ).toThrow(/Invalid \.oresim format/i);
    expect(() =>
      deserializeOresim(
        JSON.stringify({ format: ORESIM_FORMAT, schemaVersion: 99, document: {} }),
      ),
    ).toThrow(/Unsupported \.oresim schemaVersion/i);

    const badBlendDoc = createEmptySceneDocument('doc_bad', 'Bad');
    badBlendDoc.layers.push({
      id: 'l1',
      name: 'Bad Blend',
      type: 'shape',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'invalid_mode' as unknown as LayerNode['blendMode'],
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
    });
    const invalidEnvelope = JSON.stringify({
      format: ORESIM_FORMAT,
      schemaVersion: ORESIM_SCHEMA_VERSION,
      document: badBlendDoc,
    });
    expect(() => deserializeOresim(invalidEnvelope)).toThrow(/blendMode/i);
  });
});

describe('T21: PsdBridge bidirectional .PSD export & import', () => {
  it('maps all 27 OtoResim blend modes cleanly to PSD and back', () => {
    for (const mode of BLEND_MODES) {
      const psdMode = mapBlendModeToPsd(mode);
      const roundTripped = mapPsdBlendModeToOtoResim(psdMode);
      expect(roundTripped).toBe(mode);
    }
    expect(mapPsdBlendModeToOtoResim(undefined)).toBe('normal');
    expect(mapPsdBlendModeToOtoResim('pass through')).toBe('normal');
  });

  it('exports multi-layer SceneDocument to valid 8BPS PSD and round-trips layers, opacity, blend modes, text, raster, and effects', () => {
    const doc = createEmptySceneDocument('doc_psd_t21', 'T21 PSD Sahnesi', 'thumbnail', 1280, 720);

    const vectorLayer: LayerNode = {
      id: 'layer_vec',
      name: 'Vektör Şerit',
      type: 'vector',
      visible: true,
      locked: false,
      opacity: 0.8,
      blendMode: 'multiply',
      transform: { x: 20, y: 30, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#FACC15', width: 4 },
        dropShadow: { color: '#000000', blur: 10, offsetX: 6, offsetY: 8, opacity: 0.7 },
      },
      data: {
        bezierPoints: createSampleBezierSquare(),
        closed: true,
        fillHex: '#DC2626',
        strokeHex: '#FACC15',
        strokeWidth: 4,
        width: 200,
        height: 140,
      },
    };

    const shapeLayer: LayerNode = {
      id: 'layer_shape',
      name: 'Arka Kutu',
      type: 'shape',
      visible: false,
      locked: false,
      opacity: 0.65,
      blendMode: 'screen',
      transform: { x: 100, y: 120, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        shape: 'rect',
        width: 160,
        height: 90,
        fillHex: '#1D4ED8',
      },
    };

    const textLayer: LayerNode = {
      id: 'layer_text',
      name: 'Ana Başlık',
      type: 'text',
      visible: true,
      locked: false,
      opacity: 0.9,
      blendMode: 'overlay',
      transform: { x: 80, y: 240, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        text: 'YENİ BÖLÜM: Arayış',
        fontFamily: 'Montserrat',
        fontSize: 72,
        colorHex: '#FFFFFF',
        align: 'left',
      },
    };

    const rasterPixels = createSolidTestImageData(16, 16, [34, 197, 94, 255]);
    const rasterLayer: LayerNode = {
      id: 'layer_raster',
      name: 'Karakter Katmanı',
      type: 'raster',
      visible: true,
      locked: false,
      opacity: 0.5,
      blendMode: 'soft_light',
      transform: { x: 400, y: 150, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        width: 16,
        height: 16,
        imageData: rasterPixels,
      },
    };

    doc.layers = [vectorLayer, shapeLayer, textLayer, rasterLayer];

    const psdBytes = exportToPsd(doc);
    expect(psdBytes).toBeInstanceOf(Uint8Array);
    expect(psdBytes.byteLength).toBeGreaterThan(26);

    // Assert valid Adobe PSD signature: "8BPS"
    const headerSig = String.fromCharCode(psdBytes[0], psdBytes[1], psdBytes[2], psdBytes[3]);
    expect(headerSig).toBe('8BPS');

    const imported = importFromPsd(psdBytes);
    expect(imported.width).toBe(1280);
    expect(imported.height).toBe(720);
    expect(imported.layers).toHaveLength(4);

    // Layer 0: vector
    expect(imported.layers[0].name).toBe('Vektör Şerit');
    expect(imported.layers[0].type).toBe('vector');
    expect(imported.layers[0].visible).toBe(true);
    expect(imported.layers[0].blendMode).toBe('multiply');
    expect(Math.abs(imported.layers[0].opacity - 0.8)).toBeLessThan(0.01);
    expect(imported.layers[0].styles?.dropShadow).toBeDefined();
    expect(imported.layers[0].styles?.stroke).toBeDefined();

    // Layer 1: hidden shape
    expect(imported.layers[1].name).toBe('Arka Kutu');
    expect(imported.layers[1].visible).toBe(false);
    expect(imported.layers[1].blendMode).toBe('screen');
    expect(Math.abs(imported.layers[1].opacity - 0.65)).toBeLessThan(0.01);

    // Layer 2: live text
    expect(imported.layers[2].name).toBe('Ana Başlık');
    expect(imported.layers[2].type).toBe('text');
    expect(imported.layers[2].visible).toBe(true);
    expect(imported.layers[2].blendMode).toBe('overlay');
    expect(Math.abs(imported.layers[2].opacity - 0.9)).toBeLessThan(0.01);
    expect(imported.layers[2].data?.text).toBe('YENİ BÖLÜM: Arayış');

    // Layer 3: raster with pixel buffer preserved
    expect(imported.layers[3].name).toBe('Karakter Katmanı');
    expect(imported.layers[3].type).toBe('raster');
    expect(imported.layers[3].blendMode).toBe('soft_light');
    expect(Math.abs(imported.layers[3].opacity - 0.5)).toBeLessThan(0.01);
    const importedImg = imported.layers[3].data?.imageData as {
      width: number;
      height: number;
      data: Uint8ClampedArray;
    };
    expect(importedImg.width).toBe(16);
    expect(importedImg.height).toBe(16);
    expect(importedImg.data[0]).toBe(34);
    expect(importedImg.data[1]).toBe(197);
    expect(importedImg.data[2]).toBe(94);
    expect(importedImg.data[3]).toBe(255);
  });
});

describe('T22: ExportPipeline (< 2 MB YouTube JPG binary search & multi-format exports)', () => {
  it('converges binary search below 2,097,152 bytes with highest fitting quality on dense 1920x1080 JPEG', async () => {
    expect(MAX_YOUTUBE_JPG_BYTES).toBe(2_097_152);

    const attemptedQualities: number[] = [];
    // Simulated dense 1920x1080 encoder:
    // At q=0.95 -> ~2,720,000 bytes (> 2.5 MB)
    // At q=0.55 -> ~1,600,000 bytes
    // Crossover at 2,097,152 bytes is q ≈ 0.72755
    const denseEncoder = (quality: number): Uint8Array => {
      attemptedQualities.push(quality);
      const size = Math.round(60_000 + quality * 2_800_000);
      const buf = new Uint8Array(size);
      buf[0] = 0xff;
      buf[1] = 0xd8;
      buf[size - 2] = 0xff;
      buf[size - 1] = 0xd9;
      return buf;
    };

    const result = await exportYouTubeJpg({
      width: 1920,
      height: 1080,
      encodeJpeg: denseEncoder,
    });

    expect(result.sizeBytes).toBeLessThanOrEqual(MAX_YOUTUBE_JPG_BYTES);
    expect(result.bytes.byteLength).toBe(result.sizeBytes);
    expect(result.qualityUsed).toBeGreaterThanOrEqual(0.55);
    expect(result.qualityUsed).toBeLessThan(0.95);
    // Exact analytical crossover is ~0.72755; binary search should land very close below it
    expect(result.qualityUsed).toBeGreaterThan(0.72);
    expect(result.qualityUsed).toBeLessThanOrEqual(0.73);
    expect(attemptedQualities[0]).toBe(0.95);
  });

  it('uses proportional resolution step-down fallback when even quality=0.55 exceeds maxBytes', async () => {
    const result = await exportYouTubeJpg({
      width: 1920,
      height: 1080,
      encodeJpeg: (quality, w = 1920, h = 1080) => {
        // Density so high that 1920x1080 at q=0.55 is ~2.85 MB, requiring downscale
        const bytes = Math.round(w * h * quality * 2.5);
        return new Uint8Array(bytes);
      },
    });

    expect(result.sizeBytes).toBeLessThanOrEqual(MAX_YOUTUBE_JPG_BYTES);
    expect(result.bytes.byteLength).toBe(result.sizeBytes);
  });

  it('supports headless fallback when no encodeJpeg or canvasEl is supplied', async () => {
    const result = await exportYouTubeJpg({ width: 1920, height: 1080 });
    expect(result.sizeBytes).toBeLessThanOrEqual(MAX_YOUTUBE_JPG_BYTES);
    expect(result.bytes[0]).toBe(0xff);
    expect(result.bytes[1]).toBe(0xd8);
    expect(result.bytes[result.bytes.length - 2]).toBe(0xff);
    expect(result.bytes[result.bytes.length - 1]).toBe(0xd9);
  });

  it('exports clean DOMPurify-sanitized SVG markup from vector, shape, and text layers', () => {
    const doc = createEmptySceneDocument('doc_svg', 'SVG Test', 'logo', 800, 600);
    doc.backgroundHex = '#090D16';
    doc.layers = [
      {
        id: 'vec_1',
        name: 'Logo Path',
        type: 'vector',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 10, y: 20, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: {
          bezierPoints: createSampleBezierSquare(),
          closed: true,
          fillHex: '#EF4444',
          strokeHex: '#FFFFFF',
          strokeWidth: 3,
        },
      },
      {
        id: 'shape_1',
        name: 'Badge Circle',
        type: 'shape',
        visible: true,
        locked: false,
        opacity: 0.85,
        blendMode: 'screen',
        transform: { x: 400, y: 300, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: {
          shape: 'circle',
          radius: 90,
          fillHex: '#3B82F6',
        },
      },
      {
        id: 'text_1',
        name: 'Başlık',
        type: 'text',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 120, y: 480, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: {
          text: 'OtoResim <script>alert(1)</script>',
          fontFamily: 'Montserrat',
          fontSize: 48,
          colorHex: '#FFFFFF',
          align: 'left',
        },
      },
    ];

    const svg = exportSceneSvg(doc);
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 800 600"');
    expect(svg).toContain('<path');
    expect(svg).toContain('<circle');
    expect(svg).toContain('<text');
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('onload=');
  });

  it('exports valid PNG, WebP, PDF, and per-layer PNG artifacts in headless environment', async () => {
    const doc = createEmptySceneDocument('doc_multi', 'Multi Format', 'thumbnail', 1920, 1080);
    doc.layers = [
      {
        id: 'l1',
        name: 'BG',
        type: 'shape',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: { shape: 'rect', width: 64, height: 64, fillHex: '#1E293B' },
      },
      {
        id: 'l2',
        name: 'Hidden Layer',
        type: 'shape',
        visible: false,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: { shape: 'rect', width: 32, height: 32, fillHex: '#F97316' },
      },
      {
        id: 'l3',
        name: 'Headline',
        type: 'text',
        visible: true,
        locked: false,
        opacity: 0.9,
        blendMode: 'normal',
        transform: { x: 100, y: 200, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: { text: 'ARAYIS', fontSize: 64, colorHex: '#FFFFFF' },
      },
    ];

    const png = await exportScenePng(doc);
    expect(Array.from(png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const webp = await exportSceneWebp(doc);
    expect(String.fromCharCode(...webp.subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...webp.subarray(8, 12))).toBe('WEBP');

    const pdf = await exportScenePdf(doc, { title: 'Kapak PDF' });
    const pdfStr = new TextDecoder().decode(pdf);
    expect(pdfStr.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfStr).toContain('%%EOF');

    const perLayer = await exportPerLayerPngs(doc);
    expect(perLayer).toHaveLength(2);
    expect(perLayer[0].layerId).toBe('l1');
    expect(perLayer[1].layerId).toBe('l3');
    expect(Array.from(perLayer[0].bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const blob = bytesToBlob(png, 'image/png');
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(png.byteLength);
  });
});
