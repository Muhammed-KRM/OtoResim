# OtoResim — Sıfır Sunucu Maliyetli (Zero-Hosting) Güvenli Tünel Rehberi

Bu rehber, OtoResim Stüdyosu'nu kendi bilgisayarınızda yerelde (`127.0.0.1:5175` + `127.0.0.1:8010`) çalıştırırken telefon, tablet veya başka bir cihazdan **bulut sunucu kiralamadan** ve **modem/router üzerinden port yönlendirme (port forwarding) açmadan** güvenli biçimde nasıl erişeceğinizi anlatır.

---

## 1. Mimari Özet: Tek Giriş Noktası ve Vite Proxy

OtoResim yerel çalışma mimarisinde iki servis yalnızca geri döngü (`127.0.0.1`) arayüzünde çalışır:

| Bileşen | Yerel Adres | Rolü |
| --- | --- | --- |
| **Web Stüdyosu (Vite / PWA)** | `http://127.0.0.1:5175` | CanvasKit/Skia tuval, arayüz ve `/api`, `/ws` proxy girişi |
| **Python Backend (FastAPI)** | `http://127.0.0.1:8010` | Proje veritabanı, AI Yönetmen, görüntü/dekupe (vision) işleme |

`apps/web/vite.config.ts` dosyası, gelen `/api/*` isteklerini `http://127.0.0.1:8010` adresine ve `/ws/*` WebSocket bağlantılarını `ws://127.0.0.1:8010` adresine otomatik olarak yönlendirir. Bu sayede:

- Dışarıya **yalnızca tek port (`5175`)** tünel üzerinden sunulur.
- FastAPI (`8010`), veritabanı ve yerel AI proxy portları (`8045`) doğrudan internete veya yerel ağa açılmaz.
- Tarayıcı aynı kaynak (same-origin) üzerinden `/api` ve `/ws` çağrısı yaptığı için ek CORS karmaşası oluşmaz.

---

## 2. Adım 1 — OtoResim'i Yerelde Başlatma

Proje kök dizininden iki ayrı terminalde Backend ve Frontend'i başlatın:

### Terminal 1: Python Backend (`127.0.0.1:8010`)
```bash
uvicorn api.main:app --app-dir apps --host 127.0.0.1 --port 8010
```

> **SQLite WAL Yedek Modu:** Harici PostgreSQL olmadan masaüstü/yerel modda çalıştırmak için `ORESIM_DATABASE_URL` ortam değişkenini göreli bir SQLite WAL yolu olarak tanımlayabilirsiniz:
> ```bash
> ORESIM_DATABASE_URL="sqlite+aiosqlite:///./data/otoresim_local.db?mode=rwc"
> ```

### Terminal 2: Web Stüdyosu (`127.0.0.1:5175`)
```bash
npm run dev:web
```

### Sağlık Kontrolü
Tarayıcıda veya terminalde proxy zincirinin çalıştığını doğrulayın:
```bash
curl http://127.0.0.1:5175/api/health
```
`"status": "ok"` (veya DB/Proxy durumu) JSON yanıtı dönüyorsa yerel sistem tünele hazırdır.

---

## 3. Adım 2 — Seçenek A: Cloudflare Tunnel (`cloudflared`)

Hızlı ve ücretsiz HTTPS tüneli için Cloudflare Tunnel kullanabilirsiniz. Modem ayarlarına dokunmanız gerekmez.

### 3.1 Hızlı Geçici Tünel (Quick Tunnel)
```bash
cloudflared tunnel --url http://127.0.0.1:5175
```

Komut çalıştıktan sonra terminalde `https://<rastgele-alt-alan>.trycloudflare.com` şeklinde geçici bir HTTPS adresi üretilir. Bu adresi telefonunuzun tarayıcısında açarak OtoResim'i kullanabilirsiniz.

### 3.2 Kalıcı Alan Adı + Zero Trust Koruması (Önerilen)
Sürekli kullanım için Cloudflare Zero Trust panelinden **Named Tunnel** oluşturup:
1. Public Hostname hedefini `http://127.0.0.1:5175` olarak tanımlayın.
2. **Cloudflare Access** politikası ekleyerek erişimi yalnızca kendi e-posta adresinize (tek kullanımlık kod / OTP) sınırlayın.

