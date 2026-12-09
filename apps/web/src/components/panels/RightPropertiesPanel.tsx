import DOMPurify from 'dompurify';
import { BLEND_MODES, type BlendMode, type LayerNode } from '@otoresim/shared-schema';
import { Sliders } from 'lucide-react';
import {
  RelightControlsSection,
  type RelightControlState,
} from './RelightControlsSection.js';
import { RARE_DISPLAY_FONTS, loadGoogleFont } from '../../engine/fonts/fontCatalog.js';

export const TEXT_WARP_PRESETS = [
  'none',
  'arc',
  'arch',
  'wave',
  'flag',
  'bulge',
  'fish',
  'perspective',
] as const;

export type TextWarpPreset = (typeof TEXT_WARP_PRESETS)[number];

export interface RightPropertiesPanelProps {
  selectedLayer: LayerNode | null;
  onUpdateLayer: (layerId: string, patch: Partial<LayerNode>) => void;
  onTriggerAiRelight?: (layerId: string) => void | Promise<void>;
  isAiRelighting?: boolean;
}

export function sanitizeLayerText(raw: string): string {
  return DOMPurify.sanitize(raw, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
}

function readNumericData(data: Record<string, unknown> | undefined, key: string, fallback: number): number {
  const value = data?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readStringData(data: Record<string, unknown> | undefined, key: string, fallback: string): string {
  const value = data?.[key];
  return typeof value === 'string' ? value : fallback;
}

export function RightPropertiesPanel({
  selectedLayer,
  onUpdateLayer,
  onTriggerAiRelight,
  isAiRelighting = false,
}: RightPropertiesPanelProps) {
  if (!selectedLayer) {
    return (
      <section className="panel-section panel-section-properties" aria-label="Özellikler Paneli">
        <div className="panel-header">
          <span>Özellikler</span>
          <Sliders size={13} />
        </div>
        <div className="empty-state">Özelliklerini düzenlemek için bir katman seçin.</div>
      </section>
    );
  }

  const data = selectedLayer.data ?? {};
  const width = readNumericData(data, 'width', Math.round(selectedLayer.transform.scaleX * 100));
  const height = readNumericData(data, 'height', Math.round(selectedLayer.transform.scaleY * 100));
  const opacityPct = Math.round(selectedLayer.opacity * 100);
  const isText = selectedLayer.type === 'text';
  const isVectorOrShape = selectedLayer.type === 'shape' || selectedLayer.type === 'vector';

  const textValue = readStringData(data, 'text', '');
  const fontFamily = readStringData(data, 'fontFamily', 'Inter');
  const fontSize = readNumericData(data, 'fontSize', 48);
  const textColor = readStringData(
    data,
    'color',
    readStringData(data, 'colorHex', readStringData(data, 'fillHex', '#FFFFFF')),
  );
  const normalizedTextColorPicker = /^#[0-9a-fA-F]{6}$/.test(textColor) ? textColor : '#FFFFFF';
  const hasFontInCatalog = RARE_DISPLAY_FONTS.some(
    (entry) => entry.family.toLowerCase() === fontFamily.toLowerCase(),
  );
  const warpRaw =
    data.warp && typeof data.warp === 'object' ? (data.warp as Record<string, unknown>) : null;
  const warpPreset = (
    typeof warpRaw?.preset === 'string'
      ? warpRaw.preset
      : readStringData(data, 'warpPreset', 'none')
  ) as TextWarpPreset;
  const warpBend =
    typeof warpRaw?.bend === 'number' && Number.isFinite(warpRaw.bend)
      ? warpRaw.bend
      : readNumericData(data, 'warpBend', 0);

  const fillColor = readStringData(data, 'fillHex', readStringData(data, 'fillColor', '#3B82F6'));
  const strokeColor = selectedLayer.styles?.stroke?.color ?? '#FFFFFF';
  const strokeWidth = selectedLayer.styles?.stroke?.width ?? 2;

  const updateTransform = (key: 'x' | 'y' | 'rotationDeg', value: number) => {
    if (!Number.isFinite(value)) return;
    onUpdateLayer(selectedLayer.id, {
      transform: {
        ...selectedLayer.transform,
        [key]: value,
      },
    });
  };

  const updateData = (patch: Record<string, unknown>) => {
    onUpdateLayer(selectedLayer.id, {
      data: {
        ...data,
        ...patch,
      },
    });
  };

  return (
    <section className="panel-section panel-section-properties" aria-label="Özellikler Paneli">
      <div className="panel-header">
        <span>Özellikler · {selectedLayer.name}</span>
        <Sliders size={13} />
      </div>

      <div className="panel-body">
        <div className="prop-grid-2">
          <label className="prop-field">
            <span className="prop-label">X (px)</span>
            <input
              type="number"
              className="prop-input"
              value={Math.round(selectedLayer.transform.x)}
              onChange={(e) => updateTransform('x', Number(e.target.value))}
            />
          </label>
          <label className="prop-field">
            <span className="prop-label">Y (px)</span>
            <input
              type="number"
              className="prop-input"
              value={Math.round(selectedLayer.transform.y)}
              onChange={(e) => updateTransform('y', Number(e.target.value))}
            />
          </label>
          <label className="prop-field">
            <span className="prop-label">Genişlik</span>
            <input
              type="number"
              className="prop-input"
              min={1}
              value={width}
              onChange={(e) => updateData({ width: Math.max(1, Number(e.target.value) || 1) })}
            />
          </label>
          <label className="prop-field">
            <span className="prop-label">Yükseklik</span>
            <input
              type="number"
              className="prop-input"
              min={1}
              value={height}
              onChange={(e) => updateData({ height: Math.max(1, Number(e.target.value) || 1) })}
            />
          </label>
        </div>

        <div className="prop-grid-2">
          <label className="prop-field">
            <span className="prop-label">Döndürme (°)</span>
            <input
              type="number"
              className="prop-input"
              value={Math.round(selectedLayer.transform.rotationDeg)}
              onChange={(e) => updateTransform('rotationDeg', Number(e.target.value))}
            />
          </label>

          <label className="prop-field">
            <span className="prop-label">
              <span>Opaklık</span>
              <span>{opacityPct}%</span>
            </span>
            <input
              type="range"
              className="prop-range"
              min={0}
              max={100}
              value={opacityPct}
              onChange={(e) =>
                onUpdateLayer(selectedLayer.id, {
                  opacity: Math.max(0, Math.min(1, Number(e.target.value) / 100)),
                })
              }
            />
          </label>
        </div>

        <label className="prop-field">
          <span className="prop-label">Karışım Modu (Blend Mode)</span>
          <select
            className="prop-select"
            value={selectedLayer.blendMode}
            onChange={(e) =>
              onUpdateLayer(selectedLayer.id, { blendMode: e.target.value as BlendMode })
            }
          >
            {BLEND_MODES.map((bm) => (
              <option key={bm} value={bm}>
                {bm}
              </option>
            ))}
          </select>
        </label>

        {isText && (
          <>
            <label className="prop-field">
              <span className="prop-label">Metin İçeriği</span>
              <textarea
                rows={2}
                className="prop-textarea"
                value={textValue}
                onChange={(e) => updateData({ text: sanitizeLayerText(e.target.value) })}
              />
            </label>

            <label className="prop-field">
              <span className="prop-label">Yazı Tipi (Nadir Font)</span>
              <select
                className="prop-select"
                aria-label="Yazı Tipi"
                value={fontFamily}
                onChange={(e) => {
                  const nextFont = e.target.value;
                  void loadGoogleFont(nextFont);
                  updateData({ fontFamily: nextFont });
                }}
              >
                {!hasFontInCatalog && (
                  <option value={fontFamily}>{fontFamily}</option>
                )}
                {RARE_DISPLAY_FONTS.map((entry) => (
                  <option key={entry.family} value={entry.family}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="prop-grid-2">
              <label className="prop-field">
                <span className="prop-label">Boyut (px)</span>
                <input
                  type="number"
                  className="prop-input"
                  aria-label="Yazı Boyutu"
                  min={8}
                  max={400}
                  value={Math.round(fontSize)}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    const nextSize = Number.isFinite(parsed)
                      ? Math.max(8, Math.min(400, Math.round(parsed)))
                      : 48;
                    updateData({ fontSize: nextSize });
                  }}
                />
              </label>

              <label className="prop-field">
                <span className="prop-label">Metin Rengi</span>
                <div className="prop-color-row">
                  <input
                    type="color"
                    className="prop-color-picker"
                    aria-label="Metin rengi seçici"
                    value={normalizedTextColorPicker}
                    onChange={(e) => {
                      const nextHex = e.target.value.toUpperCase();
                      updateData({ color: nextHex, colorHex: nextHex, fillHex: nextHex });
                    }}
                  />
                  <input
                    type="text"
                    className="prop-input"
                    aria-label="Metin Rengi"
                    value={textColor}
                    onChange={(e) => {
                      const clean = sanitizeLayerText(e.target.value);
                      updateData({ color: clean, colorHex: clean, fillHex: clean });
                    }}
                  />
                </div>
              </label>
            </div>

            <label className="prop-field">
              <span className="prop-label">TextWarp Ön Ayarı</span>
              <select
                className="prop-select"
                value={warpPreset}
                onChange={(e) => {
                  const preset = e.target.value as TextWarpPreset;
                  updateData({
                    warpPreset: preset,
                    warp: {
                      ...(warpRaw ?? {}),
                      preset,
                      bend: warpBend,
                      horizontalDistort: Number(warpRaw?.horizontalDistort ?? 0),
                      verticalDistort: Number(warpRaw?.verticalDistort ?? 0),
                    },
                  });
                }}
              >
                {TEXT_WARP_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </label>

            <label className="prop-field">
              <span className="prop-label">
                <span>Büküm (Bend)</span>
                <span>{warpBend}%</span>
              </span>
              <input
                type="range"
                className="prop-range"
                min={-100}
                max={100}
                value={warpBend}
                onChange={(e) => {
                  const bend = Number(e.target.value);
                  updateData({
                    warpBend: bend,
                    warp: {
                      ...(warpRaw ?? {}),
                      preset: warpPreset,
                      bend,
                      horizontalDistort: Number(warpRaw?.horizontalDistort ?? 0),
                      verticalDistort: Number(warpRaw?.verticalDistort ?? 0),
                    },
                  });
                }}
              />
            </label>
          </>
        )}

        {isVectorOrShape && (
          <div className="prop-grid-2">
            <label className="prop-field">
              <span className="prop-label">Dolgu (Fill)</span>
              <div className="prop-color-row">
                <input
                  type="color"
                  className="prop-color-picker"
                  aria-label="Dolgu rengi"
                  value={fillColor}
                  onChange={(e) => updateData({ fillHex: e.target.value, fillColor: e.target.value })}
                />
                <input
                  type="text"
                  className="prop-input"
                  value={fillColor}
                  onChange={(e) => {
                    const clean = sanitizeLayerText(e.target.value);
                    updateData({ fillHex: clean, fillColor: clean });
                  }}
                />
              </div>
            </label>

            <label className="prop-field">
              <span className="prop-label">Kontur (Stroke)</span>
              <div className="prop-color-row">
                <input
                  type="color"
                  className="prop-color-picker"
                  aria-label="Kontur rengi"
                  value={strokeColor}
                  onChange={(e) =>
                    onUpdateLayer(selectedLayer.id, {
                      styles: {
                        ...selectedLayer.styles,
                        stroke: { color: e.target.value, width: strokeWidth },
                      },
                    })
                  }
                />
                <input
                  type="number"
                  className="prop-input"
                  min={0}
                  max={64}
                  aria-label="Kontur kalınlığı"
                  value={strokeWidth}
                  onChange={(e) =>
                    onUpdateLayer(selectedLayer.id, {
                      styles: {
                        ...selectedLayer.styles,
                        stroke: {
                          color: strokeColor,
                          width: Math.max(0, Number(e.target.value) || 0),
                        },
                      },
                    })
                  }
                />
              </div>
            </label>
          </div>
        )}

        <RelightControlsSection
          layerId={selectedLayer.id}
          relightState={(data.relight as Partial<RelightControlState> | undefined) ?? undefined}
          isAiProcessing={isAiRelighting}
          onChangeLiveRelight={(patch) => {
            const prev = (data.relight as Partial<RelightControlState> | undefined) ?? {};
            updateData({ relight: { ...prev, ...patch } });
          }}
          onTriggerAiRelight={() => {
            onTriggerAiRelight?.(selectedLayer.id);
          }}
        />
      </div>
    </section>
  );
}
