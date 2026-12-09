import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { WORKSPACE_MODES, type WorkspaceMode } from '@otoresim/shared-schema';
import {
  Activity,
  ChevronDown,
  Cpu,
  Download,
  FileArchive,
  FileUp,
  ImagePlus,
  Layers,
  Loader2,
  Redo2,
  Save,
  SlidersHorizontal,
  Trash2,
  Undo2,
} from 'lucide-react';

export type ExportFormatId = 'png' | 'jpg_yt' | 'webp' | 'svg' | 'pdf' | 'separate_pngs';

export interface ExportFormatOption {
  id: ExportFormatId;
  label: string;
  hint: string;
}

export const EXPORT_FORMAT_OPTIONS: readonly ExportFormatOption[] = [
  { id: 'png', label: 'PNG İndir', hint: 'Şeffaf / Yüksek Kalite' },
  { id: 'jpg_yt', label: 'YouTube JPG (< 2 MB)', hint: '16:9 Kapak Optimize' },
  { id: 'webp', label: 'WebP İndir', hint: 'Hafif Web Formatı' },
  { id: 'svg', label: 'SVG Vektör İndir', hint: 'Düzenlenebilir Vektör' },
  { id: 'pdf', label: 'PDF Belge İndir', hint: 'Baskı / Sunum' },
  { id: 'separate_pngs', label: 'Katmanları Ayrı PNG İndir', hint: 'Her Katman Tek Tek' },
] as const;

export const MODEL_ROLE_LABELS: Record<string, string> = {
  fast: 'Hızlı Sohbet (Fast)',
  smart: 'Görsel & Düzenleme (Smart)',
  expert: 'Derin Düşün / Vektör (Expert)',
  image: 'Görsel Üretim (Image)',
  light: 'Niyet Sınıflandırıcı (Light)',
  search: 'Araştırma (Search)',
};

const DEFAULT_MODEL_ROLE_KEYS = ['fast', 'smart', 'expert', 'image'] as const;

