import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Bot, RefreshCw, Server, X } from 'lucide-react';
import {
  apiClient,
  type HealthResponse,
  type ModelsResponse,
  type RecentLogsResponse,
} from '../../services/apiClient.js';

type DiagnosticsTab = 'overview' | 'backend' | 'llm' | 'client';

export interface DevDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function DevDiagnosticsModal({ isOpen, onClose }: DevDiagnosticsModalProps) {
  const [activeTab, setActiveTab] = useState<DiagnosticsTab>('overview');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [models, setModels] = useState<ModelsResponse | null>(null);
  const [logs, setLogs] = useState<RecentLogsResponse | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [healthData, modelsData, logsData] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getModels(),
        apiClient.getRecentLogs(50),
      ]);
      setHealth(healthData);
      setModels(modelsData);
      setLogs(logsData);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Teşhis verileri alınamadı.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadDiagnostics();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loadDiagnostics, onClose]);

  if (!isOpen) return null;

  const clientErrors = (logs?.errorLogs ?? []).filter(
    (item) => item.source === 'frontend' || item.source === 'client',
  );
  const llmTraces = (logs?.functionTraces ?? []).filter(
    (item) =>
      item.module.toLowerCase().includes('proxy') ||
      item.module.toLowerCase().includes('provider') ||
      item.functionName.toLowerCase().includes('model'),
  );

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Geliştirici Teşhis ve Canlı Log Konsolu"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="header-group">
            <Activity size={16} />
            <strong>Geliştirici Teşhis Konsolu</strong>
          </div>

          <div className="header-group">
            <button
              type="button"
              className="studio-btn"
              disabled={loading}
              onClick={() => void loadDiagnostics()}
            >
              <RefreshCw size={13} />
              <span>{loading ? 'Yenileniyor...' : 'Yenile'}</span>
            </button>
            <button
              type="button"
              className="studio-btn studio-btn-icon"
              aria-label="Kapat"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            className={`header-mode-btn ${activeTab === 'overview' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            Sağlık & Modeller
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'backend'}
            className={`header-mode-btn ${activeTab === 'backend' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('backend')}
          >
            Backend Logları
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'llm'}
            className={`header-mode-btn ${activeTab === 'llm' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('llm')}
          >
            LLM & Proxy
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'client'}
            className={`header-mode-btn ${activeTab === 'client' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('client')}
          >
            İstemci Hataları
          </button>
        </div>

        <div className="modal-body">
          {errorMessage && (
            <div className="diag-log-item" style={{ borderColor: '#ef4444', color: '#fca5a5' }}>
              {errorMessage}
            </div>
          )}

          {activeTab === 'overview' && (
            <>
              <div className="diag-cards">
                <div className="diag-card">
                  <div className="prop-label">
                    <span>API / Veritabanı</span>
                    <Server size={13} />
                  </div>
                  <strong>{health ? `${health.status} (${health.database})` : 'Bekleniyor'}</strong>
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
                    DB: {health?.dbConnected ? 'Bağlı' : 'Kapalı'}
                  </div>
                </div>

                <div className="diag-card">
                  <div className="prop-label">
                    <span>Antigravity Proxy</span>
                    <Bot size={13} />
                  </div>
                  <strong>{health?.proxyReachable ? 'Erişilebilir' : 'Çevrimdışı'}</strong>
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
                    Açık Model: {models?.availableModels.length ?? 0}
                  </div>
                </div>

                <div className="diag-card">
                  <div className="prop-label">
                    <span>Kayıtlı Hatalar</span>
                    <AlertTriangle size={13} />
                  </div>
                  <strong>{logs?.errorLogs.length ?? 0}</strong>
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
                    Trace: {logs?.functionTraces.length ?? 0}
                  </div>
                </div>
              </div>

              {models && (
                <div className="diag-card">
                  <div className="prop-label" style={{ marginBottom: 6 }}>
                    <span>Aktif Model Rolleri</span>
                  </div>
                  <div className="diag-log-list">
                    {Object.entries(models.roles).map(([role, modelName]) => (
                      <div key={role} className="diag-log-item">
                        <strong>{role}</strong> → {modelName}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'backend' && (
            <div className="diag-log-list">
              {(logs?.systemLogs ?? []).length === 0 &&
              (logs?.functionTraces ?? []).length === 0 ? (
                <div className="empty-state">Henüz backend logu yok.</div>
              ) : (
                <>
                  {logs?.systemLogs.map((entry) => (
                    <div key={entry.id} className="diag-log-item">
                      [{entry.level}] {entry.eventCode} ({entry.correlationId}): {entry.message}
                    </div>
                  ))}
                  {logs?.functionTraces.map((trace) => (
                    <div key={trace.id} className="diag-log-item">
                      [{trace.status}] {trace.module}.{trace.functionName} ·{' '}
                      {trace.durationMs.toFixed(2)} ms ({trace.correlationId})
                    </div>
                  ))}
                </>
              )}
            </div>
          )}

          {activeTab === 'llm' && (
            <div className="diag-log-list">
              {models && (
                <div className="diag-log-item">
                  Proxy Erişim: {models.proxyReachable ? 'OK' : 'OFFLINE'} · Modeller:{' '}
                  {models.availableModels.join(', ') || 'yok'}
                </div>
              )}
              {llmTraces.length === 0 ? (
                <div className="empty-state">Henüz LLM/Proxy trace kaydı yok.</div>
              ) : (
                llmTraces.map((trace) => (
                  <div key={trace.id} className="diag-log-item">
                    [{trace.status}] {trace.functionName} · {trace.durationMs.toFixed(2)} ms
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'client' && (
            <div className="diag-log-list">
              {(clientErrors.length > 0 ? clientErrors : logs?.errorLogs ?? []).length === 0 ? (
                <div className="empty-state">Kayıtlı istemci veya sistem hatası bulunmuyor.</div>
              ) : (
                (clientErrors.length > 0 ? clientErrors : logs?.errorLogs ?? []).map((err) => (
                  <div key={err.id} className="diag-log-item">
                    <div>
                      <strong>
                        [{err.source}] {err.errorType}
                      </strong>{' '}
                      ({err.correlationId})
                    </div>
                    <div>{err.message}</div>
                    {err.recoveryAction && (
                      <div style={{ color: '#9ca3af' }}>Öneri: {err.recoveryAction}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
