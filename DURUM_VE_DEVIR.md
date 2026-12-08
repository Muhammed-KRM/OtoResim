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
| **Devir Numarası** | `#005` (**Devir #005 — Faz 4 `.PSD` Köprüsü, `< 2 MB` Export & 8 Katmanlı Video Kapak Modu TAMAMLANDI**) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-08T18:24:00+03:00` |
| **Ortam / Donanım** | `Windows 11`, `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` (İzole portlar: PG `5439`, API `8010`, Web `5175`) |
| **Mevcut Çalışma Aşaması** | `main` branch — **Faz 0..4 TAMAMLANDI**, **Faz 5'e (Logo Stüdyosu & Tasarım Teorisi Rehberi)** hazır. |
| **Aktif Test Durumu** | `ruff: 0 hata` \| `pytest: 27/27 PASS` \| `npm run typecheck: 0 hata` \| `vitest: 46/46 PASS` \| `vite build: PASS` \| `Canlı PostgreSQL 16 + Proxy: 200 OK` |

---

## 1.5. Ana Doküman Bağlantıları (Git İçi Göreceli Bağlantılar)

- [`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md) — **Ana Mimari, Teknoloji Ağacı, Kurallar ve `Faz 0..7` Geliştirme Planı**
- [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) — **Faz 0 Test Raporu**
- [`docs/test-raporlari/faz1-raporu.md`](docs/test-raporlari/faz1-raporu.md) — **Faz 1 Test Raporu (`T06`–`T10`)**
- [`docs/test-raporlari/faz2-raporu.md`](docs/test-raporlari/faz2-raporu.md) — **Faz 2 Test Raporu (`T11`–`T15`)**
- [`docs/test-raporlari/faz3-raporu.md`](docs/test-raporlari/faz3-raporu.md) — **Faz 3 Test Raporu (`T16`–`T20`)**
- [`docs/test-raporlari/faz4-raporu.md`](docs/test-raporlari/faz4-raporu.md) — **Faz 4 Test Raporu (`T21`–`T23`)**

---

## 2. Tamamlanan İşler Geçmişi (`Devir #001` – `Devir #005`)

### Devir #005 — Faz 4 (`.PSD` Köprüsü, `< 2 MB` Export & Video Kapak Modu)
1. **Gidiş-Dönüş `.PSD` ve `.oresim` Motorları (`apps/web/src/engine/io/`):**
   - `OresimSerializer.ts`: `.oresim` JSON şema doğrulamalı serileştirme.
   - `PsdBridge.ts` (`ag-psd`): 27 blend mode, opaklık, stiller ve canlı metin katmanı koruyan `exportToPsd` / `importFromPsd` (`T21`).
   - `ExportPipeline.ts`: İkili arama (`0.95..0.55`) ile garantili `< 2 MB` (`2.097.152` bayt) YouTube JPG + SVG/PNG/WebP/PDF/çoklu PNG export (`T22`).
2. **Video Kapak Resmi Stüdyosu (`apps/web/src/engine/templates/`, `components/modes/`):**
   - `thumbnailTemplates.ts` & `ThumbnailModePanel.tsx`: 8 katmanlı *Arayış İmza Formatı*, *Ters Yerleşim*, *Merkezi Sinematik* ve 5 AI başlık önerisi (`T23`).
   - `TopHeaderBar.tsx` & `App.tsx`: `.PSD Aç` / `.PSD İndir` ve `thumbnail` modu paneli entegrasyonu (`vitest 46/46 PASS`).

### Devir #004 (`Faz 3`), Devir #003 (`Faz 2`), Devir #002 (`Faz 1`), Devir #001 (`Faz 0`)
- Önceki fazların tam detayları `docs/test-raporlari/faz0..3-raporu.md` içindedir.

---

## 3. Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar

1. **`.env` İçindeki Gerçek Proxy Anahtarı:** Lokal `.env` dosyasında `ANTIGRAVITY_PROXY_KEY=CHANGE_ME` şablonu yer almaktadır.

---

## 4. Bilinen Kısıtlar & Dikkat Edilecekler

- `apps/api` komutları `apps/api/.venv/Scripts/...` ve `PYTHONPATH=apps` ile çalıştırılmalıdır.

---

## 5. Sıradaki İlk İş (`Faz 5`)

- **[`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)** Bölüm 5'teki **FAZ 5 — Logo Tasarımı & Tasarım Teorisi Rehberi Modu (`T24`–`T26`)** aşamasını geliştirmek.
