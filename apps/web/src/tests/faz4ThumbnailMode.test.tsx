import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LayerNode } from '@otoresim/shared-schema';
import {
  ARAYIS_LAYER_ROLES,
  DEFAULT_HEADLINE_SUGGESTIONS,
  THUMBNAIL_CANVAS_HEIGHT,
  THUMBNAIL_CANVAS_WIDTH,
  THUMBNAIL_TEMPLATES,
  buildThumbnailTemplateLayers,
  type ThumbnailTemplateId,
} from '../engine/templates/thumbnailTemplates.js';
import { ThumbnailModePanel } from '../components/modes/ThumbnailModePanel.js';

describe('OtoResim Faz 4 Video Kapak Şablonları & ThumbnailModePanel (T23)', () => {
  it('builds exact 8 editable layers for arayis_signature in 1920x1080 layout', () => {
    const layers = buildThumbnailTemplateLayers('arayis_signature');

    expect(layers).toHaveLength(8);
    expect(layers.map((layer) => layer.id)).toEqual([...ARAYIS_LAYER_ROLES]);
    expect(layers.map((layer) => layer.semanticRole)).toEqual([
      'ai_background',
      'speaker_cutout',
      'shape_banner',
      'text_badge',
      'text_headline_accent',
      'text_headline_primary',
      'frame_inner',
      'frame_outer',
    ]);

    const bg = layers.find((layer) => layer.id === 'ai_background')!;
    expect(bg.data?.width).toBe(THUMBNAIL_CANVAS_WIDTH);
    expect(bg.data?.height).toBe(THUMBNAIL_CANVAS_HEIGHT);
    expect(bg.styles?.blurPx).toBeGreaterThanOrEqual(0);
    expect(bg.styles?.blurPx).toBeLessThanOrEqual(30);
    expect(bg.data?.blurMinPx).toBe(0);
    expect(bg.data?.blurMaxPx).toBe(30);
    expect(typeof bg.data?.darkenStrength).toBe('number');
    expect(typeof bg.data?.vignetteStrength).toBe('number');

    const speaker = layers.find((layer) => layer.id === 'speaker_cutout')!;
    const relight = speaker.data?.relight as Record<string, unknown>;
    expect(speaker.data?.placeholderKind).toBe('portrait_cutout');
    expect(relight).toBeDefined();
    expect(relight.enabled).toBe(true);
    expect(typeof relight.strength).toBe('number');
    expect(typeof relight.lightAngleDeg).toBe('number');
    expect(typeof relight.rimColorHex).toBe('string');

    const banner = layers.find((layer) => layer.id === 'shape_banner')!;
    expect(banner.transform.rotationDeg).toBe(-5);
    expect(banner.transform.skewXDeg).toBe(-5);

    const badge = layers.find((layer) => layer.id === 'text_badge')!;
    expect(badge.data?.text).toBe('YENİ BÖLÜM');

    const innerFrame = layers.find((layer) => layer.id === 'frame_inner')!;
    const outerFrame = layers.find((layer) => layer.id === 'frame_outer')!;
    expect(innerFrame.styles?.stroke?.width).toBeGreaterThan(0);
    expect(outerFrame.styles?.stroke?.width).toBeGreaterThan(0);
  });

  it('applies custom headline/badge options and keeps independent copies across calls', () => {
    const custom = buildThumbnailTemplateLayers('arayis_signature', {
      badgeText: 'CANLI YAYIN',
      headlinePrimary: 'BÜYÜK YÜZLEŞME',
      headlineAccent: 'İLK KEZ ANLATTI',
    });

    expect(custom.find((l) => l.id === 'text_badge')?.data?.text).toBe('CANLI YAYIN');
    expect(custom.find((l) => l.id === 'text_headline_primary')?.data?.text).toBe('BÜYÜK YÜZLEŞME');
    expect(custom.find((l) => l.id === 'text_headline_accent')?.data?.text).toBe('İLK KEZ ANLATTI');

    // Her katman bağımsız taşınır, gizlenir ve stili değişir (T23)
    const banner = custom.find((l) => l.id === 'shape_banner')!;
    banner.transform.x += 120;
    banner.visible = false;
    banner.opacity = 0.5;

    const fresh = buildThumbnailTemplateLayers('arayis_signature');
    const freshBanner = fresh.find((l) => l.id === 'shape_banner')!;
    expect(freshBanner.visible).toBe(true);
    expect(freshBanner.opacity).toBeGreaterThan(0.5);
    expect(freshBanner.transform.x).not.toBe(banner.transform.x);
    expect(custom.filter((l) => l.visible)).toHaveLength(7);
  });

  it('exposes 3 templates with distinct layouts and 5 Turkish headline hooks', () => {
    expect(THUMBNAIL_TEMPLATES).toHaveLength(3);
    expect(THUMBNAIL_TEMPLATES.map((t) => t.id)).toEqual([
      'arayis_signature',
      'reverse_layout',
      'cinematic_center',
    ]);

    const arayisSpeakerX = buildThumbnailTemplateLayers('arayis_signature').find(
      (l) => l.id === 'speaker_cutout',
    )!.transform.x;
    const reverseLayers = buildThumbnailTemplateLayers('reverse_layout');
    const cinematicLayers = buildThumbnailTemplateLayers('cinematic_center');

    expect(reverseLayers).toHaveLength(8);
    expect(cinematicLayers).toHaveLength(8);

    const reverseSpeakerX = reverseLayers.find((l) => l.id === 'speaker_cutout')!.transform.x;
    const cinematicSpeakerX = cinematicLayers.find((l) => l.id === 'speaker_cutout')!.transform.x;

    // Sağda, solda ve merkezde belirgin yerleşim farkları
    expect(reverseSpeakerX).toBeLessThan(cinematicSpeakerX);
    expect(cinematicSpeakerX).toBeLessThan(arayisSpeakerX);

    expect(DEFAULT_HEADLINE_SUGGESTIONS).toHaveLength(5);
    for (const suggestion of DEFAULT_HEADLINE_SUGGESTIONS) {
      expect(suggestion.trim().length).toBeGreaterThan(5);
    }
  });

  it('renders 8 layers and dispatches template, layer select/hide, text edit, hook, and export callbacks', () => {
    const layers: LayerNode[] = buildThumbnailTemplateLayers('arayis_signature');
    const onApplyTemplate = vi.fn<(templateId: ThumbnailTemplateId) => void>();
    const onSelectLayer = vi.fn<(layerId: string) => void>();
    const onToggleLayerVisible = vi.fn<(layerId: string) => void>();
    const onUpdateHeadline = vi.fn<(layerId: string, nextText: string) => void>();
    const onSuggestHeadlines = vi.fn<() => void>();
    const onExportYoutubeJpg = vi.fn<() => void>();
    const onExportPsd = vi.fn<() => void>();
    const onImportPsdFile = vi.fn<(file: File) => void>();

    render(
      <ThumbnailModePanel
        layers={layers}
        selectedLayerId="text_headline_primary"
        onApplyTemplate={onApplyTemplate}
        onSelectLayer={onSelectLayer}
        onToggleLayerVisible={onToggleLayerVisible}
        onUpdateHeadline={onUpdateHeadline}
        onSuggestHeadlines={onSuggestHeadlines}
        onExportYoutubeJpg={onExportYoutubeJpg}
        onExportPsd={onExportPsd}
        onImportPsdFile={onImportPsdFile}
      />,
    );

    const panel = screen.getByRole('region', { name: 'Video Kapak Stüdyosu' });
    expect(panel).toBeInTheDocument();

    // 8 katman listelenir
    const layerList = within(panel).getByRole('list', { name: 'Video Kapak Katmanları' });
    const items = within(layerList).getAllByRole('listitem');
    expect(items).toHaveLength(8);
    expect(items.map((item) => item.getAttribute('data-semantic-role'))).toEqual([
      ...ARAYIS_LAYER_ROLES,
    ]);

    // 3 şablon kartı seçimini doğrula
    fireEvent.click(within(panel).getByRole('button', { name: /Arayış İmza Formatı/i }));
    fireEvent.click(within(panel).getByRole('button', { name: /Ters Yerleşim/i }));
    fireEvent.click(within(panel).getByRole('button', { name: /Merkezi Sinematik/i }));
    expect(onApplyTemplate).toHaveBeenNthCalledWith(1, 'arayis_signature');
    expect(onApplyTemplate).toHaveBeenNthCalledWith(2, 'reverse_layout');
    expect(onApplyTemplate).toHaveBeenNthCalledWith(3, 'cinematic_center');

    // Bağımsız katman seçimi
    fireEvent.click(within(layerList).getByRole('button', { name: 'Konuşmacı Dekupe seç' }));
    expect(onSelectLayer).toHaveBeenCalledWith('speaker_cutout');

    // Bağımsız katman gizleme (seçim tetiklenmeden)
    onSelectLayer.mockClear();
    fireEvent.click(within(layerList).getByRole('button', { name: 'Eğik Şerit (-5°) gizle' }));
    expect(onToggleLayerVisible).toHaveBeenCalledWith('shape_banner');
    expect(onSelectLayer).not.toHaveBeenCalled();

    // Satır içi metin düzenleme (badge + accent + primary)
    const primaryInput = within(layerList).getByLabelText('Ana Başlık metni');
    fireEvent.change(primaryInput, { target: { value: 'ŞOK EDEN DETAY' } });
    expect(onUpdateHeadline).toHaveBeenCalledWith('text_headline_primary', 'ŞOK EDEN DETAY');

    const badgeInput = within(layerList).getByLabelText('Rozet Metni metni');
    fireEvent.change(badgeInput, { target: { value: 'BÖLÜM 42' } });
    expect(onUpdateHeadline).toHaveBeenCalledWith('text_badge', 'BÖLÜM 42');

    // 5 başlık önerisi + AI Öner düğmesi
    const hooksGroup = within(panel).getByRole('group', { name: 'Başlık Önerileri' });
    expect(within(hooksGroup).getAllByRole('button')).toHaveLength(5);
    fireEvent.click(within(hooksGroup).getByRole('button', { name: DEFAULT_HEADLINE_SUGGESTIONS[0] }));
    expect(onUpdateHeadline).toHaveBeenCalledWith(
      'text_headline_primary',
      DEFAULT_HEADLINE_SUGGESTIONS[0],
    );

    fireEvent.click(within(panel).getByRole('button', { name: /AI Öner/i }));
    expect(onSuggestHeadlines).toHaveBeenCalledTimes(1);

    // YouTube < 2 MB JPG, .PSD İndir ve .PSD Aç geri çağrıları
    fireEvent.click(within(panel).getByRole('button', { name: /< 2 MB JPG İndir/i }));
    expect(onExportYoutubeJpg).toHaveBeenCalledTimes(1);

    fireEvent.click(within(panel).getByRole('button', { name: /\.PSD İndir/i }));
    expect(onExportPsd).toHaveBeenCalledTimes(1);

    const fileInput = within(panel).getByLabelText('.PSD dosyası seç') as HTMLInputElement;
    const mockPsdFile = new File([new Uint8Array([0x38, 0x42, 0x50, 0x53])], 'kapak.psd', {
      type: 'image/vnd.adobe.photoshop',
    });
    fireEvent.change(fileInput, { target: { files: [mockPsdFile] } });
    expect(onImportPsdFile).toHaveBeenCalledTimes(1);
    expect(onImportPsdFile).toHaveBeenCalledWith(mockPsdFile);
  });
});
