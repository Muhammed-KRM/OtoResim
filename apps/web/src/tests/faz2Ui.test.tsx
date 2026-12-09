import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { App } from '../App.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { useAgentStore } from '../store/useAgentStore.js';
import { RegionAskTool, buildRegionAskPayload } from '../engine/tools/RegionAskTool.js';

describe('OtoResim Faz 2 Director UI & Q Region Ask (T15)', () => {
  beforeEach(() => {
    useStudioStore.getState().resetDocument();
    useAgentStore.getState().reset();
  });

  it('stages GhostPatch from AI chat, previews on canvas, rejects and accepts atomically', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (String(url).includes('/agent/chat')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              reply: 'Başlık katmanı taslağı hazırlandı.',
              executedVerification: true,
              modelUsed: 'gemini-3.8-flash-tiered',
              correlationId: 'cid-chat-1',
              ghostPatch: {
                patchId: 'gp-ui-1',
                summary: 'AI Başlık Katmanı',
                rationale: 'Kontrastı artırmak için metin eklendi.',
                commands: [
                  {
                    actor: 'ai_agent',
                    commandId: 'text.create',
                    params: { text: 'BÜYÜK FİNAL', x: 180, y: 200, fontSize: 72 },
                  },
                ],
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', database: 'postgresql', dbConnected: true, proxyReachable: true }),
        };
      }),
    );

    render(<App />);

    const directorPanel = screen.getByLabelText('AI Yönetmen Paneli');
    const promptInput = within(directorPanel).getByLabelText('AI Yönetmen istemi');
    fireEvent.change(promptInput, { target: { value: 'Kalın başlık ekle' } });
    fireEvent.click(within(directorPanel).getByRole('button', { name: /Gönder/i }));

    await waitFor(() => {
      expect(screen.getByText('AI Başlık Katmanı')).toBeInTheDocument();
    });

    // Ghost önizleme aşamasında gerçek store katmanları henüz değişmez
    expect(useStudioStore.getState().document.layers).toHaveLength(0);

    // Önce reddet -> gerçek belgeye dokunulmaz
    fireEvent.click(screen.getByRole('button', { name: /Reddet/i }));
    expect(useStudioStore.getState().document.layers).toHaveLength(0);

    // Tekrar gönder ve Onayla ve Uygula
    fireEvent.change(promptInput, { target: { value: 'Kalın başlık ekle' } });
    fireEvent.click(within(directorPanel).getByRole('button', { name: /Gönder/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Onayla ve Uygula/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Onayla ve Uygula/i }));
    expect(useStudioStore.getState().document.layers).toHaveLength(1);
    expect(useStudioStore.getState().document.layers[0]?.data?.text).toBe('BÜYÜK FİNAL');
  });

  it('triggers Q region ask and applies suggestedPatch through CommandBus (T15)', async () => {
    useStudioStore.getState().dispatchCommand({
      actor: 'user',
      commandId: 'text.create',
      params: { layerId: 'txt_q1', text: 'Eski Metin', x: 100, y: 120, fontSize: 48 },
    });

    const qaTool = new RegionAskTool();
    qaTool.startDrag(80, 80);
    const box = qaTool.endDrag(360, 220)!;
    const payload = buildRegionAskPayload({
      projectId: 'p1',
      question: 'Buradaki yazıyı büyüt',
      box,
      layers: useStudioStore.getState().document.layers,
      deepThink: false,
    });
    expect(payload.regionLayersJson).toHaveLength(1);
    expect(payload.globalPngB64.length).toBeGreaterThan(10);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (String(url).includes('/agent/qa')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              answer: 'Metni 88px yapıp arc büküm ekleyebilirsiniz.',
              modelUsed: 'gemini-3.8-flash-tiered',
              correlationId: 'cid-qa-1',
              suggestedPatch: {
                patchId: 'qa-patch-1',
                summary: 'Q&A Metin Önerisi',
                rationale: 'Okunabilirlik artışı',
                commands: [
                  {
                    actor: 'ai_agent',
                    commandId: 'text.warp_edge',
                    params: { layerId: 'txt_q1', text: 'YENİ BAŞLIK', fontSize: 88, preset: 'arc', bend: 35 },
                  },
                ],
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', database: 'postgresql', dbConnected: true, proxyReachable: true }),
        };
      }),
    );

    render(<App />);

    // Bölge Sor modunu aç ve tuvalde dikdörtgen sürükle
    fireEvent.click(screen.getByRole('button', { name: /Bölge Sor/i }));
    const canvas = screen.getByLabelText('OtoResim Tuvali');
    fireEvent.pointerDown(canvas, { clientX: 80, clientY: 80 });
    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 200 });
    fireEvent.pointerUp(canvas, { clientX: 300, clientY: 200 });

    await waitFor(() => {
      expect(screen.getByText(/Metni 88px yapıp/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Öneriyi Uygula/i }));
    const layer = useStudioStore.getState().document.layers.find((l) => l.id === 'txt_q1');
    expect(layer?.data?.text).toBe('YENİ BAŞLIK');
    expect(layer?.data?.fontSize).toBe(88);
  });

  it('aborts pending AI chat on Durdur click and restores prompt text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (String(url).includes('/agent/chat')) {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted', 'AbortError'));
            });
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', database: 'postgresql', dbConnected: true, proxyReachable: true }),
        });
      }),
    );

    render(<App />);

    const directorPanel = screen.getByLabelText('AI Yönetmen Paneli');
    const promptInput = within(directorPanel).getByLabelText('AI Yönetmen istemi') as HTMLTextAreaElement;
    const text = 'Masabaşı Kulübü için altın sarısı #E8B204 logo fikri';
    fireEvent.change(promptInput, { target: { value: text } });
    fireEvent.click(within(directorPanel).getByRole('button', { name: /Gönder/i }));

    await waitFor(() => {
      expect(within(directorPanel).getByRole('button', { name: /İsteği durdur/i })).toBeInTheDocument();
    });

    fireEvent.click(within(directorPanel).getByRole('button', { name: /İsteği durdur/i }));

    await waitFor(() => {
      expect(promptInput.value).toBe(text);
    });
    expect(useAgentStore.getState().messages).toHaveLength(0);
  });
});
