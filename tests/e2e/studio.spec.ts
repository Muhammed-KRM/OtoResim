import { expect, test, type Page } from '@playwright/test';

async function installStudioApiMocks(page: Page): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method().toUpperCase();

    if (path === '/api/health' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok',
          database: 'sqlite-wal',
          dbConnected: true,
          proxyReachable: true,
        }),
      });
      return;
    }

    if (path === '/api/models' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          proxyReachable: true,
          roles: {
            light: 'gemini-3.5-flash-lite',
            fast: 'gemini-3.8-flash-tiered',
            smart: 'gemini-4-neon-medium',
            expert: 'gemini-4-hydrogen-tiered-high',
            search: 'gemini-4-hydrogen-sonar',
            image: 'gemini-3.1-flash-image',
          },
          availableModels: [
            'gemini-3.5-flash-lite',
            'gemini-3.8-flash-tiered',
            'gemini-4-neon-medium',
            'gemini-4-hydrogen-tiered-high',
          ],
        }),
      });
      return;
    }

    if (path === '/api/logs/recent' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          systemLogs: [],
          functionTraces: [],
          errorLogs: [],
        }),
      });
      return;
    }

    if (path === '/api/logs/client-error' && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'err-e2e-1',
          correlationId: 'cid-e2e',
          status: 'recorded',
        }),
      });
      return;
    }

    if (path === '/api/projects' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
      return;
    }

    if (path === '/api/projects' && method === 'POST') {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'proj-e2e-1',
          name: 'E2E Tasarım Projesi',
          mode: 'free',
          width: 1920,
          height: 1080,
          snapshot_count: 0,
          created_at: '2026-12-08T00:00:00Z',
          updated_at: '2026-12-08T00:00:00Z',
          scene_json: {
            id: 'proj-e2e-1',
            name: 'E2E Tasarım Projesi',
            mode: 'free',
            width: 1920,
            height: 1080,
            version: 1,
            backgroundHex: '#111318',
            layers: [],
          },
        }),
      });
      return;
    }

    if (path === '/api/design-theory/catalog' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          rules: [
            {
              id: 'rule-60-30-10',
              title: '60-30-10 Renk Dengesi',
              category: 'color',
              summary: 'Ana, ikincil ve vurgu rengi oran kuralı.',
              tokens: ['60%', '30%', '10%'],
            },
          ],
          sampleCards: [],
          correlationId: 'cid-e2e',
        }),
      });
      return;
    }

    if (path === '/api/design-theory/palette' && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          primaryHex: '#1E3A8A',
          secondaryHex: '#3B82F6',
          accentHex: '#F59E0B',
        }),
      });
      return;
    }

    if (path === '/api/design-theory/generate-logo' && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          layers: [
            { id: 'outer_frame', role: 'outer_frame', name: 'Dış Çerçeve', svgMarkup: '<svg/>' },
            { id: 'main_symbol', role: 'main_symbol', name: 'Ana Sembol', svgMarkup: '<svg/>' },
            { id: 'effect_glow', role: 'effect_glow', name: 'Efekt / Parlama', svgMarkup: '<svg/>' },
            { id: 'typography', role: 'typography', name: 'Tipografi', svgMarkup: '<svg/>' },
          ],
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"></svg>',
        }),
      });
      return;
    }

    if (path === '/api/agent/chat' && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          reply: 'Tasarım önerisi hazırlandı.',
          ghostPatch: null,
          executedVerification: false,
          modelUsed: 'gemini-3.8-flash-tiered',
          correlationId: 'cid-e2e',
        }),
      });
      return;
    }

    if (path === '/api/agent/qa' && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          answer: 'Seçili bölgede kontrast ve hizalama dengeli görünüyor.',
          suggestedPatch: null,
          modelUsed: 'gemini-3.8-flash-tiered',
          correlationId: 'cid-e2e',
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, correlationId: 'cid-e2e' }),
    });
  });

  if (typeof page.routeWebSocket === 'function') {
    await page.routeWebSocket('**/ws/**', (ws) => {
      ws.onMessage((message) => {
        if (typeof message === 'string' && message.includes('"ping"')) {
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        }
      });
    });
  }
}

