// Tür profilleri: renk paleti, ışık hareket hızı, strobe/lazer eğilimi, kalabalık tavrı.
// jump: zıplama, headbang: kafa sallama, sway: sallanma (0..1)
export const STYLES = {
  hiphop:    { name: 'Hip-Hop / R&B',          palette: [0xff8a00, 0xffc400, 0xb100ff, 0xff3d6e], move: 0.35, strobe: 0.15, laser: 0.25, jump: 0.35, headbang: 0.5, sway: 0.8 },
  afro:      { name: 'Afro / Organic House',   palette: [0xffa040, 0xff5e3a, 0x2ee8a5, 0xffd27a], move: 0.4,  strobe: 0.1,  laser: 0.3,  jump: 0.3,  headbang: 0.2, sway: 1.0 },
  house:     { name: 'House',                  palette: [0xff2d95, 0xff7a00, 0x8a2be2, 0x00d9ff], move: 0.6,  strobe: 0.35, laser: 0.55, jump: 0.6,  headbang: 0.2, sway: 0.5 },
  techhouse: { name: 'Tech House',             palette: [0x00e5ff, 0xff00aa, 0xffffff, 0x6a5cff], move: 0.7,  strobe: 0.5,  laser: 0.7,  jump: 0.7,  headbang: 0.4, sway: 0.4 },
  techno:    { name: 'Techno',                 palette: [0xffffff, 0xff1a1a, 0x7a00ff, 0xff3300], move: 0.8,  strobe: 0.9,  laser: 0.8,  jump: 0.55, headbang: 0.9, sway: 0.2 },
  trance:    { name: 'Trance / Progressive',   palette: [0x2b6bff, 0x00e5ff, 0xa64dff, 0xffffff], move: 0.75, strobe: 0.5,  laser: 1.0,  jump: 0.8,  headbang: 0.2, sway: 0.6 },
  hard:      { name: 'Hard Techno / Hardstyle', palette: [0xff0000, 0xff6a00, 0xffffff, 0xff0055], move: 1.0, strobe: 1.0,  laser: 0.9,  jump: 1.0,  headbang: 1.0, sway: 0.1 },
  dnb:       { name: 'Drum & Bass',            palette: [0x39ff14, 0x00ffd5, 0xffe600, 0xff00c8], move: 1.0,  strobe: 0.7,  laser: 0.9,  jump: 1.0,  headbang: 0.7, sway: 0.2 },
};

// BPM + ton parlaklığından kaba tür tahmini. Gerçek bir sınıflandırıcı değil;
// sahnenin "havasını" seçmek için yeterli. Arayüzden elle sabitlenebilir.
export function classify(bpm, centroidHz) {
  if (!bpm) return 'house';
  const bright = centroidHz > 2600;
  if (bpm < 100) return 'hiphop';
  if (bpm < 116) return 'afro';
  if (bpm < 124) return 'house';
  if (bpm < 132) return bright ? 'techhouse' : 'techno';
  if (bpm < 142) return bright ? 'trance' : 'techno';
  if (bpm < 165) return 'hard';
  return 'dnb';
}
