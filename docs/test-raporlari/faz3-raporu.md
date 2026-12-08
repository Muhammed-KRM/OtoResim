# OtoResim — Faz 3 Test ve Kalite Kapısı Raporu (`T16`–`T20`)

- **Tarih:** `2026-12-08`
- **Aşama:** Faz 3 — Renk Kodlu Eskiz (`K`), 2 Kademeli Katmanlı Işık Uyumu (`CIE-LAB`/`SkSL` + AI) & Akıllı Katman Ayırıcı (`Extract–Erase–Complete`)
- **Ortam:** Windows 11, PostgreSQL 16 (`127.0.0.1:5439`), Python 3.12.16 (`.venv`), Node 26 / React 19 / Vite 6

---

## 1. Test Matrisi Özeti (`T16`–`T20`)

| Test Kimliği | Kapsam | Dosya | Sonuç |
| :--- | :--- | :--- | :--- |
| **`T16`** | `vision/color_sketch_parser.py`: Kırmızı/Yeşil/Mavi eskizden 2 nesne maskesi + dar `bbox` + yönlü `light_angle_deg` çıkarımı | `apps/api/tests/test_faz3_sketch_relight.py` | **GEÇTİ** (4/4 içinde) |
| **`T17`** | `vision/deterministic_relight.py` + `LiveRelightShader.ts` + `RelightControlsSection.tsx`: CIE-LAB medyan sıcaklık transferi, tam alfa koruması ve `0 ms` canlı shader/Canvas2D | `apps/api/tests/test_faz3_sketch_relight.py`, `apps/web/src/tests/faz3VisionUi.test.ts` | **GEÇTİ** |
| **`T18`** | `vision/ai_relight.py`: 2 görselli `gemini-3.1-flash-image` çağrısı sonrası orijinal alfa kanalının sıfır kayıpla yeniden uygulanması + `AIRequestLog` | `apps/api/tests/test_faz3_sketch_relight.py` | **GEÇTİ** |
| **`T19`** | `vision/deterministic_fill.py`: Düz duvar / pürüzsüz gökyüzünde `complexity_score < THRESHOLD` -> OpenCV TELEA (`0` AI çağrısı) | `apps/api/tests/test_faz3_decompose.py` | **GEÇTİ** (5/5 içinde) |
| **`T20`** | `vision/layer_decomposer.py` + `vision_router.py`: Karmaşık dokuda `1.6x` bağlam kırpımı + kesilen nesnede `0 diff` piksel koruması (`np.array_equal`) | `apps/api/tests/test_faz3_decompose.py` | **GEÇTİ** |

---

## 2. Doğrulama Komutları ve Ham Sonuçlar

1. **Backend Lint (`ruff`):**
   - Komut: `.\apps\api\.venv\Scripts\ruff.exe check apps\api`
   - Sonuç: `All checks passed!` (0 hata)
2. **Backend Test Paketi (`pytest`):**
   - Komut: `.\apps\api\.venv\Scripts\pytest.exe -v`
   - Sonuç: `27 passed, 1 warning in 3.70s`
3. **TypeScript Sıkı Tip Kontrolü (`npm run typecheck`):**
   - Sonuç: `@otoresim/shared-schema` + `@otoresim/web` **0 hata**
4. **Frontend Birim ve Entegrasyon Testleri (`npm test`):**
   - `@otoresim/shared-schema`: `3 passed`
   - `@otoresim/web`: `30 passed` (`6` dosya: `skiaEngines.test.ts`: 11, `commandBus.test.ts`: 6, `faz2CutoutGhost.test.ts`: 5, `faz3VisionUi.test.ts`: 4, `app.test.tsx`: 2, `faz2Ui.test.tsx`: 2) — Toplam **33/33 test geçti**
5. **Production Bundle (`npm run build:web`):**
   - Sonuç: `✓ 2266 modules transformed`, `✓ built in 4.86s`
6. **Canlı PostgreSQL 16 (`127.0.0.1:5439`) & Sabit Yol Taraması:**
   - `GET /api/health` -> `200 OK`, `PG_SMOKE: OK`
   - `apps/api` ve `apps/web/src` sabit sürücü/kullanıcı yolu taraması: **0 eşleşme**
