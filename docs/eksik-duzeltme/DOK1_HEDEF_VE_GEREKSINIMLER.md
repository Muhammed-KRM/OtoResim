# DOK1 — Eksik Tespiti, Hedefler ve Gereksinim Dokümanı (`DOK4` Tam Denetim Raporu)

> **Doküman Seti (`docs/eksik-duzeltme/`):**
> **DOK1 (Eksik Tespiti & Gereksinimler)** · [DOK2 (Mevcut Kod Debug & 18 Kök Neden)](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md) · [DOK3 (Endüstri & Algoritmik Çözümler)](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) · [DOK4 (Faz R1–R6 Geliştirme Planı)](./DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)

---

## 1. Yönetici Özeti ve Ana `DOK4` Şartnamesi Karşılaştırma Tablosu

Ana mühendislik şartnamesi ([`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](../DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)) içindeki **`ÖZ-01..ÖZ-16`** kesin özellikleri, **`KC-01..KC-08`** kırmızı çizgileri ve bölüm **`1.3` UI Haritası** gerçek disk koduyla satır satır denetlenmiştir.

**Genel Sonuç:** Arka uç algoritmalarının ve ön yüz worker/motor sınıflarının büyük bölümü birim testleriyle yazılmış olmasına karşın, gerçek uygulama arayüzünde (`apps/web/src/App.tsx`, `LeftToolStrip.tsx`, `PointerController.ts`, `TopHeaderBar.tsx`) **18 kritik kopukluk, ölü kod (`unwired`) ve `useAi: false` / test sabiti kilitlenmesi** tespit edilmiştir.

| Ana `DOK4` Kodu | Şartname Özelliği | Mevcut Durum | Tespit Edilen Temel Eksik / Kopukluk |
| :--- | :--- | :--- | :--- |
| **`ÖZ-01`** | **60 FPS Skia Hibrit Tuval** | **Kısmi** | Tuval tıklama hit-test (`move`) yok, sürüklerken canlı önizleme yok, köşe boyutlandırma/döndürme tutamaçları yok, klavyeden `Delete`/`Backspace` yok. |
| **`ÖZ-02`** | **Bezier & Boolean Vektör** | **Kısmi / Ölü** | `VectorPathEngine` mevcut ancak `A` (Düğüm Bükme) aracı UI'da yok; `U` (Boolean unite/subtract/intersect/exclude) butonları UI'da yok. |
| **`ÖZ-03`** | **Eğilebilir / Kavisli Tipografi** | **Çalışıyor / Eksik UX** | Motor Türkçe ve warp destekli; ancak Sağ Özellikler/Logo Stüdyosu'nda font ailesi & nadir font seçici UI yok. |
| **`ÖZ-04`** | **27 Blend Mode & Layer Styles** | **Çalışıyor** | `SkiaRenderer` ve `RightPropertiesPanel` ile bağlı. |
| **`ÖZ-05`** | **Tek Komut Motoru & Audit** | **Kısmi** | `Undo/Redo` çalışıyor; ancak `apiClient.recordCommandAudit` canlı kullanımda hiç çağrılmıyor, `command_audit_logs` boş kalıyor. |
| **`ÖZ-06`** | **`Ghost Preview` (`Pending` Yama)** | **Çalışıyor** | Son güncellemeyle kısmi toleranslı (`allowPartial`) ve sade UI barlı çalışıyor. |
| **`ÖZ-07`** | **Görsel Doğrulama Döngüsü** | **Kopuk / Ölü** | `App.tsx` sohbeti WS yerine HTTP POST ile attığı için `ws_send=None`; `request_snapshot -> VLM verify` canlıda hiç tetiklenmiyor. |
| **`ÖZ-08`** | **Ücretsiz İstemci Dekupe (\$0)** | **Ölü Kod (`Unwired`)** | `apps/web/src/workers/aiCutout.worker.ts` gerçek UI'da hiçbir yere bağlı değil (yalnızca testte import edilmiş). `W` aracı şeritte yok. |
| **`ÖZ-09`** | **Renk Kodlu AI Eskiz (`K`)** | **Kopuk / Eksik** | Fırça noktaları `data.strokes`'ta kaldığı için tuvalde çizilmiyor; `LeftDirectorPanel`'de `[Renk Eskiz]` sekmesi yok; `vision_router.py` AI obje üretmiyor. |
| **`ÖZ-10`** | **2 Kademeli Işık Uyumu** | **Kopuk** | `LiveRelightShader.ts` (0ms SkSL) hiç bağlı değil; `handleTriggerAiRelight` yalnızca `rgbaB64` okuyup sessizce çıkabiliyor. |
| **`ÖZ-11`** | **Akıllı Katman Ayırıcı** | **Alan Uyuşmazlığı** | `handleDecomposeImage` (`App.tsx`) `bbox -> x/y/width/height` ve `rgbaB64 -> imageB64` eşlemesi yapmıyor; kesilen parçalar `(0,0)`'da kutu görünüyor. |
| **`ÖZ-12`** | **Sıfır Kaymalı Kırp-Oturt (`1.6x`)** | **Kısmi** | `crop_stitch.py` arka uçta hazır; ancak `Q` bölgesel düzenleme ve Karakter `Eline Oturt` gerçek piksel/AI akışına tam bağlı değil. |
| **`ÖZ-13`** | **Video Kapak Modu (`16:9`)** | **Kısmi** | Şablon ve `<2MB` JPG var; **"Kişi Fotoğrafı Yükle → Arka Plan Kes → Işıklandır"** uçtan uca akışı eksik. |
| **`ÖZ-14`** | **Karakter Tasarımı Modu** | **Stub / `useAi: false`** | Poz eskizinden AI karakter + ayrı kılıç üretimi yok; eşya ekle boş kutu koyuyor; `Eline Oturt` `useAi: false` kilitli ve sonucu katmana uygulamıyor. |
| **`ÖZ-15`** | **Logo Stüdyosu & Teori** | **Stub / `useAi: false`** | `handleGenerateLogo` `useAi: false` kilitli; `handleTraceSketchToSvg` sabit `64x64` mavi test karesi çiziyor; buton scroll altında kalıyor. |
| **`ÖZ-16`** | **Bölge Seçimli Q&A (`Q`) & `.PSD`** | **Kısmi** | `.PSD` Aç/İndir çalışıyor; ancak `Q` aracı sabit soru metni gönderiyor; `.oresim`, çoklu Export (`PNG/WebP/SVG/PDF`) ve Model Seçici UI'da eksik. |
| **`KC-02`** | **Tipografi/Vektör İçin AI Yasağı** | **Denge Bozuk** | AI ya sadece ilkel şekil çiziyor ya da yazıyı/çerçeveyi düz raster resmin içine gömüyor; gerçek hibrit ayrım (vektör/metin MCP + izole özne AI) kurulmalı. |

---

## 2. İş Paketleri ve Kapsam (`İP-R1` .. `İP-R6`)

| İş Paketi | Başlık | Kapsanan Açıklar (`Gap`) |
| :--- | :--- | :--- |
| **`İP-R1`** | **Gerçek Tuval Etkileşimi & 13 Araçlık Şerit** | `Gap 01`, `Gap 02`, `Gap 03`, `Gap 04`, `Gap 05`: Piksel/alfa duyarlı hit-test, 60 FPS canlı sürükleme + köşe boyutlandırma/döndürme tutamaçları, `Delete`/`Backspace` silme, `Tuvali Temizle` + `Görsel Yükle`, 13 araç (`V, M, W, P, A, B, K, E, T, U, Q, C, I`), canlı Bezier düğüm bükme (`A`) ve Boolean butonları (`U`), fırça/eskiz çizgilerinin tuvalde gerçek görünümü. |
| **`İP-R2`** | **Gerçek Hibrit AI Orkestratörü & Nadir Tipografi** | `Gap 10`, `Gap 11`: Vektör çerçeve, eğri çizgi, bükümlü/nadir fontlu tipografi ve stil efektlerinin **gerçek düzenlenebilir MCP katmanı** olarak kalması; yalnızca organik öznelerin (bukalemun, karakter, kılıç, ejderha, bitki, taş) izole şeffaf RGBA katman olarak üretilmesi (`asset.generate_isolated_subject`); canlı WebSocket snapshot görsel doğrulama döngüsü ve nadir font kütüphanesi/seçicisi. |
| **`İP-R3`** | **Renkli AI Eskiz (`K`), Bölge Seçip Değiştir (`Q`), Işık & Ayrıştırma** | `Gap 06`, `Gap 07`, `Gap 12`, `Gap 13`, `Gap 14`, `Gap 15`: `LeftDirectorPanel`'de `[Renk Eskiz]` sekmesi + anlam haritası + `/api/vision/sketch-to-layers` içinde gerçek `generate_image` + `alpha_refine` + `deterministic_relight`; `Q` aracı için inline soru/bölgesel düzenleme penceresi (`1.6x` inpaint); `LiveRelightShader` bağlantısı + `aiCutout.worker` bağlantısı; `Katmanlara Ayır` ve `AI Relight` alan düzeltmeleri. |
| **`İP-R4`** | **Video Kapak Uçtan Uca Kişi Kesim & Işıklandırma** | `Gap 16`: `ThumbnailModePanel` içinde bilgisayardan kişi fotoğrafı yükleme → `aiCutout.worker` ile ücretsiz şeffaf dekupe → hedef şablondaki `speaker_cutout` yuvasına yerleştirme ve arka plana göre otomatik ışıklandırma + arka plan blur/karartma kaydırıcıları. |
| **`İP-R5`** | **Logo Stüdyosu Gerçek AI Vektör & VTracer** | `Gap 17`: `useAi: true` desteği ile `EXPERT` çok katmanlı 4 vektör SVG üretimi, `VTracer` için gerçek tuval/eskiz piksel okuma, sticky `Logo Oluştur` butonu, font ailesi & kavis/warp önizleme kontrolleri. |
| **`İP-R6`** | **Karakter Modu Gerçek Poz/Kılıç/El Kavrama + Tam Export/Audit/E2E** | `Gap 08`, `Gap 09`, `Gap 18`: Kırmızı/yeşil poz eskizinden şeffaf karakter + ayrı katmanda şeffaf kılıç üretimi, tuvale hizalı gerçek `useAi: true` `Eline Oturt` uygulaması (`stitchedCharacter` güncelleme + `upperFingerMask` üst katman); `OresimSerializer` (`.oresim` aç/kaydet), `"Dışa Aktar ▾"` menüsü, Model Seçici, canlı `command_audit_logs` kaydı ve Playwright E2E doğrulaması. |

---

## 3. Kesin Kabul Kriterleri (`AK-R01` .. `AK-R18`)

1. **`AK-R01` (Hit-Test Seçim):** Tuvaldeki arka planın üstünde bulunan herhangi bir şeffaf obje veya metne tıklandığında, arka plan değil en üstteki piksel/alfa yoğunluğu `> 0` olan katman seçilir.
2. **`AK-R02` (Canlı Sürükleme & Tutamaçlar):** `Move (V)` ile sürüklerken katman 60 FPS tuval üzerinde anlık hareket eder; fare bırakıldığında tek bir `Undo`'luk `layer.update` kaydı oluşur. Köşe tutamaçlarıyla boyut ve döndürme değişir.
3. **`AK-R03` (Silme, Temizle & Yükleme):** Seçili katman `Delete` veya `Backspace` ile silinir; **"Tuvali Temizle"** tüm katmanları güvenli tek geri alınabilir adımda temizler; **"Görsel Yükle"** PNG/JPG/WebP/SVG dosyasını doğrudan katman yapar.
4. **`AK-R04` (13 Araç & Görünür Eskiz/Fırça):** Sol araç şeridindeki tüm 13 araç aktiftir; `Brush (B)` ve `Sketch (K/G)` ile çizilen çizgiler sürüklerken ve bıraktıktan sonra doğru renk/kalınlıkla görünür.
5. **`AK-R05` (Gerçek Hibrit Çıktı):** AI sohbetten logo/kompozisyon istendiğinde metin (`text.create` + `text.warp_edge`), çerçeve/eğri (`vector` / `shape`) katmanları düzenlenebilir kalır; yalnızca maskot/obje şeffaf RGBA katman olarak eklenir.
6. **`AK-R06` (Renk Eskiz `K` Üretimi):** Kırmızı (bitki) ve yeşil (taş) çizimler sonrası **"Katmanları Üret"** tıklandığında her renk için ayrı taşınabilir şeffaf obje katmanı ve ışık uyumu oluşur.
7. **`AK-R07` (Bölge `Q` Soru & Bölgesel Değişiklik):** `Q` ile alan seçilince açılan kutucuktan hem soru sorulabilir hem bölgesel değişiklik (`1.6x` maskeli onarım/düzenleme) yapılabilir.
8. **`AK-R08` (Video Kapak Kişi Kesimi):** Yüklenen kişi fotoğrafı istemcide `aiCutout.worker` ile kesilir ve arka plan rengine göre ışıklandırılır.
9. **`AK-R09` (Karakter Eline Oturt):** Karakter + ayrı kılıç katmanı üzerinde `Eline Oturt` çalıştırıldığında gerçek `useAi: true` sonucu karakter eline işlenir ve bağımsız `Üst Parmak Maskesi` katmanı kılıcın üstüne konur.
10. **`AK-R10` (Logo Stüdyosu AI & VTracer):** `Logo Oluştur` gerçek `useAi` seçeneğiyle çalışır; `Eskiz -> SVG` gerçek tuval piksellerini `vtracer.worker` üzerinden vektörleştirir.
11. **`AK-R11` (Tam Audit & WS Doğrulama):** Her kullanıcı/AI komutu `POST /api/projects/{id}/audit` ucuna düşer; WS oturumu aktifken snapshot görsel doğrulaması çalışır.
12. **`AK-R12` (`.oresim` & Çoklu Export & Model Seçici):** Üst barda `.oresim`, `PNG`, `<2MB JPG`, `WebP`, `SVG`, `PDF`, `Ayrı PNG` dışa aktarımları ve canlı Proxy model seçicisi çalışır.
