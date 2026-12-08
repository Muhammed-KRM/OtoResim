import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { App } from '../App.js';

describe('OtoResim App Faz 0 shell', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'ok', database: 'postgresql', proxyReachable: true }),
      }),
    );
  });

  it('renders workspace modes and updates active canvas mode', async () => {
    render(<App />);
    expect(screen.getByText('OtoResim')).toBeInTheDocument();
    expect(screen.getByText('Serbest')).toBeInTheDocument();
    expect(await screen.findByText(/API: ok/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Logo Studyosu'));
    expect(screen.getByText('logo')).toBeInTheDocument();
  });
});
