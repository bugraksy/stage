// Drone: kalabalığın üstünde dolaşan, müziğe göre manevra yapan quadcopter.
// Uçuş zinciri gerçek bir drone gibidir:
//   manevra planı → hedef nokta → yay-sönüm dinamiği (sınırlı ivme ve hız, rüzgâr)
//   → ivmeden gövde eğimi (pitch/roll), bakış yönüne dönen gövde (yaw), dengelenmiş gimbal kamera.
// Kalabalık drone'un konumunu ve spot ışığını shader'da okur (crowd.js): yakındakiler el kaldırır ve
// telefon tutar, tam altındakiler pervane rüzgârından eğilip çömelir, spotun düştüğü yer aydınlanır.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const G = 9.81;
const HEAD_Y = 1.7;
const MIN_ALT = 2.7; // havaya kalkan ellerin (≈2.4 m) üstü
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

// Uçuş karakteri: w yay sertliği (1/s), amax m/s², vmax m/s, yawRate rad/s
const FEEL = {
  calm: { w: 1.0, amax: 3, vmax: 3, yawRate: 0.8 },
  cruise: { w: 1.5, amax: 5, vmax: 5.5, yawRate: 1.4 },
  sport: { w: 2.6, amax: 11, vmax: 11, yawRate: 2.8 },
};

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (u) => u * u * (3 - 2 * u);
const ema = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const propMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      if (r > 1.0) discard;
      float blade = pow(abs(p.x / max(r, 1e-3)), 14.0); // iki kanat (mesh döner)
      float a = (0.05 + 0.3 * blade * smoothstep(0.15, 0.9, r)) * smoothstep(1.0, 0.92, r);
      gl_FragColor = vec4(vec3(0.62, 0.64, 0.72) * a, 1.0);
    }`,
});

const beamVert = /* glsl */ `
varying float vT;
varying vec3 vN;
varying vec3 vW;
void main() {
  vT = -position.y; // 0 = drone, 1 = kalabalık
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const beamFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uInt;
varying float vT;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 V = normalize(cameraPosition - vW);
  float edge = pow(abs(dot(normalize(vN), V)), 1.6);
  float fall = pow(clamp(1.0 - vT, 0.0, 1.0), 1.1) * smoothstep(0.0, 0.06, vT);
  gl_FragColor = vec4(uColor * uInt * edge * fall, 1.0);
}`;

export class Drone {
  constructor(venue) {
    const { cfg, crowdArea: A } = venue;
    this.area = A;
    this.ceil = cfg.indoor ? cfg.H - 1.4 : 16;
    this.highAlt = Math.min(this.ceil, cfg.indoor ? cfg.H * 0.72 : 11);
    this.stageH = cfg.stageH;
    this.booth = venue.booth.clone().add(new THREE.Vector3(0, 1.5, 0));
    this.big = !cfg.indoor;

    this.pos = new THREE.Vector3(0, Math.min(4.5, this.ceil), (A.zMin + A.zMax) * 0.6);
    this.vel = new THREE.Vector3();
    this.acc = new THREE.Vector3();
    this.yaw = 0; // 0 = sahneye (−z) bakar
    this.pitch = 0;
    this.roll = 0;
    this.gimbal = -0.25;
    this.time = 0;
    this._tp = new THREE.Vector3();
    this._tl = new THREE.Vector3();
    this._wind = [rnd(0, 9), rnd(0, 9), rnd(0, 9)];

    // Kalabalığın okuduğu değerler
    this.spot = new THREE.Vector3(0, 0, 1); // x, z, yarıçap
    this.spotI = 0;
    // Kamera pozu (drone görüşü)
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camQuat = new THREE.Quaternion();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');

    this.group = new THREE.Group();
    this._buildMesh();
    this._section = 'normal';
    this._last = '';
    this._start('weave');
  }

  // ---------- Model ----------
  _buildMesh() {
    const r = 0.177; // motor konumu (kol yarı boyu 0.25 m, 45°)
    const motors = [[r, -r], [-r, -r], [r, r], [-r, r]]; // ön sağ, ön sol, arka sağ, arka sol (ön = −z)
    const parts = [
      new THREE.BoxGeometry(0.15, 0.06, 0.24),
      new THREE.BoxGeometry(0.5, 0.018, 0.03).rotateY(Math.PI / 4),
      new THREE.BoxGeometry(0.5, 0.018, 0.03).rotateY(-Math.PI / 4),
      new THREE.BoxGeometry(0.06, 0.05, 0.05).translate(0, -0.06, -0.1), // gimbal kamera
      ...motors.map(([x, z]) => new THREE.CylinderGeometry(0.022, 0.022, 0.04, 10).translate(x, 0.02, z)),
    ];
    const geo = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    this.body = new THREE.Group();
    this.body.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x050507 })));
    this.body.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), new THREE.LineBasicMaterial({ color: 0x9a9aa6 })));
    this._geos = [geo, this.body.children[1].geometry];

    const propGeo = new THREE.CircleGeometry(0.12, 24).rotateX(-Math.PI / 2);
    this._geos.push(propGeo);
    this.props = motors.map(([x, z]) => {
      const m = new THREE.Mesh(propGeo, propMat);
      m.position.set(x, 0.046, z);
      this.body.add(m);
      return m;
    });

    // Seyir ışıkları: önde kırmızı, arkada yeşil; üstte çakar beyaz
    const ledGeo = new THREE.SphereGeometry(0.016, 8, 6);
    this._geos.push(ledGeo);
    const led = (hex, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k) });
    this._mats = [led(0xff1a1a, 5), led(0x1aff3a, 5), led(0xffffff, 0)];
    motors.forEach(([x, z]) => {
      const m = new THREE.Mesh(ledGeo, z < 0 ? this._mats[0] : this._mats[1]);
      m.position.set(x, -0.01, z);
      this.body.add(m);
    });
    this.strobe = new THREE.Mesh(ledGeo, this._mats[2]);
    this.strobe.position.set(0, 0.045, 0.03);
    this.body.add(this.strobe);
    this.group.add(this.body);

    // Spot ışığının huzmesi (dünya koordinatında, gövdeye bağlı değil)
    const beamGeo = new THREE.CylinderGeometry(0.03, 1, 1, 24, 1, true).translate(0, -0.5, 0);
    this._geos.push(beamGeo);
    this.beamMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0.8, 0.86, 1) }, uInt: { value: 0 } },
      vertexShader: beamVert, fragmentShader: beamFrag,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.beam.frustumCulled = false;
    this.group.add(this.beam);
  }

  // Drone görüşündeyken kendi gövdesi ve huzmesi kameranın önünü kapatmasın
  setFirstPerson(on) {
    this.body.visible = !on;
    this.beam.visible = !on;
  }

  // ---------- Manevralar ----------
  _start(kind) {
    this._last = kind;
    this.t = 0;
    this.man = this[`_${kind}`]();
    this.man.kind = kind;
  }

  _next(section) {
    const options = {
      breakdown: ['hover', 'orbit'],
      build: ['orbit', 'hover'],
    }[section] || ['weave', 'weave', 'sweep', 'orbit', 'hover'];
    const pool = options.filter((k) => k !== this._last);
    this._start(pick(pool.length ? pool : options));
  }

  get _xr() { return [this.area.xMin + 1, this.area.xMax - 1]; }
  get _zr() { return [this.area.zMin + 1, this.area.zMax - 1]; }

  _curve(points) {
    return new THREE.CatmullRomCurve3(points, false, 'centripetal');
  }

  // Ahead-look: yolda biraz ileriye, baş hizasının biraz üstüne bak; sahneye doğru hafif çekilsin
  _lookAlong(curve, u, out, stageBias = 0.3, y = 2.0) {
    const v = Math.min(1, u + 0.1);
    curve.getPointAt(v, out).addScaledVector(curve.getTangentAt(v), 4);
    out.y = y;
    return out.lerp(this.booth, stageBias);
  }

  // Alçak irtifada kalabalığın üstünde slalom
  _weave() {
    const [x0, x1] = this._xr, [z0, z1] = this._zr;
    const P = this.pos;
    const toStage = P.z > (z0 + z1) / 2;
    const zEnd = toStage ? z0 + 0.5 : z1 - 0.5;
    const n = 5;
    const side = Math.random() < 0.5 ? -1 : 1;
    const pts = [P.clone()];
    for (let i = 1; i <= n; i++) {
      const s = (i % 2 ? side : -side) * rnd(0.12, 0.42);
      pts.push(new THREE.Vector3(clamp(s * (x1 - x0), x0, x1), rnd(2.8, 3.4), P.z + (zEnd - P.z) * (i / n)));
    }
    const curve = this._curve(pts);
    return {
      dur: Math.max(7, curve.getLength() / rnd(3.2, 4.2)), feel: FEEL.cruise,
      pos: (u, out) => curve.getPointAt(u, out),
      look: (u, out) => this._lookAlong(curve, u, out, toStage ? 0.25 : 0.55),
    };
  }

  // Arkada yüksekten yana geçiş (genel plan)
  _sweep() {
    const [x0, x1] = this._xr, [z0, z1] = this._zr;
    const from = this.pos.x > 0 ? x1 : x0, to = this.pos.x > 0 ? x0 : x1;
    const z = z1 - rnd(0, (z1 - z0) * 0.25), y = this.highAlt;
    const a = new THREE.Vector3(from, y, z), b = new THREE.Vector3(to, y, z);
    return {
      dur: Math.max(8, Math.abs(to - from) / 2.6), feel: FEEL.calm,
      pos: (u, out) => out.lerpVectors(a, b, smooth(u)),
      look: (u, out) => out.copy(this.booth).setY(this.stageH + 1),
    };
  }

  // DJ'in önünde yay çizerek döner
  _orbit() {
    const r = this.big ? rnd(9, 13) : rnd(4, 6.5);
    const y = Math.max(MIN_ALT, this.stageH + rnd(1.8, 2.8));
    const cz = this.booth.z;
    const a0 = clamp(Math.atan2(this.pos.x, Math.max(0.5, this.pos.z - cz)), -1.1, 1.1);
    const a1 = a0 > 0 ? rnd(-1.1, -0.5) : rnd(0.5, 1.1);
    return {
      dur: rnd(11, 15), feel: FEEL.calm,
      pos: (u, out) => {
        const a = a0 + (a1 - a0) * smooth(u);
        return out.set(Math.sin(a) * r, y, Math.max(cz + Math.cos(a) * r, this.area.zMin + 0.5));
      },
      look: (u, out) => out.copy(this.booth),
    };
  }

  // Kalabalığın üstünde alçakta asılı kalır ve yavaşça döner: hayranlarla yüz yüze
  _hover() {
    const [x0, x1] = this._xr, [z0, z1] = this._zr;
    const c = new THREE.Vector3(rnd(x0 * 0.6, x1 * 0.6), rnd(2.9, 3.4), rnd(z0, z0 + (z1 - z0) * 0.6));
    const yaw0 = this.yaw, turn = (Math.random() < 0.5 ? -1 : 1) * rnd(2.2, 4);
    return {
      dur: rnd(12, 16), feel: FEEL.calm,
      pos: (u, out) => out.set(c.x + Math.sin(this.time * 0.4) * 0.4, c.y + Math.sin(this.time * 0.6) * 0.15, c.z + Math.cos(this.time * 0.33) * 0.4),
      look: (u, out) => {
        const a = yaw0 + turn * smooth(u);
        return out.set(c.x - Math.sin(a) * 5, 1.4, c.z - Math.cos(a) * 5);
      },
    };
  }

  // Drop: yüksekten kalabalığın içine dalış, alçaktan sahneye doğru hızlı geçiş, yanda tırmanış
  _dive() {
    const [x0, x1] = this._xr, [z0, z1] = this._zr;
    const P = this.pos;
    const side = P.x > 0 ? -1 : 1;
    const pts = [
      P.clone(),
      new THREE.Vector3(P.x * 0.5, MIN_ALT + 0.15, clamp(P.z - 3, z0, z1)),
      new THREE.Vector3(side * (x1 - x0) * 0.1, MIN_ALT + 0.2, z0 + 1),
      new THREE.Vector3(side * (x1 - x0) * 0.35, Math.min(this.ceil, 5), z0 + (z1 - z0) * 0.35),
    ];
    const curve = this._curve(pts);
    return {
      dur: Math.max(5, curve.getLength() / 8), feel: FEEL.sport,
      pos: (u, out) => curve.getPointAt(u, out),
      look: (u, out) => this._lookAlong(curve, u, out, u < 0.5 ? 0.1 : 0.5, u < 0.4 ? 1.2 : 2.2),
    };
  }

  // ---------- Kare güncellemesi ----------
  update(dt, d) {
    this.time += dt;
    this.t += dt;
    if (d.dropNow) this._start('dive');
    else if (d.section !== this._section && (d.section === 'breakdown' || d.section === 'build')) this._next(d.section);
    else if (this.t >= this.man.dur) this._next(d.section);
    this._section = d.section;

    const m = this.man, u = Math.min(1, Math.max(0, this.t / m.dur));
    m.pos(u, this._tp);
    m.look(u, this._tl);
    this._tp.y = clamp(this._tp.y, MIN_ALT, this.ceil);

    // Yay-sönüm + rüzgâr, küçük adımlarla
    const f = m.feel;
    const steps = Math.ceil(dt / 0.02), h = dt / steps;
    const wv = this._wind, t = this.time;
    for (let i = 0; i < steps; i++) {
      const a = this.acc;
      a.subVectors(this._tp, this.pos).multiplyScalar(f.w * f.w).addScaledVector(this.vel, -2 * 0.9 * f.w);
      a.x += Math.sin(t * 0.31 + wv[0]) * 0.35 + Math.sin(t * 1.7 + wv[1]) * 0.12;
      a.y += Math.sin(t * 0.47 + wv[2]) * 0.15;
      a.z += Math.sin(t * 0.23 + wv[1]) * 0.35 + Math.sin(t * 1.3 + wv[0]) * 0.12;
      if (a.length() > f.amax) a.setLength(f.amax);
      this.vel.addScaledVector(a, h);
      if (this.vel.length() > f.vmax) this.vel.setLength(f.vmax);
      this.pos.addScaledVector(this.vel, h);
      this._bounds();
    }

    // Gövde eğimi: yatay ivme yönünde yatar (ileri ivme → burun aşağı, sağa ivme → sağa yatış)
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const aFwd = this.acc.x * fx + this.acc.z * fz;
    const aRight = this.acc.x * -fz + this.acc.z * fx;
    this.pitch = ema(this.pitch, -Math.atan2(aFwd, G), dt, 0.12);
    this.roll = ema(this.roll, -Math.atan2(aRight, G), dt, 0.12);

    // Yaw: bakış noktasına sınırlı hızla döner
    const dir = this._tl.clone().sub(this.pos);
    const dy = wrapPi(Math.atan2(-dir.x, -dir.z) - this.yaw);
    this.yaw = wrapPi(this.yaw + clamp(dy * 3, -f.yawRate, f.yawRate) * dt);
    // Gimbal: eğimi dengeler, yalnızca yukarı/aşağı bakışı izler
    const gT = clamp(Math.atan2(dir.y, Math.max(0.01, Math.hypot(dir.x, dir.z))), -1.35, 0.25);
    this.gimbal = ema(this.gimbal, gT, dt, 0.3);

    // Kamera: gövdenin altındaki gimbal; gövde yatışının küçük bir kısmı ve pervane titreşimi sızar
    const vib = Math.sin(t * 93) * 0.0009 + Math.sin(t * 151) * 0.0006;
    this._euler.set(this.gimbal + this.pitch * 0.08 + vib, this.yaw, this.roll * 0.18 + vib * 0.7);
    this.camQuat.setFromEuler(this._euler);
    this.camPos.set(fx * 0.1, -0.09, fz * 0.1).add(this.pos);
    this.camLook.set(0, 0, -10).applyQuaternion(this.camQuat).add(this.camPos);

    this._updateLights(dt, d, fx, fz);

    // Model
    this.group.position.copy(this.pos);
    this.body.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');
    const thrust = this.acc.clone().add(UP.clone().multiplyScalar(G)).length() / G;
    this.props.forEach((p, i) => { p.rotation.y += dt * (55 + 25 * thrust) * (i === 0 || i === 3 ? 1 : -1); });
  }

  _bounds() {
    const p = this.pos, v = this.vel, A = this.area;
    const minY = p.z < A.zMin - 0.5 ? this.stageH + 2.2 : MIN_ALT; // sahnenin üstünde daha yüksek
    if (p.y < minY) { p.y = minY; v.y = Math.max(0, v.y); }
    if (p.y > this.ceil) { p.y = this.ceil; v.y = Math.min(0, v.y); }
    p.x = clamp(p.x, A.xMin - 1, A.xMax + 1);
    p.z = clamp(p.z, A.zMin - 4, A.zMax + 1);
  }

  _updateLights(dt, d, fx, fz) {
    const I = d.inst;
    // Spot gimbal'la ileri-aşağı bakar (~27°)
    const ld = new THREE.Vector3(fx * 0.5, -1, fz * 0.5).normalize();
    const len = (this.pos.y - HEAD_Y) / -ld.y;
    const hit = this.pos.clone().addScaledVector(ld, len);
    const r = 0.45 + len * 0.3;
    this.spot.set(hit.x, hit.z, r);
    const base = { breakdown: 0.4, build: 0.45 + 0.55 * d.build, drop: 1 }[d.section] ?? 0.6;
    this.spotI = ema(this.spotI, base * (0.55 + 0.45 * I.kick.hit) * d.act, dt, 0.05);

    this.beam.position.copy(this.pos).y -= 0.07;
    this.beam.quaternion.setFromUnitVectors(DOWN, ld);
    this.beam.scale.set(r, len + 0.3, r);
    this.beamMat.uniforms.uInt.value = this.spotI * 0.35;

    // Çakar: her kick'te ve 1.2 sn'de bir kısa parlama
    const blink = (this.time % 1.2) < 0.06 ? 1 : 0;
    this._mats[2].color.setScalar(8 * Math.max(blink, I.kick.hit * I.kick.hit * d.act));
  }

  get altitude() { return this.pos.y; }
  get speed() { return this.vel.length(); }

  dispose() {
    this._geos.forEach((g) => g.dispose());
    this._mats.forEach((m) => m.dispose());
    this.body.children[0].material.dispose();
    this.body.children[1].material.dispose();
    this.beamMat.dispose();
  }
}
