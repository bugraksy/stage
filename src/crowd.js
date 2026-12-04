// Instanced kalabalık: binlerce kişi tek draw call. Tüm hareket (zıplama, el kaldırma,
// telefon, kafa sallama, sallanma) vertex shader'da beat zamanına göre hesaplanır.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { withLighting, lightingGLSL } from './shading.js';

function personGeometry() {
  const tag = (g, part) => {
    g = g.index ? g.toNonIndexed() : g;
    g.deleteAttribute('uv');
    const n = g.attributes.position.count;
    g.setAttribute('part', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
    return g;
  };
  const body = new THREE.CylinderGeometry(0.19, 0.15, 1.45, 7, 1).translate(0, 0.725, 0);
  const head = new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.6, 0);
  const armL = new THREE.BoxGeometry(0.08, 0.62, 0.08).translate(-0.22, 1.42 - 0.31, 0);
  const armR = new THREE.BoxGeometry(0.08, 0.62, 0.08).translate(0.22, 1.42 - 0.31, 0);
  const phone = new THREE.BoxGeometry(0.075, 0.13, 0.012).translate(0.22, 1.42 - 0.66, 0.05);
  return mergeGeometries([tag(body, 0), tag(head, 1), tag(armL, 2), tag(armR, 3), tag(phone, 4)]);
}

const vertex = /* glsl */ `
attribute float part;
attribute vec4 iA;     // x, z, yön (yaw), boy ölçeği
attribute vec4 iB;     // faz, enerji, rastgele, rastgele2
attribute vec3 iColor; // kıyafet
attribute vec3 iSkin;
uniform float uBeat, uJump, uBounce, uHands, uPump, uSway, uHeadbang, uPhones;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vAlbedo;
varying float vPhone;
#include <fog_pars_vertex>

vec3 rx(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c); }
vec3 ry(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
vec3 rz(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z); }

void main() {
  vec3 p = position;
  vec3 n = normal;
  float ph = iB.x, en = iB.y, rnd = iB.z, rnd2 = iB.w;
  float bt = uBeat + ph * 0.1;
  float b = fract(bt);
  float hop = sin(3.14159 * b);

  float handsUp = smoothstep(rnd - 0.1, rnd + 0.1, uHands * (0.55 + en * 0.7));
  float phoneOn = step(rnd2, uPhones);

  if (part > 1.5) {
    float side = part < 2.5 ? -1.0 : 1.0;
    float up = handsUp;
    float pump = uPump * up * hop * 0.45;
    float a = mix(0.08 + 0.12 * uBounce * hop, 2.75 - pump, up);
    float splay = up * (0.3 + 0.15 * sin(bt * 1.5707 + rnd * 6.0));
    if (side > 0.0) {
      a = mix(a, 1.95, phoneOn);
      splay = mix(splay, -0.25, phoneOn);
    }
    vec3 sh = vec3(0.22 * side, 1.42, 0.0);
    p = rz(rx(p - sh, -a), -side * splay) + sh;
    n = rz(rx(n, -a), -side * splay);
    if (part > 3.5 && phoneOn < 0.5) p = sh; // telefon yoksa üçgenleri yok et
  } else if (part > 0.5) {
    vec3 neck = vec3(0.0, 1.48, 0.0);
    float nod = uHeadbang * (0.3 + en * 0.7) * 0.5 * hop;
    p = rx(p - neck, nod) + neck;
    n = rx(n, nod);
  }

  float sw = uSway * 0.13 * sin(3.14159 * bt + ph * 6.2831);
  p = rz(p, sw);
  n = rz(n, sw);
  p.y *= 1.0 - uBounce * 0.05 * (1.0 - hop);

  float lift = uJump * (0.15 + en * 0.85) * 0.34 * hop;
  p *= iA.w;
  p = ry(p, iA.z);
  n = ry(n, iA.z);
  vec3 wp = (modelMatrix * vec4(p + vec3(iA.x, lift, iA.y), 1.0)).xyz; // mesh yalnızca ötelenir

  vWorld = wp;
  vN = n;
  vAlbedo = part < 0.5 ? iColor : iSkin;
  vPhone = part > 3.5 ? 1.0 : 0.0;
  vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragment = /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vAlbedo;
varying float vPhone;
#include <fog_pars_fragment>
${lightingGLSL}

void main() {
  vec3 n = normalize(vN);
  vec3 c = stageLight(vWorld, n, vAlbedo);
  vec3 V = normalize(cameraPosition - vWorld);
  float rim = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0);
  c += uStageCol * uStageInt * rim * 0.5;
  if (vPhone > 0.5) c = vec3(0.7, 0.82, 1.0) * 3.0;
  gl_FragColor = vec4(c, 1.0);
  #include <fog_fragment>
}
`;

