import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createEmptySceneDocument } from '@otoresim/shared-schema';
import { handleLayerCreate } from '../engine/commands/handlers/layerCommands.js';
import {
  COLOR_SKETCH_LEGEND,
  COLOR_SKETCH_SHORTCUT,
  ColorSketchTool,
} from '../engine/tools/ColorSketchTool.js';
import {
  LayerDecomposeModal,
  type DecomposePreviewLayer,
} from '../components/modals/LayerDecomposeModal.js';
import { RelightControlsSection } from '../components/panels/RelightControlsSection.js';

const SAMPLE_PNG_1X1_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('OtoResim Faz 3 Vision UI — ColorSketchTool, RelightControlsSection & LayerDecomposeModal', () => {
  describe('ColorSketchTool (K)', () => {
    it('defines 5 semantic color legend entries and shortcut K', () => {
      expect(COLOR_SKETCH_SHORTCUT).toBe('K');
      expect(COLOR_SKETCH_LEGEND).toHaveLength(5);

      const byHex = new Map(COLOR_SKETCH_LEGEND.map((entry) => [entry.colorHex, entry]));
      expect(byHex.get('#FF0000')?.semanticRole).toBe('object_focus');
      expect(byHex.get('#0066FF')?.semanticRole).toBe('light_direction');
      expect(byHex.get('#00C853')?.semanticRole).toBe('accessory');
      expect(byHex.get('#FFD600')?.semanticRole).toBe('key_highlight');
      expect(byHex.get('#9C27B0')?.semanticRole).toBe('atmosphere');
    });

    it('captures multi-color semantic strokes (#FF0000, #0066FF) and produces a valid layer.create CommandPayload', () => {
      const tool = new ColorSketchTool('#FF0000', 14);

      // 1) Red object_focus stroke
      tool.startStroke(120, 180, 0.7);
      tool.addPoint(160, 210, 0.85);
      const redSeg = tool.endStroke(200, 240, 0.9);
      expect(redSeg).not.toBeNull();
      expect(redSeg?.colorHex).toBe('#FF0000');
      expect(redSeg?.semanticRole).toBe('object_focus');
      expect(redSeg?.points).toEqual([
        { x: 120, y: 180, pressure: 0.7 },
        { x: 160, y: 210, pressure: 0.85 },
        { x: 200, y: 240, pressure: 0.9 },
      ]);

      // 2) Blue light_direction stroke
      tool.setActiveColor('#0066FF');
      tool.startStroke(40, 40, 1);
      tool.addPoint(140, 140, 1);
      const blueSeg = tool.endStroke(240, 240, 0.8);
      expect(blueSeg?.colorHex).toBe('#0066FF');
      expect(blueSeg?.semanticRole).toBe('light_direction');
      expect(blueSeg?.points).toHaveLength(3);

      const segments = tool.getSegments();
      expect(segments).toHaveLength(2);
      expect(segments.map((s) => s.colorHex)).toEqual(['#FF0000', '#0066FF']);

      // Build layer.create CommandPayload and execute through real CommandBus handler
      const payload = tool.buildAddSketchGuideCommand({
        layerId: 'sketch-faz3-1',
        name: 'Faz 3 Renk Eskizi',
      });
      expect(payload.commandId).toBe('layer.create');
      expect(payload.actor).toBe('user');
      expect(payload.params.type).toBe('sketch_guide');
      expect(payload.params.action).toBe('add_sketch_guide');
      expect(payload.params.sketchSemanticColor).toBe('#0066FF');

      const doc = createEmptySceneDocument('proj-f3', 'Faz 3 Test');
      const result = handleLayerCreate(doc, payload);
      expect(result.nextDoc.layers).toHaveLength(1);
      expect(result.nextDoc.layers[0]?.id).toBe('sketch-faz3-1');
      expect(result.nextDoc.layers[0]?.type).toBe('sketch_guide');
      expect(result.nextDoc.layers[0]?.data?.sketchSemanticColor).toBe('#0066FF');

      // Export payload for /api/vision/sketch-to-layers
      const exported = tool.exportSketchPayload(
        [
          { colorHex: '#FF0000', label: 'Ana Karakter', semanticRole: 'object_focus' },
          { colorHex: '#0066FF', label: 'Ana Işık Oku', semanticRole: 'light_direction' },
        ],
        { projectId: 'proj-f3', width: 1280, height: 720 },
      );
      expect(exported.projectId).toBe('proj-f3');
      expect(exported.sketchPngB64.length).toBeGreaterThan(10);
      expect(exported.width).toBe(1280);
      expect(exported.height).toBe(720);
      expect(exported.segments).toHaveLength(2);
      expect(exported.legend).toHaveLength(2);
      expect(exported.legend[0]?.color_hex).toBe('#FF0000');
      expect(exported.legend[1]?.semantic_role).toBe('light_direction');
    });
  });

  describe('RelightControlsSection', () => {
    it('renders live CIE-LAB / SkSL sliders, rim color picker, and triggers live & AI relight callbacks', () => {
      const onChangeLiveRelight = vi.fn();
      const onTriggerAiRelight = vi.fn();

      render(
        React.createElement(RelightControlsSection, {
          layerId: 'layer-hero-1',
          relightState: {
            enabled: true,
            mode: 'live',
            strength: 0.65,
            lightAngleDeg: 45,
            rimColorHex: '#60A5FA',
          },
          onChangeLiveRelight,
          onTriggerAiRelight,
        }),
      );

      expect(screen.getByText('Işık Uyumu Gücü %')).toBeInTheDocument();
      expect(screen.getByText('65%')).toBeInTheDocument();
      expect(screen.getByText('Işık Açısı (°)')).toBeInTheDocument();
      expect(screen.getByText('Rim Işık Rengi')).toBeInTheDocument();

      const strengthSlider = screen.getByLabelText('Işık Uyumu Gücü %');
      fireEvent.change(strengthSlider, { target: { value: '82' } });
      expect(onChangeLiveRelight).toHaveBeenCalledWith({
        enabled: true,
        mode: 'live',
        strength: 0.82,
      });

      const angleSlider = screen.getByLabelText('Işık Açısı (°)');
      fireEvent.change(angleSlider, { target: { value: '135' } });
      expect(onChangeLiveRelight).toHaveBeenCalledWith({
        enabled: true,
        mode: 'live',
        lightAngleDeg: 135,
      });

      const rimColorPicker = screen.getByLabelText('Rim Işık Rengi');
      fireEvent.change(rimColorPicker, { target: { value: '#ffb74d' } });
      expect(onChangeLiveRelight).toHaveBeenCalledWith({
        enabled: true,
        mode: 'live',
        rimColorHex: '#FFB74D',
      });

      const aiBtn = screen.getByRole('button', { name: /AI Photoreal Relight \(2 Görsel\)/i });
      fireEvent.click(aiBtn);
      expect(onTriggerAiRelight).toHaveBeenCalledTimes(1);
    });
  });

  describe('LayerDecomposeModal', () => {
    it('returns null when closed and decomposes pasted image with toggled candidate labels when open', () => {
      const onClose = vi.fn();
      const onDecompose = vi.fn();

      const closedRender = render(
        React.createElement(LayerDecomposeModal, {
          isOpen: false,
          onClose,
          onDecompose,
        }),
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      closedRender.unmount();

      const previewLayers: DecomposePreviewLayer[] = [
        {
          id: 'dec-fg',
          type: 'foreground_object',
          label: 'Ön Plan Nesne',
          fillMethod: 'original',
          originalPixelPreserved: true,
          rgbaB64: SAMPLE_PNG_1X1_B64,
        },
        {
          id: 'dec-bg',
          type: 'background',
          label: 'Temiz Arka Plan',
          fillMethod: 'opencv',
          rgbaB64: SAMPLE_PNG_1X1_B64,
        },
      ];

      render(
        React.createElement(LayerDecomposeModal, {
          isOpen: true,
          onClose,
          onDecompose,
          isProcessing: false,
          previewLayers,
        }),
      );

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      const submitBtn = screen.getByRole('button', {
        name: /Katmanlara Ayır \(Extract–Erase–Complete\)/i,
      });
      // Disabled before any photo is loaded
      expect(submitBtn).toBeDisabled();

      // Paste base64 image via data-URI input
      const pasteField = screen.getByLabelText('Görsel Base64 veya Data URI yapıştır');
      fireEvent.change(pasteField, {
        target: { value: `data:image/png;base64,${SAMPLE_PNG_1X1_B64}` },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Yapıştır' }));

      // Toggle off "text" candidate label, keep foreground_object + background
      const textCheckbox = screen.getByLabelText('Metin (text)');
      fireEvent.click(textCheckbox);

      expect(submitBtn).not.toBeDisabled();
      fireEvent.click(submitBtn);

      expect(onDecompose).toHaveBeenCalledTimes(1);
      expect(onDecompose).toHaveBeenCalledWith({
        imagePngB64: SAMPLE_PNG_1X1_B64,
        selectedItems: ['foreground_object', 'background'],
      });

      // Verify preview layer badges render cleanly
      expect(screen.getByText('Ön Plan Nesne')).toBeInTheDocument();
      expect(screen.getByText('0-Diff Korundu')).toBeInTheDocument();
      expect(screen.getByText('opencv')).toBeInTheDocument();
    });
  });
});
