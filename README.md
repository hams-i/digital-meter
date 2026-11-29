# Digital Meter

Web sayfalarında px ve cm cinsinden ölçüm, renkli çizim ve sekmeler arasında taşınan cetveller için Chrome eklentisi.

## Kurulum

1. [GitHub Releases](https://github.com/hams-i/digital-meter/releases/latest) üzerinden `digital-meter-chrome.zip` dosyasını indir ve çıkar.
2. `chrome://extensions` sayfasında **Geliştirici modu**’nu aç.
3. **Paketlenmemiş öğe yükle** ile `manifest.json` içeren klasörü seç. Kaynaktan derlediysen `dist` klasörünü seç.
4. Web sayfasında Digital Meter simgesine bas veya `Alt+Shift+M` kısayolunu kullan.

Mevcut kurulumu güncellerken yeni dosyaları kurulu klasöre çıkar, Chrome’da eklentiyi yeniden yükle ve açık web sekmelerini yenile.

## Kullanım

- Kalem, çizgi, ok ve şekiller için sayfa üzerinde sürükle. Shift ile dikdörtgen kareye, elips daireye, çizgi ve ok yatay veya dikey eksene oturur. Metin aracıyla sayfada bir noktaya tıkla.
- **Seç ve taşı** ile boş bir noktadan kutu çizerek birden fazla çizim seç. Shift ile seçime ekle. Seçilenleri birlikte taşı, renklerini değiştir veya Delete ve silgi ile tek adımda sil.
- **Cetvel** ile iki nokta arasını sürükle. Sürüklerken Shift tuşunu basılı tutarak cetveli yatay veya dikey eksene kilitle. Cetvel, px/cm etiketiyle ekranda kalır ve taşınabilir. Ekrandaki fiziksel cm için **Diğer araçlar** menüsünden kalibrasyon yap.
- Araç çubuğu ve çizimler, eklentiyi açtığın Chrome penceresinin aktif sekmesinde görünür. Aynı pencerede sekme değiştirince çizimler sabit ekran koordinatlarında takip eder. Başka pencerede kullanmak için orada eklenti simgesine tıkla. Küçültünce çizimler görünür kalır.
- Esc aktif aracı kapatır. Geri al ve yinele okları tüm sekmelerde ortak çizim geçmişini kullanır.
- Kısayollar: V imleç, U dikdörtgen ve elips, M cetvel, L kalem, çizgi ve ok, T metin, F HTML öğesi ölçümü. U ve L’ye tekrar basarak grubun araçları arasında geç.
- HTML öğesi, serbest alan ve görünür sayfa ölçümü araç çubuğundan kullanılabilir.
- Yerel video oynatıcısının tam ekran modunda araçları kullanmak için Chrome 133 veya üzeri gerekir. [Chrome 133 sürüm notları](https://developer.chrome.com/release-notes/133)

## Derleme

```sh
npm ci
npm run build
```

## Lisans

[MIT](LICENSE)
