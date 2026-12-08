# 🎨 OtoResim — Aralık 2026 Kapsamlı Mimari, Teknoloji, Kurallar ve Adım Adım Geliştirme Planı (`DOK4`)

> [!IMPORTANT]
> **Doküman Kimliği ve Mühendislik Statüsü:**
> Bu doküman, **OtoResim** projesinin sıfırdan profesyonel ürün seviyesine inşası için hazırlanmış **ana mühendislik şartnamesi, veri sözleşmesi ve adım adım uygulama planıdır**. Aralık 2026 tarihli doğrulanmış paket/model sürümlerine, yerel **`localhost:8045` Antigravity Proxy (3 Vitesli Hızlı/Ekonomik Mimari: `%85 gemini-3.8-flash-tiered` + `%12 gemini-4-neon-medium` + `<%3 gemini-4-hydrogen-tiered-high` + `gemini-3.1-flash-image`, `Carbon` varsayılan kapalı)** altyapısına, **`GTX 1650 (4 GB VRAM)` + `16 GB RAM`** donanım bütçesine ve çoklu platform (`Web PWA + Tauri 2`) hedeflerine göre kalibre edilmiştir.

| Özellik | Değer |
| :--- | :--- |
| **Proje Adı** | **OtoResim** (Ajan-Doğal Hibrit Katmanlı Tasarım & Fotoğraf Stüdyosu) |
| **Güncelleme Tarihi** | `2026-12-08` *(Aralık 2026 Ekosistem & Paket Sürümleri Doğrulanmış)* |
| **Hedef Donanım Tabanı** | `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` *(Ağır yerel GPU difüzyonu SIFIR)* |
| **Maliyet Modeli** | Varsayılan **\$0 ek API maliyeti** — Yerel Antigravity Proxy (`http://127.0.0.1:8045`) + Tarayıcı içi ücretsiz WebGPU/WASM AI (`Transformers.js 4.3`, `VTracer WASM`) |
| **Veritabanı & Altyapı** | `PostgreSQL 16` (`postgres:16-alpine` Docker @ `5439`) + `Alembic` + Soyut `AssetStorage / CacheProvider / JobQueue` *(Tauri çevrimdışı mod için opsiyonel `SQLite WAL`)* |
| **Hedef Platformlar** | Web-First (`PWA`) + `Tauri 2.13` (`Windows`, `macOS`, `Linux`, `Android`, `iOS`) · Sıfır hosting mobil erişim (`Cloudflare Tunnel` / `Tailscale` / Tauri APK) |
| **Durum** | `Faz 0 Tamamlandı (Devir #001)` — `Faz 1` Geliştirmesine Hazır |

---

## 📑 İçindekiler

