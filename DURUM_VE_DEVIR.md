# 📌 OtoResim — Canlı Proje Durumu ve Bilgisayarlar Arası Yapay Zeka Devir Raporu (`DURUM_VE_DEVIR.md`)

> [!IMPORTANT]
> **YAPAY ZEKA AJANI İÇİN ZORUNLU BAŞLANGIÇ TALİMATI (YENİ SOHBETE VEYA YENİ OTURUMA BAŞLARKEN):**
> 1. Bu döküman projenin tek ve güncel **Devir Teslim Raporudur**.
> 2. Yeni sohbete başlar başlamaz `git status -s` ve `git log -5 --oneline --date=iso` komutlarını çalıştırıp reponun bu dökümanla birebir eşleştiğini doğrula.
> 3. Kullanıcıyı uzun süre bekleterek belirsiz iş yapma; önce aşağıdaki **"Bölüm 3: Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar"** ve **"Bölüm 5: Sıradaki İlk İş"** adımlarını oku ve kaldığın yerden devam et.
> 4. Hiçbir kaynak kodda, testte veya dokümanda sürücü harfli/kullanıcı dizinli mutlak (hardcoded) yol kullanma; daima depo köküne göreceli yol kullan.

---

## 1. Aktif Devir Kimliği (Son Durum Özeti)

| Alan | Değer |
| :--- | :--- |
| **Devir Numarası** | `#004` (**Devir #004 — Faz 3 Renk Kodlu Eskiz, 2 Kademeli Işık Uyumu ve Akıllı Katman Ayırıcı TAMAMLANDI**) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-08T18:17:00+03:00` |
| **Ortam / Donanım** | `Windows 11`, `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` (İzole portlar: PG `5439`, API `8010`, Web `5175`) |
| **Mevcut Çalışma Aşaması** | `main` branch — **Faz 0..3 TAMAMLANDI**, **Faz 4'e (`.PSD` Köprüsü, `<2 MB` Export & Video Kapak Resmi Modu)** hazır. |
| **Aktif Test Durumu** | `ruff: 0 hata` \| `pytest: 27/27 PASS` \| `npm run typecheck: 0 hata` \| `vitest: 33/33 PASS` \| `vite build: PASS` \| `Canlı PostgreSQL 16 + Proxy: 200 OK` |

---

## 1.5. Ana Doküman Bağlantıları (Git İçi Göreceli Bağlantılar)

- [`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md) — **Ana Mimari, Teknoloji Ağacı, Kurallar ve `Faz 0..7` Geliştirme Planı**
- [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) — **Faz 0 Test ve Kalite Kapısı Raporu**
- [`docs/test-raporlari/faz1-raporu.md`](docs/test-raporlari/faz1-raporu.md) — **Faz 1 Test ve Kalite Kapısı Raporu (`T06`–`T10`)**
- [`docs/test-raporlari/faz2-raporu.md`](docs/test-raporlari/faz2-raporu.md) — **Faz 2 Test ve Kalite Kapısı Raporu (`T11`–`T15`)**
- [`docs/test-raporlari/faz3-raporu.md`](docs/test-raporlari/faz3-raporu.md) — **Faz 3 Test ve Kalite Kapısı Raporu (`T16`–`T20`)**

---

## 2. Tamamlanan İşler Geçmişi (`Devir #001` – `Devir #004`)

### Devir #004 — Faz 3 (Renk Kodlu Eskiz, 2 Kademeli Işık Uyumu & Akıllı Katman Ayırıcı)
1. **Eskiz & Işık Uyumu Motorları (`apps/api/vision/`, `apps/web/src/engine/canvaskit/`):**
   - `color_sketch_parser.py`: OpenCV HSV kümeleme + morfolojik temizlik + yönlü `light_angle_deg` (`T16`).
   - `deterministic_relight.py` & `LiveRelightShader.ts`: CIE-LAB renk sıcaklığı transferi + SkSL / Canvas2D canlı relight (`T17`).
   - `ai_relight.py`: `gemini-3.1-flash-image` 2-görselli ışık uyumu + katı orijinal alfa koruması (`T18`).
2. **Extract–Erase–Complete Katman Ayırıcı (`apps/api/vision/`, `apps/api/routers/vision_router.py`):**
   - `deterministic_fill.py`: `24px` halka karmaşıklık skoru (`< 0.35` iken `0` AI isteği ile OpenCV TELEA, `>= 0.35` iken `1.6x` bağlam kırpımı, `T19`).
   - `layer_decomposer.py`: `0 diff` piksel-birebir ön plan kesimi + z-index planlaması (`T20`).
   - `vision_router.py`: `POST /api/vision/sketch-to-layers`, `/relight`, `/decompose` (`apps/api/main.py` içinde bağlandı).
3. **Eskiz/Ayırıcı/Relight UI & Testleri:**
   - `ColorSketchTool.ts`, `LayerDecomposeModal.tsx`, `RelightControlsSection.tsx`, `RightPropertiesPanel.tsx`, `TopHeaderBar.tsx`, `App.tsx`, `apiClient.ts` (`pytest 27/27`, `vitest 33/33`).
   - `db/engine.py`: `pytest-asyncio` / multi-loop dayanıklılığı için aktif event loop kontrolü eklendi.

### Devir #003 (`Faz 2`), Devir #002 (`Faz 1`) & Devir #001 (`Faz 0`)
- Tamamlanan önceki fazların özeti ilgili `docs/test-raporlari/faz0..2-raporu.md` dosyalarındadır.

---

## 3. Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar

1. **`.env` İçindeki Gerçek Proxy Anahtarı:** Lokal `.env` dosyasında `ANTIGRAVITY_PROXY_KEY=CHANGE_ME` şablonu yer almaktadır (`localhost:8045` erişilebilir; canlı görsel çağrıları için kullanıcı kendi anahtarını girebilir).

---

## 4. Bilinen Kısıtlar & Dikkat Edilecekler

- `apps/api` geliştirme komutları mutlaka `apps/api/.venv/Scripts/...` ve `PYTHONPATH=apps` ile çalıştırılmalıdır.

---

## 5. Sıradaki İlk İş (`Faz 4`)

- **[`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)** Bölüm 5'teki **FAZ 4 — `.PSD` Köprüsü (`ag-psd`), `< 2 MB` YouTube JPG Export & Video Kapak Resmi Modu (`T21`–`T23`)** aşamasını geliştirmek.
