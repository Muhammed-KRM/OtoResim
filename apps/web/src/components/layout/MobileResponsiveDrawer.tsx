import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Brush,
  ChevronDown,
  ChevronUp,
  Cpu,
  MousePointer2,
  Send,
  Sparkles,
  Type,
} from 'lucide-react';
import { SKETCH_GUIDE_PALETTE, type StudioToolId } from './LeftToolStrip.js';

export const MOBILE_BREAKPOINT_PX = 768;

export const MOBILE_CUTOUT_FALLBACK_LABEL =
  "Mobil/Düşük RAM Modu: Dekupe PC Backend'e Yönlendirilir";

export interface MobileTouchToolItem {
  id: StudioToolId;
  label: string;
  icon: ReactNode;
}

const MOBILE_TOUCH_TOOLS: readonly MobileTouchToolItem[] = [
  { id: 'move', label: 'Taşı', icon: <MousePointer2 size={18} /> },
  { id: 'brush', label: 'Fırça', icon: <Brush size={18} /> },
  { id: 'text', label: 'Metin', icon: <Type size={18} /> },
  { id: 'sketch_guide', label: 'Renk Eskizi', icon: <Sparkles size={18} /> },
];

export interface MobileResponsiveDrawerProps {
  activeTool: StudioToolId;
  onSelectTool: (tool: StudioToolId) => void;
  onSendPrompt: (prompt: string) => void;
  isLoading?: boolean;
  lowMemoryFallback?: boolean;
  viewportWidth?: number;
  forceVisible?: boolean;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onToggleExpanded?: (nextExpanded: boolean) => void;
  activeSketchColor?: string;
  onSelectSketchColor?: (hex: string) => void;
  placeholder?: string;
  statusText?: string;
  drawerContent?: ReactNode;
  onRequestBackendCutout?: () => void;
}

function readBrowserViewportWidth(): number {
  if (typeof window === 'undefined') {
    return 390;
  }
  return window.innerWidth;
}

function detectLowDeviceMemory(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 && nav.deviceMemory <= 4;
}

const MOBILE_DRAWER_SCOPED_CSS = `
.mobile-drawer-shell {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 45;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 100vw;
  overflow-x: hidden;
  box-sizing: border-box;
  background: var(--studio-bg-surface, #151821);
  border-top: 1px solid var(--studio-border-strong, #32394c);
  box-shadow: 0 -10px 32px rgba(0, 0, 0, 0.55);
  color: var(--studio-text-primary, #f3f4f6);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
@media (min-width: 768px) {
  .mobile-drawer-shell:not([data-force-visible="true"]) {
    display: none;
  }
}
`;

