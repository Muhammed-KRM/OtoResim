# DOK4 — Adım Adım Geliştirme Planı (Eksik Düzeltme & Tamamlama Fazları `R1..R6`)

> **Doküman Seti (`docs/eksik-duzeltme/`):**
> [DOK1 (Eksik Tespiti & Gereksinimler)](./DOK1_HEDEF_VE_GEREKSINIMLER.md) · [DOK2 (Mevcut Kod Debug & 18 Kök Neden)](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md) · [DOK3 (Endüstri & Algoritmik Çözümler)](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) · **DOK4 (Faz R1–R6 Geliştirme Planı)**

---

## 1. Faz Sırası ve Bağımlılık Diyagramı

[DOK1](./DOK1_HEDEF_VE_GEREKSINIMLER.md) içindeki 6 iş paketi, [DOK2](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md)'deki 18 kök neden ve [DOK3](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) mimari desenlerine göre 6 fazda sırayla geliştirilecektir:

```mermaid
flowchart LR
    R1["Faz R1: Temel Tuval Etkileşimi<br/>Hit-Test · Canlı Sürükle/Tutamaç · Delete · 13 Araç · Bezier/Boolean · Fırça Çizimi"] --> R2["Faz R2: Gerçek Hibrit AI & WS Doğrulama<br/>İzole Özne + Editör Vektör/Warp · WS Snapshot Verify · Nadir Font Seçici"]
    R2 --> R3["Faz R3: Renk Eskiz K · Bölge Q · Canlı/AI Relight · Katmanlara Ayır<br/>[Renk Eskiz] Sekmesi · Kırmızı/Yeşil AI Üretim · Q 1.6x Düzenle · SkSL Relight"]
    R3 --> R4["Faz R4: Video Kapak Tam Akış<br/>Kişi Foto Yükle -> aiCutout.worker -> speaker_cutout + Otomatik Işık Uyumu"]
    R4 --> R5["Faz R5: Logo Stüdyosu Tam Vektör<br/>useAi: true EXPERT SVG · Gerçek Tuval VTracer · Sticky Logo Oluştur"]
    R5 --> R6["Faz R6: Karakter Tam Akış + Export/Audit/E2E<br/>Pozdan Karakter + Kılıç + useAi:true Eline Oturt · .oresim · Çoklu Export · Model Seçici · Audit · E2E"]
```

---

## 2. Faz Faz Uygulama Aşamaları

### Faz R1 — Gerçek Tuval Etkileşimi, 13 Araçlık Şerit, Bezier/Boolean & Fırça/Eskiz Görünürlüğü
- **Kapsanan Açıklar:** `Gap 01`, `Gap 02`, `Gap 03`, `Gap 04`, `Gap 05`
- **Değişecek / Eklenecek Dosyalar:**
  - `apps/web/src/engine/tools/HitTestEngine.ts` *(yeni)*: Ters dönüşüm matrisiyle `hitTestLayers(layers, x, y)` ve seçim tutamacı testi (`hitTestTransformHandles`).
  - `apps/web/src/engine/tools/PointerController.ts`:
    - `move (V)`: Tıklamada otomatik `onSelectLayer(hitId)`, sürüklemede canlı transient güncelleme + bırakmada tek `layer.update`; köşe tutamaçlarından ölçekleme & döndürme.
    - `node_bend (A)`: Seçili vektör katmanın en yakın Bezier noktasını/tutamacını yakalayıp sürükleyince `path.bend_segment` çalıştırma.
    - `brush (B)` / `sketch_guide (K)`: Canlı çizim önizlemesi callback'i + `I` (Damlalık), `M` (Seçim), `W` (Akıllı Dekupe), `E` (Silgi), `C` (Kırp), `Q` (Bölge Sor) destekleri.
  - `apps/web/src/engine/canvaskit/SkiaRenderer.ts`:
    - `case 'raster'` ve `case 'sketch_guide'` içinde `data.strokes` dizisinin gerçek path olarak (`WebGL` + `Canvas2D`) çizilmesi.
    - `drawSkiaSelectionBox` içine 8 köşe boyutlandırma + üst döndürme tutamacı ve `node_bend (A)` modunda Bezier düğüm/handle çizimi.
  - `apps/web/src/components/layout/LeftToolStrip.tsx` & `ToolManager.ts`: 13 araç (`V, M, W, P, A, B, K, E, T, U, Q, C, I`) + `U` aktifken Boolean çubuğu (`Birleştir / Çıkar / Kesiştir / Hariç Tut` -> `path.boolean_op`).
  - `apps/web/src/components/layout/TopHeaderBar.tsx` & `App.tsx`: `Delete`/`Backspace` kısayolu, **"Görsel Yükle"** (`PNG/JPG/WebP/SVG`) ve **"Tuvali Temizle"** butonları.
- **Doğrulama Kapısı (`TR01..TR04`):** `HitTestEngine` piksel/AABB birim testi, canlı sürükleme/tutamaç/silme Vitest testi, `B`/`K` çizimlerinin render edildiğinin doğrulanması.

---

