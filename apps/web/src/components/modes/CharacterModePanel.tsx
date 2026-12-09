import { useEffect, useMemo, useState } from 'react';
import type { LayerNode } from '@otoresim/shared-schema';
import {
  Crosshair,
  Eye,
  EyeOff,
  Hand,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Sword,
  User,
  Wand2,
} from 'lucide-react';

export const CHARACTER_CANVAS_WIDTH = 1536;
export const CHARACTER_CANVAS_HEIGHT = 1536;
export const HAND_GRIP_CONTEXT_SCALE = 1.6;

export const POSE_GUIDE_COLORS = {
  right_arm: '#FF0000',
  left_arm: '#00C853',
  prop_axis: '#0066FF',
} as const;

export type PoseStrokeRole = keyof typeof POSE_GUIDE_COLORS;
export type PoseGuideColorHex = (typeof POSE_GUIDE_COLORS)[PoseStrokeRole];
export type PosePresetId = 'hero_sword_stance' | 'archer_aim' | 'mage_staff';
export type CharacterPropSemanticRole = 'prop_sword' | 'prop_accessory';
export type HandBoundingBox = [number, number, number, number];

export interface PoseColorLegendItem {
  role: PoseStrokeRole;
  colorHex: PoseGuideColorHex;
  label: string;
  promptLabel: string;
}

export const POSE_COLOR_LEGEND: readonly PoseColorLegendItem[] = [
  {
    role: 'right_arm',
    colorHex: '#FF0000',
    label: 'Sağ Kol',
    promptLabel: 'right_arm',
  },
  {
    role: 'left_arm',
    colorHex: '#00C853',
    label: 'Sol Kol',
    promptLabel: 'left_arm',
  },
  {
    role: 'prop_axis',
    colorHex: '#0066FF',
    label: 'Silah/Aksesuar',
    promptLabel: 'prop_axis',
  },
] as const;

export interface PoseStrokePoint {
  x: number;
  y: number;
  pressure: number;
}

export interface PoseGuideStroke {
  id: string;
  role: PoseStrokeRole;
  label: string;
  colorHex: PoseGuideColorHex;
  strokeSize: number;
  points: readonly PoseStrokePoint[];
}

export interface PoseSketchPreset {
  id: PosePresetId;
  name: string;
  subtitle: string;
  description: string;
  propSemanticRole: CharacterPropSemanticRole;
  propName: string;
  propDefaultRotationDeg: number;
  propDefaultScale: number;
  propDefaultPosition: { x: number; y: number };
  defaultHandBbox: HandBoundingBox;
  defaultGripPrompt: string;
  guideStrokes: readonly PoseGuideStroke[];
}

