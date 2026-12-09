# DOK2 — Mevcut Kod Debug ve Akış Raporu (Şu Anki Sistem Nasıl Çalışıyor?)

> **Doküman Seti:**
> [DOK1 (Hedef & Gereksinimler)](./DOK1_HEDEF_VE_GEREKSINIMLER.md) · **DOK2 (Mevcut Kod Debug & Akış)** · [DOK3 (Endüstri & Benzer Projeler)](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) · [DOK4 (Adım Adım Geliştirme Planı)](./DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)

---

## 1. Canlı Gözlem Özeti (09.12.2026 Kullanıcı Testleri)

Kullanıcının `http://127.0.0.1:5175` üzerinden yaptığı iki gerçek testte PostgreSQL (`function_trace_logs`, `ai_request_logs`, `system_logs`) kayıtları incelenmiş ve iki ayrı kök neden doğrulanmıştır:

| Test Saati | `correlation_id` | Gerçekleşen Akış & Süre | Sonuç / Belirti |
| :--- | :--- | :--- | :--- |
| **09:59:40 → 10:01:56** | `ui-f2b08c4b-c80b-4009-a2dc-2ea14a09f25d` | 1) `gemini-3.5-flash-lite`: `1.293 sn` (`200 OK`)<br>2) `gemini-3.8-flash-tiered`: `135.923 sn` (`retry_count=2`, `http_status=0`) | `%20 İstek hazırlanıyor` ekranında 137 sn bekleyip zaman aşımıyla `FAIL` oldu. |
| **10:06:52 → 10:07:26** | `ui-ad4faf84-34c1-4721-ac30-93eb0da9fca9` | 1) `gemini-3.5-flash-lite`: `1.203 sn` (`200 OK`)<br>2) `gemini-4-neon-medium`: `34.514 sn` (`200 OK`) | Sohbette yalnızca *"AI tasarım yaması"* yazdı; tuvalde 12 katmanlı önizleme düz sarı göründü. |

---

## 2. Adım Adım Mevcut Çağrı Zinciri ve Kod Analizi

### 2.1. İstek Gönderimi, İptal Eksikliği ve Sabit `%20` İlerleme
- **Dosya / Fonksiyon:** `apps/web/src/App.tsx` → `handleSendAgentMessage` (satır 542–604)
- **Akış:**
  1. Satır 546–547'de `store.setLoading(true)` ve `store.setProgress('İstek hazırlanıyor', 20)` atanır.
  2. Satır 550–558'de `canvasRef.current?.toDataURL('image/png')` çağrılır. **Sorun:** Tuval tamamen boş olsa bile (`studio.document.layers.length === 0`) tam `1920x1080` PNG `snapshotBase64` üretilip istek yüküne eklenir.
  3. Satır 561–567'de `apiClient.agentChat(...)` çağrılır. `apps/web/src/services/apiClient.ts` (satır 345–373) tekil `POST /api/agent/chat` isteği atar ve **`AbortSignal` parametresi almaz**.
  4. **Sonuç:** WebSocket `/ws/session/{projectId}` üzerinden `step_progress` gelmediği için arayüz işlem bitene kadar `%20 İstek hazırlanıyor` yazısında kilitlenir; kullanıcının isteği kesebileceği bir **Durdur** mekanizması yoktur.

### 2.2. Backend Timeout ve Çoklu Ortam Gecikmesi
- **Dosya / Fonksiyon:** `apps/api/config.py` (satır 57) ve `apps/api/providers/antigravity_proxy.py` (satır 28–47)
- **Mevcut Ayar:** `proxy_timeout_sec: float = Field(default=45.0, ge=5.0, le=300.0)`
- **Sorun:** `AntigravityProxyClient` başarısız/yavaş isteklerde `retry_count = 2` (toplam 3 deneme) yapar. Boş tuval `1920x1080` PNG + 13 tool şeması `gemini-3.8-flash-tiered` modeline gittiğinde 45 sn aşılırsa `45 × 3 ≈ 135.9 sn` sonunda hata fırlatır.

