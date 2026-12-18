# Kuran Talebesi

Kur'an-ı Kerim'i okumak, dinlemek, anlamak ve ezberlemek için ücretsiz, reklamsız bir web uygulaması.

**Site:** [kurantalebesi.org](https://kurantalebesi.org)

Telefona ve bilgisayara uygulama gibi kurulabilir. Üyelik yoktur; notlar, listeler ve hatim yalnızca kullanıcının kendi cihazında durur.

## Neler var

- 114 sure, altı Türkçe meal, Diyanet'in *Kur'an Yolu* tefsiri, kelime manaları ve renkli tecvid
- Altı okuyucudan dinleme, kelime takibi, ezber için tekrar aralığı
- Ayet, sure, cüz, sayfa ve kelime araması ("bakara 282", "imran 193", "sabır")
- Notlar, etiketler, listeler, hatim takibi ve yedekleme
- Ayet kartı ve bağlantı paylaşımı
- İndirilen sureleri internetsiz okuma ve dinleme

## Geliştirme

Node.js 22.22.2 veya üstü gerekir.

```bash
npm install
npm run dev        # yerelde çalıştırır
npm run test:unit  # birim testleri
npm run build      # yayın sürümünü hazırlar (Kur'an metnini ve mealleri eksikse indirir)
npm run test:e2e   # tarayıcı testleri (Windows, Android, iPhone)
```

`main` dalına giden her değişiklikte testler kendiliğinden çalışır ve Vercel siteyi günceller.

## Kaynaklar

- Arapça metin: [Tanzil Project](https://tanzil.net) (CC BY 3.0), aynen kullanılır; dağıtım ve tecvid: [AlQuran Cloud](https://alquran.cloud)
- Mealler: Türkiye Diyanet Vakfı, Elmalılı M. Hamdi Yazır, Süleyman Ateş, Yaşar Nuri Öztürk, Suat Yıldırım, Edip Yüksel
- Tefsir: Diyanet İşleri Başkanlığı, *Kur'an Yolu*
- Ses kayıtları ve kelime zamanları: [Quran.com](https://quran.com), [QuranicAudio](https://quranicaudio.com)
- Kelime manaları: [QUL, Tarteel](https://qul.tarteel.ai) ve Quran.com
- Yazı tipleri ve simgeler: [public/fonts/LISANS.txt](public/fonts/LISANS.txt)

## Lisans

© 2025–2026 Mert Mercankaya (mmkaya-ui). Tüm hakları saklıdır.

Siteyi ve uygulamayı kişisel olarak ücretsiz kullanabilir; site bağlantısını ve uygulamanın hazırladığı ayet kartlarını, resimleri ve metinleri ücret almadan ve değiştirmeden paylaşabilirsiniz. Kaynak kodu kopyalamak, değiştirmek veya dağıtmak yazılı izin gerektirir. Geçerli metin: [LICENSE](LICENSE).

Kur'an-ı Kerim'in metni, dualar ve zikirler üzerinde hiçbir hak iddia edilmez. Mealler, tefsir ve ses kayıtları kendi sahiplerine aittir.

## English

**Kuran Talebesi** is a free, ad-free web app in Turkish for reading, listening to and memorising the Qur'an. No account is needed, and notes stay on the user's device.

Proprietary software, all rights reserved. Personal use is free, and links, verse cards, images and texts made with the app may be shared unmodified and free of charge. Copying, modifying or distributing the source code requires written permission; see [LICENSE](LICENSE). No rights are claimed in the text of the Qur'an, in supplications, or in dhikr.