export const POSE_SKETCH_PRESETS: readonly PoseSketchPreset[] = [
  {
    id: 'hero_sword_stance',
    name: 'Kahraman Kılıç Duruşu',
    subtitle: 'Sağ elde ileri açılı kılıç, sol kol denge pozunda',
    description:
      'Kırmızı sağ kol ileri uzanır, yeşil sol kol dengeyi korur, mavi kılıç ekseni çapraz yukarı yükselir.',
    propSemanticRole: 'prop_sword',
    propName: 'Kılıç (Bağımsız Katman)',
    propDefaultRotationDeg: -28,
    propDefaultScale: 1,
    propDefaultPosition: { x: 960, y: 460 },
    defaultHandBbox: [920, 620, 180, 180],
    defaultGripPrompt:
      'Parmakları kılıç kabzası etrafında doğal şekilde sar, üst parmak ışık geçişini koru',
    guideStrokes: [
      {
        id: 'hero_right_arm',
        role: 'right_arm',
        label: 'Sağ Kol',
        colorHex: '#FF0000',
        strokeSize: 14,
        points: [
          { x: 860, y: 560, pressure: 1 },
          { x: 950, y: 640, pressure: 0.95 },
          { x: 1010, y: 710, pressure: 0.9 },
        ],
      },
      {
        id: 'hero_left_arm',
        role: 'left_arm',
        label: 'Sol Kol',
        colorHex: '#00C853',
        strokeSize: 14,
        points: [
          { x: 680, y: 560, pressure: 1 },
          { x: 580, y: 690, pressure: 0.95 },
          { x: 520, y: 790, pressure: 0.9 },
        ],
      },
      {
        id: 'hero_prop_axis',
        role: 'prop_axis',
        label: 'Silah/Aksesuar',
        colorHex: '#0066FF',
        strokeSize: 12,
        points: [
          { x: 970, y: 790, pressure: 1 },
          { x: 1010, y: 710, pressure: 1 },
          { x: 1190, y: 350, pressure: 0.95 },
        ],
      },
    ],
  },
  {
    id: 'archer_aim',
    name: 'Okçu Nişan Duruşu',
    subtitle: 'Sol kol yay tutuşunda, sağ kol kirişi geriyor',
    description:
      'Yeşil sol kol öne uzanarak yayı sabitler, kırmızı sağ kol kirişi çene hizasına çeker, mavi yay ekseni dikey hizalanır.',
    propSemanticRole: 'prop_accessory',
    propName: 'Yay & Ok (Bağımsız Katman)',
    propDefaultRotationDeg: 8,
    propDefaultScale: 1,
    propDefaultPosition: { x: 460, y: 440 },
    defaultHandBbox: [460, 520, 170, 170],
    defaultGripPrompt:
      'Sol el parmaklarını yay gövdesine sıkıca oturt, sağ el kiriş tutuşunu doğal koru',
    guideStrokes: [
      {
        id: 'archer_right_arm',
        role: 'right_arm',
        label: 'Sağ Kol',
        colorHex: '#FF0000',
        strokeSize: 14,
        points: [
          { x: 830, y: 550, pressure: 1 },
          { x: 960, y: 520, pressure: 0.95 },
          { x: 850, y: 580, pressure: 0.9 },
        ],
      },
      {
        id: 'archer_left_arm',
        role: 'left_arm',
        label: 'Sol Kol',
        colorHex: '#00C853',
        strokeSize: 14,
        points: [
          { x: 690, y: 560, pressure: 1 },
          { x: 590, y: 590, pressure: 0.95 },
          { x: 520, y: 610, pressure: 0.9 },
        ],
      },
      {
        id: 'archer_prop_axis',
        role: 'prop_axis',
        label: 'Silah/Aksesuar',
        colorHex: '#0066FF',
        strokeSize: 12,
        points: [
          { x: 530, y: 360, pressure: 1 },
          { x: 510, y: 610, pressure: 1 },
          { x: 540, y: 860, pressure: 0.95 },
        ],
      },
    ],
  },
  {
    id: 'mage_staff',
    name: 'Büyücü Asa Duruşu',
    subtitle: 'Sağ el yüksekte asa kavrıyor, sol kol büyü odağı oluşturuyor',
    description:
      'Kırmızı sağ kol asayı omuz hizasında kavrar, yeşil sol kol büyü enerjisi için açılır, mavi asa ekseni dikey-diyagonal uzanır.',
    propSemanticRole: 'prop_accessory',
    propName: 'Büyü Asası (Bağımsız Katman)',
    propDefaultRotationDeg: -12,
    propDefaultScale: 1.05,
    propDefaultPosition: { x: 960, y: 310 },
    defaultHandBbox: [910, 540, 180, 180],
    defaultGripPrompt:
      'Sağ el parmaklarını büyü asasının gövdesine doğal ışık yansımasıyla oturt',
    guideStrokes: [
      {
        id: 'mage_right_arm',
        role: 'right_arm',
        label: 'Sağ Kol',
        colorHex: '#FF0000',
        strokeSize: 14,
        points: [
          { x: 850, y: 560, pressure: 1 },
          { x: 940, y: 620, pressure: 0.95 },
          { x: 1000, y: 630, pressure: 0.9 },
        ],
      },
      {
        id: 'mage_left_arm',
        role: 'left_arm',
        label: 'Sol Kol',
        colorHex: '#00C853',
        strokeSize: 14,
        points: [
          { x: 670, y: 560, pressure: 1 },
          { x: 560, y: 640, pressure: 0.95 },
          { x: 490, y: 560, pressure: 0.9 },
        ],
      },
      {
        id: 'mage_prop_axis',
        role: 'prop_axis',
        label: 'Silah/Aksesuar',
        colorHex: '#0066FF',
        strokeSize: 12,
        points: [
          { x: 1060, y: 290, pressure: 1 },
          { x: 1000, y: 630, pressure: 1 },
          { x: 930, y: 1140, pressure: 0.95 },
        ],
      },
    ],
  },
] as const;

