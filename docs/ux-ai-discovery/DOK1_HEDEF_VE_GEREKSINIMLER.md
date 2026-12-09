# DOK1 — Hedef ve Gereksinim Dokümanı: UX, İstek İptali, Etkileşimli AI Keşif ve Panel Senkronizasyonu

> **Doküman Seti:**
> **DOK1 (Hedef & Gereksinimler)** · [DOK2 (Mevcut Kod Debug & Akış)](./DOK2_MEVCUT_KOD_DEBUG_VE_AKIS_RAPORU.md) · [DOK3 (Endüstri & Benzer Projeler)](./DOK3_ENDUSTRI_VE_BENZER_PROJELER_ARASTIRMASI.md) · [DOK4 (Adım Adım Geliştirme Planı)](./DOK4_ADIM_ADIM_GELISTIRME_PLANI.md)

---

## 1. Amaç ve Problem Tanımı

Canlı kullanıcı testlerinde (`127.0.0.1:5175`) tespit edilen temel kullanıcı deneyimi (UX) ve yapay zeka orkestrasyon sorunlarını kalıcı olarak çözmek istiyoruz:

1. **İstek İptali ve Geri Alma Eksikliği:** Kullanıcı yanlış moda veya yanlış mesajla AI isteği gönderdiğinde isteği durduramıyor; ilerleme çubuğu `%20 İstek hazırlanıyor` aşamasında takılı kalıyor ve boş `1920x1080` tuval görüntüsü yüzünden istekler 45–135 sn zaman aşımına düşebiliyor.
2. **Soru Sormadan Doğrudan Üretim:** Kullanıcı *"nasıl bir logo yapabilirim"* gibi fikir/öneri sorduğunda bile AI hemen 12 komutluk bir yama üretiyor ve açıklama yerine sadece *"AI tasarım yaması"* yazıyor.
3. **Katman Sıralaması (Z-Order) Tuzağı:** AI arka plan dikdörtgenini en son eklediğinde tüm logo/yazı katmanları tek renkli arka plan karesinin altında kalarak tuvali düz tek renk gibi gösteriyor.
4. **Sol Sohbet ↔ Sağ Stüdyo Kopukluğu:** Sohbette yazılan marka adı (`Masabaşı Kulübü`) ve renk (`#E8B204`) sağdaki Logo Tasarım Stüdyosu'na yansımıyor; sağ panel kendi varsayılan `#2563EB` mavisi ve `OtoResim` metniyle kalıyor.
5. **Ana Renk Rolü Eksikliği:** Kullanıcının verdiği ana renk, 60-30-10 paletinde her senaryoda korunmuyor; kullanıcının renginin *Zemin (%60)* mi yoksa *Logo/Vurgu (%30/%10)* mu olacağı seçilemiyor.
6. **Korku Yaratan Karmaşık / Teknik Arayüz:** Ekranda aynı anda *"GhostPatch Önizleme"*, *"VLM Doğrulaması: İnceleme Önerilir"* gibi geliştirici jargonu ve tıklanınca ne olacağı belirsiz kartlar bulunuyor; kullanıcı *"bir şeye bassam başka şey bozulacak"* endişesi yaşıyor.

---

## 2. İş Paketleri ve Kapsam

| İş Paketi | Başlık | Kısa Tanım |
| :--- | :--- | :--- |
| **İP-1** | **İstek İptali, Geri Alma & Hızlandırma** | `AbortController` ile anında durdurma, iptal edilen metni girdi kutusuna geri koyma, boş tuvalde gereksiz PNG göndermeme, gerçek aşama ilerlemesi. |
| **İP-2** | **Etkileşimli Keşif (Clarify-First) AI Akışı** | Öneri/fikir sorularında tuvale dokunmadan kısa sorular + tıklanabilir seçenek çipleri sunma; kullanıcı onayladığında üretime geçme. |
| **İP-3** | **Z-Order Koruması & Sade Önizleme UX** | Arka plan katmanlarını otomatik en alta (`index 0`) kilitleme, tuval üstünde sade *"Önizleme Modu: [Uygula] [Vazgeç]"* barı, teknik jargonun gizlenmesi. |
| **İP-4** | **Sohbet ↔ Sağ Stüdyo Senkronu & Renk Rolü** | Sohbetten çıkan marka adı/HEX renginin Logo Stüdyosu'nu güncellemesi; 60-30-10 içinde kullanıcının ana rengini koruyan *Vurgu vs. Zemin* rolü seçimi. |
| **İP-5** | **Güvenli Geri Al (Undo Toast) & Mod Rehberi** | Kart veya yama uygulandığında *"Uygulandı — [Geri Al]"* bildirimi ve yanlış moda yazıldığında tek tıkla moda geçiş önerisi. |

---

## 3. Beklenen Kullanıcı Deneyimi ve İş Kuralları

### 3.1. İstek İptali ve Geri Alma (İP-1)
- AI yanıt üretirken **Gönder** butonu yerini kırmızı/belirgin bir **Durdur** butonuna (`Esc` kısayolu destekli) bırakır.
- Kullanıcı **Durdur**'a bastığında:
  1. Tarayıcı `AbortController.abort()` ile HTTP/WS isteğini anında keser.
  2. İptal edilen kullanıcı mesajı sohbet geçmişinden temizlenir ve **düzenlenebilir şekilde tekrar mesaj kutusuna** yerleştirilir.
  3. Sunucu tarafında tamamlanmamış yama asla tuvale veya `pendingPatch` durumuna yazılmaz.
