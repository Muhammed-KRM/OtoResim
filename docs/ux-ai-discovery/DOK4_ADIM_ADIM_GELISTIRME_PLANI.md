# DOK4 — Adım Adım Geliştirme Planı (Nasıl Geliştireceğiz?)

> **Doküman Seti:**
> [DOK1 (Hedef & Gereksinimler)](./DOK1_HEDEF_VE_GEREKSINIMLER.md) · [DOK2 (Mevcut Kod Debug & Akış)](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md) · [DOK3 (Endüstri & Benzer Projeler)](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) · **DOK4 (Adım Adım Geliştirme Planı)**

---

## 1. Faz Sırası ve Bağımlılık Diyagramı

[DOK1](./DOK1_HEDEF_VE_GEREKSINIMLER.md) içindeki 5 iş paketi, [DOK2](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md) bulguları ve [DOK3](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) mimari çıkarımları doğrultusunda 4 ardışık geliştirme aşamasına bölünmüştür:

```text
[Aşama 1: İptal, Geri Alma & Hızlandırma (İP-1)]
        │
        ▼
[Aşama 2: Clarify-First AI Orkestrasyonu & Z-Order Kilidi (İP-2, İP-3)]
        │
        ▼
[Aşama 3: Sade Önizleme UX, Seçenek Çipleri & Undo Toast (İP-3, İP-5)]
        │
        ▼
[Aşama 4: Sohbet ↔ Logo Stüdyosu Senkronu & Renk Rolü Seçici (İP-4)]
```

---

## 2. Aşama Aşama Teknik Uygulama Planı

### Aşama 1 — İstek İptali, Geri Yükleme & Boş Tuval Hızlandırması (İP-1)
- **Değişecek Dosyalar:**
  - `apps/web/src/services/apiClient.ts`: `requestJson` ve `agentChat` imzalarına `signal?: AbortSignal` eklenmesi.
  - `apps/web/src/stores/agentStore.ts` (veya ilgili store): `lastSubmittedPrompt`, `abortActiveRequest` durumları.
  - `apps/web/src/App.tsx` (`handleSendAgentMessage`, satır 542–604):
    - `studio.document.layers.length === 0` iken `snapshotBase64` üretiminin atlanması.
    - Aktif `AbortController` referansı tutulması; iptal (`AbortError`) yakalandığında son mesajın sohbetten çıkarılıp `draftPrompt` olarak girdi kutusuna geri konması.
  - `apps/web/src/components/panels/LeftDirectorPanel.tsx`: Yükleme sırasında **Gönder** yerine **Durdur (`Square` ikonu)** butonu ve `Esc` kısayolu; aşamalı ilerleme metni.

### Aşama 2 — Clarify-First AI Orkestrasyonu & Z-Order Kilidi (İP-2, İP-3)
- **Değişecek Dosyalar:**
  - `apps/api/agent/orchestrator.py`:
    - `_INTENT_SYSTEM_PROMPT`: `"advice_discover" | "edit" | "qa" | "chat"` sınıflandırması + öneri/fikir anahtar kelime güven ağı (`nasıl`, `öner`, `fikir`, `ne yapabilirim`, `yardım`).
    - `advice_discover` durumunda `tools=None` ile çağrı yapılması; 2–4 netleştirici soru + `clarificationOptions: list[dict[str, str]]` (`label`, `promptText`) üretilmesi.
    - `_DIRECTOR_SYSTEM_PROMPT`: Araç üretildiğinde dahi **mutlaka** kullanıcıya sade Türkçe açıklama (`reply`) yazma zorunluluğu; arka plan şekillerini **önce** (en alta) ekleme kuralı.
  - `apps/api/agent/mcp_tools.py` (`build_ghost_patch`, satır 458):
    - `semanticRole in {"background", "backdrop"}` veya tuvalin ≥%85 alanını kaplayan düz şekil komutlarını otomatik olarak komut listesinin başına (`index 0`) taşıyan `_enforce_background_z_order(commands, canvas_width, canvas_height)` yardımcısı.
  - `apps/api/routers/agent_router.py` & `packages/shared-schema`: Yanıt şemasına opsiyonel `clarificationOptions` ve `detectedBrand` (`brandName`, `primaryHex`) alanlarının eklenmesi.

