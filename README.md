# VibraVision — Sabit Görünen Nesnelerin Görüntü İşleme Yöntemleri Kullanılarak Titreşimlerinin Görselleştirilmesi

- **Ders:** YMH463 — Sayısal Görüntü İşleme
- **Öğrenci:** Emir Suphi Boztoğan (`235541017`)
- **Proje Konusu:** Sabit görünen nesnelerin görüntü işleme yöntemleri kullanılarak titreşimlerinin görselleştirilmesi
- **Amaç:** Sabit bir kamera veya telefonla çekilen videolardaki çıplak gözle fark edilemeyen küçük titreşimlerin hareket büyütme ve görüntü işleme teknikleriyle görünür hale getirilmesi ve frekansının (`Hz` / `RPM`) hesaplanması.

**VibraVision**, yalnızca telefon veya bilgisayar kamerasını (ya da galeriden seçilen 60 FPS videoları) kullanarak insan gözünün seçemediği alt-piksel mekanik titreşimleri tespit eden, baskın frekansını (`Hz` / `RPM`) ölçen ve hareketi görsel olarak büyüten **%100 cihaz içi (sunucusuz, çevrimdışı)** bir sayısal görüntü işleme uygulamasıdır (Web PWA + Yerel Android APK).

---

## Veri Seti Açıklaması (YMH463 Teslim Notu)

Bu projede **harici olarak indirilmiş statik bir veri seti veya veritabanı kullanılmamaktadır**. Uygulama, gerçek zamanlı kamera akışı, yerel video dosyaları ve kod içinde deterministik olarak üretilen sentetik doğrulama dizileri üzerinde çalışır:

1. **Kod İçi Deterministik Sentetik Doğrulama Verisi (`src/dsp/synthetic.ts`):**
   - Algoritmaların (frekans tespiti, otomatik ROI lokalizasyonu ve hareket büyütme) yer gerçeği (*ground truth*) bilinen sinyallerle doğrulanabilmesi için uygulama içinde parametrik sentetik video üreteci yer alır.
   - **Parametreler:** `240×176` çözünürlük (piramit uyumu için 8'in katı), `60 FPS`, `3 saniye` (`180` kare).
   - **Sahne Yapısı:** Çerçevenin >%75'ini kaplayan sabit arka plan dokusu/ızgarası ve merkezde `64×64` boyutlu, gerçek lens davranışını taklit eden 3×3 optik PSF yumuşatmalı yüksek kontrastlı nesne.
   - **Alt-Piksel Hareket & Gürültü:** Nesne her karede bilinen hedef frekansta (`1,0 – 28,0 Hz` arası; hazır ön ayarlar `5,0`, `7,0`, `12,5`, `18,0 Hz`) ve `0,5 px` genlikle bilineer enterpolasyon kullanılarak kaydırılır; üzerine deterministik Mulberry32 + Box-Muller Gaussian sensör gürültüsü (`σ = 1,0`) eklenir.
   - Deterministik tohum (`seed = 1337`) sayesinde harici veri dosyasına ihtiyaç duymadan her çalıştırmada birebir aynı test verisi üretilir (`npx vitest run` ve uygulamadaki **Test** sekmesi doğrudan bu üreteci kullanır).
2. **Canlı Kamera Girdisi (`src/utils/capture.ts`):**
   - Cihazın arka kamerasından (`getUserMedia`) `requestVideoFrameCallback` ile `3,0 sn` boyunca en fazla `240 px` genişlikte, 8'in katı boyutlarda `Uint8ClampedArray` kare dizisi yakalanır ve kare zaman damgalarından gerçek ortalama FPS hesaplanır.
3. **Galeri Video Girdisi (60 FPS MP4/MOV):**
   - Kullanıcının telefon kamerasıyla kaydettiği yerel videoların ilk `4,0 sn` veya `240` karesi tamamen cihaz içinde çözümlenerek `30 Hz` Nyquist sınırına kadar analiz edilir.

Bu nedenle projeye ait harici bir veri seti URL'si veya ayrı bir `VeriSeti.zip` arşivi bulunmamaktadır; tüm doğrulama verisi `src/dsp/synthetic.ts` tarafından anlık olarak üretilir.

---

## Öne Çıkan Özellikler

- **Sinyal Koyu Ölçüm Arayüzü (`src/components/Sinyal.tsx`, `src/sinyal.css`):** `#101311` koyu zemin, `#BEFF58` lime vurgu rengi, `Space Grotesk` / `Manrope` ve tüm sayısal ölçümlerde `tabular-nums`.
- **İnteraktif 1–28 Hz Canlı Dalga Sürgüsü:** Test ekranındaki nokta ızgaralı çok katmanlı şerit dalga (`<canvas>`) dokunup sola-sağa kaydırılarak `1,0 – 28,0 Hz` (`Nyquist: 30 Hz`) arasında hedef test frekansı canlı olarak değiştirilebilir; dalga geometrisi ve dokunsal titreşim anlık tepki verir.
- **Canlı Kamera & Sürekli Döngü Radar Modu:** 3 saniyelik tekli ölçüm (360° ilerleme halkası) veya ekran değişmeden arka arkaya tarama yapıp vizör üzerine canlı hedef kutusu + `Hz` / `RPM` çizen **Sürekli Döngü** modu.
- **Bölünmüş & Ağır Çekim Canvas Oynatıcı (`src/components/CanvasLoopPlayer.tsx`):** Orijinal / Büyütülmüş / parmakla sürüklenebilir ayırıcılı Bölünmüş görünüm, `0.5x` / `1.0x` hız seçimi ve açılıp kapanabilir otomatik hedef kutusu.
- **Yayın Kalitesinde Grafikler & PNG Rapor (`src/components/AnalysisCharts.tsx`):** Yüksek DPI 2B Titreşim Enerji Haritası (ortalanmış tam genişlik renk skalasıyla), Zamansal Titreşim Sinyali ve `0 Hz – Nyquist` FFT Frekans Spektrumu; tek tıkla dikey PNG mühendislik raporu dışa aktarma.
- **Euler vs Faz (Riesz) Karşılaştırma (`src/components/ResultView.tsx`):** Aynı kare dizisi üzerinde iki algoritmanın baskın frekans, SNR (dB), işlem süresi ve bölünmüş görüntü kıyaslaması.
- **Yerel Android Uygulaması (Capacitor 8):** Kamera ve titreşim izinleri, yerel dokunsal geri bildirim (`@capacitor/haptics`), koyu sistem durum çubuğu (`@capacitor/status-bar`), donanım geri tuşu (`@capacitor/app`), yerel PNG paylaşım/kaydetme (`@capacitor/filesystem` + `@capacitor/share`) ve Sinyal dalga temalı adaptif uygulama ikonu.

---

## Sıfır-Sunucu Cihaz İçi Mimari

- **%100 İstemci Taraflı (Client-Side):** Hiçbir görüntü, video veya ölçüm verisi dış sunucuya gönderilmez; tüm DSP boru hattı saf TypeScript ve `Float32Array` tamponları üzerinde cihazda çalışır.
- **Web Worker İzolasyonu (`src/workers/dsp.worker.ts`):** Piramit ayrıştırma, bant geçiren filtreleme, FFT ve hareket büyütme işlemleri ayrı bir Web Worker iş parçacığında yürütülür; kare tamponları bellek kopyalaması olmadan `Transferable` (`ArrayBuffer`) olarak aktarılır.
- **Çevrimdışı Çalışma:** Web sürümünde `vite-plugin-pwa` (Workbox) ile çevrimdışı önbellekleme, Android APK sürümünde ise doğrudan paket içi yerel varlık yükleme kullanılır (native WebView'de eski önbellek çakışmasını önlemek için Service Worker devre dışı bırakılır).

---

## Kullanılan Sayısal Görüntü & Sinyal İşleme Teknikleri

1. **1D Projeksiyon Tabanlı Kamera Sabitleme (`src/dsp/stabilize.ts`):**
   - Her karenin yatay (sütun ortalaması) ve dikey (satır ortalaması) 1B parlaklık projeksiyonları çıkarılır.
   - İlk kareyle normalize çapraz korelasyon + parabolik tepe enterpolasyonu ile alt-piksel global `(dx, dy)` kayması bulunur; yalnızca `> 0,08 px` global kaymalarda bilineer interpolasyonla ters hizalama uygulanır.
2. **Sıfır Fazlı Butterworth Bant Geçiren Filtre (`src/dsp/filter.ts`):**
   - Bilineer dönüşümle tasarlanmış 2. dereceden Butterworth yüksek geçiren + alçak geçiren biquad kaskadı.
   - Yansıtmalı (*reflected*) kenar doldurma ile ileri-geri filtreleme (`filtfilt`) uygulanarak faz kayması sıfırlanır ve kesim frekansları daima Nyquist sınırının güvenli altında tutulur.
3. **Uzamsal Titreşim Enerji Haritası & Otomatik ROI (`src/dsp/detector.ts`):**
   - Kareler `Y = 0,299R + 0,587G + 0,114B` parlaklık uzayına çevrilir; piksel bazlı bant geçiren RMS enerji haritası hesaplanır.
   - 3×3 yumuşatma, medyan/MAD adaptif eşikleme, morfolojik kapatma (dilate → erode) ve 8-bağlı bileşen analiziyle en yüksek enerjili titreşen bölge (`autoBbox`) otomatik bulunur. Anlamlı titreşim eşiği (`SNR > 5,0 dB` + enerji eşiği) sağlanmadığında gürültü frekansı yerine `0,00 Hz` döndürülür.
4. **8× Zero-Padded Radix-2 FFT & Parabolik Tepe Tahmini (`src/dsp/fft.ts`):**
   - Kutu içindeki pikseller faz polaritesi hizalanarak enerji ağırlıklı zamansal sinyalde birleştirilir.
   - DC çıkarma, Hanning pencereleme, en az `8×` uzunlukta sonraki 2'nin kuvvetine zero-padding (`180` kare → `2048` nokta), saf TypeScript Radix-2 Cooley-Tukey 1D FFT ve parabolik tepe enterpolasyonu ile baskın frekans (`Hz`), `RPM` (`Hz × 60`) ve `SNR (dB)` hesaplanır.
5. **Laplacian & Riesz Piramitleriyle Hareket Büyütme (`src/dsp/pyramid.ts`, `src/dsp/magnifier.ts`):**
   - 5-tap binom çekirdeği (`[1, 4, 6, 4, 1] / 16`) ile ayrılabilir 3 veya 4 seviyeli Laplacian piramidi yalnızca `YCbCr` uzayının `Y` kanalında kurulur; `Cb, Cr` kanalları korunur.
   - **Klasik Eulerian (`euler`):** Orta ve ince Laplacian bantları bant geçiren filtrelenip `α` ile büyütülerek orijinal banda eklenir.
   - **Faz Tabanlı Riesz Piramidi (`phase` — Wadhwa et al., ICCP 2014):** Her Laplacian bandında 1. dereceden Riesz bileşenleri `(Rx, Ry)` ve kareler arası kuaterniyonik faz farkları (`φ cos θ`, `φ sin θ`) çıkarılır, bant geçiren filtrelenir, genlik ağırlıklı 3×3 uzamsal yumuşatma ve yumuşak sönümleme ile faz kaydırılmış bant yeniden sentezlenir.
6. **Nyquist Örnekleme Kriteri:**
   - Kuramsal üst sınır `f_Nyquist = FPS / 2` ile belirlenir (`30 FPS` → `15 Hz`, `60 FPS` → `30 Hz`). Sonlu dereceli dijital filtre ve örtüşme (*aliasing*) koruması nedeniyle 60 FPS test sürgüsü güvenilir ölçüm aralığı olan `1,0 – 28,0 Hz` ile sınırlandırılmıştır (`1,0 – 28,5 Hz` kör doğrulamada `%0,00 – %0,23` hata).

---

## Proje Yapısı

```text
Proje/
├── src/
│   ├── dsp/                 # Saf TypeScript (Float32Array) DSP çekirdeği & Vitest testleri
│   │   ├── detector.ts      # Otomatik ROI & 2B titreşim enerji haritası
│   │   ├── fft.ts           # 8x zero-padded Radix-2 FFT & SNR
│   │   ├── filter.ts        # Sıfır fazlı Butterworth filtfilt
│   │   ├── magnifier.ts     # Klasik Eulerian & Riesz Faz hareket büyütme
│   │   ├── pyramid.ts       # 5-tap ayrılabilir Laplacian piramidi
│   │   ├── stabilize.ts     # 1D projeksiyon tabanlı kamera sabitleme
│   │   ├── synthetic.ts     # Alt-piksel (0,5 px) deterministik sentetik test üreteci
│   │   ├── types.ts         # Ortak DSP veri tipleri
│   │   └── __tests__/       # detector.test.ts & magnifier.test.ts (8 birim testi)
│   ├── workers/
│   │   └── dsp.worker.ts    # Transferable destekli Web Worker DSP katmanı
│   ├── components/
│   │   ├── Sinyal.tsx            # Koyu Sinyal arayüzü & interaktif 1–28 Hz canlı dalga
│   │   ├── LiveScannerView.tsx   # Canlı kamera, radar döngüsü, galeri & test orkestrasyonu
│   │   ├── ResultView.tsx        # Ölçüm kartı, skala, Euler vs Faz kıyaslama
│   │   ├── CanvasLoopPlayer.tsx  # 0.5x/1.0x & bölünmüş Canvas döngü oynatıcı
│   │   └── AnalysisCharts.tsx    # Yüksek DPI 3 grafik & PNG rapor dışa aktarma
│   ├── utils/
│   │   ├── capture.ts       # Canlı kamera & 60 FPS galeri video kare yakalama
│   │   ├── haptics.ts       # Capacitor Haptics / web titreşim katmanı
│   │   └── native.ts        # StatusBar, geri tuşu & Android PNG paylaşımı
│   ├── sinyal.css           # Sinyal koyu tema & interaktif dalga stilleri
│   └── main.tsx             # Uygulama girişi & native WebView SW önbellek koruması
├── android/                 # Capacitor 8 yerel Android projesi
├── public/                  # Sinyal şerit dalga uygulama ikonları (icon.svg, favicon.svg)
├── capacitor.config.ts
└── vite.config.ts
```

---

## Kurulum, Test ve Derleme Komutları

```bash
# 1. Bağımlılıkları yükle (Node.js 22+)
npm ci

# 2. DSP birim testlerini çalıştır (8/8 test: 7.0 Hz, 12.5 Hz, statik, sabitleme, Euler & Riesz)
npx vitest run

# 3. Yerel geliştirme sunucusunu başlat (telefonda kamera testi için HTTPS)
npm run dev -- --host

# 4. Web / PWA production derlemesi (dist/)
npm run build

# 5. Web derlemesini Android projesine eşitle ve APK derle (JDK 21 + Android SDK)
npm run cap:sync
cd android
.\gradlew.bat :app:assembleDebug   # Windows PowerShell
# ./gradlew :app:assembleDebug     # macOS / Linux
```

Üretilen APK dosyası `android/app/build/outputs/apk/debug/app-debug.apk` konumunda oluşur.