> **Not:** Quick Tunnel bağlantısı açık kaldığı sürece adresi bilen herkes erişebilir. Oturumunuz bittiğinde terminalde `Ctrl + C` ile tüneli hemen kapatın.

---

## 4. Adım 2 — Seçenek B: Tailscale (`tailscale serve`) — En Yüksek Gizlilik

Cihazlarınız arasında özel şifreli WireGuard ağı (Tailnet) kurmak istiyorsanız **Tailscale** en güvenli seçenektir; stüdyo genel internete **hiç açılmaz**, yalnızca sizin hesabınıza bağlı telefon/tabletlerden erişilir.

1. Bilgisayarınıza ve telefonunuza Tailscale kurup aynı hesapla giriş yapın.
2. Bilgisayarınızda `5175` portunu Tailnet içi HTTPS olarak yayınlayın:
   ```bash
   tailscale serve --bg http://127.0.0.1:5175
   ```
3. Durumu ve cihaz HTTPS adresini (`https://<cihaz-adi>.<tailnet>.ts.net`) görüntüleyin:
   ```bash
   tailscale serve status
   ```
4. Paylaşımı durdurmak istediğinizde:
   ```bash
   tailscale serve reset
   ```

---

## 5. Vite `/api` Proxy Güvenliği ve Host Doğrulaması

- **Loopback İzolasyonu:** `vite.config.ts` varsayılan olarak `host: '127.0.0.1'` üzerinde dinler; yerel Wi-Fi ağındaki diğer cihazlar port taramasıyla stüdyoya doğrudan ulaşamaz.
- **Sadece `/api` ve `/ws` İletimi:** Vite proxy kuralları yalnızca `/api` ve `/ws` yollarını `127.0.0.1:8010` hedefine aktarır; dosya sistemi veya farklı yerel portlara yönlendirme yapmaz.
- **Host Header Uyarısı (Geliştirme Modu):** Vite 6 geliştirme sunucusu, bilinmeyen tünel alan adlarından (`*.trycloudflare.com` veya `*.ts.net`) gelen `Host` başlıklarını güvenlik amacıyla engelleyebilir. Bu durumda tünelde `--http-host-header 127.0.0.1:5175` parametresini kullanabilir veya derlenmiş arayüzü (`npm run build:web`) sunabilirsiniz:
  ```bash
  cloudflared tunnel --url http://127.0.0.1:5175 --http-host-header 127.0.0.1:5175
  ```
- **API Anahtarları Asla İstemciye Sızmaz:** Tüm model ve AI Proxy kimlik bilgileri (`ANTIGRAVITY_PROXY_KEY`) yalnızca PC üzerindeki FastAPI backend tarafında kalır; mobil tarayıcıya aktarılmaz.

---

## 6. Sıfır Port Yönlendirme (Zero-Port-Forwarding) Güvenlik Kontrol Listesi

1. **Modem/Router port yönlendirme (NAT / UPnP) kapalı tutulmalıdır.** Hem `cloudflared` hem `tailscale` yalnızca dışarıya doğru (outbound) şifreli bağlantı kurar.
2. **Backend (`8010`) ve Proxy (`8045`) portları asla `0.0.0.0` olarak yayınlanmamalı**, daima `127.0.0.1` üzerinde bırakılmalıdır.
3. **Mobil PWA Kurulumu:** Telefon tarayıcısında (HTTPS tünel üzerinden) *"Ana Ekrana Ekle"* seçeneği ile OtoResim'i tam ekran (`standalone`) uygulama gibi kullanabilirsiniz. Service Worker (`sw.js`) yalnızca statik kabuğu önbelleğe alır; `/api/*` ve `/ws/*` trafiğini hiçbir zaman önbelleklemez.
4. **Mobil/Düşük RAM Modu:** Ekran genişliği `768px` altındaki mobil cihazlarda ağır arka plan silme (dekupe) işlemleri cihaz belleğini zorlamamak için otomatik olarak PC üzerindeki FastAPI backend'e yönlendirilir.
5. **İş Bitiminde Kapatma:** Özellikle geçici Cloudflare Quick Tunnel kullanıyorsanız çalışma bitiminde tünel sürecini sonlandırın.
