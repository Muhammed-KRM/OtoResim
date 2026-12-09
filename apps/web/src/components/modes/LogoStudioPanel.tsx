import { useMemo, useState } from 'react';
import type { LayerNode } from '@otoresim/shared-schema';
import {
  Combine,
  Eye,
  EyeOff,
  Hexagon,
  Layers,
  Palette,
  PenTool,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  derivePalette603010,
  sanitizeSvgMarkup,
  type ColorHarmonyScheme,
  type Palette603010,
} from '../../engine/commands/handlers/colorPaletteCommands.js';

export type LogoVectorRole = 'outer_frame' | 'main_symbol' | 'effect_glow' | 'typography';

export const LOGO_VECTOR_ROLES: readonly LogoVectorRole[] = [
  'outer_frame',
  'main_symbol',
  'effect_glow',
  'typography',
] as const;

export interface LogoLayerRoleSpec {
  role: LogoVectorRole;
  label: string;
  description: string;
}

export const LOGO_LAYER_ROLE_SPECS: readonly LogoLayerRoleSpec[] = [
  {
    role: 'outer_frame',
    label: 'Dış Çerçeve',
    description: 'Geometrik rozet / kalkan / çember sınır vektörü',
  },
  {
    role: 'main_symbol',
    label: 'Ana Sembol',
    description: 'Altın oran merkezli düzenlenebilir ana ikon yolu',
  },
  {
    role: 'effect_glow',
    label: 'Efekt / Parlama',
    description: 'Vurgu ışığı, yansıma ve derinlik vektör katmanı',
  },
  {
    role: 'typography',
    label: 'Tipografi',
    description: 'Marka adı ve boşluk dengeli yazı vektörü',
  },
] as const;

export interface DesignTheoryCard {
  id: string;
  title: string;
  style: string;
  summary: string;
  colorRule: string;
  frameStyle: string;
  lineStyle: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  tags?: readonly string[];
}

export const DEFAULT_LOGO_CARDS: readonly DesignTheoryCard[] = [
  {
    id: 'minimalist_geometric',
    title: 'Minimalist Geometrik',
    style: 'minimalist_geometric',
    summary: 'Altın oranlı dairesel denge ve tamamlayıcı yüksek kontrast.',
    colorRule: 'complementary',
    frameStyle: 'circle',
    lineStyle: 'clean',
    primaryHex: '#1E3A8A',
    secondaryHex: '#3B82F6',
    accentHex: '#F59E0B',
    tags: ['Altın Oran', 'Negatif Alan'],
  },
  {
    id: 'monogram_luxury',
    title: 'Monogram',
    style: 'monogram',
    summary: 'Harf birleşimli lüks kalkan çerçeve ve ince çizgi işçiliği.',
    colorRule: 'analogous',
    frameStyle: 'shield',
    lineStyle: 'hairline',
    primaryHex: '#18181B',
    secondaryHex: '#A16207',
    accentHex: '#FACC15',
    tags: ['Tipografi', 'Simetri'],
  },
  {
    id: 'emblem_crest',
    title: 'Emblem',
    style: 'emblem',
    summary: 'Üçlü renk harmonisiyle güçlü altıgen arma kompozisyonu.',
    colorRule: 'triadic',
    frameStyle: 'hexagon',
    lineStyle: 'bold',
    primaryHex: '#14532D',
    secondaryHex: '#2563EB',
    accentHex: '#F97316',
    tags: ['Gestalt', 'Rozet'],
  },
  {
    id: 'mascot_esports',
    title: 'Maskot',
    style: 'mascot',
    summary: 'Ayrık tamamlayıcı renkler ve dinamik kalın kontur çizgileri.',
    colorRule: 'split_complementary',
    frameStyle: 'badge',
    lineStyle: 'dynamic',
    primaryHex: '#4C1D95',
    secondaryHex: '#06B6D4',
    accentHex: '#EF4444',
    tags: ['Dinamik', 'Kontrast'],
  },
  {
    id: 'line_art_organic',
    title: 'Line Art',
    style: 'line_art',
    summary: 'Tek kalınlıkta sürekli çizgi ve nefes alan açık yay çerçeve.',
    colorRule: 'analogous',
    frameStyle: 'open_arc',
    lineStyle: 'monoline',
    primaryHex: '#0F172A',
    secondaryHex: '#10B981',
    accentHex: '#34D399',
    tags: ['Monoline', 'Minimal'],
  },
  {
    id: 'bauhaus_grid',
    title: 'Bauhaus',
    style: 'bauhaus',
    summary: 'Birincil geometrik formlar, kare ızgara ve keskin çizgiler.',
    colorRule: 'triadic',
    frameStyle: 'square',
    lineStyle: 'geometric',
    primaryHex: '#1D4ED8',
    secondaryHex: '#DC2626',
    accentHex: '#FACC15',
    tags: ['Izgara', 'Geometri'],
  },
] as const;

