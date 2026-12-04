// Tür profilleri: lazer renkleri, ışık hareket hızı, strobe eğilimi, kalabalık tavrı.
// move: ışık hareket hızı, strobe: clap flaş şiddeti, jump: zıplayan oranı, nod: kafa sallama, sway: sallanma (0..1)
export const STYLES = {
  hiphop:    { name: 'Hip-Hop / R&B',           laser: [0xff8a00, 0xb100ff], move: 0.35, strobe: 0.2, jump: 0.35, nod: 0.9, sway: 0.8 },
  afro:      { name: 'Afro / Organic House',    laser: [0xffa040, 0x2ee8a5], move: 0.4,  strobe: 0.15, jump: 0.3, nod: 0.4, sway: 1.0 },
  house:     { name: 'House',                   laser: [0xff2d95, 0x8a5cff], move: 0.6,  strobe: 0.4, jump: 0.6,  nod: 0.4, sway: 0.5 },
  techhouse: { name: 'Tech House',              laser: [0x00d5ff, 0xff00aa], move: 0.7,  strobe: 0.55, jump: 0.7, nod: 0.6, sway: 0.4 },
  techno:    { name: 'Techno',                  laser: [0x4a5cff, 0xff1a2a], move: 0.8,  strobe: 0.9, jump: 0.55, nod: 1.0, sway: 0.2 },
  trance:    { name: 'Trance / Progressive',    laser: [0x2b6bff, 0x00e5ff], move: 0.75, strobe: 0.5, jump: 0.8,  nod: 0.3, sway: 0.6 },
  hard:      { name: 'Hard Techno / Hardstyle', laser: [0xff1a1a, 0xffffff], move: 1.0,  strobe: 1.0, jump: 1.0,  nod: 1.0, sway: 0.1 },
  dnb:       { name: 'Drum & Bass',             laser: [0x39ff14, 0x00ffd5], move: 1.0,  strobe: 0.7, jump: 1.0,  nod: 0.8, sway: 0.2 },
};

// BPM + ton parlaklığından kaba tür tahmini. Gerçek bir sınıflandırıcı değil;
// sahnenin "havasını" seçmek için yeterli. Arayüzden elle sabitlenebilir.
export function classify(bpm, centroidHz) {
  if (!bpm) return 'techno';
  const bright = centroidHz > 2600;
  if (bpm < 100) return 'hiphop';
  if (bpm < 116) return 'afro';
  if (bpm < 124) return 'house';
  if (bpm < 132) return bright ? 'techhouse' : 'techno';
  if (bpm < 142) return bright ? 'trance' : 'techno';
  if (bpm < 165) return 'hard';
  return 'dnb';
}
