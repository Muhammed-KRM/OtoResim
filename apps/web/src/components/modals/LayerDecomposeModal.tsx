import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { CheckCircle2, ImagePlus, Layers, Loader2, Sparkles, Trash2, Upload, X } from 'lucide-react';

export type DecomposeCandidateLabel =
  | 'text'
  | 'foreground_object'
  | 'background'
  | 'logo_parts'
  | 'logo_vector_parts';

export interface DecomposePreviewLayer {
  id?: string;
  type: string;
  label: string;
  semanticRole?: string;
  fillMethod?: string;
  fill_method?: string;
  rgbaB64?: string;
  rgba_b64?: string;
  svgMarkup?: string;
  svg_markup?: string;
  fillHex?: string;
  fill_hex?: string;
  bbox?: readonly [number, number, number, number];
  originalPixelPreserved?: boolean;
  original_pixel_preserved?: boolean;
}

export interface LayerDecomposeRequest {
  imagePngB64: string;
  selectedItems: DecomposeCandidateLabel[];
}

export interface DetectedSemanticObject {
  id: string;
  label: string;
  kind: string;
  shape_hint?: string;
  bbox: readonly [number, number, number, number];
  box_2d?: readonly [number, number, number, number];
  positive_points_xy?: ReadonlyArray<readonly [number, number]>;
  parent_id?: string | null;
  z_order?: number;
}

export interface LayerDecomposeDetectedRequest {
  imagePngB64: string;
  objects: DetectedSemanticObject[];
  vectorize: boolean;
}

export interface LayerDecomposeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDecompose: (payload: LayerDecomposeRequest) => void | Promise<void>;
  onDetectObjects?: (imagePngB64: string) => Promise<DetectedSemanticObject[]>;
  onDecomposeDetected?: (payload: LayerDecomposeDetectedRequest) => void | Promise<void>;
  isProcessing?: boolean;
  previewLayers?: readonly DecomposePreviewLayer[];
  initialImagePngB64?: string | null;
  sourceLayerName?: string | null;
  defaultLogoPartsMode?: boolean;
  errorMessage?: string | null;
}

interface CandidateOption {
  id: DecomposeCandidateLabel;
  title: string;
  description: string;
}

export const DECOMPOSE_CANDIDATE_OPTIONS: readonly CandidateOption[] = [
  {
    id: 'logo_vector_parts',
    title: 'Vektörel Parçalara Ayır (VLM + SAM 2.1 + VTracer Çok Renkli SVG)',
    description:
      'Yapay zekâ önce objeleri (bukalemun, masa, dış çerçeve, yazı) belirler, SAM 2.1 tek parça keser, VTracer her objeyi çok renkli düzenlenebilir SVG yapar',
  },
  {
    id: 'logo_parts',
    title: 'Akıllı Obje & Parça Piksel Katmanları (VLM + SAM 2.1 · Önerilen)',
    description:
      'Aynı objenin gölgelerini konfeti gibi dağıtmadan bukalemun, çerçeve, göz, masa kenarı, yazı ve hayaletsiz arka plakayı tam parça ayırır',
  },
  {
    id: 'text',
    title: 'Metin (text)',
    description: 'Düz görsel üzerindeki başlık ve yazıları ayrıştır',
  },
  {
    id: 'foreground_object',
    title: 'Ön Plan Nesnesi (foreground_object)',
    description: 'Ana kişi/objeyi 0-diff orijinal piksellerle ayır',
  },
  {
    id: 'background',
    title: 'Arka Plan (background)',
    description: 'Boşluğu OpenCV TELEA veya 1.6x AI inpaint ile tamamla',
  },
] as const;

function stripDataUriPrefix(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx >= 0) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

function toPreviewDataUrl(b64OrDataUrl: string): string {
  const trimmed = b64OrDataUrl.trim();
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  return `data:image/png;base64,${trimmed}`;
}