export interface LogoGenerateRequest {
  brandName: string;
  style: string;
  colorRule: string;
  frameStyle: string;
  lineStyle: string;
  primaryHex: string;
  useAi?: boolean;
}

export interface LogoStudioPanelProps {
  brandName: string;
  onChangeBrandName: (nextName: string) => void;
  sampleCards?: readonly DesignTheoryCard[];
  selectedStyle?: string;
  onChangeStyle?: (nextStyle: string) => void;
  selectedColorRule?: string;
  onChangeColorRule?: (nextColorRule: string) => void;
  selectedFrameStyle?: string;
  onChangeFrameStyle?: (nextFrameStyle: string) => void;
  selectedLineStyle?: string;
  onChangeLineStyle?: (nextLineStyle: string) => void;
  primaryHex?: string;
  onChangePrimaryHex?: (nextHex: string) => void;
  useAiSvg?: boolean;
  onChangeUseAiSvg?: (enabled: boolean) => void;
  layers?: readonly LayerNode[];
  selectedLayerId?: string | null;
  onSelectLayer?: (layerId: string) => void;
  onToggleLayerVisible?: (layerId: string) => void;
  onGenerateLogo: (payload: LogoGenerateRequest) => void;
  onTraceSketchToSvg?: () => void;
  onApplyPalette?: (palette: Palette603010) => void;
  isGenerating?: boolean;
  isTracing?: boolean;
}

const COLOR_RULE_LABELS: Record<string, string> = {
  complementary: 'Tamamlayıcı (+180°)',
  analogous: 'Benzer (±30°)',
  triadic: 'Üçlü (±120°)',
  split_complementary: 'Ayrık Tamamlayıcı (±150°)',
};

const FRAME_STYLE_LABELS: Record<string, string> = {
  circle: 'Dairesel Çerçeve',
  shield: 'Kalkan Çerçeve',
  hexagon: 'Altıgen Rozet',
  badge: 'Arma / Rozet',
  open_arc: 'Açık Yay',
  square: 'Kare Izgara',
};

const LINE_STYLE_LABELS: Record<string, string> = {
  clean: 'Temiz Vektör',
  hairline: 'İnce (Hairline)',
  bold: 'Kalın Kontur',
  dynamic: 'Dinamik Fırça',
  monoline: 'Tek Kalınlık (Monoline)',
  geometric: 'Geometrik Keskin',
};