test.describe('T32: Masaüstü 4 Modlu Stüdyo E2E Akışı', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('4 çalışma modu geçişi, hızlı katman ekle/undo/redo ve teşhis modalı', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await installStudioApiMocks(page);
    await page.goto('/');

    // Ana kabuk, üst başlık, tuval, sol araç şeridi ve sağ paneller görünür olmalı
    const header = page.locator('.studio-header');
    await expect(header).toBeVisible();
    await expect(header.getByText('OtoResim', { exact: true })).toBeVisible();
    await expect(page.getByLabel('OtoResim Tuvali')).toBeVisible();
    await expect(page.getByLabel('Araç Şeridi', { exact: true })).toBeVisible();

    const rightDock = page.getByLabel('Sağ Stüdyo Panelleri');
    await expect(rightDock).toBeVisible();
    await expect(page.getByLabel('Özellikler Paneli')).toBeVisible();
    const layersPanel = page.getByLabel('Katmanlar Paneli');
    await expect(layersPanel).toBeVisible();
    await expect(layersPanel.getByText('Katmanlar (0)')).toBeVisible();

    // 4 çalışma modu arasında geçiş
    const modeNav = page.getByLabel('Çalışma Modları');
    await expect(modeNav.getByRole('button', { name: 'Serbest', exact: true })).toHaveClass(
      /is-active/,
    );

    await modeNav.getByRole('button', { name: 'Video Kapak', exact: true }).click();
    const thumbnailPanel = page.getByLabel('Video Kapak Stüdyosu');
    await expect(thumbnailPanel).toBeVisible();
    await expect(thumbnailPanel.getByText('Video Kapak Stüdyosu')).toBeVisible();
    await expect(thumbnailPanel.getByText('Arayış İmza Formatı', { exact: true })).toBeVisible();

    await modeNav.getByRole('button', { name: 'Karakter', exact: true }).click();
    const characterPanel = page.getByLabel('Karakter Tasarım Stüdyosu');
    await expect(characterPanel).toBeVisible();
    await expect(characterPanel.getByText('Karakter Tasarım Stüdyosu')).toBeVisible();
    await expect(characterPanel.getByRole('button', { name: /Eline Oturt/ }).first()).toBeVisible();

    await modeNav.getByRole('button', { name: 'Logo Studyosu', exact: true }).click();
    const logoPanel = page.getByLabel('Logo Tasarım Stüdyosu');
    await expect(logoPanel).toBeVisible();
    await expect(logoPanel.getByText('Logo Tasarım Stüdyosu')).toBeVisible();
    await expect(
      logoPanel.getByRole('button', { name: '4 Katmanlı Vektör Logo Üret' }),
    ).toBeVisible();

    await modeNav.getByRole('button', { name: 'Serbest', exact: true }).click();
    await expect(modeNav.getByRole('button', { name: 'Serbest', exact: true })).toHaveClass(
      /is-active/,
    );
    await expect(thumbnailPanel).toBeHidden();
    await expect(characterPanel).toBeHidden();
    await expect(logoPanel).toBeHidden();

    // Hızlı Katman Ekle -> Metin -> Katmanlar (1) -> Geri Al (0) -> İleri Al (1)
    await layersPanel
      .getByRole('group', { name: 'Hızlı Katman Ekle' })
      .getByRole('button', { name: 'Metin', exact: true })
      .click();
    await expect(layersPanel.getByText('Katmanlar (1)')).toBeVisible();

    await page.getByRole('button', { name: 'Geri Al', exact: true }).click();
    await expect(layersPanel.getByText('Katmanlar (0)')).toBeVisible();

    await page.getByRole('button', { name: 'İleri Al', exact: true }).click();
    await expect(layersPanel.getByText('Katmanlar (1)')).toBeVisible();

    // Dev Diagnostics (Teşhis) modalı açma ve kapatma
    await page.getByRole('button', { name: 'Dev Diagnostics', exact: true }).click();
    const diagnosticsDialog = page.getByRole('dialog', {
      name: 'Geliştirici Teşhis ve Canlı Log Konsolu',
    });
    await expect(diagnosticsDialog).toBeVisible();
    await expect(diagnosticsDialog.getByText('Geliştirici Teşhis Konsolu')).toBeVisible();

    await diagnosticsDialog.getByRole('button', { name: 'Kapat', exact: true }).click();
    await expect(diagnosticsDialog).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test('Faz R1–R6: 15 araç şeridi, Delete/Temizle, Renk Eskiz, Model Seçici ve canlı audit logu', async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    const auditRequests: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));
    page.on('request', (req) => {
      if (req.url().includes('/commands/audit')) {
        auditRequests.push(req.url());
      }
    });

    await installStudioApiMocks(page);
    await page.goto('/');

    // 13 Photoshop aracı + El + Yakınlaştır = 15 araç düğmesi görünür olmalı
    const toolStrip = page.getByLabel('Araç Şeridi', { exact: true });
    await expect(toolStrip.locator('button.tool-btn')).toHaveCount(15);

    // U (Şekil) seçildiğinde 4 Boolean işlem düğmesi görünür olmalı
    await toolStrip.getByRole('button', { name: 'Şekil (U)', exact: true }).click();
    await expect(toolStrip.getByRole('button', { name: 'Birleştir (Unite)' })).toBeVisible();

    // Sol panel [Renk Eskiz] sekmesi ve semantik renk anlamları
    const directorPanel = page.getByLabel('AI Yönetmen Paneli');
    await directorPanel.getByRole('tab', { name: 'Renk Eskiz' }).click();
    const sketchPanel = directorPanel.getByLabel('Renk Eskiz Paneli');
    await expect(sketchPanel).toBeVisible();
    await expect(sketchPanel.getByLabel('Kırmızı anlamı')).toHaveValue('Bitkiler');
    await expect(sketchPanel.getByRole('button', { name: 'Katmanları Üret' })).toBeVisible();
    await directorPanel.getByRole('tab', { name: 'AI Yönetmen' }).click();

    // Üst çubuk Dışa Aktar (6 format) ve Modeller (Carbon seçeneği) menüleri
    await page.getByRole('button', { name: /Dışa Aktar/ }).click();
    const exportMenu = page.getByRole('menu', { name: 'Dışa Aktar Seçenekleri' });
    await expect(exportMenu).toBeVisible();
    await expect(exportMenu.getByRole('menuitem')).toHaveCount(6);

    await page.getByRole('button', { name: /Modeller/ }).click();
    const modelDialog = page.getByRole('dialog', { name: 'Model Seçici' });
    await expect(modelDialog).toBeVisible();
    await expect(modelDialog.getByLabel('fast modeli')).toContainText('gemini-4-carbon');
    await page.getByRole('button', { name: /Modeller/ }).click();

    // Projeyi Kaydet (proj-e2e-1) -> Katman ekle -> Delete ile sil -> canlı audit log isteği doğrula
    await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
    const layersPanel = page.getByLabel('Katmanlar Paneli');
    await layersPanel
      .getByRole('group', { name: 'Hızlı Katman Ekle' })
      .getByRole('button', { name: 'Şekil', exact: true })
      .click();
    await expect(layersPanel.getByText('Katmanlar (1)')).toBeVisible();

    await page.keyboard.press('Delete');
    await expect(layersPanel.getByText('Katmanlar (0)')).toBeVisible();
    await expect.poll(() => auditRequests.length).toBeGreaterThanOrEqual(1);

    // Mod panellerindeki R4/R5/R6 kontrolleri
    const modeNav = page.getByLabel('Çalışma Modları');
    await modeNav.getByRole('button', { name: 'Video Kapak', exact: true }).click();
    await expect(
      page.getByLabel('Video Kapak Stüdyosu').getByRole('button', {
        name: 'Kişi Fotoğrafı Yükle & Kes',
      }),
    ).toBeVisible();

    await modeNav.getByRole('button', { name: 'Logo Studyosu', exact: true }).click();
    await expect(
      page.getByLabel('Logo Tasarım Stüdyosu').getByRole('button', {
        name: 'Logo Oluştur',
        exact: true,
      }),
    ).toBeVisible();

    await modeNav.getByRole('button', { name: 'Karakter', exact: true }).click();
    await expect(
      page.getByLabel('Karakter Tasarım Stüdyosu').getByRole('button', {
        name: 'Pozdan AI Karakter & Eşya Üret',
      }),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});

