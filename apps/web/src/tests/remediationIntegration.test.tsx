import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';
import {
  DEFAULT_CUTOUT_MAX_SIDE_PX,
  encodeRgbaToPngB64,
  encodeRgbaToPngBytes,
  extractLayerImageB64,
  rasterizeLayerToCanvasRgba,
  runClientCutout,
} from '../services/cutoutAndRasterize.js';
import { useAgentStore } from '../store/useAgentStore.js';
import { useStudioStore } from '../store/useStudioStore.js';

function buildTestPngB64(
  width = 48,
  height = 48,
  fg: [number, number, number] = [235, 120, 60],
  bg: [number, number, number] = [16, 20, 28],
): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const isCenter =
        x >= Math.floor(width * 0.25) &&
        x < Math.ceil(width * 0.75) &&
        y >= Math.floor(height * 0.25) &&
        y < Math.ceil(height * 0.75);
      const col = isCenter ? fg : bg;
      rgba[idx] = col[0];
      rgba[idx + 1] = col[1];
      rgba[idx + 2] = col[2];
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaToPngB64(rgba, width, height);
}

describe('OtoResim Remediation R1–R6 End-to-End Integration Suite', () => {
  beforeEach(() => {
    if (typeof window !== 'undefined' && typeof window.PointerEvent === 'undefined') {
      class JsdomPointerEvent extends MouseEvent {
        readonly pointerId: number;
        readonly pressure: number;
        constructor(type: string, params: PointerEventInit = {}) {
          super(type, params);
          this.pointerId = params.pointerId ?? 1;
          this.pressure = params.pressure ?? 1;
        }
      }
      window.PointerEvent = JsdomPointerEvent as unknown as typeof window.PointerEvent;
    }
    useStudioStore.getState().resetDocument();
    useAgentStore.getState().reset();
    window.localStorage?.clear();
  });

  it('enforces <= 1536px cutout ceiling, extracts standard layer base64, and rasterizes canvas-aligned RGBA', async () => {
    const hugeW = 2400;
    const hugeH = 1800;
    const hugeData = new Uint8ClampedArray(hugeW * hugeH * 4);
    for (let i = 0; i < hugeW * hugeH; i += 1) {
      hugeData[i * 4] = 20;
      hugeData[i * 4 + 1] = 24;
      hugeData[i * 4 + 2] = 32;
      hugeData[i * 4 + 3] = 255;
    }
    const cutout = await runClientCutout(
      { width: hugeW, height: hugeH, data: hugeData },
      { useWorker: false },
    );
    expect(cutout.workingWidth).toBeLessThanOrEqual(DEFAULT_CUTOUT_MAX_SIDE_PX);
    expect(cutout.workingHeight).toBeLessThanOrEqual(DEFAULT_CUTOUT_MAX_SIDE_PX);
    expect(cutout.wasDownscaled).toBe(true);
    expect(cutout.pngB64.length).toBeGreaterThan(32);

    const sampleB64 = buildTestPngB64(32, 32);
    const extracted = extractLayerImageB64({
      id: 'std_img',
      name: 'Standart Görsel',
      type: 'raster',
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: { x: 40, y: 50, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      data: { width: 32, height: 32, imageB64: sampleB64 },
    });
    expect(extracted).toBe(sampleB64);

    const aligned = await rasterizeLayerToCanvasRgba(
      {
        id: 'prop_aligned',
        name: 'Kılıç',
        type: 'raster',
        semanticRole: 'prop_sword',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: { x: 20, y: 20, scaleX: 1, scaleY: 1, rotationDeg: 0 },
        data: { width: 40, height: 40, imageB64: sampleB64 },
      },
      128,
      128,
      { alignToCanvas: true },
    );
    expect(aligned.width).toBe(128);
    expect(aligned.height).toBe(128);
    expect(aligned.data.length).toBe(128 * 128 * 4);
  });

  it('hit-tests foreground layer on canvas drag, runs Boolean Unite on U, deletes via Delete key, imports image, and clears canvas (R1)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          database: 'postgresql',
          dbConnected: true,
          proxyReachable: true,
        }),
      }),
    );

    const store = useStudioStore.getState();
    store.dispatchCommand({
      actor: 'user',
      commandId: 'layer.create',
      params: {
        layerId: 'bg_rect',
        type: 'shape',
        name: 'Arka Plan Kutusu',
        x: 0,
        y: 0,
        width: 1200,
        height: 800,
        fillHex: '#1E293B',
      },
    });
    store.dispatchCommand({
      actor: 'user',
      commandId: 'layer.create',
      params: {
        layerId: 'fg_rect',
        type: 'shape',
        name: 'Ön Plan Kutu',
        x: 200,
        y: 150,
        width: 200,
        height: 160,
        fillHex: '#EF4444',
      },
    });
    // Bilerek arka planı seçili başlat — tuval tıklaması üstteki fg_rect'i seçmeli (Gap 01)
    store.selectLayer('bg_rect');

    render(<App />);

    const canvas = screen.getByLabelText('OtoResim Tuvali');
    fireEvent.pointerDown(canvas, { clientX: 260, clientY: 210 });
    expect(useStudioStore.getState().selectedLayerId).toBe('fg_rect');

    fireEvent.pointerMove(canvas, { clientX: 320, clientY: 255 });
    fireEvent.pointerUp(canvas, { clientX: 320, clientY: 255 });

    const movedFg = useStudioStore.getState().document.layers.find((l) => l.id === 'fg_rect')!;
    expect(movedFg.transform.x).toBe(260);
    expect(movedFg.transform.y).toBe(195);
    expect(useStudioStore.getState().document.layers.find((l) => l.id === 'bg_rect')!.transform.x).toBe(0);

    // U kısayolu -> Boolean Birleştir (Unite) (Gap 04)
    fireEvent.keyDown(window, { key: 'u' });
    expect(useStudioStore.getState().activeTool).toBe('shape');
    const uniteBtn = screen.getByRole('button', { name: /Birleştir \(Unite\)/i });
    fireEvent.click(uniteBtn);
    expect(useStudioStore.getState().document.layers).toHaveLength(1);
    expect(
      Array.isArray(useStudioStore.getState().document.layers[0]?.data?.booleanOps),
    ).toBe(true);

    // Delete tuşu ile seçili katmanı sil (Gap 03)
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(useStudioStore.getState().document.layers).toHaveLength(0);

    // Görsel Yükle + Tuvali Temizle (Gap 03)
    const pngBytes = encodeRgbaToPngBytes(new Uint8ClampedArray(16 * 16 * 4).fill(220), 16, 16);
    const fileInput = screen.getByLabelText('Görsel dosyası seç');
    const imgFile = new File([new Uint8Array(pngBytes)], 'test-yukleme.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [imgFile] } });

    await waitFor(() => {
      expect(useStudioStore.getState().document.layers).toHaveLength(1);
    });
    const uploadedLayer = useStudioStore.getState().document.layers[0]!;
    expect(uploadedLayer.name).toBe('test-yukleme');
    expect(String(uploadedLayer.data?.imageB64 ?? '').length).toBeGreaterThan(20);

    fireEvent.click(screen.getByRole('button', { name: 'Tuvali Temizle' }));
    expect(useStudioStore.getState().document.layers).toHaveLength(0);
  });

  it('passes manual Carbon model override to agentChat, records live command audit logs, and roundtrips .oresim (R2/R6)', async () => {
    const fetchCalls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        const urlStr = String(url);
        let parsedBody: Record<string, unknown> | undefined;
        if (typeof init?.body === 'string') {
          try {
            parsedBody = JSON.parse(init.body) as Record<string, unknown>;
          } catch {
            parsedBody = undefined;
          }
        }
        fetchCalls.push({ url: urlStr, body: parsedBody });

        if (urlStr.includes('/models')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              proxyReachable: true,
              roles: { fast: 'gemini-3.8-flash-tiered', expert: 'gemini-4-hydrogen-tiered-high' },
              availableModels: ['gemini-3.8-flash-tiered', 'gemini-4-hydrogen-tiered-high'],
            }),
          };
        }
        if (urlStr.includes('/agent/chat')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              reply: 'Carbon modeli ile yanıtlandı.',
              ghostPatch: null,
              executedVerification: false,
              modelUsed: 'gemini-4-carbon',
              correlationId: 'cid-carbon-1',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            database: 'postgresql',
            dbConnected: true,
            proxyReachable: true,
            projectId: 'proj-live-audit',
            correlationId: 'cid-audit',
          }),
        };
      }),
    );

    // Kayıtlı proje kimliğiyle canlı command_audit_logs tetiklenmesini doğrula (Gap 09)
    useStudioStore
      .getState()
      .loadScene(useStudioStore.getState().document, 'proj-live-audit');

    render(<App />);

    // Modeller açılır penceresinden Carbon seç (Gap 08)
    fireEvent.click(screen.getByRole('button', { name: /Modeller/i }));
    const modelDialog = await screen.findByRole('dialog', { name: 'Model Seçici' });
    const fastSelect = within(modelDialog).getByLabelText('fast modeli');
    fireEvent.change(fastSelect, { target: { value: 'gemini-4-carbon' } });

    const directorPanel = screen.getByLabelText('AI Yönetmen Paneli');
    const promptInput = within(directorPanel).getByLabelText('AI Yönetmen istemi');
    fireEvent.change(promptInput, { target: { value: 'Kontrast analizi yap' } });
    fireEvent.click(within(directorPanel).getByRole('button', { name: /Gönder/i }));

    await waitFor(() => {
      expect(screen.getByText('Carbon modeli ile yanıtlandı.')).toBeInTheDocument();
    });

    const chatReq = fetchCalls.find((c) => c.url.includes('/agent/chat'));
    expect(chatReq?.body?.modelOverrides).toEqual({ fast: 'gemini-4-carbon' });

    // Hızlı katman ekle -> /projects/proj-live-audit/commands/audit çağrısını doğrula
    const quickAdd = screen.getByRole('group', { name: 'Hızlı Katman Ekle' });
    fireEvent.click(within(quickAdd).getByRole('button', { name: 'Metin' }));

    await waitFor(() => {
      expect(
        fetchCalls.some((c) => c.url.includes('/projects/proj-live-audit/commands/audit')),
      ).toBe(true);
    });
  });

  it('runs live WebSocket /ws/session/{id} chat with request_snapshot -> renderSnapshot() VLM verification (Gap 10)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          database: 'postgresql',
          dbConnected: true,
          proxyReachable: true,
        }),
      }),
    );

    const sentPayloads: Array<Record<string, unknown>> = [];
    class MockLiveWebSocket {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = MockLiveWebSocket.CONNECTING;
      onopen: (() => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      private readonly extraMessageListeners: Array<(ev: MessageEvent) => void> = [];

      constructor(_url: string) {
        globalThis.setTimeout(() => {
          this.readyState = MockLiveWebSocket.OPEN;
          this.onopen?.();
        }, 5);
      }

      addEventListener(type: string, listener: (ev: MessageEvent) => void) {
        if (type === 'message') {
          this.extraMessageListeners.push(listener);
        }
      }

      private emitServerJson(obj: Record<string, unknown>) {
        const event = { data: JSON.stringify(obj) } as MessageEvent;
        this.onmessage?.(event);
        for (const fn of this.extraMessageListeners) {
          fn(event);
        }
      }

      send(raw: string) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        sentPayloads.push(parsed);

        if (parsed.type === 'chat') {
          globalThis.setTimeout(() => {
            this.emitServerJson({
              type: 'step_progress',
              stage: 'İzole özne hazırlanıyor',
              percent: 50,
            });
            this.emitServerJson({
              type: 'ghost_patch',
              patch: {
                patchId: 'ws-gp-1',
                summary: 'WS Hibrit Taslak',
                rationale: 'Canlı WS yama doğrulaması',
                commands: [
                  {
                    actor: 'ai_agent',
                    commandId: 'text.create',
                    params: { text: 'CANLI WS', x: 140, y: 180, fontSize: 64 },
                  },
                ],
              },
            });
            this.emitServerJson({
              type: 'request_snapshot',
              requestId: 'snap-req-1',
              maxSidePx: 512,
            });
          }, 5);
        } else if (parsed.type === 'snapshot_response') {
          globalThis.setTimeout(() => {
            this.emitServerJson({
              type: 'verification_result',
              patchId: 'ws-gp-1',
              approved: true,
              critique: 'Görsel hiyerarşi onaylandı.',
            });
            this.emitServerJson({
              type: 'chat_result',
              reply: 'Canlı WS doğrulaması tamamlandı.',
              executedVerification: true,
              modelUsed: 'gemini-4-neon-medium',
              correlationId: 'cid-ws-1',
              ghostPatch: {
                patchId: 'ws-gp-1',
                summary: 'WS Hibrit Taslak',
                rationale: 'Canlı WS yama doğrulaması',
                commands: [
                  {
                    actor: 'ai_agent',
                    commandId: 'text.create',
                    params: { text: 'CANLI WS', x: 140, y: 180, fontSize: 64 },
                  },
                ],
              },
            });
          }, 5);
        }
      }

      close() {
        this.readyState = MockLiveWebSocket.CLOSED;
        this.onclose?.();
      }
    }

    vi.stubGlobal('WebSocket', MockLiveWebSocket);

    try {
      render(<App />);

      await waitFor(() => {
        expect(useAgentStore.getState().wsStatus).toBe('connected');
      });

      const directorPanel = screen.getByLabelText('AI Yönetmen Paneli');
      const promptInput = within(directorPanel).getByLabelText('AI Yönetmen istemi');
      fireEvent.change(promptInput, { target: { value: 'WS başlık oluştur' } });
      fireEvent.click(within(directorPanel).getByRole('button', { name: /Gönder/i }));

      await waitFor(() => {
        expect(screen.getByText('Canlı WS doğrulaması tamamlandı.')).toBeInTheDocument();
      });

      const snapResp = sentPayloads.find((p) => p.type === 'snapshot_response');
      expect(snapResp).toBeDefined();
      expect(String(snapResp?.snapshotBase64 ?? '').length).toBeGreaterThan(24);
      expect(useAgentStore.getState().pendingPatch?.approvedByVlm).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('wires [Renk Eskiz] generative layers, Q floating 1.6x inpaint bar, Decompose bbox, and AI Relight pixel update (R3)', async () => {
    const sampleOutB64 = buildTestPngB64(40, 40, [40, 210, 120], [10, 14, 20]);
    const apiBodies: Record<string, Record<string, unknown>> = {};

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        const urlStr = String(url);
        if (typeof init?.body === 'string') {
          try {
            apiBodies[urlStr] = JSON.parse(init.body) as Record<string, unknown>;
          } catch {
            // Yoksay
          }
        }

        if (urlStr.includes('/vision/sketch-to-layers')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              layers: [
                {
                  id: 'sk_plants',
                  type: 'raster',
                  label: 'Bitkiler',
                  colorHex: '#FF0000',
                  bbox: [100, 120, 240, 180],
                  rgbaB64: sampleOutB64,
                  modelUsed: 'gemini-nano-banana-3',
                },
              ],
              lightAngleDeg: 45,
              correlationId: 'cid-sk-1',
            }),
          };
        }

        if (urlStr.includes('/vision/region-inpaint')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              patchedCropPngB64: sampleOutB64,
              cropBox: [80, 90, 200, 160],
              modelUsed: 'gemini-nano-banana-3',
              correlationId: 'cid-inp-1',
            }),
          };
        }

        if (urlStr.includes('/vision/relight')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              relightedPngB64: sampleOutB64,
              rimColorHex: '#F59E0B',
              mode: 'ai',
              correlationId: 'cid-rel-1',
            }),
          };
        }

        if (urlStr.includes('/vision/decompose')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              layers: [
                {
                  id: 'dec_subj_1',
                  type: 'raster',
                  label: 'Ön Plan Karakter',
                  bbox: [140, 85, 320, 410],
                  fillMethod: 'ai_1_6x_crop',
                  rgbaB64: sampleOutB64,
                },
              ],
              backgroundPngB64: sampleOutB64,
              correlationId: 'cid-dec-1',
            }),
          };
        }

        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            database: 'postgresql',
            dbConnected: true,
            proxyReachable: true,
          }),
        };
      }),
    );

    render(<App />);

    // 1) [Renk Eskiz] sekmesi -> Katmanları Üret (Gap 12)
    fireEvent.click(screen.getByRole('tab', { name: /Renk Eskiz/i }));
    const sketchTabPanel = screen.getByRole('tabpanel', { name: 'Renk Eskiz Paneli' });
    expect(within(sketchTabPanel).getByLabelText('Kırmızı anlamı')).toHaveValue('Bitkiler');
    fireEvent.click(within(sketchTabPanel).getByRole('button', { name: /Katmanları Üret/i }));

    await waitFor(() => {
      expect(
        useStudioStore.getState().document.layers.some((l) => l.name === 'Bitkiler'),
      ).toBe(true);
    });
    const sketchReqEntry = Object.entries(apiBodies).find(([k]) =>
      k.includes('/vision/sketch-to-layers'),
    );
    expect(sketchReqEntry?.[1]?.useAi).toBe(true);

    const plantLayer = useStudioStore
      .getState()
      .document.layers.find((l) => l.name === 'Bitkiler')!;
    expect(plantLayer.transform.x).toBeGreaterThan(0);
    expect(plantLayer.data?.imageB64).toBe(sampleOutB64);
    expect(String(plantLayer.data?.dataUri)).toContain('data:image/png;base64,');

    // 2) Q aracı -> yüzer çubuk -> "Bölgeyi Değiştir (1.6x)" (Gap 13)
    fireEvent.keyDown(window, { key: 'q' });
    expect(useStudioStore.getState().activeTool).toBe('region_ask');
    const canvas = screen.getByLabelText('OtoResim Tuvali');
    fireEvent.pointerDown(canvas, { clientX: 120, clientY: 140 });
    fireEvent.pointerMove(canvas, { clientX: 280, clientY: 260 });
    fireEvent.pointerUp(canvas, { clientX: 280, clientY: 260 });

    const regionBar = await screen.findByRole('region', { name: 'Bölge İşlem Çubuğu' });
    fireEvent.change(within(regionBar).getByLabelText('Bölge istemi'), {
      target: { value: 'Altın ışık parlaması ekle' },
    });
    fireEvent.click(within(regionBar).getByRole('button', { name: /Bölgeyi Değiştir \(1\.6x\)/i }));

    await waitFor(() => {
      expect(
        useStudioStore
          .getState()
          .document.layers.some((l) => l.semanticRole === 'region_inpaint'),
      ).toBe(true);
    });

    // 3) Standart imageB64 katmanında AI Işıklandırma piksel yenilemesi (Gap 15)
    useStudioStore.getState().dispatchCommand({
      actor: 'user',
      commandId: 'layer.create',
      params: {
        layerId: 'std_photo_layer',
        type: 'raster',
        name: 'Standart Foto',
        x: 50,
        y: 60,
        width: 200,
        height: 200,
        data: { width: 200, height: 200, imageB64: buildTestPngB64(24, 24) },
      },
    });
    useStudioStore.getState().selectLayer('std_photo_layer');

    const propsPanel = screen.getByLabelText('Özellikler Paneli');
    const aiRelightBtn = await within(propsPanel).findByRole('button', {
      name: /AI Photoreal Relight/i,
    });
    fireEvent.click(aiRelightBtn);

    await waitFor(() => {
      const updated = useStudioStore
        .getState()
        .document.layers.find((l) => l.id === 'std_photo_layer');
      expect(updated?.data?.imageB64).toBe(sampleOutB64);
      expect(String(updated?.data?.dataUri)).toContain(sampleOutB64);
    });

    // 4) Katmanlara Ayır (Decompose): item.bbox -> x/y/width/height + imageB64/dataUri (Gap 14)
    fireEvent.click(screen.getByRole('button', { name: 'Katmanlara Ayır' }));
    const pasteInput = await screen.findByLabelText('Görsel Base64 veya Data URI yapıştır');
    fireEvent.change(pasteInput, { target: { value: `data:image/png;base64,${sampleOutB64}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Yapıştır' }));
    fireEvent.click(
      screen.getByRole('button', { name: /Katmanlara Ayır \(Extract–Erase–Complete\)/i }),
    );

    await waitFor(() => {
      const decomposed = useStudioStore
        .getState()
        .document.layers.find((l) => l.name === 'Ön Plan Karakter');
      expect(decomposed).toBeDefined();
      expect(decomposed?.transform.x).toBe(140);
      expect(decomposed?.transform.y).toBe(85);
      expect(decomposed?.data?.width).toBe(320);
      expect(decomposed?.data?.height).toBe(410);
      expect(decomposed?.data?.imageB64).toBe(sampleOutB64);
      expect(String(decomposed?.data?.dataUri)).toContain(sampleOutB64);
    });
  });

  it('wires Thumbnail speaker cutout + blur, Logo useAi + real VTracer pixels, and Character pose-to-character + useAi hand grip stitch (R4–R6)', async () => {
    const mockCharB64 = buildTestPngB64(64, 64, [220, 160, 120], [0, 0, 0]);
    const mockPropB64 = buildTestPngB64(64, 64, [180, 210, 245], [0, 0, 0]);
    const mockStitchedB64 = buildTestPngB64(64, 64, [240, 175, 130], [0, 0, 0]);
    const mockUpperMaskB64 = buildTestPngB64(64, 64, [235, 170, 125], [0, 0, 0]);

    const recordedCalls: Array<{ url: string; body?: Record<string, unknown> }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        const urlStr = String(url);
        let body: Record<string, unknown> | undefined;
        if (typeof init?.body === 'string') {
          try {
            body = JSON.parse(init.body) as Record<string, unknown>;
          } catch {
            body = undefined;
          }
        }
        recordedCalls.push({ url: urlStr, body });

        if (urlStr.includes('/design-theory/generate-logo')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              layers: [
                { id: 'outer_frame', role: 'outer_frame', name: 'Dış Çerçeve', svgMarkup: '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="45"/></svg>' },
                { id: 'main_symbol', role: 'main_symbol', name: 'Ana Sembol', svgMarkup: '<svg viewBox="0 0 100 100"><path d="M20 80 L50 20 L80 80 Z"/></svg>' },
                { id: 'effect_glow', role: 'effect_glow', name: 'Efekt / Parlama', svgMarkup: '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="30"/></svg>' },
                { id: 'typography', role: 'typography', name: 'Tipografi', svgMarkup: '<svg viewBox="0 0 100 100"><text x="50" y="92">OTORESIM</text></svg>' },
              ],
              svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>',
            }),
          };
        }

        if (urlStr.includes('/vision/pose-to-character')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              poseDescription: 'hero_sword_stance right_arm=-32deg',
              characterPngB64: mockCharB64,
              propPngB64: mockPropB64,
              modelUsed: 'gemini-nano-banana-3',
              correlationId: 'cid-pose-1',
            }),
          };
        }

        if (urlStr.includes('/vision/crop-stitch')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              stitchedCharacterPngB64: mockStitchedB64,
              upperFingerMaskPngB64: mockUpperMaskB64,
              cropBox: [840, 560, 288, 288],
              outsideMaxDiff: 0,
              modelUsed: 'gemini-nano-banana-3',
              correlationId: 'cid-stitch-1',
            }),
          };
        }

        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            database: 'postgresql',
            dbConnected: true,
            proxyReachable: true,
          }),
        };
      }),
    );

    render(<App />);

    // --- R4: Video Kapak kişi fotoğrafı dekupe + arka plan blur ---
    fireEvent.click(screen.getByRole('button', { name: 'Video Kapak' }));
    const thumbPanel = screen.getByRole('region', { name: 'Video Kapak Stüdyosu' });
    fireEvent.click(within(thumbPanel).getByRole('button', { name: /Arayış İmza Formatını Yükle/i }));

    const speakerBytes = encodeRgbaToPngBytes(
      new Uint8ClampedArray(32 * 32 * 4).fill(210),
      32,
      32,
    );
    const speakerFile = new File([new Uint8Array(speakerBytes)], 'konusmaci.png', { type: 'image/png' });
    fireEvent.change(within(thumbPanel).getByLabelText('Kişi fotoğrafı seç'), {
      target: { files: [speakerFile] },
    });

    await waitFor(() => {
      const speaker = useStudioStore
        .getState()
        .document.layers.find((l) => l.semanticRole === 'speaker_cutout');
      expect(String(speaker?.data?.imageB64 ?? '').length).toBeGreaterThan(24);
    });

    fireEvent.change(within(thumbPanel).getByLabelText('Arka Plan Bulanıklığı'), {
      target: { value: '18' },
    });
    const bgLayer = useStudioStore
      .getState()
      .document.layers.find((l) => l.semanticRole === 'ai_background');
    expect(bgLayer?.styles?.blurPx).toBe(18);

    // --- R5: Logo Stüdyosu useAi: true + gerçek katman pikselleriyle VTracer ---
    fireEvent.click(screen.getByRole('button', { name: 'Logo Studyosu' }));
    const logoPanel = screen.getByRole('region', { name: 'Logo Tasarım Stüdyosu' });
    fireEvent.click(within(logoPanel).getByRole('button', { name: 'Logo Oluştur' }));

    await waitFor(() => {
      expect(
        recordedCalls.some(
          (c) => c.url.includes('/design-theory/generate-logo') && c.body?.useAi === true,
        ),
      ).toBe(true);
    });

    // Kırmızı (#FF0000) eskiz katmanı oluşturup seç ve VTracer çalıştır (#3B82F6 sabit mavi kare olmamalı!)
    useStudioStore.getState().dispatchCommand({
      actor: 'user',
      commandId: 'layer.create',
      params: {
        layerId: 'red_sketch_for_vtracer',
        type: 'sketch_guide',
        sketchSemanticColor: '#FF0000',
        strokeSize: 28,
        strokes: [
          { x: 300, y: 300, pressure: 1 },
          { x: 700, y: 300, pressure: 1 },
          { x: 500, y: 650, pressure: 1 },
        ],
      },
    });
    useStudioStore.getState().selectLayer('red_sketch_for_vtracer');

    fireEvent.click(
      within(logoPanel).getByRole('button', { name: /Eskizi SVG'ye Çevir \(VTracer\)/i }),
    );

    await waitFor(() => {
      const tracedLayer = useStudioStore
        .getState()
        .document.layers.find((l) => l.name.startsWith('VTracer ·'));
      expect(tracedLayer).toBeDefined();
      expect(String(tracedLayer?.data?.svgMarkup)).toContain('<path');
      expect(String(tracedLayer?.data?.fillHex)).not.toBe('#3B82F6');
    });

    // --- R6: Karakter Modu Pozdan AI Karakter & Eşya + useAi:true Eline Oturt ---
    fireEvent.click(screen.getByRole('button', { name: 'Karakter' }));
    const charPanel = screen.getByRole('region', { name: 'Karakter Tasarım Stüdyosu' });

    fireEvent.change(within(charPanel).getByLabelText('Karakter Açıklaması'), {
      target: { value: 'Zırhlı şövalye' },
    });
    fireEvent.change(within(charPanel).getByLabelText('Aksesuar / Silah Açıklaması'), {
      target: { value: 'Gümüş kılıç' },
    });
    fireEvent.click(
      within(charPanel).getByRole('button', { name: 'Pozdan AI Karakter & Eşya Üret' }),
    );

    await waitFor(() => {
      const charBase = useStudioStore
        .getState()
        .document.layers.find((l) => l.semanticRole === 'character_base');
      expect(charBase?.data?.imageB64).toBe(mockCharB64);
    });

    fireEvent.click(
      within(charPanel).getByRole('button', { name: /Eline Oturt \(1\.6x Kırp-Oturt\)/i }),
    );

    await waitFor(() => {
      const stitchCall = recordedCalls.find((c) => c.url.includes('/vision/crop-stitch'));
      expect(stitchCall).toBeDefined();
      expect(stitchCall?.body?.useAi).toBe(true);

      const layersNow = useStudioStore.getState().document.layers;
      const charAfter = layersNow.find((l) => l.semanticRole === 'character_base');
      const propIdx = layersNow.findIndex((l) => l.semanticRole === 'prop_sword');
      const maskIdx = layersNow.findIndex((l) => l.semanticRole === 'upper_finger_mask');

      expect(charAfter?.data?.imageB64).toBe(mockStitchedB64);
      expect(propIdx).toBeGreaterThanOrEqual(0);
      expect(maskIdx).toBeGreaterThan(propIdx);
      expect(layersNow[propIdx]?.locked).toBe(false);
    });
  });

  it('resets persisted chat & preview with Yeni Sohbet button and keeps preview actions unlocked while verifying', async () => {
    useAgentStore.getState().addMessage({
      role: 'user',
      content: 'Masabaşı Kulübü için altın bukalemun logo tasarla',
    });
    useAgentStore.getState().addMessage({
      role: 'assistant',
      content: 'Önce stil seçeneklerini netleştirelim.',
    });
    useAgentStore.getState().setPendingPatch({
      patchId: 'patch-unlock-1',
      summary: 'Test Önizleme Yaması',
      rationale: 'Kalite kontrolü sürerken de uygulanabilmeli.',
      commands: [],
      status: 'pending',
    });
    useAgentStore.getState().setLoading(true);
    useAgentStore.getState().setProgress('Görsel kalite doğrulanıyor', 90);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          database: 'postgresql',
          dbConnected: true,
          proxyReachable: true,
        }),
      }),
    );

    render(<App />);

    expect(
      screen.getByText('Masabaşı Kulübü için altın bukalemun logo tasarla'),
    ).toBeInTheDocument();

    // Yükleme %90 doğrulama aşamasındayken bile Onayla ve Uygula kilitlenmemeli
    const acceptBtn = screen.getByRole('button', { name: /Onayla ve Uygula/i });
    expect(acceptBtn).not.toBeDisabled();

    // Yeni Sohbet Başlat butonuna basınca mesajlar ve bekleyen yama sıfırlanmalı
    fireEvent.click(screen.getByRole('button', { name: 'Yeni Sohbet Başlat' }));

    await waitFor(() => {
      expect(
        screen.queryByText('Masabaşı Kulübü için altın bukalemun logo tasarla'),
      ).not.toBeInTheDocument();
      expect(useAgentStore.getState().messages).toHaveLength(0);
      expect(useAgentStore.getState().pendingPatch).toBeNull();
    });

    // text.create hem color hem colorHex ile altın rengini (#E8B204) ve center hizalamayı korumalı
    useStudioStore.getState().dispatchCommand({
      actor: 'ai_agent',
      commandId: 'text.create',
      params: {
        text: 'MASABAŞI KULÜBÜ',
        x: 560,
        y: 860,
        boundsWidth: 800,
        align: 'center',
        fontFamily: 'Cinzel Decorative',
        fontSize: 56,
        color: '#E8B204',
      },
    });
    const textLayer = useStudioStore
      .getState()
      .document.layers.find((l) => l.type === 'text' && l.data?.text === 'MASABAŞI KULÜBÜ');
    expect(textLayer?.data?.colorHex).toBe('#E8B204');
    expect(textLayer?.data?.align).toBe('center');
    expect(textLayer?.data?.boundsWidth).toBe(800);

    // layer.create data.fillColor verildiginde parlak maviye (#2563EB) dusmemeli
    useStudioStore.getState().dispatchCommand({
      actor: 'ai_agent',
      commandId: 'layer.create',
      params: {
        name: 'Sıcak Zemin',
        type: 'shape',
        semanticRole: 'background',
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        data: { fillColor: '#231710', width: 1920, height: 1080 },
      },
    });
    const bgLayer = useStudioStore
      .getState()
      .document.layers.find((l) => l.name === 'Sıcak Zemin');
    expect(bgLayer?.data?.fillHex).toBe('#231710');
  });

  it('triggers reliable PNG export download without synchronous URL revocation and decomposes active canvas logo non-destructively', async () => {
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    const createUrlSpy = vi.fn(() => 'blob:mock-png-url');
    const revokeUrlSpy = vi.fn();
    URL.createObjectURL = createUrlSpy;
    URL.revokeObjectURL = revokeUrlSpy;
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const sampleB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQzwAEjDAGACfUAwG5kR1+AAAAAElFTkSuQmCC';

    useStudioStore.getState().dispatchCommand({
      actor: 'ai_agent',
      commandId: 'layer.create',
      params: {
        layerId: 'logo-subj-keep',
        name: 'Masabaşı Özne',
        type: 'raster',
        semanticRole: 'subject',
        x: 500,
        y: 140,
        width: 720,
        height: 720,
        data: {
          width: 720,
          height: 720,
          imageB64: sampleB64,
          dataUri: `data:image/png;base64,${sampleB64}`,
          mimeType: 'image/png',
        },
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (String(url).includes('/vision/decompose')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              layers: [
                {
                  type: 'foreground_object',
                  label: 'Logo · Üst Figür',
                  semanticRole: 'subject_upper',
                  bbox: [0, 0, 720, 360],
                  rgbaB64: sampleB64,
                },
                {
                  type: 'foreground_object',
                  label: 'Logo · Alt Kaide',
                  semanticRole: 'subject_lower',
                  bbox: [0, 360, 720, 360],
                  rgbaB64: sampleB64,
                },
              ],
              backgroundPngB64: sampleB64,
              correlationId: 'cid-decomp-logo',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            database: 'postgresql',
            dbConnected: true,
            proxyReachable: true,
          }),
        };
      }),
    );

    render(<App />);

    // 1. Dışa Aktar -> PNG indirme URL'sini senkron iptal etmeden tetiklemeli
    fireEvent.click(screen.getByRole('button', { name: /Dışa Aktar/i }));
    const menu = await screen.findByRole('menu', { name: 'Dışa Aktar Seçenekleri' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: /^PNG İndir/i }));

    await waitFor(() => {
      expect(createUrlSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
    expect(revokeUrlSpy).not.toHaveBeenCalled();

    // 2. Katmanlara Ayır modalı mevcut logoyu otomatik alıp orijinal katmanı silmeden yedekte gizlemeli
    fireEvent.click(screen.getByRole('button', { name: /Katmanlara Ayır/i }));
    const dialog = await screen.findByRole('dialog', {
      name: /Akıllı Katman Ayırma/i,
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Katmanlara Ayır/i }));

    await waitFor(() => {
      const layersNow = useStudioStore.getState().document.layers;
      const original = layersNow.find((l) => l.id === 'logo-subj-keep');
      const upper = layersNow.find((l) => l.name === 'Logo · Üst Figür');
      const lower = layersNow.find((l) => l.name === 'Logo · Alt Kaide');
      expect(original).toBeDefined();
      expect(original?.visible).toBe(false);
      expect(upper).toBeDefined();
      expect(lower).toBeDefined();
    });

    URL.createObjectURL = origCreateObjectUrl;
    URL.revokeObjectURL = origRevokeObjectUrl;
    clickSpy.mockRestore();
  });

  it('creates editable vector layers on logo_vector_parts decompose and supports right dock tabs, collapse, and floating detach/pin', async () => {
    const sampleB64 = buildTestPngB64(32, 32);
    useStudioStore.getState().dispatchCommand({
      actor: 'ai_agent',
      commandId: 'layer.create',
      params: {
        layerId: 'logo-vec-src',
        name: 'Masabaşı Logo',
        type: 'raster',
        semanticRole: 'subject',
        x: 400,
        y: 120,
        width: 500,
        height: 500,
        data: {
          width: 500,
          height: 500,
          imageB64: sampleB64,
          dataUri: `data:image/png;base64,${sampleB64}`,
          mimeType: 'image/png',
        },
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (String(url).includes('/vision/decompose')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              layers: [
                {
                  type: 'vector',
                  label: 'Logo · Dış Çerçeve',
                  semanticRole: 'outer_frame',
                  bbox: [10, 10, 480, 480],
                  svgMarkup:
                    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 480"><path fill-rule="evenodd" d="M 0 0 L 480 0 L 480 480 L 0 480 Z"/></svg>',
                  fillHex: '#F0B818',
                  rgbaB64: sampleB64,
                },
                {
                  type: 'vector',
                  label: 'Logo · Göz / İç Detay',
                  semanticRole: 'eye_detail',
                  bbox: [210, 120, 32, 32],
                  svgMarkup:
                    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill-rule="evenodd" d="M 4 4 L 28 4 L 28 28 L 4 28 Z"/></svg>',
                  fillHex: '#F5C418',
                  rgbaB64: sampleB64,
                },
              ],
              backgroundPngB64: sampleB64,
              correlationId: 'cid-decomp-vec',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            database: 'postgresql',
            dbConnected: true,
            proxyReachable: true,
          }),
        };
      }),
    );

    render(<App />);

    // 1. Vektörel Parçalara Ayır seçilip çalıştırıldığında type='vector' katmanlar eklenmeli
    fireEvent.click(screen.getByRole('button', { name: /Katmanlara Ayır/i }));
    const dialog = await screen.findByRole('dialog', {
      name: /Akıllı Katman Ayırma/i,
    });
    const vecCheckbox = within(dialog).getByLabelText(/Vektörel Parçalara Ayır/i);
    fireEvent.click(vecCheckbox);
    fireEvent.click(within(dialog).getByRole('button', { name: /Katmanlara Ayır/i }));

    await waitFor(() => {
      const layersNow = useStudioStore.getState().document.layers;
      const outerVec = layersNow.find((l) => l.name === 'Logo · Dış Çerçeve');
      const eyeVec = layersNow.find((l) => l.name === 'Logo · Göz / İç Detay');
      expect(outerVec?.type).toBe('vector');
      expect(String(outerVec?.data?.svgMarkup ?? '')).toContain('<path fill-rule="evenodd"');
      expect(outerVec?.data?.fillHex).toBe('#F0B818');
      expect(eyeVec?.type).toBe('vector');
      expect(layersNow.find((l) => l.id === 'logo-vec-src')?.visible).toBe(false);
    });

    // 2. Sağ Dock Sekme geçişi (Katmanlar tam ekran -> Bölünmüş), daraltma ve Ayır / Sabitle yüzer pencere
    const tablist = screen.getByRole('tablist', { name: 'Sağ Panel Görünümü' });
    fireEvent.click(within(tablist).getByRole('tab', { name: /Katmanlar/i }));
    expect(screen.queryByLabelText('Özellikler Paneli')).toBeNull();
    expect(screen.getByLabelText('Katmanlar Paneli')).toBeInTheDocument();

    fireEvent.click(within(tablist).getByRole('tab', { name: 'Bölünmüş' }));
    expect(screen.getByLabelText('Özellikler Paneli')).toBeInTheDocument();

    // Katmanlar panelini yüzer pencere olarak ayır ve tekrar sabitle
    fireEvent.click(screen.getByRole('button', { name: 'Katmanlar panelini ayır' }));
    expect(screen.getByRole('region', { name: 'Katmanlar Yüzer Pencere' })).toBeInTheDocument();
    expect(screen.getByLabelText('Katmanlar Paneli')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Katmanlar panelini sağa sabitle' }));
    expect(screen.queryByRole('region', { name: 'Katmanlar Yüzer Pencere' })).toBeNull();

    // Özellikler panelini daraltıp geri aç
    const togglePropsBtn = screen.getByRole('button', { name: 'Özellikler panelini daralt' });
    fireEvent.click(togglePropsBtn);
    expect(screen.queryByLabelText('Özellikler Paneli')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Özellikler panelini genişlet' }));
    expect(screen.getByLabelText('Özellikler Paneli')).toBeInTheDocument();
  });

  it('detects semantic objects interactively in LayerDecomposeModal and decomposes only checked objects', async () => {
    const sampleB64 = buildTestPngB64(32, 32);
    useStudioStore.getState().dispatchCommand({
      actor: 'ai_agent',
      commandId: 'layer.create',
      params: {
        layerId: 'logo-detect-src',
        name: 'Tespit Kaynağı',
        type: 'raster',
        semanticRole: 'subject',
        x: 100,
        y: 80,
        width: 400,
        height: 400,
        data: {
          width: 400,
          height: 400,
          imageB64: sampleB64,
          dataUri: `data:image/png;base64,${sampleB64}`,
          mimeType: 'image/png',
        },
      },
    });

    const decomposeBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('/vision/detect-objects')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              objects: [
                {
                  id: 'obj_cham',
                  label: 'Bukalemun Figürü',
                  kind: 'graphic_object',
                  bbox: [60, 40, 200, 120],
                  box_2d: [100, 150, 400, 650],
                  positive_points_xy: [[160, 100]],
                  z_order: 3,
                },
                {
                  id: 'obj_hex',
                  label: 'Dış Çerçeve',
                  kind: 'hollow_frame',
                  bbox: [10, 10, 380, 380],
                  box_2d: [25, 25, 975, 975],
                  positive_points_xy: [[20, 200]],
                  z_order: 2,
                },
              ],
              modelUsed: 'gemini-4-neon-medium',
              sam2Available: true,
              correlationId: 'cid-detect-1',
            }),
          };
        }
        if (u.includes('/vision/decompose')) {
          if (typeof init?.body === 'string') {
            decomposeBodies.push(JSON.parse(init.body) as Record<string, unknown>);
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              layers: [
                {
                  id: 'obj_cham',
                  type: 'vector',
                  label: 'Bukalemun Figürü',
                  semanticRole: 'subject',
                  bbox: [60, 40, 200, 120],
                  svgMarkup:
                    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><path fill-rule="evenodd" d="M 0 0 L 200 0 L 200 120 L 0 120 Z"/></svg>',
                  fillHex: '#F5C722',
                  rgbaB64: sampleB64,
                },
              ],
              backgroundPngB64: sampleB64,
              correlationId: 'cid-decomp-det',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            database: 'postgresql',
            dbConnected: true,
            proxyReachable: true,
          }),
        };
      }),
    );

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Katmanlara Ayır/i }));
    const dialog = await screen.findByRole('dialog', {
      name: /Akıllı Katman Ayırma/i,
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /AI ile Nesneleri Tespit Et/i }));
    const group = await within(dialog).findByRole('group', {
      name: 'Tespit Edilen Nesneler ve Parçalar',
    });
    expect(within(group).getByLabelText('Bukalemun Figürü')).toBeChecked();
    expect(within(group).getByLabelText('Dış Çerçeve')).toBeChecked();

    fireEvent.click(within(group).getByLabelText('Dış Çerçeve'));
    fireEvent.click(within(dialog).getByLabelText(/Vektörel Parçalara Ayır/i));
    fireEvent.click(within(dialog).getByRole('button', { name: /Katmanlara Ayır/i }));

    await waitFor(() => {
      expect(decomposeBodies).toHaveLength(1);
      const sentItems = decomposeBodies[0].selectedItems as Array<Record<string, unknown>>;
      expect(sentItems).toHaveLength(1);
      expect(sentItems[0].id).toBe('obj_cham');
      expect(sentItems[0].vectorize).toBe(true);
      const created = useStudioStore
        .getState()
        .document.layers.find((l) => l.name === 'Bukalemun Figürü');
      expect(created?.type).toBe('vector');
    });
  });
});