export function LayerDecomposeModal({
  isOpen,
  onClose,
  onDecompose,
  onDetectObjects,
  onDecomposeDetected,
  isProcessing = false,
  previewLayers = [],
  initialImagePngB64 = null,
  sourceLayerName = null,
  defaultLogoPartsMode = false,
  errorMessage = null,
}: LayerDecomposeModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [imagePngB64, setImagePngB64] = useState<string>(
    initialImagePngB64 ? stripDataUriPrefix(initialImagePngB64) : '',
  );
  const [fileName, setFileName] = useState<string>(sourceLayerName || '');
  const [pasteInput, setPasteInput] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [isDetecting, setIsDetecting] = useState<boolean>(false);
  const [detectedObjects, setDetectedObjects] = useState<DetectedSemanticObject[]>([]);
  const [selectedDetectedIds, setSelectedDetectedIds] = useState<Record<string, boolean>>({});
  const [selectedLabels, setSelectedLabels] = useState<Record<DecomposeCandidateLabel, boolean>>({
    logo_vector_parts: false,
    logo_parts: defaultLogoPartsMode,
    text: !defaultLogoPartsMode,
    foreground_object: !defaultLogoPartsMode,
    background: !defaultLogoPartsMode,
  });

  useEffect(() => {
    if (initialImagePngB64) {
      setImagePngB64(stripDataUriPrefix(initialImagePngB64));
      setDetectedObjects([]);
      setSelectedDetectedIds({});
    }
    if (sourceLayerName) {
      setFileName(sourceLayerName);
    }
  }, [initialImagePngB64, sourceLayerName]);

  useEffect(() => {
    if (!isOpen) return;
    if (defaultLogoPartsMode && initialImagePngB64) {
      setSelectedLabels({
        logo_vector_parts: false,
        logo_parts: true,
        text: false,
        foreground_object: false,
        background: false,
      });
    }
  }, [isOpen, defaultLogoPartsMode, initialImagePngB64]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isProcessing) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isProcessing, onClose]);

  if (!isOpen) {
    return null;
  }

  const selectedItems = DECOMPOSE_CANDIDATE_OPTIONS.map((opt) => opt.id).filter(
    (id) => selectedLabels[id],
  );

  const loadImageFile = (file: File) => {
    setLocalError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const cleaned = stripDataUriPrefix(reader.result);
        if (cleaned.length > 0) {
          setImagePngB64(cleaned);
          setFileName(file.name || 'yapıştırılan-görsel.png');
          setSelectedLabels({
            logo_vector_parts: false,
            logo_parts: false,
            text: true,
            foreground_object: true,
            background: true,
          });
        }
      }
    };
    reader.onerror = () => {
      setLocalError('Görsel dosyası okunamadı. Lütfen geçerli bir PNG/JPG seçin.');
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    loadImageFile(file);
  };

  const handlePasteEvent = (event: ClipboardEvent<HTMLDivElement>) => {
    const items = event.clipboardData?.items;
    if (items) {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            event.preventDefault();
            loadImageFile(blob);
            return;
          }
        }
      }
    }

    const text = event.clipboardData?.getData('text');
    if (text && (text.trim().startsWith('data:image/') || text.trim().length > 24)) {
      const cleaned = stripDataUriPrefix(text);
      if (cleaned.length > 0) {
        setImagePngB64(cleaned);
        setFileName('pano-görseli.png');
        setSelectedLabels({
          logo_vector_parts: false,
          logo_parts: false,
          text: true,
          foreground_object: true,
          background: true,
        });
        setLocalError(null);
      }
    }
  };

  const handleApplyPastedBase64 = () => {
    const cleaned = stripDataUriPrefix(pasteInput);
    if (!cleaned) {
      setLocalError('Yapıştırılacak geçerli bir Base64 veya Data URI girin.');
      return;
    }
    setImagePngB64(cleaned);
    setFileName('yapıştırılan-görsel.png');
    setSelectedLabels({
      logo_vector_parts: false,
      logo_parts: false,
      text: true,
      foreground_object: true,
      background: true,
    });
    setPasteInput('');
    setLocalError(null);
  };

  const toggleLabel = (label: DecomposeCandidateLabel) => {
    setSelectedLabels((prev) => {
      const nextVal = !prev[label];
      const next = {
        ...prev,
        [label]: nextVal,
      };
      if (nextVal && label === 'logo_vector_parts') {
        next.logo_parts = false;
      } else if (nextVal && label === 'logo_parts') {
        next.logo_vector_parts = false;
      }
      return next;
    });
  };

  const selectedDetectedList = detectedObjects.filter((obj) => selectedDetectedIds[obj.id]);
  const useCustomDetected = detectedObjects.length > 0 && selectedDetectedList.length > 0;

  const handleDetectClick = async () => {
    if (!imagePngB64 || !onDetectObjects) return;
    setLocalError(null);
    setIsDetecting(true);
    try {
      const found = await onDetectObjects(imagePngB64);
      setDetectedObjects(found);
      const nextSel: Record<string, boolean> = {};
      for (const obj of found) {
        nextSel[obj.id] = true;
      }
      setSelectedDetectedIds(nextSel);
      if (found.length === 0) {
        setLocalError('Otomatik nesne tespit edilemedi; yine de standart ayırma çalıştırabilirsiniz.');
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Nesne tespiti başarısız oldu.');
    } finally {
      setIsDetecting(false);
    }
  };

  const handleDecomposeClick = () => {
    if (!imagePngB64) {
      setLocalError('Katmanlara ayırmak için önce bir fotoğraf yükleyin veya yapıştırın.');
      return;
    }
    if (useCustomDetected && onDecomposeDetected) {
      setLocalError(null);
      void onDecomposeDetected({
        imagePngB64,
        objects: selectedDetectedList,
        vectorize: Boolean(selectedLabels.logo_vector_parts),
      });
      return;
    }
    if (selectedItems.length === 0) {
      setLocalError('En az bir aday katman etiketi seçmelisiniz.');
      return;
    }
    setLocalError(null);
    void onDecompose({
      imagePngB64,
      selectedItems,
    });
  };

  const activeError = errorMessage || localError;
  const canSubmit =
    Boolean(imagePngB64) &&
    (useCustomDetected || selectedItems.length > 0) &&
    !isProcessing &&
    !isDetecting;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Akıllı Katman Ayırma (Extract–Erase–Complete)"
      onClick={() => {
        if (!isProcessing) onClose();
      }}
      onPaste={handlePasteEvent}
    >
      <div
        className="modal-card"
        style={{ width: 'min(760px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="header-group">
            <Layers size={16} />
            <strong>Akıllı Katman Ayırma (Extract–Erase–Complete)</strong>
          </div>
          <button
            type="button"
            className="studio-btn studio-btn-icon"
            aria-label="Kapat"
            disabled={isProcessing}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          {activeError && (
            <div
              role="alert"
              className="diag-log-item"
              style={{ borderColor: '#ef4444', color: '#fca5a5' }}
            >
              {activeError}
            </div>
          )}

          {/* Görsel Yükleme & Yapıştırma Alanı */}
          <div
            className="diag-card"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              borderStyle: imagePngB64 ? 'solid' : 'dashed',
              borderColor: imagePngB64 ? 'var(--studio-accent-blue)' : 'var(--studio-border-strong)',
            }}
          >
            <div className="prop-label">
              <span>Kaynak Düz Fotoğraf (PNG / JPG veya Ctrl+V Yapıştır)</span>
              {fileName && (
                <span style={{ color: 'var(--studio-text-primary)', fontWeight: 600 }}>
                  {fileName}
                </span>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              aria-label="Düz fotoğraf seç"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="studio-btn"
                disabled={isProcessing}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} />
                <span>Fotoğraf Seç</span>
              </button>

              <input
                type="text"
                className="prop-input"
                style={{ flex: 1, minWidth: 200 }}
                aria-label="Görsel Base64 veya Data URI yapıştır"
                placeholder="Veya görsel Data URI / Base64 yapıştırın..."
                value={pasteInput}
                disabled={isProcessing}
                onChange={(e) => setPasteInput(e.target.value)}
              />

              <button
                type="button"
                className="studio-btn"
                disabled={isProcessing || pasteInput.trim().length === 0}
                onClick={handleApplyPastedBase64}
              >
                <ImagePlus size={13} />
                <span>Yapıştır</span>
              </button>

              {imagePngB64 && (
                <button
                  type="button"
                  className="studio-btn"
                  aria-label="Görseli temizle"
                  disabled={isProcessing}
                  onClick={() => {
                    setImagePngB64('');
                    setFileName('');
                  }}
                >
                  <Trash2 size={13} />
                  <span>Temizle</span>
                </button>
              )}
            </div>

            {imagePngB64 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: 8,
                  borderRadius: 'var(--studio-radius-sm)',
                  background: 'var(--studio-bg-surface)',
                  border: '1px solid var(--studio-border-subtle)',
                }}
              >
                <img
                  src={toPreviewDataUrl(imagePngB64)}
                  alt="Kaynak görsel önizleme"
                  style={{
                    width: 72,
                    height: 54,
                    objectFit: 'cover',
                    borderRadius: 4,
                    border: '1px solid var(--studio-border-strong)',
                  }}
                />
                <div style={{ fontSize: 12, color: 'var(--studio-text-secondary)' }}>
                  <div style={{ color: 'var(--studio-text-primary)', fontWeight: 600 }}>
                    Kaynak görsel hazır
                  </div>
                  <div>
                    Ön plan pikselleri 0-diff korunur; boşluklar karmaşıklık kapısına göre
                    tamamlanır.
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Aday Katman Etiketleri & AI Nesne Tespiti */}
          <div className="diag-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="prop-label" style={{ alignItems: 'center' }}>
              <span>Ayrıştırılacak Aday Katmanlar</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {onDetectObjects && imagePngB64 && (
                  <button
                    type="button"
                    className="studio-btn"
                    style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                    disabled={isProcessing || isDetecting}
                    onClick={() => {
                      void handleDetectClick();
                    }}
                  >
                    {isDetecting ? <Loader2 size={12} /> : <Sparkles size={12} />}
                    <span>
                      {isDetecting
                        ? 'Nesneler Taranıyor...'
                        : 'AI ile Nesneleri Tespit Et (Önizle & Seç)'}
                    </span>
                  </button>
                )}
                <span>{useCustomDetected ? `${selectedDetectedList.length} nesne` : `${selectedItems.length} seçili`}</span>
              </div>
            </div>

            {detectedObjects.length > 0 && (
              <div
                role="group"
                aria-label="Tespit Edilen Nesneler ve Parçalar"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  padding: 8,
                  borderRadius: 'var(--studio-radius-sm)',
                  background: 'var(--studio-bg-surface)',
                  border: '1px solid var(--studio-accent-blue)',
                  maxHeight: 190,
                  overflowY: 'auto',
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 600, color: '#93c5fd', marginBottom: 2 }}>
                  AI Tarafından Tespit Edilen Nesneler (İstemek İstediklerinizi Seçin):
                </div>
                {detectedObjects.map((obj) => {
                  const isObjChecked = Boolean(selectedDetectedIds[obj.id]);
                  return (
                    <label
                      key={obj.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '4px 6px',
                        borderRadius: 4,
                        background: isObjChecked ? 'rgba(59, 130, 246, 0.14)' : 'transparent',
                        cursor: 'pointer',
                        fontSize: 12,
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={isObjChecked}
                          aria-label={obj.label}
                          onChange={() =>
                            setSelectedDetectedIds((prev) => ({
                              ...prev,
                              [obj.id]: !prev[obj.id],
                            }))
                          }
                          style={{ accentColor: 'var(--studio-accent-blue)' }}
                        />
                        <span>{obj.label}</span>
                      </span>
                      <span className="studio-badge" style={{ height: 18, fontSize: 10 }}>
                        {obj.kind}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {DECOMPOSE_CANDIDATE_OPTIONS.map((option) => {
                const checked = selectedLabels[option.id];
                return (
                  <label
                    key={option.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 'var(--studio-radius-sm)',
                      background: checked
                        ? 'rgba(59, 130, 246, 0.12)'
                        : 'var(--studio-bg-surface)',
                      border: `1px solid ${
                        checked ? 'var(--studio-accent-blue)' : 'var(--studio-border-subtle)'
                      }`,
                      cursor: isProcessing ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isProcessing}
                      aria-label={option.title}
                      onChange={() => toggleLabel(option.id)}
                      style={{ marginTop: 2, accentColor: 'var(--studio-accent-blue)' }}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--studio-text-primary)' }}>
                        {option.title}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--studio-text-secondary)' }}>
                        {option.description}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Önizleme Katmanları */}
          {previewLayers.length > 0 && (
            <div className="diag-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="prop-label">
                <span>Ayrıştırılan Katman Önizlemesi</span>
                <span>{previewLayers.length} katman</span>
              </div>

              <div className="diag-log-list">
                {previewLayers.map((layer, idx) => {
                  const fillMethod = layer.fillMethod ?? layer.fill_method;
                  const rgbaB64 = layer.rgbaB64 ?? layer.rgba_b64;
                  const preserved =
                    layer.originalPixelPreserved ?? layer.original_pixel_preserved ?? false;

                  return (
                    <div
                      key={layer.id ?? `${layer.label}-${idx}`}
                      className="diag-log-item"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        fontFamily: 'inherit',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        {rgbaB64 && (
                          <img
                            src={toPreviewDataUrl(rgbaB64)}
                            alt={`${layer.label} katman önizlemesi`}
                            style={{
                              width: 36,
                              height: 36,
                              objectFit: 'contain',
                              borderRadius: 4,
                              background: '#0e1015',
                              border: '1px solid var(--studio-border-subtle)',
                            }}
                          />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: 'var(--studio-text-primary)' }}>
                            {layer.label}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--studio-text-secondary)' }}>
                            Tür: {layer.type}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {fillMethod && (
                          <span className="studio-badge" title="Dolgu Yöntemi">
                            {fillMethod}
                          </span>
                        )}
                        {preserved && (
                          <span className="studio-badge is-ok">
                            <CheckCircle2 size={11} />
                            <span>0-Diff Korundu</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Alt Eylem Çubuğu */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="studio-btn"
              disabled={isProcessing}
              onClick={onClose}
            >
              Vazgeç
            </button>
            <button
              type="button"
              className="studio-btn studio-btn-primary"
              disabled={!canSubmit}
              onClick={handleDecomposeClick}
            >
              {isProcessing ? <Loader2 size={14} /> : <Sparkles size={14} />}
              <span>Katmanlara Ayır (Extract–Erase–Complete)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