### Aşama 3 — Sade Önizleme UX, Seçenek Çipleri & Undo Toast (İP-3, İP-5)
- **Değişecek Dosyalar:**
  - `apps/web/src/components/panels/LeftDirectorPanel.tsx` (satır 457–545):
    - Teknik jargonun kaldırılması: *"GhostPatch Önizleme"* → **"Tasarım Önizlemesi"**, *"VLM Doğrulaması: İnceleme Önerilir"* → **"Onayınızı Bekliyor"**, *"Onayla ve Uygula"* → **"Değişiklikleri Uygula"**, *"Reddet"* → **"Vazgeç"**.
    - Asistan mesajlarının altında `clarificationOptions` tıklanabilir seçim çiplerinin render edilmesi.
  - `apps/web/src/App.tsx`:
    - `stagedPreviewDoc` aktifken tuvalin üst orta kenarında yüzer **`Önizleme Modu — Henüz uygulanmadı [Uygula] [Vazgeç]`** çubuğu.
    - Yama veya tasarım kartı uygulandığında 6 sn'lik **`"Uygulandı — [Geri Al]"`** toast bildirimi (`undo()` bağlantılı).
    - `Serbest` modda logo/karakter/video kapak anahtar kelimeleri algılandığında sohbet üstünde nazik mod geçiş çipi.

### Aşama 4 — Sohbet ↔ Logo Stüdyosu Senkronu & Renk Rolü Seçici (İP-4)
- **Değişecek Dosyalar:**
  - `apps/web/src/components/modes/LogoStudioPanel.tsx`:
    - Seçilen ana rengin 60-30-10 içindeki yerini belirleyen **Renk Rolü Seçici**: `Ana Logo / Vurgu (%30/%10)` (varsayılan — kullanıcının rengini korur, yüksek kontrastlı koyu/açık zemin önerir) vs. `Zemin Rengi (%60)`.
    - `DEFAULT_LOGO_CARDS` üzerine tıklandığında mevcut çalışmayı etkileme bilgisinin netleştirilmesi.
  - `apps/web/src/App.tsx`:
    - AI yanıtından veya kullanıcı mesajından çıkan `brandName` ve `#HEX` renklerinin Logo Stüdyosu'na otomatik/tek tıkla aktarılması.

---

## 3. Doğrulama ve Test Kapıları

Her aşama tamamlandığında aşağıdaki kontroller %100 yeşil geçmelidir:
1. **Backend Lint & Test:**
   - `.\apps\api\.venv\Scripts\ruff.exe check apps\api`
   - `.\apps\api\.venv\Scripts\pytest.exe -v` (yeni eklenecek testler: `advice_discover` 0 `tool_call` testi, `clarificationOptions` şema testi, `_enforce_background_z_order` testi).
2. **Frontend Tip & Birim Testleri:**
   - `npm run typecheck`
   - `npm test` (yeni eklenecek Vitest testleri: `AbortController` ile iptal + prompt geri yükleme, sade önizleme metinleri, seçenek çipleri tıklama, `LogoStudioPanel` renk rolü koruma testi).
3. **Canlı Uçtan Uca Duman Testi (`baslat.bat`):**
   - Boş tuvalde *"Nasıl bir logo yapabilirim?"* isteğinin ≤15 sn içinde soru/öneri + çip döndürdüğünün ve tuvale katman eklemediğinin doğrulanması.
   - İstek sırasındayken **Durdur** ile kesilip metnin girdi kutusuna döndüğünün doğrulanması.