- [BÖLÜM 1: Projenin Amacı, Kesin Özellikler (`ÖZ-01..ÖZ-16`), UI Haritası ve Kırmızı Çizgiler](#bölüm-1-projenin-amacı-kesin-özellikler-öz-01öz-16-ui-haritası-ve-kırmızı-çizgiler)
  - [1.1. Vizyon ve Temel Problem Çözümü](#11-vizyon-ve-temel-problem-çözümü)
  - [1.2. Kesin Yapılacak Özellikler (`ÖZ-01..ÖZ-16`) ve Kabul Kriterleri (`AK-01..AK-20`)](#12-kesin-yapılacak-özellikler-öz-01öz-16-ve-kabul-kriterleri-ak-01ak-20)
  - [1.3. Uygulama Arayüzü, Menü Yerleşimi, Araç Şeridi ve Kısayollar](#13-uygulama-arayüzü-menü-yerleşimi-araç-şeridi-ve-kısayollar)
  - [1.4. Opsiyonel Yan Özellikler (`Nice-to-Have`)](#14-opsiyonel-yan-özellikler-nice-to-have)
  - [1.5. Kesinlikle Yapılmaması Gerekenler (`KC-01..KC-08`)](#15-kesinlikle-yapılmaması-gerekenler-kc-01kc-08)
- [BÖLÜM 2: Aralık 2026 Doğrulanmış Teknolojiler, Kütüphaneler, Proxy AI Modelleri ve Açık Kaynak Referanslar](#bölüm-2-aralık-2026-doğrulanmış-teknolojiler-kütüphaneler-proxy-ai-modelleri-ve-açık-kaynak-referanslar)
  - [2.1. Çalışma Zamanı ve Çekirdek Araçlar (Doğrulanmış Sürümler)](#21-çalışma-zamanı-ve-çekirdek-araçlar-doğrulanmış-sürümler)
  - [2.2. Ön Yüz, Skia Tuval Motoru ve İstemci İçi Ücretsiz AI](#22-ön-yüz-skia-tuval-motoru-ve-istemci-içi-ücretsiz-ai)
  - [2.3. Arka Uç, PostgreSQL 16, Görüntü İşleme ve Test/Kalite Araçları](#23-arka-uç-postgresql-16-görüntü-işleme-ve-testkalite-araçları)
  - [2.4. Uygulama İçi AI Modelleri (`localhost:8045` Antigravity Proxy Rol Tablosu)](#24-uygulama-içi-ai-modelleri-localhost8045-antigravity-proxy-rol-tablosu)
  - [2.5. Açık Kaynak Referans Mimarileri](#25-açık-kaynak-referans-mimarileri)
- [BÖLÜM 3: Proje Mimarisi, Tam Dosya Ağacı, Veri Sözleşmeleri, PostgreSQL 5'li Loglama ve Güvenlik](#bölüm-3-proje-mimarisi-tam-dosya-ağacı-veri-sözleşmeleri-postgresql-5li-loglama-ve-güvenlik)
  - [3.1. Sistem Mimarisi ve Uçtan Uca İstek Akış Diyagramları](#31-sistem-mimarisi-ve-uçtan-uca-istek-akış-diyagramları)
  - [3.2. Tam Monorepo Dosya Yapısı (Dosya Bazlı Sınıf/Görev Envanteri)](#32-tam-monorepo-dosya-yapısı-dosya-bazlı-sınıfgörev-envanteri)
  - [3.3. Teknoloji-Dosya Eşleme Matrisi](#33-teknoloji-dosya-eşleme-matrisi)
  - [3.4. Çekirdek Veri Sözleşmeleri, REST API & WebSocket Protokolü](#34-çekirdek-veri-sözleşmeleri-rest-api--websocket-protokolü)
  - [3.5. PostgreSQL 16 (`JSONB/MVCC`) Veritabanı & 5'li Gözlemlenebilirlik Şeması](#35-postgresql-16-jsonbmvcc-veritabanı--5li-gözlemlenebilirlik-şeması)
  - [3.6. Güvenlik Sertleştirme Kontrol Listesi](#36-güvenlik-sertleştirme-kontrol-listesi)
  - [3.7. `4 GB VRAM / 16 GB RAM` Bellek Bütçesi ve Çökme Önleme Stratejileri](#37-4-gb-vram--16-gb-ram-bellek-bütçesi-ve-çökme-önleme-stratejileri)
- [BÖLÜM 4: SOLID, Güvenli Kod Kuralları, Geliştirme Sub-Ajan Model Politikası ve Devir Teslim Anayasası](#bölüm-4-solid-güvenli-kod-kuralları-geliştirme-sub-ajan-model-politikası-ve-devir-teslim-anayasası)
- [BÖLÜM 5: Adım Adım Geliştirme Planı (`Faz 0` .. `Faz 7`) ve Ana Test Matrisi (`T01..T32`)](#bölüm-5-adım-adım-geliştirme-planı-faz-0--faz-7-ve-ana-test-matrisi-t01t32)

---

## BÖLÜM 1: Projenin Amacı, Kesin Özellikler (`ÖZ-01..ÖZ-16`), UI Haritası ve Kırmızı Çizgiler

### 1.1. Vizyon ve Temel Problem Çözümü

Mevcut üretken yapay zeka görsel araçları iki temel mühendislik sorununa takılır:
1. **Düz Piksel Çıktısı & Yan Hasar (`Collateral Damage` / `Pixel Drift`):** Tek parça üretilen bir görselde yalnızca bir yazıyı eğmek, logonun köşesini bükmek veya karakterin elindeki kılıcı kaydırmak istediğinizde tüm sahne yeniden boyanır; yüz hatları ve arka plan dokusu bozulur.
2. **Araçsız AI Körlüğü:** Geleneksel tasarım programları (Photoshop, Illustrator, GIMP) güçlü vektör/piksel araçlarına sahiptir ama yapay zekanın bu araçları doğrudan MCP/komut çağrılarıyla bir tasarımcı gibi kullandığı, tasarım teorisini öğreterek katman katman çalıştığı bir ajansal çekirdeğe sahip değildir.

**OtoResim'in çözümü:**
- **Deterministik Araç Önceliği:** Yazı yazma/eğme/bükme, Bezier çizimi ve düğüm bükme, `Boolean` şekil birleştirme/çıkarma, `60-30-10` renk paleti uygulama, `Stroke / Drop Shadow / Glow / Blur` ve `27 Blend Mode` işlemleri **asla difüzyonla üretilmez**. Hem kullanıcı hem AI ajanı uygulamanın kendi **`Skia (CanvasKit)`** komut motorunu (`CommandBus`) çağırarak **0 ms ve \$0 maliyetle** işlem yapar.
- **Akıllı Bölgesel Üretkenlik & Katmanlı Işıklandırma:** Üretken AI (`gemini-3.1-flash-image`) yalnızca karmaşık objeler (bitki, taş, ejderha, kılıç, kişi, karmaşık doku tamamlama) gerektiğinde **ayrı şeffaf RGBA katman** üretmek veya sahne ışığını eşleştirmek için devreye girer; lokal müdahalelerde yalnızca **`1.6x` kırpılmış bölge** işlenip kenar yumuşatmalı maskeyle yerine dikilir.

---

### 1.2. Kesin Yapılacak Özellikler (`ÖZ-01..ÖZ-16`) ve Kabul Kriterleri (`AK-01..AK-20`)

| Kod | Özellik Adı | Teknik Tanım & Beklenen Davranış | Kabul Kriterleri |
| :--- | :--- | :--- | :--- |
| **`ÖZ-01`** | **60 FPS Skia Hibrit Tuval** | `CanvasKit 0.42.0` üzerinde piksel, vektör, metin, şekil, eskiz, ayar ve maske katmanları. | `AK-01`: 30+ katmanda >=55 FPS pan/zoom; `webglcontextlost` sonrası sıfır kayıp. |
| **`ÖZ-02`** | **Bezier & Boolean Vektör** | `Pen (P)`, `Node Bend (A)`, şekil birleştirme/çıkarma/kesişim/hariç tutma (`Boolean`), SVG içe aktarım. | `AK-02`: Her Bezier düğümü/kolu sürüklenip bükülebilir; tüm SVG'ler `DOMPurify` ile temizlenir. |
| **`ÖZ-03`** | **Eğilebilir/Kavisli Tipografi** | Türkçe (`ĞÜŞİÖÇ`) tam destekli, eğri/kavis boyunca ve serbest kenar bükümlü (`Warp`) metin katmanı. | `AK-03`: Metin katmanı piksele gömülmez; istenen an metin/font/eğim güncellenir. |
| **`ÖZ-04`** | **27 Blend Mode & Layer Styles** | `Multiply`, `Screen`, `Overlay`, `Color Dodge` vb. 27 mod + `Stroke`, `Drop Shadow`, `Outer Glow`, `Blur`. | `AK-04`: Tüm stiller tahribatsız JSON parametreleri olarak saklanır ve canlı ayarlanır. |
| **`ÖZ-05`** | **Tek Komut Motoru (`CommandBus` & MCP)** | UI butonları ve AI ajanının paylaştığı `CommandSpec` kayıt defteri + sınırsız `Undo/Redo`. | `AK-05`: AI her işlemi kayıtlı komutla yapar; her komut `command_audit_logs`'a düşer. |
| **`ÖZ-06`** | **`Ghost Preview` (`Pending` Yama)** | AI önerilerinin orijinal belgeyi bozmadan hayalet katman olarak önizlenip `Uygula/Reddet` ile onaylanması. | `AK-06`: Kullanıcı onaylamadan sahne kalıcı değişmez; reddedince sıfır iz kalır. |
| **`ÖZ-07`** | **Görsel Doğrulama Döngüsü** | Ajanın her komut sonrası `renderSnapshot()` PNG çıktısını VLM ile görüp kendi hatasını düzeltmesi. | `AK-07`: Taşma/kontrast hatası VLM tarafından yakalanıp otomatik düzeltme önerilir. |
| **`ÖZ-08`** | **Ücretsiz İstemci Dekupe (\$0)** | `Transformers.js 4.3` WebGPU/WASM (`RMBG-1.4` / `BiRefNet-lite`) + `1536px` RAM tavanı + kenar renk arındırma. | `AK-08`: Sunucuya/API'ye gitmeden saç/kenar kalitesi temiz şeffaf PNG katmanı üretir. |
| **`ÖZ-09`** | **Renk Kodlu AI Eskiz (`K`)** | Kırmızı=bitki, Yeşil=taş, Mavi=ışık yönü eskizinden ayrı şeffaf katman üretip sahneye yerleştirme. | `AK-09`: 2+ renk içeren eskiz en az 2 ayrı taşınabilir RGBA katmana dönüşür. |
| **`ÖZ-10`** | **2 Kademeli Işık Uyumu** | Kademe 1: SkSL + `CIE-LAB` canlı shader (`0 ms, $0`). Kademe 2: 2-görselli Proxy AI ışıklandırma + alfa koruma. | `AK-10`: AI ışıklandırma sonrası nesne hâlâ ayrı taşınabilir şeffaf katman kalır. |
| **`ÖZ-11`** | **Akıllı Katman Ayırıcı (`Extract–Erase–Complete`)** | Düz fotoğraftan VLM derinlik sırası -> orijinal pikselden kesim -> metinleri vektörleştirme -> basit boşlukta OpenCV (`0 ms`), karmaşıkta `1.6x` Proxy tamamlama. | `AK-11`: Kesilen nesnenin orijinal pikseli %100 korunur; basit duvar/gökyüzü AI çağırmaz. |
| **`ÖZ-12`** | **Sıfır Kaymalı Kırp-Oturt (`1.6x`)** | Yalnızca `1.6x` bağlamlı kırpım bölgesinde lokal inpaint + `feathered alpha stitch`. | `AK-12`: Kırpım kutusu dışındaki tüm piksellerde `0` piksel farkı (`exact match`). |
| **`ÖZ-13`** | **Video Kapak Modu (`16:9`)** | 8 katmanlı hazır şablonlar, kişi dekupe + ışık uyumu, bulanıklık/karartma ve `< 2 MB` YouTube JPG çıktısı. | `AK-13`: Çıktı JPG boyutu garantili `< 2.097.152` bayt; tüm 8 katman bağımsız düzenlenir. |
| **`ÖZ-14`** | **Karakter Tasarımı Modu** | Kırmızı sağ / Yeşil sol kol poz eskizi -> karakter üretimi + ayrı şeffaf kılıç + **"Eline Oturt"** üst parmak maskesi. | `AK-14`: Parmaklar kılıcı doğal kavrar ama kılıç katmanı seçilip yerinden kaydırılabilir. |
| **`ÖZ-15`** | **Logo Stüdyosu & Teori Rehberi** | `60-30-10`, renk harmonisi, `Gestalt`, negatif alan, altın oran; etiketli örnek kartlar, stil kombinleyici & çok katmanlı SVG/Bezier. | `AK-15`: `Dış Çerçeve + Sembol + Efekt + Tipografi` ayrı düzenlenebilir vektör katmanı gelir. |
| **`ÖZ-16`** | **Bölge Seçimli Görsel Q&A (`Q`) & `.PSD` IO** | `Q` aracıyla bölge seçip global+kırpım+JSON ile VLM'e sorma + `ag-psd 34.2` ile gerçek katmanlı `.psd` aç/kaydet. | `AK-16`: Öneri altındaki `Uygula` tuşu doğrudan komut çalıştırır; `.psd` katmanları korunur. |

---

### 1.3. Uygulama Arayüzü, Menü Yerleşimi, Araç Şeridi ve Kısayollar

Tasarım dili **Adobe Photoshop yerleşimi + `OtoEdit` koyu obsidyen (`#111318`, `#181B22`) & elektrik mavisi (`#2563EB`) stüdyo estetiği**dir:

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ [OtoResim]  Dosya  Düzen  Katman  Seçim  Filtre & Işık  Görünüm  AI  [🩺 Teşhis]       │
│             [Serbest*] [Video Kapak] [Karakter] [Logo Stüdyosu]        [Dışa Aktar ▾]  │
├────┬────────────────────┬───────────────────────────────────────┬──────────────────────┤
│ V  │ [AI Yönetmen]      │                                       │ [Özellikler|Işık|Teo]│
│ M  │ [Renk Eskiz]       │                                       │ Blend: Normal  100%  │
│ W  │ [Mod Asistanı]     │         ANA TUVAL (60 FPS Skia)       │ ── Işık Uyumu ─────  │
│ P  │                    │    • Katmanlı sahne + Bezier noktalar │ [Canlı] [AI Işıkla]  │
│ A  │ 🔴 Kırmızı: Bitki  │    • Renkli eskiz rehber katmanı      │ Kenar Işığı: ▓▓▓░░   │
│ B  │ 🟢 Yeşil: Taşlar   │    • Ghost Preview (Önizle -> Uygula) │ Sıcaklık:    ▓▓░░░   │
│ K* │ 🔵 Mavi: Işık Yönü │                                       ├──────────────────────┤
│ T  │ [Katmanları Üret]  │                                       │ KATMANLAR (Layers)   │
│ U  │                    │                                       │ 👁 🔒 Başlık [Vektör]│
│ Q  │ [Komut yaz / Sor]  │                                       │ 👁 🔓 Kılıç [Şeffaf] │
│ C  │           [Gönder] │  Zoom: %100 | 1920x1080 | WebGPU OK   │ 👁 🔓 El Maskesi     │
└────┴────────────────────┴───────────────────────────────────────┴──────────────────────┘
```

- **Sol Dikey Araç Şeridi Kısayolları:** `V` Taşı/Seç · `M` Kutu/Kement Seçim · `W` Akıllı Nesne Seç & Dekupe · `P` Kalem (Bezier Çiz) · `A` Düğüm Bükme · `B` Fırça · `K` Renk Kodlu AI Eskiz · `E` Silgi · `T` Metin (Kavis/Warp) · `U` Vektör Şekil/Boolean · `Q` Bölge Seç & AI'ya Sor · `C` Kırp · `I` Damlalık.
- **Mobil (`< 768px`) Duyarlı Mod:** Yan paneller gizlenir; tam ekran dokunmatik tuval (`Pointer Events`), altta sabit AI Yönetmen çubuğu ve kaydırılabilir Katman/Özellik çekmecesi (`MobileResponsiveDrawer.tsx`) açılır.

---

### 1.4. Opsiyonel Yan Özellikler (`Nice-to-Have`)

1. **`Runware` / `fal.ai` Bulut Adaptörü:** Varsayılan kapalıdır (`ENABLE_OPTIONAL_CLOUD_PROVIDERS=false`). Kullanıcı anahtar girerse `ImageProvider` arayüzünden seçilebilir.
2. **Masaüstü `PhotoCraft CLI` Ek `.PSD` Adaptörü:** Sadece `Tauri` masaüstü sürümünde opsiyonel ileri `.psd` köprüsü.
3. **Toplu A/B Kapak Varyasyon Üreticisi & `OtoEdit` Kare Aktarımı.**

---

### 1.5. Kesinlikle Yapılmaması Gerekenler (`KC-01..KC-08`)

- **`KC-01` Ağır Yerel GPU Difüzyonu Yasağı:** `4 GB VRAM` üzerinde lokal `ComfyUI` / `FLUX` / `Qwen-Image-Layered` çalıştırılmayacak.
- **`KC-02` Tipografi/Vektör İçin AI Kullanım Yasağı:** Yazı/Bezier/efekt işleri yalnızca `Skia + CommandBus` ile yapılacak.
- **`KC-03` İlk Günde 6 Servisli Ağır Mikroservis Yasağı:** Yalnızca tek `postgres:16-alpine` konteyneri + tek `FastAPI` süreci kullanılacak (`Cache/Queue/Storage` soyut arayüzlerle ölçeklenebilir olacak).
- **`KC-04` Ticari Lisans Tuzağı Yasağı:** Üretimde watermark/anahtar dayatan `tldraw` veya `CC BY-NC` lisanslı modeller çekirdeğe alınmayacak.
- **`KC-05` Tam Görseli Bozan Kör İnpainting Yasağı:** Lokal düzenlemede yalnızca `1.6x` kırpım + `feathered alpha stitch` uygulanacak.
- **`KC-06` Mutlak Sürücü Yolu Yasağı:** Hiçbir kod, test veya dokümanda `D:\...` / `C:\Users\...` bulunmayacak.
- **`KC-07` Tekte Dev Yazım & Testsiz Geçiş Yasağı:** Parça parça yazım ve zorunlu `ruff + pytest + tsc + vitest` yeşil kapısı olmadan sonraki faza geçilmeyecek.
- **`KC-08` Geliştirme Alt Ajanlarında `flash` Model Yasağı:** Kod, test, mimari veya birleştirme yapan hiçbir sub-ajanda `flash`/`flash_lite` kullanılmayacak; yalnızca `inherit` (aktif Hydrogen/Neon/Carbon model) veya `pro` kullanılacak.

---

## BÖLÜM 2: Aralık 2026 Doğrulanmış Teknolojiler, Kütüphaneler, Proxy AI Modelleri ve Açık Kaynak Referanslar

> [!NOTE]
> Aşağıdaki tüm paket sürümleri **8 Aralık 2026** tarihinde doğrudan `npm` ve `PyPI` üzerinden sorgulanarak doğrulanmıştır. Yalnızca en son sürümü körü körüne yazmak yerine, **eklenti uyumluluğu ve C-uzantısı kararlılığı** açısından en güvenli sürüm eşleşmeleri de not edilmiştir.

### 2.1. Çalışma Zamanı ve Çekirdek Araçlar (Doğrulanmış Sürümler)

| Bileşen | Kurulacak / Doğrulanmış Sürüm | Neden Bu Sürüm? |
| :--- | :--- | :--- |
| **Node.js & npm** | **`26.13.0`** / **`11.20.0`** | Yerel kurulumda mevcut; modern ESM workspaces ve WASM worker derlemeleriyle tam uyumlu. |
| **Python** | **`3.12.16`** *(3.14 yerine)* | Sistemde 3.14.7 de bulunmasına rağmen, `asyncpg`, `opencv-python-headless` ve `numpy` wheel'lerinin 0 derleme hatasıyla en kararlı çalıştığı LTS sürüm **3.12.16**'dır (`apps/api/.venv` bu sürümle izole kuruldu). |
| **Rust & Cargo** | **`1.100.1`** (`Tauri 2.13.0` için) | `apps/desktop` (`Tauri v2`) Windows/macOS/Android derlemesi için hazır kurulu. |
| **Docker & Veritabanı** | **Docker `29.8.1`** + **`postgres:16-alpine`** | Tek hafif veritabanı konteyneri (`~80–150 MB RAM`, port `5439`); `saas` profilinde opsiyonel `redis:7-alpine` (`6389`) ve `minio:latest` (`9030`). |

---

### 2.2. Ön Yüz, Skia Tuval Motoru ve İstemci İçi Ücretsiz AI (`npm` — Aralık 2026)

| Paket / Teknoloji | Aralık 2026 Güncel Sürüm | Lisans | Seçim Gerekçesi ve Uyumluluk Notu |
| :--- | :--- | :--- | :--- |
| **`react` & `react-dom`** | **`19.3.1`** | MIT | React 19 kararlı sürümü; Concurrent UI ve Web Worker akışlarında yüksek akıcılık. |
| **`vite` & `vitest`** | **`6.2.x`..`8.4.2`** / **`3.2.x`..`5.1.2`** | MIT | `Faz 0`'da eklenti kararlılığı için `Vite 6.2 + Vitest 3.2` ile başlanır; `vite-plugin-pwa 2.0.0` ve `@vitejs/plugin-react` uyumluluğu doğrulandıkça `Vite 8.4.2 / Vitest 5.1.2` yükseltmesi yapılır. |
| **`typescript`** | **`5.8.x`..`7.0.2`** | Apache-2.0 | `5.8.x` tüm VS Code/IDE eklentileriyle %100 uyumludur; `TypeScript 7.0.2` (Go tabanlı yerel derleyici) Faz 7 öncesi opsiyonel hızlandırma için uygundur. |
| **`tailwindcss`** | **`4.3.5`** | MIT | CSS-first sıfır yapılandırma motoru; Obsidian + Electric Blue tokenlarını minimum çıktı boyutuyla derler. |
| **`zustand` & `immer`** | **`5.1.0`** / **`11.2.14`** | MIT | Scene Graph ve `Undo/Redo` yığınını değişmez (`immutable`) ve minimum RAM ile yönetir. |
| **`canvaskit-wasm`** | **`0.42.0`** *(Google Skia)* | BSD-3-Clause | `Konva.js`/`Fabric.js` (Canvas 2D CPU darboğazı) ve `tldraw` (production watermark/ücretli anahtar) yerine **tek GPU motorunda** 27 blend mode, Bezier Boolean, `SkParagraph` eğri/warp metin ve `SkSL` runtime shader sunar. |
| **`ag-psd`** | **`34.2.4`** | MIT | Tarayıcı ve masaüstünde katman grupları, maskeler, blend modları, metin ve Layer Styles'lı `.psd` okuma/yazma. |
| **`dompurify`** | **`3.5.1`** | Apache-2.0 | AI/kullanıcı SVG kodlarındaki XSS ve tehlikeli etiketleri tuvale almadan önce temizler. |
| **`@huggingface/transformers`** | **`4.3.2`** *(ONNX WebGPU)* | Apache-2.0 | Tarayıcı içinde **\$0** maliyetle `briaai/RMBG-1.4` / `BiRefNet-lite` dekupe çalıştırır. |
| **`VTracer` (WASM)** | **`visioncortex/vtracer`** | MIT | Rust tabanlı WASM modülüyle piksel eskiz/logoyu milisaniyelerde temiz SVG yollarına dönüştürür. |
| **`lucide-react`** | **`1.89.0`** | ISC | Photoshop araç çubuğu ve panel ikonları. |
| **`vite-plugin-pwa`** | **`2.0.0`** | MIT | Offline önbellekleme ve Web/Mobil "Ana Ekrana Ekle" PWA manifesti. |
| **`@tauri-apps/cli`** | **`2.13.0`** | MIT / Apache-2.0 | Windows, macOS, Linux, Android ve iOS çoklu platform yerel paketleme. |
| **`@playwright/test`** | **`1.65.2`** | Apache-2.0 | Skia tuval, mouse/touch sürükleme, `.psd` ve E2E tarayıcı test otomasyonu. |

---

### 2.3. Arka Uç, PostgreSQL 16, Görüntü İşleme ve Test/Kalite Araçları (`PyPI` — Aralık 2026)

| Paket | Aralık 2026 Güncel Sürüm | Lisans | Görevi |
| :--- | :--- | :--- | :--- |
| **`fastapi` & `uvicorn`** | **`0.165.2`** / **`0.56.0`** | MIT | Asenkron REST + WebSocket (`/ws/session/{id}`) orkestratörü. |
| **`pydantic` & `pydantic-settings`** | **`2.14.4`** / **`2.16.4`** | MIT | Katı JSON şema, Scene Graph, tool argümanı ve `.env` yapılandırma doğrulaması. |
| **`sqlalchemy` + `asyncpg` + `alembic`** | **`2.1.10`** / **`0.32.0`** / **`1.20.1`** | MIT / Apache-2.0 | Asenkron PostgreSQL 16 (`JSONB`, `MVCC`) bağlantısı, havuz yönetimi ve sürüm kontrollü şema göçleri. |
| **`aiosqlite`** | **`0.22.1`** | MIT | Birim testler ve opsiyonel çevrimdışı Tauri masaüstü `SQLite WAL` profili için. |
| **`httpx` & `cachetools`** | **`0.29.0`** / **`8.0.5`** | BSD / MIT | `Semaphore` + retry korumalı async Proxy istemcisi ve süreç içi `TTL/LRU` önbellek. |
| **`pillow` + `numpy` + `opencv-python-headless`** | **`13.0.0`** / **`2.5.5`** / **`5.1.0.95`** | MIT / BSD / Apache-2.0 | `_decontaminate_and_refine_alpha` kenar arındırma, `CIE-LAB` renk/rim-light uyumu, `0 ms` OpenCV `Telea/NS` boşluk doldurma ve `1.6x` feathered alpha stitch. |
| **`mcp`** *(Model Context Protocol SDK)* | **`2.3.0`** | MIT | Editör `CommandSpec` sözleşmelerini standart MCP Tool olarak sunar. |
| **`pytest` + `pytest-asyncio` + `ruff`** | **`9.2.0`** / **`1.5.0`** / **`0.17.6`** | MIT | Otomatik test kapısı ve sıfır-hata lint/format denetimi. |

---

### 2.4. Uygulama İçi AI Modelleri (`localhost:8045` Antigravity Proxy — 3 Vitesli Hızlı/Ekonomik Mimari)

> [!IMPORTANT]
> **Geliştirme Modelleri vs Uygulama İçi Modeller Ayrımı & `Carbon` Kuralı:**
> Bu tablodaki modeller, **`OtoResim` uygulaması çalışırken** arka ucun (`apps/api`) sizin **`http://127.0.0.1:8045` Antigravity Proxy** kapınızdan çağıracağı runtime modelleridir. `OtoEdit` tecrübesinde doğrulandığı üzere rutin işlerin **~%80–85'i** `gemini-3.8-flash-tiered` ile 1–2 saniyede çözülür. **Pahalı ve yavaş olan `Carbon` modelleri hiçbir otomatik akışta varsayılan olarak çağrılmaz** (yalnızca Ayarlar menüsünde elle seçilebilir opsiyon olarak listelenir). Tüm roller açılışta `GET /v1/models` ile keşfedilir ve Ayarlar panelinden değiştirilebilir.

| Vites / Görev Rolü | Trafik Payı & Hız | `.env` Ayar Değişkeni | Varsayılan Proxy Modeli | Alternatif / Yedek | Ne Zaman Çağrılır? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Vites 1 — Ana Hızlı Motor (`FAST`)** | **~%80–85** *(1–2 sn)* | `ANTIGRAVITY_FAST_MODEL` | **`gemini-3.8-flash-tiered`** | `gemini-3-flash` | AI Yönetmen sohbeti, rutin 1–2 adımlı MCP komutları, `renderSnapshot()` doğrulama, düz foto katman/derinlik listesi, hızlı `Q` soru-cevap, kapak başlıkları, poz eskizi. |
| **Vites 1B — Ultra Hafif Ön-Kontrol (`LIGHT`)** | *(<1 sn)* | `ANTIGRAVITY_LIGHT_MODEL` | **`gemini-3.5-flash-lite`** | `gemini-3.8-flash-tiered` | Mesajın sadece shop komutu mu yoksa üretken AI mı gerektirdiğini anlık sınıflandırma. |
| **Vites 2 — Dengeli Akıllı Tasarım (`SMART`)** | **~%10–15** *(3–6 sn)* | `ANTIGRAVITY_SMART_MODEL` | **`gemini-4-neon-medium`** | `gemini-4-hydrogen-medium` | 5+ katmanlı karmaşık sahne/kompozisyon planı, `Q` aracında derin sanat/ışık eleştirisi, Logo tasarım teorisi kombinleme. |
| **Vites 3 — Nadir Uzman Vektör/Derin (`EXPERT`)** | **<%5** *(Yalnızca özel)* | `ANTIGRAVITY_EXPERT_MODEL` | **`gemini-4-hydrogen-tiered-high`** | `gemini-4-hydrogen-xhigh`, `gemini-4-neon-xhigh` | **Yalnızca 2 yerde çağrılır:** (1) Logo Stüdyosu'nda sıfırdan çok katmanlı matematiksel `<svg>`/Bezier kodu üretirken, (2) Kullanıcı sohbette **"🧠 Derin Düşün"** düğmesini elle açtığında. |
| **Arama Destekli Referans (`SEARCH`)** | *(Opsiyonel)* | `ANTIGRAVITY_SEARCH_MODEL` | **`gemini-4-hydrogen-sonar`** | *(Kapalı olabilir)* | Güncel tasarım trendi veya stil referansı istendiğinde. |
| **Üretken Görsel, AI Işık & Lokal Inpaint (`IMAGE`)** | *(Görsel işler)* | `ANTIGRAVITY_IMAGE_MODEL` | **`gemini-3.1-flash-image`** *(Nano Banana 2)* | `gemini-2.5-flash-image` *(yedek)* | Renk kodlu eskizden obje üretimi, 2-görselli AI relighting, `1.6x` el-kılıç kırp-oturt inpaint, karmaşık boşluk tamamlama. |

*(İstemci içinde ücretsiz çalışan `Transformers.js 4.3` `RMBG-1.4` ve `VTracer WASM` ise Proxy kotası bile harcamadan cihazda `\$0` çalışır.)*

---

### 2.5. Açık Kaynak Referans Mimarileri (Neyini Örnek Aldık?)

1. **`storytold/photocraft`** *(MIT/Apache-2.0, Rust)* -> **Tek Komut Kayıt Defteri (`CommandSpec`)** ve ajanın her işlemden sonra tuval önizlemesi (`render_preview`) görüp kendini düzeltmesi döngüsü.
2. **`GraphiteEditor/Graphite`** *(Apache-2.0, Rust)* -> Tahribatsız katman/efekt zinciri ve vektör+piksel ortak sahne ağacı disiplini.
3. **`penpot/penpot`** *(MPL-2.0)* -> MCP üzerinden deterministik tasarım token ve tipografi araç kontrolü.
4. **`invoke-ai/InvokeAI`** *(Apache-2.0)* -> `FastAPI + React` üzerinde WebSocket canlı ilerlemeli DAG yürütme.
5. **`Acly/krita-ai-diffusion`** *(GPL-3.0)* -> Renk kodlu bölgesel üretim (`Regions`) ve poz katmanı UX'i.
6. **`Muhammed-KRM/OtoEdit`** -> `localhost:8045` Proxy (`gemini-3.1-flash-image`), `Pending Patch + Ghost Preview` "Yönetmen AI", 8 katmanlı YouTube Kapak formatı, `_decontaminate_and_refine_alpha` ve `CIE-LAB` `HarmonizePortrait` algoritmaları.

---

## BÖLÜM 3: Proje Mimarisi, Tam Dosya Ağacı, Veri Sözleşmeleri, PostgreSQL 5'li Loglama ve Güvenlik

### 3.1. Sistem Mimarisi ve Uçtan Uca İstek Akış Diyagramları

```mermaid
flowchart TD
    UI["1. Studio UI & 4 Mod<br/>(React 19.3 + Tailwind 4.3 + Zustand 5.1 + Pointer Events)<br/>Serbest · Video Kapak · Karakter · Logo Studyosu"] --> CB["2. Unified Command Bus & GhostPreview<br/>(CommandSpec Kayit Defteri + Undo/Redo)"]
    CB --> SK["3. GPU Tuval Motoru<br/>(CanvasKit 0.42 Skia WASM + ag-psd 34.2 + DOMPurify 3.5)"]
    UI --> WW["4. Istemci Ici Ucretsiz AI Web Worker<br/>(Transformers.js 4.3 WebGPU RMBG-1.4 + VTracer WASM)"]
    UI <-->|"HTTP REST + WebSocket (/ws/session/{id})<br/>X-Correlation-ID + Pydantic 2.14"| API["5. Hafif Orkestrator API<br/>(FastAPI 0.165 + Uvicorn 0.56)"]
    API --> ORCH["6. AI Yonetmen & MCP Tool Router<br/>(Observe -> Plan -> Command -> Verify + MCP 2.3)"]
    API --> DET["7. Deterministik Goruntu Motoru<br/>(OpenCV 5.1 PatchMatch/Inpaint + CIE-LAB + 1.6x Alpha Stitch)"]
    API --> INFRA["8. Soyut Altyapi Arayuzleri<br/>(AssetStorage / CacheProvider / JobQueue)"]
    API --> DB["9. PostgreSQL 16 (Docker, JSONB/MVCC @ 5439)<br/>9 Tablo + 5'li Gozlemlenebilirlik<br/>*Tauri Cevrimdisi Yedek: SQLite WAL*"]
    ORCH <-->|"3 Vitesli Proxy (/v1 & /v1beta)<br/>%85 3.8-flash-tiered · %12 neon-med · <%3 hydrogen-high + Nano Banana 2"| PROXY["10. Antigravity Proxy API<br/>(http://127.0.0.1:8045 — $0 Ek Maliyet)"]
```

#### Uçtan Uca "Yönetmen AI" ve Görsel Doğrulama Akışı (`Observe -> Plan -> Command -> Verify`)

```mermaid
sequenceDiagram
    participant U as Kullanici (UI)
    participant S as Skia Tuval & CommandBus
    participant WS as FastAPI /ws/session
    participant A as AI Orchestrator + MCP
    participant P as Antigravity Proxy (8045)
    participant DB as PostgreSQL 16 (5'li Log)

    U->>S: Q Araci ile bolge secer + "Buradaki yaziyi eg ve isigi uydur"
    S->>WS: global_png + crop_png + scene_json + X-Correlation-ID
    WS->>DB: @trace_call -> function_trace_logs + system_logs
    WS->>A: Niyet siniflandirma (LIGHT: gemini-3.5-flash-lite)
    A->>P: VLM + MCP Tool cagirisi (FAST: gemini-3.8-flash-tiered / karmasiksa SMART: gemini-4-neon-medium)
    P-->>A: tool_calls: [text.warp_edge, relight.live_apply]
    A-->>S: GhostPatch (pending komut listesi)
    S-->>U: Hayalet onizleme gosterir + renderSnapshot() PNG doner
    A->>P: Snapshot dogrulama (FAST: gemini-3.8-flash-tiered)
    P-->>A: "Kontrast ve kavis basarili, tasma yok"
    U->>S: "Uygula" butonuna basar -> CommandBus kalici uygular
    S->>WS: command_audit_logs (actor=ai_agent, hash_before->after)
    WS->>DB: Kalici kayit + project_snapshots yedek
```

---

### 3.2. Tam Monorepo Dosya Yapısı (Dosya Bazlı Sınıf/Görev Envanteri)

> [!TIP]
> `Faz 0`'da kök altyapı, `@otoresim/shared-schema`, `apps/web` iskeleti ve `apps/api` çekirdek/loglama katmanı kurulmuştur. Aşağıdaki ağaç hem mevcut Faz 0 dosyalarını (`[FAZ 0 - MEVCUT]`) hem de `Faz 1..7`'de eklenecek tüm modülleri tek tek tanımlar.

```text
OtoResim/
├── .env.example                                  # [FAZ 0 - MEVCUT] Proxy URL/Key, 3 Vitesli model rolleri (FAST/LIGHT/SMART/EXPERT/IMAGE), DATABASE_URL, Storage/Cache/Queue bayraklari
├── .gitignore                                    # [FAZ 0 - MEVCUT] node_modules, .venv, data/, .env, dist, *.db haric tutma
├── docker-compose.yml                            # [FAZ 0 - MEVCUT] Varsayilan tek postgres:16-alpine (@ 5439); profiles:["saas"] altinda redis (@ 6389) & minio (@ 9030)
├── package.json                                  # [FAZ 0 - MEVCUT] npm workspaces (packages/*, apps/web)
├── pyproject.toml                                # [FAZ 0 - MEVCUT] pytest asyncio, ruff (py312, len=100), mypy ayarlari
├── DURUM_VE_DEVIR.md                             # [FAZ 0 - MEVCUT] Canli devir teslim raporu (her faz sonunda guncellenir)
│
├── docs/
│   ├── DOK4_ADIM_ADIM_GELISTIRME_PLANI.md        # [FAZ 0 - MEVCUT] Ana muhendislik sartnamesi (bu belge)
│   └── test-raporlari/                           # [FAZ 0 - MEVCUT] Faz 0..7 test kanit raporlari (faz0-raporu.md .. faz7-raporu.md)
│
├── packages/
│   └── shared-schema/                            # [FAZ 0 - MEVCUT] @otoresim/shared-schema ortak sozlesme paketi
│       ├── package.json                          # TypeScript + Vitest paket tanimi
│       ├── tsconfig.json                         # Strict TS konfigurasyonu
│       ├── scene-graph.schema.json               # SceneDocument & LayerNode JSON Schema 2020-12
│       ├── command-spec.schema.json              # CommandPayload JSON Schema
│       ├── src/
│       │   ├── index.ts                          # Tum tip re-exportlari
│       │   ├── scene.types.ts                    # BLEND_MODES (27), LayerType, LayerTransform, BezierPoint, LayerStyle, LayerNode, SceneDocument
│       │   ├── command.types.ts                  # CommandId, CommandSpec, CommandPayload, GhostPatch, ExecutionResult
│       │   └── mode-presets.types.ts             # WORKSPACE_MODES (4 mod), ColorSketchLegendItem, DesignTheoryRule
│       └── tests/schema.test.ts                  # Sema ve blend mode sayisi birim testleri
│
├── apps/
│   ├── web/                                      # [ON YUZ — TypeScript + React 19.3 + CanvasKit 0.42 + PWA]
│   │   ├── package.json                          # [FAZ 0 - MEVCUT -> FAZ 1+ genisletilecek] React 19, canvaskit-wasm, ag-psd, dompurify, zustand, immer, transformers
│   │   ├── tsconfig.json                         # [FAZ 0 - MEVCUT] Strict TS + vitest/globals + vite/client
│   │   ├── vite.config.ts                        # [FAZ 0 - MEVCUT] Port 5175, /api & /ws proxy (@ 8010), Faz 1+'de COOP/COEP + vite-plugin-pwa
│   │   ├── tailwind.config.ts                    # [FAZ 1] Obsidian (#111318/#181B22) & Electric Blue (#2563EB) tema tokenlari
│   │   ├── index.html                            # [FAZ 0 - MEVCUT] Giris HTML + Turkce karakterli Google Fonts (Montserrat/Inter/Anton/Oswald)
│   │   ├── public/
│   │   │   ├── manifest.webmanifest              # [FAZ 7] PWA kurulum manifesti (ikonlar, standalone display)
│   │   │   └── wasm/                             # [FAZ 1/5] canvaskit.wasm (0.42.0) ve vtracer_bg.wasm statik ikili dosyalari
│   │   └── src/
│   │       ├── main.tsx                          # [FAZ 0 - MEVCUT] React kok mount + Global ErrorBoundary
│   │       ├── App.tsx                           # [FAZ 0 - MEVCUT -> FAZ 1] Photoshop + OtoEdit ana studyo iskeleti ve kisayol yonlendirici
│   │       ├── config/env.ts                     # [FAZ 0 - MEVCUT] API/WS ortam yapilandirmasi (hardcoded yol yok)
│   │       ├── engine/
│   │       │   ├── canvaskit/
│   │       │   │   ├── SkiaRenderer.ts           # [FAZ 1] CanvasKitInit, katman yigini cizimi, 27 blend mode, LayerStyle, offscreen renderSnapshot()
│   │       │   │   ├── VectorPathEngine.ts       # [FAZ 1] Bezier ekle/tasi/buk, Skia PathOp Boolean (unite/subtract/intersect/exclude), SVG path parser
│   │       │   │   ├── TextWarpEngine.ts         # [FAZ 1] SkParagraph Turkce metin sekillendirme, Path-on-Text ve serbest kenar warp deformasyonu
│   │       │   │   └── LiveRelightShader.ts      # [FAZ 3] SkSL RuntimeEffect ile 0 ms canli renk sicakligi + yonlu Rim Light shader
│   │       │   ├── commands/
│   │       │   │   ├── CommandRegistry.ts        # [FAZ 1] Tum CommandSpec tanimlarinin merkezi kayit defteri (UI + AI ortak kullanir)
│   │       │   │   ├── CommandBus.ts             # [FAZ 1] Komut dogrulama, Immer immutable state guncelleme, Undo/Redo yigini, backend audit log bildirimi
│   │       │   │   ├── GhostPreviewManager.ts    # [FAZ 2] AI pending yamalarini orijinal sahneyi bozmadan hayalet katmanda onizler/uygular/reddeder
│   │       │   │   └── handlers/
│   │       │   │       ├── layerCommands.ts      # [FAZ 1] layer.create, layer.update, layer.delete, layer.reorder, layer.set_style
│   │       │   │       ├── vectorCommands.ts     # [FAZ 1/5] path.create_bezier, path.bend_segment, path.boolean_op + DOMPurify SVG import
│   │       │   │       ├── textCommands.ts       # [FAZ 1] text.create, text.warp_edge
│   │       │   │       └── colorPaletteCommands.ts # [FAZ 5] color.apply_60_30_10 ve renk harmonisi uygulama
│   │       │   ├── io/
│   │       │   │   ├── OresimSerializer.ts       # [FAZ 4] Kayipsiz .oresim proje paketi kaydet/ac + asset hash dogrulama
│   │       │   │   ├── PsdBridge.ts              # [FAZ 4] ag-psd 34.2 ile katman/grup/maske/metin/blend/LayerStyle .PSD okuma & yazma
│   │       │   │   └── ExportPipeline.ts         # [FAZ 4] PNG, <2MB binary-search JPG, WebP, SVG, PDF ve katmanlari ayri PNG indirme
│   │       │   └── tools/
│   │       │       ├── ToolManager.ts            # [FAZ 1] Photoshop arac state makinesi (V,M,W,P,A,B,K,E,T,U,Q,C,I)
│   │       │       ├── PointerController.ts      # [FAZ 1] Pointer Events ile fare/dokunmatik/kalem ortak koordinat & basinc isleyici
│   │       │       ├── ColorSketchTool.ts        # [FAZ 3] K Araci — Kirmizi/Yesil/Mavi renk kodlu eskiz fircasi & etiket esleme
│   │       │       └── RegionAskTool.ts          # [FAZ 2] Q Araci — Secili bolge kirpimi + global tuval + Scene JSON paketi hazirlayici
│   │       ├── workers/
│   │       │   ├── aiCutout.worker.ts            # [FAZ 2] @huggingface/transformers 4.3 WebGPU/WASM RMBG-1.4 dekupe (1536px RAM koruma tavani)
│   │       │   └── vtracer.worker.ts             # [FAZ 5] VTracer WASM ile piksel->temiz SVG vektorlestirme iscisi
│   │       ├── store/
│   │       │   ├── useStudioStore.ts             # [FAZ 1] Zustand + Immer aktif belge, secili katman, arac, mod, zoom/pan ve Undo/Redo deposu
│   │       │   └── useAgentStore.ts              # [FAZ 2] AI Yonetmen sohbet gecmisi, WS adim ilerlemesi, aktif Proxy model secimi
│   │       ├── services/
│   │       │   ├── apiClient.ts                  # [FAZ 1] X-Correlation-ID enjekte eden REST istemcisi
│   │       │   ├── wsClient.ts                   # [FAZ 2] WebSocket canli ajan adimi ve snapshot dongu koprusu
│   │       │   └── clientTelemetry.ts            # [FAZ 1] window.onerror / unhandledrejection -> POST /api/logs/client-error raporlayici
│   │       └── components/
│   │           ├── layout/
│   │           │   ├── TopHeaderBar.tsx          # [FAZ 1] Ust menu (Dosya..AI), Mod Haplari, Proxy Model secici, Teshis butonu, Disa Aktar
│   │           │   ├── LeftToolStrip.tsx         # [FAZ 1] En sol dikey Photoshop arac seridi (V..I)
│   │           │   ├── CanvasViewport.tsx        # [FAZ 1] Orta 60 FPS Skia <canvas>, cetvel, snap guides, zoom/pan ve durum cubugu
│   │           │   └── MobileResponsiveDrawer.tsx# [FAZ 7] <768px ekranlarda alt yapiskan AI bari & katman cekmecesi
│   │           ├── panels/
│   │           │   ├── LeftDirectorPanel.tsx     # [FAZ 2/3] AI Yonetmen | Renk Eskiz | Mod Asistani sekmeli sol panel
│   │           │   ├── RightPropertiesPanel.tsx  # [FAZ 1/3] Ozellikler | Isik Uyumu | Teori paneli
│   │           │   ├── RightLayersPanel.tsx      # [FAZ 1] Photoshop Katmanlar paneli (goz, kilit, maske, z-index, semantik etiket)
│   │           │   └── DevDiagnosticsModal.tsx   # [FAZ 1] Canli PostgreSQL 5'li log / trace / error goruntuleyici modal
│   │           └── modes/
│   │               ├── ThumbnailModePanel.tsx    # [FAZ 4] Video Kapak: 8 katmanli sablonlar, kisi dekupe, isik uyumu, <2MB cikti
│   │               ├── CharacterModePanel.tsx    # [FAZ 6] Karakter: Kirmizi/Yesil poz rehberi, ayri kilic katmani, "Eline Oturt"
│   │               ├── LogoStudioPanel.tsx       # [FAZ 5] Logo: Etiketli teori kartlari (60-30-10/Gestalt) & stil kombinleyici
│   │               └── LayerDecomposeModal.tsx   # [FAZ 3] Extract-Erase-Complete akilli katman ayirma sihirbazi
│   │       └── tests/                            # [FAZ 0 - MEVCUT -> FAZ 7] Vitest birim & UI testleri
│   │
│   ├── desktop/                                  # [MASAUSTU & MOBIL KABUK — Tauri 2.13.0]
│   │   └── src-tauri/
│   │       ├── Cargo.toml                        # [FAZ 7] Rust 1.100 + Tauri 2.13 bagimliliklari
│   │       ├── tauri.conf.json                   # [FAZ 7] Win/Mac/Linux/Android/iOS build & CSP ayarlari
│   │       └── src/main.rs                       # [FAZ 7] Python FastAPI sidecar baslatici & yerel dosya I/O komutlari
│   │
│   └── api/                                      # [HAFIF ORKESTRATOR BACKEND — FastAPI 0.165 + Python 3.12]
│       ├── requirements.txt                      # [FAZ 0 - MEVCUT] Tum Python bagimliliklari
│       ├── alembic.ini                           # [FAZ 0 - MEVCUT] Alembic yapilandirmasi
│       ├── alembic/
│       │   ├── env.py                            # [FAZ 0 - MEVCUT] Async PostgreSQL/SQLite migration runner
│       │   └── versions/0001_initial_schema.py   # [FAZ 0 - MEVCUT] 9 tablolu ilk sema gocu
│       ├── main.py                               # [FAZ 0 - MEVCUT] CORS, Correlation-ID middleware, global hata yakalayici
│       ├── config.py                             # [FAZ 0 - MEVCUT] 3 Vitesli Proxy model rolleri (FAST/LIGHT/SMART/EXPERT/SEARCH/IMAGE)
│       ├── core/
│       │   ├── exceptions.py                     # [FAZ 0 - MEVCUT] Domain hata siniflari
│       │   ├── security.py                       # [FAZ 0 - MEVCUT] redact_secrets, base64 ozetleme, Path Traversal engeli, MIME kontrolu
│       │   └── observability.py                  # [FAZ 0 - MEVCUT] correlation_id_ctx + @trace_call dekoratoru
│       ├── db/
│       │   ├── engine.py                         # [FAZ 0 - MEVCUT] PostgreSQL 16 (asyncpg) + opsiyonel SQLite WAL motoru
│       │   ├── models.py                         # [FAZ 0 - MEVCUT] 9 ORM tablosu (JSONB + 5'li log)
│       │   └── log_repository.py                 # [FAZ 0 - MEVCUT] Izole oturumlu async log yazici & okuyucu
│       ├── infra/
│       │   ├── storage.py                        # [FAZ 0 - MEVCUT] AssetStorage ABC + LocalDiskStorage (-> S3MinioStorage)
│       │   ├── cache.py                          # [FAZ 0 - MEVCUT] CacheProvider ABC + InMemoryLRUCache (-> RedisCache)
│       │   └── queue.py                          # [FAZ 0 - MEVCUT] JobQueue ABC + InProcessAsyncQueue (-> RedisQueue)
│       ├── providers/
│       │   ├── base.py                           # [FAZ 0 - MEVCUT] LLMProvider & ImageProvider ABC'leri
│       │   ├── antigravity_proxy.py              # [FAZ 0 - MEVCUT] Semaphore(2), retry, list_models(), chat_completions(), generate_image()
│       │   └── cloud_optional.py                 # [FAZ 3+] Opsiyonel Runware/fal.ai adaptoru (varsayilan kapali)
│       ├── vision/
│       │   ├── alpha_refine.py                   # [FAZ 2] Kenar renk arindirma (_decontaminate_and_refine_alpha) + yumusatma
│       │   ├── deterministic_fill.py             # [FAZ 3] Karmasiklik skoru + 0 ms OpenCV Telea/NS & Gradient bosluk doldurma
│       │   ├── deterministic_relight.py          # [FAZ 3] CIE-LAB renk sicakligi eslestirme + yonlu Rim Light + zemin golgesi
│       │   ├── crop_stitch.py                    # [FAZ 3/6] 1.6x baglam kirpimi + feathered alpha stitch + ust parmak maskesi
│       │   ├── color_sketch_parser.py            # [FAZ 3] Kirmizi/Yesil/Mavi eskizden renk maskeleri & bounding-box cikarici
│       │   └── layer_decomposer.py               # [FAZ 3] Extract-Erase-Complete orkestratoru
│       ├── agent/
│       │   ├── mcp_tools.py                      # [FAZ 2] CommandSpec <-> MCP 2.3 Tool sema donusturucu
│       │   ├── orchestrator.py                   # [FAZ 2] Observe->Plan->Command->Verify dongusu (3 vitesli FAST/SMART/EXPERT secimi)
│       │   ├── visual_qa.py                      # [FAZ 2] Q araci analizcisi (global + kirpim + Scene JSON -> oneriler + komutlar)
│       │   └── design_theory.py                  # [FAZ 5] Logo Teori Bilgi Tabani (60-30-10, harmoniler, Gestalt, ornek kartlar)
│       ├── routers/
│       │   ├── health_router.py                  # [FAZ 0 - MEVCUT] /api/health & /api/models (Proxy model kesfi)
│       │   ├── logs_router.py                    # [FAZ 0 - MEVCUT] /api/logs/client-error & /api/logs/recent
│       │   ├── project_router.py                 # [FAZ 1/4] Proje CRUD, snapshot, varlik yukleme/indirme
│       │   ├── agent_router.py                   # [FAZ 2] /api/agent/chat, /api/agent/qa, /ws/session/{id}
│       │   └── vision_router.py                  # [FAZ 3/6] Eskizden katman, AI relight, 1.6x inpaint, katman ayirma
│       └── tests/                                # [FAZ 0 - MEVCUT -> FAZ 7] pytest birim & entegrasyon testleri
└── tests/e2e/                                    # [FAZ 7] Playwright 1.65 uctan uca tarayici testleri
```

---

### 3.3. Teknoloji-Dosya Eşleme Matrisi

| Teknoloji / Paket | Doğrudan Kullanan Dosyalar |
| :--- | :--- |
| **`canvaskit-wasm` `0.42.0`** | `SkiaRenderer.ts`, `VectorPathEngine.ts`, `TextWarpEngine.ts`, `LiveRelightShader.ts` |
| **`ag-psd` `34.2.4`** | `PsdBridge.ts`, `ExportPipeline.ts` |
| **`dompurify` `3.5.1`** | `vectorCommands.ts`, `LogoStudioPanel.tsx` |
| **`zustand` `5.1` + `immer` `11.2`** | `useStudioStore.ts`, `useAgentStore.ts`, `CommandBus.ts`, `GhostPreviewManager.ts` |
| **`@huggingface/transformers` `4.3.2`** | `aiCutout.worker.ts` |
| **`VTracer` (WASM)** | `vtracer.worker.ts`, `LogoStudioPanel.tsx` |
| **`fastapi` `0.165` + `mcp` `2.3`** | `main.py`, `routers/*.py`, `agent/mcp_tools.py`, `agent/orchestrator.py` |
| **`sqlalchemy` `2.1` + `asyncpg` + `alembic`** | `db/engine.py`, `db/models.py`, `db/log_repository.py`, `alembic/*` |
| **`opencv` `5.1` + `numpy` `2.5` + `pillow` `13.0`** | `alpha_refine.py`, `deterministic_fill.py`, `deterministic_relight.py`, `crop_stitch.py`, `color_sketch_parser.py` |
| **`Antigravity Proxy (8045)` + `httpx` `0.29`** | `antigravity_proxy.py`, `orchestrator.py`, `visual_qa.py`, `layer_decomposer.py` |

---

### 3.4. Çekirdek Veri Sözleşmeleri, REST API & WebSocket Protokolü

#### 3.4.1. Ortak `SceneDocument` ve `CommandPayload` Sözleşmesi
Tüm editör araçları, `.oresim` kaydı ve AI Yönetmen aynı TypeScript / Pydantic sözleşmesiyle konuşur:

```ts
// packages/shared-schema/src/scene.types.ts (özet)
interface LayerNode {
  id: string;
  name: string;
  type: 'raster' | 'vector' | 'text' | 'shape' | 'sketch_guide' | 'adjustment' | 'mask';
  semanticRole?: string; // orn: "sword", "character_hand", "headline_accent", "background"
  visible: boolean;
  locked: boolean;
  opacity: number;       // 0.0 .. 1.0
  blendMode: BlendMode;  // 27 Photoshop blend mode
  transform: { x: number; y: number; scaleX: number; scaleY: number; rotationDeg: number; skewXDeg?: number };
  styles?: { stroke?: { color: string; width: number }; dropShadow?: {...}; outerGlow?: {...}; blurPx?: number };
  maskLayerId?: string;
  data?: Record<string, unknown>; // assetKey | svgPath | bezierPoints | textWarpParams
}
```

#### 3.4.2. REST API Uç Nokta Kataloğu (`FastAPI` — `127.0.0.1:8010`)

| Metot & Yol | Faz | İstek Yükü (`Request`) | Yanıt Yükü (`Response`) |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | `0` | — | `{status, database, dbConnected, proxyReachable}` |
| `GET /api/models` | `0/2` | — | `{proxyReachable, roles: {fast, light, smart, expert, search, image}, availableModels[]}` |
| `POST /api/logs/client-error` | `0` | `{error_type, message, stack_trace, context_vars}` | `{id, correlationId, status: "recorded"}` |
| `GET /api/logs/recent?limit=25` | `0` | — | `{systemLogs[], functionTraces[], errorLogs[]}` |
| `POST /api/projects` | `1` | `{name, mode, width, height, scene_json}` | `{id, name, version, updated_at}` |
| `GET/PUT /api/projects/{id}` | `1` | `{scene_json, createSnapshotLabel?}` | `{id, scene_json, snapshots[]}` |
| `POST /api/projects/{id}/assets` | `1` | `multipart/form-data` (`file`) | `{assetId, storageKey, sha256, mimeType, sizeBytes}` |
| `POST /api/agent/chat` | `2` | `{projectId, message, snapshotBase64?, modelOverrides?}` | `{reply, ghostPatch?, executedVerification}` |
| `POST /api/agent/qa` | `2` | `{projectId, question, globalPngB64, cropPngB64, regionLayersJson}` | `{answer, suggestedPatch?: GhostPatch}` |
| `POST /api/vision/sketch-to-layers` | `3` | `{projectId, sketchPngB64, backgroundKey, legend[]}` | `{layers: [{color, label, assetKey, relightedKey}]}` |
| `POST /api/vision/relight` | `3` | `{projectId, foregroundKey, backgroundKey, mode: "live"\|"ai"}` | `{relightedAssetKey, rimColorHex, shadowLayer}` |
| `POST /api/vision/decompose` | `3` | `{projectId, flatImageKey, selectedItems[]}` | `{layers: [{type, assetKey\|textData, fillMethod: "opencv"\|"ai_1_6x"}]}` |
| `POST /api/vision/crop-stitch` | `6` | `{projectId, targetLayerId, propLayerId, cropBox, prompt}` | `{patchedLayerKey, upperMaskKey}` |
| `GET /api/design-theory/catalog` | `5` | `?topic=...` | `{rules[], sampleCards[]}` |

#### 3.4.3. WebSocket Protokolü (`/ws/session/{project_id}`)

| Yön | Olay Tipi (`type`) | Yük (`payload`) |
| :--- | :--- | :--- |
| `Server -> Client` | `step_progress` | `{correlationId, stage, percent, modelUsed, detail}` |
| `Server -> Client` | `ghost_patch` | `{patchId, summary, rationale, commands: CommandPayload[]}` |
| `Server -> Client` | `request_snapshot` | `{patchId, maxSidePx: 1024}` *(Ajan görsel doğrulama ister)* |
| `Client -> Server` | `snapshot_response` | `{patchId, pngBase64}` |
| `Server -> Client` | `verification_result` | `{patchId, approvedByVlm: boolean, critique}` |

---

### 3.5. PostgreSQL 16 (`JSONB/MVCC`) Veritabanı & 5'li Gözlemlenebilirlik Şeması

Veritabanı motoru `PostgreSQL 16` (`asyncpg 0.32` havuzu, `pool_size=10, max_overflow=20`, `Alembic 1.20` göçleri) üzerinde **9 tablo** ile çalışır. Çevrimdışı tek-tıkla `Tauri` masaüstü paketi için `SQLAlchemy`'nin `JSONVariant` (`JSON().with_variant(JSONB(), "postgresql")`) tipi sayesinde aynı modeller sıfır değişiklikle `SQLite WAL` (`busy_timeout=5000`) üzerinde de çalışır.

| Tablo Grubu | Tablo Adı | Kritik Sütunlar & İndeksler |
| :--- | :--- | :--- |
| **Çekirdek Veri** | `projects` | `id (PK)`, `name`, `mode`, `width`, `height`, `scene_json (JSONB)`, `created_at`, `updated_at` |
| **Kurtarma Noktası** | `project_snapshots` | `id`, `project_id (FK CASCADE, idx)`, `version`, `label`, `scene_json (JSONB)`, `created_at` |
| **Medya & Sohbet** | `assets`, `chat_messages` | `storage_key`, `mime_type`, `sha256 (idx)`, `size_bytes`; `role`, `content`, `ghost_patch_json (JSONB)`, `status` |
| **Log 1: Sistem** | `system_logs` | `correlation_id`, `timestamp_utc` (`ix_system_logs_corr_ts`), `level`, `source`, `event_code`, `message`, `extra_json` |
| **Log 2: Fonksiyon İz** | `function_trace_logs` | `correlation_id`, `function_name` (`ix_fn_trace_corr_fn`), `module`, `masked_args_json`, `local_vars_snapshot_json`, `return_summary`, `duration_ms`, `status` |
| **Log 3: Komut Denetimi** | `command_audit_logs` | `project_id`, `correlation_id (idx)`, `actor (user\|ai_agent)`, `command_id (idx)`, `params_json`, `scene_hash_before`, `scene_hash_after`, `duration_ms` |
| **Log 4: AI & Proxy** | `ai_request_logs` | `correlation_id (idx)`, `provider`, `model_name`, `task_type`, `prompt_summary`, `latency_ms`, `http_status`, `retry_count`, `success` |
| **Log 5: Hata & Kurtarma** | `error_logs` | `correlation_id (idx)`, `source`, `error_type`, `message`, `stack_trace`, `context_vars_json`, `recovery_action`, `resolved` |

**Zorunlu Loglama Kuralları:**
1. Her log `redact_secrets()` (`sk-...`, `Bearer ...`, `key=...`) ve `summarize_large_values()` (base64/byte verisini `<bytes len=N sha256=...>` özetine çevirir) süzgecinden geçer.
2. `LogRepository` ana işlem `Session`'ından bağımsız yeni oturum açıp commit eder; böylece işlem `ROLLBACK` olsa bile hata kaydı silinmez.

---

### 3.6. Güvenlik Sertleştirme Kontrol Listesi

- **Gizli Anahtar İzolasyonu:** `ANTIGRAVITY_PROXY_KEY` yalnızca backend `.env` dosyasında tutulur; frontend koduna veya Vite `VITE_*` değişkenlerine asla konmaz.
- **SVG XSS Koruması:** Dışarıdan veya AI'dan gelen tüm SVG metinleri tuvale/DOM'a eklenmeden `DOMPurify 3.5.1` ile temizlenir (`script`, `foreignObject`, `on*` olayları ve harici URL'ler reddedilir).
- **Dosya & Yol Koruması:** `validate_safe_path()` mutlak yol, `:`, `..` kaçışlarını `StorageSecurityError (403)` ile reddeder; `validate_image_mime()` yalnızca `png/jpeg/webp/svg+xml` kabul eder; maksimum yükleme `25 MB` ile sınırlıdır.
- **Sıkı CORS & Başlıklar:** Yalnızca `CORS_ORIGINS` listesi (`127.0.0.1:5175`) yetkilidir.

---

### 3.7. `4 GB VRAM / 16 GB RAM` Bellek Bütçesi ve Çökme Önleme Stratejileri

| Alt Sistem | Bütçe Tavanı (RAM / VRAM) | Çökme Önleme Mekanizması |
| :--- | :--- | :--- |
| **`postgres:16-alpine` (Docker)** | `~100–150 MB RAM` | Tek konteyner; `shared_buffers` varsayılanı hafif tutulur, Redis/MinIO varsayılan kapalı. |
| **`FastAPI + OpenCV` Backend** | `~80–180 MB RAM` | Yalnızca deterministik OpenCV/NumPy çalışır; ağır PyTorch/CUDA modeli asla belleğe yüklenmez. |
| **`CanvasKit` Skia Tuval** | `< 350 MB GPU/VRAM` | Görünür katman doku önbelleği + `webglcontextlost` olayında `SceneDocument` JSON'dan sıfır kayıplı yeniden çizim. |
| **`aiCutout.worker.ts` (WebGPU)** | `< 900 MB RAM/VRAM` | İnferans öncesi girdi en fazla `1536px` kenara indirgenir; çıkan maske tam boyutlu orijinal katmana uygulanır; mobilde düşük RAM tespitinde backend OpenCV fallback devreye girer. |
| **Antigravity Proxy Çağrıları** | `Async Semaphore(2)` | Yerel `8045` Proxy'yi kilitlememek için eşzamanlı istek sınırı `2`, `timeout=45s`, üstel `backoff` retry ve işlem öncesi otomatik `project_snapshots` yedeği. |

---

## BÖLÜM 4: SOLID, Güvenli Kod Kuralları, Geliştirme Sub-Ajan Model Politikası ve Devir Teslim Anayasası

> [!CAUTION]
> Bu bölümdeki her kural **zorunlu mühendislik sözleşmesidir**. Ana ajan ve alt ajanlar bu kurallardan herhangi birini ihlal ederek sonraki adıma veya faza geçemez.

### 4.1. SOLID & Temiz Kod Prensipleri (Proje İçi Somut Uygulama)

1. **Tek Sorumluluk (`SRP`):** `SkiaRenderer.ts` yalnızca tuvale çizer, `CommandBus.ts` yalnızca komutları çalıştırıp tarihçeyi tutar, `antigravity_proxy.py` yalnızca HTTP Proxy konuşur, `LogRepository` yalnızca log yazar. Her modül mümkünse `<= 300` satırda tutulur; büyüyen mantık yardımcı sınıflara bölünür.
2. **Açık/Kapalı (`OCP`):** Yeni bir editör komutu eklemek için `CommandBus.ts` değiştirilmez; `handlers/` altında yeni bir handler yazılıp `CommandRegistry`'ye kaydedilir. Yeni bir çalışma modu (`Video Kapak`, `Karakter`, `Logo`) mevcut tuval çekirdeğine dokunmadan kendi panelini bağlar.
3. **Liskov Yerine Geçebilirlik (`LSP`) & Arayüz Ayrımı (`ISP`):** `LLMProvider` (sohbet/VLM/MCP) ile `ImageProvider` (görsel üretim/relight/inpaint) ayrı arayüzlerdir. `AntigravityProxyClient` ile opsiyonel `CloudOptionalProvider` aynı sözleşmeyle yer değiştirebilir.
4. **Bağımlılıkların Tersine Çevrilmesi (`DIP`):** `orchestrator.py`, `visual_qa.py` ve `layer_decomposer.py` asla doğrudan `httpx` ile Proxy URL'sine bağlanmaz; `providers/base.py` soyutlamasına bağımlıdır. İş mantığı da doğrudan yerel diske değil `infra/storage.py` (`AssetStorage`), `infra/cache.py` (`CacheProvider`) ve `infra/queue.py` (`JobQueue`) arayüzlerine bağımlıdır — böylece tek `.env` değişikliğiyle SaaS (`Redis + MinIO/S3`) ölçeğine geçilir ve unit testler `%100` mocklanabilir.
5. **Sıfır Tekrar (`DRY`) & Sığ Akış:** Tekrarlayan doğrulama/maskeleme/kırpma mantıkları ortak yardımcı fonksiyonlara alınır; derin iç içe bloklar yerine erken dönüş (`early return`) kullanılır; mevcut yorum/docstring'ler korunur ve her yeni sınıf/fonksiyon kısa Türkçe docstring ile belgelenir.

---

### 4.2. Güvenli ve Taşınabilir Kodlama Kuralları

- **Mutlak Sürücü Yolu Yasağı:** Hiçbir kaynak kodda, testte veya `DURUM_VE_DEVIR.md` dosyasında `D:\...` veya `C:\Users\...` gibi makineye özel mutlak yol bulunmaz; daima depo köküne göre göreceli yollar (örn. `apps/api/alembic.ini`, `./data`) kullanılır.
- **Sırların İzolasyonu & Maskeleme:** API anahtarları (`sk-...`, `Bearer ...`) ne istemciye gönderilir ne de DB/konsol loglarına ham düşer; `redact_secrets()` ve `summarize_large_values()` her sınırda çalışır.
- **Dış Girdi & XSS Kalkanı:** REST/WS girdileri `Pydantic 2.14` ile doğrulanır; tüm SVG metinleri `DOMPurify 3.5.1` ile temizlenir; dosya yolları `validate_safe_path()` ile denetlenir.
- **Sessiz Hata Yasağı:** `except Exception: pass` veya boş `catch {}` yasaktır; hatalar izole oturumda `error_logs` tablosuna yazılır ve kullanıcıya kurtarma mesajı gösterilir.

---

### 4.3. Yapay Zeka Geliştirme Anayasası (Zorunlu Çalışma Protokolü)

#### Kural 1 — Parça Parça Yazım (Tekte Dev Dosya Yazma Yasağı)
- Büyük dosyalar veya dokümanlar asla tek dev `write_file` çağrısıyla yazılmaz; her parça modüler dilimler halinde (`write_file` -> `Append` / hedefli `edit_file`) oluşturularak yazma aracının çökmesi veya kesilmesi engellenir.

#### Kural 2 — Şeffaf Adım Adım Kullanıcı Bildirimi
- Her araç çağrısı veya faz adımı öncesinde kullanıcıya **hangi dosyaya neden dokunulduğu ve ne yapılacağı** 1–2 cümle Türkçe ile açıkça bildirilir.

#### Kural 3 — Test-Kapılı İlerleme (`Test-Driven Gate`)
- Her yeni modülden sonra mutlaka birim/entegrasyon testi yazılır ve çalıştırılır:
  - Backend: `apps/api/.venv/Scripts/ruff.exe check apps/api` + `pytest.exe -v`
  - Frontend: `npm run typecheck` + `npm test` (`vitest`)
  - E2E (Faz 7 / kritik akışlar): `npx playwright test`
- Başarısız veya atlanmış (`skipped`) tek bir test varken sonraki aşamaya geçilmez.

#### Kural 4 — Zorunlu 5'li PostgreSQL Loglama & Teşhis Disiplini
- Yazılan her API uç noktası, `@trace_call` dekoratörü üzerinden `function_trace_logs` ve `error_logs`'a, her editör komutu `command_audit_logs`'a, her Proxy çağrısı `ai_request_logs`'a ve her frontend JS/WASM hatası `clientTelemetry.ts` ile `error_logs`'a kaydedilir.

#### Kural 5 — Geliştirme Sub-Ajan Model Politikası, İzole Branch & Merge Protokolü

> [!IMPORTANT]
> **Geliştirme Modelleri ile Uygulama İçi Proxy Modelleri Karıştırılmamalıdır:**
> - **Uygulama içi (`apps/api`):** Bölüm 2.4'teki 3 Vitesli yapıya göre ~%85 işler `gemini-3.8-flash-tiered` (hızlı), karmaşık eleştiriler `gemini-4-neon-medium`, yalnızca Logo SVG/özel derin mod `gemini-4-hydrogen-tiered-high` ve görsel işler `gemini-3.1-flash-image` ile çözülür (`Carbon` otomatik akışta kapalıdır).
> - **Geliştirme sırasında (`invoke_subagent`):** Kod yazan, test yazan, mimari kuran veya birleştirme (`merge`) yapan **HİÇBİR geliştirme alt ajanında `flash` veya `flash_lite` kullanılmaz!** Tüm geliştirme işleri yalnızca **`inherit`** *(kullanıcının o an seçtiği güçlü Hydrogen / Carbon / Neon modeli)* veya **`pro`** *(en yüksek akıl yürütme seviyesi)* ile yürütülür.

| Geliştirme İş Tipi | Zorunlu Sub-Ajan Modeli | Çalışma Alanı (`Workspace`) | Açıklama |
| :--- | :--- | :--- | :--- |
| **Çekirdek Motor, Geometri/Shader, AI Orchestrator, İnpaint/Relight, Merge Gate** | **`pro`** *(veya kullanıcı üst model seçtiyse **`inherit`**)* | `"branch"` *(İzole dal)* | Yüksek matematik/mimari doğruluk gerektiren kritik işler ve çakışma çözümü. |
| **UI Bileşenleri, CRUD Router'lar, Handler'lar, Birim Testler** | **`inherit`** *(Hydrogen / Carbon / Neon)* | `"branch"` *(İzole dal)* | Kullanıcının seçtiği ana güçlü modelle kaliteli ve tutarlı kod üretimi. |
| **Canlı Tarayıcı Görsel Kontrolü (`browser` alt ajanı)** | **`flash`** *(Yalnızca `browser` ajanının araç varsayılanı)* | `"inherit"` | Salt-okunur canlı UI doğrulaması / repo araştırması (kod yazmaz). |

**Paralel Sub-Ajan Çalışma Sırası:**
1. Her alt ajan **kendi izole branch'inde** ve açıkça belirlenmiş **dosya sınırları** içinde çalışır (iki ajan asla aynı dosyaya yazmaz).
2. Ortak şema/API değişikliği gerekirse ajanlar **`send_message`** ile haberleşerek `@otoresim/shared-schema` sözleşmesini korur.
3. Alt ajanlar kendi branch'lerinde kendi testlerini geçirip bitirdikten sonra, ana ajan **ayrı bir Birleştirme Aşamasında (`Merge Gate`, `pro` / `inherit`)** dalları sırayla birleştirir ve **tüm sistem testlerini birlikte** yeniden doğrular.

#### Kural 6 — Her Faz Sonunda `DURUM_VE_DEVIR.md` + Test Raporu + Git Commit & Push
1. `docs/test-raporlari/fazX-raporu.md` dosyasına gerçek komut çıktıları ve test sayıları yazılır.
2. Kök dizindeki [`DURUM_VE_DEVIR.md`](../DURUM_VE_DEVIR.md) dosyası (`d:\oyun\DURUM_VE_DEVIR.md` standardında) yeni `Devir #` numarası, ISO-8601 tarihi, tamamlanan dosyalar/fonksiyonlar, test skorları ve sıradaki ilk işle güncellenir.
3. `.gitignore` doğrulamasının ardından temiz `git add` -> `git commit` -> **`git push origin main`** yapılır.

---

## BÖLÜM 5: Adım Adım Geliştirme Planı (`Faz 0` .. `Faz 7`) ve Ana Test Matrisi (`T01..T32`)

| Faz | Odak | Dönüm Noktası / Çıktı | Durum |
| :--- | :--- | :--- | :--- |
| **Faz 0** | Monorepo, Docker `PostgreSQL 16`, Alembic, Soyut `infra/*`, 5'li Loglama, Proxy İstemci | İzole temel & test kapısı (`pytest 9/9`, `vitest 4/4`) | **✅ TAMAMLANDI (`d104cad`)** |
| **Faz 1** | `CanvasKit 0.42` Skia Tuval, Bezier/Boolean, Eğri Metin, `CommandBus`, Photoshop UI | 60 FPS çok katmanlı deterministik editör + `project_router` | `Sıradaki İlk İş` |
| **Faz 2** | **İlk Uçtan Uca Canlı Akış:** `FAST/SMART` Proxy, `MCP 2.3`, `GhostPreview`, `RMBG` Dekupe, `Q` Q&A | **Görsel ver -> AI okusun -> Komutla editlesin -> Katmanlı göster** | `Planlı` |
| **Faz 3** | Renk Kodlu Eskiz (`K`), 2 Kademeli Işık Uyumu (`SkSL/CIE-LAB` + `Nano Banana 2`), `Extract–Erase–Complete` | Kırmızı/yeşil eskizden katman üretimi + düz foto ayırıcı | `Planlı` |
| **Faz 4** | `.PSD` (`ag-psd 34.2`) Gidiş-Dönüş, `< 2 MB` Export & **Video Kapak Resmi Modu** | 8 katmanlı kapak stüdyosu + gerçek `.psd` aç/kaydet | `Planlı` |
| **Faz 5** | **Logo Stüdyosu Modu** (Tasarım Teorisi Bilgi Motoru + `VTracer` + Çok Katmanlı SVG) | Etiketli örnek kartlar, stil kombinleyici & eğilebilir SVG logo | `Planlı` |
| **Faz 6** | **Karakter Tasarımı Modu** (Poz Eskizi + Ayrı Kılıç + `1.6x` Kırp-Oturt El Maskesi) | Sıfır kaymalı parmak maskeli el-aksesuar oturtma | `Planlı` |
| **Faz 7** | `Tauri 2.13` (Win/Mac/Mobil), PWA & Sıfır Hosting Tünel, `Playwright` E2E | Tüm platform dağıtımları + `T01..T32` tam kalite kapısı | `Planlı` |

---

### FAZ 0 — Kurulum, Monorepo, Docker `PostgreSQL 16`, Soyut Altyapı & 5'li Loglama (`✅ TAMAMLANDI`)

- **Tamamlanan Çıktılar:**
  - `docker-compose.yml` (`otoresim-dev-postgres` @ `127.0.0.1:5439`), izole Python `3.12.16` `.venv`, `alembic` `0001_initial_schema` (9 tablo + `alembic_version`), `packages/shared-schema`, `apps/web` iskeleti, `infra/{storage,cache,queue}.py`, `AntigravityProxyClient`, `LogRepository`, `@trace_call`, `health_router` ve `logs_router`.
  - GitHub `origin` (`https://github.com/Muhammed-KRM/OtoResim.git`) bağlandı ve `main` (`d104cad`) push edildi.
  - Bu revizyonla `config.py` & `AntigravityProxyClient` kullanıcının `OtoEdit` tecrübesiyle uyumlu **3 Vitesli Hızlı/Ekonomik Proxy Yapısına** (`gemini-3.8-flash-tiered` / `gemini-4-neon-medium` / `gemini-4-hydrogen-tiered-high` + `gemini-3.1-flash-image`) ve canlı `/v1/models` keşfine güncellenir.

---

### FAZ 1 — Çekirdek Skia (`CanvasKit 0.42`) Tuvali, `CommandBus` & Photoshop/OtoEdit Stüdyo UI

* **Sub-Ajan & Model Ataması (İzole Branch + Merge Gate):**
  - `Branch 1 (feat/faz1-skia-engine)` — **Model: `pro`**: `SkiaRenderer.ts`, `VectorPathEngine.ts`, `TextWarpEngine.ts`.
  - `Branch 2 (feat/faz1-command-bus)` — **Model: `inherit`**: `CommandRegistry.ts`, `CommandBus.ts`, `handlers/{layer,vector,text}Commands.ts`, `useStudioStore.ts`.
  - `Branch 3 (feat/faz1-studio-ui-api)` — **Model: `inherit`**: `TopHeaderBar.tsx`, `LeftToolStrip.tsx`, `CanvasViewport.tsx`, `RightLayersPanel.tsx`, `RightPropertiesPanel.tsx`, `DevDiagnosticsModal.tsx`, `clientTelemetry.ts`, `apps/api/routers/project_router.py`.
  - **Merge Fazı (`pro`):** Tüm dallar birleştirilir, `PointerController.ts` bağlanır, `vitest + pytest` birlikte koşulur.

* **Alt Görevler ve Sınıf/Fonksiyon İmzaları:**
  1. **1.1. `SkiaRenderer.ts` (`canvaskit-wasm 0.42.0`):**
     ```ts
     export class SkiaRenderer {
       async init(canvasEl: HTMLCanvasElement, wasmBaseUrl: string): Promise<void>;
       renderScene(doc: SceneDocument, ghostPatch?: GhostPatch | null): void;
       renderSnapshot(doc: SceneDocument, maxSidePx?: number): Promise<Uint8Array>; // offscreen PNG
       mapBlendMode(mode: BlendMode): CanvasKit.BlendMode; // 27 Photoshop blend mode
       handleContextLost(onRestore: () => void): void; // webglcontextlost kurtarma
       dispose(): void;
     }
     ```
  2. **1.2. `VectorPathEngine.ts` & `TextWarpEngine.ts`:**
     ```ts
     export class VectorPathEngine {
       createFromBezierPoints(points: BezierPoint[], closed: boolean): CanvasKit.Path;
       bendSegment(points: BezierPoint[], index: number, dx: number, dy: number): BezierPoint[];
       booleanOp(pathA: CanvasKit.Path, pathB: CanvasKit.Path, op: 'unite'|'subtract'|'intersect'|'exclude'): string; // SVG d
       sanitizeAndParseSvg(rawSvg: string): string; // DOMPurify 3.5.1 + SVG path dogrulama
     }
     export class TextWarpEngine {
       layoutParagraph(text: string, style: TextLayerData, maxWidth: number): CanvasKit.Paragraph;
       buildWarpedTextPaths(text: string, curvePoints: BezierPoint[], warpStrength: number): CanvasKit.Path[];
     }
     ```
  3. **1.3. `CommandRegistry.ts`, `CommandBus.ts` & `useStudioStore.ts` (`Zustand 5.1 + Immer 11.2`):**
     - `CommandBus.execute(payload: CommandPayload): ExecutionResult` -> Sahne hash'i (`fnv1a`) hesaplar, `Immer` ile yeni `SceneDocument` üretir, `undoStack`'e atar ve asenkron olarak `/api/projects/{id}/audit` ucuna yazar.
     - `CommandBus.undo()` / `redo()` sınırsız deterministik geri alma sağlar.
  4. **1.4. `project_router.py` (`FastAPI` + `PostgreSQL 16`):**
     - `POST /api/projects`, `GET /api/projects/{id}`, `PUT /api/projects/{id}` (opsiyonel `project_snapshots` oluşturma), `POST /api/projects/{id}/assets` (`validate_image_mime` + `LocalDiskStorage`).
  5. **1.5. Photoshop + OtoEdit Arayüzü & `DevDiagnosticsModal.tsx`:**
     - `#111318` / `#181B22` paneller, `#2563EB` aksiyon butonları, `V..I` dikey araç çubuğu, sürükle-bırak katman `z-index` ve uygulama içi canlı `PostgreSQL 5'li Log` teşhis penceresi.

* **Faz 1 Çıkış Kapısı:** `T06..T10` testleri yeşil, `ruff` + `pytest` + `tsc` + `vitest` 0 hata -> `faz1-raporu.md` + `DURUM_VE_DEVIR.md` (`Devir #002`) + `git commit & push`.

---

### FAZ 2 — İlk Uçtan Uca Canlı AI Akışı: MCP Tool, `GhostPreview`, Ücretsiz Dekupe & Görsel Q&A (`Q`)

> [!IMPORTANT]
> **İlk Büyük Ürün Dönüm Noktası:** Bu faz tamamlandığında kullanıcı bir görsel/sayfa yükler; AI görseli ve katmanları okur, bölgesel soruları (`Q`) yanıtlar, **editörün kendi komutlarıyla** yazıyı/rengi/katmanı düzenler (`GhostPreview -> Uygula`) ve sonucu katmanlı olarak ekranda gösterir.

* **Sub-Ajan & Model Ataması:**
  - `Branch 1 (feat/faz2-ai-orchestrator)` — **Model: `pro`**: `mcp_tools.py`, `orchestrator.py`, `visual_qa.py`, `agent_router.py`, `alpha_refine.py`.
  - `Branch 2 (feat/faz2-webgpu-cutout)` — **Model: `inherit`**: `aiCutout.worker.ts` (`@huggingface/transformers 4.3` + `RMBG-1.4`), `GhostPreviewManager.ts`.
  - `Branch 3 (feat/faz2-director-ui)` — **Model: `inherit`**: `LeftDirectorPanel.tsx`, `RegionAskTool.ts`, `wsClient.ts`, `useAgentStore.ts`.
  - **Merge Fazı (`pro`):** WebSocket snapshot doğrulama döngüsü ve uçtan uca entegrasyon testi bağlanır.

* **Alt Görevler ve Sınıf/Fonksiyon İmzaları:**
  1. **2.1. İstemci İçi Ücretsiz Dekupe (`aiCutout.worker.ts`) & `alpha_refine.py`:**
     - `aiCutout.worker.ts`: `pipeline('image-segmentation', 'briaai/RMBG-1.4', { device: 'webgpu' })` (WebGPU yoksa WASM fallback). **1536px RAM Tavanı:** Giriş görseli `max(w, h) > 1536` ise oranlı küçültülerek maske çıkarılır, çıkan alfa maskesi orijinal yüksek çözünürlüklü katmana uygulanır.
     - `alpha_refine.py`: `decontaminate_and_refine_alpha(rgba: np.ndarray) -> np.ndarray` (`OtoEdit` tecrübesinden alınan kenar halo/renk kirlenmesi temizleyici).
  2. **2.2. MCP Tool Kayıt Defteri (`agent/mcp_tools.py` — `mcp 2.3.0`):**
     - `CommandSpec` tanımlarını OpenAI/Proxy `tools` JSON şemasına dönüştürür: `layer.create`, `layer.set_style`, `text.create`, `text.warp_edge`, `path.bend_segment`, `color.apply_60_30_10`.
  3. **2.3. AI Yönetmen Orkestratörü (`agent/orchestrator.py`):**
     ```python
     class DesignDirectorOrchestrator:
         @trace_call()
         async def run_turn(
             self,
             *,
             project_id: str,
             user_message: str,
             scene_json: dict[str, Any],
             snapshot_png: bytes,
             ws_send: Callable[[dict[str, Any]], Awaitable[None]],
         ) -> GhostPatchResult: ...
     ```
     - **3 Vitesli Rol Seçimi:** Önce `LIGHT` (`gemini-3.5-flash-lite`) ile niyet sınar -> rutin komutların ~%85'ini `FAST` (`gemini-3.8-flash-tiered`) ile 1–2 sn'de üretir; yalnızca 5+ katmanlı karmaşık kompozisyonlarda `SMART` (`gemini-4-neon-medium`) veya kullanıcı elle **"🧠 Derin Düşün"** açtığında `EXPERT` (`gemini-4-hydrogen-tiered-high`) devreye girer -> `GhostPatch` önizlemeye gider -> `renderSnapshot()` geri gelir -> `FAST` (`gemini-3.8-flash-tiered`) *"yazı taştı mı?"* diye hızlıca doğrular.
  4. **2.4. Görsel Q&A (`RegionAskTool.ts` + `agent/visual_qa.py`):**
     - Kullanıcı `Q` aracıyla tuvalde dikdörtgen seçtiğinde 3 veri paketlenir: `(1) globalPngB64 (max 1024px)`, `(2) cropPngB64 (seçili alan %100 çözünürlük)`, `(3) regionLayersJson`.
     - `VisualQAService.analyze_region(...)` hızlı sorularda `FAST` (`gemini-3.8-flash-tiered`), detaylı ışık/sanat eleştirisinde `SMART` (`gemini-4-neon-medium`) ile hem yanıt hem de istenirse **`Uygula`** butonuna basınca çalışacak `GhostPatch` üretir.

* **Faz 2 Çıkış Kapısı:** `T11..T15` testleri yeşil + canlı uçtan uca senaryo (görsel yükle -> `Q` ile sor -> AI komutla düzenle -> katmanlı görüntüle -> `command_audit_logs` doğrula) -> `faz2-raporu.md` + `DURUM_VE_DEVIR.md` (`Devir #003`) + `git commit & push`.

---

### FAZ 3 — Renk Kodlu Eskiz (`K`), 2 Kademeli Katmanlı Işık Uyumu & Akıllı Katman Ayırıcı (`Extract–Erase–Complete`)

* **Sub-Ajan & Model Ataması:**
  - `Branch 1 (feat/faz3-sketch-relight)` — **Model: `pro`**: `color_sketch_parser.py`, `deterministic_relight.py`, `LiveRelightShader.ts` (SkSL), 2-görselli AI relighting servisi.
  - `Branch 2 (feat/faz3-layer-decomposer)` — **Model: `pro`**: `deterministic_fill.py`, `layer_decomposer.py`, `crop_stitch.py`, `vision_router.py`.
  - `Branch 3 (feat/faz3-sketch-ui)` — **Model: `inherit`**: `ColorSketchTool.ts`, `LayerDecomposeModal.tsx`, `RightPropertiesPanel` ışık sekmesi.
  - **Merge Fazı (`pro`):** Tüm vision uç noktaları ve ön yüz dekupe/maske akışı birleştirilir.

* **Alt Görevler ve Algoritmik Detaylar:**
  1. **3.1. Renk Kodlu Eskiz Ayrıştırıcı (`vision/color_sketch_parser.py`):**
     - `extract_color_regions(sketch_rgba: np.ndarray, legend: list[LegendItem]) -> list[ExtractedRegion]`
     - HSV renk uzayında toleranslı kümeleme + morfolojik gürültü temizliği (`cv2.morphologyEx`) ile her rengin ikili maskesini (`mask`), sıkı sınır kutusunu (`bbox`) ve kapladığı alanı çıkarır.
     - Mavi ışık yönü çizgisi (`light_direction`) varsa vektör açısı (`light_angle_deg`) olarak hesaplanır; diğer her renk için `gemini-3.1-flash-image` ile düz beyaz/kontrast arka planda nesne üretilip `alpha_refine.py` ile bağımsız RGBA katman yapılır.
  2. **3.2. İki Kademeli Katmanlı Işık Uyumu:**
     - **Kademe 1 (`LiveRelightShader.ts` + `deterministic_relight.py`):** Arka planın hedef `bbox` bölgesinden medyan `CIE-LAB` (`L*, a*, b*`) sıcaklığı çıkarılır; SkSL shader veya OpenCV ile ön katmana renk sıcaklığı transferi + `light_angle_deg` yönünden `Rim Light` + altına `Multiply` temas gölgesi uygulanır (**0 ms, \$0**).
     - **Kademe 2 (AI Relighting — `gemini-3.1-flash-image`):** Arka plan + ön nesne birlikte Proxy'ye gider; dönen görselden nesnenin orijinal alfa maskesi (`alpha_channel`) ile yeniden kesim yapılır -> **fotogerçekçi ışıklandırılmış ama hâlâ ayrı taşınabilir şeffaf katman**.
  3. **3.3. Akıllı Katman Ayırıcı (`vision/layer_decomposer.py` & `deterministic_fill.py`):**
     - **Adım A (VLM Planlama — `FAST: gemini-3.8-flash-tiered`):** Fotoğraftaki nesneleri önden arkaya (`z-index`) listeler (`text`, `foreground_object`, `person`, `midground`, `background`).
     - **Adım B (Orijinal Piksel Kesimi):** Her nesne orijinal pikselinden kesilir (`%100` doku koruması); `text` adayları OCR/renk/font tahminiyle gerçek düzenlenebilir `TextLayer` olarak oluşturulur.
     - **Adım C (Karmaşıklık Skorlu Boşluk Tamamlama — `compute_hole_complexity(img, mask)`):**
       - Boşluk çevresindeki `24px` halkanın Laplacian kenar yoğunluğu (`edge_density`) ve HSV renk varyansı (`color_std`) hesaplanır:
       - `complexity_score < THRESHOLD` *(düz duvar, gökyüzü, gradyan)* -> **\$0 ve 0 ms** `cv2.inpaint(..., INPAINT_TELEA)` + yönlü gradyan harmanlama (`deterministic_fill.py`).
       - `complexity_score >= THRESHOLD` *(karmaşık masa/manzara veya örtülü uzuv)* -> Yalnızca **`1.6x` genişletilmiş kırpım** `gemini-3.1-flash-image` ile tamamlanıp `feathered alpha stitch` ile yerleştirilir.

* **Faz 3 Çıkış Kapısı:** `T16..T20` testleri yeşil -> `faz3-raporu.md` + `DURUM_VE_DEVIR.md` (`Devir #004`) + `git commit & push`.

---

### FAZ 4 — `.PSD` Köprüsü (`ag-psd 34.2`), Gelişmiş Dışa Aktarım & **Video Kapak Resmi Modu**

* **Sub-Ajan & Model Ataması:**
  - `Branch 1 (feat/faz4-psd-export)` — **Model: `pro`**: `OresimSerializer.ts`, `PsdBridge.ts` (`ag-psd 34.2.4`), `ExportPipeline.ts`.
  - `Branch 2 (feat/faz4-thumbnail-mode)` — **Model: `inherit`**: `ThumbnailModePanel.tsx`, 8 katmanlı şablon motoru ve `OtoEdit` referanslı şablon tanımları.
  - **Merge Fazı (`pro`):** `.psd` gidiş-dönüş ve `<2 MB` JPG test doğrulamaları.

* **Alt Görevler:**
  1. **4.1. `PsdBridge.ts` (`ag-psd 34.2.4` Çift Yönlü Eşleme):**
     - `exportToPsd(doc: SceneDocument): Uint8Array` & `importFromPsd(buffer: ArrayBuffer): SceneDocument`.
     - Katman hiyerarşisi (`children` grupları), `opacity`, `27 blend mode`, piksel kanvası, canlı `text` katmanları (metin + font boyutu + renk + eğim) ve `Layer Styles` (`dropShadow`, `stroke`) eşlenir.
  2. **4.2. `ExportPipeline.ts`:**
     - `exportYouTubeJpg(doc, maxBytes = 2_097_152)`: İkili arama (`binary search`, kalite `0.95 -> 0.55`) ile `1920x1080` kapağın **garantili `< 2 MB`** çıkmasını sağlar.
     - Ayrıca `PNG`, `WebP`, `SVG` (yalnızca vektör/metin katmanlarından), `PDF` ve toplu *"Her Katmanı Ayrı PNG İndir"* (`ZIP`/çoklu) destekler.
  3. **4.3. `ThumbnailModePanel.tsx` (8 Katmanlı Video Kapak Modu):**
     - Varsayılan **"Arayış İmza Formatı" (8 Katman)**: `ai_background` (blur `0–30px` + karartma/vinyet), `speaker_cutout` (otomatik dekupe + Kademe 1/2 ışık uyumu), `shape_banner` (`-5°` eğik beyaz şerit), `text_badge`, `text_headline_accent`, `text_headline_primary`, `frame_inner`, `frame_outer`.
     - İlaveten *Ters Yerleşim* ve *Merkezi Sinematik* hazır şablonları + AI Yönetmen'den `5` çarpıcı başlık önerisi.

* **Faz 4 Çıkış Kapısı:** `T21..T23` testleri yeşil -> `faz4-raporu.md` + `DURUM_VE_DEVIR.md` (`Devir #005`) + `git commit & push`.

---

### FAZ 5 — **Logo Tasarımı & Tasarım Teorisi Rehberi Modu**

* **Sub-Ajan & Model Ataması:**
  - `Branch 1 (feat/faz5-design-theory)` — **Model: `pro`**: `agent/design_theory.py` (kural motoru, renk harmonisi matematiği, çok katmanlı SVG planlayıcı `EXPERT: gemini-4-hydrogen-tiered-high`).
  - `Branch 2 (feat/faz5-vtracer-logo-ui)` — **Model: `inherit`**: `vtracer.worker.ts`, `LogoStudioPanel.tsx`, `colorPaletteCommands.ts`, `vectorCommands.ts` (`DOMPurify 3.5.1`).
  - **Merge Fazı (`pro`):** Teori kataloğu, stil kombinleyici ve çok katmanlı SVG katman ayrıştırma doğrulaması.

* **Alt Görevler:**
  1. **5.1. Tasarım Teorisi Bilgi Motoru (`agent/design_theory.py`):**
     - **Renk Kuralları:** `60-30-10` alan dağılımı hesaplayıcısı, HSL açı tabanlı Tamamlayıcı (`+180°`), Analog (`±30°`), Triadik (`±120°`) ve Bölünmüş Tamamlayıcı palet üreticisi, WCAG kontrast oranı kontrolü.
     - **Kompozisyon & Stil Kataloğu:** `Gestalt` (yakınlık/kapanma/şekil-zemin), negatif alan, altın oran dairesel grid (`1:1.618`), tipografi eşleşmeleri ve sanat stilleri (*Minimalist Geometrik, Monogram, Emblem, Mascot, Line Art, Bauhaus*).
     - **Etiketli Örnek Kartları:** Her örnek kart hangi tekniklerin uygulandığını (*"60-30-10 + Negatif Alan + Geometrik Grid"*) açıklar; kullanıcı ister tekini seçer ister **farklı kartların renk kuralını + çerçevesini + çizgi stilini kombinler**.
  2. **5.2. Çok Katmanlı Gerçek Vektör Çıktı:**
     - `EXPERT` (`gemini-4-hydrogen-tiered-high`) + deterministik SVG/Bezier üreticisi çıktıyı tek düz katman yerine 4 ayrı düzenlenebilir vektör katmanı olarak döndürür: `Dış Çerçeve` + `Ana Sembol` + `Efekt / Parlama` + `Tipografi`.
     - Pikselli eskiz gelirse `vtracer.worker.ts` (WASM) ile anında temiz SVG yollarına çevrilir; her SVG `DOMPurify 3.5.1` süzgecinden geçer ve `A` (Düğüm Bükme) aracıyla her noktası bükülebilir.

* **Faz 5 Çıkış Kapısı:** `T24..T26` testleri yeşil -> `faz5-raporu.md` + `DURUM_VE_DEVIR.md` (`Devir #006`) + `git commit & push`.

---

### FAZ 6 — **Karakter Tasarımı Modu** (Renkli Poz Eskizi + Ayrı Aksesuar + `1.6x` Kırp-Oturt El Kavrama)

* **Sub-Ajan & Model Ataması:**
  - `Branch 1 (feat/faz6-character-stitch)` — **Model: `pro`**: `vision/crop_stitch.py` (`1.6x` bağlam kutusu, `feathered alpha stitch`, üst parmak maskesi çıkarıcı).
  - `Branch 2 (feat/faz6-character-ui)` — **Model: `inherit`**: `CharacterModePanel.tsx` (kırmızı sağ kol / yeşil sol kol poz şablonları, ayrı aksesuar katman yöneticisi, **"Eline Oturt"** sihirbazı).
  - **Merge Fazı (`pro`):** Karakter + aksesuar katman hiyerarşisi ve dış piksel değişmezlik testleri.

* **Alt Görevler ve Algoritmik Akış:**
  1. **6.1. Renk Kodlu Poz Eskizi (`color_sketch_parser.py` uzantısı):**
     - Kullanıcı `K` aracıyla **Kırmızı = Sağ Kol yönü**, **Yeşil = Sol Kol yönü**, **Mavi = Silah/Aksesuar açısı** çizer.
     - `FAST` (`gemini-3.8-flash-tiered`) renkli çizimden eklem yönü tarifini çıkarıp `gemini-3.1-flash-image` ile karakteri düz arka planda üretir; `alpha_refine.py` ile şeffaf karakter katmanı olarak koyar.
  2. **6.2. Ayrı Seçilebilir Aksesuar Katmanı & "Eline Oturt" (`crop_stitch.py`):**
     - Kılıç/kalkan/asâ **bağımsız şeffaf katman** (`semanticRole: "prop_sword"`) olarak üretilir; kullanıcı boyutunu ve açısını ayarlar.
     - **"Eline Oturt"** butonuna basıldığında sıfır piksel kaymalı 4 adımlı algoritma çalışır:
       ```python
       @trace_call()
       async def stitch_hand_grip(
           character_rgba: np.ndarray,
           prop_rgba: np.ndarray,
           hand_bbox: tuple[int, int, int, int], # (x, y, w, h)
           prompt_hint: str,
       ) -> CropStitchResult: ...
       ```
       1. `hand_bbox` merkezi korunarak **`1.6x`** genişlik/yükseklikte bağlam kutusu (`crop_box`) hesaplanır (tuval sınırlarına kenetlenir).
       2. Bileşik (`character + prop`) `crop_box` parçası `gemini-3.1-flash-image` modeline gönderilir: *"Keep sword and wrist identity exact; curl fingers naturally over the hilt"*.
       3. Dönen parça yalnızca iç çekirdekte `%100`, kenar `12px` bantta **Gaussian yumuşatmalı alfa dikişi (`feathered alpha stitch`)** ile karakter katmanına işlenir -> **`crop_box` dışındaki tek bir piksel bile değişmez (`0 diff`)**.
       4. Dönen el ile eski kılıç bölgesi farkından **üst parmak örtme maskesi (`upper_finger_mask`)** çıkarılıp kılıç katmanının üstüne konur; böylece kılıç hâlâ bağımsız seçilip değiştirilebilir kalır!

* **Faz 6 Çıkış Kapısı:** `T27..T29` testleri yeşil -> `faz6-raporu.md` + `DURUM_VE_DEVIR.md` (`Devir #007`) + `git commit & push`.

---

### FAZ 7 — Çoklu Platform (`Tauri 2.13` Masaüstü/Mobil), PWA, Sıfır Hosting Tünel & Tam E2E Kalite Kapısı

* **Sub-Ajan & Model Ataması:**
  - `Branch 1 (feat/faz7-tauri-pwa)` — **Model: `inherit`**: `apps/desktop/src-tauri/*` (`Tauri 2.13.0` + `Rust 1.100.1`), Python sidecar paketleme, `vite-plugin-pwa 2.0.0`, `MobileResponsiveDrawer.tsx`.
  - `Branch 2 (feat/faz7-e2e-suite)` — **Model: `pro`**: `tests/e2e/*.spec.ts` (`@playwright/test 1.65.2`), bellek/VRAM profilleme (`<= 350 MB` Skia GPU, `<= 180 MB` FastAPI).
  - **Merge Fazı (`pro`):** Tüm platform derlemeleri + tam sistem regresyon kapısı.

* **Alt Görevler:**
  1. **7.1. `Tauri 2.13` Masaüstü & Mobil Kabuk (`apps/desktop/`):**
     - `Windows (.exe/.msi)`, `macOS (.dmg)` ve opsiyonel `Android (.apk)` çıktısı; yerel masaüstünde Python FastAPI sidecar otomatik başlatma ve çevrimdışı mod için opsiyonel `SQLite WAL` profili seçimi.
  2. **7.2. PWA & Sıfır Hosting Mobil Erişim:**
     - `< 768px` cihazlarda dokunmatik tam ekran tuval + alt yapışkan AI çubuğu; mobil RAM koruması olarak dekupe isteğini otomatik PC backend'ine yönlendirme.
     - Kendi PC'sinden host etmeden telefonla kullanmak için tek komutluk `Cloudflare Tunnel` / `Tailscale` HTTPS başlatıcı rehberi.
  3. **7.3. Tam Sistem E2E Test Paketi (`Playwright 1.65.2`):**
     - 4 mod (`Serbest`, `Video Kapak`, `Karakter`, `Logo`), `.PSD` aç/kaydet, `Q` bölgesel Q&A, `Extract–Erase–Complete`, `5'li PostgreSQL` log denetimi ve bellek sızıntısı kontrolü.

* **Final Kalite Kapısı:** `ruff` + `mypy` + `pytest` + `tsc --noEmit` + `vitest` + `playwright` **%100 PASS (0 hata, 0 atlanan test)** -> `faz7-raporu.md` + `DURUM_VE_DEVIR.md` (`Devir #008`) + son `git commit & push`.

---

### 5.9. Ana Test ve Kalite Kapısı Matrisi (`T01..T32`)

| Test ID | Faz | Hedef Modül / Dosya | Senaryo & Beklenen Deterministik Sonuç | Koşucu |
| :--- | :--- | :--- | :--- | :--- |
| **`T01`** | `0` | `core/security.py` | `sk-...`, `Bearer ...`, `key=...` maskelenir; `base64` `<bytes/base64 len=... sha256=...>` özetlenir (`0` sızıntı). | `pytest` |
| **`T02`** | `0` | `core/security.py` | `../`, `/etc/passwd`, `C:\...` yolları `StorageSecurityError (403)` fırlatır. | `pytest` |
| **`T03`** | `0` | `observability.py` + `log_repository.py` | `@trace_call` başarıda `function_trace_logs`, hatada işlem rollback olsa bile `error_logs` yazar. | `pytest` |
| **`T04`** | `0` | `infra/{storage,cache,queue}.py` | `LocalDiskStorage`, `InMemoryLRUCache`, `InProcessAsyncQueue` CRUD & SHA-256 doğrular. | `pytest` |
| **`T05`** | `0` | `antigravity_proxy.py` + `health_router.py` | Retry (`503 -> 200`), `X-Correlation-ID` ve canlı PostgreSQL 16 `/api/health` (`200 OK`) geçer. | `pytest` |
| **`T06`** | `1` | `SkiaRenderer.ts` | 30 katmanlı sahne çizilir; `27` blend mode eşlenir; `renderSnapshot()` geçerli PNG döner. | `vitest` |
| **`T07`** | `1` | `VectorPathEngine.ts` | Bezier segment bükme + `unite/subtract` Boolean opsiyonu geçerli SVG `d` döner. | `vitest` |
| **`T08`** | `1` | `TextWarpEngine.ts` | Türkçe `ĞÜŞİÖÇ` metin kavis eğrisi ve warp parametreleriyle hata vermeden yerleşir. | `vitest` |
| **`T09`** | `1` | `CommandBus.ts` + `useStudioStore.ts` | Komut sonrası `Undo/Redo` birebir aynı `sceneHash`'e döner; `command_audit_logs` yazılır. | `vitest` |
| **`T10`** | `1` | `project_router.py` + `clientTelemetry.ts` | Proje kaydet/yükle + `project_snapshots` ve frontend hatasının DB `error_logs`'a düşmesi doğrulanır. | `pytest` |
| **`T11`** | `2` | `aiCutout.worker.ts` | `4000x3000` görsel maske çıkarımı öncesi `<=1536px` ölçeklenir, alfa tam boyuta uygulanır. | `vitest` |
| **`T12`** | `2` | `vision/alpha_refine.py` | Kenar halo piksellerinde renk kirlenmesi arındırılır; alfa kenarları yumuşatılır. | `pytest` |
| **`T13`** | `2` | `agent/mcp_tools.py` | Tüm `CommandSpec`'ler geçerli MCP/OpenAI tool şemasına dönüşür; geçersiz parametre reddedilir. | `pytest` |
| **`T14`** | `2` | `orchestrator.py` + `GhostPreviewManager.ts` | Ajan `GhostPatch` yollar -> reddedince `sceneHash` değişmez -> onayda kalıcı uygulanır. | `pytest/vitest` |
| **`T15`** | `2` | `agent/visual_qa.py` + `RegionAskTool.ts` | `Q` bölgesi seçilince global+crop+JSON gider; önerideki `Uygula` `CommandBus`'ı tetikler. | `pytest/vitest` |
| **`T16`** | `3` | `color_sketch_parser.py` | Kırmızı+Yeşil+Mavi çizimden `2` obje maskesi + `1` ışık yön açısı hatasız çıkar. | `pytest` |
| **`T17`** | `3` | `deterministic_relight.py` + `LiveRelightShader.ts` | `CIE-LAB` renk sıcaklığı arka plan `bbox`'a yaklaşır; `0 ms` canlı shader hatasız derlenir. | `pytest/vitest` |
| **`T18`** | `3` | `VisionService` (AI Relight) | 2-görselli Proxy relighting sonrası orijinal alfa kanalı korunarak şeffaf katman döner. | `pytest` |
| **`T19`** | `3` | `deterministic_fill.py` | Düz duvar maskesinde `complexity_score < THRESHOLD` çıkar -> Proxy'ye **0 istek** atılır (`OpenCV`). | `pytest` |
| **`T20`** | `3` | `layer_decomposer.py` | Karmaşık boşlukta `1.6x` kırpım Proxy'ye gider; kesilen katman orijinal pikseli korur (`0 diff`). | `pytest` |
| **`T21`** | `4` | `PsdBridge.ts` (`ag-psd 34.2`) | Çok katmanlı `SceneDocument -> .PSD -> SceneDocument` dönüşümünde katman sayısı ve blend korunur. | `vitest` |
| **`T22`** | `4` | `ExportPipeline.ts` | `1920x1080` YouTube JPG çıktısı her senaryoda `< 2.097.152` bayt çıkar. | `vitest` |
| **`T23`** | `4` | `ThumbnailModePanel.tsx` | 8 katmanlı Arayış şablonunda her katman bağımsız taşınır/gizlenir/stili değişir. | `vitest` |
| **`T24`** | `5` | `agent/design_theory.py` | `60-30-10` palet oranları + tamamlayıcı/triadik açı matematiği + WCAG kontrast doğrulanır. | `pytest` |
| **`T25`** | `5` | `vectorCommands.ts` (`DOMPurify 3.5`) | `<script>alert(1)</script>` veya `onload` içeren kötü niyetli SVG temizlenir/engellenir. | `vitest` |
| **`T26`** | `5` | `LogoStudioPanel.tsx` + `vtracer.worker.ts` | Kombinlenen logo çıktısı en az `4` ayrı düzenlenebilir vektör katmanı üretir. | `vitest` |
| **`T27`** | `6` | `CharacterModePanel.tsx` | Kırmızı sağ kol / Yeşil sol kol poz eskizi doğru iskelet/yön betimlemesi üretir. | `pytest/vitest` |
| **`T28`** | `6` | `crop_stitch.py` (`1.6x`) | `crop_box` dışındaki piksellerin %100'ü orijinal ile birebir aynı kalır (`max_diff == 0`). | `pytest` |
| **`T29`** | `6` | `crop_stitch.py` (Finger Mask) | Üst parmak maskesi üretilir; kılıç katmanı seçilip kaydırıldığında karakter eli bozulmaz. | `pytest` |
| **`T30`** | `7` | `Tauri 2.13` Build & Sidecar | Masaüstü build başlar, FastAPI sidecar port `8010`'da sağlık döner (`SQLite` veya `PG`). | `cargo/pytest` |
| **`T31`** | `7` | `MobileResponsiveDrawer.tsx` + `PointerController` | `375x812` mobil görünümde dokunmatik tuval ve alt çekmece taşmasız çalışır. | `playwright` |
| **`T32`** | `7` | Tam Sistem E2E + Bellek Denetimi | 4 mod uçtan uca koşar; `error_logs` beklenmeyen hata=0, GPU/RAM tavanı aşılmaz. | `playwright` |
