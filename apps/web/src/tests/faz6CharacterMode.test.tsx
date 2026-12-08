import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LayerNode } from '@otoresim/shared-schema';
import {
  CharacterModePanel,
  HAND_GRIP_CONTEXT_SCALE,
  POSE_GUIDE_COLORS,
  POSE_SKETCH_PRESETS,
  buildCharacterScenePresetLayers,
  computeHandGripCropBox,
  type AddPropLayerRequest,
  type HandGripStitchRequest,
  type PoseGuideStroke,
  type PosePresetId,
  type PropLayerTransformPatch,
} from '../components/modes/CharacterModePanel.js';

describe('OtoResim Faz 6 Karakter Poz Şablonları ve Katman Üreticisi (T27)', () => {
  it('defines hero_sword_stance, archer_aim, and mage_staff with Red right arm, Green left arm, and Blue prop axis strokes', () => {
    expect(POSE_SKETCH_PRESETS.map((preset) => preset.id)).toEqual([
      'hero_sword_stance',
      'archer_aim',
      'mage_staff',
    ]);

    for (const preset of POSE_SKETCH_PRESETS) {
      const rightArm = preset.guideStrokes.find((s) => s.role === 'right_arm');
      const leftArm = preset.guideStrokes.find((s) => s.role === 'left_arm');
      const propAxis = preset.guideStrokes.find((s) => s.role === 'prop_axis');

      expect(rightArm).toBeDefined();
      expect(rightArm?.colorHex).toBe('#FF0000');
      expect(rightArm?.label).toBe('Sağ Kol');
      expect(rightArm?.points.length).toBeGreaterThanOrEqual(2);

      expect(leftArm).toBeDefined();
      expect(leftArm?.colorHex).toBe('#00C853');
      expect(leftArm?.label).toBe('Sol Kol');
      expect(leftArm?.points.length).toBeGreaterThanOrEqual(2);

      expect(propAxis).toBeDefined();
      expect(propAxis?.colorHex).toBe('#0066FF');
      expect(propAxis?.label).toBe('Silah/Aksesuar');
      expect(propAxis?.points.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('builds guide, base, and independent prop_sword/prop_accessory layers while preserving pose guide colors', () => {
    const heroLayers = buildCharacterScenePresetLayers('hero_sword_stance');
    expect(heroLayers).toHaveLength(3);

    const guideLayer = heroLayers.find((layer) => layer.semanticRole === 'character_pose_guide');
    const baseLayer = heroLayers.find((layer) => layer.semanticRole === 'character_base');
    const swordLayer = heroLayers.find((layer) => layer.semanticRole === 'prop_sword');

    expect(guideLayer).toBeDefined();
    expect(guideLayer?.type).toBe('sketch_guide');
    const strokes = (guideLayer?.data?.guideStrokes ?? []) as PoseGuideStroke[];
    expect(strokes).toHaveLength(3);
    expect(strokes.find((s) => s.role === 'right_arm')?.colorHex).toBe(
      POSE_GUIDE_COLORS.right_arm,
    );
    expect(strokes.find((s) => s.role === 'left_arm')?.colorHex).toBe(
      POSE_GUIDE_COLORS.left_arm,
    );
    expect(strokes.find((s) => s.role === 'prop_axis')?.colorHex).toBe(
      POSE_GUIDE_COLORS.prop_axis,
    );

    expect(baseLayer).toBeDefined();
    expect(baseLayer?.type).toBe('raster');

    // Independent prop layer check (must remain unlocked & separately movable/rotatable)
    expect(swordLayer).toBeDefined();
    expect(swordLayer?.type).toBe('raster');
    expect(swordLayer?.semanticRole).toBe('prop_sword');
    expect(swordLayer?.locked).toBe(false);
    expect(swordLayer?.data?.independentProp).toBe(true);
    expect(swordLayer?.id).not.toBe(baseLayer?.id);

    // Archer & Mage presets produce independent prop_accessory layers
    const archerLayers = buildCharacterScenePresetLayers('archer_aim');
    expect(archerLayers.find((l) => l.semanticRole === 'prop_accessory')).toBeDefined();

    const mageLayers = buildCharacterScenePresetLayers('mage_staff');
    expect(mageLayers.find((l) => l.semanticRole === 'prop_accessory')).toBeDefined();
  });

  it('computes 1.6x center-preserving hand grip context crop box clamped to canvas bounds', () => {
    expect(computeHandGripCropBox([96, 96, 40, 40], 256, 256, HAND_GRIP_CONTEXT_SCALE)).toEqual([
      84, 84, 64, 64,
    ]);
    // Edge clamping near top-left
    expect(computeHandGripCropBox([4, 6, 40, 40], 256, 256, HAND_GRIP_CONTEXT_SCALE)).toEqual([
      0, 0, 64, 64,
    ]);
  });
});

describe('OtoResim Faz 6 CharacterModePanel UI ve Eline Oturt Sihirbazı (T27)', () => {
  it('applies pose preset, edits independent prop angle & scale, adds accessory, and fires Eline Oturt with 1.6x hand bbox', () => {
    const onApplyPosePreset = vi.fn<(presetId: PosePresetId) => void>();
    const onUpdatePropTransform =
      vi.fn<(layerId: string, patch: PropLayerTransformPatch) => void>();
    const onAddPropLayer = vi.fn<(spec: AddPropLayerRequest) => void>();
    const onStitchHandGrip = vi.fn<(request: HandGripStitchRequest) => void>();
    const onSelectLayer = vi.fn<(layerId: string) => void>();
    const onToggleLayerVisible = vi.fn<(layerId: string) => void>();

    function CharacterPanelHarness() {
      const [layers, setLayers] = useState<LayerNode[]>([]);
      const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);

      return (
        <CharacterModePanel
          layers={layers}
          selectedLayerId={selectedLayerId}
          canvasWidth={256}
          canvasHeight={256}
          onApplyPosePreset={(presetId) => {
            onApplyPosePreset(presetId);
            const created = buildCharacterScenePresetLayers(presetId);
            setLayers(created);
            setSelectedLayerId(created[2]?.id ?? null);
          }}
          onSelectLayer={(layerId) => {
            setSelectedLayerId(layerId);
            onSelectLayer(layerId);
          }}
          onToggleLayerVisible={(layerId) => {
            setLayers((prev) =>
              prev.map((layer) =>
                layer.id === layerId ? { ...layer, visible: !layer.visible } : layer,
              ),
            );
            onToggleLayerVisible(layerId);
          }}
          onUpdatePropTransform={(layerId, patch) => {
            onUpdatePropTransform(layerId, patch);
            setLayers((prev) =>
              prev.map((layer) =>
                layer.id === layerId
                  ? {
                      ...layer,
                      transform: {
                        ...layer.transform,
                        ...(patch.rotationDeg !== undefined
                          ? { rotationDeg: patch.rotationDeg }
                          : {}),
                        ...(patch.scaleX !== undefined ? { scaleX: patch.scaleX } : {}),
                        ...(patch.scaleY !== undefined ? { scaleY: patch.scaleY } : {}),
                      },
                    }
                  : layer,
              ),
            );
          }}
          onAddPropLayer={(spec) => {
            onAddPropLayer(spec);
            const nextId = `prop_accessory_${layers.length + 1}`;
            setLayers((prev) => [
              ...prev,
              {
                id: nextId,
                name: spec.name,
                type: 'raster',
                semanticRole: spec.semanticRole,
                visible: true,
                locked: false,
                opacity: 1,
                blendMode: 'normal',
                transform: { x: 120, y: 120, scaleX: 1, scaleY: 1, rotationDeg: 0 },
                data: { independentProp: true },
              },
            ]);
          }}
          onStitchHandGrip={onStitchHandGrip}
        />
      );
    }

    render(<CharacterPanelHarness />);

    const panel = screen.getByRole('region', { name: 'Karakter Tasarım Stüdyosu' });
    expect(panel).toBeInTheDocument();

    // Verify color legend displays Red right arm, Green left arm, Blue prop axis
    const legend = within(panel).getByLabelText('Renk Kodlu Poz Rehberi');
    expect(within(legend).getByText('Sağ Kol').parentElement).toHaveAttribute(
      'data-pose-color',
      '#FF0000',
    );
    expect(within(legend).getByText('Sol Kol').parentElement).toHaveAttribute(
      'data-pose-color',
      '#00C853',
    );
    expect(within(legend).getByText('Silah/Aksesuar').parentElement).toHaveAttribute(
      'data-pose-color',
      '#0066FF',
    );

    // Select hero_sword_stance card & click "Poz Eskizi Oluştur"
    const heroPresetBtn = within(panel).getByRole('button', {
      name: /Kahraman Kılıç Duruşu/i,
    });
    fireEvent.click(heroPresetBtn);
    expect(heroPresetBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(panel).getByRole('button', { name: 'Poz Eskizi Oluştur' }));
    expect(onApplyPosePreset).toHaveBeenCalledTimes(1);
    expect(onApplyPosePreset).toHaveBeenCalledWith('hero_sword_stance');

    // Separate prop manager displays independent prop_sword layer
    const propList = within(panel).getByRole('list', { name: 'Aksesuar Katmanları' });
    const propItems = within(propList).getAllByRole('listitem');
    expect(propItems).toHaveLength(1);
    expect(propItems[0]).toHaveAttribute('data-semantic-role', 'prop_sword');

    // Edit independent prop angle & scale sliders
    const angleSlider = within(propList).getByLabelText('Kılıç (Bağımsız Katman) açısı');
    fireEvent.change(angleSlider, { target: { value: '35' } });
    expect(onUpdatePropTransform).toHaveBeenCalledWith('prop_sword', { rotationDeg: 35 });

    const scaleSlider = within(propList).getByLabelText('Kılıç (Bağımsız Katman) ölçeği');
    fireEvent.change(scaleSlider, { target: { value: '1.25' } });
    expect(onUpdatePropTransform).toHaveBeenCalledWith('prop_sword', {
      scaleX: 1.25,
      scaleY: 1.25,
    });

    // Add a second independent accessory via "Aksesuar Ekle"
    fireEvent.click(within(panel).getByRole('button', { name: /Aksesuar Ekle/i }));
    expect(onAddPropLayer).toHaveBeenCalledTimes(1);
    expect(within(propList).getAllByRole('listitem')).toHaveLength(2);

    // Configure hand bounding box (96, 96, 40, 40) -> 1.6x context crop [84, 84, 64, 64]
    fireEvent.change(within(panel).getByLabelText('El Kutusu X'), { target: { value: '96' } });
    fireEvent.change(within(panel).getByLabelText('El Kutusu Y'), { target: { value: '96' } });
    fireEvent.change(within(panel).getByLabelText('El Kutusu Genişlik'), {
      target: { value: '40' },
    });
    fireEvent.change(within(panel).getByLabelText('El Kutusu Yükseklik'), {
      target: { value: '40' },
    });
    fireEvent.change(within(panel).getByLabelText('El Kavrama İpucu'), {
      target: { value: 'Parmakları kılıç kabzasına sıkıca sar' },
    });

    expect(within(panel).getByTestId('hand-grip-crop-preview')).toHaveTextContent(
      '1.6x Kırpma: [84, 84, 64×64]',
    );

    // Fire "Eline Oturt (1.6x Kırp-Oturt)" CTA
    fireEvent.click(
      within(panel).getByRole('button', { name: /Eline Oturt \(1\.6x Kırp-Oturt\)/i }),
    );

    expect(onStitchHandGrip).toHaveBeenCalledTimes(1);
    expect(onStitchHandGrip).toHaveBeenCalledWith({
      targetLayerId: 'character_base',
      propLayerId: 'prop_sword',
      handBbox: [96, 96, 40, 40],
      contextCropBox: [84, 84, 64, 64],
      contextScale: 1.6,
      prompt: 'Parmakları kılıç kabzasına sıkıca sar',
    });
  });
});
