# OtoResim — Faz 2 Test ve Kalite Kapısı Raporu (`T11`–`T15`)

- **Tarih:** `2026-12-08`
- **Aşama:** Faz 2 — Üçlü AI Yönetmen Orkestratörü (`MCP` + 3 Vitesli Proxy), İstemci İçi `1536px` Dekupe, `GhostPreview` ve Görsel Q&A (`Q`)
- **Ortam:** Windows 11, PostgreSQL 16 (`127.0.0.1:5439`), Python 3.12.16 (`.venv`), Node 26 / React 19 / Vite 6

---

## 1. Test Matrisi Özeti (`T11`–`T15`)

| Test Kimliği | Kapsam | Dosya | Sonuç |
| :--- | :--- | :--- | :--- |
| **`T11`** | `aiCutout.worker.ts`: `4000x3000` görselde `<= 1536px` küçültme (`1536x1152`) ve tam çözünürlüklü alfa maskesi uygulaması | `apps/web/src/tests/faz2CutoutGhost.test.ts` | **GEÇTİ** (5/5 içinde) |
| **`T12`** | `vision/alpha_refine.py`: OpenCV `distanceTransformWithLabels` ile kenar halo temizliği & alfa kenar arıtma | `apps/api/tests/test_faz2_agent.py` | **GEÇTİ** (5/5 içinde) |
| **`T13`** | `agent/mcp_tools.py`: Tüm `13` editör komutunun OpenAI/MCP JSON şeması dönüşümü ve geçersiz parametre reddi | `apps/api/tests/test_faz2_agent.py` | **GEÇTİ** (5/5 içinde) |
| **`T14`** | `orchestrator.py` + `GhostPreviewManager.ts`: 3 vitesli yönlendirme, `GhostPatch` aşamalı önizleme, ret sonrası sıfır hash değişimi, onayda atomik `CommandBus` işleme | `apps/api/tests/test_faz2_agent.py`, `apps/web/src/tests/faz2CutoutGhost.test.ts`, `apps/web/src/tests/faz2Ui.test.tsx` | **GEÇTİ** |
| **`T15`** | `visual_qa.py` + `RegionAskTool.ts` + `LeftDirectorPanel.tsx`: `Q` Bölge Sor (`globalPngB64` + `cropPngB64` + `regionLayersJson`) + `Öneriyi Uygula` akışı | `apps/api/tests/test_faz2_agent.py`, `apps/web/src/tests/faz2Ui.test.tsx` | **GEÇTİ** (2/2 UI + backend) |

---

## 2. Doğrulama Komutları ve Ham Sonuçlar

1. **Backend Lint (`ruff`):**
   - Komut: `.\apps\api\.venv\Scripts\ruff.exe check apps\api`
   - Sonuç: `All checks passed!` (0 hata)
2. **Backend Test Paketi (`pytest`):**
   - Komut: `.\apps\api\.venv\Scripts\pytest.exe -v`
   - Sonuç: `18 passed, 1 warning in 2.75s` (Faz 0+1 13 test + Faz 2 `test_faz2_agent.py` 5 test)
3. **TypeScript Sıkı Tip Kontrolü (`npm run typecheck`):**
   - Sonuç: `@otoresim/shared-schema` + `@otoresim/web` **0 hata** (çıkış kodu `0`)
4. **Frontend Birim ve Entegrasyon Testleri (`npm test`):**
   - `@otoresim/shared-schema`: `3 passed` (`schema.test.ts`)
   - `@otoresim/web`: `26 passed` (`skiaEngines.test.ts`: 11, `commandBus.test.ts`: 6, `faz2CutoutGhost.test.ts`: 5, `app.test.tsx`: 2, `faz2Ui.test.tsx`: 2) — Toplam **29/29 test geçti**
5. **Production Bundle (`npm run build:web`):**
   - Sonuç: `✓ 2264 modules transformed`, `✓ built in 7.06s`
6. **Canlı PostgreSQL 16 (`127.0.0.1:5439`) & Sabit Yol Taraması:**
   - `GET /api/health` -> `200 OK` (`dbConnected: True, proxyReachable: True`), `PG_SMOKE: OK`
   - `apps/api` ve `apps/web/src` mutlak yol taraması: **0 eşleşme**
