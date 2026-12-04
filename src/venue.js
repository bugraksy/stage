// Mekanlar: kırmızı çizgi (line-art) mimari + ışık/kamera montaj noktaları.
// Koordinatlar: sahnenin ön kenarı z=0, sahne z<0'da, seyirci z>0'da; +y yukarı.
// Çizgiler tek bir LineSegments'tır; arkadaki çizgileri gizlemek için katı nesneler siyah "örtücü" olarak çizilir.
import * as THREE from 'three';

export const VENUES = {
  club: {
    name: 'Kulüp', indoor: true, W: 22, D: 20, H: 7.5, fog: 0.032,
    stageW: 12, stageD: 5, stageH: 1.1, screenW: 7, screenH: 2.6, maxCrowd: 700,
    lasers: 2, haze: 6, spots: 2, strobes: 6, balcony: false,
  },
  warehouse: {
    name: 'Warehouse', indoor: true, W: 34, D: 34, H: 13, fog: 0.021,
    stageW: 15, stageD: 6, stageH: 1.4, screenW: 10, screenH: 4, maxCrowd: 1800,
    lasers: 3, haze: 8, spots: 2, strobes: 8, balcony: true,
  },
  festival: {
    name: 'Festival Ana Sahne', indoor: false, W: 80, D: 80, H: 20, fog: 0.011,
    stageW: 34, stageD: 12, stageH: 2.4, screenW: 20, screenH: 8, maxCrowd: 6000,
    lasers: 4, haze: 12, spots: 4, strobes: 12, balcony: false,
  },
};

export const LINE_COLOR = new THREE.Color(0x9a1d26);

const occluder = new THREE.MeshBasicMaterial({
  color: 0x000000, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
});

// Çizgi biriktirici. k: çizginin göreli parlaklığı (detaylar daha sönük).
class Lines {
  constructor() { this.p = []; this.k = []; }
  l(x1, y1, z1, x2, y2, z2, k = 1) { this.p.push(x1, y1, z1, x2, y2, z2); this.k.push(k, k, k, k, k, k); }
  poly(pts, closed, k = 1) {
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      this.l(a[0], a[1], a[2], b[0], b[1], b[2], k);
    }
  }
  // (x, z) merkez, y taban
  box(x, y, z, w, h, d, k = 1) {
    const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, y1 = y + h;
    for (const yy of [y, y1]) this.poly([[x0, yy, z0], [x1, yy, z0], [x1, yy, z1], [x0, yy, z1]], true, k);
    for (const [xx, zz] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) this.l(xx, y, zz, xx, y1, zz, k);
  }
  rectZ(z, x0, x1, y0, y1, k = 1) { this.poly([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], true, k); }
  rectX(x, z0, z1, y0, y1, k = 1) { this.poly([[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]], true, k); }
  circleZ(cx, cy, z, r, k = 1, n = 16) {
    const pts = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]); }
    this.poly(pts, true, k);
  }
  circleY(cx, y, cz, r, k = 1, n = 16) {
    const pts = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]); }
    this.poly(pts, true, k);
  }
  // Kare kesitli truss; eksen: 'x' | 'z' | 'y'. a..b eksen boyunca, (u, v) diğer iki eksendeki merkez.
  truss(axis, a, b, u, v, s = 0.4, k = 1) {
    const P = (t, du, dv) => (axis === 'x' ? [t, u + du, v + dv] : axis === 'z' ? [u + du, v + dv, t] : [u + du, t, v + dv]);
    const h = s / 2;
    for (const [du, dv] of [[-h, -h], [h, -h], [h, h], [-h, h]]) {
      const p = P(a, du, dv), q = P(b, du, dv);
      this.l(...p, ...q, k);
    }
    const n = Math.max(1, Math.round(Math.abs(b - a) / s));
    for (let i = 0; i < n; i++) {
      const t0 = a + ((b - a) * i) / n, t1 = a + ((b - a) * (i + 1)) / n, f = i % 2 ? 1 : -1;
      this.l(...P(t0, -h * f, h), ...P(t1, h * f, h), k * 0.6);
      this.l(...P(t0, h, -h * f), ...P(t1, h, h * f), k * 0.6);
      this.l(...P(t0, -h * f, -h), ...P(t1, h * f, -h), k * 0.6);
      this.l(...P(t0, -h, -h * f), ...P(t1, -h, h * f), k * 0.6);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.k, 3));
    const mat = new THREE.LineBasicMaterial({ vertexColors: true, color: LINE_COLOR.clone(), fog: true });
    return new THREE.LineSegments(g, mat);
  }
}

