// Işık sistemi: moving head huzmeleri, lazerler, strobe'lar, LED ekranlar, sahne ışıkları.
// Desenler 16 beat'lik (4 bar) frazlarda değişir; drop'ta en sert moda geçer.
import * as THREE from 'three';
import { lighting, MAX_SPOTS } from './shading.js';

const PI = Math.PI;

const beamVert = /* glsl */ `
varying float vT;
varying vec3 vN;
varying vec3 vW;
void main() {
  vT = position.z;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const beamFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uInt;
uniform float uFall;
varying float vT;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 V = normalize(cameraPosition - vW);
  float edge = pow(abs(dot(normalize(vN), V)), 1.3);
  // clamp: interpolasyon vT'yi 1'in bir tık üstüne çıkarabilir; pow(negatif) NaN verir ve bloom onu ekrana yayar
  float fall = pow(clamp(1.0 - vT, 0.0, 1.0), uFall);
  gl_FragColor = vec4(uColor * uInt * edge * fall, 1.0);
}`;

function beamMaterial(fall) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color() }, uInt: { value: 0 }, uFall: { value: fall } },
    vertexShader: beamVert, fragmentShader: beamFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

// Koni: kaynak orijinde, +z yönünde 1 birim uzanır.
const coneGeo = new THREE.CylinderGeometry(0.03, 1, 1, 24, 1, true).translate(0, -0.5, 0).rotateX(-PI / 2);
const laserGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).translate(0, -0.5, 0).rotateX(-PI / 2);

const screenFrag = /* glsl */ `
uniform float uTime, uBeat, uPulse, uBass, uHigh, uMode, uInt, uFlash;
uniform vec3 uA, uB;
uniform vec2 uRes;
uniform sampler2D uSpec;
varying vec2 vUv;
float spec(float x) { return texture2D(uSpec, vec2(clamp(x, 0.0, 1.0), 0.5)).r; }
void main() {
  vec2 cell = floor(vUv * uRes);
  vec2 uv = (cell + 0.5) / uRes;
  vec2 f = fract(vUv * uRes);
  float pix = smoothstep(0.0, 0.18, f.x) * smoothstep(1.0, 0.82, f.x) * smoothstep(0.0, 0.18, f.y) * smoothstep(1.0, 0.82, f.y);
  vec2 p = uv - 0.5;
  p.x *= uRes.x / uRes.y;
  vec3 c;
  if (uMode < 0.5) {            // aynalı spektrum
    float x = abs(uv.x - 0.5) * 2.0;
    float h = pow(spec(x * 0.8 + 0.02), 1.6);
    float bar = step(abs(uv.y - 0.5) * 2.0, h * 1.05);
    c = mix(uA, uB, x) * bar;
  } else if (uMode < 1.5) {     // tünel
    float r = length(p);
    float rings = fract(log(r + 0.02) * 2.5 - uBeat * 0.5);
    c = mix(uA, uB, step(0.5, rings)) * smoothstep(0.02, 0.35, r) * (0.35 + 0.65 * uPulse);
  } else if (uMode < 2.5) {     // tarayan şeritler
    float s = step(0.5, fract(uv.x * 3.0 + uBeat * 0.25));
    float rows = step(fract(uv.y * 6.0 - uBeat), 0.15 + uBass * 0.6);
    c = mix(uA, uB, s) * (0.15 + 0.85 * rows);
  } else {                      // ışın patlaması
    float a = atan(p.y, p.x);
    float rays = step(0.55, fract(a * 6.0 / 6.2831 + uTime * 0.15));
    float r = length(p);
    c = mix(uA, uB, rays) * smoothstep(0.1 + uPulse * 0.9, 0.0, r * 0.7);
  }
  c += vec3(uFlash);
  gl_FragColor = vec4(c * pix * uInt, 1.0);
}`;