function formatOptionLabel(value: string, lookup: Record<string, string>): string {
  return lookup[value] ?? value;
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveHarmonyScheme(colorRule: string): ColorHarmonyScheme {
  if (
    colorRule === 'complementary' ||
    colorRule === 'analogous' ||
    colorRule === 'triadic' ||
    colorRule === 'split_complementary'
  ) {
    return colorRule;
  }
  return 'complementary';
}

function frameSvgPath(frameStyle: string): string {
  switch (frameStyle) {
    case 'shield':
      return 'M256 44 L432 108 L412 316 C400 392 332 444 256 472 C180 444 112 392 100 316 L80 108 Z';
    case 'hexagon':
      return 'M256 42 L440 148 L440 364 L256 470 L72 364 L72 148 Z';
    case 'square':
      return 'M72 72 L440 72 L440 440 L72 440 Z';
    case 'badge':
      return 'M256 40 L318 82 L392 86 L422 156 L468 214 L444 286 L456 360 L392 402 L342 460 L256 444 L170 460 L120 402 L56 360 L68 286 L44 214 L90 156 L120 86 L194 82 Z';
    case 'open_arc':
      return 'M116 116 A198 198 0 1 1 116 396';
    case 'circle':
    default:
      return 'M256 48 A208 208 0 1 0 256 464 A208 208 0 1 0 256 48 Z';
  }
}

function lineStrokeWidth(lineStyle: string): number {
  switch (lineStyle) {
    case 'hairline':
      return 3;
    case 'bold':
      return 12;
    case 'dynamic':
      return 10;
    case 'geometric':
      return 8;
    case 'monoline':
      return 5;
    case 'clean':
    default:
      return 6;
  }
}

/**
 * Deterministically builds 4 distinct editable vector layers (`outer_frame`, `main_symbol`,
 * `effect_glow`, `typography`) with XSS-sanitized SVG markup for the Logo Studio.
 */
export function buildDefaultLogoLayers(request: LogoGenerateRequest): LayerNode[] {
  const safeBrand = (request.brandName.trim() || 'OTORESIM').slice(0, 36);
  const scheme = resolveHarmonyScheme(request.colorRule);
  const palette = derivePalette603010(request.primaryHex || '#1E3A8A', scheme);
  const strokeWidth = lineStrokeWidth(request.lineStyle);

  const outerFrameSvg = sanitizeSvgMarkup(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><path d="${frameSvgPath(request.frameStyle)}" fill="${palette.primaryHex}" stroke="${palette.secondaryHex}" stroke-width="${strokeWidth}" stroke-linejoin="round" /></svg>`,
  ).cleanSvg;

  const mainSymbolSvg = sanitizeSvgMarkup(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><path d="M256 120 L356 294 L256 246 L156 294 Z" fill="${palette.secondaryHex}" stroke="${palette.accentHex}" stroke-width="${Math.max(2, Math.round(strokeWidth * 0.6))}" stroke-linejoin="round" /></svg>`,
  ).cleanSvg;

  const effectGlowSvg = sanitizeSvgMarkup(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><circle cx="256" cy="214" r="96" fill="${palette.accentHex}" fill-opacity="0.22" /></svg>`,
  ).cleanSvg;

  const typographySvg = sanitizeSvgMarkup(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><text x="256" y="382" text-anchor="middle" font-family="Inter, sans-serif" font-size="42" font-weight="700" letter-spacing="4" fill="${palette.accentHex}">${escapeXmlText(safeBrand.toUpperCase())}</text></svg>`,
  ).cleanSvg;

  return [
    {
      id: 'outer_frame',
      name: 'Dış Çerçeve',
      type: 'vector',
      semanticRole: 'outer_frame',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: palette.secondaryHex, width: strokeWidth },
      },
      data: {
        role: 'outer_frame',
        style: request.style,
        frameStyle: request.frameStyle,
        lineStyle: request.lineStyle,
        fillHex: palette.primaryHex,
        strokeHex: palette.secondaryHex,
        svgMarkup: outerFrameSvg,
      },
    },
    {
      id: 'main_symbol',
      name: 'Ana Sembol',
      type: 'vector',
      semanticRole: 'main_symbol',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        stroke: { color: palette.accentHex, width: Math.max(2, Math.round(strokeWidth * 0.6)) },
      },
      data: {
        role: 'main_symbol',
        style: request.style,
        lineStyle: request.lineStyle,
        fillHex: palette.secondaryHex,
        strokeHex: palette.accentHex,
        svgMarkup: mainSymbolSvg,
      },
    },
    {
      id: 'effect_glow',
      name: 'Efekt / Parlama',
      type: 'vector',
      semanticRole: 'effect_glow',
      visible: true,
      locked: false,
      opacity: 0.72,
      blendMode: 'screen',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      styles: {
        outerGlow: { color: palette.accentHex, blur: 18, strength: 0.65 },
      },
      data: {
        role: 'effect_glow',
        fillHex: palette.accentHex,
        svgMarkup: effectGlowSvg,
      },
    },
    {
      id: 'typography',
      name: 'Tipografi',
      type: 'vector',
      semanticRole: 'typography',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        role: 'typography',
        text: safeBrand.toUpperCase(),
        colorHex: palette.accentHex,
        fillHex: palette.accentHex,
        svgMarkup: typographySvg,
      },
    },
  ];
}

