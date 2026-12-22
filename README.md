# VibraVision — Optik Titreşim Ölçer & Hareket Büyütme (PWA + Android App)

**VibraVision**, yalnızca telefon veya bilgisayar kamerasını (ya da galeriden yüklenen 60 FPS videoları) kullanarak insan gözünün seçemediği alt-piksel mekanik titreşimleri tespit eden, baskın frekansını (`Hz` / `RPM`) ölçen ve hareketi görsel olarak büyüten **%100 cihaz içi (sunucusuz, çevrimdışı)** bir **PWA + Yerel Android (Capacitor)** ölçüm uygulamasıdır.

- **Canlı Web / PWA:** https://resuphi.github.io/vibra-vision/
- **Otomatik Android APK Derlemeleri:** https://github.com/Resuphi/vibra-vision/actions *(son `Build VibraVision Android APK` çalışmasından `VibraVision-Android-APK` indirilebilir)*

---

## Öne Çıkan Özellikler

- **Braun / Teenage Engineering / İsviçre Ölçüm Cihazı Arayüzü:** Sıcak kırık beyaz (`#F6F6F3`), saf beyaz paneller (`#FFFFFF`), `1px` keskin kenarlıklar (`#E2E2DC`), Uluslararası Turuncu (`#E84C22`) tek vurgu rengi ve tüm sayısal ölçümlerde `JetBrains Mono` + `tabular-nums`.
- **Canlı Kamera & Sürekli Döngü Radar Modu:** 3 saniyelik tekli ölçüm (360° hassas SVG ilerleme halkası) veya ekran değişmeden arka arkaya tarama yapıp vizör üzerine canlı hedef kutusu + `Hz` / `RPM` çizen **Sürekli Döngü** modu.
- **60 FPS Galeri Video & Sentetik Doğrulama:** Telefonun kendi kamerasıyla çekilmiş 60 FPS MP4/MOV videoları analiz ederek `30 Hz`'e kadar ölçüm yapma; ayrıca sıfır riskli doğrulama için tek tıkla `5.0 Hz`, `7.0 Hz`, `12.5 Hz` ve `18.0 Hz` sentetik alt-piksel (`0.5 px`) test üreteci.
- **Bölünmüş & Ağır Çekim Canvas Oynatıcı:** Orijinal / Büyütülmüş / parmakla sürüklenebilir turuncu ayırıcılı Bölünmüş görünüm, `0.5x` / `1.0x` hız seçimi ve açılıp kapanabilir otomatik hedef kutusu.
- **Yayın Kalitesinde Grafikler & PNG Rapor:** Yüksek DPI 2B Titreşim Enerji Haritası, Zamansal Sinyal ve `0 Hz – Nyquist` FFT Frekans Spektrumu; tümünü tek dikey mühendislik raporu olarak indirme (Android'de yerel paylaşım/kaydetme penceresi).
- **Euler vs Faz (Riesz) Karşılaştırma:** Aynı kare dizisi üzerinde iki algoritmanın baskın frekans, SNR (dB), işlem süresi ve bölünmüş görüntü kıyaslaması.
- **Yerel Android Uygulaması (Capacitor):** Kamera ve titreşim izinleri, yerel dokunsal geri bildirim (`@capacitor/haptics`), `#F6F6F3` sistem durum çubuğu (`@capacitor/status-bar`), donanım geri tuşu (`@capacitor/app`), yerel PNG paylaşım (`@capacitor/filesystem` + `@capacitor/share`) ve özel geometrik adaptif uygulama ikonu.

---

## Sıfır-Sunucu Cihaz İçi Mimari

- **Tamamen İstemci Taraflı (Client-Side):** Hiçbir görüntü, video veya ölçüm verisi dış sunucuya gönderilmez; tüm DSP boru hattı saf TypeScript ve `Float32Array` tamponları üzerinde doğrudan cihazda çalışır.
- **Web Worker İzolasyonu (`src/workers/dsp.worker.ts`):** Piramit ayrıştırma, bant geçiren filtreleme, FFT ve hareket büyütme işlemleri ayrı bir Web Worker iş parçacığında yürütülür; kare tamponları bellek kopyalaması olmadan `Transferable` (`ArrayBuffer`) olarak aktarılır.
- **Çevrimdışı PWA (`vite-plugin-pwa`):** Workbox servis çalışanı tüm JS, CSS, HTML, ikon ve Worker varlıklarını önbelleğe alır; uygulama telefonun ana ekranına eklendikten sonra internet olmadan çalışır.

---

## Kullanılan Sayısal Görüntü & Sinyal İşleme Teknikleri

1. **1D Projeksiyon Tabanlı Kamera Sabitleme (`src/dsp/stabilize.ts`):**
   - Her karenin yatay (sütun ortalaması) ve dikey (satır ortalaması) 1B parlaklık projeksiyonları çıkarılır.
   - İlk kareyle normalize çapraz korelasyon ve parabolik tepe enterpolasyonu ile alt-piksel global `(dx, dy)` el/kamera kayması bulunur; yalnızca `> 0.08 px` global kaymalarda bilineer interpolasyonla ters hizalama uygulanır.
2. **Sıfır Fazlı Butterworth Bant Geçiren Filtre (`src/dsp/filter.ts`):**
   - Bilineer dönüşümle tasarlanmış 2. dereceden Butterworth yüksek geçiren + alçak geçiren biquad kaskadı kullanılır.
   - Yansıtmalı (reflected) kenar doldurma ile ileri-geri filtreleme (`filtfilt`) uygulanarak faz kayması sıfırlanır ve kesim frekansları daima Nyquist sınırının güvenli altında tutulur.
3. **Uzamsal Titreşim Enerji Haritası & Otomatik ROI (`src/dsp/detector.ts`):**
   - Kareler `Y = 0.299R + 0.587G + 0.114B` parlaklık uzayına çevrilir; her pikselin bant geçiren filtrelenmiş zaman serisinden RMS enerji haritası çıkarılır.
   - 3×3 yumuşatma, medyan/MAD tabanlı adaptif eşikleme, morfolojik kapatma (dilate → erode) ve 8-bağlı bileşen analiziyle en yüksek enerjili titreşen bölge (`autoBbox`) kullanıcı müdahalesi olmadan bulunur.
4. **8× Zero-Padded Radix-2 FFT & Parabolik Tepe Tahmini (`src/dsp/fft.ts`):**
   - Tespit edilen kutu içindeki pikseller faz polaritesi hizalanarak enerji ağırlıklı tek bir zamansal sinyalde birleştirilir.
   - DC çıkarma, Hanning pencereleme, en az `8×` uzunlukta sonraki 2'nin kuvvetine zero-padding (ör. 180 kare → 2048 nokta), saf TypeScript Radix-2 Cooley-Tukey 1D FFT ve parabolik tepe enterpolasyonu ile yüksek çözünürlüklü baskın frekans (`Hz`), `RPM` (`Hz × 60`) ve `SNR (dB)` hesaplanır.
5. **Laplacian & Riesz Piramitleriyle Hareket Büyütme (`src/dsp/pyramid.ts`, `src/dsp/magnifier.ts`):**
   - 5-tap binom çekirdeği (`[1, 4, 6, 4, 1] / 16`) ile ayrılabilir 3 veya 4 seviyeli Laplacian piramidi yalnızca `YCbCr` uzayının `Y` kanalı üzerinde kurulur; `Cb, Cr` kanalları korunur.
   - **Klasik Eulerian (`euler`):** Orta ve ince Laplacian bantlarına zamansal bant geçiren filtre uygulanıp `α` ile büyütülerek orijinal banda eklenir.
   - **Faz Tabanlı Riesz Piramidi (`phase` — Wadhwa et al., ICCP 2014):** Her Laplacian bandı için 1. dereceden Riesz bileşenleri `(Rx, Ry)` ve kareler arası kuaterniyonik faz farkları (`φ cos θ`, `φ sin θ`) çıkarılır, bant geçiren filtrelenir, genlik ağırlıklı uzamsal yumuşatma ve yumuşak sönümleme ile faz kaydırılmış bant yeniden sentezlenir.
6. **Nyquist Örnekleme Kriteri:**
   - Ölçülebilecek kuramsal üst frekans sınırı `f_Nyquist = FPS / 2` ile belirlenir (30 FPS canlı kamerada `15 Hz`, 60 FPS video/kamerada `30 Hz`).

---

## Proje Yapısı

```text
vibra-vision/
├── src/
│   ├── dsp/                 # Saf TypeScript (Float32Array) DSP çekirdeği & Vitest testleri
│   │   ├── detector.ts      # Otomatik ROI & enerji haritası
│   │   ├── fft.ts           # 8x zero-padded Radix-2 FFT & SNR
│   │   ├── filter.ts        # Sıfır fazlı Butterworth filtfilt
│   │   ├── magnifier.ts     # Klasik Eulerian & Riesz Faz hareket büyütme
│   │   ├── pyramid.ts       # 5-tap ayrılabilir Laplacian piramidi
│   │   ├── stabilize.ts     # 1D projeksiyon tabanlı kamera sabitleme
│   │   ├── synthetic.ts     # Alt-piksel (0.5 px) sentetik test üreteci
│   │   └── __tests__/       # detector.test.ts & magnifier.test.ts
│   ├── workers/
│   │   └── dsp.worker.ts    # Transferable destekli Web Worker DSP katmanı
│   ├── components/
│   │   ├── LiveScannerView.tsx   # Canlı kamera, radar döngüsü, galeri & sentetik demo
│   │   ├── ResultView.tsx        # Ölçüm kartı, skala, Euler vs Faz kıyaslama
│   │   ├── CanvasLoopPlayer.tsx  # 0.5x/1.0x & bölünmüş Canvas döngü oynatıcı
│   │   └── AnalysisCharts.tsx    # Yüksek DPI 3 grafik & PNG rapor dışa aktarma
│   └── utils/
│       ├── capture.ts       # Canlı kamera & 60 FPS video kare yakalama
│       ├── haptics.ts       # Capacitor Haptics / web titreşim katmanı
│       └── native.ts        # StatusBar, geri tuşu & Android PNG paylaşımı
├── android/                 # Capacitor 8 yerel Android projesi
├── .github/workflows/
│   ├── deploy.yml           # Otomatik GitHub Pages PWA yayını
│   └── android-apk.yml      # Otomatik Android APK derleme iş akışı
└── capacitor.config.ts
```

---

## Geliştirme ve Doğrulama Komutları

```bash
# Bağımlılıkları yükle
npm install

# Saf TypeScript DSP birim testlerini çalıştır (8 test: 7.0 Hz, 12.5 Hz, Euler & Riesz)
npx vitest run

# Production web/PWA derlemesi (dist/)
npm run build

# Web derlemesini yerel Android projesine eşitle
npm run cap:sync
```

---

## Android APK Derleme

### 1. GitHub Actions Üzerinden İndirme (En Kolay)
Depodaki `.github/workflows/android-apk.yml` iş akışı `main` dalına her push'ta DSP testlerini çalıştırır, web varlıklarını eşitler ve `app-debug.apk` paketini üretir. [Actions](https://github.com/Resuphi/vibra-vision/actions) sekmesinden son **Build VibraVision Android APK** çalışmasına girip **`VibraVision-Android-APK`** dosyasını indirerek Android telefona kurabilirsiniz.

### 2. Yerel Makinede APK Derleme (JDK 21 + Android SDK)
```bash
npm run cap:sync
cd android
# Windows (PowerShell):
.\gradlew.bat assembleDebug
# macOS / Linux:
./gradlew assembleDebug
```
Üretilen APK dosyası `android/app/build/outputs/apk/debug/app-debug.apk` konumunda oluşur.

---

## Telefonda Yerel Wi-Fi Üzerinden HTTPS ile Test Etme

Mobil tarayıcılar (`getUserMedia`) güvenlik gereği yalnızca `localhost` veya **HTTPS** üzerinden kamera izni verir. `@vitejs/plugin-basic-ssl` eklentisi geliştirme sunucusunda (`serve`) otomatik olarak etkindir:

1. Bilgisayar ve telefonun aynı Wi-Fi ağına bağlı olduğundan emin olun.
2. Geliştirme sunucusunu ağa açık başlatın:
   ```bash
   npm run dev -- --host
   ```
3. Terminalde gösterilen `https://<yerel-ip>:5173` adresini telefon tarayıcısında açıp kendinden imzalı yerel sertifikayı onaylayın.

---

## GitHub Pages Üzerinden Çevrimdışı PWA Kurulumu (Ana Ekrana Ekle)

Canlı adres: **https://resuphi.github.io/vibra-vision/**

- **iOS (Safari):** Alt menüden **Paylaş** → **"Ana Ekrana Ekle"**
- **Android (Chrome):** Sağ üst menü → **"Uygulamayı yükle"** veya **"Ana ekrana ekle"**

İlk açılıştan sonra Workbox servis çalışanı tüm dosyaları önbelleğe alır; uygulama uçak modunda bile çevrimdışı çalışır.
