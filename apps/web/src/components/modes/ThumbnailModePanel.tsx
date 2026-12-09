import { useRef, type ChangeEvent } from 'react';
import type { LayerNode } from '@otoresim/shared-schema';
import {
  Download,
  Eye,
  EyeOff,
  FileUp,
  Film,
  Layers,
  LayoutTemplate,
  Loader2,
  Sliders,
  Sparkles,
  Type,
  UserCheck,
} from 'lucide-react';
import {
  DEFAULT_HEADLINE_SUGGESTIONS,
  THUMBNAIL_TEMPLATES,
  type ThumbnailTemplateId,
} from '../../engine/templates/thumbnailTemplates.js';

export interface BackgroundAtmospherePatch {
  blurPx?: number;
  darkenStrength?: number;
  vignetteStrength?: number;
}

export interface ThumbnailModePanelProps {
  layers: readonly LayerNode[];
  selectedLayerId: string | null;
  activeTemplateId?: ThumbnailTemplateId;
  headlineSuggestions?: readonly string[];
  onApplyTemplate: (templateId: ThumbnailTemplateId) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleLayerVisible: (layerId: string) => void;
  onUpdateHeadline: (layerId: string, nextText: string) => void;
  onSuggestHeadlines?: () => void;
  onExportYoutubeJpg?: () => void;
  onExportPsd?: () => void;
  onImportPsdFile?: (file: File) => void;
  onUploadSpeakerPhoto?: (file: File) => void | Promise<void>;
  isCuttingOutSpeaker?: boolean;
  onUpdateBackgroundAtmosphere?: (patch: BackgroundAtmospherePatch) => void;
}

function readLayerText(layer: LayerNode): string {
  const raw = layer.data?.text;
  return typeof raw === 'string' ? raw : '';
}

function inferActiveTemplateId(layers: readonly LayerNode[]): ThumbnailTemplateId | null {
  const bgLayer = layers.find(
    (layer) => layer.semanticRole === 'ai_background' || layer.id === 'ai_background',
  );
  const raw = bgLayer?.data?.templateId;
  if (raw === 'arayis_signature' || raw === 'reverse_layout' || raw === 'cinematic_center') {
    return raw;
  }
  return null;
}

function resolveHeadlineTargetLayerId(
  layers: readonly LayerNode[],
  selectedLayerId: string | null,
): string | null {
  if (selectedLayerId) {
    const selected = layers.find((layer) => layer.id === selectedLayerId && layer.type === 'text');
    if (selected) {
      return selected.id;
    }
  }
  const primary = layers.find(
    (layer) =>
      layer.semanticRole === 'text_headline_primary' || layer.id === 'text_headline_primary',
  );
  if (primary) {
    return primary.id;
  }
  const firstText = layers.find((layer) => layer.type === 'text');
  return firstText?.id ?? null;
}