### Faz R2 — Gerçek Hibrit AI Orkestratörü, WS Görsel Doğrulama & Nadir Font Sistemi
- **Kapsanan Açıklar:** `Gap 10`, `Gap 11` (+ `ÖZ-03`, `ÖZ-07`, `KC-02`)
- **Değişecek / Eklenecek Dosyalar:**
  - `apps/web/src/engine/fonts/fontCatalog.ts` *(yeni)*: Türkçe karakter uyumlu nadir display font kataloğu (`Cinzel Decorative`, `Syne`, `Unbounded`, `Bricolage Grotesque`, `Chakra Petch`, `Marcellus`, `Fraunces`, `Philosopher`, `Cormorant Garamond`, `Audiowide`) + tekil yükleme yardımcısı.
  - `apps/web/src/components/panels/RightPropertiesPanel.tsx`: Metin katmanları için nadir font seçici dropdown + kavis (`warp`) hızlı kontrolü.
  - `apps/api/agent/orchestrator.py`:
    - **Gerçek Hibrit Mimari:** Organik özne gerektiğinde (`maskot`, `bukalemun`, `ejderha`, `kılıç`, `karakter`) `gemini-nano-banana-3`'ten *"isolated subject ONLY, no text, no frame, solid neutral backdrop"* ürettirip `alpha_refine.decontaminate_and_refine_alpha` ile şeffaf özne katmanı çıkartır.
    - Eşzamanlı olarak zemin (`shape`), çerçeve (`layer.create`), efekt (`layer.set_style`) ve **nadir fontlu kavisli tipografiyi (`text.create` + `text.warp_edge`)** ayrı düzenlenebilir MCP katmanları olarak aynı `GhostPatch`'te birleştirir!
  - `apps/web/src/App.tsx`: WebSocket `/ws/session/{id}` bağlıyken `handleSendAgentMessage` mesajlarını WS üzerinden göndererek canlı `step_progress` ve `request_snapshot` -> `renderSnapshot()` -> `VLM` görsel doğrulama döngüsünü aktif eder (WS bağlı değilse REST fallback).
- **Doğrulama Kapısı (`TR05..TR07`):** Hibrit logo testinde `text.create` + `text.warp_edge` + izole şeffaf `raster` katmanlarının birlikte oluşması (`pytest`), WS doğrulama döngüsü testi (`pytest/vitest`).

---

### Faz R3 — Renkli AI Eskiz (`K`), Bölge `Q` Soru/Düzenle, `LiveRelightShader` & `Katmanlara Ayır`
- **Kapsanan Açıklar:** `Gap 06`, `Gap 07`, `Gap 12`, `Gap 13`, `Gap 14`, `Gap 15`
- **Değişecek / Eklenecek Dosyalar:**
  - `apps/api/routers/vision_router.py`:
    - `/api/vision/sketch-to-layers`: `useAi: bool = True` bayrağı ve her renk bölgesinin `label`/`prompt` açıklamasına göre `proxy_client.generate_image` + `decontaminate_and_refine_alpha` ile **gerçek şeffaf obje (bitki, taş vb.) üretimi** ve ardından `apply_deterministic_relight` (Proxy yoksa veya `useAi=False` ise deterministik fallback).
    - `/api/vision/region-inpaint`: `Q` kutusu için `1.6x` bağlamsal kırpım + AI bölgesel düzenleme + `feathered alpha stitch` ucu.
  - `apps/web/src/components/panels/LeftDirectorPanel.tsx`: `[AI Yönetmen]` yanında **`[Renk Eskiz]`** sekmesi — renk anlam editörü (`#FF0000: Bitkiler`, `#00C853: Taşlar`, `#FFD600: Işık Yönü`) + **"Katmanları Üret"** butonu (`ColorSketchTool.exportSketchPayload` -> `/api/vision/sketch-to-layers`).
  - `apps/web/src/App.tsx` & `SkiaRenderer.ts`:
    - `Q` bölgesi çizilince sabit metin yerine inline yüzer prompt barı: **`[AI'ya Sor]`** veya **`[Bölgeyi Düzenle (1.6x)]`**.
    - `W` aracı veya Dekupe aksiyonu için `aiCutout.worker.ts` bağlantısı.
    - `SkiaRenderer.ts` içine `LiveRelightShader.ts` (0ms SkSL renk sıcaklığı & rim-light) entegrasyonu.
    - `handleDecomposeImage` (`bbox -> x/y/width/height`, `rgbaB64 -> imageB64`) ve `handleTriggerAiRelight` (`imageB64`/`dataUri` okuma & yazma) düzeltmeleri.
- **Doğrulama Kapısı (`TR08..TR11`):** Renk eskizinden AI obje üretimi (`pytest`), `Decompose` ve `AI Relight` piksel/konum güncelleme testi (`vitest`), `Q` inline prompt testi.

---

