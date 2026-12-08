import type { LayerNode } from '@otoresim/shared-schema';

export type ThumbnailTemplateId =
  | 'arayis_signature'
  | 'reverse_layout'
  | 'cinematic_center';

export const THUMBNAIL_CANVAS_WIDTH = 1920;
export const THUMBNAIL_CANVAS_HEIGHT = 1080;

export const ARAYIS_LAYER_ROLES = [
  'ai_background',
  'speaker_cutout',
  'shape_banner',
  'text_badge',
  'text_headline_accent',
  'text_headline_primary',
  'frame_inner',
  'frame_outer',
] as const;

export type ThumbnailLayerRole = (typeof ARAYIS_LAYER_ROLES)[number];

export interface ThumbnailTemplateBuildOptions {
  headlinePrimary?: string;
  headlineAccent?: string;
  badgeText?: string;
}

export interface ThumbnailTemplateDefinition {
  id: ThumbnailTemplateId;
  name: string;
  subtitle: string;
  description: string;
  width: number;
  height: number;
  layerCount: number;
  accentHex: string;
  previewPalette: readonly [string, string, string];
  build: (options?: ThumbnailTemplateBuildOptions) => LayerNode[];
}

export const DEFAULT_HEADLINE_SUGGESTIONS: string[] = [
  'BU SIRRI KİMSE ANLATMADI',
  'TEK HATADA HER ŞEY DEĞİŞTİ',
  'GERÇEK SONUNDA ORTAYA ÇIKTI',
  'SIFIRDAN ZİRVEYE 3 ADIM',
  'ASLA YAPMAMAN GEREKEN HATA',
];

