import { useEffect, useState } from 'react';
import { WORKSPACE_MODES, createEmptySceneDocument, type WorkspaceMode } from '@otoresim/shared-schema';
import { APP_CONFIG } from './config/env.js';

interface HealthStatus {
  status: string;
  database: string;
  proxyReachable?: boolean;
}

export function App() {
  const [activeMode, setActiveMode] = useState<WorkspaceMode>('free');
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const scene = createEmptySceneDocument('faz0-preview', 'Yeni Proje', activeMode);

  useEffect(() => {
    let cancelled = false;
    fetch(`${APP_CONFIG.apiBaseUrl}/health`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthStatus | null) => {
        if (!cancelled && data) setHealth(data);
      })
      .catch(() => {
        if (!cancelled) setHealth({ status: 'offline', database: 'unknown' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: '#111318', color: '#E5E7EB', padding: '16px' }}>
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: '#181B22',
          border: '1px solid #272C38',
          borderRadius: '8px',
          padding: '10px 16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <strong style={{ color: '#FFFFFF', fontSize: '16px' }}>{APP_CONFIG.appName}</strong>
          <span style={{ fontSize: '12px', color: '#9CA3AF' }}>{APP_CONFIG.phase} Hazır</span>
        </div>

        <nav style={{ display: 'flex', gap: '8px' }} aria-label="Çalışma Modları">
          {WORKSPACE_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setActiveMode(mode.id)}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                border: '1px solid #272C38',
                background: activeMode === mode.id ? '#2563EB' : '#111318',
                color: '#FFFFFF',
                cursor: 'pointer',
                fontSize: '13px',
              }}
            >
              {mode.title}
            </button>
          ))}
        </nav>

        <div style={{ fontSize: '12px', color: health?.status === 'ok' ? '#34D399' : '#FBBF24' }}>
          API: {health ? health.status : 'kontrol ediliyor'}
        </div>
      </header>

      <main
        style={{
          marginTop: '16px',
          background: '#181B22',
          border: '1px solid #272C38',
          borderRadius: '8px',
          padding: '24px',
        }}
      >
        <h1 style={{ margin: '0 0 8px 0', fontSize: '18px' }}>
          Aktif Tuval: {scene.name} ({scene.width}×{scene.height})
        </h1>
        <p style={{ margin: 0, color: '#9CA3AF', fontSize: '14px' }}>
          Mod: <code>{scene.mode}</code> — Faz 1 ile CanvasKit (Skia WASM) tuval motoru bağlanacak.
        </p>
      </main>
    </div>
  );
}