export function MobileResponsiveDrawer({
  activeTool,
  onSelectTool,
  onSendPrompt,
  isLoading = false,
  lowMemoryFallback = false,
  viewportWidth,
  forceVisible = false,
  defaultExpanded = false,
  expanded,
  onToggleExpanded,
  activeSketchColor = SKETCH_GUIDE_PALETTE[0].hex,
  onSelectSketchColor,
  placeholder = "AI Yönetmen'e komut yazın...",
  statusText,
  drawerContent,
  onRequestBackendCutout,
}: MobileResponsiveDrawerProps) {
  const [measuredWidth, setMeasuredWidth] = useState<number>(() =>
    viewportWidth ?? readBrowserViewportWidth()
  );
  const [internalExpanded, setInternalExpanded] = useState<boolean>(defaultExpanded);
  const [promptValue, setPromptValue] = useState<string>('');

  useEffect(() => {
    if (typeof viewportWidth === 'number') {
      setMeasuredWidth(viewportWidth);
      return;
    }
    if (typeof window === 'undefined') {
      return;
    }
    const handleResize = () => setMeasuredWidth(window.innerWidth);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [viewportWidth]);

  const effectiveWidth = typeof viewportWidth === 'number' ? viewportWidth : measuredWidth;
  const isNarrowViewport = effectiveWidth < MOBILE_BREAKPOINT_PX;
  const showLowMemoryBadge =
    lowMemoryFallback || isNarrowViewport || detectLowDeviceMemory();

  const isExpanded = typeof expanded === 'boolean' ? expanded : internalExpanded;

  // Açıkça geniş ekran viewportWidth prop'u verildiğinde ve forceVisible kapalıysa gizle
  if (typeof viewportWidth === 'number' && !isNarrowViewport && !forceVisible) {
    return null;
  }

  const handleToggleDrawer = () => {
    const next = !isExpanded;
    if (typeof expanded !== 'boolean') {
      setInternalExpanded(next);
    }
    onToggleExpanded?.(next);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = promptValue.trim();
    if (!trimmed || isLoading) {
      return;
    }
    onSendPrompt(trimmed);
    setPromptValue('');
  };

  return (
    <section
      className="mobile-drawer-shell"
      data-force-visible={forceVisible ? 'true' : 'false'}
      data-viewport-narrow={isNarrowViewport ? 'true' : 'false'}
      data-expanded={isExpanded ? 'true' : 'false'}
      aria-label="Mobil Tasarım Çekmecesi"
      style={{
        maxWidth: '100vw',
        width: '100%',
        overflowX: 'hidden',
        boxSizing: 'border-box',
      }}
    >
      <style>{MOBILE_DRAWER_SCOPED_CSS}</style>

      {showLowMemoryBadge && (
        <div
          role="status"
          data-testid="mobile-cutout-fallback-badge"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            padding: '6px 10px',
            background: 'rgba(245, 158, 11, 0.12)',
            borderBottom: '1px solid rgba(245, 158, 11, 0.3)',
            color: 'var(--studio-status-warn, #f59e0b)',
            fontSize: '11px',
            fontWeight: 600,
            maxWidth: '100%',
            overflowX: 'hidden',
            boxSizing: 'border-box',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            <Cpu size={14} style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {MOBILE_CUTOUT_FALLBACK_LABEL}
            </span>
          </span>
          {onRequestBackendCutout && (
            <button
              type="button"
              onClick={onRequestBackendCutout}
              style={{
                flexShrink: 0,
                padding: '3px 8px',
                borderRadius: '999px',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                background: 'rgba(245, 158, 11, 0.16)',
                color: '#fcd34d',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              PC Dekupe
            </button>
          )}
        </div>
      )}

      {/* Genişletilebilir Çekmece Gövdesi */}
      {isExpanded && (
        <div
          data-testid="mobile-drawer-expanded-panel"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            padding: '10px',
            maxHeight: '42vh',
            overflowY: 'auto',
            overflowX: 'hidden',
            background: 'var(--studio-bg-obsidian, #0e1015)',
            borderBottom: '1px solid var(--studio-border-subtle, #242938)',
            boxSizing: 'border-box',
          }}
        >
          {activeTool === 'sketch_guide' && (
            <div
              role="group"
              aria-label="Renk Eskizi Anlamsal Paleti"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                padding: '6px 8px',
                borderRadius: '8px',
                background: 'var(--studio-bg-surface, #151821)',
                border: '1px solid var(--studio-border-subtle, #242938)',
              }}
            >
              <span style={{ fontSize: '11px', color: 'var(--studio-text-secondary, #9ca3af)' }}>
                Eskiz Rengi
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {SKETCH_GUIDE_PALETTE.map((swatch) => {
                  const isSelected =
                    activeSketchColor.toUpperCase() === swatch.hex.toUpperCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.label}
                      aria-label={swatch.label}
                      aria-pressed={isSelected}
                      onClick={() => onSelectSketchColor?.(swatch.hex)}
                      style={{
                        width: '26px',
                        height: '26px',
                        borderRadius: '999px',
                        backgroundColor: swatch.hex,
                        border: isSelected ? '2px solid #ffffff' : '2px solid transparent',
                        boxShadow: isSelected
                          ? '0 0 0 2px var(--studio-accent-blue, #3b82f6)'
                          : 'none',
                        padding: 0,
                        cursor: 'pointer',
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {statusText && (
            <div
              style={{
                fontSize: '11px',
                color: 'var(--studio-text-secondary, #9ca3af)',
                padding: '4px 6px',
                borderRadius: '6px',
                background: 'var(--studio-bg-surface, #151821)',
              }}
            >
              {statusText}
            </div>
          )}

          {drawerContent ?? (
            <div
              style={{
                fontSize: '12px',
                color: 'var(--studio-text-secondary, #9ca3af)',
                lineHeight: 1.45,
              }}
            >
              Dokunmatik araç şeridinden aracı seçebilir veya aşağıdaki{' '}
              <strong style={{ color: 'var(--studio-text-primary, #f3f4f6)' }}>
                AI Yönetmen
              </strong>{' '}
              çubuğundan hızlı düzenleme komutu gönderebilirsiniz.
            </div>
          )}
        </div>
      )}

      {/* Dokunmatik Araç Şeridi */}
      <div
        role="toolbar"
        aria-label="Dokunmatik Araç Şeridi"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: '6px',
          padding: '8px 10px 6px',
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
          borderBottom: '1px solid var(--studio-border-subtle, #242938)',
        }}
      >
        {MOBILE_TOUCH_TOOLS.map((tool) => {
          const isActive = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelectTool(tool.id)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                minHeight: '44px',
                minWidth: 0,
                padding: '6px 4px',
                borderRadius: '8px',
                border: isActive
                  ? '1px solid var(--studio-accent-blue, #3b82f6)'
                  : '1px solid var(--studio-border-subtle, #242938)',
                background: isActive
                  ? 'linear-gradient(135deg, rgba(59, 130, 246, 0.25), rgba(99, 102, 241, 0.25))'
                  : 'var(--studio-bg-elevated, #1c202b)',
                color: isActive ? '#ffffff' : 'var(--studio-text-secondary, #9ca3af)',
                fontSize: '11px',
                fontWeight: isActive ? 600 : 500,
                cursor: 'pointer',
                touchAction: 'manipulation',
                overflow: 'hidden',
              }}
            >
              {tool.icon}
              <span
                style={{
                  maxWidth: '100%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {tool.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Alt Yapışkan AI Yönetmen Hızlı Çubuğu */}
      <form
        onSubmit={handleSubmit}
        aria-label="AI Yönetmen Hızlı Çubuğu"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '8px 10px',
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
          background: 'var(--studio-bg-surface, #151821)',
        }}
      >
        <button
          type="button"
          onClick={handleToggleDrawer}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? 'Çekmeceyi Daralt' : 'Çekmeceyi Genişlet'}
          title={isExpanded ? 'Çekmeceyi Daralt' : 'Çekmeceyi Genişlet'}
          style={{
            flexShrink: 0,
            width: '36px',
            height: '36px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '8px',
            border: '1px solid var(--studio-border-subtle, #242938)',
            background: 'var(--studio-bg-elevated, #1c202b)',
            color: 'var(--studio-text-primary, #f3f4f6)',
            cursor: 'pointer',
            touchAction: 'manipulation',
          }}
        >
          {isExpanded ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
        </button>

        <div
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}
        >
          <span
            style={{
              fontSize: '10px',
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              color: 'var(--studio-accent-blue, #3b82f6)',
            }}
          >
            AI Yönetmen
          </span>
          <input
            type="text"
            value={promptValue}
            onChange={(event) => setPromptValue(event.target.value)}
            placeholder={placeholder}
            aria-label="AI Yönetmen komutu"
            disabled={isLoading}
            style={{
              width: '100%',
              minWidth: 0,
              height: '32px',
              padding: '0 10px',
              borderRadius: '6px',
              border: '1px solid var(--studio-border-subtle, #242938)',
              background: 'var(--studio-bg-input, #0b0d12)',
              color: 'var(--studio-text-primary, #f3f4f6)',
              fontSize: '13px',
              boxSizing: 'border-box',
            }}
          />
        </div>

        <button
          type="submit"
          disabled={isLoading || promptValue.trim().length === 0}
          aria-label="Gönder"
          style={{
            flexShrink: 0,
            height: '36px',
            padding: '0 12px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '5px',
            borderRadius: '8px',
            border: 'none',
            background:
              'linear-gradient(135deg, var(--studio-accent-blue, #3b82f6), var(--studio-accent-indigo, #6366f1))',
            color: '#ffffff',
            fontSize: '12px',
            fontWeight: 600,
            cursor: isLoading || promptValue.trim().length === 0 ? 'not-allowed' : 'pointer',
            opacity: isLoading || promptValue.trim().length === 0 ? 0.45 : 1,
            touchAction: 'manipulation',
          }}
        >
          <Send size={14} />
          <span>Gönder</span>
        </button>
      </form>
    </section>
  );
}
