# DOK3 — Endüstri, Benzer Projeler ve Literatür Araştırması (En İyi Mimari Modeller)

> **Doküman Seti (`docs/eksik-duzeltme/`):**
> [DOK1 (Eksik Tespiti & Gereksinimler)](./DOK1_HEDEF_VE_GEREKSINIMLER.md) · [DOK2 (Mevcut Kod Debug & 18 Kök Neden)](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md) · **DOK3 (Endüstri & Algoritmik Çözümler)** · [DOK4 (Faz R1–R6 Geliştirme Planı)](./DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)

---

## 1. İncelenen Lider Tasarım Araçları ve Algoritmalar

Bu dokümanda `Gap 01..18` sorunlarını Photoshop, Figma, Illustrator, Penpot, GraphiteEditor ve Krita AI Diffusion kalitesinde (ve daha iyi entegrasyonla) çözmek için endüstri standartları incelenmiştir.

| Referans Sistem | Çözülen Problem | Matematiksel / Mimari Yaklaşım | OtoResim Uyarlaması |
| :--- | :--- | :--- | :--- |
| **Figma / GraphiteEditor** | Tıklama ile doğru katman seçimi & 60 FPS akıcı sürükleme | **Ters Z-Sırası Hit-Test + Geçici Gizmo Durumu:** `layers[N-1..0]` sırasıyla katmanın ters dönüşüm matrisi (`T⁻¹`) noktaya uygulanır; AABB içi piksel/alfa yoğunluğu `alpha > 8` veya path konturu kontrol edilir. Sürükleme sırasında `Undo` yığını kirletilmeden transient transform çizilir; tek `commit` `pointerUp`'ta yapılır. | `HitTestEngine` + `PointerController` `onPointerMove` canlı transient transform + 8 köşe/rotasyon gizmo tutamacı. |
| **GraphiteEditor / Penpot** | Etkileşimli Bezier bükme & Shape Boolean | **Seçili Düğüm & İki-Yol Skia `PathOp`:** Düğüm ve `inX/inY`, `outX/outY` tutamaçları doğrudan tuvalde sürüklenir; `U` altından `PathOp.Union / Difference / Intersect / XOR` çağrılır. | `A` aracı aktifken Bezier düğüm/handle çizimi + sürüklemesi; `U` aracında 4 Boolean aksiyon butonu. |
| **storytold/photocraft & Penpot MCP** | Hibrit AI vs Editör Araçları sınırı (`KC-02`) & görsel öz-doğrulama | **Sert Araç Ayrımı + WS Snapshot Loop:** Yazı, kavis (`warp`), çerçeve ve ışık/gölge efektleri kesinlikle native editör komutlarıyla oluşturulur; yalnızca organik varlık (maskot/ejderha/kılıç/bitki) **düz nötr arka planda üretilip şeffaf RGBA** yapılır (`alpha_refine`). Her yama sonrası WS üzerinden `renderSnapshot()` alınıp VLM taşma/kontrast kontrolü koşar. | `asset.generate_isolated_subject` + `orchestrator.py` hibrit MCP şablonu + WS `sendChatWithVerify()` akışı. |
| **Krita AI Diffusion & InvokeAI** | Renkli eskiz bölgelerinden ayrı katman + ortak ışıklandırma | **Semantic Color Mask -> Bağımsız Üretim -> CIE-LAB/AI Relight:** Her renk maskesi (`Kırmızı`, `Yeşil`, `Mavi`) sıkı `bbox` çıkarır; her nesne ayrı üretilir, `decontaminate_and_refine_alpha` ile şeffaf kesilir, sonra hedef arka plan bölgesinin medyan `CIE-LAB` (`L*, a*, b*`) sıcaklığı ve `light_angle_deg` kenar ışığı (`SkSL LiveRelightShader`) ile sahneye oturtulur. | `LeftDirectorPanel` `[Renk Eskiz]` sekmesi + `vision_router.py` `sketch_to_layers` içinde gerçek `generate_image` + `alpha_refine` + `deterministic_relight`. |
| **Photoshop `1.6x` Lokal İnpaint & El Kavrama** | Aksesuarın bağımsız kalıp elin içine oturması | **Tuvale Hizalı Bileşik Kırpım + Feathered Alpha Stitch + Üst Maske:** Karakter ve kılıç önce aynı sahne kanvası boyutuna rasterize edilir; `1.6x` el kutusu `generateContent` ile işlenir; kenar `12px` bant `Gaussian` maskeyle dikilir ve farktan `upper_finger_mask` çıkarılıp kılıç katmanının üstüne konur. | `app` içinde katmanların aynı koordinat uzayına rasterize edilmesi + `useAi: true` + karakter katmanı güncelleme & üst maske katmanı ekleme. |
| **Modern Tipografi Kürasyonu (Google Fonts / Typewolf)** | Sıradan font (`Arial/Roboto/Montserrat`) tuzağından kurtulma | **Karakteristik Display Font Matrisi + Türkçe Glif Doğrulaması:** `Cinzel Decorative`, `Syne`, `Unbounded`, `Bricolage Grotesque`, `Chakra Petch`, `Marcellus`, `Fraunces`, `Philosopher`, `Cormorant Garamond`, `Audiowide` fontları `document.fonts.load` ile dinamik yüklenir ve `Properties` panelinden canlı önizlemeyle seçilebilir. | `fontCatalog.ts` + `RightPropertiesPanel` / `LogoStudioPanel` font seçicisi + `SkiaRenderer` otomatik font yükleme. |

