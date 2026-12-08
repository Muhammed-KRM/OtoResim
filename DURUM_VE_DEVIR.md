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
| **Devir Numarası** | `#003` (**Devir #003 — Faz 2 Üçlü AI Orkestratör, `1536px` Dekupe, `GhostPreview` ve Görsel Q&A (`Q`) TAMAMLANDI**) |
| **Son Güncelleme Tarihi (ISO-8601)** | `2026-12-08T18:08:00+03:00` |
| **Ortam / Donanım** | `Windows 11`, `Intel i7-9700`, `16 GB RAM`, `NVIDIA GeForce GTX 1650 (4 GB VRAM)` (İzole portlar: PG `5439`, API `8010`, Web `5175`) |
| **Mevcut Çalışma Aşaması** | `main` branch — **Faz 0, 1 ve 2 TAMAMLANDI**, **Faz 3'e (Renk Kodlu Eskiz, Işık Uyumu & Akıllı Katman Ayırıcı)** hazır. |
| **Aktif Test Durumu** | `ruff: 0 hata` \| `pytest: 18/18 PASS` \| `npm run typecheck: 0 hata` \| `vitest: 29/29 PASS` \| `vite build: PASS` \| `Canlı PostgreSQL 16 + Proxy: 200 OK` |

---

## 1.5. Ana Doküman Bağlantıları (Git İçi Göreceli Bağlantılar)

- [`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md) — **Ana Mimari, Teknoloji Ağacı, Kurallar ve `Faz 0..7` Geliştirme Planı**
- [`docs/test-raporlari/faz0-raporu.md`](docs/test-raporlari/faz0-raporu.md) — **Faz 0 Test ve Kalite Kapısı Raporu**
- [`docs/test-raporlari/faz1-raporu.md`](docs/test-raporlari/faz1-raporu.md) — **Faz 1 Test ve Kalite Kapısı Raporu (`T06`–`T10`)**
- [`docs/test-raporlari/faz2-raporu.md`](docs/test-raporlari/faz2-raporu.md) — **Faz 2 Test ve Kalite Kapısı Raporu (`T11`–`T15`)**

---

## 2. Tamamlanan İşler Geçmişi (`Devir #001` – `Devir #003`)

### Devir #003 — Faz 2 (Üçlü AI Orkestratör, `1536px` Dekupe, `GhostPreview` & Görsel Q&A)
1. **Backend AI Yönetmen & Alfa Arıtma (`apps/api/agent/`, `apps/api/vision/`, `apps/api/routers/agent_router.py`):**
   - `vision/alpha_refine.py`: OpenCV `distanceTransformWithLabels` kenar renk arındırma ve alfa kenar yumuşatma (`T12`).
   - `agent/mcp_tools.py`: `13` editör komutunu OpenAI/MCP tool JSON şemasına çeviren ve doğrulayan kayıt defteri (`T13`).
   - `agent/orchestrator.py`: 3 vitesli yönlendirme (`light -> fast / smart / expert`), `GhostPatch` üretimi, WebSocket anlık görüntü doğrulaması ve `AIRequestLog` kaydı (`T14`).
   - `agent/visual_qa.py` & `routers/agent_router.py`: `POST /api/agent/chat`, `POST /api/agent/qa` ve `WS /ws/session/{project_id}` uç noktaları (`apps/api/main.py` içine bağlandı).
   - Doğrulama: `test_faz2_agent.py` **5/5 PASS** (toplam `pytest 18/18 PASS`).
2. **İstemci Dekupe, GhostPreview & Yönetmen UI (`apps/web/src/`):**
   - `workers/aiCutout.worker.ts`: `4000x3000` girdi dahil `<= 1536px` RAM/VRAM tavanı + orijinal boyuta maske uygulama (`T11`).
   - `engine/commands/GhostPreviewManager.ts`: Yalıtılmış kum havuzunda `GhostPatch` önizlemesi, ret sonrası sıfır hash değişimi ve onayda atomik `CommandBus` yürütmesi (`T14`).
   - `services/wsClient.ts`, `store/useAgentStore.ts`, `engine/tools/RegionAskTool.ts` (`Q` kısayolu), `components/panels/LeftDirectorPanel.tsx`, `apiClient.ts`, `App.tsx`: Uçtan uca yönetmen sohbeti ve bölgesel Q&A (`T15`).
   - Doğrulama: `faz2CutoutGhost.test.ts` **5/5 PASS**, `faz2Ui.test.tsx` **2/2 PASS** (toplam `vitest 29/29 PASS`).

### Devir #002 — Faz 1 & Devir #001 — Faz 0
- **Faz 1:** `SkiaRenderer`, `VectorPathEngine`, `TextWarpEngine`, `CommandBus`, `ToolManager`, `useStudioStore`, `project_router.py`, Obsidian Dark Studio UI.
- **Faz 0:** Docker PostgreSQL 16 (`127.0.0.1:5439`), Alembic 9 tablo, 5'li loglama, `AntigravityProxyClient` (3 vitesli model kurulumu).

---

## 3. Yarım Kalan / Kullanıcı Tarafından Henüz Test Edilmemiş Noktalar

1. **`.env` İçindeki Gerçek Proxy Anahtarı:** Lokal `.env` dosyasında `ANTIGRAVITY_PROXY_KEY=CHANGE_ME` şablonu yer almaktadır (`localhost:8045` erişilebilir durumda; canlı LLM/VLM/Image çıktıları için kullanıcı gerçek anahtarı girebilir, tüm otomatik testler `MockTransport` ile %100 geçmektedir).

---

## 4. Bilinen Kısıtlar & Dikkat Edilecekler

- `apps/api` geliştirme komutları mutlaka `apps/api/.venv/Scripts/...` ve `PYTHONPATH=apps` ile çalıştırılmalıdır.
- Swarm worker'larında `flash`/`flash_lite` yasaktır; `gemini-4-hydrogen-high` ve `gemini-4-neon-high` kullanılmaktadır.

---

## 5. Sıradaki İlk İş (`Faz 3`)

- **[`docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md`](docs/DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)** Bölüm 5'teki **FAZ 3 — Renk Kodlu Eskiz (`K`), 2 Kademeli Katmanlı Işık Uyumu (`CIE-LAB`/`SkSL` + AI) & Akıllı Katman Ayırıcı (`Extract–Erase–Complete`)** aşamasını (`T16`–`T20`) uygulamak.