const FALLBACK_PROXY_MODELS: readonly string[] = [
  'gemini-3.8-flash-tiered',
  'gemini-4-neon-medium',
  'gemini-4-hydrogen-tiered-high',
  'gemini-4-carbon',
  'gemini-nano-banana-3',
];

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
  onImportImageFile?: (file: File) => void;
  onClearCanvas?: () => void;
  onImportOresimFile?: (file: File) => void;
  onExportOresim?: () => void;
  onExportFormat?: (format: ExportFormatId) => void;
  availableModels?: readonly string[];
  modelRoles?: Record<string, string>;
  modelOverrides?: Record<string, string>;
  onChangeModelOverrides?: (overrides: Record<string, string>) => void;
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
  onImportImageFile,
  onClearCanvas,
  onImportOresimFile,
  onExportOresim,
  onExportFormat,
  availableModels,
  modelRoles,
  modelOverrides,
  onChangeModelOverrides,
}: TopHeaderBarProps) {
  const zoomPercent = Math.round(zoom * 100);
  const psdInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const oresimInputRef = useRef<HTMLInputElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const modelsMenuRef = useRef<HTMLDivElement | null>(null);

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [modelsMenuOpen, setModelsMenuOpen] = useState(false);

  useEffect(() => {
    if (!exportMenuOpen && !modelsMenuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (exportMenuOpen && exportMenuRef.current && target && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
      if (modelsMenuOpen && modelsMenuRef.current && target && !modelsMenuRef.current.contains(target)) {
        setModelsMenuOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setExportMenuOpen(false);
        setModelsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen, modelsMenuOpen]);

  const handlePsdFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onImportPsdFile) {
      onImportPsdFile(file);
    }
    event.target.value = '';
  };

  const handleImageFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onImportImageFile) {
      onImportImageFile(file);
    }
    event.target.value = '';
  };

  const handleOresimFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onImportOresimFile) {
      onImportOresimFile(file);
    }
    event.target.value = '';
  };

  const roleKeys = Array.from(
    new Set([
      ...DEFAULT_MODEL_ROLE_KEYS,
      ...Object.keys(modelRoles ?? {}),
    ]),
  );

  const selectableModels = Array.from(
    new Set([
      ...(availableModels && availableModels.length > 0 ? availableModels : FALLBACK_PROXY_MODELS),
      ...Object.values(modelRoles ?? {}),
      ...Object.values(modelOverrides ?? {}),
    ].filter((m) => typeof m === 'string' && m.trim().length > 0)),
  );
  if (!selectableModels.some((m) => m.toLowerCase().includes('carbon'))) {
    selectableModels.push('gemini-4-carbon');
  }

  const activeOverrideCount = Object.values(modelOverrides ?? {}).filter(
    (v) => typeof v === 'string' && v.trim().length > 0,
  ).length;

  const handleRoleOverrideChange = (roleKey: string, nextModel: string) => {
    if (!onChangeModelOverrides) return;
    const next: Record<string, string> = { ...(modelOverrides ?? {}) };
    if (!nextModel) {
      delete next[roleKey];
    } else {
      next[roleKey] = nextModel;
    }
    onChangeModelOverrides(next);
  };

  return (
    <header
      className="studio-header"
      style={{
        height: 'auto',
        minHeight: 48,
        flexShrink: 0,
        position: 'relative',
        zIndex: 25,
        flexWrap: 'wrap',
        paddingTop: 6,
        paddingBottom: 6,
        rowGap: 6,
      }}
    >
      <div className="header-group" style={{ flexShrink: 0 }}>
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
          style={{ width: 145 }}
        />

        <div
          className="header-group"
          role="group"
          aria-label="Geçmiş kontrolleri"
          style={{ flexShrink: 0 }}
        >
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

      <nav className="header-mode-tabs" aria-label="Çalışma Modları" style={{ flexShrink: 0 }}>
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

      <div className="header-group" style={{ flexWrap: 'wrap', gap: 6 }}>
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

        {onImportImageFile && (
          <>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
              style={{ display: 'none' }}
              aria-label="Görsel dosyası seç"
              onChange={handleImageFileChange}
            />
            <button
              type="button"
              className="studio-btn"
              title="PNG, JPG, WebP veya SVG görsel yükle"
              onClick={() => imageInputRef.current?.click()}
            >
              <ImagePlus size={14} />
              <span>Görsel Yükle</span>
            </button>
          </>
        )}

        {onClearCanvas && (
          <button
            type="button"
            className="studio-btn"
            title="Tuvaldeki tüm katmanları temizle"
            aria-label="Tuvali Temizle"
            onClick={onClearCanvas}
          >
            <Trash2 size={14} />
            <span>Temizle</span>
          </button>
        )}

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

        {onImportOresimFile && (
          <>
            <input
              ref={oresimInputRef}
              type="file"
              accept=".oresim,application/json"
              style={{ display: 'none' }}
              aria-label=".oresim dosyası seç"
              onChange={handleOresimFileChange}
            />
            <button
              type="button"
              className="studio-btn"
              title="Yerel .oresim proje dosyası aç"
              onClick={() => oresimInputRef.current?.click()}
            >
              <FileUp size={14} />
              <span>.oresim Aç</span>
            </button>
          </>
        )}

        {onExportOresim && (
          <button
            type="button"
            className="studio-btn"
            title="Projeyi kayıpsız .oresim olarak indir"
            onClick={onExportOresim}
          >
            <FileArchive size={14} />
            <span>.oresim İndir</span>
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

        {onExportFormat && (
          <div ref={exportMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="studio-btn"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              title="PNG, JPG, WebP, SVG, PDF veya ayrı katman PNG dışa aktar"
              onClick={() => {
                setExportMenuOpen((prev) => !prev);
                setModelsMenuOpen(false);
              }}
            >
              <Download size={14} />
              <span>Dışa Aktar</span>
              <ChevronDown size={12} />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                aria-label="Dışa Aktar Seçenekleri"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  right: 0,
                  zIndex: 60,
                  minWidth: 230,
                  padding: 6,
                  borderRadius: 'var(--studio-radius-md)',
                  background: 'var(--studio-bg-elevated)',
                  border: '1px solid var(--studio-border-strong)',
                  boxShadow: '0 12px 32px rgba(0, 0, 0, 0.55)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                {EXPORT_FORMAT_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitem"
                    data-export-format={option.id}
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportFormat(option.id);
                    }}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      gap: 1,
                      width: '100%',
                      padding: '6px 8px',
                      border: 'none',
                      borderRadius: 'var(--studio-radius-sm)',
                      background: 'transparent',
                      color: 'var(--studio-text-primary)',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{option.label}</span>
                    <span style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>
                      {option.hint}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {onChangeModelOverrides && (
          <div ref={modelsMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="studio-btn"
              aria-haspopup="dialog"
              aria-expanded={modelsMenuOpen}
              title="Antigravity Proxy çalışma zamanı model seçimi (Carbon dahil)"
              onClick={() => {
                setModelsMenuOpen((prev) => !prev);
                setExportMenuOpen(false);
              }}
            >
              <SlidersHorizontal size={14} />
              <span>
                Modeller{activeOverrideCount > 0 ? ` (${activeOverrideCount})` : ''}
              </span>
              <ChevronDown size={12} />
            </button>

            {modelsMenuOpen && (
              <div
                role="dialog"
                aria-label="Model Seçici"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  right: 0,
                  zIndex: 60,
                  width: 300,
                  padding: 12,
                  borderRadius: 'var(--studio-radius-md)',
                  background: 'var(--studio-bg-elevated)',
                  border: '1px solid var(--studio-border-strong)',
                  boxShadow: '0 14px 36px rgba(0, 0, 0, 0.6)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--studio-text-primary)' }}>
                    Proxy Model Seçici
                  </span>
                  <button
                    type="button"
                    className="studio-btn"
                    style={{ height: 22, fontSize: 10, padding: '0 6px' }}
                    onClick={() => onChangeModelOverrides({})}
                  >
                    Varsayılanlar
                  </button>
                </div>

                <div style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>
                  Görev bazlı model geçersiz kılma (Carbon elle seçilebilir).
                </div>

                {roleKeys.map((roleKey) => {
                  const defaultModel = modelRoles?.[roleKey] ?? 'otomatik';
                  const currentOverride = modelOverrides?.[roleKey] ?? '';
                  return (
                    <label key={roleKey} className="prop-field">
                      <span className="prop-label">
                        {MODEL_ROLE_LABELS[roleKey] ?? roleKey}
                      </span>
                      <select
                        className="prop-select"
                        aria-label={`${roleKey} modeli`}
                        value={currentOverride}
                        onChange={(e) => handleRoleOverrideChange(roleKey, e.target.value)}
                      >
                        <option value="">Varsayılan ({defaultModel})</option>
                        {selectableModels.map((modelName) => (
                          <option key={modelName} value={modelName}>
                            {modelName.toLowerCase().includes('carbon')
                              ? `${modelName} (Elle · Carbon)`
                              : modelName}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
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
