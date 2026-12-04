// Işıklar — her biri bir enstrümana bağlı:
//   KICK    → haze huzmeleri: her kick'te yanar, sönümlenir (sırayla farklı huzme grupları)
//   BASS    → lazer yelpazesi: açıklığı, yanan ışın sayısı ve parlaklığı bas seviyesini izler
//   MID     → sahne arkasında renkli yıkama
//   CLAP    → strobe + mimari çizgilerin parlaması
//   HI-HATS → ekrandaki dalga (her hi-hat'te sıçrar)
//   RIDE    → beyaz spot + parlama
// Hareket desenleri beat saatiyle akar ve 16 beat'te (drop'ta hemen) değişir; şiddet doğrudan sesten gelir,
// ses yoksa ışıklar söner ve hareket durur.
import * as THREE from 'three';
import { LINE_COLOR } from './venue.js';

const PI = Math.PI;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const ema = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

// ---------- Hacimsel huzme (koni) ----------
const coneGeo = new THREE.CylinderGeometry(0.03, 1, 1, 28, 1, true).translate(0, -0.5, 0).rotateX(-PI / 2);
function beamMaterial(color, soft = 1.5, fall = 1.2) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uInt: { value: 0 }, uSoft: { value: soft }, uFall: { value: fall } },
    vertexShader: /* glsl */ `
      varying float vT; varying vec3 vN; varying vec3 vW;
      void main() {
        vT = position.z;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uInt, uSoft, uFall;
      varying float vT; varying vec3 vN; varying vec3 vW;
      void main() {
        vec3 V = normalize(cameraPosition - vW);
        float edge = pow(abs(dot(normalize(vN), V)), uSoft);
        float fall = pow(clamp(1.0 - vT, 0.0, 1.0), uFall);
        // Sisli hava kafaların üstünde: huzme kalabalık seviyesine inince söner, silüetler karanlık kalır
        float air = mix(0.1, 1.0, smoothstep(1.6, 4.0, vW.y));
        gl_FragColor = vec4(uColor * uInt * edge * fall * air, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

// ---------- Lazer ışınları: ekranda en az birkaç piksel kalan, kameraya dönük şeritler ----------
const laserVert = /* glsl */ `
attribute vec3 iA, iB, iC;
uniform float uPx, uWidth;
varying vec3 vC; varying float vX; varying float vT;
void main() {
  float t = position.y;
  vec3 P = mix(iA, iB, t);
  vec3 dir = normalize(iB - iA + vec3(1e-5));
  vec3 toCam = cameraPosition - P;
  float dist = length(toCam);
  vec3 side = normalize(cross(dir, toCam / dist) + vec3(0.0, 1e-5, 0.0));
  float w = max(uWidth, uPx * dist * 5.0);
  P += side * position.x * w;
  vC = iC;
  vX = position.x * 2.0;
  vT = t;
  gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.0);
}`;
const laserFrag = /* glsl */ `
varying vec3 vC; varying float vX; varying float vT;
void main() {
  float core = exp(-vX * vX * 9.0) + 0.15 * exp(-vX * vX * 2.0);
  float along = smoothstep(0.0, 0.015, vT) * (1.0 - smoothstep(0.7, 1.0, vT));
  gl_FragColor = vec4(vC * core * along, 1.0);
}`;

// ---------- Ekran: hi-hat dalgası ----------
const screenFrag = /* glsl */ `
uniform float uAmp, uPhase, uFreq, uInt, uHit, uGlow;
uniform vec3 uColor, uBg;
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  float env = smoothstep(0.2, 0.42, uv.x) * smoothstep(0.8, 0.58, uv.x);
  float wave = env * uAmp * (0.65 * sin(uv.x * uFreq + uPhase) + 0.35 * sin(uv.x * uFreq * 2.37 - uPhase * 1.6));
  float y = uv.y - 0.5;
  float d = abs(y - wave);
  float px = fwidth(uv.y);
  float core = 1.0 - smoothstep(px * 0.9, px * 2.4, d);
  float glow = exp(-d * d / (0.003 + 0.01 * uHit)) * (0.25 + 0.5 * uHit);
  vec2 g = abs(fract(uv * vec2(28.0, 11.0)) - 0.5);
  float grid = (1.0 - smoothstep(0.0, 0.035, min(g.x, g.y))) * 0.02;
  vec3 c = uBg * uGlow + uColor * (core + glow) * uInt + vec3(grid);
  gl_FragColor = vec4(c, 1.0);
}`;
const uvVert = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// Sahne arkası yıkama (MID)
const washFrag = /* glsl */ `
uniform vec3 uColor; uniform float uInt; varying vec2 vUv;
void main() {
  float g = pow(1.0 - vUv.y, 1.8) * smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.7, vUv.x);
  float bands = 0.75 + 0.25 * sin(vUv.x * 40.0);
  gl_FragColor = vec4(uColor * g * bands * uInt, 1.0);
}`;

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const LASER_PATTERNS = ['sweep', 'cross', 'sheet', 'scan'];
const HAZE_PATTERNS = ['down', 'fan', 'chase'];

export class LightRig {
  constructor(venue, scene) {
    this.venue = venue;
    this.scene = scene;
    const { rig, crowdArea, cfg } = venue;
    this.rig = rig;
    this.outdoor = !cfg.indoor;
    this.area = crowdArea;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.disposables = [];
    this.glowTex = glowTexture();
    this.disposables.push(this.glowTex);
    this._v = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._across = new THREE.Vector3();
    this._bdir = new THREE.Vector3();

    // Lazerler
    this.fanN = this.outdoor ? 9 : 7;
    const n = rig.lasers.length * this.fanN;
    const quad = new THREE.PlaneGeometry(1, 1, 1, 16).translate(0, 0.5, 0);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    this.lA = new Float32Array(n * 3);
    this.lB = new Float32Array(n * 3);
    this.lC = new Float32Array(n * 3);
    for (const [name, arr] of [['iA', this.lA], ['iB', this.lB], ['iC', this.lC]]) {
      g.setAttribute(name, new THREE.InstancedBufferAttribute(arr, 3).setUsage(THREE.DynamicDrawUsage));
    }
    g.instanceCount = n;
    this.laserUniforms = { uPx: { value: 0.001 }, uWidth: { value: 0.03 } };
    const lm = new THREE.ShaderMaterial({
      uniforms: this.laserUniforms, vertexShader: laserVert, fragmentShader: laserFrag,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.laserMesh = new THREE.Mesh(g, lm);
    this.laserMesh.frustumCulled = false;
    this.group.add(this.laserMesh);
    this.disposables.push(g, lm, quad);

    // Haze huzmeleri (KICK)
    this.haze = rig.haze.map((pos, i) => {
      const mat = beamMaterial(0xdfe3ff, 1.7, 1.1);
      const mesh = new THREE.Mesh(coneGeo, mat);
      mesh.position.copy(pos);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.disposables.push(mat);
      return { pos, mesh, i, int: 0, target: new THREE.Vector3(), cur: new THREE.Vector3(pos.x, 0, 8) };
    });

    // Spotlar (RIDE)
    this.spots = rig.spots.map((pos, i) => {
      const mat = beamMaterial(0xffffff, 2.2, 1.6);
      const mesh = new THREE.Mesh(coneGeo, mat);
      mesh.position.copy(pos);
      mesh.frustumCulled = false;
      const sm = new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
      const flare = new THREE.Sprite(sm);
      flare.position.copy(pos);
      this.group.add(mesh, flare);
      this.disposables.push(mat, sm);
      return { pos, mesh, flare, i, dir: new THREE.Vector3(0, -0.4, 1).normalize(), target: new THREE.Vector3() };
    });

    // Strobe'lar (CLAP)
    this.strobes = rig.strobes.map((pos) => {
      const sm = new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
      const s = new THREE.Sprite(sm);
      s.position.copy(pos);
      s.scale.set(1.4, 0.5, 1);
      this.group.add(s);
      this.disposables.push(sm);
      return s;
    });

    // Ekran(lar) (HI-HATS)
    this.screenUniforms = {
      uAmp: { value: 0.05 }, uPhase: { value: 0 }, uFreq: { value: 60 }, uInt: { value: 0.3 }, uHit: { value: 0 }, uGlow: { value: 0 },
      uColor: { value: new THREE.Color(0xf3e7a8) }, uBg: { value: new THREE.Color(0x1a1408) },
    };
    const screenMat = new THREE.ShaderMaterial({ uniforms: this.screenUniforms, vertexShader: uvVert, fragmentShader: screenFrag });
    this.disposables.push(screenMat);
    for (const s of [rig.screen, ...rig.wings]) {
      const geo = new THREE.PlaneGeometry(s.w, s.h);
      const m = new THREE.Mesh(geo, screenMat);
      m.position.copy(s.pos);
      this.group.add(m);
      this.disposables.push(geo);
    }

    // Arka yıkama (MID)
    this.washUniforms = { uColor: { value: new THREE.Color(0x8a5cff) }, uInt: { value: 0 } };
    const washMat = new THREE.ShaderMaterial({
      uniforms: this.washUniforms, vertexShader: uvVert, fragmentShader: washFrag,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const washGeo = new THREE.PlaneGeometry(rig.wash.w, rig.wash.h);
    const wash = new THREE.Mesh(washGeo, washMat);
    wash.position.copy(rig.wash.pos);
    this.group.add(wash);
    this.disposables.push(washMat, washGeo);

    // Etiket bağlantı noktaları
    this.anchors = {
      kick: new THREE.Vector3(), bass: rig.lasers[rig.lasers.length > 1 ? 1 : 0].pos.clone(),
      mid: new THREE.Vector3(rig.wash.pos.x - rig.wash.w * 0.3, rig.wash.pos.y - rig.wash.h * 0.25, rig.wash.pos.z),
      clap: rig.strobes[Math.floor(rig.strobes.length / 2)].clone(),
      hats: rig.screen.pos.clone(), ride: rig.spots[0].clone(),
    };

    // Durum
    this.patT = 0;
    this.phrase = 0;
    this.laserPat = 'sweep';
    this.hazePat = 'down';
    this.colorFlip = 0;
    this.kickCount = 0;
    this.glow = 0;
    this.tint = new THREE.Color();
    this.laserAmt = 0;
    this.lineFlash = 0;
    this.hatPhase = 0;
    this.hatAmp = 0;
    this._lastHat = 0;
    this._lastBeat = -1;
    this._c0 = new THREE.Color();
    this._c1 = new THREE.Color();
  }

  _newPhrase(drop) {
    this.phrase++;
    const pick = (arr, cur) => { let n; do n = arr[Math.floor(Math.random() * arr.length)]; while (n === cur && arr.length > 1); return n; };
    this.laserPat = drop ? 'cross' : pick(LASER_PATTERNS, this.laserPat);
    this.hazePat = drop ? 'fan' : pick(HAZE_PATTERNS, this.hazePat);
    this.colorFlip ^= 1;
  }

  // Lazer yelpazesinin baktığı nokta
  _laserAim(L, idx, t, out) {
    const { area } = this;
    const W = Math.min(area.xMax - area.xMin, 60), z0 = area.zMin, D = Math.min(area.zMax - area.zMin, 45);
    const s = L.side || (idx % 2 ? 1 : -1);
    switch (this.laserPat) {
      case 'cross':
        return out.set(-s * W * (0.15 + 0.2 * Math.sin(t * PI * 0.25)), 0.5, z0 + D * (0.35 + 0.2 * Math.cos(t * PI * 0.125)));
      case 'sheet': // kafaların hemen üstünde düz bir tabaka
        return out.set(Math.sin(t * PI * 0.125) * W * 0.25, 2.6 + Math.sin(t * PI * 0.5) * 0.5, z0 + D * 0.9);
      case 'scan':
        return out.set(-s * W * 0.2, 0.5 + 3 * (0.5 + 0.5 * Math.sin(t * PI)), z0 + D * 0.5);
      default: // sweep
        return out.set(Math.sin(t * PI * 0.25 + idx) * W * 0.4, 0.5, z0 + D * (0.45 + 0.15 * Math.sin(t * PI * 0.125)));
    }
  }

  _hazeAim(h, n, t, out) {
    const { area } = this;
    const z0 = area.zMin, D = Math.min(area.zMax - area.zMin, 40);
    const u = n > 1 ? h.i / (n - 1) - 0.5 : 0;
    switch (this.hazePat) {
      case 'fan':
        return out.set(h.pos.x + u * D * 0.9, 0, z0 + D * (0.45 + 0.1 * Math.sin(t * PI * 0.25)));
      case 'chase':
        return out.set(h.pos.x + Math.sin(t * PI * 0.5 + h.i * 0.8) * 3, 0, z0 + D * (0.3 + 0.15 * Math.cos(t * PI * 0.5 + h.i * 0.8)));
      default:
        return out.set(h.pos.x * 1.2, 0, z0 + D * (0.25 + 0.08 * Math.sin(t * PI * 0.25 + h.i)));
    }
  }

  update(d) {
    const { dt, inst: I, style, act } = d;
    const light = d.light;
    const kick = I.kick, bass = I.bass, mid = I.mid, clap = I.clap, hats = I.hats, ride = I.ride;
    const isDrop = d.section === 'drop';
    const isBreak = d.section === 'breakdown' || d.section === 'build';

    if (d.dropNow) { this._newPhrase(true); this.lineFlash = 1; }
    else if (d.tick && d.beat % 16 === 0 && d.beat !== this._lastBeat) this._newPhrase(false);
    if (d.tick) this._lastBeat = d.beat;
    if (d.kickOnset) this.kickCount++;

    // Hareket zamanı: tempo + tür hızı, ses yoksa durur
    this.patT += dt * Math.max(d.bpm || 120, 90) / 60 * (0.25 + style.move * 0.6) * act * (isDrop ? 1.4 : 1);
    const t = this.patT;

    // ---- BASS → lazerler ----
    const bassGate = smooth(0.12, 0.8, bass.level) * act;
    const want = bassGate * (0.75 + 0.5 * kick.hit) * (isDrop ? 1.3 : 1) * light;
    this.laserAmt = ema(this.laserAmt, want, dt, want > this.laserAmt ? 0.03 : 0.12);
    const spread = (0.08 + 0.6 * bass.level) * (isDrop ? 1.35 : 1);
    const visibleHalf = 0.25 + 0.85 * bass.level;
    this._c0.setHex(style.laser[this.colorFlip]);
    this._c1.setHex(style.laser[1 - this.colorFlip]);
    const fanN = this.fanN;
    const up = this._up, across = this._across, bdir = this._bdir;
    this.rig.lasers.forEach((L, li) => {
      const aim = this._laserAim(L, li, t, this._v);
      const dir = aim.sub(L.pos).normalize();
      across.crossVectors(dir, up).normalize();
      const col = (isDrop ? li % 2 : 0) ? this._c1 : this._c0;
      // tek tarafta başlar, bas güçlendikçe diğer taraflar da açılır
      const sideOn = li === 0 || li === 1 ? (li === (this.phrase % 2) || bass.level > 0.55 || isDrop ? 1 : 0.0) : smooth(0.6, 0.9, bass.level);
      for (let k = 0; k < fanN; k++) {
        const u = fanN > 1 ? k / (fanN - 1) - 0.5 : 0;
        const on = clamp01((visibleHalf - Math.abs(u) * 2) * 4);
        const a = u * spread;
        bdir.copy(dir).multiplyScalar(Math.cos(a)).addScaledVector(across, Math.sin(a)).normalize();
        const len = bdir.y < -0.02 ? Math.min(70, (L.pos.y - 0.2) / -bdir.y) : 70;
        const j = (li * fanN + k) * 3;
        this.lA[j] = L.pos.x; this.lA[j + 1] = L.pos.y; this.lA[j + 2] = L.pos.z;
        this.lB[j] = L.pos.x + bdir.x * len; this.lB[j + 1] = L.pos.y + bdir.y * len; this.lB[j + 2] = L.pos.z + bdir.z * len;
        const k2 = this.laserAmt * on * sideOn * 2.2;
        this.lC[j] = col.r * k2; this.lC[j + 1] = col.g * k2; this.lC[j + 2] = col.b * k2;
      }
    });
    const ga = this.laserMesh.geometry.attributes;
    ga.iA.needsUpdate = ga.iB.needsUpdate = ga.iC.needsUpdate = true;

    // ---- KICK → haze huzmeleri ----
    const n = this.haze.length;
    const group = this.kickCount % 2;
    let best = null;
    for (const h of this.haze) {
      this._hazeAim(h, n, t, h.target);
      h.cur.lerp(h.target, 1 - Math.exp(-dt * 5));
      const len = h.pos.distanceTo(h.cur);
      h.mesh.lookAt(h.cur);
      const width = this.hazePat === 'fan' ? 0.16 : 0.12;
      h.mesh.scale.set(len * width, len * width, len);
      const active = isDrop || this.hazePat === 'down' ? 1 : (h.i % 2 === group ? 1 : 0.12);
      const target = (kick.hit * 0.55 * active + 0.04 * kick.level) * act * light * (isBreak ? 0.5 : 1);
      h.int = target > h.int ? target : ema(h.int, target, dt, 0.06);
      h.mesh.material.uniforms.uInt.value = h.int;
      if (!best || h.int > best.int) best = h;
    }
    if (best) this.anchors.kick.lerpVectors(best.pos, best.cur, 0.62);

    // ---- RIDE → spotlar ----
    const rideAmt = clamp01(ride.level * 1.1) ** 1.5 * act * light;
    for (const s of this.spots) {
      s.target.set(s.pos.x * 0.4 + Math.sin(t * PI * 0.0625 + s.i * 2) * 3, 1, this.area.zMin + 6 + Math.cos(t * PI * 0.0625 + s.i) * 3);
      s.mesh.lookAt(s.target);
      const len = s.pos.distanceTo(s.target);
      s.mesh.scale.set(len * 0.2, len * 0.2, len);
      s.mesh.material.uniforms.uInt.value = rideAmt * 0.32;
      s.dir.subVectors(s.target, s.pos).normalize();
    }

    // ---- CLAP → strobe ----
    const clapK = clap.hit ** 2 * act;
    const flash = clapK * (d.strobe ? 0.4 + 0.6 * style.strobe : 0.2) * light;
    for (const s of this.strobes) {
      s.material.opacity = flash * 1.6;
      s.visible = flash > 0.01;
    }

    // ---- HI-HATS → ekran dalgası ----
    if (hats.hit > 0.9 && hats.hit > this._lastHat) this.hatPhase += 1.2 + Math.random() * 2;
    this._lastHat = hats.hit;
    this.hatPhase += dt * (2 + 6 * hats.level);
    this.hatAmp = ema(this.hatAmp, (0.03 + 0.25 * hats.hit + 0.08 * hats.level) * act, dt, 0.04);
    const su = this.screenUniforms;
    su.uAmp.value = this.hatAmp;
    su.uPhase.value = this.hatPhase;
    su.uFreq.value = 50 + 40 * ride.level;
    su.uInt.value = (0.35 + 0.9 * hats.level + 0.8 * hats.hit) * Math.max(act, 0.25) * light;
    su.uHit.value = hats.hit;
    su.uGlow.value = 0.3 + mid.level * 0.7;

    // ---- MID → arka yıkama ----
    this.washUniforms.uColor.value.setHex(style.laser[1 - this.colorFlip]);
    this.washUniforms.uInt.value = (0.06 + 0.4 * mid.level ** 1.5) * act * light * (isBreak ? 1.4 : 1);

    // ---- Genel: mimari çizgiler, kalabalık konturu ----
    this.lineFlash = Math.max(0, this.lineFlash - dt * 1.2);
    const lk = (0.5 + 0.3 * d.level * act + 0.9 * flash + 0.8 * this.lineFlash) * Math.max(light, 0.4);
    this.venue.lines.material.color.copy(LINE_COLOR).multiplyScalar(lk);
    const hazeTotal = this.haze.reduce((s, h) => s + h.int, 0) / Math.max(1, n);
    this.glow = clamp01(0.2 + 1.6 * hazeTotal + 1.2 * flash + 0.35 * rideAmt + 0.6 * this.lineFlash);
    this.tint.copy(this._c0).multiplyScalar(this.laserAmt * 0.5);
  }

  // Kameraya bağlı ayarlar: lazerlerin piksel genişliği, spot parlaması
  updateView(camera, heightPx) {
    this.laserUniforms.uPx.value = (2 * Math.tan((camera.fov * PI) / 360)) / heightPx;
    const amt = this.spots.length ? this.spots[0].mesh.material.uniforms.uInt.value / 0.32 : 0;
    for (const s of this.spots) {
      const toCam = this._v.subVectors(camera.position, s.pos).normalize();
      const facing = clamp01(toCam.dot(s.dir)) ** 3;
      const k = amt * (0.35 + 1.4 * facing);
      const size = 0.6 + 2.6 * k;
      s.flare.scale.set(size, size, 1);
      s.flare.material.opacity = clamp01(k);
      s.flare.visible = k > 0.01;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
  }
}