export class LightRig {
  constructor(venue, scene) {
    this.venue = venue;
    this.group = new THREE.Group();
    scene.add(this.group);
    const { cfg, crowdArea } = venue;
    this.outdoor = !cfg.indoor;
    this.W = Math.min(cfg.floorW, 60);
    this.Z0 = crowdArea.zMin;
    this.D = Math.min(crowdArea.zMax - crowdArea.zMin, 45);

    // Moving head'ler
    this.heads = venue.heads.map((pos) => {
      const mesh = new THREE.Mesh(coneGeo, beamMaterial(1.4));
      mesh.position.copy(pos);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return { pos, mesh, target: new THREE.Vector3(), cur: new THREE.Vector3(0, 0, 10), int: 0 };
    });

    // Lazerler
    this.laserCount = 10;
    this.lasers = [];
    for (const pos of venue.lasers) {
      for (let j = 0; j < this.laserCount; j++) {
        const mesh = new THREE.Mesh(laserGeo, beamMaterial(0.5));
        mesh.position.copy(pos);
        mesh.frustumCulled = false;
        this.group.add(mesh);
        this.lasers.push({ pos, mesh, j });
      }
    }

    // Strobe panelleri
    this.strobeMat = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
    const sg = new THREE.BoxGeometry(0.7, 0.25, 0.12);
    for (const p of venue.strobes) {
      const m = new THREE.Mesh(sg, this.strobeMat);
      m.position.copy(p);
      this.group.add(m);
    }

    // LED ekranlar
    this.specTex = new THREE.DataTexture(new Uint8Array(64), 64, 1, THREE.RedFormat, THREE.UnsignedByteType);
    this.specTex.magFilter = THREE.LinearFilter;
    this.screenUniforms = {
      uTime: { value: 0 }, uBeat: { value: 0 }, uPulse: { value: 0 }, uBass: { value: 0 }, uHigh: { value: 0 },
      uMode: { value: 0 }, uInt: { value: 1.4 }, uFlash: { value: 0 },
      uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uRes: { value: new THREE.Vector2(96, 36) },
      uSpec: { value: this.specTex },
    };
    for (const s of venue.screens) {
      const u = { ...this.screenUniforms, uRes: { value: new THREE.Vector2(Math.round(s.w * 6), Math.round(s.h * 6)) } };
      const mat = new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: screenFrag,
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
      m.position.copy(s.pos);
      m.rotation.y = s.rotY;
      this.group.add(m);
    }

    // Yapıları aydınlatan gerçek ışıklar (az sayıda, ucuz)
    this.points = [-1, 1, -0.4, 0.4].map((s, i) => {
      const l = new THREE.PointLight(0xffffff, 0, 0, 1.2);
      l.position.set(s * cfg.stageW * 0.5, i < 2 ? cfg.stageH + 1 : venue.trussY - 1, i < 2 ? 1.5 : -cfg.stageD * 0.5);
      this.group.add(l);
      return l;
    });
    this.hemi = new THREE.HemisphereLight(0x223355, 0x050505, 0.4);
    this.group.add(this.hemi);
    lighting.uStagePos.value.copy(venue.stageLightPos);

    this.patT = 0;
    this.pattern = 'fan';
    this.intMode = 'all';
    this.colorMode = 'single';
    this.laserMode = 0;
    this.colorIdx = 0;
    this.strobe = 0;
    this._lastStrobeStep = -1;
    this._lastBeat = -1;
    this._tmp = new THREE.Vector3();
    this._col = new THREE.Color();
    this._colB = new THREE.Color();
  }

  _newPhrase(d, drop) {
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    if (drop) {
      this.pattern = pick(['fan', 'cross', 'sweep']);
      this.intMode = 'pulse';
      this.colorMode = 'split';
      this.laserMode = 1;
      this.screenMode = 3;
    } else if (d.section === 'breakdown' || d.section === 'build') {
      this.pattern = this.outdoor || Math.random() < 0.5 ? 'up' : 'circle';
      this.intMode = d.section === 'build' ? 'chase' : 'all';
      this.colorMode = 'single';
      this.laserMode = 2;
      this.screenMode = 1;
    } else {
      this.pattern = pick(['fan', 'sweep', 'cross', 'circle', 'up']);
      this.intMode = pick(['all', 'all', 'chase', 'alternate', 'pulse']);
      this.colorMode = pick(['single', 'split', 'rainbow']);
      this.laserMode = Math.floor(Math.random() * 3);
      this.screenMode = Math.floor(Math.random() * 4);
    }
    this.colorIdx = (this.colorIdx + 1) % d.palette.length;
  }

