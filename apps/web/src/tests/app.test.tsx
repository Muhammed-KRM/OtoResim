import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { App } from '../App.js';
import { useStudioStore } from '../store/useStudioStore.js';

describe('OtoResim Studio App (Faz 1)', () => {
  beforeEach(() => {
    useStudioStore.getState().resetDocument();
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
  });

  it('renders Studio header, tool strip, layers/properties docks and handles mode switch', async () => {
    render(<App />);

    expect(screen.getByText('OtoResim')).toBeInTheDocument();
    expect(screen.getByText('Serbest')).toBeInTheDocument();
    expect(screen.getByLabelText('OtoResim Tuvali')).toBeInTheDocument();
    expect(screen.getByLabelText('Araç Şeridi')).toBeInTheDocument();

    await waitFor(() => {
      const badge = screen.getByTitle('Aktif render motoru ve kare süresi');
      expect(badge).toHaveClass('is-ok');
    });

    fireEvent.click(screen.getByText('Logo Studyosu'));
    expect(useStudioStore.getState().document.mode).toBe('logo');
  });

  it('adds text layer, edits warp via inspector, and performs Undo/Redo', () => {
    render(<App />);

    const quickAddGroup = screen.getByRole('group', { name: 'Hızlı Katman Ekle' });
    fireEvent.click(within(quickAddGroup).getByRole('button', { name: 'Metin' }));
    expect(useStudioStore.getState().document.layers).toHaveLength(1);
    expect(screen.getByText('Katmanlar (1)')).toBeInTheDocument();

    const presetSelect = screen.getByLabelText(/TextWarp Ön Ayarı/i);
    fireEvent.change(presetSelect, { target: { value: 'arc' } });
    const updatedWarp = useStudioStore.getState().document.layers[0]?.data?.warp as {
      preset?: string;
    };
    expect(updatedWarp?.preset).toBe('arc');

    fireEvent.click(screen.getByRole('button', { name: 'Geri Al' }));
    const revertedWarp = useStudioStore.getState().document.layers[0]?.data?.warp as {
      preset?: string;
    };
    expect(revertedWarp?.preset).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: 'Geri Al' }));
    expect(useStudioStore.getState().document.layers).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'İleri Al' }));
    expect(useStudioStore.getState().document.layers).toHaveLength(1);
  });
});
