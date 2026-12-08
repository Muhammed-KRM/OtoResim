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
| **Devir Numarası** | `#007` (**Devir #007 — Faz 6 Karakter Tasarımı Modu & `1.6x` Kırp-Oturt El Kavrama TAMAMLANDI**) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-08T18:38:00+03:00` |
| **Ortam / Donanım** | `Windows 11`, `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` (İzole portlar: PG `5439`, API `8010`, Web `5175`) |
| **Mevcut Çalışma Aşaması** | `main` branch — **Faz 0..6 TAMAMLANDI**, **Faz 7'ye (Tauri Desktop, PWA, Sıfır Hosting Tünel & Playwright E2E)** hazır. |
| **Aktif Test Durumu** | `ruff: 0 hata` \| `pytest: 38/38 PASS` \| `npm run typecheck: 0 hata` \| `vitest: 56/56 PASS` \| `vite build: PASS` \| `Canlı PostgreSQL 16 + Proxy: 200 OK` |

---

## 1.5. Ana Doküman Bağlantıları (Git İçi Göreceli Bağlantılar)

- [`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md) — **Ana Mimari, Teknoloji Ağacı, Kurallar ve `Faz 0..7` Geliştirme Planı**
- [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) – [`faz6-raporu.md`](docs/test-raporlari/faz6-raporu.md) — **Faz 0..6 Test ve Kalite Kapısı Raporları (`T01`–`T29`)**

---

## 2. Tamamlanan İşler Geçmişi (`Devir #001` – `Devir #007`)

### Devir #007 — Faz 6 (Karakter Tasarımı Modu & `1.6x` Kırp-Oturt)
1. **El Kavrama & Poz İskeleti Motoru (`apps/api/vision/crop_stitch.py`, `routers/character_router.py`):**
   - `extract_character_pose_from_sketch` (Kırmızı/Yeşil/Mavi eksenler -> eklem açıları & pose tarifi, `T27`).
   - `compute_context_crop_box` (`1.6x` bağlam kutusu) & `stitch_hand_grip` (`12px` Gaussian feather dikiş + `outside_max_diff == 0`, `T28`).
   - `extract_upper_finger_mask`: Aksesuar katmanı bağımsız kalırken üst parmak örtme maskesi çıkarımı (`T29`, `pytest 38/38 PASS`).
2. **Karakter Stüdyosu UI (`apps/web/src/components/modes/CharacterModePanel.tsx`, `App.tsx`, `apiClient.ts`):**
   - 3 poz şablonu, bağımsız aksesuar yöneticisi, `"Eline Oturt (1.6x Kırp-Oturt)"` sihirbazı (`vitest 56/56 PASS`).

### Devir #001 – #006 (`Faz 0..5`)
- Altyapı/PostgreSQL 16 + CanvasKit/CommandBus + AI Yönetmen/`Q`/GhostPreview + Renkli Eskiz/Relight/Ayırıcı + `.PSD`/Video Kapak + Logo/Tasarım Teorisi.

---

## 3. Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar

1. **`.env` İçindeki Gerçek Proxy Anahtarı:** Lokal `.env` dosyasında `ANTIGRAVITY_PROXY_KEY=CHANGE_ME` şablonu yer almaktadır.

---

## 4. Bilinen Kısıtlar & Dikkat Edilecekler

- `apps/api` komutları `apps/api/.venv/Scripts/...` ve `PYTHONPATH=apps` ile çalıştırılmalıdır.

---

## 5. Sıradaki İlk İş (`Faz 7` — Son Faz)

- **[`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)** Bölüm 5'teki **FAZ 7 — Çoklu Platform (`Tauri 2`), PWA, Sıfır Hosting Tünel & `Playwright` E2E (`T30`–`T32`)** aşamasını ve bilgisayarlar arası son `Devir #008` teslimini tamamlamak.
