# Stage

Evde çalarken kendini gerçek bir sahnede hissetmen için müziğe tepki veren sanal bir DJ sahnesi. Tarayıcıda çalışır (Three.js + Web Audio).

Kalabalık, ışıklar, lazerler, LED ekranlar ve kamera reji çaldığın sesi dinler:

- **Bas / kick:** kalabalık zıplar, ışıklar vuruşla çakar, BPM otomatik bulunur.
- **Mid / tiz:** eller havaya kalkar, strobe ve lazer yoğunluğu değişir.
- **Bölüm algılama:** breakdown'da kalabalık sakinleşir, build-up'ta gerilir, drop'ta konfeti, CO2 ve tam ışık şovu başlar.
- **Tür profili:** BPM ve ses rengine göre (house, techno, hip-hop, afro…) ışık paleti ve dans tarzı otomatik seçilir. Panelden elle de seçebilirsin.

## Çalıştırma

```bash
npm install
npm run dev
```

## Ses kaynağı

| Kaynak | Ne zaman |
| --- | --- |
| **Mikrofon / ses kartı girişi** | Mikserin REC veya Booth çıkışını ses kartına bağla, panelden girişi seç. |
| **Sistem sesi** | Rekordbox/Serato/Traktor aynı bilgisayardaysa. "Sistem sesi"ne bas, paylaşırken "Sistem sesini paylaş" kutusunu işaretle. |
| **Dosya** | Bir parça ya da set kaydı ile dene. |
| **Demo set** | Sentezlenmiş kısa bir house döngüsü (groove → breakdown → build-up → drop). |

## Ayarlar

Mekan (Kulüp, Warehouse, Festival Ana Sahne), kamera, kalabalık yoğunluğu, tür, ışık parlaklığı, hassasiyet ve strobe açma/kapama panelden ayarlanır.

| Tuş | İşlev |
| --- | --- |
| `1`–`7` | Kamera: otomatik reji, DJ gözü, kalabalığın içi, sahne yanı, geniş açı, drone, serbest |
| `D` | Drop'u elle tetikle |
| `H` | Arayüzü gizle |
| `F` | Tam ekran |

> Strobe efektleri ışığa duyarlı kişiler için rahatsız edici olabilir. Panelden kapatılabilir.
