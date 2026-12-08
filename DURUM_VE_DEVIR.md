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
| **Devir Numarası** | `#001-rev2` (**Devir #001-rev2 — Faz 0 + Aralık 2026 DOK4 Genişletmesi & Hydrogen/Neon/Carbon Proxy Senkronizasyonu TAMAMLANDI:** `DOK4_ADIM_ADIM_GELISTIRME_PLANI.md` Aralık 2026 güncel paket sürümleri, sınıf/fonksiyon imzaları, REST/WS sözleşmeleri, `T01..T32` test matrisi ve `inherit/pro` sub-ajan model politikasıyla baştan sona detaylandırıldı; `.env.example`, `config.py`, `antigravity_proxy.py` (`list_models`) ve `/api/models` uç noktası `gemini-4-hydrogen-xhigh` / `gemini-4-hydrogen-tiered-high` / `gemini-4-neon-medium` / `gemini-4-carbon-low` / `gemini-4-hydrogen-sonar` / `gemini-3.1-flash-image` rol tablosuyla güncellendi.) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-08T12:16:00+03:00` |
| **Ortam / Donanım** | `Windows 11`, `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` (Diğer projelerle sıfır port/konteyner çakışması: PG `5439`, API `8010`, Web `5175`) |
| **Mevcut Çalışma Aşaması** | `main` branch — **Faz 0 TAMAMLANDI**, **Faz 1'e (CanvasKit/Skia WASM Tuval + CommandBus + Photoshop/OtoEdit UI) hazır**. |
| **Aktif Test Durumu** | `pytest: 9/9 PASS` \| `ruff: 0 hata` \| `npm run typecheck: 0 hata` \| `vitest: 4/4 PASS` \| `Canlı PostgreSQL 16 + Proxy /api/health: 200 OK` |

---

## 1.5. Ana Doküman Bağlantıları (Git İçi Göreceli Bağlantılar)

- [`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md) — **Ana Mimari, Teknoloji Ağacı, Kurallar ve `Faz 0..7` Geliştirme Planı**
- [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) — **Faz 0 Test ve Kalite Kapısı Raporu**

---

## 2. Tamamlanan İşler Geçmişi (`Devir #001`)

### Devir #001 — Faz 0 (Kurulum, Monorepo, Docker PostgreSQL 16, Soyut Altyapı & 5'li Loglama)
1. **İzole Altyapı & Monorepo Kökü (`docker-compose.yml`, `package.json`, `pyproject.toml`, `.env.example`):**
   - Diğer projelerin portlarına (`5432/5435/6379/9000`) dokunulmadan `otoresim-dev-postgres` (`postgres:16-alpine`) `127.0.0.1:5439` portunda ayağa kaldırıldı (`saas` profilinde opsiyonel `redis:7-alpine` @ `6389` ve `minio` @ `9030`).
2. **Ortak Sözleşme Paketi (`packages/shared-schema/`):**
   - `scene-graph.schema.json`, `command-spec.schema.json`, `scene.types.ts` (27 Photoshop blend mode + katman/Bezier/stil tipleri), `command.types.ts`, `mode-presets.types.ts` (4 mod: `free/thumbnail/character/logo`) yazıldı (`vitest 3/3 PASS`).
3. **Ön Yüz İskeleti (`apps/web/`):**
   - Vite 6 + React 19 + TypeScript strict + Obsidian (`#111318`/`#181B22`) & Electric Blue (`#2563EB`) mod seçici kabuk kuruldu (`vitest 1/1 PASS`, `tsc --noEmit 0 hata`).
4. **Hafif FastAPI Orkestratör, Soyut Altyapı & 5'li Loglama (`apps/api/`):**
   - Python 3.12 izole `.venv`, `db/engine.py` (PostgreSQL `asyncpg` + opsiyonel Tauri `SQLite WAL`), `db/models.py` (9 tablo), `alembic/versions/0001_initial_schema.py`, `core/security.py` (`redact_secrets`, base64 özetleme, Path Traversal engeli), `core/observability.py` (`@trace_call`), `db/log_repository.py`, `infra/{storage,cache,queue}.py`, `providers/antigravity_proxy.py` (`Semaphore(2)` + retry) ve `routers/{health,logs}_router.py` tamamlandı (`pytest 9/9 PASS`, `ruff 0 hata`).

---

## 3. Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar

1. **`.env` İçindeki Gerçek Proxy Anahtarı:** Lokal `.env` dosyası `.env.example`'dan `ANTIGRAVITY_PROXY_KEY=CHANGE_ME` şablonuyla oluşturuldu (`localhost:8045` erişilebilir durumda; gerçek görsel/VLM üretimi test edilirken kullanıcı kendi Proxy anahtarını `.env` içine girebilir).
2. **Git Uzak Deposu (`origin`):** `https://github.com/Muhammed-KRM/OtoResim.git` uzak deposuna `main` dalı bağlandı ve push edildi.

---

## 4. Bilinen Kısıtlar & Dikkat Edilecekler

- `apps/api` geliştirme komutları mutlaka izole sanal ortamdan (`apps/api/.venv/Scripts/...`) çalıştırılmalıdır; global Python'a paket kurulmaz.
- Windows üzerinde yeni bilgisayarda kurulum sırası: `docker compose up -d --wait` -> `npm install` -> `apps/api/.venv` + `alembic -c apps/api/alembic.ini upgrade head`.

---

## 5. Sıradaki İlk İş (`Faz 1`)

- **[`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)** Bölüm 5'teki **FAZ 1 — Çekirdek Skia (`CanvasKit`) Tuvali, `CommandBus` & Photoshop/OtoEdit Stüdyo UI** adımlarına geçmek:
  1. Branch 1 (`feat/faz1-skia-engine`, `pro`): `SkiaRenderer.ts`, `VectorPathEngine.ts`, `TextWarpEngine.ts`
  2. Branch 2 (`feat/faz1-command-bus`, `inherit`): `CommandRegistry.ts`, `CommandBus.ts`, `useStudioStore.ts`
  3. Branch 3 (`feat/faz1-studio-ui`, `inherit`): `TopHeaderBar`, `LeftToolStrip`, `CanvasViewport`, `RightLayersPanel`, `RightPropertiesPanel`, `DevDiagnosticsModal`
  4. Ayrı birleştirme fazında (`pro`) merge ve tam test doğrulaması.
