import type { ReactNode } from 'react';
import {
  Brush,
  Hand,
  MousePointer2,
  PenTool,
  Sparkles,
  Square,
  Type,
  ZoomIn,
} from 'lucide-react';

export type StudioToolId =
  | 'move'
  | 'brush'
  | 'pen'
  | 'text'
  | 'shape'
  | 'sketch_guide'
  | 'hand'
  | 'zoom';

export interface StudioToolDefinition {
  id: StudioToolId;
  label: string;
  shortcut: string;
  icon: ReactNode;
}

export interface SketchGuideColorOption {
  hex: string;
  label: string;
  semanticRole: string;
}

export const SKETCH_GUIDE_PALETTE: readonly SketchGuideColorOption[] = [
  { hex: '#FF0000', label: 'Kırmızı — Ana Nesne / Odak', semanticRole: 'object_focus' },
  { hex: '#0066FF', label: 'Mavi — Poz / Uzuv / Arka Plan', semanticRole: 'pose_limb' },
  { hex: '#00C853', label: 'Yeşil — Aksesuar / Doğa', semanticRole: 'accessory' },
  { hex: '#FFD600', label: 'Sarı — Işık Yönü', semanticRole: 'light_direction' },
  { hex: '#9C27B0', label: 'Mor — Efekt / Atmosfer', semanticRole: 'atmosphere' },
] as const;

const STUDIO_TOOLS: readonly StudioToolDefinition[] = [
  { id: 'move', label: 'Taşı', shortcut: 'V', icon: <MousePointer2 size={18} /> },
  { id: 'brush', label: 'Fırça', shortcut: 'B', icon: <Brush size={18} /> },
  { id: 'pen', label: 'Kalem (Bezier)', shortcut: 'P', icon: <PenTool size={18} /> },
  { id: 'text', label: 'Metin', shortcut: 'T', icon: <Type size={18} /> },
  { id: 'shape', label: 'Şekil', shortcut: 'U', icon: <Square size={18} /> },
  { id: 'sketch_guide', label: 'Renkli Çizim Rehberi', shortcut: 'G', icon: <Sparkles size={18} /> },
  { id: 'hand', label: 'El (Kaydır)', shortcut: 'H', icon: <Hand size={18} /> },
  { id: 'zoom', label: 'Yakınlaştır', shortcut: 'Z', icon: <ZoomIn size={18} /> },
];

export interface LeftToolStripProps {
  activeTool: StudioToolId;
  onSelectTool: (tool: StudioToolId) => void;
  activeSketchColor?: string;
  onSelectSketchColor?: (hex: string) => void;
}

export function LeftToolStrip({
  activeTool,
  onSelectTool,
  activeSketchColor = SKETCH_GUIDE_PALETTE[0].hex,
  onSelectSketchColor,
}: LeftToolStripProps) {
  return (
    <aside className="studio-tool-strip" aria-label="Araç Şeridi">
      {STUDIO_TOOLS.map((tool) => {
        const isActive = activeTool === tool.id;
        return (
          <button
            key={tool.id}
            type="button"
            className={`tool-btn ${isActive ? 'is-active' : ''}`}
            title={`${tool.label} (${tool.shortcut})`}
            aria-label={`${tool.label} (${tool.shortcut})`}
            aria-pressed={isActive}
            onClick={() => onSelectTool(tool.id)}
          >
            {tool.icon}
            <span className="tool-shortcut">{tool.shortcut}</span>
          </button>
        );
      })}

      {activeTool === 'sketch_guide' && (
        <div
          className="sketch-palette-popover"
          role="group"
          aria-label="Anlamsal Rehber Renk Paleti"
        >
          {SKETCH_GUIDE_PALETTE.map((swatch) => {
            const isSelected = activeSketchColor.toUpperCase() === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.hex}
                type="button"
                className={`sketch-swatch ${isSelected ? 'is-selected' : ''}`}
                style={{ backgroundColor: swatch.hex }}
                title={swatch.label}
                aria-label={swatch.label}
                aria-pressed={isSelected}
                onClick={() => onSelectSketchColor?.(swatch.hex)}
              />
            );
          })}
        </div>
      )}
    </aside>
  );
}
