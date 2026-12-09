# DOK2 — Mevcut Kod Debug ve Akış Raporu (18 Doğrulanmış Kök Neden)

> **Doküman Seti (`docs/eksik-duzeltme/`):**
> [DOK1 (Eksik Tespiti & Gereksinimler)](./DOK1_HEDEF_VE_GEREKSINIMLER.md) · **DOK2 (Mevcut Kod Debug & 18 Kök Neden)** · [DOK3 (Endüstri & Algoritmik Çözümler)](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) · [DOK4 (Faz R1–R6 Geliştirme Planı)](./DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)

---

Bu rapor, mevcut kod tabanındaki gerçek dosya satırları ve fonksiyon çağrı akışları incelenerek tespit edilen **18 teknik boşluğu** belgeler.

---

## Bölüm A — Temel Tuval Etkileşimi & Araç Şeridi Sorunları (`Gap 01..05`)

### 1. Tuval Üzerinde Tıklamayla Katman Seçimi Yok (`Gap 01`)
- **Dosya & Satır:** `apps/web/src/engine/tools/PointerController.ts` → `onPointerDown` (satır 70–85), `apps/web/src/store/useStudioStore.ts` → `loadScene` / başlangıç seçimi.
- **Akış & Hata:** `tool === 'move'` durumunda `onPointerDown` doğrudan `this.ctx.getSelectedLayer()` çağırır; tıklanan `(input.x, input.y)` koordinatında hangi katmanın bulunduğu hiç hesaplanmaz. `layers[0]` arka plan seçiliyse tuvalde nereye tıklanırsa tıklansın hep arka plan taşınır.

### 2. Sürüklerken Canlı Hareket Görünmemesi & Boyut/Döndürme Tutamaç Eksikliği (`Gap 02`)
- **Dosya & Satır:** `apps/web/src/engine/tools/PointerController.ts` → `onPointerMove` (satır 117–146) & `onPointerUp` (satır 156–172); `apps/web/src/engine/canvaskit/SkiaRenderer.ts` (`drawSkiaSelectionBox`).
- **Akış & Hata:** `onPointerMove` içinde yalnızca `brush`, `sketch_guide`, `pen` ve `hand` araçları işlenir; `activeGestureTool === 'move'` veya `'shape'` için canlı önizleme callback'i yoktur. `layer.update` ancak `onPointerUp` anında gönderildiği için sürüklerken tuval donuk kalır. Seçim kutusunda köşe tutamaçları yoktur.

### 3. Klavye Silme (`Delete`/`Backspace`), Tuvali Temizle ve Görsel Yükle Eksik (`Gap 03`)
- **Dosya & Satır:** `apps/web/src/App.tsx` → `onKeyDown` (satır 369–418); `apps/web/src/components/layout/TopHeaderBar.tsx`.
- **Akış & Hata:** `onKeyDown` yalnızca `Ctrl+Z`, `Ctrl+Y`, `Ctrl+S`, `q` ve `TOOL_SHORTCUTS` anahtarlarını yakalar; `Delete` ve `Backspace` tanımlı değildir. Üst çubukta yerel görsel yükleme (`PNG/JPG/WebP/SVG`) veya `Tuvali Temizle` butonu yoktur.

### 4. 13 Araç Yerine 8 Araç & Etkileşimsiz Bezier/Boolean (`Gap 04`)
- **Dosya & Satır:** `apps/web/src/components/layout/LeftToolStrip.tsx` (satır 13–53), `apps/web/src/engine/tools/ToolManager.ts` (satır 6–43).
- **Akış & Hata:** Yalnızca `V, B, P, T, U, G, H, Z` araçları mevcuttur. Şeritte `M` (Seçim), `W` (Akıllı Dekupe), `A` (Bezier Düğüm Bükme — `path.bend_segment` motoru hazır olmasına rağmen tuval sürüklemesi yok), `K` (Renkli AI Eskiz kısayolu yerine `G` kullanılmış), `E` (Silgi), `Q` (Bölge Seç/Sor şeritte değil üst solda), `C` (Kırp), `I` (Damlalık) eksiktir; `U` altındaki Boolean (`unite/subtract/intersect/exclude`) butonları hiç render edilmez.

