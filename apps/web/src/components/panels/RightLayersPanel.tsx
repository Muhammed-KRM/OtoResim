import type { LayerNode, LayerType } from '@otoresim/shared-schema';
import { ChevronDown, ChevronUp, Eye, EyeOff, Layers, Plus, Trash2 } from 'lucide-react';

export type QuickLayerType = Extract<LayerType, 'text' | 'shape' | 'sketch_guide'>;

export interface RightLayersPanelProps {
  layers: readonly LayerNode[];
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility: (layerId: string) => void;
  onReorderLayer: (layerId: string, direction: 'up' | 'down') => void;
  onDeleteLayer: (layerId: string) => void;
  onAddLayer: (type: QuickLayerType) => void;
}

export function RightLayersPanel({
  layers,
  selectedLayerId,
  onSelectLayer,
  onToggleVisibility,
  onReorderLayer,
  onDeleteLayer,
  onAddLayer,
}: RightLayersPanelProps) {
  // Photoshop sırası: en üstteki katman (son index) listede ilk sırada gösterilir
  const displayLayers = [...layers].reverse();

  return (
    <section className="panel-section panel-section-layers" aria-label="Katmanlar Paneli">
      <div className="panel-header">
        <span>Katmanlar ({layers.length})</span>
        <Layers size={13} />
      </div>

      <div className="layers-quick-add" role="group" aria-label="Hızlı Katman Ekle">
        <button
          type="button"
          className="studio-btn layers-quick-btn"
          onClick={() => onAddLayer('text')}
        >
          <Plus size={12} />
          <span>Metin</span>
        </button>
        <button
          type="button"
          className="studio-btn layers-quick-btn"
          onClick={() => onAddLayer('shape')}
        >
          <Plus size={12} />
          <span>Şekil</span>
        </button>
        <button
          type="button"
          className="studio-btn layers-quick-btn"
          onClick={() => onAddLayer('sketch_guide')}
        >
          <Plus size={12} />
          <span>Çizim Rehberi</span>
        </button>
      </div>

      <div className="layers-list" role="list">
        {displayLayers.length === 0 ? (
          <div className="empty-state">Henüz katman yok. Yukarıdan yeni katman ekleyin.</div>
        ) : (
          displayLayers.map((layer, visualIndex) => {
            const isSelected = layer.id === selectedLayerId;
            const isTop = visualIndex === 0;
            const isBottom = visualIndex === displayLayers.length - 1;

            return (
              <div
                key={layer.id}
                role="listitem"
                title={layer.name}
                className={`layer-row ${isSelected ? 'is-selected' : ''}`}
                onClick={() => onSelectLayer(layer.id)}
              >
                <button
                  type="button"
                  className="layer-action-btn"
                  title={layer.visible ? 'Katmanı Gizle' : 'Katmanı Göster'}
                  aria-label={layer.visible ? `${layer.name} gizle` : `${layer.name} göster`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleVisibility(layer.id);
                  }}
                >
                  {layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>

                <span className="layer-row-title" title={layer.name}>
                  {layer.name}
                </span>
                <span className="layer-row-meta">{layer.type}</span>

                <button
                  type="button"
                  className="layer-action-btn"
                  title="Yukarı Taşı"
                  aria-label={`${layer.name} yukarı taşı`}
                  disabled={isTop}
                  onClick={(e) => {
                    e.stopPropagation();
                    onReorderLayer(layer.id, 'up');
                  }}
                >
                  <ChevronUp size={14} />
                </button>
                <button
                  type="button"
                  className="layer-action-btn"
                  title="Aşağı Taşı"
                  aria-label={`${layer.name} aşağı taşı`}
                  disabled={isBottom}
                  onClick={(e) => {
                    e.stopPropagation();
                    onReorderLayer(layer.id, 'down');
                  }}
                >
                  <ChevronDown size={14} />
                </button>
                <button
                  type="button"
                  className="layer-action-btn"
                  title="Katmanı Sil"
                  aria-label={`${layer.name} sil`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteLayer(layer.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
