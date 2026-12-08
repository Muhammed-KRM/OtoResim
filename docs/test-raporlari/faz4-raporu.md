# OtoResim — Faz 4 Test ve Kalite Kapısı Raporu (`T21`–`T23`)

- **Tarih:** `2026-12-08`
- **Aşama:** Faz 4 — `.PSD` Köprüsü (`ag-psd`), `< 2 MB` Çoklu Dışa Aktarım ve 8 Katmanlı Video Kapak Resmi Modu
- **Ortam:** Windows 11, PostgreSQL 16 (`127.0.0.1:5439`), Python 3.12.16 (`.venv`), Node 26 / React 19 / Vite 6

---

## 1. Test Matrisi Özeti (`T21`–`T23`)

| Test Kimliği | Kapsam | Dosya | Sonuç |
| :--- | :--- | :--- | :--- |
| **`T21`** | `PsdBridge.ts` + `OresimSerializer.ts`: Çok katmanlı `SceneDocument -> .PSD -> SceneDocument` gidiş-dönüşü (`8BPS`, katman sayısı, opaklık, blend modu, canlı metin & stiller) | `apps/web/src/tests/faz4PsdExport.test.ts` | **GEÇTİ** (9/9 içinde) |
| **`T22`** | `ExportPipeline.ts`: İkili arama (`0.95 -> 0.55` + çözünürlük fallback) ile garantili `< 2.097.152` bayt YouTube JPG + SVG/PNG/WebP/PDF/katman bazlı PNG | `apps/web/src/tests/faz4PsdExport.test.ts` | **GEÇTİ** (9/9 içinde) |
| **`T23`** | `thumbnailTemplates.ts` + `ThumbnailModePanel.tsx`: 8 katmanlı Arayış İmza Formatı (`ai_background`, `speaker_cutout`, `shape_banner`, `text_badge`, `text_headline_accent`, `text_headline_primary`, `frame_inner`, `frame_outer`), bağımsız katman düzenleme & export | `apps/web/src/tests/faz4ThumbnailMode.test.tsx` | **GEÇTİ** (4/4 test) |

---

## 2. Doğrulama Komutları ve Ham Sonuçlar

1. **Backend Lint (`ruff`):** `All checks passed!` (0 hata)
2. **Backend Test Paketi (`pytest`):** `27 passed, 1 warning in 5.14s`
3. **TypeScript (`npm run typecheck`):** `@otoresim/shared-schema` + `@otoresim/web` **0 hata**
4. **Frontend Testleri (`npm test`):**
   - `@otoresim/shared-schema`: `3 passed`
   - `@otoresim/web`: `43 passed` (`8` dosya: `faz4PsdExport.test.ts`: 9, `faz4ThumbnailMode.test.tsx`: 4 ve önceki 6 dosya 30) — Toplam **46/46 test geçti**
5. **Production Bundle (`npm run build:web`):** `✓ 2331 modules transformed`, `✓ built in 6.53s`
6. **Canlı PostgreSQL 16 (`127.0.0.1:5439`) & Sabit Yol Taraması:** `HEALTH: 200`, `PG_SMOKE: OK`, sabit yol taraması **0 eşleşme**
