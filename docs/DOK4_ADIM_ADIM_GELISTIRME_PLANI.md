# 🎨 OtoResim — Kapsamlı Mimari, Teknoloji, Kurallar ve Adım Adım Geliştirme Planı (`DOK4`)

> [!IMPORTANT]
> **Doküman Kimliği ve Kapsam:**
> Bu doküman, **OtoResim** projesinin sıfırdan inşası için hazırlanmış **ana mühendislik şartnamesi ve adım adım uygulama planıdır**. Proje henüz başlangıç aşamasında olduğundan, hem vizyon ve kapsam sınırlarını (`Bölüm 1`), hem teknoloji/AI seçimlerini (`Bölüm 2`), hem tam klasör/dosya mimarisi ile veritabanı/loglama altyapısını (`Bölüm 3`), hem uyulması zorunlu kodlama/AI/sub-ajan anayasasını (`Bölüm 4`), hem de `Faz 0`..`Faz 7` yol haritasını (`Bölüm 5`) tek bir bütünleşik kaynakta toplar.

| Özellik | Değer |
| :--- | :--- |
| **Proje Adı** | **OtoResim** (Ajan-Doğal Hibrit Katmanlı Tasarım & Fotoğraf Stüdyosu) |
| **Hedef Donanım Tabanı** | `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` *(Ağır yerel GPU gereksinimi SIFIR)* |
| **Maliyet Modeli** | Varsayılan **\$0 ek API maliyeti** — Yerel Antigravity Proxy (`http://localhost:8045`) + Tarayıcı içi ücretsiz WebGPU/WASM AI (`Transformers.js`, `VTracer`) |
| **Hedef Platformlar** | Web-First (`PWA`) + `Tauri v2` (`Windows`, `macOS`, `Linux`, `Android`, `iOS`) · Sıfır hosting ile mobil erişim (`Cloudflare Tunnel` / `Tailscale` / Tauri APK) |
| **Durum** | `Faz 0 Öncesi — Planlama Tamamlandı (Temiz Başlangıç)` |
| **Tarih** | `2026-12-08` |

---

## 📑 İçindekiler