  _headTarget(i, n, t, out, h) {
    const u = n > 1 ? i / (n - 1) : 0.5;
    const s = u * 2 - 1;
    const { W, Z0, D } = this;
    switch (this.pattern) {
      case 'sweep':
        return out.set(Math.sin(t * PI * 0.25) * W * 0.4 + s * 2, 0, Z0 + D * (0.35 + 0.2 * Math.cos(t * PI * 0.125)));
      case 'cross':
        return out.set(-s * W * 0.4 * Math.cos(t * PI * 0.25), 0, Z0 + D * (0.25 + 0.1 * Math.sin(t * PI * 0.5 + u * 3)));
      case 'circle':
        return out.set(s * W * 0.3 + Math.cos(t * PI * 0.5 + i) * 4, 0, Z0 + D * 0.35 + Math.sin(t * PI * 0.5 + i) * 4);
      case 'up': {
        const y = this.outdoor ? 80 : this.venue.cfg.ceiling;
        const spread = this.outdoor ? 50 : this.W * 0.5;
        return out.set(h.x + s * spread * (0.6 + 0.4 * Math.sin(t * PI * 0.25)), y, h.z + (this.outdoor ? 30 : 8) * (1 + Math.sin(t * PI * 0.125 + u)));
      }
      default: // fan
        return out.set(s * W * 0.55 * (0.55 + 0.45 * Math.sin(t * PI * 0.25)), 0, Z0 + D * 0.45);
    }
  }

