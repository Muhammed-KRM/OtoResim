import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createEmptySceneDocument, type LayerNode } from '@otoresim/shared-schema';
import {
  applyPalette603010ToScene,
  sanitizeSvgMarkup,
  type Palette603010,
} from '../engine/commands/handlers/colorPaletteCommands.js';
import { traceRasterToSvgLayers } from '../workers/vtracer.worker.js';
import {
  DEFAULT_LOGO_CARDS,
  LOGO_VECTOR_ROLES,
  LogoStudioPanel,
  buildDefaultLogoLayers,
  type LogoGenerateRequest,
} from '../components/modes/LogoStudioPanel.js';

function createSyntheticBadgeRgba(width = 32, height = 32): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);

  const paintRect = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    r: number,
    g: number,
    b: number,
    a = 255,
  ) => {
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const idx = (y * width + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = a;
      }
    }
  };

  // Outer navy frame square (24x24)
  paintRect(4, 4, 28, 28, 30, 58, 138, 255);
  // Inner gold emblem square (10x10) centered inside the navy frame
  paintRect(11, 11, 21, 21, 245, 158, 11, 255);

  return rgba;
}

describe('OtoResim Faz 5 SVG XSS Guard & 60-30-10 Palet (T25)', () => {
  it('strips <script>, alert(1), onload, and <foreignObject> while keeping valid <path> intact', () => {
    const maliciousSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<script>alert(1)</script>' +
      '<foreignObject width="50" height="50"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(2)" /></body></foreignObject>' +
      '<iframe src="https://evil.example/payload"></iframe>' +
      '<path d="M0 0 L10 10" onload="evil()" onclick="steal()" fill="#3B82F6"/>' +
      '</svg>';

    const result = sanitizeSvgMarkup(maliciousSvg);

    expect(result.strippedDangerousContent).toBe(true);
    expect(result.cleanSvg).not.toMatch(/<script/i);
    expect(result.cleanSvg).not.toContain('alert(1)');
    expect(result.cleanSvg).not.toContain('alert(2)');
    expect(result.cleanSvg).not.toMatch(/onload/i);
    expect(result.cleanSvg).not.toMatch(/onerror/i);
    expect(result.cleanSvg).not.toMatch(/onclick/i);
    expect(result.cleanSvg).not.toContain('evil()');
    expect(result.cleanSvg).not.toMatch(/foreignObject/i);
    expect(result.cleanSvg).not.toMatch(/<iframe/i);

    // Valid SVG geometry remains intact
    expect(result.cleanSvg).toMatch(/<svg\b/i);
    expect(result.cleanSvg).toMatch(/<path\b/i);
    expect(result.cleanSvg).toContain('M0 0 L10 10');
  });

  it('strips javascript: URIs and external url() references while preserving safe SVG untouched', () => {
    const uriAttackSvg =
      '<svg viewBox="0 0 64 64">' +
      '<a href="javascript:alert(1)"><circle cx="32" cy="32" r="20" fill="url(https://evil.example/a.svg#g)"/></a>' +
      '<path d="M4 4 L60 60" stroke="#F59E0B"/>' +
      '</svg>';

    const sanitizedAttack = sanitizeSvgMarkup(uriAttackSvg);
    expect(sanitizedAttack.strippedDangerousContent).toBe(true);
    expect(sanitizedAttack.cleanSvg).not.toMatch(/javascript:/i);
    expect(sanitizedAttack.cleanSvg).not.toMatch(/https?:\/\//i);
    expect(sanitizedAttack.cleanSvg).toContain('M4 4 L60 60');

    const safeSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M0 0 L64 64" fill="#1E3A8A" /></svg>';
    const sanitizedSafe = sanitizeSvgMarkup(safeSvg);
    expect(sanitizedSafe.strippedDangerousContent).toBe(false);
    expect(sanitizedSafe.cleanSvg).toContain('M0 0 L64 64');
  });

  it('applies 60-30-10 color palette immutably across logo scene layers with immer', () => {
    const baseDoc = createEmptySceneDocument('logo-scene-1', 'Logo Test', 'logo', 1024, 1024);
    const logoLayers = buildDefaultLogoLayers({
      brandName: 'ARAYIS',
      style: 'minimalist_geometric',
      colorRule: 'complementary',
      frameStyle: 'circle',
      lineStyle: 'clean',
      primaryHex: '#1E3A8A',
    });
    const docWithLayers = { ...baseDoc, layers: logoLayers };

    const palette: Palette603010 = {
      primaryHex: '#0F172A',
      secondaryHex: '#2563EB',
      accentHex: '#F59E0B',
    };

    const nextDoc = applyPalette603010ToScene(docWithLayers, palette);

    // Immutable check: input doc unchanged
    expect(docWithLayers.backgroundHex).toBe('#111318');
    expect(nextDoc).not.toBe(docWithLayers);
    expect(nextDoc.backgroundHex).toBe('#0F172A');

    const outer = nextDoc.layers.find((l) => l.semanticRole === 'outer_frame')!;
    const symbol = nextDoc.layers.find((l) => l.semanticRole === 'main_symbol')!;
    const glow = nextDoc.layers.find((l) => l.semanticRole === 'effect_glow')!;
    const typo = nextDoc.layers.find((l) => l.semanticRole === 'typography')!;

    expect(outer.data?.fillHex).toBe('#0F172A');
    expect(outer.styles?.stroke?.color).toBe('#2563EB');
    expect(symbol.data?.fillHex).toBe('#2563EB');
    expect(glow.data?.fillHex).toBe('#F59E0B');
    expect(glow.styles?.outerGlow?.color).toBe('#F59E0B');
    expect(typo.data?.colorHex).toBe('#F59E0B');
    expect(outer.data?.palette603010).toMatchObject({
      primaryHex: '#0F172A',
      secondaryHex: '#2563EB',
      accentHex: '#F59E0B',
      ratios: { primary: 0.6, secondary: 0.3, accent: 0.1 },
    });
  });
});

describe('OtoResim Faz 5 Multi-Layer Logo Studio Panel & VTracer (T26)', () => {
  it('combines rules across sample cards and generates/renders 4 distinct editable vector layer roles', () => {
    const onGenerateLogo = vi.fn<(payload: LogoGenerateRequest) => void>();
    const onApplyPalette = vi.fn<(palette: Palette603010) => void>();
    const onTraceSketchToSvg = vi.fn<() => void>();
    const onSelectLayer = vi.fn<(layerId: string) => void>();
    const onToggleLayerVisible = vi.fn<(layerId: string) => void>();

    function LogoStudioHarness() {
      const [brandName, setBrandName] = useState('OtoResim');
      const [layers, setLayers] = useState<LayerNode[]>([]);
      const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);

      return (
        <LogoStudioPanel
          brandName={brandName}
          onChangeBrandName={setBrandName}
          layers={layers}
          selectedLayerId={selectedLayerId}
          onSelectLayer={(id) => {
            setSelectedLayerId(id);
            onSelectLayer(id);
          }}
          onToggleLayerVisible={(id) => {
            setLayers((prev) =>
              prev.map((layer) =>
                layer.id === id ? { ...layer, visible: !layer.visible } : layer,
              ),
            );
            onToggleLayerVisible(id);
          }}
          onGenerateLogo={(payload) => {
            onGenerateLogo(payload);
            setLayers(buildDefaultLogoLayers(payload));
            setSelectedLayerId('main_symbol');
          }}
          onTraceSketchToSvg={onTraceSketchToSvg}
          onApplyPalette={onApplyPalette}
        />
      );
    }

    render(<LogoStudioHarness />);

    const panel = screen.getByRole('region', { name: 'Logo Tasarım Stüdyosu' });
    expect(panel).toBeInTheDocument();

    // Update brand name
    const brandInput = within(panel).getByLabelText('Marka Adı');
    fireEvent.change(brandInput, { target: { value: 'Arayış Medya' } });

    // Combine rules from 3 different sample cards:
    // Card A (Emblem) -> colorRule ('triadic') + primaryHex ('#14532D')
    // Card B (Monogram) -> frameStyle ('shield')
    // Card C (Maskot) -> lineStyle ('dynamic')
    const emblemCard = DEFAULT_LOGO_CARDS.find((c) => c.id === 'emblem_crest')!;
    const monogramCard = DEFAULT_LOGO_CARDS.find((c) => c.id === 'monogram_luxury')!;
    const mascotCard = DEFAULT_LOGO_CARDS.find((c) => c.id === 'mascot_esports')!;

    fireEvent.click(within(panel).getByRole('button', { name: `${emblemCard.title} renk kuralını al` }));
    fireEvent.click(within(panel).getByRole('button', { name: `${monogramCard.title} çerçevesini al` }));
    fireEvent.click(within(panel).getByRole('button', { name: `${mascotCard.title} çizgisini al` }));

    // Trigger 4-layer vector logo generation
    fireEvent.click(within(panel).getByRole('button', { name: /4 Katmanlı Vektör Logo Üret/i }));

    expect(onGenerateLogo).toHaveBeenCalledTimes(1);
    expect(onGenerateLogo).toHaveBeenCalledWith({
      brandName: 'Arayış Medya',
      style: DEFAULT_LOGO_CARDS[0].style,
      colorRule: 'triadic',
      frameStyle: 'shield',
      lineStyle: 'dynamic',
      primaryHex: '#14532D',
    });

    // Verify all 4 distinct editable vector layer roles are rendered & active
    const layerList = within(panel).getByRole('list', { name: 'Logo Vektör Katmanları' });
    const items = within(layerList).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items.map((el) => el.getAttribute('data-semantic-role'))).toEqual([
      ...LOGO_VECTOR_ROLES,
    ]);
    expect(items.every((el) => el.getAttribute('data-generated') === 'true')).toBe(true);
    expect(within(panel).getByText('4/4 aktif')).toBeInTheDocument();

    // Verify Turkish labels for all 4 roles
    expect(within(layerList).getByText('Dış Çerçeve')).toBeInTheDocument();
    expect(within(layerList).getByText('Ana Sembol')).toBeInTheDocument();
    expect(within(layerList).getByText('Efekt / Parlama')).toBeInTheDocument();
    expect(within(layerList).getByText('Tipografi')).toBeInTheDocument();

    // Select & toggle visibility of generated layers independently
    fireEvent.click(within(layerList).getByRole('button', { name: 'Tipografi seç' }));
    expect(onSelectLayer).toHaveBeenCalledWith('typography');

    fireEvent.click(within(layerList).getByRole('button', { name: 'Efekt / Parlama gizle' }));
    expect(onToggleLayerVisible).toHaveBeenCalledWith('effect_glow');

    // Trigger 60-30-10 palette & VTracer sketch-to-SVG actions
    fireEvent.click(within(panel).getByRole('button', { name: /60-30-10 Paleti Uygula/i }));
    expect(onApplyPalette).toHaveBeenCalledTimes(1);
    expect(onApplyPalette.mock.calls[0]?.[0]?.primaryHex).toBe('#14532D');

    fireEvent.click(within(panel).getByRole('button', { name: /Eskizi SVG'ye Çevir \(VTracer\)/i }));
    expect(onTraceSketchToSvg).toHaveBeenCalledTimes(1);
  });

  it('produces XSS-safe SVG layers even when brandName contains script payloads', () => {
    const layers = buildDefaultLogoLayers({
      brandName: '<script>alert(1)</script>EVIL',
      style: 'monogram',
      colorRule: 'complementary',
      frameStyle: 'hexagon',
      lineStyle: 'bold',
      primaryHex: '#1E3A8A',
    });

    expect(layers).toHaveLength(4);
    for (const layer of layers) {
      const svg = String(layer.data?.svgMarkup ?? '');
      expect(svg).toMatch(/<svg\b/i);
      expect(svg).not.toMatch(/<script/i);
      expect(svg).not.toMatch(/onload/i);
      expect(svg).not.toMatch(/foreignObject/i);
      expect(sanitizeSvgMarkup(svg).strippedDangerousContent).toBe(false);
    }
  });

  it('vectorizes a synthetic RGBA badge deterministically via VTracer into XSS-clean SVG contours', () => {
    const width = 32;
    const height = 32;
    const rgba = createSyntheticBadgeRgba(width, height);

    const run1 = traceRasterToSvgLayers(rgba, width, height, {
      colorQuantize: 8,
      maxPaths: 8,
    });
    const run2 = traceRasterToSvgLayers(rgba, width, height, {
      colorQuantize: 8,
      maxPaths: 8,
    });

    // Deterministic across runs
    expect(run1).toEqual(run2);
    expect(run1.width).toBe(width);
    expect(run1.height).toBe(height);

    // Outer navy frame (24*24 - 10*10 = 476 px) + inner gold emblem (10*10 = 100 px)
    expect(run1.paths).toHaveLength(2);
    expect(run1.paths[0].area).toBe(476);
    expect(run1.paths[0].colorHex).toBe('#1E3A8A');
    expect(run1.paths[0].d).toMatch(/^M\d+ \d+ .* Z$/);

    expect(run1.paths[1].area).toBe(100);
    expect(run1.paths[1].colorHex).toBe('#F59E0B');
    expect(run1.paths[1].d).toBe('M11 11 L21 11 L21 21 L11 21 Z');

    // Output SVG is valid and strictly XSS-clean (T25 + T26)
    expect(run1.svg).toMatch(/<svg\b[^>]*viewBox="0 0 32 32"/i);
    expect(run1.svg).toContain('#1E3A8A');
    expect(run1.svg).toContain('#F59E0B');
    expect(run1.svg).not.toMatch(/<script/i);
    expect(run1.svg).not.toMatch(/onload/i);
    expect(run1.svg).not.toMatch(/foreignObject/i);
    expect(run1.svg).not.toContain('alert(1)');
    expect(sanitizeSvgMarkup(run1.svg).strippedDangerousContent).toBe(false);
  });
});