---

## 2. Kritik Algoritmik Detaylar

### 2.1. Ters Z-Sırası Piksel & Vektör Hit-Test (`HitTestEngine`)
Bir tuval tıklamasında `(wx, wy)` dünya noktasını katmanın yerel koordinatına çevirmek için katmanın `transform` değerleri ters yönde uygulanır:
1. Öteleme çıkarılır: `dx = wx - x`, `dy = wy - y`.
2. Döndürme ters çevrilir (`-rotationDeg`): `rx = dx * cos(-θ) - dy * sin(-θ)`, `ry = dx * sin(-θ) + dy * cos(-θ)`.
3. Ölçek ters çevrilir: `lx = rx / scaleX`, `ly = ry / scaleY`.
4. `layers` dizisi **sondan başa (`i = layers.length - 1` → `0`)** taranır (`locked === false && visible === true`).
5. `raster` katmanlarda nokta `bbox` içindeyse arka plan olmayan şeffaf piksel (`alpha > 8`) kontrol edilir; boş şeffaf alana tıklanırsa alttaki katmana geçilir (Photoshop "Auto-Select Layer" standardı).

### 2.2. Gerçek Hibrit AI Orkestrasyonu (Organik Özne vs Vektör/Tipografi)
Kullanıcı örneğin *"Masabaşı Kulübü için altın sarısı, koyu zeminli, bukalemun maskotlu ve kavisli yazılı logo yap"* dediğinde:
- **Yanlış Yaklaşım:** Tüm logoyu tek düz PNG üretip piksel kırpmak (`Text` düzenlenemez, eğilemez, font değiştirilemez).
- **Doğru Hibrit Yaklaşım:**
  1. `gemini-nano-banana-3` yalnızca **saf bukalemun maskotu** (`"isolated geometric chameleon mascot, NO text, NO typography, solid flat #0F172A backdrop"`) olarak üretilir → `decontaminate_and_refine_alpha` ile tertemiz şeffaf RGBA özne katmanı yapılır.
  2. Dış geometrik altıgen rozet/çerçeve (`layer.create` / `path.create_bezier`), `60-30-10` zemin (`semanticRole: "background"`), parıltı efekti (`layer.set_style` -> `outerGlow` / `dropShadow`) ve **`text.create` + `text.warp_edge`** (`arc` kavisli `"MASABAŞI KULÜBÜ"`, nadir font `Cinzel Decorative`, renk `#E8B204`) **ayrı düzenlenebilir katmanlar** olarak tek `GhostPatch` içinde sahneye dizilir.
  3. Böylece kullanıcı her parçayı bağımsız seçebilir, yazıyı düzenleyebilir, büküm açısını (`bend`) kaydırabilir, maskotu tutup küçültüp büyütebilir!

### 2.3. Renkli Eskiz (`K`) + Ortak Işıklandırma Boru Hattı
1. Kullanıcı `K` (veya `G`) ile tuvale kırmızı çizgiler (ör. bitkiler), yeşil çizgiler (ör. taşlar) ve mavi ok (ışık yönü) çizer.
2. `[Renk Eskiz]` sekmesinde her rengin ne anlama geldiği düzenlenebilir (varsayılan `Kırmızı = Bitki/Obje`, `Yeşil = Taş/Doğal Nesne`, `Mavi = Işık Yönü`).
3. **"Katmanları Üret"** tıklandığında `ColorSketchTool.exportSketchPayload` renkli eskiz + arka plan görüntüsünü `/api/vision/sketch-to-layers` ucuna yollar.
4. Backend `parse_sketch_and_lighting` ile her renk kümesinin `bbox` ve ışık açısını çıkarır → her obje bölgesi için `generate_image` (düz izole arka planda o `bbox` oranında nesne üretir) + `decontaminate_and_refine_alpha` ile şeffaf keser → `apply_deterministic_relight` (hedef arka plan `bbox`'unun `CIE-LAB` sıcaklığı + ışık açısıyla uyumlu kenar ışığı) uygular → her biri **ayrı seçilebilir, taşınabilir, ışık uyumlu katman** olarak sahneye eklenir.
