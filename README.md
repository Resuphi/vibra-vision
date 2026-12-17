# VibraVision — Optik Titreşim Ölçer & Hareket Büyütme (PWA)

**VibraVision**, yalnızca telefon veya bilgisayar kamerasını (ya da galeriden yüklenen 60 FPS videoları) kullanarak insan gözünün seçemediği alt-piksel mekanik titreşimleri tespit eden, baskın frekansını (`Hz` / `RPM`) ölçen ve hareketi görsel olarak büyüten **%100 cihaz içi (sunucusuz, çevrimdışı)** bir Progressive Web App (PWA) uygulamasıdır.

---

## Sıfır-Sunucu Cihaz İçi Mimari

- **Tamamen İstemci Taraflı (Client-Side):** Hiçbir görüntü, video veya ölçüm verisi dış bir sunucuya gönderilmez; tüm DSP (Sayısal Sinyal ve Görüntü İşleme) boru hattı saf TypeScript ve `Float32Array` tamponları üzerinde doğrudan tarayıcıda çalışır.
- **Web Worker İzolasyonu (`src/workers/dsp.worker.ts`):** Piramit ayrıştırma, bant geçiren filtreleme, FFT ve hareket büyütme işlemleri ayrı bir Web Worker iş parçacığında yürütülür; kare tamponları bellek kopyalaması olmadan `Transferable` (`ArrayBuffer`) olarak aktarılır.
- **Çevrimdışı PWA (`vite-plugin-pwa`):** Workbox servis çalışanı tüm JS, CSS, HTML, ikon ve Worker varlıklarını önbelleğe alır; uygulama telefonun ana ekranına eklendikten sonra internet bağlantısı olmadan çalışır.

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
   - Ölçülebilecek kuramsal üst frekans sınırı `f_Nyquist = FPS / 2` ile belirlenir (30 FPS canlı kamerada `15 Hz`, 60 FPS video/kamerada `30 Hz`). Canlı tarayıcı kamerası 30 FPS ile sınırlı olan telefonlarda **Galeri & Demo** sekmesinden 60 FPS video yüklenerek `30 Hz`'e kadar ölçüm yapılabilir.

---

## Geliştirme ve Doğrulama Komutları

```bash
# Bağımlılıkları yükle
npm install

# Saf TypeScript DSP birim testlerini çalıştır (sentetik 7.0 Hz, 12.5 Hz, Euler & Riesz)
npx vitest run

# Production build (statik PWA çıktısı -> dist/)
npm run build
```

---

## Telefonda Yerel Wi-Fi Üzerinden HTTPS ile Test Etme

Mobil tarayıcılar (`getUserMedia`) güvenlik gereği yalnızca `localhost` veya **HTTPS** üzerinden kamera izni verir. Projede geliştirme sunucusu için `@vitejs/plugin-basic-ssl` eklentisi yalnızca `serve` modunda aktif olacak şekilde yapılandırılmıştır:

1. Bilgisayar ve telefonun aynı yerel Wi-Fi ağına bağlı olduğundan emin olun.
2. Geliştirme sunucusunu ağa açık başlatın:
   ```bash
   npm run dev -- --host
   ```
3. Terminalde gösterilen `https://<yerel-ip>:5173` adresini telefon tarayıcısında (Safari / Chrome) açın.
4. Kendinden imzalı yerel sertifika uyarısında **"Gelişmiş → Devam Et"** seçeneğini onaylayın; ardından arka kamera izni sorunsuz çalışacaktır.

---

## GitHub Pages Üzerinden Yayınlama ve Çevrimdışı Kurulum (Ana Ekrana Ekle)

`vite.config.ts` içinde `base: './'` ve `vite-plugin-pwa` yapılandırıldığı için `dist/` klasörü doğrudan herhangi bir statik sunucuda veya GitHub Pages'te çalışır:

1. Projeyi derleyin:
   ```bash
   npm run build
   ```
2. `dist/` içeriğini GitHub Pages (`gh-pages` dalı veya GitHub Actions Pages iş akışı) üzerinden HTTPS adresiyle yayınlayın.
3. Telefonunuzdan yayınlanan HTTPS bağlantısını açın:
   - **iOS (Safari):** Alt menüden **Paylaş** simgesine dokunun → **"Ana Ekrana Ekle"** seçin.
   - **Android (Chrome):** Sağ üst menüden **"Uygulamayı yükle"** veya **"Ana ekrana ekle"** seçin.
4. İlk açılıştan sonra Workbox servis çalışanı tüm dosyaları önbelleğe alır; uygulamayı uçak modunda bile tam ekran bağımsız ölçüm cihazı olarak kullanabilirsiniz.