### Faz R4 — Video Kapak (`16:9`) Uçtan Uca Kişi Fotoğrafı → Dekupe → Işık Uyumu
- **Kapsanan Açıklar:** `Gap 16`
- **Değişecek Dosyalar:**
  - `apps/web/src/components/modes/ThumbnailModePanel.tsx` & `App.tsx`:
    - **"Kişi Fotoğrafı Yükle & Kes"** butonu: Seçilen fotoğrafı `aiCutout.worker.ts` (veya backend `alpha_refine` fallback) ile keser, `speaker_cutout` katmanına yerleştirir ve arka plan medyan rengine göre `live` / `ai` ışık uyumu uygular.
    - Arka plan katmanı için canlı **Bulanıklık (`0–30px`)** ve **Karartma/Vinyet** kaydırıcıları.
- **Doğrulama Kapısı (`TR12`):** Yüklenen test fotoğrafının dekupe edilip `speaker_cutout` katmanına ışık uyumuyla yerleştiğini ve `<2MB` JPG export çıktısını doğrulayan Vitest testi.

---

### Faz R5 — Logo Stüdyosu Gerçek AI SVG (`useAi: true`) & Gerçek Tuval `VTracer`
- **Kapsanan Açıklar:** `Gap 17`
- **Değişecek Dosyalar:**
  - `apps/web/src/components/modes/LogoStudioPanel.tsx`: `Logo Oluştur` butonunun üstte sabit/kolay erişilebilir konumu, **"AI ile Özgün Vektör Üret"** anahtarı, font ailesi & kavis kontrolü.
  - `apps/web/src/App.tsx`:
    - `handleGenerateLogo`: `useAi: true` (kullanıcı seçimine göre `EXPERT` modelden gerçek 4 katmanlı SVG alır, hata durumunda deterministik 4 katmana düşer).
    - `handleTraceSketchToSvg`: Sabit `64x64` mavi kare yerine seçili eskiz/raster katmanın veya tuval bölgesinin gerçek piksel buffer'ını `SkiaRenderer` / canvas üzerinden okuyup `vtracer.worker.ts` ile SVG vektöre çevirir.
- **Doğrulama Kapısı (`TR13..TR14`):** `useAi: true` SVG çağrısı ve gerçek piksel buffer ile `vtracer.worker` testi.

---

### Faz R6 — Karakter Modu Gerçek Poz/Kılıç/El Kavrama + `.oresim`, Çoklu Export, Audit & Playwright E2E
- **Kapsanan Açıklar:** `Gap 08`, `Gap 09`, `Gap 18` (+ `T30..T32`)
- **Değişecek Dosyalar:**
  - `apps/api/routers/character_router.py` & `apps/web/src/components/modes/CharacterModePanel.tsx`:
    - `/api/vision/pose-to-character`: Kırmızı/yeşil poz eskizinden çıkarılan `pose_description` ile `gemini-nano-banana-3` + `alpha_refine` kullanarak şeffaf karakter katmanı ve isteğe bağlı ayrı şeffaf aksesuar/kılıç katmanı üretme.
  - `apps/web/src/App.tsx`:
    - `handleAddPropLayer`: İstenen isim/açıklamaya göre (kılıç, kalkan, asa) şeffaf AI aksesuar üretimi (veya dosya yükleme).
    - `handleStitchHandGrip`: Karakter ve aksesuar katmanlarını tam kanvas boyutunda (`width x height`) offscreen RGBA PNG'lere rasterize edip `useAi: true` ile `/api/vision/crop-stitch` çağırır; dönen `stitchedCharacterPngB64`'ü karakter katmanına uygular ve `upperFingerMaskPngB64` katmanını kılıcın üstüne ekler.
  - `apps/web/src/components/layout/TopHeaderBar.tsx` & `useStudioStore.ts`:
    - `OresimSerializer` (`.oresim` Kaydet / Aç), **"Dışa Aktar ▾"** menüsü (`PNG`, `<2MB JPG`, `WebP`, `SVG`, `PDF`, `Katmanları Ayrı PNG İndir`), canlı `/api/models` **Model Seçici** (elle `Carbon` seçme opsiyonu dahil) ve `dispatchCommand` içinde asenkron `apiClient.recordCommandAudit` çağrısı.
  - `tests/e2e/studio.spec.ts`: Tüm modlar, tuval sürükleme, silme ve `5'li DB log` kontrolü için gerçek E2E doğrulama.
- **Doğrulama Kapısı (`TR15..TR18`):** Karakter poz→üretim→`Eline Oturt` uçtan uca akışı, `command_audit_logs` canlı yazım doğrulaması ve tam `ruff + pytest + tsc + vitest + playwright` kapısı.

---

## 3. Zorunlu Güvenlik, Bellek ve Test Kuralları

1. **RAM/VRAM Koruma (`4 GB VRAM`):** İstemci dekupe (`aiCutout.worker`) ve VTracer her zaman `<= 1536px` ölçekleme tavanına uyar; Proxy çağrıları `Semaphore(2)` ve timeout korumalıdır.
2. **Sıfır Mutlak Yol (`KC-06`):** Hiçbir dosyada sürücü/kullanıcı mutlak yolu kullanılmaz.
3. **Her Faz Sonu Yeşil Kapı:** `.\apps\api\.venv\Scripts\ruff.exe check apps\api`, `.\apps\api\.venv\Scripts\pytest.exe -v`, `npm run typecheck`, `npm test`, `npm run build:web`.
