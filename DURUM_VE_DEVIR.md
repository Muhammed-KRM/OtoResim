# 📌 OtoResim — Canlı Proje Durumu ve Bilgisayarlar Arası Yapay Zeka Devir Raporu (`DURUM_VE_DEVIR.md`)

> [!IMPORTANT]
> **YAPAY ZEKA AJANI / YENİ BİLGİSAYAR İÇİN ZORUNLU BAŞLANGIÇ TALİMATI:**
> 1. Bu döküman **OtoResim** projesinin `Faz 0..7` ve `Faz R1..R6` (18 eksik kapatma & tam entegrasyon) tamamlanmış **Resmi Devir Teslim ve Kurulum Raporudur** (`Devir #009`).
> 2. Başka bir bilgisayardan devam ederken önce `git pull origin main`, `git status -s` ve `git log -8 --oneline` komutlarını çalıştır.
> 3. Tüm dosya ve test yolları depo köküne görecelidir; hiçbir kod, test veya belgede makineye özel mutlak yol bulunmaz.

---

## 1. Aktif Devir Kimliği (Proje Teslim Özeti)

| Alan | Değer |
| :--- | :--- |
| **Devir Numarası** | `#009` (**Devir #009 — `Faz 0..7` + `Faz R1..R6` (18 KÖK NEDEN DÜZELTME & TAM ENTEGRASYON) TAMAMLANDI & DOĞRULANDI**) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-09T12:16:00+03:00` |
| **Uzak Depo (`origin`)** | `https://github.com/Muhammed-KRM/OtoResim.git` (`main` branch) |
| **İzole Portlar & Servisler** | PostgreSQL 16 (`127.0.0.1:5439`, konteyner `otoresim-dev-postgres`) \| FastAPI (`127.0.0.1:8010`) \| Vite Web (`127.0.0.1:5175`) \| Antigravity Proxy (`127.0.0.1:8045`) |
| **Final Doğrulama Özeti** | `ruff: 0 hata` \| `pytest: 49/49 PASS` \| `npm run typecheck: 0 hata` \| `vitest: 73/73 PASS (13 dosya)` \| `vite build: PASS` \| `playwright E2E: 3/3 PASS` \| `PostgreSQL 16 Healthy` \| `Sabit yol taraması: 0 eşleşme` |

---

## 2. Başka Bir Bilgisayarda 5 Dakikada Kurulum & Çalıştırma Rehberi

Yeni bir Windows / macOS / Linux bilgisayarında repoyu klonladıktan sonra sıfırdan ayağa kaldırmak için şu adımları sırayla çalıştırın:

```powershell
# 1) Depoyu klonla ve dizine gir
git clone https://github.com/Muhammed-KRM/OtoResim.git
cd OtoResim

# 2) Ortam şablonunu kopyala (Proxy anahtarını gir)
Copy-Item .env.example .env
# Ardından .env içinde ANTIGRAVITY_PROXY_KEY=... değerini kendi Antigravity Proxy anahtarınla güncelle

# 3) İzole PostgreSQL 16 veritabanını başlat (5439 portu)
docker compose up -d --wait

# 4) Node bağımlılıklarını kur (Root + Shared Schema + Web)
npm install

# 5) Python 3.12 izole sanal ortamını kur ve veritabanı göçünü uygula
python -m venv apps/api/.venv
./apps/api/.venv/Scripts/pip install -r apps/api/requirements.txt   # Linux/Mac: ./apps/api/.venv/bin/pip
./apps/api/.venv/Scripts/alembic -c apps/api/alembic.ini upgrade head

# 6) Geliştirme sunucularını iki ayrı terminalde başlat
# Terminal A (Backend API - Port 8010):
$env:PYTHONPATH = 'apps'   # Linux/Mac: export PYTHONPATH=apps
./apps/api/.venv/Scripts/uvicorn api.main:app --host 127.0.0.1 --port 8010 --reload
# (Alternatif offline SQLite WAL modu için: ORESIM_DATABASE_URL=sqlite+aiosqlite:///./data/otoresim.db)

# Terminal B (Frontend Studio - Port 5175):
npm run dev:web
```

### Tek Tıkla Başlat / Durdur (Windows)
- **`baslat.bat`**: Docker PostgreSQL'i açar, veritabanı şemasını günceller, API (`8010`) ve arayüzü (`5175`) ayrı pencerelerde başlatır, hazır olunca tarayıcıyı açar. Parametreler: `--no-pause`, `--no-browser`.
- **`durdur.bat`**: Yalnızca OtoResim pencerelerini/portlarını kapatır ve PostgreSQL'i durdurur (veriler korunur). `--temizle` verileri de siler (onay ister).
- İlk kurulum (venv, `npm install`, `.env`) bir kez yapılmış olmalıdır; sonrasında yalnızca `baslat.bat` yeterlidir.

### Tüm Doğrulama Testlerini Tek Seferde Koşma
```powershell
./apps/api/.venv/Scripts/ruff check apps/api
./apps/api/.venv/Scripts/pytest -v
npm run typecheck
npm test
npm run build:web
npx playwright test
```

> Mobil cihazdan sıfır hosting ile erişim (`Cloudflare Tunnel` / `Tailscale`) için [`docs/ZERO_HOSTING_TUNNEL.md`](docs/ZERO_HOSTING_TUNNEL.md) rehberine bakın.

---

## 3. Faz 0–7 ve Faz R1–R6 Tamamlanan Mimari ve Modül Haritası

| Faz | Devir | Çekirdek Çıktılar | Rapor |
| :--- | :--- | :--- | :--- |
| **Faz 0** | `#001` | Monorepo, `docker-compose.yml` (`5439`), 9 tablolu Alembic şeması, 5'li gözlemlenebilirlik logu, `AntigravityProxyClient` (3 vitesli model kurulumu) | [`faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) |
| **Faz 1** | `#002` | `SkiaRenderer` (`canvaskit-wasm`), `VectorPathEngine`, `TextWarpEngine`, `CommandBus` (50 adım Undo/Redo), `ToolManager`, `useStudioStore`, `project_router.py`, Obsidian Studio UI | [`faz1-raporu.md`](docs/test-raporlari/faz1-raporu.md) |
| **Faz 2** | `#003` | `alpha_refine.py`, `mcp_tools.py` (`13` şema), `DesignDirectorOrchestrator`, `VisualQAService`, `agent_router.py` (REST+WS), `aiCutout.worker.ts` (`1536px`), `GhostPreviewManager`, `RegionAskTool` (`Q`), `LeftDirectorPanel` | [`faz2-raporu.md`](docs/test-raporlari/faz2-raporu.md) |
| **Faz 3** | `#004` | `color_sketch_parser.py`, `deterministic_relight.py`, `ai_relight.py`, `LiveRelightShader.ts` (SkSL), `deterministic_fill.py`, `layer_decomposer.py`, `vision_router.py`, `ColorSketchTool`, `LayerDecomposeModal`, `RelightControlsSection` | [`faz3-raporu.md`](docs/test-raporlari/faz3-raporu.md) |
| **Faz 4** | `#005` | `OresimSerializer.ts`, `PsdBridge.ts` (`ag-psd` gidiş-dönüş), `ExportPipeline.ts` (`< 2 MB` YouTube JPG + PNG/WebP/SVG/PDF), `thumbnailTemplates.ts` (8 katmanlı Arayış Formatı), `ThumbnailModePanel` | [`faz4-raporu.md`](docs/test-raporlari/faz4-raporu.md) |
| **Faz 5** | `#006` | `design_theory.py` (`60-30-10`, HSL açıları, WCAG, 4 katmanlı SVG), `design_theory_router.py`, `vtracer.worker.ts`, `colorPaletteCommands.ts` (`DOMPurify` XSS kalkanı), `LogoStudioPanel` | [`faz5-raporu.md`](docs/test-raporlari/faz5-raporu.md) |
| **Faz 6** | `#007` | `crop_stitch.py` (poz çıkarıcı, `1.6x` `outside_max_diff==0` dikiş, üst parmak maskesi), `character_router.py`, `CharacterModePanel` (*Eline Oturt* sihirbazı) | [`faz6-raporu.md`](docs/test-raporlari/faz6-raporu.md) |
| **Faz 7** | `#008` | `apps/desktop/src-tauri/*` (Tauri 2 + `8010` Python sidecar), PWA (`manifest.webmanifest`, `sw.js`, `pwaRegister.ts`), `MobileResponsiveDrawer` (`<768px`), [`ZERO_HOSTING_TUNNEL.md`](docs/ZERO_HOSTING_TUNNEL.md), `playwright.config.ts` & `tests/e2e/studio.spec.ts` | [`faz7-raporu.md`](docs/test-raporlari/faz7-raporu.md) |
| **Faz R1–R6** | `#009` | `HitTestEngine.ts` (ters Z-sıralı tuval seçimi, 8+1 tutamaç, Bezier bükme), 15 araç + `U` Boolean, `Delete`/Görsel Yükle/Temizle, `cutoutAndRasterize.ts` (`aiCutout.worker` `1536px`, `.oresim`, 6 format export), `fontCatalog.ts` (12 Türkçe nadir font), `Model Seçici` (`Carbon`), canlı `commands/audit`, canlı WS `request_snapshot -> VLM`, hibrit izole özne + `[Renk Eskiz]` (`useAi:true`) + `Q 1.6x` (`region-inpaint`), `Decompose` & `AI Relight` piksel düzeltmesi, Video Kapak dekupe, Logo gerçek `VTracer`, Karakter `pose-to-character` + `useAi:true` el kavrama dikişi | [`eksik-duzeltme-raporu.md`](docs/test-raporlari/eksik-duzeltme-raporu.md) |

---

## 4. Kullanıcı Tarafından Yapılacak Opsiyonel Adımlar

1. **Gerçek Antigravity Proxy Anahtarı:** Canlı görsel/sohbet üretimi (`gemini-nano-banana-3`, `gemini-3.8-flash-tiered`, `gemini-4-neon-medium`, `gemini-4-hydrogen-tiered-high`, isteğe bağlı `gemini-4-carbon`) test edilirken `.env` içine gerçek `ANTIGRAVITY_PROXY_KEY` girilmelidir (`localhost:8045` proxy erişilebilirliği doğrulandı; otomatik testlerin tamamı `MockTransport` ve deterministik yerel yedeklerle çevrimdışı da çalışır).
2. **Tauri Masaüstü Paket Derlemesi:** Sisteminizde WebView2/GTK + Rust toolchain tam kuruluysa `apps/desktop/src-tauri` içinde `cargo build --release` veya `tauri build` ile `.exe`/`.msi`/`.dmg` kurulum dosyası üretilebilir.