export function ThumbnailModePanel({
  layers,
  selectedLayerId,
  activeTemplateId,
  headlineSuggestions,
  onApplyTemplate,
  onSelectLayer,
  onToggleLayerVisible,
  onUpdateHeadline,
  onSuggestHeadlines,
  onExportYoutubeJpg,
  onExportPsd,
  onImportPsdFile,
  onUploadSpeakerPhoto,
  isCuttingOutSpeaker = false,
  onUpdateBackgroundAtmosphere,
}: ThumbnailModePanelProps) {
  const psdInputRef = useRef<HTMLInputElement | null>(null);
  const speakerPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const resolvedTemplateId = activeTemplateId ?? inferActiveTemplateId(layers);
  const suggestions =
    headlineSuggestions && headlineSuggestions.length > 0
      ? headlineSuggestions
      : DEFAULT_HEADLINE_SUGGESTIONS;
  const headlineTargetLayerId = resolveHeadlineTargetLayerId(layers, selectedLayerId);

  const bgLayer = layers.find(
    (layer) => layer.semanticRole === 'ai_background' || layer.id === 'ai_background',
  );
  const currentBlurPx =
    typeof bgLayer?.styles?.blurPx === 'number' && Number.isFinite(bgLayer.styles.blurPx)
      ? Math.max(0, Math.min(30, Math.round(bgLayer.styles.blurPx)))
      : typeof bgLayer?.data?.blurPx === 'number' && Number.isFinite(bgLayer.data.blurPx)
        ? Math.max(0, Math.min(30, Math.round(bgLayer.data.blurPx)))
        : 8;
  const currentDarkenPct =
    typeof bgLayer?.data?.darkenStrength === 'number' && Number.isFinite(bgLayer.data.darkenStrength)
      ? Math.max(0, Math.min(100, Math.round(bgLayer.data.darkenStrength * 100)))
      : 38;
  const currentVignettePct =
    typeof bgLayer?.data?.vignetteStrength === 'number' &&
    Number.isFinite(bgLayer.data.vignetteStrength)
      ? Math.max(0, Math.min(100, Math.round(bgLayer.data.vignetteStrength * 100)))
      : 45;

  const handlePsdFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onImportPsdFile) {
      onImportPsdFile(file);
    }
    event.target.value = '';
  };

  const handleSpeakerPhotoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onUploadSpeakerPhoto) {
      void onUploadSpeakerPhoto(file);
    }
    event.target.value = '';
  };

  return (
    <section
      aria-label="Video Kapak Stüdyosu"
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
          <Film size={14} style={{ color: 'var(--studio-accent-blue)' }} />
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--studio-text-primary)',
            }}
          >
            Video Kapak Stüdyosu
          </span>
        </div>
        <span className="studio-badge">1920×1080 · {layers.length} Katman</span>
      </div>

      {/* 1. Hazır Şablon Kartları (3 Şablon) */}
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
            <LayoutTemplate size={12} />
            <span>Kapak Şablonları</span>
          </span>
          <span style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>16:9 YouTube</span>
        </div>

        <div
          role="group"
          aria-label="Video Kapak Şablonları"
          style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {THUMBNAIL_TEMPLATES.map((template) => {
            const isActive = resolvedTemplateId === template.id;
            return (
              <button
                key={template.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => onApplyTemplate(template.id)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 'var(--studio-radius-md)',
                  border: isActive
                    ? '1px solid var(--studio-accent-blue)'
                    : '1px solid var(--studio-border-subtle)',
                  background: isActive
                    ? 'rgba(59, 130, 246, 0.14)'
                    : 'var(--studio-bg-elevated)',
                  color: 'var(--studio-text-primary)',
                  cursor: 'pointer',
                  transition: 'border-color 0.15s ease, background-color 0.15s ease',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    width: '100%',
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{template.name}</span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {template.previewPalette.map((hex) => (
                      <span
                        key={hex}
                        aria-hidden="true"
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 999,
                          backgroundColor: hex,
                          border: '1px solid rgba(255, 255, 255, 0.25)',
                        }}
                      />
                    ))}
                    <span className="studio-badge" style={{ height: 18, fontSize: 10 }}>
                      {template.layerCount} katman
                    </span>
                  </div>
                </div>
                <span style={{ fontSize: 11, color: 'var(--studio-text-secondary)' }}>
                  {template.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1.5 Kişi Fotoğrafı Yükle & Kes + Arka Plan Atmosferi */}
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
            justifyContent: 'space-between',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--studio-text-secondary)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <UserCheck size={12} style={{ color: 'var(--studio-accent-blue)' }} />
            <span>Konuşmacı Dekupe &amp; Arka Plan</span>
          </span>
          <Sliders size={11} />
        </div>

        <input
          ref={speakerPhotoInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
          aria-label="Kişi fotoğrafı seç"
          style={{ display: 'none' }}
          onChange={handleSpeakerPhotoChange}
        />

        <button
          type="button"
          className="studio-btn studio-btn-primary"
          disabled={isCuttingOutSpeaker}
          style={{ width: '100%', height: 32 }}
          onClick={() => speakerPhotoInputRef.current?.click()}
        >
          {isCuttingOutSpeaker ? <Loader2 size={13} /> : <UserCheck size={13} />}
          <span>
            {isCuttingOutSpeaker ? 'Kesiliyor & Işıklandırılıyor...' : 'Kişi Fotoğrafı Yükle & Kes'}
          </span>
        </button>

        <label className="prop-field">
          <span className="prop-label">
            <span>Arka Plan Bulanıklığı (Blur)</span>
            <span>{currentBlurPx}px</span>
          </span>
          <input
            type="range"
            className="prop-range"
            aria-label="Arka Plan Bulanıklığı"
            min={0}
            max={30}
            step={1}
            value={currentBlurPx}
            onChange={(e) =>
              onUpdateBackgroundAtmosphere?.({
                blurPx: Math.max(0, Math.min(30, Number(e.target.value))),
              })
            }
          />
        </label>

        <div className="prop-grid-2">
          <label className="prop-field">
            <span className="prop-label">
              <span>Karartma</span>
              <span>%{currentDarkenPct}</span>
            </span>
            <input
              type="range"
              className="prop-range"
              aria-label="Arka Plan Karartma"
              min={0}
              max={100}
              step={1}
              value={currentDarkenPct}
              onChange={(e) =>
                onUpdateBackgroundAtmosphere?.({
                  darkenStrength: Math.max(0, Math.min(1, Number(e.target.value) / 100)),
                })
              }
            />
          </label>

          <label className="prop-field">
            <span className="prop-label">
              <span>Vinyet</span>
              <span>%{currentVignettePct}</span>
            </span>
            <input
              type="range"
              className="prop-range"
              aria-label="Arka Plan Vinyet"
              min={0}
              max={100}
              step={1}
              value={currentVignettePct}
              onChange={(e) =>
                onUpdateBackgroundAtmosphere?.({
                  vignetteStrength: Math.max(0, Math.min(1, Number(e.target.value) / 100)),
                })
              }
            />
          </label>
        </div>
      </div>

      {/* 2. Hızlı 8 Katman Kontrolü & Satır İçi Metin Düzenleme */}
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
            <span>Katman Hızlı Kontrolü ({layers.length})</span>
          </span>
        </div>

        {layers.length === 0 ? (
          <div
            style={{
              padding: 12,
              borderRadius: 'var(--studio-radius-md)',
              background: 'var(--studio-bg-input)',
              border: '1px dashed var(--studio-border-strong)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 8,
              textAlign: 'center',
              color: 'var(--studio-text-muted)',
              fontSize: 11,
            }}
          >
            <span>Henüz şablon uygulanmadı. 8 katmanlı kapak düzenini yükleyin.</span>
            <button
              type="button"
              className="studio-btn studio-btn-primary"
              onClick={() => onApplyTemplate('arayis_signature')}
            >
              Arayış İmza Formatını Yükle
            </button>
          </div>
        ) : (
          <div
            role="list"
            aria-label="Video Kapak Katmanları"
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            {layers.map((layer) => {
              const isSelected = layer.id === selectedLayerId;
              const isTextLayer = layer.type === 'text';
              const roleLabel = layer.semanticRole ?? layer.id;

              return (
                <div
                  key={layer.id}
                  role="listitem"
                  data-layer-id={layer.id}
                  data-semantic-role={roleLabel}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    padding: '6px 8px',
                    borderRadius: 'var(--studio-radius-sm)',
                    border: isSelected
                      ? '1px solid var(--studio-accent-blue)'
                      : '1px solid var(--studio-border-subtle)',
                    background: isSelected
                      ? 'rgba(59, 130, 246, 0.14)'
                      : 'var(--studio-bg-elevated)',
                    opacity: layer.visible ? 1 : 0.62,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="layer-action-btn"
                      title={layer.visible ? 'Katmanı Gizle' : 'Katmanı Göster'}
                      aria-label={layer.visible ? `${layer.name} gizle` : `${layer.name} göster`}
                      aria-pressed={layer.visible}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleLayerVisible(layer.id);
                      }}
                    >
                      {layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>

                    <button
                      type="button"
                      aria-label={`${layer.name} seç`}
                      aria-pressed={isSelected}
                      onClick={() => onSelectLayer(layer.id)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        padding: 0,
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--studio-text-primary)',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <span
                        className="layer-row-title"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        {isTextLayer && (
                          <Type size={11} style={{ color: 'var(--studio-accent-blue)' }} />
                        )}
                        <span>{layer.name}</span>
                      </span>
                      <span className="layer-row-meta">{roleLabel}</span>
                    </button>
                  </div>

                  {isTextLayer && (
                    <input
                      type="text"
                      className="prop-input"
                      aria-label={`${layer.name} metni`}
                      value={readLayerText(layer)}
                      onFocus={() => onSelectLayer(layer.id)}
                      onChange={(e) => onUpdateHeadline(layer.id, e.target.value)}
                      placeholder={`${layer.name} metnini yazın...`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. 5 Çarpıcı Başlık Önerisi */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--studio-text-secondary)',
            }}
          >
            <Sparkles size={12} style={{ color: '#fbbf24' }} />
            <span>Başlık Önerileri ({suggestions.length})</span>
          </span>

          {onSuggestHeadlines && (
            <button
              type="button"
              className="studio-btn"
              style={{ height: 24, fontSize: 11, padding: '0 8px' }}
              onClick={onSuggestHeadlines}
            >
              <Sparkles size={11} />
              <span>AI Öner</span>
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Başlık Önerileri"
          style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
        >
          {suggestions.map((hookText, index) => (
            <button
              key={`${hookText}-${index}`}
              type="button"
              disabled={!headlineTargetLayerId}
              onClick={() => {
                if (headlineTargetLayerId) {
                  onUpdateHeadline(headlineTargetLayerId, hookText);
                }
              }}
              style={{
                padding: '4px 8px',
                borderRadius: 999,
                border: '1px solid var(--studio-border-strong)',
                background: 'var(--studio-bg-input)',
                color: 'var(--studio-text-primary)',
                fontSize: 11,
                fontWeight: 500,
                cursor: headlineTargetLayerId ? 'pointer' : 'not-allowed',
                opacity: headlineTargetLayerId ? 1 : 0.45,
                textAlign: 'left',
              }}
            >
              {hookText}
            </button>
          ))}
        </div>
      </div>

      {/* 4. Dışa Aktar & PSD Araçları */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          paddingTop: 8,
          borderTop: '1px solid var(--studio-border-subtle)',
        }}
      >
        <button
          type="button"
          className="studio-btn studio-btn-primary"
          style={{ width: '100%', height: 32 }}
          onClick={() => onExportYoutubeJpg?.()}
        >
          <Download size={13} />
          <span>&lt; 2 MB JPG İndir</span>
        </button>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button
            type="button"
            className="studio-btn"
            style={{ width: '100%' }}
            onClick={() => onExportPsd?.()}
          >
            <Download size={13} />
            <span>.PSD İndir</span>
          </button>

          <button
            type="button"
            className="studio-btn"
            style={{ width: '100%' }}
            onClick={() => psdInputRef.current?.click()}
          >
            <FileUp size={13} />
            <span>.PSD Aç</span>
          </button>
        </div>

        <input
          ref={psdInputRef}
          type="file"
          accept=".psd,image/vnd.adobe.photoshop"
          aria-label=".PSD dosyası seç"
          style={{ display: 'none' }}
          onChange={handlePsdFileChange}
        />
      </div>
    </section>
  );
}
