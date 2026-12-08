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
| **Devir Numarası** | `#006` (**Devir #006 — Faz 5 Tasarım Teorisi Rehberi, VTracer SVG, SVG XSS Kalkanı & 4 Katmanlı Logo Stüdyosu TAMAMLANDI**) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-08T18:32:00+03:00` |
| **Ortam / Donanım** | `Windows 11`, `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` (İzole portlar: PG `5439`, API `8010`, Web `5175`) |
| **Mevcut Çalışma Aşaması** | `main` branch — **Faz 0..5 TAMAMLANDI**, **Faz 6'ya (Karakter Tasarımı Modu & `1.6x` Kırp-Oturt El Kavrama)** hazır. |
| **Aktif Test Durumu** | `ruff: 0 hata` \| `pytest: 33/33 PASS` \| `npm run typecheck: 0 hata` \| `vitest: 52/52 PASS` \| `vite build: PASS` \| `Canlı PostgreSQL 16 + Proxy: 200 OK` |

---

## 1.5. Ana Doküman Bağlantıları (Git İçi Göreceli Bağlantılar)

- [`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md) — **Ana Mimari, Teknoloji Ağacı, Kurallar ve `Faz 0..7` Geliştirme Planı**
- [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) – [`faz5-raporu.md`](docs/test-raporlari/faz5-raporu.md) — **Faz 0..5 Test ve Kalite Kapısı Raporları (`T01`–`T26`)**

---

## 2. Tamamlanan İşler Geçmişi (`Devir #001` – `Devir #006`)

### Devir #006 — Faz 5 (Logo Stüdyosu & Tasarım Teorisi Rehberi Modu)
1. **Tasarım Teorisi & Çok Katmanlı SVG Motoru (`apps/api/agent/design_theory.py`, `routers/design_theory_router.py`):**
   - `compute_60_30_10_palette` (`0.60/0.30/0.10`, HSL Tamamlayıcı/Benzer/Üçlü/Ayrık Tamamlayıcı), `wcag_contrast` (AA/AAA), `get_design_theory_catalog` (6 stil kartı + kurallar) ve `generate_multilayer_logo` (`outer_frame`, `main_symbol`, `effect_glow`, `typography`) (`T24`, `6/6 PASS`).
2. **VTracer, SVG XSS Kalkanı & Logo Stüdyosu UI (`apps/web/src/`):**
   - `colorPaletteCommands.ts`: `DOMPurify` SVG XSS koruması & `applyPalette603010ToScene` (`T25`).
   - `workers/vtracer.worker.ts`: Connected-component SVG kontur çıkarıcı + sanitizasyon.
   - `components/modes/LogoStudioPanel.tsx`: Çoklu kart stil birleştirici ve 4 katmanlı logo üretici (`T26`, `App.tsx` + `apiClient.ts` entegre, `vitest 52/52 PASS`).

### Devir #001 – #005 (`Faz 0..4`)
- Altyapı/PostgreSQL 16 + CanvasKit/CommandBus/Studio UI + AI Yönetmen/`Q`/GhostPreview + Renkli Eskiz/Relight/Ayırıcı + `.PSD`/Video Kapak Modu.

---

## 3. Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar

1. **`.env` İçindeki Gerçek Proxy Anahtarı:** Lokal `.env` dosyasında `ANTIGRAVITY_PROXY_KEY=CHANGE_ME` şablonu yer almaktadır.

---

## 4. Bilinen Kısıtlar & Dikkat Edilecekler

- `apps/api` komutları `apps/api/.venv/Scripts/...` ve `PYTHONPATH=apps` ile çalıştırılmalıdır.

---

## 5. Sıradaki İlk İş (`Faz 6`)

- **[`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)** Bölüm 5'teki **FAZ 6 — Karakter Tasarımı Modu & `1.6x` Kırp-Oturt El Kavrama (`T27`–`T29`)** aşamasını geliştirmek.
