import { Compass, Sparkles, Sun } from 'lucide-react';

export type RelightMode = 'live' | 'ai';

export interface RelightControlState {
  enabled: boolean;
  mode: RelightMode;
  strength: number;
  lightAngleDeg: number;
  rimColorHex: string;
}

export interface RelightControlsSectionProps {
  layerId: string;
  relightState?: Partial<RelightControlState>;
  isAiProcessing?: boolean;
  onChangeLiveRelight: (patch: Partial<RelightControlState>) => void;
  onTriggerAiRelight: () => void | Promise<void>;
}

const DEFAULT_RELIGHT_STATE: RelightControlState = {
  enabled: true,
  mode: 'live',
  strength: 0.65,
  lightAngleDeg: 45,
  rimColorHex: '#60A5FA',
};

const RIM_COLOR_PRESETS = [
  { hex: '#60A5FA', label: 'Soğuk Mavi Rim' },
  { hex: '#FFB74D', label: 'Sıcak Kehribar Rim' },
  { hex: '#F472B6', label: 'Neon Pembe Rim' },
  { hex: '#FFFFFF', label: 'Nötr Beyaz Rim' },
] as const;

function normalizeStrength(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_RELIGHT_STATE.strength;
  }
  const normalized = value > 1 ? value / 100 : value;
  return Math.max(0, Math.min(1, Number(normalized.toFixed(2))));
}

function normalizeAngleDeg(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_RELIGHT_STATE.lightAngleDeg;
  }
  const wrapped = ((Math.round(value) % 360) + 360) % 360;
  return wrapped;
}

function normalizeHexColor(value: string | undefined): string {
  if (typeof value !== 'string') {
    return DEFAULT_RELIGHT_STATE.rimColorHex;
  }
  const trimmed = value.trim();
  return /^#[0-9A-Fa-f]{6}$/.test(trimmed) ? trimmed.toUpperCase() : DEFAULT_RELIGHT_STATE.rimColorHex;
}

export function RelightControlsSection({
  layerId,
  relightState,
  isAiProcessing = false,
  onChangeLiveRelight,
  onTriggerAiRelight,
}: RelightControlsSectionProps) {
  const enabled = relightState?.enabled ?? DEFAULT_RELIGHT_STATE.enabled;
  const mode: RelightMode = relightState?.mode === 'ai' ? 'ai' : 'live';
  const strength = normalizeStrength(relightState?.strength);
  const strengthPct = Math.round(strength * 100);
  const lightAngleDeg = normalizeAngleDeg(relightState?.lightAngleDeg);
  const rimColorHex = normalizeHexColor(relightState?.rimColorHex);

  const handleStrengthChange = (pct: number) => {
    const clampedPct = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : strengthPct));
    onChangeLiveRelight({
      enabled: true,
      mode: 'live',
      strength: Number((clampedPct / 100).toFixed(2)),
    });
  };

  const handleAngleChange = (deg: number) => {
    const safeDeg = normalizeAngleDeg(deg);
    onChangeLiveRelight({
      enabled: true,
      mode: 'live',
      lightAngleDeg: safeDeg,
    });
  };

  const handleRimColorChange = (hex: string) => {
    const trimmed = hex.trim();
    if (!trimmed) return;
    onChangeLiveRelight({
      enabled: true,
      mode: 'live',
      rimColorHex: trimmed.toUpperCase(),
    });
  };

  return (
    <section
      aria-label="Işık Uyumu ve Relight Kontrolleri"
      data-layer-id={layerId}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 10,
        borderRadius: 'var(--studio-radius-md)',
        background: 'var(--studio-bg-elevated)',
        border: '1px solid var(--studio-border-subtle)',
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Sun size={14} style={{ color: '#fbbf24' }} />
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              color: 'var(--studio-text-primary)',
            }}
          >
            Işık Uyumu (Relight)
          </span>
        </div>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            color: 'var(--studio-text-secondary)',
            cursor: 'pointer',
          }}
        >
          <span className={`studio-badge ${mode === 'ai' ? 'is-ok' : ''}`}>
            {mode === 'ai' ? 'AI 2-Görsel' : 'Live SkSL'}
          </span>
          <input
            type="checkbox"
            aria-label="Canlı Işık Uyumu Aktif"
            checked={enabled}
            onChange={(e) => onChangeLiveRelight({ enabled: e.target.checked })}
            style={{ accentColor: 'var(--studio-accent-blue)' }}
          />
        </label>
      </div>

      {/* Live CIE-LAB / SkSL Slider */}
      <label className="prop-field">
        <span className="prop-label">
          <span>Işık Uyumu Gücü %</span>
          <span>{strengthPct}%</span>
        </span>
        <input
          type="range"
          className="prop-range"
          aria-label="Işık Uyumu Gücü %"
          min={0}
          max={100}
          step={1}
          value={strengthPct}
          onChange={(e) => handleStrengthChange(Number(e.target.value))}
        />
      </label>

      {/* Işık Açısı Kontrolü */}
      <div className="prop-field">
        <span className="prop-label">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Compass size={12} />
            <span>Işık Açısı (°)</span>
          </span>
          <span>{lightAngleDeg}°</span>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="range"
            className="prop-range"
            aria-label="Işık Açısı (°)"
            min={0}
            max={360}
            step={1}
            value={lightAngleDeg}
            onChange={(e) => handleAngleChange(Number(e.target.value))}
          />
          <input
            type="number"
            className="prop-input"
            aria-label="Işık Açısı Derece"
            min={0}
            max={360}
            value={lightAngleDeg}
            style={{ width: 64, flexShrink: 0 }}
            onChange={(e) => handleAngleChange(Number(e.target.value))}
          />
        </div>
      </div>

      {/* Rim Işık Rengi */}
      <div className="prop-field">
        <span className="prop-label">Rim Işık Rengi</span>
        <div className="prop-color-row">
          <input
            type="color"
            className="prop-color-picker"
            aria-label="Rim Işık Rengi"
            value={rimColorHex}
            onChange={(e) => handleRimColorChange(e.target.value)}
          />
          <input
            type="text"
            className="prop-input"
            aria-label="Rim Işık Rengi Hex"
            value={rimColorHex}
            onChange={(e) => handleRimColorChange(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
          {RIM_COLOR_PRESETS.map((preset) => {
            const isSelected = rimColorHex.toUpperCase() === preset.hex;
            return (
              <button
                key={preset.hex}
                type="button"
                title={preset.label}
                aria-label={preset.label}
                aria-pressed={isSelected}
                onClick={() => handleRimColorChange(preset.hex)}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 999,
                  border: isSelected
                    ? '2px solid #ffffff'
                    : '1px solid var(--studio-border-strong)',
                  backgroundColor: preset.hex,
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            );
          })}
        </div>
      </div>

      {/* 2-Görsel AI Photoreal Relight Düğmesi */}
      <button
        type="button"
        className="studio-btn studio-btn-primary"
        style={{ width: '100%', height: 32, marginTop: 2 }}
        disabled={isAiProcessing}
        onClick={() => void onTriggerAiRelight()}
      >
        <Sparkles size={13} />
        <span>AI Photoreal Relight (2 Görsel)</span>
      </button>
    </section>
  );
}