export function findPoseSketchPreset(presetId: PosePresetId): PoseSketchPreset {
  return (
    POSE_SKETCH_PRESETS.find((preset) => preset.id === presetId) ?? POSE_SKETCH_PRESETS[0]
  );
}

/**
 * Computes the 1.6x context crop box around `handBbox` while keeping its center fixed
 * and clamping cleanly to `[0, canvasWidth] x [0, canvasHeight]`.
 */
export function computeHandGripCropBox(
  handBbox: HandBoundingBox,
  canvasWidth = CHARACTER_CANVAS_WIDTH,
  canvasHeight = CHARACTER_CANVAS_HEIGHT,
  scale = HAND_GRIP_CONTEXT_SCALE,
): HandBoundingBox {
  const safeCanvasW = Math.max(1, Math.round(canvasWidth));
  const safeCanvasH = Math.max(1, Math.round(canvasHeight));
  const [rawX, rawY, rawW, rawH] = handBbox;
  const x = Number.isFinite(rawX) ? rawX : 0;
  const y = Number.isFinite(rawY) ? rawY : 0;
  const w = Math.max(1, Number.isFinite(rawW) ? rawW : 1);
  const h = Math.max(1, Number.isFinite(rawH) ? rawH : 1);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : HAND_GRIP_CONTEXT_SCALE;

  const centerX = x + w / 2;
  const centerY = y + h / 2;
  const cw = Math.min(safeCanvasW, Math.max(1, Math.round(w * safeScale)));
  const ch = Math.min(safeCanvasH, Math.max(1, Math.round(h * safeScale)));
  const cx = Math.max(0, Math.min(safeCanvasW - cw, Math.round(centerX - cw / 2)));
  const cy = Math.max(0, Math.min(safeCanvasH - ch, Math.round(centerY - ch / 2)));

  return [cx, cy, cw, ch];
}

/**
 * Deterministically builds 3 character studio scene layers for a pose preset:
 * 1. `character_pose_guide` (`sketch_guide`) with Red Right Arm, Green Left Arm, Blue Prop Axis strokes
 * 2. `character_base` (`raster`) for the character body
 * 3. Independent prop/accessory layer (`prop_sword` or `prop_accessory`) that stays separately movable/rotatable
 */
export function buildCharacterScenePresetLayers(presetId: PosePresetId): LayerNode[] {
  const preset = findPoseSketchPreset(presetId);

  const clonedStrokes = preset.guideStrokes.map((stroke) => ({
    ...stroke,
    points: stroke.points.map((pt) => ({ ...pt })),
  }));

  const sketchSegments = clonedStrokes.map((stroke) => ({
    id: stroke.id,
    semanticRole: stroke.role,
    colorHex: stroke.colorHex,
    strokeSize: stroke.strokeSize,
    points: stroke.points.map((pt) => ({ ...pt })),
  }));

  return [
    {
      id: 'character_pose_guide',
      name: `Poz Eskizi · ${preset.name}`,
      type: 'sketch_guide',
      semanticRole: 'character_pose_guide',
      visible: true,
      locked: false,
      opacity: 0.9,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        presetId: preset.id,
        sketchSemanticColor: POSE_GUIDE_COLORS.right_arm,
        legend: POSE_COLOR_LEGEND.map((item) => ({ ...item })),
        guideStrokes: clonedStrokes,
        segments: sketchSegments,
      },
    },
    {
      id: 'character_base',
      name: 'Karakter Ana Katmanı',
      type: 'raster',
      semanticRole: 'character_base',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: {
        presetId: preset.id,
        width: CHARACTER_CANVAS_WIDTH,
        height: CHARACTER_CANVAS_HEIGHT,
        fillHex: '#1E293B',
        placeholderKind: 'character_body',
        defaultHandBbox: [...preset.defaultHandBbox],
      },
    },
    {
      id: preset.propSemanticRole,
      name: preset.propName,
      type: 'raster',
      semanticRole: preset.propSemanticRole,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: {
        x: preset.propDefaultPosition.x,
        y: preset.propDefaultPosition.y,
        scaleX: preset.propDefaultScale,
        scaleY: preset.propDefaultScale,
        rotationDeg: preset.propDefaultRotationDeg,
      },
      data: {
        presetId: preset.id,
        independentProp: true,
        propCategory: preset.propSemanticRole === 'prop_sword' ? 'sword' : 'accessory',
        accentHex: POSE_GUIDE_COLORS.prop_axis,
        width: 320,
        height: 640,
      },
    },
  ];
}