function resolveTextOption(value: string | undefined, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function buildArayisSignatureLayers(options?: ThumbnailTemplateBuildOptions): LayerNode[] {
  const badgeText = resolveTextOption(options?.badgeText, 'YENİ BÖLÜM');
  const headlineAccent = resolveTextOption(options?.headlineAccent, 'GERÇEK ORTAYA ÇIKTI');
  const headlinePrimary = resolveTextOption(options?.headlinePrimary, 'KİMSENİN GÖRMEDİĞİ');

  return [
    {
      id: 'ai_background',
      name: 'AI Arka Plan',
      type: 'raster',
      semanticRole: 'ai_background',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: { blurPx: 8 },
      data: {
        width: THUMBNAIL_CANVAS_WIDTH,
        height: THUMBNAIL_CANVAS_HEIGHT,
        fillHex: '#0F172A',
        blurPx: 8,
        blurMinPx: 0,
        blurMaxPx: 30,
        darkenStrength: 0.38,
        vignetteStrength: 0.45,
        vignetteColorHex: '#05070B',
        templateId: 'arayis_signature',
      },
    },
    {
      id: 'speaker_cutout',
      name: 'Konuşmacı Dekupe',
      type: 'raster',
      semanticRole: 'speaker_cutout',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 1060, y: 70, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        dropShadow: { color: '#000000', blur: 32, offsetX: -12, offsetY: 14, opacity: 0.6 },
        outerGlow: { color: '#60A5FA', blur: 24, strength: 0.45 },
      },
      data: {
        width: 780,
        height: 1010,
        fillHex: '#1E293B',
        placeholderKind: 'portrait_cutout',
        cutoutMode: 'auto_alpha',
        relight: {
          enabled: true,
          mode: 'live',
          strength: 0.65,
          lightAngleDeg: 35,
          rimColorHex: '#60A5FA',
          warmShift: 0.18,
        },
      },
    },
    {
      id: 'shape_banner',
      name: 'Eğik Şerit (-5°)',
      type: 'shape',
      semanticRole: 'shape_banner',
      visible: true,
      locked: false,
      opacity: 0.96,
      blendMode: 'normal',
      transform: { x: 96, y: 520, scaleX: 1, scaleY: 1, rotationDeg: -5, skewXDeg: -5 },
      styles: {
        dropShadow: { color: '#000000', blur: 22, offsetX: 0, offsetY: 10, opacity: 0.55 },
      },
      data: {
        shape: 'rect',
        width: 960,
        height: 148,
        cornerRadius: 12,
        fillHex: '#F8FAFC',
        fillColor: '#F8FAFC',
        ribbonStyle: 'skewed_strip',
      },
    },
    {
      id: 'text_badge',
      name: 'Rozet Metni',
      type: 'text',
      semanticRole: 'text_badge',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 112, y: 196, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#0B0D12', width: 2 },
        dropShadow: { color: '#000000', blur: 10, offsetX: 0, offsetY: 4, opacity: 0.6 },
      },
      data: {
        text: badgeText,
        fontSize: 42,
        fontWeight: 800,
        fontFamily: 'Inter',
        fillHex: '#FACC15',
        fillColor: '#FACC15',
        backgroundHex: '#1E293B',
        boundsWidth: 420,
        letterSpacing: 3,
      },
    },
    {
      id: 'text_headline_accent',
      name: 'Vurgu Başlığı',
      type: 'text',
      semanticRole: 'text_headline_accent',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 128, y: 620, scaleX: 1, scaleY: 1, rotationDeg: -5, skewXDeg: -5 },
      styles: {
        dropShadow: { color: '#000000', blur: 8, offsetX: 0, offsetY: 4, opacity: 0.35 },
      },
      data: {
        text: headlineAccent,
        fontSize: 74,
        fontWeight: 900,
        fontFamily: 'Inter',
        fillHex: '#DC2626',
        fillColor: '#DC2626',
        boundsWidth: 900,
      },
    },
    {
      id: 'text_headline_primary',
      name: 'Ana Başlık',
      type: 'text',
      semanticRole: 'text_headline_primary',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 108, y: 420, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#05070B', width: 6 },
        dropShadow: { color: '#000000', blur: 20, offsetX: 0, offsetY: 10, opacity: 0.8 },
      },
      data: {
        text: headlinePrimary,
        fontSize: 112,
        fontWeight: 900,
        fontFamily: 'Inter',
        fillHex: '#FFFFFF',
        fillColor: '#FFFFFF',
        boundsWidth: 960,
      },
    },
    {
      id: 'frame_inner',
      name: 'İç Çerçeve',
      type: 'shape',
      semanticRole: 'frame_inner',
      visible: true,
      locked: false,
      opacity: 0.42,
      blendMode: 'screen',
      transform: { x: 34, y: 34, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#93C5FD', width: 3 },
      },
      data: {
        shape: 'rect',
        width: 1852,
        height: 1012,
        cornerRadius: 16,
        fillHex: 'none',
        fillColor: 'transparent',
        frameKind: 'inner_border',
      },
    },
    {
      id: 'frame_outer',
      name: 'Dış Vinyet Çerçevesi',
      type: 'shape',
      semanticRole: 'frame_outer',
      visible: true,
      locked: false,
      opacity: 0.85,
      blendMode: 'multiply',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#05070B', width: 28 },
      },
      data: {
        shape: 'rect',
        width: THUMBNAIL_CANVAS_WIDTH,
        height: THUMBNAIL_CANVAS_HEIGHT,
        cornerRadius: 0,
        fillHex: 'none',
        fillColor: 'transparent',
        vignetteBorderPx: 28,
        frameKind: 'outer_vignette',
      },
    },
  ];
}

