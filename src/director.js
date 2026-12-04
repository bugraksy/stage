// Kamera yönetimi: sabit açılar (hafif kaydırmalı), drone yörüngesi, serbest mod ve otomatik reji.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const CAM_MODES = {
  auto: 'Otomatik reji',
  dj: 'DJ gözü',
  front: 'Kalabalığın içi',
  side: 'Sahne yanı',
  wide: 'Geniş açı',
  drone: 'Drone',
  free: 'Serbest (fare)',
};
const SHOTS = ['dj', 'front', 'side', 'wide', 'drone'];
const FOV = { dj: 72, front: 62, side: 60, wide: 55, drone: 55 };

export class Director {
  constructor(camera, dom) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, dom);
    this.controls.enabled = false;
    this.controls.enableDamping = true;
    this.mode = 'auto';
    this.shot = 'dj';
    this.shotT = 0;
    this.shake = 0;
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
  }

  setVenue(venue) {
    this.venue = venue;
    this._cut(this.mode === 'auto' || this.mode === 'free' ? 'dj' : this.mode);
  }

  setMode(mode) {
    this.mode = mode;
    this.controls.enabled = mode === 'free';
    if (mode === 'free') {
      this.controls.target.copy(this._look);
      this.controls.update();
    } else if (mode !== 'auto') this._cut(mode);
  }

  // DJ'in kendi gövdesi DJ kamerasında gizlenmeli
  get showDj() { return !(this.mode !== 'free' && this.shot === 'dj'); }

  _cut(shot) {
    this.shot = shot;
    this.shotT = 0;
    this.seed = Math.random() * 100;
    this.camera.fov = FOV[shot];
    this.camera.updateProjectionMatrix();
  }

  update(dt, d) {
    this.shake = Math.max(0, this.shake - dt * 1.5);
    if (d.dropNow) this.shake = 1;
    if (this.mode === 'free') { this.controls.update(); return; }

    this.shotT += dt;
    if (this.mode === 'auto') {
      if (d.dropNow) this._cut(['wide', 'drone', 'front', 'dj'][Math.floor(Math.random() * 4)]);
      else if (d.tick && d.beat % 32 === 0 && this.shotT > 10) {
        let next;
        do next = SHOTS[Math.floor(Math.random() * SHOTS.length)]; while (next === this.shot);
        this._cut(next);
      }
    }

    const c = this.venue.cams[this.shot];
    const t = this.shotT + this.seed;
    if (c.orbit) {
      const a = Math.sin(t * 0.06) * 1.25;
      this._pos.set(c.center.x + Math.sin(a) * c.radius, c.height + Math.sin(t * 0.13) * 1.5, c.center.z + Math.cos(a) * c.radius);
      this._look.copy(c.center);
    } else {
      const k = this.shot === 'dj' ? 0.15 : 0.7;
      this._pos.copy(c.pos).add({ x: Math.sin(t * 0.11) * k, y: Math.sin(t * 0.17) * k * 0.3, z: Math.sin(t * 0.07) * k * 0.6 });
      this._look.copy(c.look).add({ x: Math.sin(t * 0.09) * k * 2, y: 0, z: 0 });
      if (this.shot === 'dj') this._pos.y += d.pulse * 0.025 * d.act; // beat'e kafa sallama
      if (this.shot === 'front') this._pos.y += Math.sin(Math.PI * (d.bt % 1)) * 0.12 * d.crowdJump; // kalabalıkla zıpla
    }
    const s = this.shake * 0.08;
    this._pos.x += (Math.random() - 0.5) * s;
    this._pos.y += (Math.random() - 0.5) * s;
    this.camera.position.copy(this._pos);
    this.camera.lookAt(this._look);
  }
}
