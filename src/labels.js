// Enstrüman etiketleri: sahnedeki ilgili ışığa ince bir çizgiyle bağlanan kutular (KICK, BASS, HI-HATS ...).
// Kutunun parlaklığı enstrümanın o anki seviyesini, kısa parlama vuruşu gösterir.
import * as THREE from 'three';
import { INSTRUMENTS } from './audio.js';

const SVG = 'http://www.w3.org/2000/svg';
// Kutunun işarete göre tercih ettiği yön (ekran px, ölçekli)
const DIR = { kick: [-1, 0.9], bass: [1, -0.8], mid: [-1, -0.9], clap: [1, -1.3], hats: [1, 1.1], ride: [1, -0.5] };
const FIXED = { kick: '#e9e9ee', clap: '#ffffff', hats: '#f3e7a8', ride: '#6f86ff' };

export class Labels {
  constructor(root) {
    this.root = root;
    this.svg = document.createElementNS(SVG, 'svg');
    root.appendChild(this.svg);
    this.items = {};
    for (const key in INSTRUMENTS) {
      const box = document.createElement('div');
      box.className = 'lbl';
      box.textContent = INSTRUMENTS[key].label;
      root.appendChild(box);
      const line = document.createElementNS(SVG, 'line');
      const dot = document.createElementNS(SVG, 'circle');
      dot.setAttribute('r', '4.5');
      this.svg.append(line, dot);
      this.items[key] = { box, line, dot, w: 0, h: 0 };
      this.setColor(key, FIXED[key] || '#ffffff');
    }
    this._v = new THREE.Vector3();
    this.visible = true;
  }

  setColor(key, css) {
    const it = this.items[key];
    it.box.style.setProperty('--c', css);
    it.line.setAttribute('stroke', css);
    it.dot.setAttribute('stroke', css);
  }

  setVisible(v) {
    this.visible = v;
    this.root.style.display = v ? '' : 'none';
  }

  update(camera, anchors, inst) {
    if (!this.visible) return;
    const W = innerWidth, H = innerHeight;
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const ox = Math.max(70, W * 0.075), oy = Math.max(46, H * 0.085);
    const placed = [];
    for (const key in this.items) {
      const it = this.items[key];
      const a = anchors[key];
      const v = a && this._v.copy(a).project(camera);
      const show = v && v.z < 1 && Math.abs(v.x) < 0.97 && Math.abs(v.y) < 0.97;
      it.box.style.display = it.line.style.display = it.dot.style.display = show ? '' : 'none';
      if (!show) continue;
      if (!it.w) { it.w = it.box.offsetWidth; it.h = it.box.offsetHeight; }
      const sx = ((v.x + 1) / 2) * W, sy = ((1 - v.y) / 2) * H;
      const [dx, dy] = DIR[key];
      const left = dx < 0 ? sx + dx * ox - it.w : sx + dx * ox;
      placed.push({ key, it, sx, sy, left, top: sy + dy * oy - it.h / 2 });
    }

    // Çakışan kutuları dikeyde ayır (birkaç tur yeter)
    const clampBox = (p) => {
      p.left = Math.min(W - p.it.w - 10, Math.max(10, p.left));
      p.top = Math.min(H - p.it.h - 10, Math.max(64, p.top));
    };
    placed.forEach(clampBox);
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i], b = placed[j];
          const ovX = Math.min(a.left + a.it.w, b.left + b.it.w) - Math.max(a.left, b.left);
          const ovY = Math.min(a.top + a.it.h, b.top + b.it.h) - Math.max(a.top, b.top);
          if (ovX <= -6 || ovY <= -6) continue;
          const push = ovY + 8;
          if (b.top >= a.top) { b.top += push / 2; a.top -= push / 2; } else { b.top -= push / 2; a.top += push / 2; }
          clampBox(a); clampBox(b);
        }
      }
    }

    for (const { key, it, sx, sy, left, top } of placed) {
      const ex = left + (left + it.w / 2 < sx ? it.w : 0), ey = top + it.h / 2;
      const s = inst[key];
      const lvl = s.level, hit = s.hit || 0;
      it.box.style.transform = `translate(${left}px, ${top}px) scale(${1 + 0.07 * hit})`;
      it.box.style.opacity = (0.4 + 0.6 * Math.max(lvl, hit)).toFixed(3);
      it.box.style.boxShadow = hit > 0.05 ? `0 0 ${(18 * hit).toFixed(1)}px var(--c)` : 'none';
      it.line.setAttribute('x1', sx); it.line.setAttribute('y1', sy);
      it.line.setAttribute('x2', ex); it.line.setAttribute('y2', ey);
      it.line.style.opacity = (0.35 + 0.65 * lvl).toFixed(3);
      it.dot.setAttribute('cx', sx); it.dot.setAttribute('cy', sy);
    }
  }
}