### 5. Fırça (`B`) ve Renkli Eskiz (`K`/`G`) Çizgilerinin Tuvalde Çizilmemesi (`Gap 05`)
- **Dosya & Satır:** `apps/web/src/engine/tools/PointerController.ts` (satır 178–206) vs `apps/web/src/engine/canvaskit/SkiaRenderer.ts` (satır 883–915 & 1054–1060).
- **Akış & Hata:** `PointerController`, fırça ve eskiz darbelerini `data.strokes: StrokeSample[]` olarak kaydeder. Buna karşın `SkiaRenderer`:
  - `case 'raster'` içinde `data.strokes` okumaz (varsayılan `256x256` düz mavi dikdörtgen çizer),
  - `case 'sketch_guide'` içinde `data.bezierPoints` okur (`data.strokes`'u yok sayar),
  - Canvas2D modunda `sketch_guide` için yalnızca boş bir dikdörtgen çerçeve çizer.

---

## Bölüm B — Ölü Modüller (`Unwired`) & Altyapı Kopuklukları (`Gap 06..10`)

### 6. `aiCutout.worker.ts` Hiç Bağlı Değil (`Gap 06`)
- **Dosya:** `apps/web/src/workers/aiCutout.worker.ts`
- **Durum:** Ürün kodunda (`App.tsx`, `LeftToolStrip.tsx`, `ThumbnailModePanel.tsx`) sıfır import vardır; yalnızca `apps/web/src/tests/faz2CutoutGhost.test.ts` içinde test edilmektedir.

### 7. `LiveRelightShader.ts` Hiç Bağlı Değil (`Gap 07`)
- **Dosya:** `apps/web/src/engine/canvaskit/LiveRelightShader.ts`
- **Durum:** `SkiaRenderer.ts` veya `App.tsx` tarafından hiç import edilmez. Sağ paneldeki canlı ışık sürgüleri (`RelightControlsSection.tsx`) SkSL shader'ını gerçek piksellere uygulamaz.

### 8. `.oresim` Kayıt, Çoklu Export Menüsü ve Model Seçici UI Yok (`Gap 08`)
- **Dosyalar:** `apps/web/src/engine/io/OresimSerializer.ts`, `apps/web/src/engine/io/ExportPipeline.ts`, `apps/web/src/components/layout/TopHeaderBar.tsx`.
- **Durum:** `OresimSerializer.ts` üretim UI'ında sıfır referansa sahiptir. `ExportPipeline.exportScene` (`PNG`, `<2MB JPG`, `WebP`, `SVG`, `PDF`, ayrı katman PNG'leri) ve `/api/models` üzerinden gelen Proxy model seçici (`FAST/SMART/EXPERT/Carbon`) `TopHeaderBar.tsx`'te bağlı değildir.

### 9. Canlı Komut Denetim Logları (`command_audit_logs`) Yazılmıyor (`Gap 09`)
- **Dosyalar:** `apps/web/src/services/apiClient.ts` (`recordCommandAudit`, satır 333), `apps/web/src/store/useStudioStore.ts` (`dispatchCommand`).
- **Durum:** `apiClient.recordCommandAudit` yalnızca tanımlanmış ama `dispatchCommand` içinden asla çağrılmadığı için canlı oturumda PostgreSQL `command_audit_logs` tablosu güncellenmez.

### 10. WebSocket Snapshot Doğrulama Döngüsü (`Observe -> Verify`) Atlanıyor (`Gap 10`)
- **Dosyalar:** `apps/web/src/App.tsx` (`handleSendAgentMessage`, satır 559–685) & `wsClient` (satır 253–313).
- **Durum:** Sohbet mesajları WS yerine `apiClient.agentChat` (`POST /api/agent/chat`) ile atıldığı için `orchestrator.py` içinde `ws_send=None` kalır; `request_snapshot` → `renderSnapshot()` → VLM kontrolü (`executedVerification`) ve canlı WS `step_progress` akışı devreye girmez.

---

## Bölüm C — Hibrit AI & Özel Modların Eksikleri (`Gap 11..18`)

### 11. Gerçek Hibrit Ayrım Yerine Tam Raster Üretim Sorunu (`Gap 11`)
- **Dosya & Satır:** `apps/api/agent/orchestrator.py` (satır 449–615).
- **Akış & Hata:** `KC-02` kuralına göre yazı, vektör çerçeve, eğri çizgi ve stiller deterministik MCP/Skia araçlarıyla çizilmelidir. Mevcut yapıda `orchestrator.py` logo çiziminde ya her şeyi dikdörtgene indirger ya da `gemini-nano-banana-3` çıktısına yazıyı/çerçeveyi gömüp sonradan piksel adalarına bölmeye çalışır. Maskot/karakter/kılıç/ejderha gibi özneler **şeffaf izole obje** (`alpha_refine` + opsiyonel `VTracer`) olarak üretilirken çerçeve/efekt/nadir fontlu eğri yazılar **doğrudan `text.create` / `text.warp_edge` / `path.create_bezier` / `layer.set_style` katmanı** olmalıdır.

### 12. Renkli AI Eskiz (`K`) Arayüzü ve Gerçek AI Üretimi Eksik (`Gap 12`)
- **Dosyalar:** `apps/web/src/components/panels/LeftDirectorPanel.tsx`, `apps/web/src/engine/tools/ColorSketchTool.ts`, `apps/api/routers/vision_router.py` (`sketch_to_layers`, satır 170–241).
- **Akış & Hata:**
  1. `LeftDirectorPanel.tsx` içinde `DOK4` §1.3'te yer alan `[Renk Eskiz]` sekmesi ve `[Katmanları Üret]` butonu yok; `ColorSketchTool.ts` üretim UI'ında hiç kullanılmıyor.
  2. `vision_router.py` içindeki `sketch_to_layers` fonksiyonu her renk bölgesi için `gemini-nano-banana-3` çağırıp obje (bitki, taş vb.) üretmek ve `alpha_refine` ile kesmek yerine, satır 199–214'te kullanıcının ham kırmızı/yeşil fırça piksellerini kopyalayıp geri döndürüyor.