export function LogoStudioPanel({
  brandName,
  onChangeBrandName,
  sampleCards,
  selectedStyle,
  onChangeStyle,
  selectedColorRule,
  onChangeColorRule,
  selectedFrameStyle,
  onChangeFrameStyle,
  selectedLineStyle,
  onChangeLineStyle,
  primaryHex,
  onChangePrimaryHex,
  useAiSvg,
  onChangeUseAiSvg,
  layers,
  selectedLayerId = null,
  onSelectLayer,
  onToggleLayerVisible,
  onGenerateLogo,
  onTraceSketchToSvg,
  onApplyPalette,
  isGenerating = false,
  isTracing = false,
}: LogoStudioPanelProps) {
  const cards =
    sampleCards && sampleCards.length > 0 ? sampleCards : DEFAULT_LOGO_CARDS;
  const fallbackCard = cards[0] ?? DEFAULT_LOGO_CARDS[0];

  const [internalStyle, setInternalStyle] = useState<string>(fallbackCard.style);
  const [internalColorRule, setInternalColorRule] = useState<string>(fallbackCard.colorRule);
  const [internalFrameStyle, setInternalFrameStyle] = useState<string>(fallbackCard.frameStyle);
  const [internalLineStyle, setInternalLineStyle] = useState<string>(fallbackCard.lineStyle);
  const [internalPrimaryHex, setInternalPrimaryHex] = useState<string>(fallbackCard.primaryHex);
  const [colorRoleMode, setColorRoleMode] = useState<'background' | 'accent'>('background');
  const [internalUseAiSvg, setInternalUseAiSvg] = useState<boolean>(false);
  const [aiToggleTouched, setAiToggleTouched] = useState<boolean>(false);

  const activeStyle = selectedStyle ?? internalStyle;
  const activeColorRule = selectedColorRule ?? internalColorRule;
  const activeFrameStyle = selectedFrameStyle ?? internalFrameStyle;
  const activeLineStyle = selectedLineStyle ?? internalLineStyle;
  const activePrimaryHex = primaryHex ?? internalPrimaryHex;
  const activeUseAiSvg = useAiSvg ?? internalUseAiSvg;

  const handleToggleAiSvg = (nextEnabled: boolean) => {
    setAiToggleTouched(true);
    setInternalUseAiSvg(nextEnabled);
    onChangeUseAiSvg?.(nextEnabled);
  };

  const updateStyle = (next: string) => {
    setInternalStyle(next);
    onChangeStyle?.(next);
  };

  const updateColorRule = (next: string) => {
    setInternalColorRule(next);
    onChangeColorRule?.(next);
  };

  const updateFrameStyle = (next: string) => {
    setInternalFrameStyle(next);
    onChangeFrameStyle?.(next);
  };

  const updateLineStyle = (next: string) => {
    setInternalLineStyle(next);
    onChangeLineStyle?.(next);
  };

  const updatePrimaryHex = (next: string) => {
    setInternalPrimaryHex(next);
    onChangePrimaryHex?.(next);
  };

  const colorRuleOptions = useMemo(() => {
    const set = new Set<string>(cards.map((c) => c.colorRule));
    set.add(activeColorRule);
    return Array.from(set);
  }, [cards, activeColorRule]);

  const frameStyleOptions = useMemo(() => {
    const set = new Set<string>(cards.map((c) => c.frameStyle));
    set.add(activeFrameStyle);
    return Array.from(set);
  }, [cards, activeFrameStyle]);

  const lineStyleOptions = useMemo(() => {
    const set = new Set<string>(cards.map((c) => c.lineStyle));
    set.add(activeLineStyle);
    return Array.from(set);
  }, [cards, activeLineStyle]);

  const computedPalette = useMemo<Palette603010>(() => {
    try {
      const base = derivePalette603010(activePrimaryHex, resolveHarmonyScheme(activeColorRule));
      if (colorRoleMode === 'accent') {
        const clean = activePrimaryHex.toUpperCase();
        const r = Number.parseInt(clean.slice(1, 3), 16) || 0;
        const g = Number.parseInt(clean.slice(3, 5), 16) || 0;
        const b = Number.parseInt(clean.slice(5, 7), 16) || 0;
        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        return {
          primaryHex: luminance > 0.45 ? '#0F172A' : '#F8FAFC',
          secondaryHex: clean,
          accentHex: clean,
        };
      }
      return base;
    } catch {
      return {
        primaryHex: fallbackCard.primaryHex,
        secondaryHex: fallbackCard.secondaryHex,
        accentHex: fallbackCard.accentHex,
      };
    }
  }, [activePrimaryHex, activeColorRule, colorRoleMode, fallbackCard]);

  const logoLayersByRole = useMemo(() => {
    const map = new Map<LogoVectorRole, LayerNode>();
    if (!layers) return map;
    for (const layer of layers) {
      const candidateRole = (layer.semanticRole ?? layer.id) as LogoVectorRole;
      if (LOGO_VECTOR_ROLES.includes(candidateRole)) {
        map.set(candidateRole, layer);
      }
    }
    return map;
  }, [layers]);

  const generatedRoleCount = logoLayersByRole.size;

  const handleGenerateClick = () => {
    const basePayload: LogoGenerateRequest = {
      brandName: brandName.trim() || 'OTORESIM',
      style: activeStyle,
      colorRule: activeColorRule,
      frameStyle: activeFrameStyle,
      lineStyle: activeLineStyle,
      primaryHex: computedPalette.primaryHex,
    };
    if (aiToggleTouched || useAiSvg !== undefined) {
      basePayload.useAi = activeUseAiSvg;
    }
    onGenerateLogo(basePayload);
  };

  const handleApplyFullCard = (card: DesignTheoryCard) => {
    updateStyle(card.style);
    updateColorRule(card.colorRule);
    updateFrameStyle(card.frameStyle);
    updateLineStyle(card.lineStyle);
    updatePrimaryHex(card.primaryHex);
  };

  return (
    <section
      aria-label="Logo Tasarım Stüdyosu"
      className="panel-section"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 12,
        background: 'var(--studio-bg-surface)',
        color: 'var(--studio-text-primary)',
        borderBottom: '1px solid var(--studio-border-subtle)',
        overflowY: 'auto',
      }}
    >
      {/* Panel Başlığı */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Hexagon size={14} style={{ color: 'var(--studio-accent-indigo)' }} />
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--studio-text-primary)',
            }}
          >
            Logo Tasarım Stüdyosu
          </span>
        </div>
        <span className="studio-badge">SVG · 4 Katman</span>
      </div>

      {/* Yapışkan Üst Logo Oluştur + AI Özgün SVG Çubuğu */}
      <div
        style={{
          position: 'sticky',
          top: -12,
          zIndex: 5,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: '8px 10px',
          margin: '0 -2px',
          borderRadius: 'var(--studio-radius-md)',
          background: 'var(--studio-bg-elevated)',
          border: '1px solid var(--studio-border-strong)',
          boxShadow: '0 6px 18px rgba(0, 0, 0, 0.35)',
        }}
      >
        <button
          type="button"
          className="studio-btn studio-btn-primary"
          style={{ width: '100%', height: 34, fontWeight: 700 }}
          disabled={isGenerating}
          onClick={handleGenerateClick}
        >
          <Wand2 size={14} />
          <span>{isGenerating ? 'Logo Oluşturuluyor...' : 'Logo Oluştur'}</span>
        </button>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: 11,
            color: 'var(--studio-text-secondary)',
            cursor: 'pointer',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={12} style={{ color: 'var(--studio-accent-indigo)' }} />
            <span>AI Özgün SVG (EXPERT)</span>
          </span>
          <input
            type="checkbox"
            aria-label="AI Özgün SVG"
            checked={activeUseAiSvg}
            onChange={(e) => handleToggleAiSvg(e.target.checked)}
          />
        </label>
      </div>

      {/* 1. Marka Adı & Ana Renk */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label className="prop-field">
          <span className="prop-label">Marka Adı</span>
          <input
            type="text"
            className="prop-input"
            aria-label="Marka Adı"
            value={brandName}
            onChange={(e) => onChangeBrandName(e.target.value)}
            placeholder="Örn. Arayış Medya"
          />
        </label>

        <div className="prop-field">
          <span className="prop-label">
            <span>Ana Renk &amp; 60-30-10 Önizleme</span>
            <span style={{ fontFamily: 'monospace', fontSize: 10 }}>
              {computedPalette.primaryHex}
            </span>
          </span>
          <div className="prop-color-row">
            <input
              type="color"
              className="prop-color-picker"
              aria-label="Ana Renk Seçici"
              value={computedPalette.primaryHex}
              onChange={(e) => updatePrimaryHex(e.target.value.toUpperCase())}
            />
            <div
              aria-label="60-30-10 Renk Şeridi"
              style={{
                flex: 1,
                height: 24,
                display: 'flex',
                borderRadius: 'var(--studio-radius-sm)',
                overflow: 'hidden',
                border: '1px solid var(--studio-border-strong)',
              }}
            >
              <div
                title={`%60 Ana: ${computedPalette.primaryHex}`}
                style={{ width: '60%', backgroundColor: computedPalette.primaryHex }}
              />
              <div
                title={`%30 İkincil: ${computedPalette.secondaryHex}`}
                style={{ width: '30%', backgroundColor: computedPalette.secondaryHex }}
              />
              <div
                title={`%10 Vurgu: ${computedPalette.accentHex}`}
                style={{ width: '10%', backgroundColor: computedPalette.accentHex }}
              />
            </div>
          </div>
          <div
            role="group"
            aria-label="Seçilen Renk Rolü"
            style={{ display: 'flex', gap: 4, marginTop: 6 }}
          >
            <button
              type="button"
              className={`studio-btn ${colorRoleMode === 'accent' ? 'studio-btn-primary' : ''}`}
              onClick={() => setColorRoleMode('accent')}
              style={{ flex: 1, height: 24, fontSize: 10 }}
            >
              Logo / Vurgu ({activePrimaryHex.toUpperCase()})
            </button>
            <button
              type="button"
              className={`studio-btn ${colorRoleMode === 'background' ? 'studio-btn-primary' : ''}`}
              onClick={() => setColorRoleMode('background')}
              style={{ flex: 1, height: 24, fontSize: 10 }}
            >
              Zemin %60
            </button>
          </div>
        </div>
      </div>

      {/* 2. Tasarım Teorisi Örnek Kartları (Kural Birleştirici) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--studio-text-secondary)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={12} style={{ color: 'var(--studio-accent-blue)' }} />
            <span>Tasarım Teorisi Örnek Kartları</span>
          </span>
          <span style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>Karıştır &amp; Eşle</span>
        </div>

        <div
          role="group"
          aria-label="Tasarım Teorisi Kartları"
          style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {cards.map((card) => {
            const isCardStyleActive = activeStyle === card.style;
            const isColorPicked =
              activeColorRule === card.colorRule && activePrimaryHex.toUpperCase() === card.primaryHex.toUpperCase();
            const isFramePicked = activeFrameStyle === card.frameStyle;
            const isLinePicked = activeLineStyle === card.lineStyle;

            return (
              <div
                key={card.id}
                data-card-id={card.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: '8px 10px',
                  borderRadius: 'var(--studio-radius-md)',
                  border: isCardStyleActive
                    ? '1px solid var(--studio-accent-blue)'
                    : '1px solid var(--studio-border-subtle)',
                  background: isCardStyleActive
                    ? 'rgba(59, 130, 246, 0.12)'
                    : 'var(--studio-bg-elevated)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={isCardStyleActive}
                    onClick={() => handleApplyFullCard(card)}
                    style={{
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--studio-text-primary)',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    {card.title}
                  </button>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    {[card.primaryHex, card.secondaryHex, card.accentHex].map((hex, i) => (
                      <span
                        key={`${card.id}-swatch-${i}`}
                        aria-hidden="true"
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 999,
                          backgroundColor: hex,
                          border: '1px solid rgba(255,255,255,0.28)',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <span style={{ fontSize: 11, color: 'var(--studio-text-secondary)' }}>
                  {card.summary}
                </span>

                {/* Karttan tekil özellik alma düğmeleri: Renk / Çerçeve / Çizgi */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  <button
                    type="button"
                    aria-label={`${card.title} renk kuralını al`}
                    aria-pressed={isColorPicked}
                    onClick={() => {
                      updateColorRule(card.colorRule);
                      updatePrimaryHex(card.primaryHex);
                    }}
                    className="studio-btn"
                    style={{
                      height: 22,
                      padding: '0 7px',
                      fontSize: 10,
                      borderColor: isColorPicked ? 'var(--studio-accent-blue)' : undefined,
                      background: isColorPicked ? 'rgba(59, 130, 246, 0.22)' : undefined,
                    }}
                  >
                    Renk: {formatOptionLabel(card.colorRule, COLOR_RULE_LABELS)}
                  </button>

                  <button
                    type="button"
                    aria-label={`${card.title} çerçevesini al`}
                    aria-pressed={isFramePicked}
                    onClick={() => updateFrameStyle(card.frameStyle)}
                    className="studio-btn"
                    style={{
                      height: 22,
                      padding: '0 7px',
                      fontSize: 10,
                      borderColor: isFramePicked ? 'var(--studio-accent-blue)' : undefined,
                      background: isFramePicked ? 'rgba(59, 130, 246, 0.22)' : undefined,
                    }}
                  >
                    Çerçeve: {formatOptionLabel(card.frameStyle, FRAME_STYLE_LABELS)}
                  </button>

                  <button
                    type="button"
                    aria-label={`${card.title} çizgisini al`}
                    aria-pressed={isLinePicked}
                    onClick={() => updateLineStyle(card.lineStyle)}
                    className="studio-btn"
                    style={{
                      height: 22,
                      padding: '0 7px',
                      fontSize: 10,
                      borderColor: isLinePicked ? 'var(--studio-accent-blue)' : undefined,
                      background: isLinePicked ? 'rgba(59, 130, 246, 0.22)' : undefined,
                    }}
                  >
                    Çizgi: {formatOptionLabel(card.lineStyle, LINE_STYLE_LABELS)}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Kural Birleştirici Açılır Menüler */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          padding: 10,
          borderRadius: 'var(--studio-radius-md)',
          background: 'var(--studio-bg-elevated)',
          border: '1px solid var(--studio-border-subtle)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--studio-text-secondary)',
          }}
        >
          <Combine size={12} style={{ color: 'var(--studio-accent-indigo)' }} />
          <span>Kombinasyon Kuralları</span>
        </div>

        <label className="prop-field">
          <span className="prop-label">Renk Kuralı (60-30-10)</span>
          <select
            className="prop-select"
            aria-label="Renk Kuralı"
            value={activeColorRule}
            onChange={(e) => updateColorRule(e.target.value)}
          >
            {colorRuleOptions.map((rule) => (
              <option key={rule} value={rule}>
                {formatOptionLabel(rule, COLOR_RULE_LABELS)}
              </option>
            ))}
          </select>
        </label>

        <div className="prop-grid-2">
          <label className="prop-field">
            <span className="prop-label">Çerçeve Stili</span>
            <select
              className="prop-select"
              aria-label="Çerçeve Stili"
              value={activeFrameStyle}
              onChange={(e) => updateFrameStyle(e.target.value)}
            >
              {frameStyleOptions.map((frame) => (
                <option key={frame} value={frame}>
                  {formatOptionLabel(frame, FRAME_STYLE_LABELS)}
                </option>
              ))}
            </select>
          </label>

          <label className="prop-field">
            <span className="prop-label">Çizgi Stili</span>
            <select
              className="prop-select"
              aria-label="Çizgi Stili"
              value={activeLineStyle}
              onChange={(e) => updateLineStyle(e.target.value)}
            >
              {lineStyleOptions.map((line) => (
                <option key={line} value={line}>
                  {formatOptionLabel(line, LINE_STYLE_LABELS)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* 4. Ana Üretim & VTracer & 60-30-10 Aksiyonları */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <button
          type="button"
          className="studio-btn studio-btn-primary"
          style={{ width: '100%', height: 34 }}
          disabled={isGenerating}
          onClick={handleGenerateClick}
        >
          <Wand2 size={14} />
          <span>{isGenerating ? 'Vektör Logo Üretiliyor...' : '4 Katmanlı Vektör Logo Üret'}</span>
        </button>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button
            type="button"
            className="studio-btn"
            style={{ width: '100%' }}
            disabled={isTracing}
            onClick={() => onTraceSketchToSvg?.()}
          >
            <PenTool size={12} />
            <span>{isTracing ? 'Çevriliyor...' : "Eskizi SVG'ye Çevir (VTracer)"}</span>
          </button>

          <button
            type="button"
            className="studio-btn"
            style={{ width: '100%' }}
            onClick={() => onApplyPalette?.(computedPalette)}
          >
            <Palette size={12} />
            <span>60-30-10 Paleti Uygula</span>
          </button>
        </div>
      </div>

      {/* 5. 4 Katmanlı Vektör Logo Rolleri */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--studio-text-secondary)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Layers size={12} />
            <span>Vektör Logo Katmanları</span>
          </span>
          <span className="studio-badge" style={{ height: 18, fontSize: 10 }}>
            {generatedRoleCount}/4 aktif
          </span>
        </div>

        <div
          role="list"
          aria-label="Logo Vektör Katmanları"
          style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {LOGO_LAYER_ROLE_SPECS.map((spec) => {
            const matchedLayer = logoLayersByRole.get(spec.role);
            const isSelected = Boolean(matchedLayer && matchedLayer.id === selectedLayerId);
            const isVisible = matchedLayer ? matchedLayer.visible : true;

            return (
              <div
                key={spec.role}
                role="listitem"
                data-semantic-role={spec.role}
                data-layer-id={matchedLayer?.id ?? spec.role}
                data-generated={matchedLayer ? 'true' : 'false'}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 8px',
                  borderRadius: 'var(--studio-radius-sm)',
                  border: isSelected
                    ? '1px solid var(--studio-accent-blue)'
                    : '1px solid var(--studio-border-subtle)',
                  background: isSelected
                    ? 'rgba(59, 130, 246, 0.14)'
                    : 'var(--studio-bg-elevated)',
                  opacity: matchedLayer ? (isVisible ? 1 : 0.55) : 0.75,
                }}
              >
                {matchedLayer && onToggleLayerVisible ? (
                  <button
                    type="button"
                    className="layer-action-btn"
                    aria-label={isVisible ? `${spec.label} gizle` : `${spec.label} göster`}
                    aria-pressed={isVisible}
                    onClick={() => onToggleLayerVisible(matchedLayer.id)}
                  >
                    {isVisible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                ) : (
                  <span
                    aria-hidden="true"
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 999,
                      background: matchedLayer
                        ? 'var(--studio-status-ok)'
                        : 'var(--studio-border-strong)',
                    }}
                  />
                )}

                <button
                  type="button"
                  disabled={!matchedLayer || !onSelectLayer}
                  aria-label={`${spec.label} seç`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (matchedLayer && onSelectLayer) {
                      onSelectLayer(matchedLayer.id);
                    }
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 1,
                    padding: 0,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--studio-text-primary)',
                    textAlign: 'left',
                    cursor: matchedLayer && onSelectLayer ? 'pointer' : 'default',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                    }}
                  >
                    <span className="layer-row-title">{spec.label}</span>
                    <span className="layer-row-meta">{spec.role}</span>
                  </div>
                  <span style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>
                    {spec.description}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
