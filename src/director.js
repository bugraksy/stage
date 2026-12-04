// Kamera yönetimi: sabit açılar (hafif kaydırmalı), drone'un gimbal kamerası, serbest mod ve otomatik reji.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const CAM_MODES = {
  auto: 'Otomatik reji',
  dj: 'DJ gözü',
  front: 'Kalabalığın içi',
  side: 'Sahne yanı',
  wide: 'Kalabalığın arkası',
  drone: 'Drone (kalabalıkta)',
  free: 'Serbest (fare)',
};
const SHOTS = ['dj', 'front', 'side', 'wide', 'drone'];
const FOV = { dj: 72, front: 62, side: 60, wide: 52, drone: 50 };

export class Director {
  constructor(camera, dom) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, dom);
    this.controls.enabled = false;
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.49; // zeminin altına inmesin
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 150;
    this.mode = 'auto';
    this.shot = 'wide';
    this.shotT = 0;
    this.shake = 0;
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
  }

  setVenue(venue, drone) {
    this.venue = venue;
    this.drone = drone;
    this._placed = false;
    this._cut(this.mode === 'auto' || this.mode === 'free' ? 'wide' : this.mode);
    if (this.mode === 'free') this._startFree();
  }

  setMode(mode) {
    this.mode = mode;
    this.controls.enabled = mode === 'free';
    if (mode === 'free') this._startFree();
    else if (mode !== 'auto') this._cut(mode);
  }

  // Serbest mod o anki çekimden başlar. Kayıtlı ayarla "serbest" açılınca kamera henüz hiç
  // yerleşmemiş olur (0,0,0 = sahnenin ön kenarı); o durumda önce geçerli çekime konur.
  _startFree() {
    if (!this.venue) return;
    if (!this._placed) {
      this._pose({ pulse: 0, act: 0, camBob: 0 });
      this.camera.position.copy(this._pos);
      this.camera.lookAt(this._look);
      this._placed = true;
    }
    this.controls.target.copy(this._look);
    this.controls.update();
  }

  // DJ'in kendi gövdesi DJ kamerasında gizlenmeli
  get showDj() { return !(this.mode !== 'free' && this.shot === 'dj'); }
  get inDrone() { return this.mode !== 'free' && this.shot === 'drone'; }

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
      // Drop'ta drone kalabalığa dalar; çoğu zaman onun gözünden izle
      if (d.dropNow) this._cut(['drone', 'drone', 'wide', 'front', 'dj'][Math.floor(Math.random() * 5)]);
      else if (d.tick && d.beat % 32 === 0 && this.shotT > 10) {
        let next;
        do next = SHOTS[Math.floor(Math.random() * SHOTS.length)]; while (next === this.shot);
        this._cut(next);
      }
    }

    this._pose(d);
    const s = this.shake * 0.08;
    this._pos.x += (Math.random() - 0.5) * s;
    this._pos.y += (Math.random() - 0.5) * s;
    this.camera.position.copy(this._pos);
    if (this.shot === 'drone') this.camera.quaternion.copy(this.drone.camQuat); // gimbal yatışı korunur
    else this.camera.lookAt(this._look);
    this._placed = true;
  }

  // Geçerli çekimin kamera konumu ve bakış noktası
  _pose(d) {
    if (this.shot === 'drone') {
      this._pos.copy(this.drone.camPos);
      this._look.copy(this.drone.camLook);
      return;
    }
    const c = this.venue.cams[this.shot];
    const t = this.shotT + this.seed;
    {
      const k = this.shot === 'dj' ? 0.15 : 0.7;
      this._pos.copy(c.pos).add({ x: Math.sin(t * 0.11) * k, y: Math.sin(t * 0.17) * k * 0.3, z: Math.sin(t * 0.07) * k * 0.6 });
      this._look.copy(c.look).add({ x: Math.sin(t * 0.09) * k * 2, y: 0, z: 0 });
      if (this.shot === 'dj') this._pos.y += d.pulse * 0.025 * d.act; // beat'e kafa sallama
      if (this.shot === 'front') this._pos.y += d.camBob; // kalabalıkla zıpla
    }
  }
}
