# OtoResim — Faz 6 Test ve Kalite Kapısı Raporu (`T27`–`T29`)

- **Tarih:** `2026-12-08`
- **Aşama:** Faz 6 — Karakter Tasarımı Modu (Renkli Poz Eskizi, Bağımsız Aksesuar Katmanı & `1.6x` Kırp-Oturt El Kavrama + Üst Parmak Maskesi)
- **Ortam:** Windows 11, PostgreSQL 16 (`127.0.0.1:5439`), Python 3.12.16 (`.venv`), Node 26 / React 19 / Vite 6

---

## 1. Test Matrisi Özeti (`T27`–`T29`)

| Test Kimliği | Kapsam | Dosya | Sonuç |
| :--- | :--- | :--- | :--- |
| **`T27`** | `crop_stitch.py` (`extract_character_pose_from_sketch`) + `CharacterModePanel.tsx`: Kırmızı Sağ Kol / Yeşil Sol Kol / Mavi Silah-Aksesuar eskiz açıları ve bağımsız `prop_sword`/`prop_accessory` katmanı | `apps/api/tests/test_faz6_crop_stitch.py`, `apps/web/src/tests/faz6CharacterMode.test.tsx` | **GEÇTİ** |
| **`T28`** | `crop_stitch.py` (`compute_context_crop_box` + `stitch_hand_grip`): `1.6x` bağlam penceresi, `12px` Gaussian feather dikiş ve `crop_box` dışındaki piksellerde **`outside_max_diff == 0`** garantisi | `apps/api/tests/test_faz6_crop_stitch.py` | **GEÇTİ** (5/5 içinde) |
| **`T29`** | `crop_stitch.py` (`extract_upper_finger_mask`) + `character_router.py`: Üst parmak örtme maskesi (`upper_finger_mask_rgba`) üretimi ve aksesuar (`prop_rgba`) katmanının bağımsız değişmezliği | `apps/api/tests/test_faz6_crop_stitch.py` | **GEÇTİ** (5/5 içinde) |

---

## 2. Doğrulama Komutları ve Ham Sonuçlar

1. **Backend Lint (`ruff`):** `All checks passed!` (0 hata)
2. **Backend Test Paketi (`pytest`):** `38 passed, 1 warning in 5.81s`
3. **TypeScript (`npm run typecheck`):** `@otoresim/shared-schema` + `@otoresim/web` **0 hata**
4. **Frontend Testleri (`npm test`):**
   - `@otoresim/shared-schema`: `3 passed`
   - `@otoresim/web`: `53 passed` (`10` dosya: `faz6CharacterMode.test.tsx`: 4 ve önceki 9 dosya 49) — Toplam **56/56 test geçti**
5. **Production Bundle (`npm run build:web`):** `✓ 2335 modules transformed`, `✓ built in 6.48s`
6. **Canlı PostgreSQL 16 (`127.0.0.1:5439`) & Sabit Yol Taraması:** `HEALTH: 200`, `PG_SMOKE: OK`, sabit yol taraması **0 eşleşme**
