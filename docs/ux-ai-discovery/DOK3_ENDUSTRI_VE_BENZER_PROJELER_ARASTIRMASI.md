# DOK3 — Endüstri, Benzer Projeler ve Literatür Araştırması (Başkaları Nasıl Yapmış?)

> **Doküman Seti:**
> [DOK1 (Hedef & Gereksinimler)](./DOK1_HEDEF_VE_GEREKSINIMLER.md) · [DOK2 (Mevcut Kod Debug & Akış)](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md) · **DOK3 (Endüstri & Benzer Projeler)** · [DOK4 (Adım Adım Geliştirme Planı)](./DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)

---

## 1. İncelenen Lider Ürünler ve Mimariler

Modern yapay zekâ destekli tasarım ve arayüz üretim araçları (2025–2026) şu beş ortak tasarım desenini standartlaştırmıştır:

| Platform / Yaklaşım | Çözdüğü Problem | Uyguladığı Temel Mekanizma | OtoResim İçin Çıkarım |
| :--- | :--- | :--- | :--- |
| **v0 (Vercel) / Lovable** | Belirsiz isteklerde hatalı üretim & kör bekleme | **Plan-First / Clarify-First:** Üretime geçmeden önce kısa özet + tıklanabilir seçenek çipleri; işlem sırasında anında **Stop** butonu ve metni kutuya geri koyma. | `advice_discover` niyetinde `tool_calls` kapatılmalı; tıklanabilir seçenek çipleri (`clarificationOptions`) ve `AbortController` tabanlı **Durdur** butonu eklenmeli. |
| **Figma AI / First Draft** | Sol sohbet ile sağ özellik paneli arasındaki kopukluk | **Tek Kaynaklı Durum (Single Source of Truth):** Sohbetten çıkan renk/metin değişiklikleri doğrudan seçili bileşen ve sağ inspector ile senkronize olur; teknik jargon gösterilmez. | Sohbette marka adı/HEX tespit edildiğinde `LogoStudioPanel` parametreleri senkronize edilebilmeli; `GhostPatch` gibi iç terimler kullanıcıya *"Tasarım Önizlemesi"* olarak sunulmalı. |
| **Canva Magic Studio / Looka** | Kullanıcının verdiği ana rengin kaybolması | **Renk Rolü Kilitleri:** Kullanıcı rengini seçer, sistem bunu ya *Ana Marka Rengi (Vurgu)* ya da *Zemin Rengi* rolüne kilitleyip kontrastlı tamamlayıcılar üretir. | `LogoStudioPanel` içinde `#E8B204` gibi kullanıcı rengini koruyan **Renk Rolü Seçici** (`Ana Vurgu %30/%10` vs. `Zemin %60`) ve WCAG kontrast uyarısı eklenmeli. |
| **Adobe Express / Firefly** | Önizleme ile kalıcı durumun karışması ve "bozulur mu?" korkusu | **Yüzer Önizleme Çubuğu + Undo Toast:** Önizleme tuval üstünde net çerçeveyle ayrışır; her uygulanan eylemde alt kısımda tek tık **Geri Al** bildirimi çıkar. | Tuval üstünde **`Önizleme Modu — [Uygula] [Vazgeç]`** yüzer barı ve `CommandBus` sonrası 6 sn'lik **Geri Al** toast'u kullanılmalı. |
| **Photoshop / Penpot Katman Motorları** | Arka plan şeklinin üstteki nesneleri kapatması | **Semantik Z-Order Kuralları:** `Background` / tam tuval katmanları otomatik olarak en alt katman yuvasına (`index 0`) sabitlenir. | `build_ghost_patch` ve `CommandBus`, `background`/`backdrop` veya tuvalin ≥%85'ini kaplayan dolgu şekillerini otomatik olarak en alta sıralamalı. |

---

## 2. AI Orkestrasyon ve İstek İptali Kalıpları

### 2.1. İki Aşamalı Niyet Kapısı (Intent-Gated Tool Calling)
Endüstride "Agentic UI" sistemlerinde (LangGraph, OpenAI Assistants, Claude Tool Use en iyi pratikleri):
- Her turda tüm araç şemalarını (`to_openai_tools()`) modele vermek yerine, hafif niyet sınıflandırıcı çıktısına göre **araç seti koşullu açılır**:
  - `advice_discover` / `chat` → `tools = None` (Model sadece sohbet eder, soru sorar ve yapılandırılmış seçenek çipleri üretir; tuvale sıfır yan etki).
  - `edit` → `tools = to_openai_tools()` + **zorunlu kısa açıklama kuralı** (`reply` asla boş kalmaz).

### 2.2. İstemci İptali ve Maliyet / Gecikme Azaltma
- **Boş Tuval Optimizasyonu:** `layers.length === 0` iken tuvalin boş `1920x1080` PNG görüntüsünü base64 olarak göndermek gereksiz token, bellek ve gecikme üretir (`135.9 sn` timeout vakasındaki ana etkenlerden biri). Boş tuvalde yalnızca `sceneJson` (`width`, `height`, `layerCount: 0`) yeterlidir.
- **İptal + Geri Yükleme:** `fetch(..., { signal: abortController.signal })` kesildiğinde kullanıcı mesajı `input` alanına iade edilir; böylece kullanıcı yanlış moda yazdığı uzun prompt'u yeniden yazmak zorunda kalmaz.

---

## 3. OtoResim İçin Önerilen Hedef Mimari Özeti

1. **Hız & Güvenilirlik:** Boş tuvalde `snapshotBase64` atlanır; gerçek WebSocket `step_progress` (veya aşama zamanlayıcısı) ile `%20` donması biter; `Durdur` butonu her an isteği keser.
2. **Keşif Öncelikli Diyalog:** *"Nasıl bir logo yapabilirim?"* sorusunda AI önce tarz/renk/ikon soruları + tıklanabilir çipler sunar; sadece *"Şunu üret / çiz"* onayıyla GhostPatch oluşturur.
3. **Z-Order & Sade Önizleme:** Arka plan katmanları otomatik `index 0`'a iner; kullanıcı teknik terim yerine tuval üstünde net **"Önizleme Modu: [Değişiklikleri Uygula] [Vazgeç]"** görür.
4. **Tek Kaynak Senkronu:** Sohbet ↔ Logo Stüdyosu arasında marka adı & HEX renk senkronu + **Ana Renk Rolü (%30 Vurgu vs. %60 Zemin)** + **Geri Al** toast'u sağlanır.