function buildReverseLayoutLayers(options?: ThumbnailTemplateBuildOptions): LayerNode[] {
  const badgeText = resolveTextOption(options?.badgeText, 'ÖZEL ANALİZ');
  const headlineAccent = resolveTextOption(options?.headlineAccent, 'HER ŞEY DEĞİŞTİ');
  const headlinePrimary = resolveTextOption(options?.headlinePrimary, 'BÜYÜK KIRILMA');

  return [
    {
      id: 'ai_background',
      name: 'AI Arka Plan',
      type: 'raster',
      semanticRole: 'ai_background',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: { blurPx: 10 },
      data: {
        width: THUMBNAIL_CANVAS_WIDTH,
        height: THUMBNAIL_CANVAS_HEIGHT,
        fillHex: '#1A1423',
        blurPx: 10,
        blurMinPx: 0,
        blurMaxPx: 30,
        darkenStrength: 0.42,
        vignetteStrength: 0.48,
        vignetteColorHex: '#07050A',
        templateId: 'reverse_layout',
      },
    },
    {
      id: 'speaker_cutout',
      name: 'Konuşmacı Dekupe',
      type: 'raster',
      semanticRole: 'speaker_cutout',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 80, y: 70, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        dropShadow: { color: '#000000', blur: 32, offsetX: 14, offsetY: 14, opacity: 0.62 },
        outerGlow: { color: '#FFB74D', blur: 22, strength: 0.48 },
      },
      data: {
        width: 780,
        height: 1010,
        fillHex: '#272033',
        placeholderKind: 'portrait_cutout',
        cutoutMode: 'auto_alpha',
        relight: {
          enabled: true,
          mode: 'live',
          strength: 0.7,
          lightAngleDeg: 145,
          rimColorHex: '#FFB74D',
          warmShift: 0.32,
        },
      },
    },
    {
      id: 'shape_banner',
      name: 'Eğik Şerit (+4°)',
      type: 'shape',
      semanticRole: 'shape_banner',
      visible: true,
      locked: false,
      opacity: 0.96,
      blendMode: 'normal',
      transform: { x: 880, y: 540, scaleX: 1, scaleY: 1, rotationDeg: 4, skewXDeg: -4 },
      styles: {
        dropShadow: { color: '#000000', blur: 20, offsetX: 0, offsetY: 10, opacity: 0.55 },
      },
      data: {
        shape: 'rect',
        width: 940,
        height: 144,
        cornerRadius: 12,
        fillHex: '#F59E0B',
        fillColor: '#F59E0B',
        ribbonStyle: 'skewed_strip',
      },
    },
    {
      id: 'text_badge',
      name: 'Rozet Metni',
      type: 'text',
      semanticRole: 'text_badge',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 910, y: 200, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#0B0D12', width: 2 },
        dropShadow: { color: '#000000', blur: 10, offsetX: 0, offsetY: 4, opacity: 0.6 },
      },
      data: {
        text: badgeText,
        fontSize: 40,
        fontWeight: 800,
        fontFamily: 'Inter',
        fillHex: '#FDE68A',
        fillColor: '#FDE68A',
        backgroundHex: '#2E1065',
        boundsWidth: 460,
        letterSpacing: 3,
      },
    },
    {
      id: 'text_headline_accent',
      name: 'Vurgu Başlığı',
      type: 'text',
      semanticRole: 'text_headline_accent',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 912, y: 638, scaleX: 1, scaleY: 1, rotationDeg: 4, skewXDeg: -4 },
      styles: {
        dropShadow: { color: '#000000', blur: 6, offsetX: 0, offsetY: 3, opacity: 0.3 },
      },
      data: {
        text: headlineAccent,
        fontSize: 72,
        fontWeight: 900,
        fontFamily: 'Inter',
        fillHex: '#0F172A',
        fillColor: '#0F172A',
        boundsWidth: 880,
      },
    },
    {
      id: 'text_headline_primary',
      name: 'Ana Başlık',
      type: 'text',
      semanticRole: 'text_headline_primary',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 900, y: 420, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#05070B', width: 6 },
        dropShadow: { color: '#000000', blur: 20, offsetX: 0, offsetY: 10, opacity: 0.8 },
      },
      data: {
        text: headlinePrimary,
        fontSize: 108,
        fontWeight: 900,
        fontFamily: 'Inter',
        fillHex: '#FFFFFF',
        fillColor: '#FFFFFF',
        boundsWidth: 920,
      },
    },
    {
      id: 'frame_inner',
      name: 'İç Çerçeve',
      type: 'shape',
      semanticRole: 'frame_inner',
      visible: true,
      locked: false,
      opacity: 0.4,
      blendMode: 'screen',
      transform: { x: 34, y: 34, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#FCD34D', width: 3 },
      },
      data: {
        shape: 'rect',
        width: 1852,
        height: 1012,
        cornerRadius: 16,
        fillHex: 'none',
        fillColor: 'transparent',
        frameKind: 'inner_border',
      },
    },
    {
      id: 'frame_outer',
      name: 'Dış Vinyet Çerçevesi',
      type: 'shape',
      semanticRole: 'frame_outer',
      visible: true,
      locked: false,
      opacity: 0.88,
      blendMode: 'multiply',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#07050A', width: 28 },
      },
      data: {
        shape: 'rect',
        width: THUMBNAIL_CANVAS_WIDTH,
        height: THUMBNAIL_CANVAS_HEIGHT,
        cornerRadius: 0,
        fillHex: 'none',
        fillColor: 'transparent',
        vignetteBorderPx: 28,
        frameKind: 'outer_vignette',
      },
    },
  ];
}