### 13. `Q` Bölge Aracı Sabit Soru Gönderiyor & Bölgesel `1.6x` Düzenleme Yok (`Gap 13`)
- **Dosya & Satır:** `apps/web/src/App.tsx` → `handleRunRegionAsk` (satır 710–827).
- **Akış & Hata:** Kullanıcı tuvalde `Q` kutusu çizdiğinde soru sorulması yerine sabit `'Bu bölgedeki tasarım uyumu nasıl?'` metniyle doğrudan API çağrısı yapılıyor. Bölgesel metin kutusu (`Soru Sor` vs `Bölgeyi Değiştir / 1.6x Düzenle`) yok.

### 14. `Katmanlara Ayır` (`LayerDecomposeModal`) Veri Alanı Hatası (`Gap 14`)
- **Dosya & Satır:** `apps/web/src/App.tsx` → `handleDecomposeImage` (satır 867–882).
- **Akış & Hata:** `layer.create` çağrısında `x`, `y`, `width`, `height` alanları `item.bbox`'tan set edilmiyor ve görsel verisi `imageB64` yerine sadece `rgbaB64` olarak bırakılıyor; sonuçta `SkiaRenderer` katmanları `(0, 0)` konumunda `256x256` yer tutucu olarak çiziyor.

### 15. `AI Işıklandırma` (`relight`) Standart Görsel Katmanlarda Çalışmıyor (`Gap 15`)
- **Dosya & Satır:** `apps/web/src/App.tsx` → `handleTriggerAiRelight` (satır 894–935).
- **Akış & Hata:** Satır 900 yalnızca `target.data?.rgbaB64` kontrol eder (`imageB64`, `pngB64`, `dataUri` yok sayılır), boşsa sessizce `return` eder. Ayrıca `relight.live_apply` sonrası güncellenen piksel verisi `imageB64`/`dataUri`'ye yazılmadığı için tuval görseli yenilenmez.

### 16. Video Kapak Modunda Kişi Fotoğrafı Yükle → Kes → Işıklandır Eksik (`Gap 16`)
- **Dosya:** `apps/web/src/components/modes/ThumbnailModePanel.tsx` & `App.tsx`.
- **Akış & Hata:** Şablon ve YouTube `<2MB` JPG mevcuttur ancak kullanıcının fotoğraf yükleyip `aiCutout.worker` ile keserek `speaker_cutout` katmanına yerleştireceği ve arka plana göre ışık uyumu + arka plan blur/karartma uygulayacağı buton/akış eksiktir.

### 17. Logo Stüdyosunda `useAi: false` & `64x64` Sabit Mavi VTracer Stub (`Gap 17`)
- **Dosya & Satır:** `apps/web/src/App.tsx` → `handleGenerateLogo` (satır 1012) & `handleTraceSketchToSvg` (satır 1061–1085); `apps/web/src/components/modes/LogoStudioPanel.tsx`.
- **Akış & Hata:**
  1. Satır 1012'de `useAi: false` sabit kodludur (`EXPERT` AI SVG motoru hiç çağrılmaz).
  2. Satır 1064–1071'de `handleTraceSketchToSvg` aktif tuval/eskiz katmanını okumak yerine sabit `64x64` mavi (`#3B82F6`) test buffer'ını vektörleştirir.
  3. `LogoStudioPanel`'deki `Logo Oluştur` butonu scroll altında gizlenmektedir ve özellik panelinde nadir font seçici UI yoktur.

### 18. Karakter Modunda Pozdan Üretim, Gerçek Aksesuar & `useAi: true` El Kavrama Eksik (`Gap 18`)
- **Dosya & Satır:** `apps/web/src/App.tsx` → `handleAddPropLayer` (satır 1115–1129) & `handleStitchHandGrip` (satır 1131–1175); `apps/api/routers/character_router.py` (satır 125–166).
- **Akış & Hata:**
  1. Kırmızı/yeşil poz eskizinden AI ile şeffaf karakter üretme + ayrı katmanda AI aksesuar/kılıç üretme ucu yoktur (`handleAddPropLayer` boş `320x640` dikdörtgen ekler).
  2. `handleStitchHandGrip` satır 1152'de **`useAi: false`** gönderir ve dönen `res.stitchedCharacterPngB64` görselini karakter katmanına işlemeden sadece yeni bir overlay ekler; ayrıca karakter ve aksesuar farklı piksel boyutundaysa `character_router.py` satır 134 hata fırlatır.