export function buildVenue(key) {
  const cfg = VENUES[key];
  const { W, D, H, stageW, stageD, stageH, screenW, screenH } = cfg;
  const group = new THREE.Group();
  const L = new Lines();
  const geos = [];
  const solid = (x, y, z, w, h, d) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), occluder);
    m.position.set(x, y + h / 2, z);
    group.add(m);
    geos.push(m.geometry);
  };
  const block = (x, y, z, w, h, d, k = 1) => { solid(x, y, z, w, h, d); L.box(x, y, z, w, h, d, k); };
  // Hoparlör kabini: ön yüzü +z'ye bakar
  const speaker = (x, y, z, w, h, d, k = 0.9) => {
    block(x, y, z, w, h, d, k);
    const fz = z + d / 2 + 0.005;
    if (h > w * 1.2) {
      L.circleZ(x, y + h * 0.3, fz, w * 0.32, k * 0.8);
      L.circleZ(x, y + h * 0.75, fz, w * 0.16, k * 0.8);
    } else {
      L.circleZ(x, y + h / 2, fz, Math.min(w, h) * 0.36, k * 0.8);
      L.circleZ(x, y + h / 2, fz, Math.min(w, h) * 0.12, k * 0.6);
    }
  };
  const lineArray = (x, top, z, n, w) => {
    for (let i = 0; i < n; i++) {
      const y = top - (i + 1) * 0.42;
      block(x, y, z + i * 0.03, w, 0.38, 0.6, 0.85);
      L.l(x - w / 2 + 0.08, y + 0.19, z + i * 0.03 + 0.305, x + w / 2 - 0.08, y + 0.19, z + i * 0.03 + 0.305, 0.5);
    }
    L.l(x - w / 2, top, z, x - w / 2, top + 1.2, z, 0.5);
    L.l(x + w / 2, top, z, x + w / 2, top + 1.2, z, 0.5);
  };

  const hw = W / 2;
  const back = -stageD - 0.6;            // sahne arka duvarı
  const trussY = cfg.indoor ? H - 1.4 : H - 2.5;
  const frontZ = 0.8;                    // ön truss
  const backTrussZ = -stageD + 0.9;
  const trussHalf = stageW / 2 + 1;

  // ---------- Sahne ----------
  block(0, 0, -stageD / 2, stageW, stageH, stageD);
  for (let x = -stageW / 2 + 1; x < stageW / 2 - 0.5; x += 1) L.l(x, 0.06, 0.002, x, stageH - 0.06, 0.002, 0.4);
  L.l(-stageW / 2, stageH - 0.12, 0.002, stageW / 2, stageH - 0.12, 0.002, 0.5);
  // Sahne merdiveni
  for (let i = 0; i < 4; i++) block(stageW / 2 - 1.2, (stageH * i) / 4, 0.25 + (3 - i) * 0.3, 1.2, stageH / 4, 0.3, 0.55);

  // DJ kabini
  const boothZ = -Math.min(2.2, stageD * 0.42);
  const ty = stageH + 1.05;
  block(0, stageH, boothZ, 2.8, 1.05, 0.9);
  L.rectZ(boothZ + 0.452, -1.15, 1.15, stageH + 0.2, stageH + 0.85, 0.45);
  L.l(-1.15, stageH + 0.52, boothZ + 0.452, 1.15, stageH + 0.52, boothZ + 0.452, 0.3);
  for (const x of [-0.85, 0.85]) {
    L.box(x, ty, boothZ - 0.05, 0.42, 0.06, 0.5, 0.75);
    L.circleY(x, ty + 0.065, boothZ - 0.05, 0.14, 0.9);
  }
  L.box(0, ty, boothZ - 0.05, 0.5, 0.08, 0.46, 0.8);
  for (let i = 0; i < 4; i++) L.l(-0.18 + i * 0.12, ty + 0.085, boothZ - 0.2, -0.18 + i * 0.12, ty + 0.085, boothZ + 0.05, 0.6);
  // Monitörler
  for (const s of [-1, 1]) speaker(s * 2.1, stageH, boothZ + 0.6, 0.75, 0.42, 0.55, 0.7);
  // Yer subwoofer'ları
  const subN = cfg.indoor ? 2 : 4;
  for (const s of [-1, 1]) {
    for (let i = 0; i < subN; i++) speaker(s * (stageW / 2 - 0.8 - i * 1.25), 0, 0.55, 1.2, 0.95, 0.9, 0.8);
  }

  // ---------- Ekran ----------
  const screenBottom = stageH + 1.6;
  const screen = { pos: new THREE.Vector3(0, screenBottom + screenH / 2, back + 0.06), w: screenW, h: screenH };
  L.rectZ(back + 0.07, -screenW / 2 - 0.15, screenW / 2 + 0.15, screenBottom - 0.15, screenBottom + screenH + 0.15, 1);
  solid(0, screenBottom - 0.15, back + 0.02, screenW + 0.3, screenH + 0.3, 0.06);

  // ---------- Truss'lar ----------
  L.truss('x', -trussHalf, trussHalf, trussY, frontZ, 0.4, 1);
  L.truss('x', -trussHalf, trussHalf, trussY, backTrussZ, 0.4, 0.8);
  for (const s of [-1, 1]) L.truss('z', backTrussZ, frontZ, s * trussHalf, trussY, 0.4, 0.8);

  // ---------- Mekan ----------
  const blocked = [];
  const wings = []; // festival yan ekranları
  let crowdArea;
  if (cfg.indoor) {
    const zF = D; // giriş duvarı
    // Oda kenarları
    L.rectZ(back, -hw, hw, 0, H, 1);
    L.rectZ(zF, -hw, hw, 0, H, 0.7);
    for (const s of [-1, 1]) {
      L.l(s * hw, 0, back, s * hw, 0, zF, 1);
      L.l(s * hw, H, back, s * hw, H, zF, 1);
    }
    // Truss askıları
    for (const x of [-trussHalf + 0.5, trussHalf - 0.5]) {
      for (const z of [frontZ, backTrussZ]) L.l(x, H, z, x, trussY + 0.2, z, 0.45);
    }
    // Arka duvar paneller (ekran hariç)
    for (let x = -hw + 2; x < hw; x += 2) {
      if (Math.abs(x) < screenW / 2 + 0.4) {
        L.l(x, 0, back, x, screenBottom - 0.2, back, 0.35);
        L.l(x, screenBottom + screenH + 0.2, back, x, H, back, 0.35);
      } else L.l(x, 0, back, x, H, back, 0.45);
    }
    L.l(-hw, H * 0.82, back, hw, H * 0.82, back, 0.35);
    // Yan duvarlar: pilastrlar, akustik paneller
    const bay = cfg.balcony ? 4 : 3;
    for (const s of [-1, 1]) {
      const x = s * hw;
      for (let z = back + bay; z < zF - 0.5; z += bay) L.l(x, 0, z, x, H, z, 0.6);
      L.l(x, 1.1, back, x, 1.1, zF, 0.4);
      for (let z = back + bay; z + bay < zF; z += bay) {
        const y0 = cfg.balcony ? 6.2 : 2.2, y1 = cfg.balcony ? H - 1.6 : H - 1.4;
        L.rectX(x, z + 0.4, z + bay - 0.4, y0, y1, 0.45);
        if (cfg.balcony) {
          // Yüksek pencereler (ızgara)
          for (let i = 1; i < 3; i++) L.l(x, y0, z + 0.4 + ((bay - 0.8) * i) / 3, x, y1, z + 0.4 + ((bay - 0.8) * i) / 3, 0.3);
          L.l(x, (y0 + y1) / 2, z + 0.4, x, (y0 + y1) / 2, z + bay - 0.4, 0.3);
        } else {
          L.l(x, (y0 + y1) / 2, z + 0.4, x, (y0 + y1) / 2, z + bay - 0.4, 0.25);
        }
      }
    }
    // Tavan: kirişler ve uzunlamasına hatlar
    for (let z = back + 2.5; z < zF; z += 2.5) L.l(-hw, H, z, hw, H, z, 0.5);
    for (let x = -hw + 3; x < hw; x += 3) L.l(x, H, back, x, H, zF, 0.3);
    if (cfg.balcony) {
      // Çatı makasları (warehouse)
      for (let z = back + 4; z < zF; z += 4) {
        L.l(-hw, H, z, 0, H + 3, z, 0.55);
        L.l(hw, H, z, 0, H + 3, z, 0.55);
        for (let i = 1; i < 6; i++) {
          const x = -hw + (hw * i) / 6;
          L.l(x, H, z, x, H + (3 * i) / 6, z, 0.3);
          L.l(-x, H, z, -x, H + (3 * i) / 6, z, 0.3);
        }
      }
      L.l(0, H + 3, back, 0, H + 3, zF, 0.5);
      // Havalandırma kanalı
      for (const s of [-1, 1]) L.box(s * hw * 0.55, H - 1.2, (back + zF) / 2, 1.1, 0.8, zF - back - 2, 0.4);
      // Balkonlar
      for (const s of [-1, 1]) {
        const xe = s * (hw - 2.8);
        L.l(xe, 4.5, back + 3, xe, 4.5, zF, 0.8);
        L.l(xe, 4.2, back + 3, xe, 4.2, zF, 0.6);
        L.l(xe, 5.5, back + 3, xe, 5.5, zF, 0.7);
        for (let z = back + 3; z <= zF; z += 1.2) L.l(xe, 4.5, z, xe, 5.5, z, 0.45);
        for (let z = back + 4; z < zF; z += 4) L.l(xe, 0, z, xe, 4.2, z, 0.7);
        solid(s * (hw - 1.4), 4.2, (back + 3 + zF) / 2, 2.8, 0.3, zF - back - 3);
      }
    }
    // Hoparlör kolonları (asılı line array)
    for (const s of [-1, 1]) lineArray(s * (stageW / 2 + 1.6), trussY - 0.4, 0.2, cfg.balcony ? 7 : 5, 1.1);
    // Giriş duvarı: kapılar, çıkış tabelaları
    for (const x of [-hw * 0.6, hw * 0.6]) {
      L.rectZ(zF - 0.01, x - 1, x + 1, 0, 2.4, 0.8);
      L.l(x, 0, zF - 0.01, x, 2.4, zF - 0.01, 0.5);
      L.rectZ(zF - 0.01, x - 0.35, x + 0.35, 2.7, 2.95, 0.7);
    }
    // Bar (sağ arka)
    const barZ0 = zF * 0.55, barZ1 = zF - 1.5;
    block(hw - 1.1, 0, (barZ0 + barZ1) / 2, 0.9, 1.1, barZ1 - barZ0, 0.8);
    for (const y of [1.6, 2.2, 2.8]) L.l(hw - 0.02, y, barZ0, hw - 0.02, y, barZ1, 0.45);
    for (let z = barZ0 + 0.3; z < barZ1; z += 0.35) {
      for (const y of [1.6, 2.2]) L.l(hw - 0.15, y, z, hw - 0.15, y + 0.3, z, 0.3);
    }
    blocked.push({ x0: hw - 2.4, x1: hw, z0: barZ0 - 0.6, z1: barZ1 + 0.6 });
    // Zemin
    L.l(-stageW / 2, 0.002, 0.002, -hw, 0.002, 0.002, 0.4);
    L.l(stageW / 2, 0.002, 0.002, hw, 0.002, 0.002, 0.4);
    crowdArea = { xMin: -hw + 0.8, xMax: hw - 0.8, zMin: 1.7, zMax: zF - 1.2 };
  } else {
    // ---------- Festival ----------
    const tx = stageW / 2 + 2.5;
    const roofBack = back + 0.5;
    for (const s of [-1, 1]) {
      for (const z of [frontZ, roofBack]) L.truss('y', 0, H, s * tx, z, 0.8, 1);
      L.truss('z', roofBack, frontZ, s * tx, H, 0.8, 0.9);
    }
    L.truss('x', -tx, tx, H, frontZ, 0.8, 1);
    L.truss('x', -tx, tx, H, roofBack, 0.8, 0.8);
    // Çatı kemerleri
    for (let i = 0; i <= 4; i++) {
      const z = frontZ + ((roofBack - frontZ) * i) / 4;
      const pts = [];
      for (let j = 0; j <= 16; j++) {
        const t = j / 16;
        pts.push([-tx + 2 * tx * t, H + 0.4 + Math.sin(t * Math.PI) * 4, z]);
      }
      L.poly(pts, false, i === 0 ? 0.9 : 0.45);
    }
    for (let j = 1; j < 16; j++) {
      const t = j / 16;
      L.l(-tx + 2 * tx * t, H + 0.4 + Math.sin(t * Math.PI) * 4, frontZ, -tx + 2 * tx * t, H + 0.4 + Math.sin(t * Math.PI) * 4, roofBack, 0.3);
    }
    // Arka LED duvarı ızgarası
    for (let x = -stageW / 2; x <= stageW / 2; x += 2) {
      if (Math.abs(x) < screenW / 2 + 0.4) {
        L.l(x, stageH, back, x, screenBottom - 0.2, back, 0.3);
        L.l(x, screenBottom + screenH + 0.2, back, x, H - 1, back, 0.3);
      } else L.l(x, stageH, back, x, H - 1, back, 0.35);
    }
    for (let y = stageH + 2; y < H - 1; y += 2) L.l(-stageW / 2, y, back, stageW / 2, y, back, 0.25);
    L.rectZ(back, -stageW / 2, stageW / 2, stageH, H - 1, 0.7);
    // Yan ekranlar
    const wingX = tx + 7;
    for (const s of [-1, 1]) {
      L.rectZ(0.5, s * wingX - 5, s * wingX + 5, 7, 13, 1);
      solid(s * wingX, 7, 0.45, 10, 6, 0.08);
      L.truss('y', 0, 7, s * (wingX - 3.5), 0.4, 0.5, 0.7);
      L.truss('y', 0, 7, s * (wingX + 3.5), 0.4, 0.5, 0.7);
      wings.push({ pos: new THREE.Vector3(s * wingX, 10, 0.52), w: 10, h: 6 });
      lineArray(s * (tx + 1.6), H - 1.5, 0.6, 9, 1.4);
    }
    // Bariyer
    for (let x = -stageW / 2 - 6; x <= stageW / 2 + 6; x += 1) L.l(x, 0, 2.6, x, 1.15, 2.6, 0.35);
    L.l(-stageW / 2 - 6, 1.15, 2.6, stageW / 2 + 6, 1.15, 2.6, 0.7);
    L.l(-stageW / 2 - 6, 0.5, 2.6, stageW / 2 + 6, 0.5, 2.6, 0.45);
    // FOH çadırı
    const fohZ = D * 0.5;
    block(0, 0, fohZ, 7, 3.2, 5, 0.9);
    for (const [x, z] of [[-3.5, fohZ - 2.5], [3.5, fohZ - 2.5], [3.5, fohZ + 2.5], [-3.5, fohZ + 2.5]]) L.l(x, 3.2, z, 0, 4.6, fohZ, 0.7);
    L.box(0, 1.0, fohZ - 1.2, 4, 0.12, 1.2, 0.6);
    blocked.push({ x0: -4.5, x1: 4.5, z0: fohZ - 3.5, z1: fohZ + 3.5 });
    // Delay kuleleri
    for (const s of [-1, 1]) {
      const x = s * W * 0.27;
      L.truss('y', 0, 9, x, fohZ, 0.6, 0.7);
      lineArray(x, 9, fohZ, 4, 1.0);
      blocked.push({ x0: x - 1.2, x1: x + 1.2, z0: fohZ - 1.2, z1: fohZ + 1.2 });
    }
    // Ufuk: ağaç hattı ve çit
    let y = 4;
    const pts = [];
    for (let x = -W * 1.2; x <= W * 1.2; x += 2.5) {
      y = Math.min(9, Math.max(2.5, y + (Math.random() - 0.5) * 2.2));
      pts.push([x, y, D + 30]);
    }
    L.poly(pts, false, 0.35);
    L.l(-hw, 1.1, D, hw, 1.1, D, 0.4);
    for (const s of [-1, 1]) L.l(s * hw, 1.1, 2.6, s * hw, 1.1, D, 0.4);
    crowdArea = { xMin: -hw + 4, xMax: hw - 4, zMin: 3.6, zMax: D - 4 };
  }

  // ---------- Işık montaj noktaları ----------
  const hangY = trussY - 0.45;
  const rig = { lasers: [], haze: [], spots: [], strobes: [], screen, wings, trussY, frontZ };
  const fixture = (x, y, z, w = 0.32, h = 0.38) => { solid(x, y - h / 2, z, w, h, w); L.box(x, y - h / 2, z, w, h, w, 0.85); };
  rig.lasers.push({ pos: new THREE.Vector3(-trussHalf + 0.3, hangY, frontZ), side: -1 });
  rig.lasers.push({ pos: new THREE.Vector3(trussHalf - 0.3, hangY, frontZ), side: 1 });
  if (cfg.lasers >= 3) rig.lasers.push({ pos: new THREE.Vector3(0, hangY, backTrussZ), side: 0 });
  if (cfg.lasers >= 4) {
    const tx = stageW / 2 + 2.5;
    rig.lasers.push({ pos: new THREE.Vector3(-tx, H * 0.55, frontZ + 0.6), side: -1 });
    rig.lasers.push({ pos: new THREE.Vector3(tx, H * 0.55, frontZ + 0.6), side: 1 });
  }
  for (const l of rig.lasers) fixture(l.pos.x, l.pos.y + 0.2, l.pos.z, 0.4, 0.3);
  for (let i = 0; i < cfg.haze; i++) {
    const x = (((i + 0.5) / cfg.haze) - 0.5) * stageW * 1.05;
    rig.haze.push(new THREE.Vector3(x, hangY, frontZ));
    fixture(x, hangY + 0.25, frontZ);
  }
  const spotXs = cfg.spots >= 4 ? [-0.36, -0.14, 0.14, 0.36] : [-0.33, 0.33];
  for (const f of spotXs) {
    const p = new THREE.Vector3(f * stageW, hangY, backTrussZ);
    rig.spots.push(p);
    fixture(p.x, hangY + 0.25, backTrussZ, 0.36, 0.42);
  }
  for (let i = 0; i < cfg.strobes; i++) {
    const x = ((i / Math.max(1, cfg.strobes - 1)) - 0.5) * stageW * 0.92;
    const p = new THREE.Vector3(x + 0.35, trussY + 0.32, frontZ + 0.1);
    rig.strobes.push(p);
    L.box(p.x, p.y - 0.07, p.z, 0.55, 0.14, 0.12, 0.7);
  }
  rig.wash = { pos: new THREE.Vector3(0, trussY / 2, back + 0.03), w: stageW + (cfg.indoor ? 4 : 0), h: trussY };

  const lines = L.build();
  group.add(lines);

  // ---------- Kameralar ----------
  const cz0 = crowdArea.zMin, cz1 = crowdArea.zMax, crowdMid = (cz0 + cz1) / 2;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const cams = {
    dj: { pos: V(0, stageH + 1.72, boothZ - 0.75), look: V(0, 1.5, Math.min(crowdMid, 18)) },
    front: { pos: V(1.0, 1.7, cz0 + Math.min(6, (cz1 - cz0) * 0.3)), look: V(0, stageH + screenH * 0.7, back) },
    side: { pos: V(stageW / 2 - 0.6, stageH + 1.9, -stageD + 1.2), look: V(-stageW * 0.15, 1.3, crowdMid) },
    wide: { pos: V(0, cfg.indoor ? Math.min(H - 2.4, 4.4) : 8, cz1 - 0.6), look: V(0, stageH + screenH * 0.75, back) },
    drone: { orbit: true, center: V(0, 2, crowdMid * 0.55), radius: cfg.indoor ? Math.min(D * 0.55, hw * 1.4) : 48, height: cfg.indoor ? H - 1.3 : 24 },
  };

  return {
    cfg, group, lines, rig, crowdArea, blocked, cams,
    booth: V(0, stageH, boothZ - 0.6),
    dispose() {
      lines.geometry.dispose();
      lines.material.dispose();
      for (const g of geos) g.dispose();
    },
  };
}