function buildCinematicCenterLayers(options?: ThumbnailTemplateBuildOptions): LayerNode[] {
  const badgeText = resolveTextOption(options?.badgeText, 'BELGESEL SERİSİ');
  const headlineAccent = resolveTextOption(options?.headlineAccent, 'FİNAL BÖLÜMÜ');
  const headlinePrimary = resolveTextOption(options?.headlinePrimary, 'DERİN ARAYIŞ');

  return [
    {
      id: 'ai_background',
      name: 'AI Arka Plan',
      type: 'raster',
      semanticRole: 'ai_background',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: { blurPx: 14 },
      data: {
        width: THUMBNAIL_CANVAS_WIDTH,
        height: THUMBNAIL_CANVAS_HEIGHT,
        fillHex: '#091521',
        blurPx: 14,
        blurMinPx: 0,
        blurMaxPx: 30,
        darkenStrength: 0.5,
        vignetteStrength: 0.62,
        vignetteColorHex: '#02060B',
        templateId: 'cinematic_center',
      },
    },
    {
      id: 'speaker_cutout',
      name: 'Konuşmacı Dekupe',
      type: 'raster',
      semanticRole: 'speaker_cutout',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 560, y: 50, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        dropShadow: { color: '#000000', blur: 36, offsetX: 0, offsetY: 16, opacity: 0.72 },
        outerGlow: { color: '#38BDF8', blur: 28, strength: 0.52 },
      },
      data: {
        width: 800,
        height: 1030,
        fillHex: '#152538',
        placeholderKind: 'portrait_cutout',
        cutoutMode: 'auto_alpha',
        relight: {
          enabled: true,
          mode: 'live',
          strength: 0.72,
          lightAngleDeg: 90,
          rimColorHex: '#38BDF8',
          warmShift: -0.1,
        },
      },
    },
    {
      id: 'shape_banner',
      name: 'Alt Sinematik Şerit',
      type: 'shape',
      semanticRole: 'shape_banner',
      visible: true,
      locked: false,
      opacity: 0.94,
      blendMode: 'normal',
      transform: { x: 310, y: 810, scaleX: 1, scaleY: 1, rotationDeg: 0, skewXDeg: -3 },
      styles: {
        dropShadow: { color: '#000000', blur: 24, offsetX: 0, offsetY: 10, opacity: 0.65 },
      },
      data: {
        shape: 'rect',
        width: 1300,
        height: 124,
        cornerRadius: 10,
        fillHex: '#0EA5E9',
        fillColor: '#0EA5E9',
        ribbonStyle: 'lower_third_strip',
      },
    },
    {
      id: 'text_badge',
      name: 'Rozet Metni',
      type: 'text',
      semanticRole: 'text_badge',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 740, y: 120, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#02060B', width: 2 },
        dropShadow: { color: '#000000', blur: 12, offsetX: 0, offsetY: 4, opacity: 0.7 },
      },
      data: {
        text: badgeText,
        fontSize: 38,
        fontWeight: 800,
        fontFamily: 'Inter',
        fillHex: '#38BDF8',
        fillColor: '#38BDF8',
        backgroundHex: '#0F172A',
        boundsWidth: 440,
        letterSpacing: 4,
      },
    },
    {
      id: 'text_headline_accent',
      name: 'Vurgu Başlığı',
      type: 'text',
      semanticRole: 'text_headline_accent',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 520, y: 896, scaleX: 1, scaleY: 1, rotationDeg: 0, skewXDeg: -3 },
      styles: {
        dropShadow: { color: '#000000', blur: 8, offsetX: 0, offsetY: 3, opacity: 0.45 },
      },
      data: {
        text: headlineAccent,
        fontSize: 66,
        fontWeight: 900,
        fontFamily: 'Inter',
        fillHex: '#082F49',
        fillColor: '#082F49',
        boundsWidth: 880,
      },
    },
    {
      id: 'text_headline_primary',
      name: 'Ana Başlık',
      type: 'text',
      semanticRole: 'text_headline_primary',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 420, y: 742, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#02060B', width: 7 },
        dropShadow: { color: '#000000', blur: 24, offsetX: 0, offsetY: 12, opacity: 0.85 },
      },
      data: {
        text: headlinePrimary,
        fontSize: 120,
        fontWeight: 900,
        fontFamily: 'Inter',
        fillHex: '#FFFFFF',
        fillColor: '#FFFFFF',
        boundsWidth: 1080,
      },
    },
    {
      id: 'frame_inner',
      name: 'İç Çerçeve',
      type: 'shape',
      semanticRole: 'frame_inner',
      visible: true,
      locked: false,
      opacity: 0.36,
      blendMode: 'screen',
      transform: { x: 40, y: 40, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#7DD3FC', width: 2 },
      },
      data: {
        shape: 'rect',
        width: 1840,
        height: 1000,
        cornerRadius: 12,
        fillHex: 'none',
        fillColor: 'transparent',
        frameKind: 'inner_border',
      },
    },
    {
      id: 'frame_outer',
      name: 'Dış Vinyet Çerçevesi',
      type: 'shape',
      semanticRole: 'frame_outer',
      visible: true,
      locked: false,
      opacity: 0.92,
      blendMode: 'multiply',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: '#02060B', width: 34 },
      },
      data: {
        shape: 'rect',
        width: THUMBNAIL_CANVAS_WIDTH,
        height: THUMBNAIL_CANVAS_HEIGHT,
        cornerRadius: 0,
        fillHex: 'none',
        fillColor: 'transparent',
        vignetteBorderPx: 34,
        frameKind: 'outer_vignette',
      },
    },
  ];
}