  update(dt, d) {
    const pal = d.palette;
    const act = d.act;
    const master = d.master;

    // Fraz / bar değişimleri
    if (d.dropNow) this._newPhrase(d, true);
    else if (d.tick && d.beat % 16 === 0 && d.beat !== this._lastBeat) this._newPhrase(d, false);
    if (d.tick && d.beat % 4 === 0) this.colorIdx = (this.colorIdx + (this.colorMode === 'single' ? 1 : 0)) % pal.length;
    if (d.tick) this._lastBeat = d.beat;

    // Hız: türe ve bölüme göre
    const secSpeed = { normal: 1, breakdown: 0.4, build: 0.8 + d.build * 1.5, drop: 1.6 }[d.section];
    this.patT += dt * Math.max(d.bpm, 100) / 60 * (0.3 + d.style.move * 0.7) * secSpeed;

    const n = this.heads.length;
    let spot = 0;
    const spots = lighting.uSpots.value, spotCol = lighting.uSpotCol.value;
    const midDrive = 0.25 + 0.75 * Math.max(d.mid, d.bass * 0.7);
    this.heads.forEach((h, i) => {
      this._headTarget(i, n, this.patT, h.target, h.pos);
      h.cur.lerp(h.target, 1 - Math.exp(-dt * 6));
      const dir = this._tmp.subVectors(h.cur, h.pos);
      const len = dir.length();
      h.mesh.lookAt(h.cur);
      const spread = 0.11;
      h.mesh.scale.set(len * spread, len * spread, len);

      let k = midDrive;
      if (this.intMode === 'chase') k *= (d.beat % n === i || (d.beat + n / 2) % n === i) ? 1.2 : 0.15;
      else if (this.intMode === 'alternate') k *= (i + d.beat) % 2 === 0 ? 1 : 0.15;
      else if (this.intMode === 'pulse') k *= 0.35 + 0.9 * d.pulse;
      if (d.section === 'breakdown') k *= 0.6;
      const int = k * act * master;
      h.int = int;

      const ci = this.colorMode === 'single' ? this.colorIdx
        : this.colorMode === 'split' ? (this.colorIdx + (i % 2)) % pal.length
        : (this.colorIdx + i) % pal.length;
      h.mesh.material.uniforms.uColor.value.copy(pal[ci]);
      h.mesh.material.uniforms.uInt.value = int * (this.outdoor ? 0.35 : 0.5);

      if (h.cur.y < 0.5 && spot < MAX_SPOTS) {
        spots[spot].set(h.cur.x, h.cur.z, len * spread * 1.1, int * 1.4);
        spotCol[spot].copy(pal[ci]);
        spot++;
      }
    });
    for (let i = spot; i < MAX_SPOTS; i++) spots[i].w = 0;

    // Lazerler
    const laserInt = act * master * d.style.laser *
      (d.section === 'drop' ? 1 : d.section === 'breakdown' ? 0.35 : d.section === 'build' ? 0.4 + d.build * 0.6 : 0.25 + d.high * 0.8);
    const lt = this.patT;
    const laserCol = pal[(this.colorIdx + 1) % pal.length];
    const reach = this.outdoor ? 140 : this.venue.cfg.floorD + 5;
    for (const L of this.lasers) {
      const u = L.j / (this.laserCount - 1) - 0.5;
      let yaw, pitch;
      if (this.laserMode === 0) {        // dönen yelpaze
        yaw = u * 1.4 + Math.sin(lt * PI * 0.25) * 0.5;
        pitch = 0.06 + 0.04 * Math.sin(lt * PI * 0.5);
      } else if (this.laserMode === 1) { // makas
        yaw = u * 1.6 * Math.sin(lt * PI * 0.5);
        pitch = 0.05 + 0.12 * Math.abs(Math.sin(lt * PI * 0.25 + u * 2));
      } else {                           // yavaş tünel / tavan
        yaw = u * 0.9;
        pitch = -0.08 + 0.2 * Math.sin(lt * PI * 0.125 + L.j * 0.6);
      }
      const drop = (L.pos.y - 2.6) / reach; // kalabalığın üstünden geçecek eğim
      const dir = this._tmp.set(Math.sin(yaw), -(drop + pitch * (this.outdoor ? 0.3 : 0.15)), Math.cos(yaw)).normalize();
      L.mesh.lookAt(L.pos.x + dir.x, L.pos.y + dir.y, L.pos.z + dir.z);
      L.mesh.scale.set(0.022, 0.022, reach);
      const flicker = this.laserMode === 1 ? (Math.floor(d.bt * 4) + L.j) % 2 : 1;
      L.mesh.material.uniforms.uColor.value.copy(laserCol);
      L.mesh.material.uniforms.uInt.value = laserInt * 4 * flicker;
    }

    // Strobe
    let rate = 0, sAmt = 0;
    if (d.section === 'build' && d.build > 0.6) { rate = d.build > 0.9 ? 4 : 2; sAmt = 0.8; }
    else if (d.section === 'drop' && d.dropAge < 4 * 60 / Math.max(d.bpm, 100)) { rate = 4; sAmt = 1; }
    else if (d.style.strobe > 0.6 && d.high > 0.6 && d.section !== 'breakdown') { rate = 1; sAmt = d.style.strobe * 0.5; }
    if (!d.strobeOn) sAmt = Math.min(sAmt, 0.15) * 0.5;
    const step = Math.floor(d.bt * rate);
    if (rate > 0 && step !== this._lastStrobeStep && act > 0.3) { this.strobe = sAmt; }
    this._lastStrobeStep = step;
    this.strobe = Math.max(0, this.strobe - dt * 22);
    this.strobeMat.color.setScalar(this.strobe * 12);
    lighting.uStrobe.value = this.strobe * 0.6 * master;

    // Sahne genel ışığı / ortam
    this._col.copy(pal[this.colorIdx]);
    lighting.uStageCol.value.lerp(this._col, 1 - Math.exp(-dt * 4));
    lighting.uStageInt.value = (0.12 + 0.5 * d.bass * (d.section === 'breakdown' ? 0.4 : 1) + 0.35 * d.pulse) * act * master + 0.05;
    lighting.uAmbient.value = 0.03 + 0.04 * d.level * act;
    this.points.forEach((l, i) => {
      l.color.copy(pal[(this.colorIdx + i) % pal.length]);
      l.intensity = (i < 2 ? 8 + 25 * d.bass : 6 + 20 * d.mid) * act * master + this.strobe * 40;
    });

    // LED ekranlar
    const su = this.screenUniforms;
    this.specTex.image.data.set(d.spec);
    this.specTex.needsUpdate = true;
    su.uTime.value = d.time;
    su.uBeat.value = d.bt;
    su.uPulse.value = Math.max(d.pulse, d.kick);
    su.uBass.value = d.bass;
    su.uHigh.value = d.high;
    su.uMode.value = this.screenMode ?? 0;
    su.uA.value.copy(pal[this.colorIdx]);
    su.uB.value.copy(pal[(this.colorIdx + 2) % pal.length]);
    su.uInt.value = (0.25 + 0.95 * act) * master;
    su.uFlash.value = this.strobe * 0.5;

    // LED şeritler
    this._colB.copy(pal[(this.colorIdx + 1) % pal.length]).multiplyScalar(0.6 + 1.6 * d.pulse * act);
    for (const m of this.venue.emissive) m.color.copy(this._colB);
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (o.material) o.material.dispose();
      if (o.geometry && o.geometry !== coneGeo && o.geometry !== laserGeo) o.geometry.dispose();
    });
    this.specTex.dispose();
  }
}