test.describe('T31: Mobil Responsive Çekmece ve Taşma Kontrolü', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('375x812 mobilde tuval ve alt AI çekmecesi yatay taşma olmadan çalışır', async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await installStudioApiMocks(page);
    await page.goto('/');

    await expect(page.getByLabel('OtoResim Tuvali')).toBeVisible();

    const initialOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(initialOverflow.scrollWidth).toBeLessThanOrEqual(initialOverflow.innerWidth + 1);

    const mobileDrawer = page.locator('.mobile-drawer-shell');
    await expect(mobileDrawer).toBeVisible();

    const drawerBox = await mobileDrawer.boundingBox();
    expect(drawerBox).not.toBeNull();
    if (drawerBox) {
      expect(drawerBox.x).toBeGreaterThanOrEqual(0);
      expect(drawerBox.x + drawerBox.width).toBeLessThanOrEqual(376);
    }

    const promptInput = mobileDrawer
      .locator('input[type="text"], input:not([type]), textarea')
      .first();
    await expect(promptInput).toBeVisible();
    await promptInput.fill('Mobil sahne kontrastını artır');
    await expect(promptInput).toHaveValue('Mobil sahne kontrastını artır');

    const sendButton = mobileDrawer
      .locator('button[type="submit"], button:has-text("Gönder")')
      .first();
    if ((await sendButton.count()) > 0 && (await sendButton.isEnabled())) {
      await sendButton.click();
    }

    const afterOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(afterOverflow.scrollWidth).toBeLessThanOrEqual(afterOverflow.innerWidth + 1);

    expect(pageErrors).toEqual([]);
  });
});
