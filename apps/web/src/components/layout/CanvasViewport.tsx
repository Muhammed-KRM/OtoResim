import type { PointerEventHandler, Ref, WheelEventHandler } from 'react';
import type { StudioToolId } from './LeftToolStrip.js';

export interface CanvasViewportProps {
  canvasRef?: Ref<HTMLCanvasElement>;
  width: number;
  height: number;
  zoom?: number;
  panX?: number;
  panY?: number;
  activeTool?: StudioToolId;
  onPointerDown?: PointerEventHandler<HTMLCanvasElement>;
  onPointerMove?: PointerEventHandler<HTMLCanvasElement>;
  onPointerUp?: PointerEventHandler<HTMLCanvasElement>;
  onPointerCancel?: PointerEventHandler<HTMLCanvasElement>;
  onWheel?: WheelEventHandler<HTMLCanvasElement>;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetView?: () => void;
}

const TOOL_CURSOR: Record<StudioToolId, string> = {
  move: 'default',
  brush: 'crosshair',
  pen: 'crosshair',
  text: 'text',
  shape: 'crosshair',
  sketch_guide: 'crosshair',
  hand: 'grab',
  zoom: 'zoom-in',
};

export function CanvasViewport({
  canvasRef,
  width,
  height,
  zoom = 1,
  panX = 0,
  panY = 0,
  activeTool = 'move',
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onWheel,
  onZoomIn,
  onZoomOut,
  onResetView,
}: CanvasViewportProps) {
  const zoomPercent = Math.round(zoom * 100);
  const cursor = TOOL_CURSOR[activeTool] ?? 'default';

  return (
    <main className="studio-viewport" aria-label="Tuval Çalışma Alanı">
      <div className="canvas-stage">
        <div
          className="canvas-frame"
          style={{
            transform: `translate3d(${panX}px, ${panY}px, 0) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            className="canvas-element"
            style={{ cursor }}
            aria-label="OtoResim Tuvali"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onWheel={onWheel}
          />
        </div>
      </div>

      <footer className="canvas-status-bar">
        <span>
          Tuval: {width} × {height} px · Araç: {activeTool}
        </span>

        <div className="header-group">
          <span>
            Pan: {Math.round(panX)}, {Math.round(panY)}
          </span>
          <span>·</span>
          <span>Zoom: {zoomPercent}%</span>
          {onZoomOut && (
            <button
              type="button"
              className="layer-action-btn"
              aria-label="Uzaklaştır"
              onClick={onZoomOut}
            >
              -
            </button>
          )}
          {onResetView && (
            <button
              type="button"
              className="layer-action-btn"
              aria-label="Görünümü Sıfırla"
              onClick={onResetView}
            >
              1:1
            </button>
          )}
          {onZoomIn && (
            <button
              type="button"
              className="layer-action-btn"
              aria-label="Yakınlaştır"
              onClick={onZoomIn}
            >
              +
            </button>
          )}
        </div>
      </footer>
    </main>
  );
}