export interface PropLayerTransformPatch {
  rotationDeg?: number;
  scaleX?: number;
  scaleY?: number;
}

export interface AddPropLayerRequest {
  name: string;
  semanticRole: CharacterPropSemanticRole;
}

export interface HandGripStitchRequest {
  targetLayerId: string;
  propLayerId: string;
  handBbox: HandBoundingBox;
  contextCropBox: HandBoundingBox;
  contextScale: number;
  prompt: string;
}

export interface GenerateCharacterFromPoseRequest {
  presetId: PosePresetId;
  characterPrompt: string;
  propPrompt?: string;
}

export interface CharacterModePanelProps {
  layers: readonly LayerNode[];
  selectedLayerId: string | null;
  activePresetId?: PosePresetId;
  canvasWidth?: number;
  canvasHeight?: number;
  isStitching?: boolean;
  isGeneratingFromPose?: boolean;
  onApplyPosePreset: (presetId: PosePresetId) => void;
  onGenerateCharacterFromPose?: (request: GenerateCharacterFromPoseRequest) => void | Promise<void>;
  onSelectLayer?: (layerId: string) => void;
  onToggleLayerVisible?: (layerId: string) => void;
  onUpdatePropTransform?: (layerId: string, patch: PropLayerTransformPatch) => void;
  onAddPropLayer?: (spec: AddPropLayerRequest) => void;
  onStitchHandGrip: (request: HandGripStitchRequest) => void;
}

function isPropLayer(layer: LayerNode): boolean {
  const role = layer.semanticRole ?? '';
  return (
    role.startsWith('prop_') ||
    layer.id.startsWith('prop_') ||
    layer.data?.independentProp === true
  );
}

function inferActivePresetId(layers: readonly LayerNode[]): PosePresetId | null {
  for (const layer of layers) {
    const raw = layer.data?.presetId;
    if (raw === 'hero_sword_stance' || raw === 'archer_aim' || raw === 'mage_staff') {
      return raw;
    }
  }
  return null;
}

function resolveTargetCharacterLayerId(layers: readonly LayerNode[]): string {
  const explicitBase = layers.find(
    (layer) => layer.semanticRole === 'character_base' || layer.id === 'character_base',
  );
  if (explicitBase) {
    return explicitBase.id;
  }
  const nonPropRaster = layers.find(
    (layer) => !isPropLayer(layer) && layer.type !== 'sketch_guide',
  );
  return nonPropRaster?.id ?? 'character_base';
}

function parseFiniteInt(raw: string, fallback: number, min = 0): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.round(parsed));
}

