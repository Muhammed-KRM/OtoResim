import { useState, type FormEvent, type KeyboardEvent } from 'react';
import type { CommandPayload, GhostPatch } from '@otoresim/shared-schema';
import {
  AlertCircle,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Layers,
  Loader2,
  MessageSquarePlus,
  Paintbrush,
  Send,
  Sparkles,
  Square,
  Wand2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { SketchSemanticColor } from '../../engine/commands/handlers/layerCommands.js';
import { useAgentStore } from '../../store/useAgentStore.js';
import type {
  AgentChatMessage,
  PendingGhostPatchView,
  RegionQaResult,
} from '../../store/useAgentStore.js';
import type { WsStatus } from '../../services/wsClient.js';

export type DirectorSuggestedPatch = GhostPatch | PendingGhostPatchView;
export type DirectorPanelTab = 'director' | 'sketch';

export interface SketchLegendEntryItem {
  colorHex: SketchSemanticColor;
  colorName: string;
  label: string;
  semanticRole: string;
}

export const DEFAULT_SKETCH_LEGEND_ITEMS: readonly SketchLegendEntryItem[] = [
  { colorHex: '#FF0000', colorName: 'Kırmızı', label: 'Bitkiler', semanticRole: 'object_focus' },
  { colorHex: '#00C853', colorName: 'Yeşil', label: 'Taşlar', semanticRole: 'accessory' },
  { colorHex: '#0066FF', colorName: 'Mavi', label: 'Su / Arka Plan', semanticRole: 'background_element' },
  { colorHex: '#FFD600', colorName: 'Sarı', label: 'Işık Yönü', semanticRole: 'light_direction' },
  { colorHex: '#9C27B0', colorName: 'Mor', label: 'Sis / Efekt', semanticRole: 'atmosphere' },
] as const;

export interface LeftDirectorPanelProps {
  messages: readonly AgentChatMessage[];
  pendingPatch: PendingGhostPatchView | null;
  qaResult: RegionQaResult | null;
  deepThink: boolean;
  isLoading: boolean;
  progressStage?: string | null;
  progressPercent?: number;
  wsStatus?: WsStatus;
  activeModelLabel?: string;
  regionAskActive?: boolean;
  lastError?: string | null;
  collapsed?: boolean;
  panelWidth?: number;
  onResizeWidth?: (nextWidth: number) => void;
  draftValue?: string;
  starterPrompts?: readonly string[];
  activeTab?: DirectorPanelTab;
  onTabChange?: (tab: DirectorPanelTab) => void;
  activeSketchColor?: SketchSemanticColor;
  onSelectSketchColor?: (colorHex: SketchSemanticColor) => void;
  sketchLegend?: readonly SketchLegendEntryItem[];
  onChangeSketchLegend?: (nextLegend: SketchLegendEntryItem[]) => void;
  onGenerateSketchLayers?: (legend: SketchLegendEntryItem[]) => void | Promise<void>;
  isGeneratingSketch?: boolean;
  onToggleCollapse?: (nextCollapsed: boolean) => void;
  onToggleDeepThink: (enabled: boolean) => void;
  onToggleRegionAsk?: () => void;
  onDraftChange?: (text: string) => void;
  onSendMessage: (text: string) => void;
  onCancelMessage?: () => void;
  onNewChat?: () => void;
  onAcceptPatch: (patchId: string) => void;
  onRejectPatch: (patchId: string) => void;
  onApplyQaSuggestion?: (patch: DirectorSuggestedPatch) => void;
  onDismissQaResult?: () => void;
}

const DEFAULT_STARTER_PROMPTS: readonly string[] = [
  '60-30-10 sinematik renk paleti uygula',
  'Başlık metnine yay büküm ve gölge ekle',
  'Özne katmanına sıcak kenar ışığı ekle',
  'Kompozisyonu kapak görseli için dengele',
];

function formatMessageTime(isoTimestamp: string): string {
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) {
    return '';
  }
  return new Date(parsed).toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getWsLabel(status: WsStatus): string {
  if (status === 'connected') return 'Bağlı';
  if (status === 'connecting') return 'Bağlanıyor';
  return 'Çevrimdışı';
}

function countPatchCommands(patch: { commands: CommandPayload[] }): number {
  return Array.isArray(patch.commands) ? patch.commands.length : 0;
}

export function LeftDirectorPanel({
  messages,
  pendingPatch,
  qaResult,
  deepThink,
  isLoading,
  progressStage = null,
  progressPercent = 0,
  wsStatus = 'disconnected',
  activeModelLabel,
  regionAskActive = false,
  lastError = null,
  collapsed: controlledCollapsed,
  panelWidth = 316,
  onResizeWidth,
  draftValue,
  starterPrompts = DEFAULT_STARTER_PROMPTS,
  activeTab: controlledActiveTab,
  onTabChange,
  activeSketchColor,
  onSelectSketchColor,
  sketchLegend: controlledSketchLegend,
  onChangeSketchLegend,
  onGenerateSketchLayers,
  isGeneratingSketch = false,
  onToggleCollapse,
  onToggleDeepThink,
  onToggleRegionAsk,
  onDraftChange,
  onSendMessage,
  onCancelMessage,
  onNewChat,
  onAcceptPatch,
  onRejectPatch,
  onApplyQaSuggestion,
  onDismissQaResult,
}: LeftDirectorPanelProps) {
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const [internalDraft, setInternalDraft] = useState('');
  const [internalTab, setInternalTab] = useState<DirectorPanelTab>('director');
  const [internalLegend, setInternalLegend] = useState<SketchLegendEntryItem[]>(() =>
    DEFAULT_SKETCH_LEGEND_ITEMS.map((item) => ({ ...item })),
  );
  const currentTab = controlledActiveTab ?? internalTab;
  const currentLegend =
    controlledSketchLegend && controlledSketchLegend.length > 0
      ? controlledSketchLegend
      : internalLegend;

  const setCurrentTab = (next: DirectorPanelTab) => {
    if (controlledActiveTab === undefined) {
      setInternalTab(next);
    }
    onTabChange?.(next);
  };

  const updateLegendLabel = (colorHex: SketchSemanticColor, nextLabel: string) => {
    const updated = currentLegend.map((item) =>
      item.colorHex === colorHex ? { ...item, label: nextLabel } : { ...item },
    );
    if (!controlledSketchLegend) {
      setInternalLegend(updated);
    }
    onChangeSketchLegend?.(updated);
  };

  const draft = draftValue !== undefined ? draftValue : internalDraft;
  const setDraft = (next: string) => {
    if (draftValue === undefined) {
      setInternalDraft(next);
    }
    onDraftChange?.(next);
  };

  const isCollapsed = controlledCollapsed ?? internalCollapsed;
  const resolvedModelLabel =
    activeModelLabel ?? (deepThink ? 'Hydrogen (Expert)' : 'Flash / Neon');
  const clampedPercent = Math.max(0, Math.min(100, Math.round(progressPercent)));

  const handleToggleCollapse = () => {
    const next = !isCollapsed;
    if (controlledCollapsed === undefined) {
      setInternalCollapsed(next);
    }
    onToggleCollapse?.(next);
  };

  const submitPrompt = () => {
    const trimmed = draft.trim();
    if (!trimmed || isLoading) {
      return;
    }
    onSendMessage(trimmed);
    setDraft('');
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitPrompt();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && isLoading && onCancelMessage) {
      event.preventDefault();
      onCancelMessage();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitPrompt();
    }
  };

  const handleStarterClick = (promptText: string) => {
    if (isLoading) return;
    onSendMessage(promptText);
  };

  if (isCollapsed) {
    return (
      <aside
        className="director-panel is-collapsed"
        aria-label="AI Yönetmen Paneli"
        style={{
          width: 44,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '10px 6px',
          gap: 10,
          background: 'var(--studio-bg-surface)',
          borderRight: '1px solid var(--studio-border-subtle)',
        }}
      >
        <button
          type="button"
          className="studio-btn studio-btn-icon"
          title="AI Yönetmen Panelini Aç"
          aria-label="AI Yönetmen Panelini Aç"
          onClick={handleToggleCollapse}
        >
          <ChevronRight size={15} />
        </button>
        <Sparkles size={16} color="var(--studio-accent-blue)" aria-hidden="true" />
      </aside>
    );
  }

  return (
    <aside
      className="director-panel"
      aria-label="AI Yönetmen Paneli"
      style={{
        position: 'relative',
        width: panelWidth,
        minWidth: 260,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        background: 'var(--studio-bg-surface)',
        borderRight: '1px solid var(--studio-border-subtle)',
        color: 'var(--studio-text-primary)',
        overflow: 'hidden',
      }}
    >
      {onResizeWidth && (
        <div
          className="dock-resize-handle-x is-right-edge"
          title="AI Yönetmen paneli genişliğini sürükleyerek ayarlayın"
          aria-label="Sol panel genişliğini ayarla"
          onPointerDown={(e) => {
            e.preventDefault();
            const startX = e.clientX;
            const originW = panelWidth;
            const handleMove = (ev: PointerEvent) => {
              onResizeWidth(Math.max(260, Math.min(540, Math.round(originW + (ev.clientX - startX)))));
            };
            const handleUp = () => {
              window.removeEventListener('pointermove', handleMove);
              window.removeEventListener('pointerup', handleUp);
            };
            window.addEventListener('pointermove', handleMove);
            window.addEventListener('pointerup', handleUp);
          }}
        />
      )}
      {/* Üst Başlık ve Kontroller */}
      <div
        className="director-header"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          padding: '10px 12px',
          borderBottom: '1px solid var(--studio-border-subtle)',
          background: 'var(--studio-bg-surface)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Sparkles size={14} color="var(--studio-accent-blue)" aria-hidden="true" />
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--studio-text-primary)',
              }}
            >
              AI Yönetmen
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="studio-btn"
              title="Yeni Sohbet Başlat (sohbet geçmişini temizler)"
              aria-label="Yeni Sohbet Başlat"
              onClick={() => {
                if (onNewChat) {
                  onNewChat();
                } else {
                  useAgentStore.getState().startNewChat();
                }
              }}
              style={{
                height: 26,
                padding: '0 8px',
                fontSize: 11,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <MessageSquarePlus size={12} aria-hidden="true" />
              <span>Yeni Sohbet</span>
            </button>

            <span
              className={`studio-badge ${
                wsStatus === 'connected'
                  ? 'is-ok'
                  : wsStatus === 'connecting'
                    ? 'is-warn'
                    : ''
              }`}
              title={`WebSocket: ${getWsLabel(wsStatus)} • Model: ${resolvedModelLabel}`}
            >
              {wsStatus === 'connected' ? <Wifi size={11} /> : <WifiOff size={11} />}
              <span>{resolvedModelLabel}</span>
            </span>

            <button
              type="button"
              className="studio-btn studio-btn-icon"
              title="Paneli Daralt"
              aria-label="AI Yönetmen Panelini Daralt"
              onClick={handleToggleCollapse}
              style={{ width: 26, height: 26 }}
            >
              <ChevronLeft size={14} />
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Sol Panel Sekmeleri"
          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={currentTab === 'director'}
            className={`studio-btn ${currentTab === 'director' ? 'studio-btn-primary' : ''}`}
            style={{ height: 26, fontSize: 11, padding: '0 6px' }}
            onClick={() => setCurrentTab('director')}
          >
            <Sparkles size={12} />
            <span>AI Yönetmen</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={currentTab === 'sketch'}
            className={`studio-btn ${currentTab === 'sketch' ? 'studio-btn-primary' : ''}`}
            style={{ height: 26, fontSize: 11, padding: '0 6px' }}
            onClick={() => setCurrentTab('sketch')}
          >
            <Paintbrush size={12} />
            <span>Renk Eskiz</span>
          </button>
        </div>

        {currentTab === 'director' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              role="switch"
              aria-checked={deepThink}
              className={`studio-btn ${deepThink ? 'studio-btn-primary' : ''}`}
              onClick={() => onToggleDeepThink(!deepThink)}
              style={{ flex: 1, height: 28, fontSize: 11, padding: '0 8px' }}
            >
              <Brain size={13} />
              <span>Derin Düşün (Hydrogen)</span>
            </button>

            <button
              type="button"
              aria-pressed={regionAskActive}
              className={`studio-btn ${regionAskActive ? 'studio-btn-primary' : ''}`}
              onClick={() => onToggleRegionAsk?.()}
              title="Tuvalde bölge seçip AI Yönetmen'e soru sor (Kısayol: Q)"
              style={{ height: 28, fontSize: 11, padding: '0 8px', whiteSpace: 'nowrap' }}
            >
              <Crosshair size={13} />
              <span>Bölge Sor (Q)</span>
            </button>
          </div>
        )}
      </div>

      {currentTab === 'sketch' ? (
        <div
          role="tabpanel"
          aria-label="Renk Eskiz Paneli"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div
            style={{
              fontSize: 11,
              color: 'var(--studio-text-secondary)',
              background: 'var(--studio-bg-input)',
              border: '1px solid var(--studio-border-subtle)',
              borderRadius: 'var(--studio-radius-md)',
              padding: '8px 10px',
            }}
          >
            <strong>Renk Eskizi (K)</strong> fırçasıyla tuvale renkli bölgeler çizin. Her rengin
            anlamını aşağıdan düzenleyip ayrı şeffaf AI katmanlarına dönüştürebilirsiniz.
          </div>

          <div
            role="list"
            aria-label="Renk Anlam Listesi"
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            {currentLegend.map((item) => {
              const isSelectedColor = activeSketchColor === item.colorHex;
              return (
                <div
                  key={item.colorHex}
                  role="listitem"
                  data-sketch-color={item.colorHex}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    padding: '7px 8px',
                    borderRadius: 'var(--studio-radius-sm)',
                    border: isSelectedColor
                      ? '1px solid var(--studio-accent-blue)'
                      : '1px solid var(--studio-border-subtle)',
                    background: isSelectedColor
                      ? 'rgba(59, 130, 246, 0.14)'
                      : 'var(--studio-bg-elevated)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <button
                      type="button"
                      aria-label={`${item.colorName} fırça rengini seç`}
                      aria-pressed={isSelectedColor}
                      onClick={() => onSelectSketchColor?.(item.colorHex)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: 0,
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--studio-text-primary)',
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: 999,
                          backgroundColor: item.colorHex,
                          border: '1px solid rgba(255,255,255,0.45)',
                        }}
                      />
                      <span>{item.colorName}</span>
                    </button>
                    <span style={{ fontSize: 10, fontFamily: 'monospace', color: 'var(--studio-text-muted)' }}>
                      {item.colorHex}
                    </span>
                  </div>

                  <input
                    type="text"
                    className="prop-input"
                    aria-label={`${item.colorName} anlamı`}
                    value={item.label}
                    onChange={(e) => updateLegendLabel(item.colorHex, e.target.value)}
                    placeholder="Örn. Bitkiler, Taşlar, Işık Yönü"
                  />
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="studio-btn studio-btn-primary"
            disabled={isGeneratingSketch}
            style={{ width: '100%', height: 34, marginTop: 'auto' }}
            onClick={() => {
              onGenerateSketchLayers?.(currentLegend.map((entry) => ({ ...entry })));
            }}
          >
            {isGeneratingSketch ? <Loader2 size={14} /> : <Wand2 size={14} />}
            <span>{isGeneratingSketch ? 'Katmanlar Üretiliyor...' : 'Katmanları Üret'}</span>
          </button>
        </div>
      ) : (
        <>
          {/* Kaydırılabilir Sohbet ve Kart Akışı */}
      <div
        className="director-thread"
        role="log"
        aria-live="polite"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {messages.length === 0 ? (
          <div
            className="empty-state"
            style={{
              padding: '16px 10px',
              background: 'var(--studio-bg-input)',
              border: '1px dashed var(--studio-border-subtle)',
              borderRadius: 'var(--studio-radius-md)',
            }}
          >
            Sahnenizde renk uyumu, tipografi, ışık veya katman düzenlemeleri için AI Yönetmen ile
            sohbet edin ya da <strong>Bölge Sor (Q)</strong> ile tuvalden bir alan seçin.
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const isSystem = msg.role === 'system';
            const timeLabel = formatMessageTime(msg.timestamp);

            return (
              <div
                key={msg.id}
                className={`director-msg director-msg-${msg.role}`}
                style={{
                  alignSelf: isUser ? 'flex-end' : 'stretch',
                  maxWidth: isUser ? '92%' : '100%',
                  padding: '8px 10px',
                  borderRadius: 'var(--studio-radius-md)',
                  background: isUser
                    ? 'rgba(59, 130, 246, 0.16)'
                    : isSystem
                      ? 'var(--studio-bg-input)'
                      : 'var(--studio-bg-elevated)',
                  border: `1px solid ${
                    isUser ? 'rgba(59, 130, 246, 0.4)' : 'var(--studio-border-subtle)'
                  }`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    fontSize: 10,
                    color: 'var(--studio-text-muted)',
                  }}
                >
                  <span style={{ fontWeight: 600, textTransform: 'uppercase' }}>
                    {isUser ? 'Siz' : isSystem ? 'Sistem' : 'AI Yönetmen'}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {msg.modelUsed ? (
                      <span
                        style={{
                          padding: '1px 5px',
                          borderRadius: 999,
                          background: 'var(--studio-bg-input)',
                          border: '1px solid var(--studio-border-subtle)',
                          color: 'var(--studio-text-secondary)',
                        }}
                      >
                        {msg.modelUsed}
                      </span>
                    ) : null}
                    {timeLabel ? <span>{timeLabel}</span> : null}
                  </div>
                </div>

                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--studio-text-primary)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {msg.content}
                </div>

                {!isUser && msg.clarificationOptions && msg.clarificationOptions.length > 0 ? (
                  <div
                    aria-label="Seçenek Önerileri"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 5,
                      marginTop: 4,
                    }}
                  >
                    {msg.clarificationOptions.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={isLoading}
                        onClick={() => onSendMessage(opt.promptText)}
                        style={{
                          border: '1px solid var(--studio-accent-blue)',
                          background: 'rgba(59, 130, 246, 0.12)',
                          color: '#bfdbfe',
                          borderRadius: 999,
                          padding: '4px 9px',
                          fontSize: 11,
                          fontWeight: 500,
                          cursor: isLoading ? 'not-allowed' : 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}

        {/* Canlı İlerleme Göstergesi */}
        {isLoading ? (
          <div
            className="director-progress"
            role="status"
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--studio-radius-md)',
              background: 'var(--studio-bg-input)',
              border: '1px solid var(--studio-border-strong)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 11,
                color: 'var(--studio-text-secondary)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Loader2 size={13} color="var(--studio-accent-blue)" />
                <span>{progressStage || 'AI Yönetmen plan hazırlıyor...'}</span>
              </span>
              {clampedPercent > 0 ? <span>%{clampedPercent}</span> : null}
            </div>
            <div
              style={{
                height: 4,
                borderRadius: 999,
                background: 'var(--studio-bg-elevated)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${clampedPercent > 0 ? clampedPercent : 35}%`,
                  background:
                    'linear-gradient(90deg, var(--studio-accent-blue), var(--studio-accent-indigo))',
                  transition: 'width 0.2s ease',
                }}
              />
            </div>
          </div>
        ) : null}

        {/* Hata Bildirimi */}
        {lastError ? (
          <div
            className="director-error"
            role="alert"
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--studio-radius-md)',
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#fca5a5',
              fontSize: 11,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 6,
            }}
          >
            <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{lastError}</span>
          </div>
        ) : null}

        {/* GhostPatch Önizleme Kartı */}
        {pendingPatch ? (
          <section
            className="director-patch-card"
            aria-label="GhostPatch Önizleme"
            style={{
              padding: 10,
              borderRadius: 'var(--studio-radius-md)',
              background: 'var(--studio-bg-elevated)',
              border: '1px solid var(--studio-accent-blue)',
              boxShadow: '0 0 0 1px rgba(59, 130, 246, 0.15)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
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
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 11,
                  fontWeight: 700,
                  color: '#93c5fd',
                  textTransform: 'uppercase',
                }}
              >
                <Wand2 size={13} />
                <span>Tasarım Önizlemesi</span>
              </span>

              <span className="studio-badge">
                <Layers size={11} />
                <span>{countPatchCommands(pendingPatch)} adım</span>
              </span>
            </div>

            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--studio-text-primary)' }}>
              {pendingPatch.summary}
            </div>

            {pendingPatch.rationale ? (
              <div style={{ fontSize: 11, color: 'var(--studio-text-secondary)' }}>
                {pendingPatch.rationale}
              </div>
            ) : null}

            {pendingPatch.approvedByVlm !== undefined ? (
              <div
                className={`studio-badge ${pendingPatch.approvedByVlm ? 'is-ok' : 'is-warn'}`}
                style={{ alignSelf: 'flex-start' }}
              >
                <span>
                  {pendingPatch.approvedByVlm
                    ? 'Görsel Kontrol Tamam'
                    : 'Önizleme Hazır · Tuvalde İnceleyin'}
                </span>
              </div>
            ) : null}

            {pendingPatch.critique ? (
              <div
                style={{
                  fontSize: 11,
                  padding: '6px 8px',
                  borderRadius: 'var(--studio-radius-sm)',
                  background: 'var(--studio-bg-input)',
                  color: 'var(--studio-text-secondary)',
                }}
              >
                {pendingPatch.critique}
              </div>
            ) : null}

            <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
              <button
                type="button"
                className="studio-btn studio-btn-primary"
                disabled={pendingPatch.status !== 'pending'}
                onClick={() => onAcceptPatch(pendingPatch.patchId)}
                style={{ flex: 1, height: 28, fontSize: 11 }}
              >
                <Check size={13} />
                <span>Onayla ve Uygula</span>
              </button>
              <button
                type="button"
                className="studio-btn"
                aria-label="Reddet"
                disabled={pendingPatch.status !== 'pending'}
                onClick={() => onRejectPatch(pendingPatch.patchId)}
                style={{ height: 28, fontSize: 11 }}
              >
                <X size={13} />
                <span>Vazgeç</span>
              </button>
            </div>
          </section>
        ) : null}

        {/* Bölge Soru-Cevap (Region Q&A) Sonuç Kartı */}
        {qaResult ? (
          <section
            className="director-qa-card"
            aria-label="Bölge Soru-Cevap Sonucu"
            style={{
              padding: 10,
              borderRadius: 'var(--studio-radius-md)',
              background: 'var(--studio-bg-elevated)',
              border: '1px solid var(--studio-accent-indigo)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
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
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 11,
                  fontWeight: 700,
                  color: '#c7d2fe',
                  textTransform: 'uppercase',
                }}
              >
                <Crosshair size={13} />
                <span>Bölge Analizi</span>
              </span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span className="studio-badge">{qaResult.modelUsed}</span>
                {onDismissQaResult ? (
                  <button
                    type="button"
                    className="layer-action-btn"
                    title="Kapat"
                    aria-label="Bölge analiz sonucunu kapat"
                    onClick={onDismissQaResult}
                  >
                    <X size={12} />
                  </button>
                ) : null}
              </div>
            </div>

            <div style={{ fontSize: 11, color: 'var(--studio-text-muted)' }}>
              Soru: <strong style={{ color: 'var(--studio-text-secondary)' }}>{qaResult.question}</strong>
            </div>

            <div
              style={{
                fontSize: 12,
                color: 'var(--studio-text-primary)',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {qaResult.answer}
            </div>

            <div style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>
              Alan: ({Math.round(qaResult.regionBox.x)}, {Math.round(qaResult.regionBox.y)}) •{' '}
              {Math.round(qaResult.regionBox.width)}×{Math.round(qaResult.regionBox.height)}px
            </div>

            {qaResult.suggestedPatch ? (
              <button
                type="button"
                className="studio-btn studio-btn-primary"
                disabled={isLoading || !onApplyQaSuggestion}
                onClick={() => {
                  if (qaResult.suggestedPatch && onApplyQaSuggestion) {
                    onApplyQaSuggestion(qaResult.suggestedPatch);
                  }
                }}
                style={{ height: 28, fontSize: 11 }}
              >
                <Wand2 size={13} />
                <span>Öneriyi Uygula</span>
              </button>
            ) : null}
          </section>
        ) : null}
      </div>

      {/* Hızlı Başlangıç Önerileri + Prompt Girişi */}
      <div
        className="director-composer"
        style={{
          padding: 10,
          borderTop: '1px solid var(--studio-border-subtle)',
          background: 'var(--studio-bg-surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {starterPrompts.length > 0 ? (
          <div
            className="director-starter-chips"
            aria-label="Hızlı Başlangıç İstemleri"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 4,
            }}
          >
            {starterPrompts.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isLoading}
                onClick={() => handleStarterClick(chip)}
                style={{
                  border: '1px solid var(--studio-border-subtle)',
                  background: 'var(--studio-bg-input)',
                  color: 'var(--studio-text-secondary)',
                  borderRadius: 999,
                  padding: '3px 8px',
                  fontSize: 10,
                  cursor: isLoading ? 'not-allowed' : 'pointer',
                  textAlign: 'left',
                  opacity: isLoading ? 0.5 : 1,
                }}
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}

        <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <textarea
            className="prop-textarea"
            rows={3}
            value={draft}
            disabled={isLoading}
            placeholder="AI Yönetmen'e tasarım talimatı yazın... (Enter: Gönder)"
            aria-label="AI Yönetmen istemi"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleTextareaKeyDown}
            style={{ resize: 'none' }}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>
              {isLoading && onCancelMessage
                ? 'Esc veya Durdur ile iptal edip metni geri alabilirsiniz'
                : deepThink
                  ? 'Hydrogen Uzman Modu'
                  : 'Hızlı Yönlendirme Aktif'}
            </span>
            {isLoading && onCancelMessage ? (
              <button
                type="button"
                className="studio-btn studio-btn-danger"
                aria-label="İsteği durdur"
                onClick={onCancelMessage}
                style={{
                  height: 28,
                  padding: '0 12px',
                  fontSize: 12,
                  background: 'rgba(239, 68, 68, 0.16)',
                  color: '#fca5a5',
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                }}
              >
                <Square size={11} />
                <span>Durdur</span>
              </button>
            ) : (
              <button
                type="submit"
                className="studio-btn studio-btn-primary"
                disabled={isLoading || draft.trim().length === 0}
                style={{ height: 28, padding: '0 12px', fontSize: 12 }}
              >
                <Send size={12} />
                <span>Gönder</span>
              </button>
            )}
          </div>
        </form>
      </div>
        </>
      )}
    </aside>
  );
}