- Boş tuvalde (`layers.length === 0`) frontend `1920x1080` boş PNG (`snapshotBase64`) üretip göndermez; yalnızca tuvalde katman varken (veya küçültülmüş önizleme gerektiğinde) görsel eklenir.

### 3.2. Etkileşimli Keşif / Clarify-First (İP-2)
- Niyet sınıflandırıcı (`intent`) artık 4 sınıf döndürür: `advice_discover` (öneri/fikir sorusu), `edit` (doğrudan tuvale uygula), `qa` (tuval sorusu), `chat` (genel sohbet).
- `advice_discover` durumunda:
  - AI **kesinlikle `tool_calls` / GhostPatch üretmez**.
  - En fazla 3–4 maddelik netleştirici soru sorar ve tıklanabilir **seçenek çipleri (`clarificationOptions`)** döndürür (ör. `Tarz: Minimalist Geometrik`, `Zemin: Koyu Lacivert + Altın Sarısı Logo`, `Simge: Zar / Altıgen Kalkan`).
  - Kullanıcı çiplere tıkladığında seçimler birleştirilip sohbet kutusuna veya doğrudan onay adımına aktarılır.
- AI yama ürettiğinde (`tool_calls` varken) asla boş metin veya yalnızca `"AI tasarım yaması"` dönmez; ne çizdiğini ve nedenini 1–2 net Türkçe cümleyle açıklar.

### 3.3. Z-Order Koruması ve Sade Önizleme Arayüzü (İP-3)
- `background` veya `backdrop` semantik rolüne sahip ya da tuval alanının ≥%85'ini kaplayan düz dolgu şekil komutları `build_ghost_patch` ve `CommandBus` içinde otomatik olarak **en alt katman sırasına (`toIndex: 0` / ilk eklenen)** zorlanır.
- Kullanıcı arayüzünde *"GhostPatch Önizleme"* ve *"VLM Doğrulaması: İnceleme Önerilir"* ifadeleri yerine sade Türkçe ifadeler kullanılır:
  - Kart başlığı: **`Tasarım Önizlemesi`**
  - Durum etiketi: **`Onayınızı Bekliyor`** (hata varsa sade uyarı)
  - Butonlar: **`Değişiklikleri Uygula`** / **`Vazgeç`**
- Tuvalin üst orta kenarında yüzer bir **`Önizleme Modu — Henüz kaydedilmedi [Uygula] [Vazgeç]`** çubuğu görünür.

### 3.4. Sohbet ↔ Sağ Panel Senkronu ve Ana Renk Rolü (İP-4)
- Sohbet mesajından veya AI yanıtından marka adı ve HEX renkleri çıkarıldığında Logo Stüdyosu otomatik güncellenebilir veya tek tıkla **"Logo Stüdyosuna Aktar"** eylemi sunulur.
- `LogoStudioPanel` varsayılan olarak nötr bir palet + kullanıcının seçtiği rengi **%100 koruyan** 3 renk rolü sunar:
  1. **Ana Logo / Vurgu Rengi (%30 / %10):** Seçilen renk (ör. `#E8B204` altın sarısı) logo/ikon ve başlıkta, zemin ise yüksek kontrastlı koyu antrasit/lacivert veya kırık beyazda kalır.
  2. **Zemin Rengi (%60):** Seçilen renk arka planı oluşturur, logo koyu/açık yüksek kontrastlı renk alır.
  3. **Tamamlayıcı Üçlü:** Seçilen ana renk etrafında 60-30-10 uyumlu ikincil ve vurgu tonları üretilir.

### 3.5. Güvenli Geri Alma ve Yanlış Mod Koruması (İP-5)
- Herhangi bir stil kartı veya AI tasarımı uygulandığında sağ/alt kısımda 6 saniyelik **`"Tasarım uygulandı — [Geri Al]"`** bildirimi görünür; tek tıkla `CommandBus.undo()` çalışır.
- Kullanıcı `Serbest` moddayken logo/karakter/video kapak anahtar kelimeleriyle mesaj yazarsa, sohbet içinde isteği engellemeden nazik bir yönlendirme çipi çıkar: *"İsterseniz Logo Stüdyosu sekmesine geçip vektör katmanlı taslak açabilirsiniz."*

---

## 4. Kabul Kriterleri (Özet)

1. **İptal:** Çalışan bir AI isteği sırasında **Durdur** tıklandığında ≤100 ms içinde istek kesilir, mesaj kutuya geri döner, tuvale hiçbir hayalet katman sızmaz.
2. **Performans:** Boş tuvalde sohbet isteği `snapshotBase64` taşımaz; yanıt süresi normal metin isteği süresine (5–15 sn) iner.
3. **Keşif:** *"Nasıl bir logo yapabilirim?"* sorusunda 0 `tool_call` üretilir; en az 2 netleştirici soru + tıklanabilir seçenek çipi döner.
4. **Z-Order:** Arka plan dikdörtgeni içeren çok katmanlı AI yamasında arka plan katmanı her zaman `index 0` konumunda kalır, üstteki yazı/ikon katmanları görünür olur.
5. **Renk Koruma:** `#E8B204` girildiğinde 60-30-10 paletinde `#E8B204` birebir yer alır; WCAG kontrast uyarısı doğru hesaplanır.
6. **Sade Dil:** Ana stüdyo arayüzünde `GhostPatch` veya `VLM Doğrulaması` gibi teknik iç terimler son kullanıcıya ham olarak gösterilmez.