export function CharacterModePanel({
  layers,
  selectedLayerId,
  activePresetId,
  canvasWidth = CHARACTER_CANVAS_WIDTH,
  canvasHeight = CHARACTER_CANVAS_HEIGHT,
  isStitching = false,
  isGeneratingFromPose = false,
  onApplyPosePreset,
  onGenerateCharacterFromPose,
  onSelectLayer,
  onToggleLayerVisible,
  onUpdatePropTransform,
  onAddPropLayer,
  onStitchHandGrip,
}: CharacterModePanelProps) {
  const inferredPresetId = activePresetId ?? inferActivePresetId(layers) ?? 'hero_sword_stance';
  const [selectedPresetId, setSelectedPresetId] = useState<PosePresetId>(inferredPresetId);

  useEffect(() => {
    if (activePresetId) {
      setSelectedPresetId(activePresetId);
    }
  }, [activePresetId]);

  const activePreset = useMemo(
    () => findPoseSketchPreset(selectedPresetId),
    [selectedPresetId],
  );

  const [handX, setHandX] = useState<number>(activePreset.defaultHandBbox[0]);
  const [handY, setHandY] = useState<number>(activePreset.defaultHandBbox[1]);
  const [handW, setHandW] = useState<number>(activePreset.defaultHandBbox[2]);
  const [handH, setHandH] = useState<number>(activePreset.defaultHandBbox[3]);
  const [gripPrompt, setGripPrompt] = useState<string>(activePreset.defaultGripPrompt);
  const [characterPrompt, setCharacterPrompt] = useState<string>(
    'Zırhlı fantastik savaşçı karakter, tam boy, yüksek detay',
  );
  const [propPrompt, setPropPrompt] = useState<string>('Parlayan rünlü çelik kılıç');

  const propLayers = useMemo(() => layers.filter(isPropLayer), [layers]);
  const targetCharacterLayerId = useMemo(
    () => resolveTargetCharacterLayerId(layers),
    [layers],
  );

  const [explicitPropLayerId, setExplicitPropLayerId] = useState<string | null>(null);

  const activePropLayerId = useMemo(() => {
    if (explicitPropLayerId && propLayers.some((layer) => layer.id === explicitPropLayerId)) {
      return explicitPropLayerId;
    }
    if (selectedLayerId && propLayers.some((layer) => layer.id === selectedLayerId)) {
      return selectedLayerId;
    }
    return propLayers[0]?.id ?? null;
  }, [explicitPropLayerId, propLayers, selectedLayerId]);

  const handBbox: HandBoundingBox = useMemo(
    () => [
      Math.max(0, Math.round(handX)),
      Math.max(0, Math.round(handY)),
      Math.max(16, Math.round(handW)),
      Math.max(16, Math.round(handH)),
    ],
    [handX, handY, handW, handH],
  );

  const contextCropBox = useMemo(
    () =>
      computeHandGripCropBox(
        handBbox,
        canvasWidth,
        canvasHeight,
        HAND_GRIP_CONTEXT_SCALE,
      ),
    [handBbox, canvasWidth, canvasHeight],
  );

  const handleSelectPreset = (preset: PoseSketchPreset) => {
    setSelectedPresetId(preset.id);
    setHandX(preset.defaultHandBbox[0]);
    setHandY(preset.defaultHandBbox[1]);
    setHandW(preset.defaultHandBbox[2]);
    setHandH(preset.defaultHandBbox[3]);
    setGripPrompt(preset.defaultGripPrompt);
    if (preset.id === 'archer_aim') {
      setPropPrompt('Ahşap uzun yay ve ok');
    } else if (preset.id === 'mage_staff') {
      setPropPrompt('Kristal uçlu büyü asası');
    } else {
      setPropPrompt('Parlayan rünlü çelik kılıç');
    }
  };

  const handleGenerateFromPoseClick = () => {
    if (isGeneratingFromPose) return;
    onGenerateCharacterFromPose?.({
      presetId: activePreset.id,
      characterPrompt:
        characterPrompt.trim() || 'Zırhlı fantastik savaşçı karakter, tam boy, yüksek detay',
      propPrompt: propPrompt.trim() || undefined,
    });
  };

  const handleAddPropClick = () => {
    const nextIndex = propLayers.length + 1;
    onAddPropLayer?.({
      name: `Aksesuar ${nextIndex}`,
      semanticRole: 'prop_accessory',
    });
  };

  const handleStitchClick = () => {
    if (!activePropLayerId || isStitching) {
      return;
    }
    onStitchHandGrip({
      targetLayerId: targetCharacterLayerId,
      propLayerId: activePropLayerId,
      handBbox,
      contextCropBox,
      contextScale: HAND_GRIP_CONTEXT_SCALE,
      prompt: gripPrompt.trim() || activePreset.defaultGripPrompt,
    });
  };

  return (
    <section
      aria-label="Karakter Tasarım Stüdyosu"
      className="panel-section"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 12,
        background: 'var(--studio-bg-surface)',
        color: 'var(--studio-text-primary)',
        borderBottom: '1px solid var(--studio-border-subtle)',
        overflowY: 'auto',
      }}
    >
      {/* Panel Başlığı */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <User size={14} style={{ color: 'var(--studio-accent-blue)' }} />
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--studio-text-primary)',
            }}
          >
            Karakter Tasarım Stüdyosu
          </span>
        </div>
        <span className="studio-badge">
          {canvasWidth}×{canvasHeight} · {propLayers.length} Aksesuar
        </span>
      </div>

      {/* Renk Kodlu İskelet & Aksesuar Rehberi */}
      <div
        aria-label="Renk Kodlu Poz Rehberi"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          padding: '6px 8px',
          borderRadius: 'var(--studio-radius-md)',
          background: 'var(--studio-bg-input)',
          border: '1px solid var(--studio-border-subtle)',
        }}
      >
        {POSE_COLOR_LEGEND.map((item) => (
          <span
            key={item.role}
            data-pose-role={item.role}
            data-pose-color={item.colorHex}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 10,
              fontWeight: 600,
              color: 'var(--studio-text-secondary)',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 9,
                height: 9,
                borderRadius: 999,
                backgroundColor: item.colorHex,
                border: '1px solid rgba(255, 255, 255, 0.35)',
              }}
            />
            <span>{item.label}</span>
          </span>
        ))}
      </div>

      {/* 1. Poz Şablonları & Poz Eskizi Oluştur */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--studio-text-secondary)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={12} style={{ color: 'var(--studio-accent-blue)' }} />
            <span>Renkli Poz Şablonları</span>
          </span>
          <span style={{ fontSize: 10, color: 'var(--studio-text-muted)' }}>
            {POSE_SKETCH_PRESETS.length} Şablon
          </span>
        </div>

        <div
          role="group"
          aria-label="Karakter Poz Şablonları"
          style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {POSE_SKETCH_PRESETS.map((preset) => {
            const isSelected = preset.id === activePreset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-preset-id={preset.id}
                aria-pressed={isSelected}
                onClick={() => handleSelectPreset(preset)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 'var(--studio-radius-md)',
                  border: isSelected
                    ? '1px solid var(--studio-accent-blue)'
                    : '1px solid var(--studio-border-subtle)',
                  background: isSelected
                    ? 'rgba(59, 130, 246, 0.14)'
                    : 'var(--studio-bg-elevated)',
                  color: 'var(--studio-text-primary)',
                  cursor: 'pointer',
                  transition: 'border-color 0.15s ease, background-color 0.15s ease',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    width: '100%',
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{preset.name}</span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {preset.guideStrokes.map((stroke) => (
                      <span
                        key={stroke.id}
                        aria-hidden="true"
                        title={`${stroke.label}: ${stroke.colorHex}`}
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 999,
                          backgroundColor: stroke.colorHex,
                          border: '1px solid rgba(255, 255, 255, 0.25)',
                        }}
                      />
                    ))}
                    <span className="studio-badge" style={{ height: 18, fontSize: 10 }}>
                      {preset.propSemanticRole}
                    </span>
                  </div>
                </div>
                <span style={{ fontSize: 11, color: 'var(--studio-text-secondary)' }}>
                  {preset.subtitle}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="studio-btn studio-btn-primary"
          style={{ width: '100%', height: 32 }}
          onClick={() => onApplyPosePreset(activePreset.id)}
        >
          <Wand2 size={13} />
          <span>Poz Eskizi Oluştur</span>
        </button>
      </div>

      {/* 1.5 Pozdan AI Karakter & Eşya Üret */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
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
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--studio-text-primary)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={12} style={{ color: 'var(--studio-accent-indigo)' }} />
            <span>Pozdan AI Karakter &amp; Eşya Üret</span>
          </span>
        </div>

        <label className="prop-field">
          <span className="prop-label">Karakter Açıklaması</span>
          <input
            type="text"
            className="prop-input"
            aria-label="Karakter Açıklaması"
            value={characterPrompt}
            onChange={(e) => setCharacterPrompt(e.target.value)}
            placeholder="Örn. Zırhlı savaşçı, sinematik ışık"
          />
        </label>

        <label className="prop-field">
          <span className="prop-label">Aksesuar / Silah Açıklaması (Ayrı Katman)</span>
          <input
            type="text"
            className="prop-input"
            aria-label="Aksesuar / Silah Açıklaması"
            value={propPrompt}
            onChange={(e) => setPropPrompt(e.target.value)}
            placeholder="Örn. Parlayan rünlü kılıç (boş bırakılabilir)"
          />
        </label>

        <button
          type="button"
          className="studio-btn studio-btn-primary"
          style={{ width: '100%', height: 32 }}
          disabled={isGeneratingFromPose}
          onClick={handleGenerateFromPoseClick}
        >
          {isGeneratingFromPose ? <Loader2 size={13} /> : <Sparkles size={13} />}
          <span>
            {isGeneratingFromPose
              ? 'AI Karakter & Eşya Üretiliyor...'
              : 'Pozdan AI Karakter & Eşya Üret'}
          </span>
        </button>
      </div>

      {/* 2. Bağımsız Aksesuar / Silah Katman Yöneticisi */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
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
              fontWeight: 600,
              color: 'var(--studio-text-secondary)',
            }}
          >
            <Sword size={12} style={{ color: '#0066FF' }} />
            <span>Aksesuar / Silah Katmanları ({propLayers.length})</span>
          </span>

          <button
            type="button"
            className="studio-btn"
            style={{ height: 24, fontSize: 11, padding: '0 8px' }}
            onClick={handleAddPropClick}
          >
            <Plus size={11} />
            <span>Aksesuar Ekle</span>
          </button>
        </div>

        {propLayers.length === 0 ? (
          <div
            style={{
              padding: 10,
              borderRadius: 'var(--studio-radius-md)',
              background: 'var(--studio-bg-input)',
              border: '1px dashed var(--studio-border-strong)',
              textAlign: 'center',
              color: 'var(--studio-text-muted)',
              fontSize: 11,
            }}
          >
            Bağımsız aksesuar katmanı yok. Önce poz eskizi oluşturun veya yeni aksesuar ekleyin.
          </div>
        ) : (
          <div
            role="list"
            aria-label="Aksesuar Katmanları"
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            {propLayers.map((layer) => {
              const isSelected = layer.id === selectedLayerId || layer.id === activePropLayerId;
              const roleLabel = layer.semanticRole ?? layer.id;
              const rotationDeg = Math.round(layer.transform.rotationDeg ?? 0);
              const scaleValue = Number((layer.transform.scaleX ?? 1).toFixed(2));

              return (
                <div
                  key={layer.id}
                  role="listitem"
                  data-layer-id={layer.id}
                  data-semantic-role={roleLabel}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 'var(--studio-radius-md)',
                    border: isSelected
                      ? '1px solid var(--studio-accent-blue)'
                      : '1px solid var(--studio-border-subtle)',
                    background: isSelected
                      ? 'rgba(59, 130, 246, 0.12)'
                      : 'var(--studio-bg-elevated)',
                    opacity: layer.visible ? 1 : 0.6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="layer-action-btn"
                      title={layer.visible ? 'Aksesuarı Gizle' : 'Aksesuarı Göster'}
                      aria-label={layer.visible ? `${layer.name} gizle` : `${layer.name} göster`}
                      aria-pressed={layer.visible}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleLayerVisible?.(layer.id);
                      }}
                    >
                      {layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>

                    <button
                      type="button"
                      aria-label={`${layer.name} seç`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setExplicitPropLayerId(layer.id);
                        onSelectLayer?.(layer.id);
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        padding: 0,
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--studio-text-primary)',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <span
                        className="layer-row-title"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        <Layers size={11} style={{ color: '#0066FF' }} />
                        <span>{layer.name}</span>
                      </span>
                      <span className="layer-row-meta">{roleLabel}</span>
                    </button>
                  </div>

                  {/* Açı & Ölçek Hızlı Kaydırıcıları */}
                  <div className="prop-grid-2">
                    <label className="prop-field">
                      <span className="prop-label">
                        <span>Açı</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{rotationDeg}°</span>
                      </span>
                      <input
                        type="range"
                        className="prop-range"
                        aria-label={`${layer.name} açısı`}
                        min={-180}
                        max={180}
                        step={1}
                        value={rotationDeg}
                        onChange={(e) =>
                          onUpdatePropTransform?.(layer.id, {
                            rotationDeg: Number(e.target.value),
                          })
                        }
                      />
                    </label>

                    <label className="prop-field">
                      <span className="prop-label">
                        <span>Ölçek</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {Math.round(scaleValue * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        className="prop-range"
                        aria-label={`${layer.name} ölçeği`}
                        min={0.25}
                        max={2.5}
                        step={0.05}
                        value={scaleValue}
                        onChange={(e) => {
                          const nextScale = Number(e.target.value);
                          onUpdatePropTransform?.(layer.id, {
                            scaleX: nextScale,
                            scaleY: nextScale,
                          });
                        }}
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Eline Oturt (1.6x Kırp-Oturt) Sihirbazı */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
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
            gap: 6,
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--studio-text-primary)',
            }}
          >
            <Hand size={12} style={{ color: 'var(--studio-accent-indigo)' }} />
            <span>El Kavrama Sihirbazı</span>
          </span>
          <span className="studio-badge" style={{ height: 20, fontSize: 10 }}>
            1.6x Kırp-Oturt
          </span>
        </div>

        {propLayers.length > 0 && (
          <label className="prop-field">
            <span className="prop-label">Kavranacak Aksesuar Katmanı</span>
            <select
              className="prop-select"
              aria-label="Kavranacak Aksesuar Katmanı"
              value={activePropLayerId ?? ''}
              onChange={(e) => setExplicitPropLayerId(e.target.value)}
            >
              {propLayers.map((layer) => (
                <option key={layer.id} value={layer.id}>
                  {layer.name} ({layer.semanticRole ?? layer.id})
                </option>
              ))}
            </select>
          </label>
        )}

        {/* El Sınır Kutusu (x, y, w, h) */}
        <div className="prop-grid-2">
          <label className="prop-field">
            <span className="prop-label">El X (px)</span>
            <input
              type="number"
              className="prop-input"
              aria-label="El Kutusu X"
              min={0}
              max={canvasWidth}
              value={handX}
              onChange={(e) => setHandX(parseFiniteInt(e.target.value, handX, 0))}
            />
          </label>

          <label className="prop-field">
            <span className="prop-label">El Y (px)</span>
            <input
              type="number"
              className="prop-input"
              aria-label="El Kutusu Y"
              min={0}
              max={canvasHeight}
              value={handY}
              onChange={(e) => setHandY(parseFiniteInt(e.target.value, handY, 0))}
            />
          </label>

          <label className="prop-field">
            <span className="prop-label">Genişlik W (px)</span>
            <input
              type="number"
              className="prop-input"
              aria-label="El Kutusu Genişlik"
              min={16}
              max={canvasWidth}
              value={handW}
              onChange={(e) => setHandW(parseFiniteInt(e.target.value, handW, 16))}
            />
          </label>

          <label className="prop-field">
            <span className="prop-label">Yükseklik H (px)</span>
            <input
              type="number"
              className="prop-input"
              aria-label="El Kutusu Yükseklik"
              min={16}
              max={canvasHeight}
              value={handH}
              onChange={(e) => setHandH(parseFiniteInt(e.target.value, handH, 16))}
            />
          </label>
        </div>

        {/* 1.6x Bağlam Kırpma Önizlemesi */}
        <div
          data-testid="hand-grip-crop-preview"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '5px 8px',
            borderRadius: 'var(--studio-radius-sm)',
            background: 'var(--studio-bg-input)',
            border: '1px solid var(--studio-border-subtle)',
            fontSize: 10,
            color: 'var(--studio-text-secondary)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <Crosshair size={11} style={{ color: 'var(--studio-accent-blue)', flexShrink: 0 }} />
          <span>
            1.6x Kırpma: [{contextCropBox[0]}, {contextCropBox[1]}, {contextCropBox[2]}×
            {contextCropBox[3]}] · Dış pikseller korunur
          </span>
        </div>

        <label className="prop-field">
          <span className="prop-label">El Kavrama İpucu (Prompt)</span>
          <input
            type="text"
            className="prop-input"
            aria-label="El Kavrama İpucu"
            value={gripPrompt}
            onChange={(e) => setGripPrompt(e.target.value)}
            placeholder="Örn. Parmakları kılıç kabzası etrafında doğal sar"
          />
        </label>

        <button
          type="button"
          className="studio-btn studio-btn-primary"
          style={{ width: '100%', height: 34 }}
          disabled={!activePropLayerId || isStitching}
          onClick={handleStitchClick}
        >
          <Hand size={13} />
          <span>
            {isStitching ? 'Eline Oturtuluyor...' : 'Eline Oturt (1.6x Kırp-Oturt)'}
          </span>
        </button>
      </div>
    </section>
  );
}