export const THUMBNAIL_TEMPLATES: readonly ThumbnailTemplateDefinition[] = [
  {
    id: 'arayis_signature',
    name: 'Arayış İmza Formatı',
    subtitle: 'Sağda portre · Solda -5° eğik şerit',
    description:
      '8 katmanlı YouTube kapak standardı: bulanık AI arka plan, ışık uyumlu konuşmacı dekupe, -5° eğik vurgu şeridi ve çift çerçeve.',
    width: THUMBNAIL_CANVAS_WIDTH,
    height: THUMBNAIL_CANVAS_HEIGHT,
    layerCount: 8,
    accentHex: '#3B82F6',
    previewPalette: ['#0F172A', '#F8FAFC', '#DC2626'],
    build: buildArayisSignatureLayers,
  },
  {
    id: 'reverse_layout',
    name: 'Ters Yerleşim',
    subtitle: 'Solda portre · Sağda +4° amber şerit',
    description:
      'Konuşmacıyı sola alıp başlık ve kehribar vurgu şeridini sağ blokta toplayan yüksek kontrastlı 8 katmanlı kapak düzeni.',
    width: THUMBNAIL_CANVAS_WIDTH,
    height: THUMBNAIL_CANVAS_HEIGHT,
    layerCount: 8,
    accentHex: '#F59E0B',
    previewPalette: ['#1A1423', '#F59E0B', '#FDE68A'],
    build: buildReverseLayoutLayers,
  },
  {
    id: 'cinematic_center',
    name: 'Merkezi Sinematik',
    subtitle: 'Merkez portre · Alt üçlü başlık şeridi',
    description:
      'Belgesel ve hikaye anlatımı için merkezde ışık uyumlu konuşmacı ve alt üçlüde geniş sinematik tipografi bloğu.',
    width: THUMBNAIL_CANVAS_WIDTH,
    height: THUMBNAIL_CANVAS_HEIGHT,
    layerCount: 8,
    accentHex: '#0EA5E9',
    previewPalette: ['#091521', '#0EA5E9', '#FFFFFF'],
    build: buildCinematicCenterLayers,
  },
] as const;

export function getThumbnailTemplate(
  templateId: ThumbnailTemplateId,
): ThumbnailTemplateDefinition {
  const found = THUMBNAIL_TEMPLATES.find((tpl) => tpl.id === templateId);
  return found ?? THUMBNAIL_TEMPLATES[0];
}

export function buildThumbnailTemplateLayers(
  templateId: ThumbnailTemplateId,
  options?: ThumbnailTemplateBuildOptions,
): LayerNode[] {
  return getThumbnailTemplate(templateId).build(options);
}
