import type { ReactNode } from 'react';
import {
  BoxSelect,
  Brush,
  Crop,
  Eraser,
  Hand,
  MessageSquarePlus,
  MousePointer2,
  PenTool,
  Pipette,
  Sparkles,
  Spline,
  Square,
  Type,
  Wand2,
  ZoomIn,
} from 'lucide-react';
import type { ToolId } from '../../engine/tools/ToolManager.js';

/** Backward-compatible 8-tool subset referenced by CanvasViewport & MobileResponsiveDrawer. */
export type StudioToolId =
  | 'move'
  | 'brush'
  | 'pen'
  | 'text'
  | 'shape'
  | 'sketch_guide'
  | 'hand'
  | 'zoom';

export type ExpandedStudioToolId = ToolId;
export type ShapeBooleanOp = 'unite' | 'subtract' | 'intersect' | 'exclude';

export interface StudioToolDefinition {
  id: ToolId;
  label: string;
  shortcut: string;
  icon: ReactNode;
}

export interface SketchGuideColorOption {
  hex: string;
  label: string;
  semanticRole: string;
}

export interface ShapeBooleanOpOption {
  op: ShapeBooleanOp;
  label: string;
  shortLabel: string;
}

export const SKETCH_GUIDE_PALETTE: readonly SketchGuideColorOption[] = [
  { hex: '#FF0000', label: 'Kırmızı — Ana Nesne / Odak', semanticRole: 'object_focus' },
  { hex: '#0066FF', label: 'Mavi — Poz / Uzuv / Arka Plan', semanticRole: 'pose_limb' },
  { hex: '#00C853', label: 'Yeşil — Aksesuar / Doğa', semanticRole: 'accessory' },
  { hex: '#FFD600', label: 'Sarı — Işık Yönü', semanticRole: 'light_direction' },
  { hex: '#9C27B0', label: 'Mor — Efekt / Atmosfer', semanticRole: 'atmosphere' },
] as const;

export const SHAPE_BOOLEAN_OPS: readonly ShapeBooleanOpOption[] = [
  { op: 'unite', label: 'Birleştir (Unite)', shortLabel: '∪' },
  { op: 'subtract', label: 'Çıkar (Subtract)', shortLabel: '−' },
  { op: 'intersect', label: 'Kesiştir (Intersect)', shortLabel: '∩' },
  { op: 'exclude', label: 'Hariç Tut (Exclude)', shortLabel: '⊕' },
] as const;

export const STUDIO_TOOLS: readonly StudioToolDefinition[] = [
  { id: 'move', label: 'Taşı', shortcut: 'V', icon: <MousePointer2 size={18} /> },
  { id: 'marquee', label: 'Dikdörtgen Seçim', shortcut: 'M', icon: <BoxSelect size={18} /> },
  { id: 'smart_cutout', label: 'Akıllı Dekupe', shortcut: 'W', icon: <Wand2 size={18} /> },
  { id: 'pen', label: 'Kalem (Bezier)', shortcut: 'P', icon: <PenTool size={18} /> },
  { id: 'node_bend', label: 'Düğüm Bük (Bezier)', shortcut: 'A', icon: <Spline size={18} /> },
  { id: 'brush', label: 'Fırça', shortcut: 'B', icon: <Brush size={18} /> },
  { id: 'sketch_guide', label: 'Renkli Çizim Rehberi', shortcut: 'K', icon: <Sparkles size={18} /> },
  { id: 'eraser', label: 'Silgi', shortcut: 'E', icon: <Eraser size={18} /> },
  { id: 'text', label: 'Metin', shortcut: 'T', icon: <Type size={18} /> },
  { id: 'shape', label: 'Şekil', shortcut: 'U', icon: <Square size={18} /> },
  { id: 'region_ask', label: 'Bölge Seç / Sor', shortcut: 'Q', icon: <MessageSquarePlus size={18} /> },
  { id: 'crop', label: 'Kırp', shortcut: 'C', icon: <Crop size={18} /> },
  { id: 'eyedropper', label: 'Damlalık', shortcut: 'I', icon: <Pipette size={18} /> },
  { id: 'hand', label: 'El (Kaydır)', shortcut: 'H', icon: <Hand size={18} /> },
  { id: 'zoom', label: 'Yakınlaştır', shortcut: 'Z', icon: <ZoomIn size={18} /> },
];

export interface LeftToolStripProps {
  activeTool: ToolId | StudioToolId;
  onSelectTool: (tool: ToolId) => void;
  activeSketchColor?: string;
  onSelectSketchColor?: (hex: string) => void;
  onBooleanOp?: (op: ShapeBooleanOp) => void;
}

export function LeftToolStrip({
  activeTool,
  onSelectTool,
  activeSketchColor = SKETCH_GUIDE_PALETTE[0].hex,
  onSelectSketchColor,
  onBooleanOp,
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

      {activeTool === 'shape' && (
        <div
          className="sketch-palette-popover"
          role="group"
          aria-label="Boolean Şekil İşlemleri"
        >
          {SHAPE_BOOLEAN_OPS.map((item) => (
            <button
              key={item.op}
              type="button"
              className="tool-btn"
              style={{ width: 34, height: 28, fontSize: 13 }}
              title={item.label}
              aria-label={item.label}
              onClick={() => onBooleanOp?.(item.op)}
            >
              <span>{item.shortLabel}</span>
            </button>
          ))}
        </div>
      )}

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