- [BÖLÜM 1: Projenin Amacı, Kesin Özellikler, Opsiyonel Özellikler ve Kesinlikle Yapılmaması Gerekenler](#bölüm-1-projenin-amacı-kesin-özellikler-opsiyonel-özellikler-ve-kesinlikle-yapılmaması-gerekenler)
- [BÖLÜM 2: Kullanılacak Teknolojiler, Kütüphaneler, AI Modelleri ve Açık Kaynak Referanslar](#bölüm-2-kullanılacak-teknolojiler-kütüphaneler-ai-modelleri-ve-açık-kaynak-referanslar)
- [BÖLÜM 3: Proje Mimarisi, Tam Dosya Ağacı, İletişim, PostgreSQL Loglama ve Güvenlik Stratejileri](#bölüm-3-proje-mimarisi-tam-dosya-ağacı-iletişim-postgresql-loglama-ve-güvenlik-stratejileri)
- [BÖLÜM 4: Uyulması Gereken Kurallar, SOLID Prensipleri, Test Kapıları, Sub-Ajan ve Devir Teslim Anayasası](#bölüm-4-uyulması-gereken-kurallar-solid-prensipleri-test-kapıları-sub-ajan-ve-devir-teslim-anayasası)
- [BÖLÜM 5: Adım Adım Geliştirme Planı (`Faz 0` .. `Faz 7`)](#bölüm-5-adım-adım-geliştirme-planı-faz-0--faz-7)

---

## BÖLÜM 1: Projenin Amacı, Kesin Özellikler, Opsiyonel Özellikler ve Kesinlikle Yapılmaması Gerekenler

### 1.1. Projenin Amacı ve Çekirdek Felsefesi ("Biz Ne Yapmak İstiyoruz?")

Geleneksel yapay zeka görsel araçları her şeyi tek parça, düz (`flat`) bir piksel çıktısı olarak üretir; kullanıcı bir yazıyı düzeltmek, karakterin elindeki kılıcı kaydırmak, logonun bir köşesini bükmek veya sahneye sonradan eklenen bir objenin ışığını değiştirmek istediğinde tüm görsel bozulur (*collateral damage / pixel drift*). Diğer tarafta Adobe Photoshop ve Illustrator çok güçlüdür ancak yapay zekanın editörün kendi araçlarını bir tasarımcı gibi bizzat kullanabildiği, renk kodlu eskizlerle katman üretebildiği ve tasarım teorisi öğreterek rehberlik ettiği bir ajan mimarisine sahip değildir.

**OtoResim'in amacı:**
1. **Ajan-Doğal Hibrit Editör (`Agent-Native Hybrid Editor`):** Yapay zeka her şeyi difüzyonla boyamaya çalışmaz. Bezier eğri çizme/bükme, metin yazma ve metin kenarı deformasyonu, `60-30-10` renk paleti uygulama, kontur/gölge/parlama (`Layer Styles`), karışım modları (`27 Blend Mode`) ve katman hizalama işlerini **doğrudan uygulamanın kendi deterministik editör araçlarını MCP/Command Bus üzerinden çağırarak (\$0 maliyet, 0 ms)** yapar. Üretken yapay zekayı ise yalnızca karakter, ejderha, kılıç, bitki veya karmaşık doku tamamlama gibi gerçekten gereken yerlerde **ayrı şeffaf RGBA katman** üretmek ve ışıklandırmak için devreye sokar.
2. **Photoshop + OtoEdit Tasarım Dili, Güçsüz Donanımda 60 FPS:** `GTX 1650 (4 GB VRAM)` ve `16 GB RAM` üzerinde hiç kasmadan; koyu obsidyen (`#111318`, `#181B22`) paneller, `#2563EB` elektrik mavisi aksiyonlar ve Photoshop araç yerleşimiyle hem masaüstünde/web'de hem mobilde akıcı bir stüdyo sunar.
3. **Ekstra API Maliyeti Olmadan Profesyonel Güç:** Dekupe (`RMBG-1.4`/`BiRefNet-lite`), vektörleştirme (`VTracer WASM`), tüm çizim/tipografi/efekt araçları ve basit alan doldurmalar tamamen **cihazda (\$0)**; akıllı ajan, görsel soru-cevap, yerel ışık uyumu, karmaşık doku tamamlama ve üretken üretim ise mevcut **`localhost:8045` Antigravity Proxy API** üzerinden çalışır.

---

### 1.2. Kesin Yapılacak Özellikler (Zorunlu Çekirdek Kapsam)

Bu bölümdeki maddelerin tamamı ürünün çekirdek kimliğini oluşturur ve `Faz 0`..`Faz 7` boyunca eksiksiz tamamlanacaktır:

#### 1.2.1. Çekirdek Photoshop + Illustrator Hibrit Tuvali (`CanvasKit / Skia WASM`)
- **Çok Katmanlı Sahne Grafiği (`Scene Graph`):** Piksel (`raster`), Vektör (`vector`), Metin (`text`), Şekil (`shape`), Renk Kodlu Eskiz (`sketch_guide`), Ayar (`adjustment`), Maske (`mask`) ve Referans katmanları; sınırsız `Undo/Redo` komut geçmişi.
- **Gerçek Vektör & Tipografi Araçları:** `Pen` (Bezier noktası ekleme/silme), `Node Bend` (çizgi ve köşeleri doğrudan eğip bükme), `Boolean` şekil birleştirme/çıkarma/kesişim/hariç tutma, `Text` (eğri/kavis boyunca yazı, serbest kenar bükme/warp, Türkçe karakter tam destekli font yükleyici), `Layer Styles` (`Drop Shadow`, `Inner Shadow`, `Stroke`, `Outer/Inner Glow`, `Gradient Overlay`), `27 Blend Mode` (`Normal`, `Multiply`, `Screen`, `Overlay`, `Soft Light`, `Color Dodge` vb.).
- **Kayıpsız Proje ve Çift Yönlü `.PSD` Desteği:** Yerel `.oresim` proje paketi + `ag-psd` ile **gerçek katmanlı `.PSD` okuma/yazma** + `PNG`, `JPG (<2MB YouTube uyumlu)`, `WebP`, `SVG` ve `PDF` dışa aktarım + katmanları ayrı PNG olarak indirme.

#### 1.2.2. Tek Komut Motoru (`Unified Command Bus` & `MCP`)
- Kullanıcının fare/kalemle yaptığı **her aksiyon** (`layer.create`, `path.bend_segment`, `text.warp`, `layer.set_style`, `color.apply_60_30_10`, `canvas.crop_inpaint` vb.) kayıtlı bir `CommandSpec` olarak tanımlanır.
- Yapay zeka ajanı da kullanıcı butonları da **aynı komut motorunu** kullanır; ajan her komuttan sonra tuvalin anlık PNG görüntüsünü (`render_preview`) görüp sonucu doğrular (`Observe -> Plan -> Command -> Verify`).
- Önerilen değişiklikler doğrudan tuvali bozmadan **`Ghost Preview` (`pending` yama)** olarak gösterilir; kullanıcı **"Önizle -> Uygula"** veya **"Reddet"** ile kontrolü elinde tutar.

#### 1.2.3. Renk Kodlu AI Eskiz (`K` Aracı) & Ayrı Şeffaf Katman Üretimi
- Kullanıcı eskiz katmanında farklı renklerle işaret çizer (örn. 🔴 **Kırmızı = Sarmaşık bitkiler**, 🟢 **Yeşil = Yosunlu taşlar**, 🔵 **Mavi = Işık yönü/kaynağı**).
- Sistem renk maskelerini otomatik ayrıştırır, her öğeyi arka plan stil/perspektifine uyumlu ayrı bir **şeffaf RGBA katman** olarak üretir/dekupeler ve tuvale bağımsız taşınabilir katmanlar olarak yerleştirir.

#### 1.2.4. İki Kademeli Katmanlı Işık Uyumu (`Relighting & Harmonization`)
- **Kademe 1 — Anlık Canlı Shader Uyumu (0 ms, \$0):** Katmanı sahnede sürüklerken arka planın hakim renk sıcaklığını okuyup `CIE-LAB` renk eşleştirme, yönlü kenar ışığı (`Rim Light`) ve `Multiply` zemin gölgesini gerçek zamanlı uygular.
- **Kademe 2 — AI Sahne Işıklandırması (Proxy, \$0 ek maliyet):** Arka plan + ön nesne birlikte Proxy'ye (`gemini-3.1-flash-image`) gönderilir; dönen ışıklandırılmış nesne görüntüsü orijinal alfa maskesiyle kesilip **hâlâ taşınabilir/düzenlenebilir ayrı şeffaf katman** olarak güncellenir.

#### 1.2.5. "Önce Kes, Sadece Eksik Yeri Tamamla" Akıllı Katman Ayırıcı (`Extract–Erase–Complete`)
- Düz bir `.jpg/.png` fotoğrafı tek seferde yeniden boyayıp dokuyu bozan ağır yerel modeller (`Qwen-Image-Layered`) yerine:
  1. **Sahne Analizi (VLM):** Fotoğraftaki öğeleri önden arkaya (`z-index`) listeler (Metin -> Ön Nesneler -> Ana Kişi -> Orta Plan -> Arka Plan).
  2. **Orijinal Piksel Kesimi (Cihazda, \$0):** `RMBG-1.4` / `BiRefNet-lite` + kenar renk arındırma (`_decontaminate_and_refine_alpha`) ile her nesne **orijinal pikseli %100 korunarak** şeffaf katmana ayrılır; metin/basit şekil adayları gerçek düzenlenebilir Vektör/Metin katmanına çevrilir.
  3. **Akıllı Boşluk Tamamlama (Shop Aracı mı, AI mı?):** Öndeki nesne kalkınca arkada kalan boşluğun varyans ve kenar karmaşıklığı ölçülür:
     - *Basit alanlar (duvar, gökyüzü, gradyan):* **0 ms, AI'sız** deterministik `OpenCV Inpaint / PatchMatch / Gradient Fill` ile kapanır.
     - *Karmaşık/kısmen örtülü alanlar (ör. arkasındaki masa veya yarım kalmış el):* Yalnızca **1.6x genişletilmiş kırpım** Proxy AI'ya gönderilip kenar yumuşatmalı (`feathered alpha stitch`) maskeyle yerine oturtulur.

#### 1.2.6. Sıfır Piksel Kaymalı Lokal Kırp-Oturt (`Crop-Inpaint-Stitch`)
- Küçük bir bölgede (ör. karakterin eli, yüz ifadesi, kılıç kabzası) düzenleme gerektiğinde tüm resim asla modele verilmez.
- Yalnızca hedef bölgenin `1.6x` bağlam paylı kırpımı + referans görsel gönderilir; dönen parça **kenar yumuşatmalı alfa maskesiyle** orijinal piksel koordinatına dikilir. Dışarıdaki tek piksel bile değişmez.

#### 1.2.7. 4 Özel Çalışma Modu (`Workspace Modes`)
1. **`Serbest` Mod:** Tüm katmanlı Photoshop + Illustrator araçları, renk kodlu eskiz, akıllı katman ayırma ve ışık uyumu.
2. **`Video Kapak Resmi` Modu (`16:9`):** 8 katmanlı hazır şablonlar (örn. *Arayış İmza Formatı*: AI konsept arka plan + bulanıklık/karartma + kişi dekupe + eğik şerit + alt rozet + sarı/beyaz başlık + iç/dış çerçeve), canlı/AI ışık uyumu ve `< 2 MB` YouTube `JPG/PNG` çıktısı.
3. **`Karakter Tasarımı` Modu:** Renk kodlu eklem/kol pozu eskizi (`Kırmızı = sağ kol`, `Yeşil = sol kol` -> iskelet/poz yönlendirmesi), aksesuarların (kılıç, kalkan, asâ) **ayrı seçilebilir şeffaf katman** olarak üretilmesi ve **"Eline Oturt"** butonuyla yalnızca el + kabza bölgesinde `1.6x` lokal inpaint + **üst parmak maskesi katmanı** oluşturarak kılıcı ayrı katman tutarken parmakların kabzayı doğal kavraması.
4. **`Logo Stüdyosu` Modu (Tasarım Teorisi Rehberli):**
   - Yapılandırılmış **Tasarım Teorisi Bilgi Motoru**: `60-30-10` renk oranı, renk harmonileri (tamamlayıcı, analog, triadik), `Gestalt` ilkeleri, negatif alan, altın oran dairesel grid, tipografi eşleşmeleri ve sanat stilleri (Minimalist Geometrik, Emblem, Bauhaus, Mascot, Line Art).
   - Kullanıcıya etiketli **Örnek Tasarım Kartları** sunar (*"Bu örnekte 60-30-10 + negatif alan + geometrik grid kullanıldı"*); kullanıcı ister tekini seçer ister **farklı örneklerin teknik/renk/stil özelliklerini kombinler**.
   - Çıktı **`Dış Çerçeve` + `Sembol` + `Efekt/Parlama` + `Tipografi`** şeklinde çok katmanlı gerçek düzenlenebilir SVG/Bezier katmanları olarak gelir.

#### 1.2.8. Uygulama İçi Görsel Soru-Cevap (`Q` Aracı) & `AI Yönetmen`
- Kullanıcı `Q` aracıyla tuval üzerinde bir dikdörtgen/serbest alan seçip soru sorar (örn. *"Buradaki gölge doğal mı, renk uyumu nasıl düzeltilir?"*).
- VLM'e üç veri birlikte gider: **(a)** tüm tuvalin düşük çözünürlüklü bağlam görseli, **(b)** seçilen bölgenin yüksek çözünürlüklü kırpımı, **(c)** o bölgedeki katmanların `Scene Graph` JSON bilgisi. Yanıtın altındaki **`Uygula`** butonu öneriyi doğrudan deterministik editör komutlarına çevirir.

---

### 1.3. Opsiyonel / Ana Olmasa da Olması Güzel Yan Özellikler (`Nice-to-Have`)

Çekirdek akışı geciktirmeden ileri fazlarda veya eklenti olarak eklenebilecek özellikler:
1. **Opsiyonel Bulut GPU Adaptörü (`Runware` / `fal.ai`):** Varsayılan kapalıdır (`disabled`). Kullanıcı kendi API anahtarını girerse tek tıkla 10 katmanlı otomatik `Qwen-Image-Layered` veya `IC-Light` / `FLUX Fill` motorlarını seçebilir.
2. **Opsiyonel `PhotoCraft CLI` Masaüstü Köprüsü:** Yalnızca masaüstü (`Tauri`) sürümünde, kullanıcının sisteminde `photocraft-cli` kuruluysa çok karmaşık `.psd` dosyalarının ileri dönüştürülmesi için ek adaptör olarak bağlanır.
3. **Toplu Kapak / Şablon Varyasyon Üreticisi:** Tek bir onaylı şablondan başlık/renk değiştirerek 3–5 A/B test kapağı türetme.
4. **Sesli Komut & Doğrudan `OtoEdit` Entegrasyonu:** `OtoEdit` projesindeki video karelerini/pozlarını tek tıkla `OtoResim` Video Kapak moduna aktarma.
5. **Canlı İşbirliği (CRDT) veya Bulut Galeri Paylaşımı:** Projeleri bağlantıyla paylaşma (varsayılan sürüm tamamen yerel/özel çalışır).

---

### 1.4. Kesinlikle Yapılmaması Gerekenler (`Anti-Scope & Kesin Kırmızı Çizgiler`)

Projenin şişmesini, 16 GB RAM / 4 GB VRAM donanımında çökmesini ve yarım kalmasını engellemek için şu işler **kesinlikle yapılmayacaktır**:
1. **❌ Ağır Yerel GPU / Difüzyon Modelleri Kurulmayacak:** Kullanıcının makinesinde lokal `ComfyUI`, `FLUX` (12–24 GB VRAM) veya `Qwen-Image-Layered` (~15 GB) çalıştırılmaya zorlanmayacak. Sistem `4 GB VRAM` donanımda sıfır yerel difüzyonla çalışmalıdır.
2. **❌ AI ile Piksel Üzerine Tipografi / Vektör / Efekt Çizdirilmeyecek:** Yazı eğme, Bezier çizgi bükme, dış kontur, drop shadow, çerçeve ve 60-30-10 renk ayarı gibi editörün kendi deterministik araçlarıyla yapılabilen **hiçbir işlem** üretken görsel modele yaptırılmayacak.
3. **❌ Ağır 6 Servisli Mikroservis Yığını İlk Günde Zorunlu Tutulmayacak:** `.NET + RabbitMQ + Redis + MinIO` gibi çoklu ağır servisler başlangıçta RAM'i boğmamak için zorunlu tutulmayacak; bunun yerine yalnızca **tek hafif `postgres:16-alpine` Docker konteyneri** + tek `Python FastAPI` süreci kullanılacak, `CacheProvider / JobQueue / AssetStorage` soyut arayüzleri sayesinde büyüyünce tek `.env` ile `Redis` ve `MinIO/S3` devreye alınabilecektir.
4. **❌ Ticari Lisans Tuzağı Olan Kütüphaneler Kullanılmayacak:** Production'da zorunlu watermark veya ücretli anahtar isteyen (`tldraw` gibi) ya da kapalı/non-commercial lisanslı (`LBM CC BY-NC` gibi) bağımlılıklar çekirdeğe alınmayacak.
5. **❌ Tüm Görseli Bozan Kör İnpainting Yapılmayacak:** Lokal düzenlemelerde tüm resmi AI'ya verip yüz/arka plan kaymasına (`pixel drift`) yol açan akışlar yasaktır; daima `1.6x` kırpım + alfa maskeli dikiş (`feathered stitch`) uygulanacak.
6. **❌ Tek Seferde Dev Dosya Yazma & Test Etmeden Faz Atlama Yasaktır:** Kodu tek dev blokta yazmaya çalışmak, unit testleri geçmeden sonraki aşamaya geçmek ve mutlak sürücü yolları (`D:\...` veya `C:\Users\...`) kod içine gömmek kesinlikle yasaktır.

---

## BÖLÜM 2: Kullanılacak Teknolojiler, Kütüphaneler, AI Modelleri ve Açık Kaynak Referanslar

> [!NOTE]
> Aşağıdaki tüm seçimler; `4 GB VRAM` (GTX 1650) kısıtı, `\$0` ek API maliyeti hedefi, `Web (PWA) + Windows + macOS + Linux + Mobil` çoklu platform gereksinimi ve açık/ticari dostu lisans (`MIT / Apache-2.0 / BSD-3-Clause`) doğrulamaları süzgecinden geçirilerek seçilmiştir.

### 2.1. Ön Yüz, Tuval Motoru ve Çoklu Platform Kabuğu (`TypeScript` + `Tauri v2`)

| Katman / Görev | Seçilen Teknoloji | Lisans | Neden Seçildi? (Alternatiflere Göre Üstünlüğü) |
| :--- | :--- | :--- | :--- |
| **Ana Dil & Çatı** | **TypeScript 5.x + React 19 + Vite** | MIT | Zengin stüdyo arayüzü (paneller, katman ağacı, teori kartları, `Ghost Preview`) geliştirme hızı en yüksek ekosistem; `Pointer Events` ile fare, dokunmatik parmak ve kalemi tek API'de birleştirir. |
| **UI Tasarım Sistemi** | **TailwindCSS + Lucide Icons** | MIT | Photoshop + `OtoEdit` obsidyen/elektrik mavisi tasarım dilini piksel hassasiyetinde, düşük CSS yüküyle kurar. |
| **Durum & Tarihçe Yönetimi** | **Zustand + Immer** | MIT | Katman ağacı ve değişmez (immutable) `Undo/Redo` yığınını düşük bellek maliyetiyle yönetir. |
| **GPU Tuval & Çizim Motoru** | **`CanvasKit` (`canvaskit-wasm` — Google Skia)** | BSD-3-Clause | `Konva.js`/`Fabric.js` Canvas 2D CPU darboğazına girer; `tldraw` üretimde watermark/ücretli anahtar ister. **CanvasKit (Skia)** ise tek motorda **GPU hızlandırmalı piksel/filtre/27 blend mode**, **gerçek Bezier + Boolean path operasyonları** ve **HarfBuzz/SkParagraph profesyonel tipografi** sunar. |
| **Gerçek `.PSD` Okuma / Yazma** | **`ag-psd`** | MIT | Tarayıcı ve Node/Tauri içinde doğrudan katmanlı, gruplu, maskeli, blend modlu ve Layer Styles'lı `.psd` dosyası açar ve dışa aktarır. |
| **SVG Güvenliği (XSS Koruması)** | **`DOMPurify`** | Apache-2.0 / MPL-2.0 | VLM veya dış kaynaklardan gelen her ham SVG kodunu tuvale/DOM'a almadan önce `<script>` ve tehlikeli olay işleyicilerinden arındırır. |
| **PWA & Çevrimdışı Paketleme** | **`vite-plugin-pwa`** | MIT | Tarayıcıda kurulumsuz açılır; mobilde ve masaüstünde **"Uygulama Olarak Yükle"** ile tam ekran yerel uygulama deneyimi verir. |
| **Masaüstü & Mobil Paketleyici** | **`Tauri v2`** | MIT / Apache-2.0 | Aynı web/Skia kodunu ~5–15 MB boyutunda **Windows (`.exe`/`.msi`), macOS (`.dmg`), Linux (`.AppImage`/`.deb`), Android (`.apk`) ve iOS** uygulamasına derler; Electron gibi yüzlerce MB RAM tüketmez. |
| **Sıfır Hosting Mobil Erişim** | **Cloudflare Tunnel / Tailscale** *(Alternatif: Tauri APK)* | Ücretsiz | Masaüstü host etmeden PC'deki yerel `OtoResim` + `8045` Proxy'yi güvenli `HTTPS` üzerinden telefona taşır. |

---

### 2.2. İstemci İçi Ücretsiz AI & Vektör İşleme (`Web Worker` — **\$0 Maliyet**)

Ağır hesaplamaların UI thread'ini dondurmaması için bu modeller izole **`Web Worker`** süreçlerinde çalıştırılır:

| Yetenek | Kütüphane / Model | Lisans | Çalışma Ortamı & Rolü |
| :--- | :--- | :--- | :--- |
| **Arka Plan Kesme (Dekupe)** | **`@huggingface/transformers` (`Transformers.js`)** + **`briaai/RMBG-1.4`** *(veya hafif `BiRefNet-lite` ONNX)* | Apache-2.0 / MIT | ONNX Runtime **WebGPU** (destek yoksa WASM fallback) ile tamamen kullanıcının tarayıcısında çalışır; ilk açılışta `IndexedDB`/Cache API'ye önbelleklenir, **sınırsız ve ücretsiz** şeffaf kesim üretir. *(Mobilde RAM sınırı görülürse otomatik Backend OpenCV/Python hattına devreder.)* |
| **Piksel -> Temiz SVG** | **`VTracer` (WASM build)** (`visioncortex/vtracer`) | MIT | Rust tabanlı ultra hızlı renkli vektörleştirici; eskizleri veya katman maskelerini milisaniyeler içinde düzenlenebilir SVG yollarına çevirir. |

---

### 2.3. Hafif Orkestratör & Görüntü İşleme Arka Ucu (`Python 3.11+` + Tek Hafif `postgres:16-alpine` Docker Konteyneri)

`OtoEdit`'teki 6 servisli ağır yığın (`.NET + RabbitMQ + Redis + MinIO + GPU Worker`) yerine **tek hafif Python süreci + tek hafif `postgres:16-alpine` Docker konteyneri (~80–150 MB RAM)** seçilmiştir; böylece Docker kolaylığı korunurken 16 GB RAM boğulmaz:

| Katman / Görev | Kütüphane | Lisans | Rolü |
| :--- | :--- | :--- | :--- |
| **Web API & Canlı İletişim** | **FastAPI + Uvicorn + WebSockets** | MIT | Asenkron REST uç noktaları, SSE/WebSocket üzerinden canlı ajan adımı/ilerleme akışı ve tuval snapshot iletişimi. |
| **Şema & Doğrulama** | **Pydantic v2** | MIT | Tüm `Scene Graph`, `CommandSpec`, LLM tool argümanları ve API DTO'larının katı şema doğrulaması. |
| **Veritabanı & Kalıcılık** | **PostgreSQL 16 (`JSONB`, `MVCC`, `RLS`) + `SQLAlchemy 2.x Async` + `asyncpg` + `Alembic`** | PostgreSQL / MIT | Geliştirme ve sunucuda hafif **`postgres:16-alpine`** Docker konteyneri üzerinden sıfır-kilit eşzamanlı yazma, indekslenebilir `JSONB` sahne ağacı, `Alembic` güvenli göçleri ve **5'li gözlemlenebilirlik/log tabloları**. *(Yalnızca çevrimdışı tek-tıkla Tauri `.exe` dağıtımı için opsiyonel `SQLite WAL + aiosqlite` yedek profili desteklenir.)* |
| **Önbellek, Kuyruk & Depolama (Soyut Arayüzler)** | **`CacheProvider`** (`InMemoryLRU` -> `Redis`), **`JobQueue`** (`asyncio.Queue` -> `Redis/RabbitMQ`), **`AssetStorage`** (`LocalDiskStorage` -> `MinIO/S3`) | MIT / Apache-2.0 | Başlangıçta **0 MB ekstra RAM** ile süreç içi/yerel diskte çalışır; ürün büyüyüp çoklu sunucuya geçildiğinde tek `.env` değişikliğiyle (`docker-compose.yml` SaaS profili üzerinden) `Redis` + `MinIO/S3` devreye alınır. |
| **Dış API İstemcisi** | **`httpx` (Async)** | BSD-3-Clause | `localhost:8045` Antigravity Proxy ile zaman aşımlı, retry/circuit-breaker korumalı asenkron haberleşme. |
| **Deterministik Görüntü İşleme** | **Pillow + NumPy + `opencv-python-headless`** | MIT / Apache-2.0 | • `OtoEdit`'ten alınan **kenar renk arındırma (`_decontaminate_and_refine_alpha`)**<br>• **CIE-LAB renk eşleştirme & yönlü rim light (`HarmonizePortrait`)**<br>• **Content-Aware Fill (`cv2.inpaint` Telea/Navier-Stokes + gradyan doldurma)** — basit boşlukları AI'sız, \$0 ve 0 ms'de kapatma<br>• **1.6x Kırpım + Yumuşak Kenar Dikişi (`feathered alpha stitch`)** |
| **Ajan Araç Protokolü** | **`mcp` (Model Context Protocol Python SDK)** | MIT | Editör komutlarını standart **MCP Tool** tanımları olarak dışa açar ve ajanın `tool_calls` akışını yönetir. |

---

### 2.4. Yapay Zeka Modelleri ve Sağlayıcı Stratejisi (Proxy Odaklı, Genişletilebilir)

Tüm AI çağrıları **`LLMProvider` ve `ImageProvider` soyut arayüzleri** arkasında izole edilir:

| Görev | Birincil Motor (Varsayılan — \$0 Ek Maliyet) | Opsiyonel Yedek / İleri Adaptör (Varsayılan Kapalı) |
| :--- | :--- | :--- |
| **Ajan Planlama, MCP Tool Seçimi, Görsel Q&A (`Q`), Katman Analizi, Logo Teorisi** | **Antigravity Proxy OpenAI-uyumlu `/v1/chat/completions`** (`http://localhost:8045/v1` — multimodal VLM, ör. `gemini-3.8-flash-tiered`) | Doğrudan Gemini API / OpenRouter *(yalnızca kullanıcı anahtar girerse)* |
| **Üretken Görsel, 2-Görselli AI Işıklandırma, Lokal 1.6x Kırp-Oturt Inpaint** | **Antigravity Proxy `/v1beta/models/gemini-3.1-flash-image:generateContent`** (*Nano Banana 2*, `OtoEdit`'te doğrulanmış aktif uç nokta) | `Runware` (`FLUX.2 klein 4B` Apache-2.0) veya `fal.ai` (`IC-Light` / `Qwen-Image-Layered`) — **yalnızca kullanıcı isterse** |
| **Doğrudan Vektör / SVG Üretimi** | **Proxy VLM + Deterministik `CommandSpec` Bezier/SVG Motoru + `VTracer WASM`** | İleride uzak API üzerinden `OmniSVG` / `StarVector` (Apache-2.0) |

---

### 2.5. Test, Kalite Kapısı ve Mimari İlham Alınan Açık Kaynak Referanslar

#### Test & Statik Analiz Araçları
- **Frontend:** `Vitest` (birim + Command Bus + Scene Graph testleri), `@testing-library/react` (bileşen testleri), `Playwright` (uçtan uca tarayıcı/tuval E2E), `ESLint` + `tsc --noEmit`.
- **Backend:** `pytest` + `pytest-asyncio` + `httpx.MockTransport` (Proxy/VLM testleri internet ve kota harcamadan deterministik koşar), `ruff` (linter/formatter), `mypy` (katı tip denetimi).

#### Doğrulanmış Açık Kaynak Referanslar (Neyini Örnek Alıyoruz?)
1. **`storytold/photocraft`** *(MIT/Apache-2.0, Rust)* -> **Tek Komut Kayıt Defteri (`CommandSpec`)** ve ajanın her işlemden sonra tuval önizlemesi (`render_preview`) görmesi mimarisi; ayrıca ileride masaüstü için opsiyonel `.psd` adaptörü referansı.
2. **`GraphiteEditor/Graphite`** *(Apache-2.0, Rust)* -> Tahribatsız sahne/efekt düğüm yaklaşımı.
3. **`penpot/penpot`** *(MPL-2.0)* -> Tasarım token'ları ve MCP üzerinden deterministik vektör/tipografi araç çağrısı disiplini.
4. **`invoke-ai/InvokeAI`** *(Apache-2.0, Python/FastAPI + React)* -> İstemci-sunucu DAG iş akışı ve WebSocket canlı ilerleme akışı.
5. **`Acly/krita-ai-diffusion`** *(GPL-3.0)* -> Renk kodlu bölgesel üretim (`Regions`) ve poz katmanı UX akışı.
6. **`Muhammed-KRM/OtoEdit`** *(Kullanıcının kendi reposu)* -> `localhost:8045` Proxy (`gemini-3.1-flash-image`) entegrasyonu, `Pending Patch + Ghost Preview` "Yönetmen AI" deseni, 8 katmanlı YouTube Kapak şablonu, `_decontaminate_and_refine_alpha` ve `HarmonizePortrait` CIE-LAB/Rim-Light algoritmaları.

---

## BÖLÜM 3: Proje Mimarisi, Tam Dosya Ağacı, İletişim, PostgreSQL Loglama ve Güvenlik Stratejileri

### 3.1. Genel Sistem Mimarisi (Olay Güdümlü + Komut Tabanlı Hibrit Stüdyo)

```mermaid
flowchart TD
    UI["1. Studio UI & Workspace Modes<br/>(React 19 + Tailwind + Zustand + Pointer Events)<br/>Serbest · Video Kapak · Karakter · Logo Stüdyosu"] --> CB["2. Unified Command Bus & History<br/>(CommandSpec Kayıt Defteri + Undo/Redo + Ghost Preview)"]
    CB --> SK["3. GPU Tuval Motoru<br/>(CanvasKit / Skia WASM + ag-psd + DOMPurify)"]
    UI --> WW["4. İstemci İçi Ücretsiz AI Web Worker<br/>(Transformers.js WebGPU RMBG/BiRefNet + VTracer WASM)"]
    UI <-->|"HTTP REST + WebSocket (/ws/session)<br/>X-Correlation-ID + Pydantic DTO"| API["5. Hafif Orkestratör API<br/>(Python FastAPI + Uvicorn — ~80 MB RAM)"]
    API --> ORCH["6. AI Yönetmen & Tool Router<br/>(Observe -> Plan -> Command -> Verify Loop + MCP SDK)"]
    API --> DET["7. Deterministik Görüntü & Dekupe Motoru<br/>(OpenCV PatchMatch/Inpaint + CIE-LAB Rim-Light + Alpha Stitch)"]
    API --> DB["8. PostgreSQL 16 (Docker, JSONB/MVCC) & 5'li Gözlemlenebilirlik<br/>(Projeler + FunctionTrace + CommandAudit + AIReq + ErrorLog)<br/>*Tauri Çevrimdışı Yedek: SQLite WAL*"]
    ORCH <-->|"OpenAI /v1 + Nano Banana /v1beta<br/>Retry + Circuit Breaker + Secret Redaction"| PROXY["9. Antigravity Proxy API<br/>(http://localhost:8045 — $0 Ek Maliyet)"]
    ORCH -.->|"Opsiyonel Adapter (Varsayılan Kapalı)"| CLOUD["10. Runware / fal.ai Adapter"]
```

---

### 3.2. Tam Monorepo Klasör ve Dosya Yapısı (Her Dosyanın Görevi & Kullandığı Teknoloji)

> [!TIP]
> Bu ağaç yapısı projenin **nihai modüler iskeletidir**. `Faz 0`'da klasör kabukları oluşturulur; `Faz 1..7` ilerledikçe her dosya ilgili fazda doldurulur ve test edilir.

```text
OtoResim/
├── .env.example                                  # [Config] Proxy URL/Key, DATABASE_URL (PostgreSQL/opsiyonel SQLite), STORAGE/CACHE/QUEUE driver bayrakları şablonu
├── .gitignore                                    # [Git] node_modules, .venv, data/*.db, data/assets, dist, .env hariç tutma kuralları
├── docker-compose.yml                            # [Docker] Varsayılan tek hafif `postgres:16-alpine` servisi; `profiles: ["saas"]` altında opsiyonel `redis:7-alpine` ve `minio`
├── package.json                                  # [Node Workspace] Root npm workspaces + ortak lint/test/build komutları
├── pyproject.toml                                # [Python Config] Ruff, Mypy, Pytest ve Python bağımlılık yönetim merkezi
├── DURUM_VE_DEVIR.md                             # [Devir Teslim] Bilgisayarlar/oturumlar arası canlı durum ve devir raporu (d:\oyun\DURUM_VE_DEVIR.md standardı)
│
├── docs/                                         # [Dokümantasyon]
│   ├── DOK4_ADIM_ADIM_GELISTIRME_PLANI.md        # Ana mühendislik şartnamesi ve faz planı (bu belge)
│   └── test-raporlari/                           # Her faz sonunda üretilen test kanıt ve kalite kapısı raporları
│       └── .gitkeep
│
├── packages/
│   └── shared-schema/                            # [Tek Gerçek Şema — TS & JSON Schema]
│       ├── package.json                          # @otoresim/shared-schema paket tanımı
│       ├── scene-graph.schema.json               # SceneDocument, LayerNode (raster/vector/text/sketch/mask), LayerStyle ortak JSON Şeması
│       ├── command-spec.schema.json              # Tüm editör & MCP komutlarının parametre/sonuç sözleşmesi
│       └── src/
│           ├── scene.types.ts                    # [TypeScript] Katı Scene Graph, BlendMode (27 mod), BezierNode, Mask tipleri
│           ├── command.types.ts                  # [TypeScript] CommandId, CommandPayload, GhostPatch, ExecutionResult tipleri
│           └── mode-presets.types.ts             # [TypeScript] Video Kapak (8 katman), Karakter Poz ve Logo Teori şablon tipleri
│
├── apps/
│   ├── web/                                      # [ÖN YÜZ — TypeScript + React 19 + CanvasKit + Tauri-Ready PWA]
│   │   ├── package.json                          # React 19, canvaskit-wasm, zustand, immer, ag-psd, dompurify, @huggingface/transformers, vitest
│   │   ├── tsconfig.json                         # Strict TypeScript ayarları (noImplicitAny, strictNullChecks)
│   │   ├── vite.config.ts                        # [Vite + vite-plugin-pwa] COOP/COEP başlıkları (WASM/WebGPU), PWA manifest, API/WS proxy
│   │   ├── tailwind.config.ts                    # [TailwindCSS] Obsidian (#111318/#181B22) + Electric Blue (#2563EB) tema tokenları
│   │   ├── index.html                            # Giriş HTML sayfası + Türkçe karakter destekli font yüklemesi
│   │   ├── public/
│   │   │   ├── manifest.webmanifest              # [PWA] Mobil/Masaüstü "Ana Ekrana Ekle" uygulama manifesti
│   │   │   └── wasm/                             # CanvasKit (.wasm) ve VTracer (.wasm) statik ikili dosyaları
│   │   └── src/
│   │       ├── main.tsx                          # React kök mount noktası + Global ErrorBoundary
│   │       ├── App.tsx                           # Ana stüdyo yerleşimi, klavye kısayol yönlendirici, mobil/masaüstü duyarlı kabuk
│   │       ├── config/
│   │       │   └── env.ts                        # Ortam ayarları (API/WS URL, Proxy sağlık kontrolü) — sıfır hardcoded yol
│   │       ├── engine/
│   │       │   ├── canvaskit/
│   │       │   │   ├── SkiaRenderer.ts           # [CanvasKit/Skia] 60 FPS GPU sahne ağacı çizici, 27 blend mode, Layer Styles, offscreen PNG snapshot
│   │       │   │   ├── VectorPathEngine.ts       # [CanvasKit PathOp] Bezier kalem, düğüm bükme (Node Bend), Boolean (unite/subtract/intersect/exclude)
│   │       │   │   ├── TextWarpEngine.ts         # [SkParagraph + Skia] Kavisli/eğri üstü metin, kenar deformasyonu (warp) ve kontur/gölge çizimi
│   │       │   │   └── LiveRelightShader.ts      # [Skia RuntimeEffect / SkSL] 0 ms anlık ortam renk uyumu & yönlü kenar ışığı (Rim Light) shader'ı
│   │       │   ├── commands/
│   │       │   │   ├── CommandRegistry.ts        # [CommandSpec] Tüm deterministik editör komutlarının kayıt defteri (UI + AI ortak kullanır)
│   │       │   │   ├── CommandBus.ts             # Komut çalıştırma, Zustand/Immer immutable güncelleme, Undo/Redo yığını & backend audit log gönderimi
│   │       │   │   ├── GhostPreviewManager.ts    # AI önerilerini (pending patch) orijinal sahneyi bozmadan hayalet katman olarak önizler/onaylar
│   │       │   │   └── handlers/
│   │       │   │       ├── layerCommands.ts      # Katman oluşturma, taşıma, kilitleme, maske bağlama, blend/style komutları
│   │       │   │       ├── vectorCommands.ts     # Bezier ekleme/bükme, boolean birleştirme/çıkarma, SVG içe aktarma (DOMPurify korumalı)
│   │       │   │       ├── textCommands.ts       # Metin oluşturma, font/renk/eğim/bükme komutları
│   │       │   │       └── colorPaletteCommands.ts # 60-30-10 renk kuralı ve harmoni paleti uygulama komutları
│   │       │   ├── io/
│   │       │   │   ├── OresimSerializer.ts       # Kayıpsız `.oresim` proje dosyası kaydetme/yükleme
│   │       │   │   ├── PsdBridge.ts              # [ag-psd] Katmanlı `.PSD` içe/dışa aktarma (gruplar, maskeler, metin, blend, stiller)
│   │       │   │   └── ExportPipeline.ts         # PNG, YouTube uyumlu JPG (<2 MB otomatik kalite sıkıştırma), SVG, PDF ve katman-katman PNG çıktısı
│   │       │   └── tools/
│   │       │       ├── ToolManager.ts            # Photoshop araç şeridi state makinesi (`V, M, W, P, A, B, K, E, T, U, Q, C, I`)
│   │       │       ├── PointerController.ts      # [Pointer Events] Fare, dokunmatik parmak ve Stylus kalem ortak koordinat/basınç işleyicisi
│   │       │       ├── ColorSketchTool.ts        # [K Aracı] Kırmızı/Yeşil/Mavi renk kodlu AI eskiz fırçası & renk-etiket eşleyici
│   │       │       └── RegionAskTool.ts          # [Q Aracı] Tuvalden bölge kırpıp yüksek çözünürlüklü kırpım + Scene Graph bağlamı hazırlayıcı
│   │       ├── workers/
│   │       │   ├── aiCutout.worker.ts            # [Transformers.js WebGPU/WASM] RMBG-1.4 / BiRefNet-lite ile ücretsiz $0 istemci içi dekupe işçisi
│   │       │   └── vtracer.worker.ts             # [VTracer WASM] Piksel görseli milisaniyelerde temiz SVG yollarına çeviren Web Worker
│   │       ├── store/
│   │       │   ├── useStudioStore.ts             # [Zustand + Immer] Aktif belge, seçili katman, araç, mod, Ghost Preview ve Undo/Redo durumu
│   │       │   └── useAgentStore.ts              # AI Yönetmen sohbet geçmişi, WebSocket canlı adım ilerlemesi ve Q&A bölge bağlamı
│   │       ├── services/
│   │       │   ├── apiClient.ts                  # FastAPI REST istemcisi (X-Correlation-ID enjeksiyonu, zaman aşımı, hata yakalama)
│   │       │   ├── wsClient.ts                   # WebSocket canlı ilerleme ve ajan tool-call köprüsü
│   │       │   └── clientTelemetry.ts            # Frontend JS/WASM hatalarını otomatik backend `/api/logs/client-error` ucuna raporlayıcı
│   │       └── components/
│   │           ├── layout/
│   │           │   ├── TopHeaderBar.tsx          # Üst menü (`Dosya, Düzen, Katman, Seçim, Filtre & Işık, Görünüm, AI`), Mod hapları, Dışa Aktar
│   │           │   ├── LeftToolStrip.tsx         # En sol dar dikey Photoshop araç çubuğu
│   │           │   ├── CanvasViewport.tsx        # Orta 60 FPS CanvasKit `<canvas>`, cetvel, snap guides, zoom/pan ve alt durum çubuğu
│   │           │   └── MobileResponsiveDrawer.tsx# Telefon/tablet (<768px) için alt yapışkan AI çubuğu & açılır katman çekmecesi
│   │           ├── panels/
│   │           │   ├── LeftDirectorPanel.tsx     # Sol panel sekmeleri: `AI Yönetmen`, `Renk Eskiz`, `Mod Asistanı`
│   │           │   ├── RightPropertiesPanel.tsx  # Sağ üst: `Özellikler | Işık Uyumu | Teori` (blend, blur, canlı/AI relight, stroke/glow)
│   │           │   ├── RightLayersPanel.tsx      # Sağ alt: Photoshop tarzı katman ağacı (göz, kilit, maske, z-index sürükle-bırak, semantik etiket)
│   │           │   └── DevDiagnosticsModal.tsx   # Uygulama içi canlı PostgreSQL (DB) log / hata / fonksiyon trace görüntüleyici (geliştirici teşhis ekranı)
│   │           └── modes/
│   │               ├── ThumbnailModePanel.tsx    # Video Kapak Modu: 8 katmanlı şablonlar, kişi dekupe, AI ışık uyumu, <2MB önizleme
│   │               ├── CharacterModePanel.tsx    # Karakter Modu: Kırmızı/Yeşil kol pozu rehberi, ayrı aksesuar katmanı, "Eline Oturt" sihirbazı
│   │               ├── LogoStudioPanel.tsx       # Logo Modu: Etiketli teori örnek kartları (`60-30-10`, `Gestalt`) & stil kombinleyici
│   │               └── LayerDecomposeModal.tsx   # Akıllı Katman Ayırıcı (`Extract–Erase–Complete`) önizleme ve nesne onay sihirbazı
│   │       └── tests/                            # [Vitest + Testing Library] Birim & UI testleri
│   │
│   ├── desktop/                                  # [MASAÜSTÜ & MOBİL KABUK — Tauri v2 (Opsiyonel/Hazır Paket)]
│   │   ├── src-tauri/
│   │   │   ├── Cargo.toml                        # Tauri v2 bağımlılıkları (rust-native pencere, dosya sistemi izni, sidecar)
│   │   │   ├── tauri.conf.json                   # Windows/macOS/Linux/Android/iOS build & güvenlik CSP ayarları
│   │   │   └── src/main.rs                       # Python FastAPI sidecar başlatıcı & güvenli dosya I/O komutları
│   │
│   └── api/                                      # [HAFİF ORKESTRATÖR BACKEND — Python 3.11+ FastAPI]
│       ├── requirements.txt                      # fastapi, uvicorn, pydantic, sqlalchemy[asyncio], asyncpg, alembic, aiosqlite, cachetools, httpx, pillow, numpy, opencv-python-headless, mcp
│       ├── alembic.ini                           # [Alembic] PostgreSQL/SQLite uyumlu şema sürümleme ayarları
│       ├── alembic/                              # [Alembic Migrations] Veritabanı tablo ve JSONB indeks göç betikleri
│       │   └── versions/                         # İlk şema ve sonraki sürüm migration dosyaları
│       ├── main.py                               # FastAPI yaşam döngüsü, CORS/güvenlik başlıkları, correlation-id middleware, global exception handler
│       ├── config.py                             # Pydantic BaseSettings — `ANTIGRAVITY_PROXY_URL`, `DATABASE_URL`, Storage/Cache/Queue profil ayarları
│       ├── core/
│       │   ├── security.py                       # Gizli anahtar maskeleme (`redact_secrets`), path traversal engeli, dosya MIME/boyut doğrulama
│       │   ├── observability.py                  # `@trace_call` dekoratörü (fonksiyon adı, maskeli argüman/değişkenler, dönüş özeti, süre ms)
│       │   └── exceptions.py                     # Standart domain hata sınıfları ve kullanıcı-dostu kurtarma mesajları
│       ├── db/
│       │   ├── engine.py                         # Async `PostgreSQL 16 (asyncpg)` havuzu + çevrimdışı Tauri modu için opsiyonel `SQLite (WAL + busy_timeout=5000)` profili
│       │   ├── models.py                         # 9 `PostgreSQL (JSONB)` tablosu (SQLite yedek profiliyle uyumlu ORM tipleri: Projeler, Snapshot, Varlık, Sohbet + 5'li Log)
│       │   └── log_repository.py                 # Asenkron güvenli log yazıcı (hata anında bile kayıp bırakmayan izole oturum yazımı)
│       ├── infra/                                # [Soyut Altyapı Adaptörleri — Sıfır Kod Değişikliği ile Ölçekleme]
│       │   ├── storage.py                        # `AssetStorage` arayüzü: `LocalDiskStorage` (varsayılan) & opsiyonel `S3MinioStorage`
│       │   ├── cache.py                          # `CacheProvider` arayüzü: `InMemoryLRU` (varsayılan) & opsiyonel `RedisCache`
│       │   └── queue.py                          # `JobQueue` arayüzü: `InProcessAsyncQueue` (varsayılan) & opsiyonel `RedisQueue`
│       ├── providers/
│       │   ├── base.py                           # `LLMProvider` ve `ImageProvider` soyut arayüzleri (SOLID DIP)
│       │   ├── antigravity_proxy.py              # `localhost:8045` OpenAI `/v1` (VLM/Tool) + `/v1beta/gemini-3.1-flash-image` (Nano Banana 2) istemcisi
│       │   └── cloud_optional.py                 # Opsiyonel `Runware`/`fal.ai` adaptörü (varsayılan kapalı)
│       ├── vision/
│       │   ├── alpha_refine.py                   # `OtoEdit` `_decontaminate_and_refine_alpha` + kenar kirlilik temizleme (Pillow/NumPy/OpenCV)
│       │   ├── deterministic_fill.py             # Karmaşıklık skoru ölçer + basit boşluklar için AI'sız `OpenCV Inpaint / Gradient Fill`
│       │   ├── deterministic_relight.py          # `CIE-LAB` renk sıcaklığı eşleştirme + yönlü `Rim Light` + zemin gölgesi
│       │   ├── crop_stitch.py                    # `1.6x` bağlam paylı kırpım + `feathered alpha stitch` + üst parmak maskesi üretimi
│       │   ├── color_sketch_parser.py            # Kırmızı/Yeşil/Mavi eskiz katmanından renk maskeleri ve bounding-box çıkarıcı
│       │   └── layer_decomposer.py               # `Extract–Erase–Complete` orkestratörü (VLM katman planı -> kesim -> shop/AI boşluk doldurma)
│       ├── agent/
│       │   ├── mcp_tools.py                      # Editör `CommandSpec` sözleşmelerini LLM Tool / MCP formatına çeviren kayıt defteri
│       │   ├── orchestrator.py                   # `Observe -> Plan -> Command -> Verify` döngüsü (`GhostPatch` üreteci)
│       │   ├── visual_qa.py                      # `Q` aracı bölge analizi (global + yüksek çözünürlüklü kırpım + JSON bağlamı)
│       │   └── design_theory.py                  # Logo Teori Bilgi Tabanı (`60-30-10`, renk harmonileri, Gestalt, altın oran, örnek kart kataloğu)
│       ├── routers/
│       │   ├── health_router.py                  # `/api/health` (Proxy erişim + DB + sistem durumu)
│       │   ├── project_router.py                 # Proje CRUD, `.oresim` snapshot kaydet/geri yükle, varlık yükleme
│       │   ├── agent_router.py                   # `/api/agent/chat`, `/api/agent/qa`, `/ws/session/{id}` canlı araç akışı
│       │   ├── vision_router.py                  # Eskizden katman üretimi, AI ışıklandırma, 1.6x kırp-oturt, katman ayırma uç noktaları
│       │   └── logs_router.py                    # `/api/logs/*` Frontend hata kaydı + canlı teşhis/trace sorgulama
│       └── tests/                                # [pytest + pytest-asyncio] Tüm modüller için mock'lu unit + entegrasyon testleri
```

---

### 3.3. Teknoloji Ağacı — Hangi Teknoloji Hangi Dosyada Kullanılıyor?

| Teknoloji / Kütüphane | Kullanıldığı Tam Dosyalar | Somut Görevi |
| :--- | :--- | :--- |
| **`CanvasKit` (Skia WASM)** | `SkiaRenderer.ts`, `VectorPathEngine.ts`, `TextWarpEngine.ts`, `LiveRelightShader.ts` | 60 FPS GPU katman birleştirme, Bezier & Boolean, eğri metin/warp, 27 blend mode, SkSL canlı ışık shader |
| **`ag-psd`** | `PsdBridge.ts` | Katmanlı `.psd` dosyalarını okuma ve `.psd` olarak dışa aktarma |
| **`DOMPurify`** | `vectorCommands.ts`, `LogoStudioPanel.tsx` | AI/kullanıcı SVG çıktılarındaki XSS ve zararlı tag'leri temizleme |
| **`Zustand + Immer`** | `useStudioStore.ts`, `useAgentStore.ts`, `CommandBus.ts` | Değişmez sahne grafiği, `Undo/Redo` yığını ve `Ghost Preview` yamaları |
| **`Transformers.js` + `RMBG-1.4`/`BiRefNet`** | `aiCutout.worker.ts` | Tarayıcı WebGPU/WASM üzerinde **\$0** arka plan kesme / nesne dekupe |
| **`VTracer WASM`** | `vtracer.worker.ts` | Piksel logo/eskiz çıktısını temiz SVG yollarına dönüştürme |
| **`Tauri v2`** | `apps/desktop/src-tauri/*` | Windows, macOS, Linux, Android, iOS yerel paketleme |
| **`FastAPI + WebSockets + Pydantic v2`** | `main.py`, `routers/*.py`, `mcp_tools.py` | API, canlı ajan adımı akışı ve katı veri sözleşmesi |
| **`PostgreSQL 16 (Docker) + SQLAlchemy 2 Async + Alembic`** | `docker-compose.yml`, `db/engine.py`, `db/models.py`, `db/log_repository.py`, `alembic/*` | Projeler, snapshot'lar, `JSONB` sorgular, şema göçleri ve 5'li gözlemlenebilirlik/log tabloları *(opsiyonel Tauri çevrimdışı `SQLite WAL` destekli)* |
| **Soyut Altyapı Arayüzleri (`Storage / Cache / Queue`)** | `infra/storage.py`, `infra/cache.py`, `infra/queue.py` | Başlangıçta yerel disk/bellek/async-kuyruk; büyüyünce tek `.env` ile `MinIO/S3 + Redis` geçişi |
| **`OpenCV + NumPy + Pillow`** | `alpha_refine.py`, `deterministic_fill.py`, `deterministic_relight.py`, `crop_stitch.py` | Kenar renk arındırma, AI'sız boşluk doldurma, CIE-LAB relight, 1.6x feathered stitch |
| **`Antigravity Proxy (8045)` + `httpx`** | `providers/antigravity_proxy.py` | VLM tool-calling, görsel Q&A, `gemini-3.1-flash-image` üretim/ışık/inpaint |

---

### 3.4. İletişim, Protokoller ve İstek Akışı

1. **İstemci -> Sunucu İletişimi:**
   - Standart CRUD ve ağır görsel uç noktaları (`REST JSON` veya `multipart/form-data`).
   - Her istekte istemci benzersiz bir `X-Correlation-ID` (UUID) üretir; bu ID Frontend hatasından Backend fonksiyon trace'ine ve Proxy çağrısına kadar **tüm logları birbirine bağlar**.
   - AI Yönetmen ve çok adımlı işlemler **WebSocket (`/ws/session/{project_id}`)** üzerinden ilerler (`step_progress`, `tool_call`, `ghost_patch`, `verify_snapshot`, `completed`).
2. **Ajan -> Tuval Komut Akışı (`Observe -> Plan -> Command -> Verify`):**
   - Backend'deki ajan bir editör aracı seçtiğinde doğrudan tuval state'ini bozmaz; `GhostPatch` (komut listesi) yollar.
   - Frontend `GhostPreviewManager` bu komutları geçici katman/önizlemede çalıştırır, sonucu düşük boyutlu PNG snapshot (`<= 1024px`) olarak geri gönderir.
   - Ajan görseli VLM ile doğrular (`"yazı taştı mı, kontrast yeterli mi?"`), sorun yoksa kullanıcıya **"Uygula"** kartını sunar.

---

### 3.5. Gelişmiş Veritabanı ve 5'li Gözlemlenebilirlik / Loglama Mimarisi (`PostgreSQL 16 JSONB / MVCC` — Opsiyonel Tauri `SQLite WAL` Profili)

Tüm hataları, fonksiyon çağrılarını, değişken durumlarını, editör komutlarını ve AI süreçlerini izlemek için **`PostgreSQL 16`** (`MVCC` ile sıfır-kilit eşzamanlı yazma, indekslenebilir `JSONB` alanları ve `Alembic` güvenli şema göçleri) üzerinde 9 tablolu şema kurulur *(yalnızca çevrimdışı tek-tıkla Tauri masaüstü paketinde opsiyonel `SQLite WAL` profili devreye girer)*:

| Tablo Grubu | Tablo Adı | Saklanan Alanlar ve Görevi |
| :--- | :--- | :--- |
| **Çekirdek Veri** | `projects` | `id`, `name`, `mode` (`free/thumbnail/character/logo`), `width`, `height`, `scene_json`, `updated_at` |
| **Geçmiş (Memento)** | `project_snapshots` | `id`, `project_id`, `version`, `label`, `scene_json`, `created_at` (kritik adımlarda otomatik kurtarma noktası) |
| **Medya & Sohbet** | `assets`, `chat_messages` | Katman görselleri (hash + relative yol), sohbet mesajları, `ghost_patch_json` ve kullanıcı karar durumu |
| **Log 1: Sistem Akışı** | `system_logs` | `id`, `correlation_id`, `timestamp_utc`, `level` (`INFO/WARN/ERROR/CRITICAL`), `source` (`api/worker/frontend`), `event_code`, `message`, `extra_json` |
| **Log 2: Fonksiyon & Değişken İzleme** | `function_trace_logs` | `id`, `correlation_id`, `module`, `function_name`, **`masked_args_json`**, **`local_vars_snapshot_json`**, `return_summary`, `duration_ms`, `status` (`OK/FAIL`) — `@trace_call` dekoratörüyle kritik fonksiyonların giriş/çıkış ve ara değişkenlerini kaydeder |
| **Log 3: Editör Komut Denetimi** | `command_audit_logs` | `id`, `project_id`, `correlation_id`, `actor` (`user` \| `ai_agent`), `command_id`, `params_json`, `scene_hash_before`, `scene_hash_after`, `duration_ms` |
| **Log 4: AI & Proxy İzleme** | `ai_request_logs` | `id`, `correlation_id`, `provider`, `model_name`, `task_type` (`vlm_qa/relight/inpaint/sketch`), `prompt_summary`, `latency_ms`, `http_status`, `retry_count`, `success` |
| **Log 5: Hata & Kurtarma Kaydı** | `error_logs` | `id`, `correlation_id`, `source` (`frontend/backend/wasm`), `error_type`, `message`, `stack_trace`, `context_vars_json`, `recovery_action`, `resolved` |

> [!CAUTION]
> **Loglama Güvenlik ve Performans Kuralı:**
> 1. `masked_args_json` ve `context_vars_json` yazılmadan önce **`redact_secrets()`** filtresinden geçer; `sk-...`, `Bearer ...`, API anahtarları ve devasa base64 görseller asla ham olarak DB'ye basılmaz (base64 yerine yalnızca byte boyutu + SHA-256 hash + ilk 32 bayt özeti loglanır, böylece veritabanı şişmez).
> 2. Hata logları ana işlem transaction'ından bağımsız ayrı bir oturumda commit edilir ki işlem rollback olsa bile **hata kaydı veritabanında kalıcı olarak saklanır**.
> 3. `system_logs` ve `function_trace_logs` için otomatik rotasyon (örn. 30 gün veya 200 MB üst sınırı) uygulanır.

---

### 3.6. Güvenlik Önlemleri & Çökme Önleme Stratejileri

#### Güvenlik Önlemleri
- **Sırların İzolasyonu:** `ANTIGRAVITY_PROXY_KEY` yalnızca backend `.env` içinde tutulur; tarayıcıya/Frontend'e asla gönderilmez.
- **SVG XSS Kalkanı:** VLM veya dışarıdan gelen her SVG `DOMPurify` beyaz listesiyle temizlenir (`<script>`, `onload`, `foreignObject`, harici URL yasak).
- **Dosya & Yol Güvenliği:** Yalnızca izinli MIME türleri (`png, jpg, webp, svg, psd, oresim`), maksimum dosya boyutu sınırı ve canonical path doğrulaması (`Path Traversal` engeli).
- **İstek Sınırlama & CORS:** Yalnızca localhost/izinli origin'lere açık CORS, büyük görsel yüklemelerinde bellek sınırı koruması.

#### Çökme Önleme & `4 GB VRAM / 16 GB RAM` Dayanıklılık Stratejileri
- **Sıralı Proxy Kuyruğu (`Async Semaphore(1..2)`):** `OtoEdit` tecrübesinden öğrenildiği gibi yerel `8045` Proxy kuyruğunu tıkamamak için eşzamanlı ağır Proxy çağrıları semaforla sınırlandırılır ve `timeout + exponential backoff` uygulanır.
- **Akıllı Bellek Tavanı (Tuval & WebGPU):** Dekupe (`aiCutout.worker.ts`) öncesi görseller model için en fazla `1536px` kenara ölçeklenir, çıkan maske tam çözünürlüklü orijinal katmana uygulanır; böylece 12 MP+ fotoğraflar tarayıcı/mobil RAM'ini çökertmez.
- **WebGL/Skia Context-Loss Kurtarma:** Tarayıcı GPU bağlamını (`webglcontextlost`) düşürürse `SkiaRenderer` sahneyi `Zustand Scene Graph` JSON'undan sıfır veri kaybıyla yeniden çizer.
- **Otomatik Snapshot (Oto-Kurtarma):** Her ağır AI operasyonu öncesi `project_snapshots` ve `IndexedDB`'ye otomatik yedek alınır.

---

## BÖLÜM 4: Uyulması Gereken Kurallar, SOLID Prensipleri, Test Kapıları, Sub-Ajan ve Devir Teslim Anayasası

> [!CAUTION]
> Bu bölümdeki kurallar **tavsiye değil, zorunlu mühendislik anayasasıdır**. Projede görev alan ana ajan ve tüm alt ajanlar (`subagent`) bu kurallara uymadan sonraki adıma veya faza geçemez.

### 4.1. SOLID & Temiz Kod Prensipleri

1. **Tek Sorumluluk (`SRP`):** Her dosya ve sınıf tek bir net iş yapar (`SkiaRenderer` yalnızca çizer, `CommandBus` yalnızca komut çalıştırır, `antigravity_proxy.py` yalnızca HTTP Proxy konuşur). Dosya boyutu mümkünse `250–350` satırı geçmeden bölünür.
2. **Açık/Kapalı (`OCP`):** Yeni bir editör komutu, yeni bir mod (`Video Kapak`, `Karakter`, `Logo`) veya yeni bir AI sağlayıcı eklendiğinde mevcut çekirdek dosyaları (`CommandBus.ts`, `orchestrator.py`) değiştirilmez; yeni bir handler/plugin kaydedilir.
3. **Liskov Yerine Geçebilirlik (`LSP`) & Arayüz Ayrımı (`ISP`):** `LLMProvider` (metin/VLM/tool) ve `ImageProvider` (üretim/relight/inpaint) ayrı arayüzlerdir. `CloudOptionalProvider` veya `AntigravityProxyProvider` aynı sözleşmeyle yer değiştirebilir.
4. **Bağımlılıkların Tersine Çevrilmesi (`DIP`):** `orchestrator.py` ve `layer_decomposer.py` asla doğrudan `httpx` ile `localhost:8045` URL'sine bağlanmaz; `providers/base.py` soyutlamasına bağımlıdır (bu sayede unit testler internet/Proxy olmadan `%100` mocklanabilir). Aynı şekilde iş mantığı katmanı `infra/storage.py` (`AssetStorage`), `infra/cache.py` (`CacheProvider`) ve `infra/queue.py` (`JobQueue`) arayüzlerini kullanır; böylece tek satır iş kodu değiştirmeden yerelden SaaS (`Redis + MinIO/S3`) ölçeğine geçilir.
5. **Sıfır Kod Tekrarı (`DRY`) & Sığ İç İçe Yapı:** Tekrarlayan mantıklar ortak yardımcı modüllere çıkarılır; derin `if/else` blokları yerine **erken dönüş (`early return`)** kullanılır. Mevcut yorum ve docstring'ler korunur; yeni eklenen her sınıf ve fonksiyona kısa, anlaşılır docstring yazılır.

---

### 4.2. Güvenli Kod Yazma Kuralları

- **Mutlak Sürücü Yolu Yasağı:** Hiçbir kaynak kodda, testte veya dokümanda `D:\OtoResim\...` veya `C:\Users\...` gibi makineye özel mutlak yollar yazılmaz; daima depo köküne göre göreceli yollar ve `.env` yapılandırması kullanılır *(bilgisayarlar arası taşınabilirlik şartı)*.
- **Sırların & Anahtarların Korunması:** API anahtarları, token'lar ve kullanıcı sırları asla istemciye (`apps/web`), git geçmişine veya ham loglara yazılmaz; `redact_secrets()` zorunludur.
- **Dış Girdi Doğrulaması:** API'ye gelen her JSON `Pydantic v2` ile doğrulanır; her SVG `DOMPurify` ile temizlenir; dosya yüklemelerinde MIME/uzantı/boyut ve `Path Traversal` kontrolü yapılır.
- **Sahte Başarı / Sessiz Hata Yasağı:** Hata yakalandığında sessizce `pass` / `catch {}` yapılmaz; hata `error_logs` veritabanı tablosuna işlenir ve kullanıcıya net kurtarma seçeneği sunulur.

---

### 4.3. Yapay Zeka Geliştirme Anayasası (Zorunlu Çalışma Protokolü)

#### Kural 1 — Tekte Yazma Yasağı (Parça Parça & Modüler Yazım)
- Yapay zeka araçlarının çökmesini, zaman aşımına girmesini veya yarım kalmasını önlemek için **büyük dosyalar, uzun dokümanlar veya toplu modüller asla tek bir devasa `write_file` çağrısıyla yazılmayacaktır**.
- Her yeni dosya/doküman mantıksal parçalara bölünerek (`write_file` -> `Append` / küçük hedefli `edit_file`) adım adım inşa edilir.

#### Kural 2 — Şeffaf Adım Adım Kullanıcı Bildirimi (Zorunlu)
- Her araç çağrısı veya kod yazma/hata ayıklama adımı öncesinde kullanıcıya **ne yaptığını, hangi dosyaya neden dokunduğunu ve sıradaki adımı** 1–2 kısa Türkçe cümleyle bildir (*"Şunun için şu dosyayı oluşturuyorum / şimdi şunu test ediyorum"*).

#### Kural 3 — Test-Kapılı İlerleme (`Test-Driven Gate`)
- **Kod yaz -> Unit/Entegrasyon testini yaz -> Çalıştır -> Yeşil (PASS) gör -> Sonraki parçaya geç.**
- Testi yazılmamış veya testi başarısız/atlanmış (`skipped`) bir modül "tamamlandı" sayılmaz ve bir sonraki faza geçilemez.
- Proxy / VLM kullanan backend modülleri için mutlaka `httpx.MockTransport` ile offline birim testleri + (Proxy açıksa) ayrı canlı duman testi (`smoke test`) yazılır.

#### Kural 4 — Zorunlu 5'li Veritabanı Loglaması & Teşhis Disiplini
- Yazılan her API ucu, kritik işlem (`vision/*`, `agent/*`, `io/*`) ve frontend editör komutu mutlaka **Bölüm 3.5'teki 5'li veritabanı (`PostgreSQL JSONB`) log yapısına** (`system_logs`, `function_trace_logs`, `command_audit_logs`, `ai_request_logs`, `error_logs`) bağlanır.
- Her kritik Python servis fonksiyonu `@trace_call` ile işaretlenerek giriş argümanları (maskeli), ara değişken özetleri, çalışma süresi (`ms`) ve hata bağlamı veritabanına yazılır.

#### Kural 5 — Sub-Ajan Çalışma, İzole Branch, Haberleşme ve Merge Protokolü
Paralel veya büyük özellikler alt ajanlarla (`invoke_subagent`) geliştirilirken şu katı sıra izlenir:
1. **Ayrı Çalışma Alanı (`Workspace: "branch"` / Ayrı Git Branch):** Aynı dosyaya iki ajanın aynı anda dokunmasını önlemek için her alt ajan **izole çalışma dalında (`branch`)** başlatılır ve sorumluluk sınırları (hangi klasör/dosyalara dokunabileceği) net çizilir.
2. **Ajanlar Arası Haberleşme & Sözleşme Uyumu:** Ön yüz ve arka uç ajanları `@otoresim/shared-schema` (`scene-graph.schema.json` & `command-spec.schema.json`) sözleşmesine sadık kalır; şema/uç nokta değişiklikleri `send_message` ile koordine edilir.
3. **Görev Zorluğuna Göre Model Seçimi (Her Alt Ajan Çağrısında Zorunlu):**
   Her alt ajan çağrılmadan önce görevin niteliğine göre kullanılacak model açıkça belirlenir:
   - **`flash_lite` / `flash`:** Basit dosya tarama, statik kontrol, tarayıcı (`browser` alt ajanı varsayılan `flash`) ve tekrarlı küçük yardımcı işler.
   - **`inherit` (Orta / Dengeli Model):** Standart UI bileşenleri, CRUD endpoint'leri, birim test yazımı ve tek modüllü özellikler.
   - **`pro` (Yüksek Akıl Yürütme Modeli):** Skia/CanvasKit geometri ve shader motoru, `Extract–Erase–Complete` algoritması, AI Orchestrator/MCP döngüsü, karmaşık hata ayıklama ve mimari birleştirme (`merge`) kararları.
4. **Ayrı Birleştirme & Doğrulama Aşaması (`Merge Gate`):** Alt ajanlar işlerini bitirip kendi branch'lerinde kendi testlerini geçirdikten sonra, ana ajan tüm dalları **ayrı bir birleştirme fazında** sırayla merge eder, çakışmaları çözer ve **tüm sistem testlerini (`pytest` + `vitest` + `tsc` + `playwright`) birlikte** çalıştırır.

#### Kural 6 — Her Faz/Önemli Değişiklik Sonrası `DURUM_VE_DEVIR.md` + Git Commit & Push
- Bir başka bilgisayara geçildiğinde sıfır kayıpla devam edebilmek için, her faz veya büyük özellik tamamlandığında **mutlaka**:
  1. Kök dizindeki [`DURUM_VE_DEVIR.md`](../DURUM_VE_DEVIR.md) dosyası **`d:\oyun\DURUM_VE_DEVIR.md` standardında** güncellenir:
     - Üstte **Yapay Zeka Ajanı İçin Zorunlu Başlangıç Talimatı** (`git status -s`, `git log -5` doğrulaması, mutlak yol yasağı)
     - **Bölüm 1:** Aktif Devir Kimliği tablosu (Devir `#`, ISO-8601 tarih, ortam/donanım, test sonuçları özeti)
     - **Bölüm 2:** Tamamlanan İşler Geçmişi (dosya adları, fonksiyonlar ve gerçek test skorlarıyla)
     - **Bölüm 3:** Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar
     - **Bölüm 4:** Bilinen Kısıtlar & Dikkat Edilecekler
     - **Bölüm 5:** Sıradaki İlk İş
  2. `docs/test-raporlari/fazX-raporu.md` dosyasına o fazın test çıktıları ve kanıtları yazılır.
  3. Temiz **`git add` -> `git commit` -> `git push`** ile uzak depoya gönderilir *(push öncesi gizli anahtar/`.env`/`.db` dosyalarının hariç tutulduğu `.gitignore` ile doğrulanır)*.

---

## BÖLÜM 5: Adım Adım Geliştirme Planı (`Faz 0` .. `Faz 7`)

Aşağıdaki yol haritası **8 faza (`Faz 0`..`Faz 7`)** bölünmüştür. **Kritik dönüm noktası `Faz 2` sonudur:** `Faz 2` bittiğinde *"uygulamaya bir sayfa/görsel verdim -> yapay zeka okudu -> kendi editör araçlarıyla komutla düzenledi -> katmanlı olarak ekranda gösterdi"* döngüsü uçtan uca canlı çalışır.

| Faz | Odak | Durum Hedefi |
| :--- | :--- | :--- |
| **Faz 0** | Ortam, Monorepo, Docker `PostgreSQL 16`, Soyut Altyapı & 5'li Loglama | Temiz çalışan iskelet + `PostgreSQL` DB/Alembic + Loglama + Test altyapısı |
| **Faz 1** | Çekirdek Skia/CanvasKit Tuval + Command Bus + Photoshop/OtoEdit UI | 60 FPS çok katmanlı çizim, Bezier/Metin, Undo/Redo |
| **Faz 2** | **İlk Uçtan Uca Canlı AI Akışı:** Proxy Ajan + Ghost Preview + Ücretsiz Dekupe + Görsel Q&A (`Q`) | **Görsel yükle -> AI okusun/yorumlarsın -> Komutla editlesin -> Katmanlı göster** |
| **Faz 3** | Renk Kodlu Eskiz (`K`) + Ayrı Şeffaf Katmanlar + 2 Kademeli Işık Uyumu + `Extract–Erase–Complete` | Kırmızı/yeşil eskizden katman üretimi + relighting + düz fotoğrafı katmanlara ayırma |
| **Faz 4** | `.PSD` (`ag-psd`) Köprüsü + `ExportPipeline` + **Video Kapak Resmi Modu** | Gerçek katmanlı PSD aç/kaydet + 8 katmanlı kapak + `<2MB` YouTube export |
| **Faz 5** | **Logo Stüdyosu Modu** (Tasarım Teorisi Bilgi Motoru + `VTracer` + Çok Katmanlı SVG/Bezier) | Etiketli örnek kartlar, stil kombinleyici & eğilebilir vektör logo |
| **Faz 6** | **Karakter Tasarımı Modu** (Renkli Poz Eskizi + Ayrı Kılıç + `1.6x` Kırp-Oturt El Kavrama) | Ayrı aksesuar katmanı + sıfır piksel kaymalı parmak maskeli el oturtma |
| **Faz 7** | **Tauri v2** (Windows/macOS/Mobil Paketleme) + PWA & Sıfır Hosting Tünel + E2E Sertleştirme | Tek kodla Web, Masaüstü ve Mobil dağıtım + Tam E2E kalite kapısı |

---

### FAZ 0 — Kurulum, Monorepo İskeleti, Docker `PostgreSQL 16`, Soyut Altyapı & 5'li Loglama

* **Sub-Ajan & Model Stratejisi:** Tek ana ajan veya 2 paralel branch (`feat/faz0-monorepo-web` -> `inherit`, `feat/faz0-api-logging` -> `pro` PostgreSQL/Alembic şema, soyut `infra/*` arayüzleri & redaction tasarımı için); ardından birleştirme aşamasında merge.
* **Alt Görevler:**
  - **0.1. Git, Docker & Monorepo Kurulumu:** `git init`, `.gitignore`, `.env.example`, `docker-compose.yml` (`postgres:16-alpine` varsayılan; `saas` profilinde opsiyonel `redis` & `minio`), root `package.json`, `pyproject.toml` ve Bölüm 3.2'deki boş modül iskeleti.
  - **0.2. Ortak Şema (`@otoresim/shared-schema`):** `scene.types.ts`, `command.types.ts`, `mode-presets.types.ts` ve JSON Schema dosyaları.
  - **0.3. Gelişmiş `PostgreSQL 16` + `Alembic` + Soyut Altyapı & 5'li Loglama (`apps/api/`):**
    - `db/engine.py` (`PostgreSQL 16 asyncpg` + opsiyonel Tauri çevrimdışı `SQLite WAL` profili), `db/models.py` (9 tablo: `projects`, `project_snapshots`, `assets`, `chat_messages`, `system_logs`, `function_trace_logs`, `command_audit_logs`, `ai_request_logs`, `error_logs`) ve `alembic/` ilk göç betiği.
    - `infra/storage.py` (`LocalDiskStorage`), `infra/cache.py` (`InMemoryLRU`), `infra/queue.py` (`InProcessAsyncQueue`).
    - `core/security.py` (`redact_secrets`), `core/observability.py` (`@trace_call` dekoratörü), `db/log_repository.py` (izole hata commit oturumu) ve `routers/logs_router.py`.
  - **0.4. Antigravity Proxy & Sağlık Ucu (`providers/antigravity_proxy.py` + `health_router.py`):** `localhost:8045/v1` ve `gemini-3.1-flash-image` bağlantı testi (mock + opsiyonel canlı ping).
* **Test Kapısı:** `pytest` (PostgreSQL/SQLite uyumlu DB yazım, `Alembic` migration, `@trace_call` argüman maskeleme, secret redaction, `infra/*` lokal adaptörleri ve `/api/health` testleri %100 PASS), `vitest` (şema validasyon testleri PASS), `tsc --noEmit` & `ruff` 0 hata.
* **Faz Sonu:** `docs/test-raporlari/faz0-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#001`) + `git commit` & `git push`.

---

### FAZ 1 — Çekirdek Skia (`CanvasKit`) Tuvali, `CommandBus` & Photoshop/OtoEdit Stüdyo UI

* **Sub-Ajan & Model Stratejisi:**
  - Branch 1 (`feat/faz1-skia-engine`, **Model: `pro`**): `SkiaRenderer.ts`, `VectorPathEngine.ts`, `TextWarpEngine.ts` (yüksek geometri/WASM zorluğu).
  - Branch 2 (`feat/faz1-command-bus`, **Model: `inherit`**): `CommandRegistry.ts`, `CommandBus.ts`, `useStudioStore.ts` ve handler testleri.
  - Branch 3 (`feat/faz1-studio-ui`, **Model: `inherit`**): `TopHeaderBar`, `LeftToolStrip`, `CanvasViewport`, `RightLayersPanel`, `RightPropertiesPanel`, `DevDiagnosticsModal`.
  - **Merge Fazı (`pro`):** Dalları birleştir, `PointerController` ile tuvali bağla.
* **Alt Görevler:**
  - **1.1. CanvasKit (Skia WASM) Entegrasyonu:** Katman döngüsü, 27 blend mode, `Drop Shadow / Stroke / Glow`, offscreen PNG snapshot üretici (`renderSnapshot()`).
  - **1.2. Vektör & Tipografi Motoru:** Bezier nokta ekleme/taşıma/bükme (`P`/`A`), Boolean (`unite/subtract/intersect/exclude`), kavisli/bükülebilir Türkçe destekli metin (`T`).
  - **1.3. Unified `CommandBus` & `Undo/Redo`:** Her UI aksiyonunun kayıtlı `CommandSpec` üstünden geçmesi, `command_audit_logs`'a otomatik kayıt ve frontend hatalarının `clientTelemetry.ts` ile backend'e akışı.
  - **1.4. Photoshop + OtoEdit Arayüzü:** Koyu obsidyen tema, üst menü + mod hapları, sol araç şeridi, sağ katman ağacı (sürükle-bırak `z-index`, göz/kilit) ve canlı teşhis modalı (`DevDiagnosticsModal`).
* **Test Kapısı:** `vitest` (CommandBus Undo/Redo, Vector Boolean, TextWarp state testleri PASS), tarayıcıda Skia tuvalde çok katmanlı çizim + bükme + hata loglama doğrulaması.
* **Faz Sonu:** `docs/test-raporlari/faz1-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#002`) + `git commit` & `git push`.

---

### FAZ 2 — İlk Uçtan Uca Canlı Akış: AI Yönetmen (`MCP/Tool`), `Ghost Preview`, Ücretsiz Dekupe & Görsel Q&A (`Q`)

> [!IMPORTANT]
> **İlk Büyük Ürün Dönüm Noktası:** Bu fazın sonunda kullanıcı herhangi bir görseli veya sayfayı yükler; AI görseli/katmanları okur, bölgesel soruları (`Q`) yanıtlar, **uygulamanın kendi deterministik komutlarıyla** yazıyı/rengi/katmanı düzenler (`Ghost Preview -> Uygula`) ve sonucu katmanlı olarak ekranda gösterir.

* **Sub-Ajan & Model Stratejisi:**
  - Branch 1 (`feat/faz2-ai-orchestrator`, **Model: `pro`**): `mcp_tools.py`, `orchestrator.py`, `visual_qa.py`, `agent_router.py`.
  - Branch 2 (`feat/faz2-webgpu-cutout`, **Model: `inherit`**): `aiCutout.worker.ts` (`Transformers.js` + `RMBG-1.4`) ve `GhostPreviewManager.ts`.
  - Branch 3 (`feat/faz2-director-ui`, **Model: `inherit`**): `LeftDirectorPanel.tsx`, `RegionAskTool.ts`, `wsClient.ts`.
  - **Merge Fazı (`pro`):** WebSocket akışı + snapshot doğrulama döngüsü birleştirilir.
* **Alt Görevler:**
  - **2.1. İstemci İçi Ücretsiz Dekupe (`aiCutout.worker.ts`):** WebGPU/WASM üzerinden `$0` tek tıkla arka plan silme + `1536px` bellek koruma tavanı + `alpha_refine.py` kenar temizleme.
  - **2.2. MCP Tool Kayıt Defteri & Ajan Orkestratörü:** `CommandRegistry` komutlarının Python `mcp_tools.py`'ye birebir eşlenmesi; `Observe -> Plan -> Command -> Verify` döngüsü.
  - **2.3. `Ghost Preview` (`pending` yama) & WebSocket Akışı:** Ajanın önerdiği deterministik komutların önce önizleme katmanında gösterilip kullanıcı onayıyla (`Uygula`) kalıcılaştırılması.
  - **2.4. Görsel Q&A (`Q` Aracı):** Tuvalde seçilen bölgenin yüksek çözünürlüklü kırpımı + global tuval + Scene Graph JSON'unun Proxy VLM'e gönderilmesi; öneriden tek tıkla komut üretimi.
* **Test Kapısı:** `pytest` (mock Proxy ile tool-calling + Q&A + `ai_request_logs` doğrulaması), `vitest` (`GhostPreviewManager` apply/reject testleri), **Canlı Entegrasyon Testi:** Görsel yükle -> `Q` ile sor -> AI önerisini `Uygula` -> `command_audit_logs` ve `function_trace_logs` kayıtlarını doğrula.
* **Faz Sonu:** `docs/test-raporlari/faz2-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#003`) + `git commit` & `git push`.

---

### FAZ 3 — Renk Kodlu Eskiz (`K`), Katmanlı Işık Uyumu & Akıllı Katman Ayırıcı (`Extract–Erase–Complete`)

* **Sub-Ajan & Model Stratejisi:**
  - Branch 1 (`feat/faz3-sketch-relight`, **Model: `pro`**): `color_sketch_parser.py`, `deterministic_relight.py`, `LiveRelightShader.ts` (SkSL), Proxy 2-görselli AI relighting.
  - Branch 2 (`feat/faz3-layer-decomposer`, **Model: `pro`**): `deterministic_fill.py`, `layer_decomposer.py`, `crop_stitch.py`.
  - Branch 3 (`feat/faz3-sketch-ui`, **Model: `inherit`**): `ColorSketchTool.ts`, `LayerDecomposeModal.tsx`.
  - **Merge Fazı (`pro`):** Tüm `vision_router.py` uç noktalarının entegrasyonu.
* **Alt Görevler:**
  - **3.1. Renk Kodlu Eskiz Hattı (`K` Aracı):** Kırmızı/Yeşil/Mavi çizimden maske ayrıştırma -> her renk için ayrı şeffaf RGBA katman üretimi -> sahneye ayrı katman olarak ekleme.
  - **3.2. İki Kademeli Katmanlı Işık Uyumu:** Kademe 1 (`LiveRelightShader.ts` + `CIE-LAB` 0 ms canlı ışık) + Kademe 2 (2 görselli Proxy AI relighting + orijinal alfa maskesini koruyarak katmanı taşınır tutma).
  - **3.3. Akıllı Katman Ayırıcı (`Extract–Erase–Complete`):** Düz fotoğraf -> VLM derinlik sırası -> orijinal pikselden kesim + metinlerin vektör metne dönüşümü -> basit boşluklarda `0 ms` OpenCV/Gradient Fill, karmaşık boşluklarda `1.6x` kırpılmış Proxy tamamlama + feathered stitch.
* **Test Kapısı:** `pytest` (maske ayrıştırma, karmaşıklık skoru ile OpenCV vs AI yönlendirme, CIE-LAB relight testleri), `vitest` (`ColorSketchTool` testleri) + gerçek test görselleriyle canlı doğrulama.
* **Faz Sonu:** `docs/test-raporlari/faz3-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#004`) + `git commit` & `git push`.

---

### FAZ 4 — `.PSD` Köprüsü, Gelişmiş Dışa Aktarım & **Video Kapak Resmi Modu**

* **Sub-Ajan & Model Stratejisi:**
  - Branch 1 (`feat/faz4-psd-export`, **Model: `pro`**): `OresimSerializer.ts`, `PsdBridge.ts` (`ag-psd`), `ExportPipeline.ts`.
  - Branch 2 (`feat/faz4-thumbnail-mode`, **Model: `inherit`**): `ThumbnailModePanel.tsx`, 8 katmanlı Arayış/Genel şablon motoru.
* **Alt Görevler:**
  - **4.1. Gerçek Katmanlı `.PSD` & `.oresim`:** Katman grupları, blend modları, maskeler, metin ve gölge/kontur stillerinin `.psd` gidiş-dönüş (`round-trip`) desteği.
  - **4.2. Çoklu Dışa Aktarım:** `PNG`, `< 2 MB` otomatik kalite hedefli YouTube `JPG`, `WebP`, `SVG`, `PDF` ve katmanları toplu PNG indirme.
  - **4.3. Video Kapak Resmi Modu:** 8 katmanlı hazır şablonlar (`ai_background`, `speaker_cutout`, `shape_banner`, `text_badge`, `text_headline_accent`, `text_headline_primary`, `frame_inner`, `frame_outer`), arka plan blur/karartma sürgüleri ve tek tıkla AI/canlı kişi ışıklandırma.
* **Test Kapısı:** `vitest` (`.psd` round-trip katman sayısı/blend korunumu, `< 2 MB` JPG boyut garantisi testleri PASS).
* **Faz Sonu:** `docs/test-raporlari/faz4-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#005`) + `git commit` & `git push`.

---

### FAZ 5 — **Logo Tasarımı & Tasarım Teorisi Rehberi Modu**

* **Sub-Ajan & Model Stratejisi:**
  - Branch 1 (`feat/faz5-design-theory`, **Model: `pro`**): `design_theory.py` (kural motoru, renk harmonisi hesaplayıcı, stil kataloğu) ve VLM çok katmanlı SVG planlayıcı.
  - Branch 2 (`feat/faz5-vtracer-logo-ui`, **Model: `inherit`**): `vtracer.worker.ts`, `LogoStudioPanel.tsx`, `colorPaletteCommands.ts`, `DOMPurify` SVG içe aktarma.
* **Alt Görevler:**
  - **5.1. Tasarım Teorisi Bilgi Motoru:** `60-30-10` oranı, tamamlayıcı/analog/triadik harmoniler, Gestalt, negatif alan, altın oran grid kuralları ve etiketli örnek kart veritabanı.
  - **5.2. Örnek Seç & Kombinle Arayüzü:** Kullanıcının etiketli örnekleri inceleyip *"Örnek A'nın 60-30-10 kuralı + Örnek B'nin dairesel çerçevesi"* şeklinde kombinleyebildiği kart seçici.
  - **5.3. Çok Katmanlı Gerçek Vektör Logo Çıktısı:** `Dış Çerçeve`, `Sembol`, `Efekt/Parlama` ve `Tipografi` ayrı düzenlenebilir Bezier/SVG katmanları olarak gelir; `VTracer WASM` + `DOMPurify` + `Node Bend` ile her çizgisi bükülür.
* **Test Kapısı:** `pytest` (60-30-10 palet matematiği ve teori kuralları), `vitest` (`DOMPurify` XSS script temizleme + SVG katman ayrıştırma testleri PASS).
* **Faz Sonu:** `docs/test-raporlari/faz5-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#006`) + `git commit` & `git push`.

---

### FAZ 6 — **Karakter Tasarımı Modu** (Renkli Poz + Ayrı Aksesuar + Kırp-Oturt El Kavrama)

* **Sub-Ajan & Model Stratejisi:**
  - Branch 1 (`feat/faz6-character-stitch`, **Model: `pro`**): `crop_stitch.py` geliştirme (`1.6x` el+kabza kırpım, Proxy lokal inpaint, üst parmak alfa maskesi üretimi).
  - Branch 2 (`feat/faz6-character-ui`, **Model: `inherit`**): `CharacterModePanel.tsx` (kırmızı/yeşil uzuv eskiz şablonları, ayrı aksesuar/kılıç katmanı yöneticisi).
* **Alt Görevler:**
  - **6.1. Renk Kodlu Poz Eskizi:** Sağ kol (kırmızı), sol kol (yeşil), gövde/bacak renk rehberlerinin yapısal poz açıklamasına ve referans rehbere dönüştürülüp karakterin şeffaf katman üretilmesi.
  - **6.2. Ayrı Seçilebilir Aksesuar Katmanı & "Eline Oturt":** Kılıç/kalkan/asâ ayrı şeffaf katmanda üretilir. Kullanıcı konumu/açıyı ayarlayıp **"Eline Oturt"** dediğinde yalnızca el + kabza bölgesinde `1.6x` kırp-oturt uygulanır ve parmakları içeren **üst maske katmanı** kılıcın üzerine eklenir; böylece kılıç hâlâ bağımsız katman olarak kalır.
* **Test Kapısı:** `pytest` (kırpım sınır kutusu matematiği, dış piksel değişmezlik testi `0 diff outside mask`, feathered stitch alpha testleri PASS).
* **Faz Sonu:** `docs/test-raporlari/faz6-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#007`) + `git commit` & `git push`.

---

### FAZ 7 — Çoklu Platform (`Tauri v2` Masaüstü/Mobil), PWA & Tam E2E Kalite Kapısı

* **Sub-Ajan & Model Stratejisi:**
  - Branch 1 (`feat/faz7-tauri-pwa`, **Model: `inherit`**): `apps/desktop/src-tauri/*`, Python FastAPI sidecar paketleme, PWA çevrimdışı + mobil responsive çekmece cilası.
  - Branch 2 (`feat/faz7-e2e-suite`, **Model: `pro`**): `Playwright` uçtan uca senaryoları + bellek/performans profilleme (`4 GB VRAM / 16 GB RAM`).
* **Alt Görevler:**
  - **7.1. `Tauri v2` Paketleme:** Windows (`.exe`/`.msi`), macOS (`.dmg`) ve opsiyonel Android (`.apk`) derleme + Python FastAPI sidecar otomatik başlatma *(çevrimdışı dağıtım paketi için opsiyonel `SQLite WAL` profili veya bulut `PostgreSQL` bağlantısı seçilebilir)*.
  - **7.2. PWA & Sıfır Hosting Mobil Rehberi:** Mobil responsive dokunmatik düzen, `Cloudflare Tunnel` / `Tailscale` tek komutluk mobil bağlantı betiği ve bellek-korumalı mobil sunucu-dekupe fallback'i.
  - **7.3. Tam Sistem E2E Test Paketi:** Tüm 4 mod (`Serbest`, `Video Kapak`, `Karakter`, `Logo`), `.PSD` aç/kaydet, `Q` görsel soru-cevap, 5'li `PostgreSQL` log denetimi ve bellek sızıntısı kontrolü.
* **Final Kalite Kapısı:** `pytest` + `vitest` + `playwright` + `tsc --noEmit` + `ruff` **%100 PASS (0 hata, 0 atlanan test)**.
* **Final Teslim:** `docs/test-raporlari/faz7-raporu.md` + `DURUM_VE_DEVIR.md` (Devir `#008` — Üretime Hazır) + son `git commit` & `git push`.