const CLOTHES = [0x111111, 0x1a1a1f, 0x202833, 0x2b2b2b, 0x0d0d14, 0x3a2f2a, 0x1c2a44, 0xe8e8e8, 0x8a1c2b, 0x2e5d3a, 0x5a3d8a, 0xc9a227];
const SKINS = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x5c3a21];

// placements: [{ x, z, yaw, scale?, energy? }]
export class Crowd {
  constructor(placements, rng = Math.random) {
    const base = personGeometry();
    const geo = new THREE.InstancedBufferGeometry();
    for (const name of ['position', 'normal', 'part']) geo.setAttribute(name, base.attributes[name]);
    const n = placements.length;
    const A = new Float32Array(n * 4), B = new Float32Array(n * 4);
    const C = new Float32Array(n * 3), S = new Float32Array(n * 3);
    const col = new THREE.Color();
    placements.forEach((p, i) => {
      A.set([p.x, p.z, p.yaw, p.scale ?? 0.9 + rng() * 0.2], i * 4);
      B.set([rng(), p.energy ?? rng() ** 0.7, rng(), rng()], i * 4);
      col.setHex(CLOTHES[Math.floor(rng() ** 1.6 * CLOTHES.length)]).toArray(C, i * 3);
      col.setHex(SKINS[Math.floor(rng() * SKINS.length)]).toArray(S, i * 3);
    });
    geo.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4));
    geo.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4));
    geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(C, 3));
    geo.setAttribute('iSkin', new THREE.InstancedBufferAttribute(S, 3));
    geo.instanceCount = n;
    this.max = n;

    this.uniforms = withLighting({
      uBeat: { value: 0 }, uJump: { value: 0 }, uBounce: { value: 0 }, uHands: { value: 0 },
      uPump: { value: 0 }, uSway: { value: 0 }, uHeadbang: { value: 0 }, uPhones: { value: 0 },
    });
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: vertex, fragmentShader: fragment, fog: true });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.geometry = geo;
    base.dispose();
  }

  setCount(n) { this.geometry.instanceCount = Math.max(0, Math.min(this.max, Math.round(n))); }

  set(values) { for (const k in values) this.uniforms[k].value = values[k]; }

  dispose() { this.geometry.dispose(); this.mesh.material.dispose(); }
}

// Seyirci alanını doldur: sahneye yakın olanlar önce (sayı azalınca ön taraf dolu kalır).
export function placeCrowd({ xMin, xMax, zMin, zMax, max, target, blocked, spacing = 0.62, rng = Math.random }) {
  const pts = [];
  for (let z = zMin; z < zMax; z += spacing) {
    for (let x = xMin; x < xMax; x += spacing) {
      const px = x + (rng() - 0.5) * spacing * 0.8;
      const pz = z + (rng() - 0.5) * spacing * 0.8;
      if (blocked && blocked(px, pz)) continue;
      // Sahne önüne doğru yoğunlaşan, kenarları doğal bir dağılım
      const d = Math.hypot(px * 0.8, pz - zMin) + rng() * 3;
      pts.push({ x: px, z: pz, d });
    }
  }
  pts.sort((a, b) => a.d - b.d);
  return pts.slice(0, max).map((p) => ({
    x: p.x,
    z: p.z,
    yaw: Math.atan2(target.x - p.x, target.z - p.z) + (rng() - 0.5) * 0.6,
    // ön sıralar daha enerjik
    energy: Math.min(1, rng() ** 0.8 * (1.25 - Math.min(1, p.d / 40) * 0.5)),
  }));
}
