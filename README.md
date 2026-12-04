# Stage

Evde çalarken kendini gerçek bir sahnede hissetmen için müziğe tepki veren sanal bir DJ sahnesi. Tarayıcıda çalışır (Three.js + Web Audio).

Görsel dil: kırmızı çizgilerle çizilmiş mekan, silüet kalabalık, sisli havada huzmeler ve lazerler. Her ışık bir enstrümana bağlıdır ve sahnede etiketiyle gösterilir:

| Enstrüman | Bant | Sahnede |
| --- | --- | --- |
| **KICK** | 20–120 Hz, vuruş | Haze huzmeleri her kick'te yanar, kalabalık zıplar |
| **BASS** | 40–250 Hz, seviye | Lazer yelpazesinin açıklığı ve parlaklığı |
| **MID** | 300–3000 Hz | Sahne arkasındaki renkli yıkama |
| **CLAP** | 1.5–5 kHz, vuruş | Strobe ve mimari çizgilerin parlaması |
| **RIDE** | 4–12 kHz | Beyaz spot |
| **HI-HATS** | 7–20 kHz, vuruş | Ekrandaki dalga |

Breakdown, build-up ve drop otomatik algılanır. BPM ve ses rengine göre tür profili (house, techno, trance…) ve lazer paleti seçilir.

## Ses analizi

Açık kaynak DJ yazılımı [Mixxx](https://github.com/mixxxdj/mixxx)'in yöntemleri temel alındı:

- Analiz bir AudioWorklet içinde, ses iş parçacığında, sabit ~11.6 ms adımlarla yapılır (Mixxx'in beat analizindeki adım). Böylece kick algılama ve BPM, ekranın kare hızından etkilenmez.
- Bantlar 4. derece IIR filtrelerle ayrılır. HUD'daki Rekordbox tarzı renkli dalga Mixxx'in 600 Hz / 4 kHz bölümünü ve her adımda bandın tepe değerini (ortalama değil) kullanır. Fark: Mixxx Bessel filtre kullanır, burada Linkwitz-Riley var.
- Seviyeler son birkaç saniyenin dinamik aralığına göre ölçeklenir, böylece sıkıştırılmış (mastering'li) müzikte de göstergeler tavana yapışmaz.
- Kick bandına düşen bas notaları, bandın son tepesine 4 dB'den uzak kalan vuruşlar elenerek ayıklanır.

## Çalıştırma

```bash
npm install
npm run dev
```

## Ses kaynağı

| Kaynak | Ne zaman |
| --- | --- |
| **YouTube / sekme sesi** | Butona bas, paylaşım penceresinde **Sekme**'den YouTube sekmesini seç, "Sekme sesini de paylaş" açık kalsın. |
| **Sistem sesi** | Rekordbox/Serato/Traktor aynı bilgisayardaysa: aynı buton, **Tüm ekran**, "Sistem sesini paylaş". |
| **Mikser / ses kartı** | Mikserin REC veya Booth çıkışını ses kartına bağla, panelden girişi seç. |
| **Dosya** | Bir parça ya da set kaydı. |
| **Demo set** | Sentezlenmiş kısa bir house döngüsü (groove → breakdown → build-up → drop). |

## Kısayollar

| Tuş | İşlev |
| --- | --- |
| `1`–`7` | Kamera: otomatik reji, DJ gözü, kalabalığın içi, sahne yanı, kalabalığın arkası, drone, serbest |
| `D` | Drop'u elle tetikle |
| `L` | Enstrüman etiketlerini aç/kapat |
| `P` | Paneli aç/kapat |
| `H` | Arayüzü gizle |
| `F` | Tam ekran |

> Strobe efektleri ışığa duyarlı kişiler için rahatsız edici olabilir. Panelden kapatılabilir.