### 2.3. Öneri Sorularında Zorunlu `tool_calls` ve `"AI tasarım yaması"` Sorunu
- **Dosya / Fonksiyon:** `apps/api/agent/orchestrator.py` → `_DIRECTOR_SYSTEM_PROMPT` (satır 23–27), `_INTENT_SYSTEM_PROMPT` (satır 29–32), `DesignDirectorOrchestrator.run_turn` (satır 232–344)
- **Akış:**
  1. Satır 29–32: `_INTENT_SYSTEM_PROMPT` yalnızca `"edit" | "qa" | "chat"` sınıflarını içerir; *"kullanıcı tasarım önerisi / fikir istiyor, önce soru sorulmalı"* ayrımı yoktur.
  2. Satır 23–27: `_DIRECTOR_SYSTEM_PROMPT` modele doğrudan *"13 editor aracindan (tool_calls) uygun olanlari uret"* talimatı verir.
  3. Satır 316–323: `to_openai_tools()` her turda koşulsuz olarak Proxy'ye gönderilir; dolayısıyla model sohbet sorusunda bile araç çağrısı üretmeye zorlanır.
  4. Satır 334 & `apps/api/agent/mcp_tools.py` (satır 551–581, `parse_completion_response`): Model `tool_calls` döndürüp `message.content` alanını boş bıraktığında `reply = ""` olur. `orchestrator.py` satır 339–344 bunu `f"{summary} ({len(commands)} komut)"` veya varsayılan `default_summary = "AI tasarim yamasi"` metnine düşürür. Kullanıcıya tasarım önerisi yerine sadece *"AI tasarım yaması"* görünür.

### 2.4. Düz Sarı Ekran ve Z-Order Sorunu
- **Dosya:** `apps/api/agent/mcp_tools.py` (`build_ghost_patch`, satır 458) ve `apps/web/src/App.tsx` (satır 576–589)
- **Mevcut Davranış:** Model 12 komutluk bir yama döndürdüğünde her `layer.add_shape` / `layer.add_text` komutu sırayla katman dizisinin sonuna (en üste) eklenir. Eğer model arka plan dikdörtgenini ortada/sonda üretirse, tüm önceki logo katmanları tam tuval boyutundaki `#E8B204` dikdörtgenin altında kalır.
- **UI Jargonu:** `apps/web/src/components/panels/LeftDirectorPanel.tsx` (satır 458–545) kart başlığında `"GhostPatch Önizleme"` (satır 493), rozetinde `"VLM Doğrulaması: İnceleme Önerilir"` (satır 520) yazar; tuval üzerinde önizleme modunu belirten ayrı bir kontrol çubuğu yoktur.

### 2.5. Sol Sohbet ↔ Sağ Logo Stüdyosu Kopukluğu
- **Dosya:** `apps/web/src/components/modes/LogoStudioPanel.tsx` (satır 73–90 ve 515–595)
- **Mevcut Davranış:**
  - `LogoStudioPanel` kendi lokal props/state'i (`brandName`, `computedPalette.primaryHex`) üzerinden çalışır; varsayılan kartlar (`DEFAULT_LOGO_CARDS`, satır 73–90) `#1E3A8A` / `#2563EB` mavi tonlarıyla başlar.
  - `LeftDirectorPanel` içindeki mesajlardan (`Masabaşı Kulübü`, `#E8B204`) `LogoStudioPanel` durumuna hiçbir otomatik veya tek tıkla aktarım köprüsü yoktur.
  - Renk seçici yalnızca tek bir `primaryHex` alır; seçilen rengin **%60 Zemin** mi yoksa **%30/%10 Ana Logo/Vurgu** mu olacağını kullanıcı seçemez.

---

## 3. Mevcut Kısıtların Özeti

1. **İptal / Geri Alma:** HTTP isteği `AbortSignal` desteklemiyor; iptalde mesaj kaybolma riski var; stil kartı uygulamalarında tek tık `Geri Al` toast'u yok.
2. **Gereksiz Yük:** Boş tuvalde `1920x1080` PNG yüklemesi hem gecikmeyi hem timeout riskini büyütüyor.
3. **Niyet & Diyalog:** AI keşif sorusu sormak yerine körü körüne `tool_calls` üretiyor.
4. **Görsel & Panel Tutarlılığı:** Arka plan Z-order kilidi yok; teknik jargon (`GhostPatch`, `VLM Doğrulaması`) son kullanıcıyı şaşırtıyor; sol ve sağ panel birbirinden habersiz çalışıyor.
