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
| **Devir Numarası** | `#002` (**Devir #002 — Faz 1 Çekirdek Skia `CanvasKit` Tuvali, Unified `CommandBus`, Photoshop/OtoEdit Studio UI ve Proje/Asset API TAMAMLANDI**) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-08T13:08:00+03:00` |
| **Ortam / Donanım** | `Windows 11`, `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` (İzole portlar: PG `5439`, API `8010`, Web `5175`) |
| **Mevcut Çalışma Aşaması** | `main` branch — **Faz 0 ve Faz 1 TAMAMLANDI**, **Faz 2'ye (Üçlü Yapay Zeka Orkestratörü & Ghost Layer Önizleme)** hazır. |
| **Aktif Test Durumu** | `ruff: 0 hata` \| `pytest: 13/13 PASS` \| `npm run typecheck: 0 hata` \| `vitest: 22/22 PASS` \| `vite build: PASS` \| `Canlı PostgreSQL 16 + Proxy: 200 OK` |

---

## 1.5. Ana Doküman Bağlantıları (Git İçi Göreceli Bağlantılar)

- [`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md) — **Ana Mimari, Teknoloji Ağacı, Kurallar ve `Faz 0..7` Geliştirme Planı**
- [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) — **Faz 0 Test ve Kalite Kapısı Raporu**
- [`docs/test-raporlari/faz1-raporu.md`](docs/test-raporlari/faz1-raporu.md) — **Faz 1 Test ve Kalite Kapısı Raporu (`T06`–`T10`)**

---

## 2. Tamamlanan İşler Geçmişi (`Devir #001` – `Devir #002`)

### Devir #002 — Faz 1 (Skia `CanvasKit` Tuvali, `CommandBus`, Photoshop/OtoEdit Studio UI & Proje API)
1. **CanvasKit / Skia Çekirdek Motoru (`apps/web/src/engine/canvaskit/`):**
   - `SkiaRenderer.ts`: `canvaskit-wasm` (`public/wasm/canvaskit.wasm`) yükleyici + WebGL/CPU/Canvas2D fallback, tüm 27 Photoshop karışım modu (`BlendMode`) eşlemesi, `screenToDoc`/`docToScreen` dönüşümü, coalesced `requestAnimationFrame` döngüsü ve strict `.delete()` bellek temizliği.
   - `VectorPathEngine.ts`: Kübik Bezier örnekleme, polygon/eğri hit-test, SVG path serileştirme, `buildSkiaPath` ve RGBA rasterizer.
   - `TextWarpEngine.ts`: 8 büküm ön ayarı (`none`, `arc`, `arch`, `wave`, `flag`, `bulge`, `fish`, `perspective`) ve Türkçe karakter destekli glyph matrisi.
   - Doğrulama: `skiaEngines.test.ts` (`T06`–`T08`) **11/11 PASS**.
2. **Unified `CommandBus`, Araçlar ve Store (`apps/web/src/engine/commands/`, `engine/tools/`, `store/`):**
   - `CommandRegistry.ts` & `CommandBus.ts`: 13 paylaşılan komut sözleşmesi, 50 adımlık Immer tabanlı Undo/Redo yığını, `user` / `ai_agent` tek hat yürütmesi ve `previewGhost` izolasyonu.
   - `ToolManager.ts` & `PointerController.ts`: 8 stüdyo aracı (`move`, `brush`, `pen`, `text`, `shape`, `sketch_guide`, `hand`, `zoom`) ve klavye kısayolları (`V/B/P/T/U/G/H/Z`, `Ctrl+Z/Y/S`).
   - `useStudioStore.ts`: Zustand + Immer durum yönetimi ve React entegrasyonu.
   - Doğrulama: `commandBus.test.ts` (`T09`) **6/6 PASS**.
3. **Backend Proje / Snapshot / Asset / Audit API (`apps/api/routers/project_router.py`):**
   - `/api/projects` tam CRUD, otomatik artan `version` ile snapshot uç noktaları, `validate_image_mime` + boyut sınırı + `LocalDiskStorage` destekli asset yükleme/akışı ve `CommandAuditLog` kaydı (`apps/api/main.py` üzerinde bağlandı).
   - Doğrulama: `test_projects.py` (`T10`) **4/4 PASS** (toplam `pytest 13/13 PASS`), canlı PostgreSQL 16 `AsyncClient` duman testi **OK**.
4. **Photoshop + OtoEdit Dark Obsidian Studio UI (`apps/web/src/components/`, `services/`, `styles/studio.css`, `App.tsx`, `main.tsx`):**
   - `TopHeaderBar`, `LeftToolStrip` (5 renkli anlamsal rehber paleti hizalı), `CanvasViewport`, `RightPropertiesPanel` (27 Blend Mode + 8 TextWarp + `DOMPurify` sanitizasyonu), `RightLayersPanel` ve `DevDiagnosticsModal`.
   - `apiClient.ts` + `clientTelemetry.ts` (`window.error` & `unhandledrejection` raporlama).
   - Doğrulama: `app.test.tsx` **2/2 PASS**, `npm run build:web` **PASS**.

### Devir #001 — Faz 0 (Kurulum, Monorepo, Docker PostgreSQL 16, Soyut Altyapı & 5'li Loglama)
- `docker-compose.yml` (`127.0.0.1:5439`), `packages/shared-schema/`, `apps/api/` (9 tablolu Alembic şeması, güvenlik, `@trace_call`, Antigravity Proxy istemcisi — 3 vitesli hızlı/ekonomik model dizilimi), `apps/web/` temel kabuk ve [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md).

---

## 3. Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar

1. **`.env` İçindeki Gerçek Proxy Anahtarı:** Lokal `.env` dosyası `.env.example`'dan `ANTIGRAVITY_PROXY_KEY=CHANGE_ME` şablonuyla durmaktadır (`localhost:8045` erişilebilir; Faz 2'de gerçek LLM/görsel çağrısı denenmeden önce kullanıcı Proxy anahtarını `.env` içine girebilir).
2. **Görsel Tarayıcı Kontrolü:** Headless/jsdom testler ve `vite build` doğrulandı; canlı tarayıcıda (`npm run dev:web` @ `5175` + `uvicorn` @ `8010`) WebGL CanvasKit rendering görsel incelemesi Faz 2 öncesi veya başında açılabilir.

---

## 4. Bilinen Kısıtlar & Dikkat Edilecekler

- `apps/api` geliştirme ve script komutları mutlaka izole sanal ortamdan (`apps/api/.venv/Scripts/...`) ve repo kökünden çalıştırılırken `PYTHONPATH=apps` ile (veya `pytest` / `uvicorn --app-dir apps`) çağrılmalıdır; global Python'a paket kurulmaz.
- Paralel alt ajan çalıştırırken oturum içinde sonradan `.git` başlatıldıysa host `Workspace: "branch"` klonlamasını reddedebilir; bu durumda ayrık dosya sahipliği ile `Workspace: "inherit"` kullanılıp commit işlemi tek elden koordinatör ajan tarafından yapılır.

---

## 5. Sıradaki İlk İş (`Faz 2`)

- **[`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)** Bölüm 5'teki **FAZ 2 — Üçlü Yapay Zeka Orkestratörü & "Önce Sahne Planı (`Ghost Layer`)"** adımlarına geçmek:
  1. **Sohbet Orkestratörü (`apps/api/ai/`):** Intent Router (`gemini-3.8-flash-tiered` / `light`), Design Planner (`gemini-4-neon-medium` + `gemini-4-hydrogen-tiered-high`), Command Translator ve ToolExecutor (JSON patch + `CommandBus` uyumu).
  2. **Ghost Layer UI & Sohbet Paneli:** Sağ/alt sohbet çekmecesi, AI tarafından önerilen katman/komut yamalarının uygulanmadan önce `GhostPatch` önizlemesiyle gösterilmesi, Onayla/Geri Çevir akışı.
  3. **Mod Bağlamı Enjeksiyonu & Maliyet/Log Takibi:** Her AI yanıtının `LLMTraceLog` tablosuna işlenmesi ve `T11`–`T14` test kapılarının geçilmesi.
