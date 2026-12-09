import { useRef, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, GripHorizontal, Minimize2 } from 'lucide-react';

export interface FloatingPanelGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DockablePanelSlotProps {
  panelId: string;
  title: string;
  badgeText?: string;
  isCollapsed: boolean;
  isDetached: boolean;
  floatingGeometry: FloatingPanelGeometry;
  dockFlexGrow?: number;
  onToggleCollapse: () => void;
  onToggleDetach: () => void;
  onUpdateFloatingGeometry: (next: FloatingPanelGeometry) => void;
  children: ReactNode;
}

export function DockablePanelSlot({
  panelId,
  title,
  badgeText,
  isCollapsed,
  isDetached,
  floatingGeometry,
  dockFlexGrow = 1,
  onToggleCollapse,
  onToggleDetach,
  onUpdateFloatingGeometry,
  children,
}: DockablePanelSlotProps) {
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const startFloatingDrag = (startX: number, startY: number) => {
    dragCleanupRef.current?.();
    const originX = floatingGeometry.x;
    const originY = floatingGeometry.y;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

    const handleMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const nextX = Math.max(12, Math.min(vw - 180, originX + dx));
      const nextY = Math.max(48, Math.min(vh - 80, originY + dy));
      onUpdateFloatingGeometry({
        ...floatingGeometry,
        x: nextX,
        y: nextY,
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      dragCleanupRef.current = null;
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    dragCleanupRef.current = handleUp;
  };

  const startFloatingResize = (startX: number, startY: number) => {
    dragCleanupRef.current?.();
    const originW = floatingGeometry.width;
    const originH = floatingGeometry.height;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

    const handleMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const nextW = Math.max(280, Math.min(vw - 40, originW + dx));
      const nextH = Math.max(200, Math.min(vh - 60, originH + dy));
      onUpdateFloatingGeometry({
        ...floatingGeometry,
        width: nextW,
        height: nextH,
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      dragCleanupRef.current = null;
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    dragCleanupRef.current = handleUp;
  };

  if (isDetached) {
    return (
      <div
        className="floating-studio-window"
        data-floating-panel={panelId}
        role="region"
        aria-label={`${title} Yüzer Pencere`}
        style={{
          left: floatingGeometry.x,
          top: floatingGeometry.y,
          width: floatingGeometry.width,
          height: isCollapsed ? 38 : floatingGeometry.height,
        }}
      >
        <div
          className="dock-slot-bar is-floating"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            e.preventDefault();
            startFloatingDrag(e.clientX, e.clientY);
          }}
        >
          <button
            type="button"
            className="dock-slot-toggle"
            aria-label={isCollapsed ? `${title} panelini genişlet` : `${title} panelini daralt`}
            onClick={onToggleCollapse}
          >
            {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            <GripHorizontal size={12} style={{ opacity: 0.65 }} />
            <span className="dock-slot-title">{title}</span>
            {badgeText && <span className="dock-slot-badge">{badgeText}</span>}
          </button>

          <button
            type="button"
            className="dock-slot-action"
            aria-label={`${title} panelini sağa sabitle`}
            title="Sağ Panele Geri Sabitle"
            onClick={onToggleDetach}
          >
            <Minimize2 size={12} />
            <span>Sabitle</span>
          </button>
        </div>

        {!isCollapsed && <div className="dock-slot-content">{children}</div>}

        {!isCollapsed && (
          <div
            className="floating-resize-corner"
            title="Pencere boyutunu sürükleyerek ayarlayın"
            aria-label={`${title} yüzer penceresini boyutlandır`}
            onPointerDown={(e) => {
              e.preventDefault();
              startFloatingResize(e.clientX, e.clientY);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className={`right-dock-slot ${isCollapsed ? 'is-collapsed' : ''}`}
      data-dock-panel={panelId}
      style={
        isCollapsed
          ? { flex: '0 0 auto' }
          : { flex: `${Math.max(0.12, dockFlexGrow)} 1 0%`, minHeight: 0 }
      }
    >
      <div className="dock-slot-bar">
        <button
          type="button"
          className="dock-slot-toggle"
          aria-label={isCollapsed ? `${title} panelini genişlet` : `${title} panelini daralt`}
          aria-expanded={!isCollapsed}
          onClick={onToggleCollapse}
        >
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <span className="dock-slot-title">{title}</span>
          {badgeText && <span className="dock-slot-badge">{badgeText}</span>}
        </button>

        <button
          type="button"
          className="dock-slot-action"
          aria-label={`${title} panelini ayır`}
          title="Bağımsız Yüzer Pencere Olarak Ayır"
          onClick={onToggleDetach}
        >
          <ExternalLink size={11} />
          <span>Ayır</span>
        </button>
      </div>

      {!isCollapsed && <div className="dock-slot-content">{children}</div>}
    </div>
  );
}
