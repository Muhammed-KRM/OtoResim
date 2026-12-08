import { useRef, type ChangeEvent } from 'react';
import { WORKSPACE_MODES, type WorkspaceMode } from '@otoresim/shared-schema';
import { Activity, Cpu, Download, FileUp, Layers, Loader2, Redo2, Save, Undo2 } from 'lucide-react';

export interface TopHeaderBarProps {
  projectName: string;
  onProjectNameChange?: (name: string) => void;
  mode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  dirty?: boolean;
  saving?: boolean;
  onSave?: () => void;
  zoom?: number;
  onResetZoom?: () => void;
  renderMs?: number;
  renderBackend?: string;
  apiHealthy?: boolean;
  onOpenDiagnostics?: () => void;
  onOpenDecompose?: () => void;
  onExportPsd?: () => void;
  onImportPsdFile?: (file: File) => void;
}

export function TopHeaderBar({
  projectName,
  onProjectNameChange,
  mode,
  onModeChange,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  dirty = false,
  saving = false,
  onSave,
  zoom = 1,
  onResetZoom,
  renderMs = 0,
  renderBackend = 'Skia WASM',
  apiHealthy = true,
  onOpenDiagnostics,
  onOpenDecompose,
  onExportPsd,
  onImportPsdFile,
}: TopHeaderBarProps) {
  const zoomPercent = Math.round(zoom * 100);
  const psdInputRef = useRef<HTMLInputElement | null>(null);

  const handlePsdFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onImportPsdFile) {
      onImportPsdFile(file);
    }
    event.target.value = '';
  };

  return (
    <header className="studio-header">
      <div className="header-group">
        <div className="header-brand">
          <span className="header-brand-dot" aria-hidden="true" />
          <span>OtoResim</span>
        </div>

        <input
          type="text"
          className="header-project-input"
          aria-label="Proje adı"
          value={projectName}
          readOnly={!onProjectNameChange}
          onChange={(e) => onProjectNameChange?.(e.target.value)}
        />

        <div className="header-group" role="group" aria-label="Geçmiş kontrolleri">
          <button
            type="button"
            className="studio-btn studio-btn-icon"
            title="Geri Al (Ctrl+Z)"
            aria-label="Geri Al"
            disabled={!canUndo || !onUndo}
            onClick={onUndo}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="studio-btn studio-btn-icon"
            title="İleri Al (Ctrl+Y)"
            aria-label="İleri Al"
            disabled={!canRedo || !onRedo}
            onClick={onRedo}
          >
            <Redo2 size={15} />
          </button>
        </div>
      </div>

      <nav className="header-mode-tabs" aria-label="Çalışma Modları">
        {WORKSPACE_MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.description}
            className={`header-mode-btn ${mode === item.id ? 'is-active' : ''}`}
            onClick={() => onModeChange(item.id)}
          >
            {item.title}
          </button>
        ))}
      </nav>

      <div className="header-group">
        <button
          type="button"
          className="studio-btn"
          title="Yakınlaştırmayı %100 yap"
          onClick={onResetZoom}
        >
          {zoomPercent}%
        </button>

        <span
          className={`studio-badge ${apiHealthy ? 'is-ok' : 'is-warn'}`}
          title="Aktif render motoru ve kare süresi"
        >
          <Cpu size={12} />
          <span>{renderBackend}</span>
          <span>{renderMs.toFixed(1)} ms</span>
        </span>

        {dirty && <span className="studio-badge is-dirty">Kaydedilmedi</span>}

        <button
          type="button"
          className="studio-btn studio-btn-primary"
          disabled={saving || !onSave}
          onClick={onSave}
        >
          {saving ? <Loader2 size={14} /> : <Save size={14} />}
          <span>{saving ? 'Kaydediliyor...' : 'Kaydet'}</span>
        </button>

        {onOpenDecompose && (
          <button
            type="button"
            className="studio-btn"
            title="Fotoğrafı akıllı katmanlara ayır (Extract-Erase-Complete)"
            onClick={onOpenDecompose}
          >
            <Layers size={14} />
            <span>Katmanlara Ayır</span>
          </button>
        )}

        {onImportPsdFile && (
          <>
            <input
              ref={psdInputRef}
              type="file"
              accept=".psd,image/vnd.adobe.photoshop"
              style={{ display: 'none' }}
              aria-label="PSD dosyası seç"
              onChange={handlePsdFileChange}
            />
            <button
              type="button"
              className="studio-btn"
              title="Adobe .PSD dosyası aç"
              onClick={() => psdInputRef.current?.click()}
            >
              <FileUp size={14} />
              <span>.PSD Aç</span>
            </button>
          </>
        )}

        {onExportPsd && (
          <button
            type="button"
            className="studio-btn"
            title="Çok katmanlı .PSD olarak dışa aktar"
            onClick={onExportPsd}
          >
            <Download size={14} />
            <span>.PSD İndir</span>
          </button>
        )}

        <button
          type="button"
          className="studio-btn"
          title="Geliştirici Teşhis ve Log Konsolu"
          aria-label="Dev Diagnostics"
          onClick={onOpenDiagnostics}
        >
          <Activity size={14} />
          <span>Teşhis</span>
        </button>
      </div>
    </header>
  );
}
