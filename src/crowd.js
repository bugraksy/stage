// Kalabalık: kameraya dönük silüet kartları (tek draw call, instanced).
// Her kişinin kendi bakış yönü var (çoğu sahneye, dağınık; bazıları yana ya da arkaya dönük). Kart kameraya
// dönse de silüet bu yöne göre çizilir: yandan görünende omuz daralır, burun ve kollar baktığı yöne çıkar.
// Kafa / omuz / kollar fragment shader'da mesafe alanıyla (SDF) çizilir: içi siyah, kenarı ince gri çizgi.
// Hareketler doğrudan sesten gelir: kick'te zıplama ve yumruk, bas ile hafif yaylanma, kafa sallama.
// Drone etkileşimi: yakındakiler ona uzanır ve telefon kaldırır, tam altındakiler pervane rüzgârından
// eğilip çömelir, drone'un spot ışığı düştüğü yerdeki kişileri aydınlatır.
import * as THREE from 'three';

const QW = 1.3, QH = 2.45; // kart boyu (m); taban y=0

const vertex = /* glsl */ `
attribute vec4 iA; // x, z, boy ölçeği, faz
attribute vec4 iR; // kişiye özel rastgele sayılar
uniform float uY, uKick, uJump, uBass, uSway, uBt;
uniform vec3 uDrone;   // drone konumu
uniform float uDroneOn;
uniform vec3 uSpot;    // drone spotu: x, z, yarıçap
uniform float uSpotI;
uniform vec2 uFocus;   // herkesin baktığı yer (DJ kabini)
varying vec2 vP;
varying vec2 vO;       // x: kameraya ne kadar dönük (1 önü, −1 arkası), y: yan (ekranda baktığı taraf)
varying vec4 vR;
varying vec4 vD;       // yakınlık, drone'un ekrandaki yönü (−1 sol .. 1 sağ), spot ışığı, rüzgâr
varying float vDepth;
void main() {
  float s = iA.z;
  vec2 dd = iA.xy - uDrone.xz;
  float dist = length(dd);
  float alt = uDrone.y - uY;
  float near = uDroneOn * (1.0 - smoothstep(1.0, 6.0, dist)) * (1.0 - smoothstep(3.5, 9.5, alt));
  float wash = uDroneOn * (1.0 - smoothstep(0.2, 2.0, dist)) * (1.0 - smoothstep(2.7, 4.6, alt));
  float jumper = step(iR.x, max(uJump, near * 0.8));
  float lift = jumper * uKick * (0.09 + 0.13 * iR.y) + uBass * 0.035 * iR.z - wash * 0.14;
  float sway = uSway * 0.09 * sin(3.14159 * uBt + iA.w * 6.2831);
  vec3 base = vec3(iA.x, uY + lift, iA.y);
  vec3 toCam = cameraPosition - base;
  toCam.y = 0.0;
  vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x) + vec3(1e-5, 0.0, 0.0));
  vec2 q = vec2(position.x * ${QW.toFixed(2)}, position.y * ${QH.toFixed(2)});
  vec2 away = dd / max(dist, 1e-3);
  vec2 r2 = vec2(right.x, right.z);
  float lean = dot(r2, away) * wash * 0.35; // pervane rüzgârı: drone'dan uzağa eğil
  vec3 w = base + right * (q.x + (sway + lean) * q.y / 1.7) * s + vec3(0.0, q.y * s, 0.0);
  vP = q;
  vR = iR;
  float lit = uSpotI * (1.0 - smoothstep(uSpot.z * 0.25, uSpot.z, length(iA.xy - uSpot.xy)));
  vD = vec4(near, dot(r2, -away), lit, wash);
  // Bakış yönü: sahneye ±25°; ~%12'si yana/arkaya dönük; drone yaklaşınca ona döner
  float h1 = fract(iA.w * 37.13), h2 = fract(iA.w * 91.71);
  vec2 toF = uFocus - iA.xy;
  float ang = atan(toF.x, toF.y) + (h1 - 0.5) * 0.9;
  if (h2 < 0.12) ang += (h2 < 0.05 ? 3.14159 : (h2 < 0.085 ? 1.5708 : -1.5708)) + (h1 - 0.5) * 0.8;
  ang += sin(uBt * 0.25 + iA.w * 12.0) * 0.12; // ara sıra etrafına bakınır
  vec2 f = vec2(sin(ang), cos(ang));
  f = normalize(mix(f, -away, near * 0.9) + vec2(1e-4, 0.0));
  vec2 c2 = normalize(toCam.xz + vec2(1e-5, 0.0));
  vO = vec2(dot(f, c2), dot(f, r2));
  vec4 mv = viewMatrix * vec4(w, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const fragment = /* glsl */ `
uniform float uKick, uHands, uPump, uNod, uPhones, uGlow, uFog;
uniform vec3 uRim, uTint, uSpotCol;
varying vec2 vP;
varying vec4 vR;
varying vec4 vD;
varying vec2 vO;
varying float vDepth;

float sdCircle(vec2 p, float r) { return length(p) - r; }
float sdBox(vec2 p, vec2 b, float r) { vec2 d = abs(p) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
float sdSeg(vec2 p, vec2 a, vec2 b, float r) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }

void main() {
  vec2 p = vP;
  vec4 r = vR;
  float pr = 1.0 - abs(vO.x);                           // 0: önden/arkadan, 1: tam profil
  float sd = vO.y >= 0.0 ? 1.0 : -1.0;                  // ekranda baktığı taraf
  float sw = (0.18 + 0.06 * r.z) * mix(1.0, 0.58, pr);  // omuz genişliği (profilde dar)
  float hr = 0.095 + 0.022 * r.w;                       // kafa yarıçapı
  float nod = uNod * uKick * (0.025 + 0.025 * r.x);     // kafa sallama
  vec2 hc = vec2(0.012 * (r.y - 0.5) + vO.y * 0.035, 1.6 - nod);
  float d = sdCircle(p - hc, hr);
  d = smin(d, sdCircle(p - hc - vec2(sd * hr * 0.92, -0.025), 0.026 * pr), 0.02);    // burun (profil)
  if (r.x > 0.82) d = min(d, sdCircle(p - hc - vec2(0.0, hr * 0.95), 0.045));      // topuz
  else if (r.x < 0.12) d = min(d, sdBox(p - hc - vec2(0.0, hr * 0.55), vec2(hr * 1.25, 0.02), 0.01)); // şapka siperi
  d = smin(d, sdBox(p - vec2(0.0, 1.44), vec2(0.05, 0.08), 0.02), 0.03);
  d = smin(d, sdBox(p - vec2(0.0, 0.7), vec2(sw, 0.68), 0.1), 0.05);

  vec2 shL = vec2(-sw + 0.05, 1.3), shR = vec2(sw - 0.05, 1.3);
  float phone = 1e3;
  float reach = vD.x;
  if (r.y < max(uHands, reach * 0.75)) {
    float pump = uPump * 0.1;
    vec2 toward = vec2(reach * vD.y * 0.08, reach * 0.1); // drone'a doğru uzan
    vec2 hR = vec2(0.24 + 0.12 * r.w, 1.98 + 0.14 * r.x + pump) + toward;
    hR.x = mix(hR.x, sd * (0.2 + 0.1 * r.w), pr); // profilde iki kol da ileri-yukarı
    d = min(d, sdSeg(p, shR, hR, 0.042));
    d = min(d, sdCircle(p - hR, 0.05));
    if (r.z > 0.4 - reach * 0.6) {
      vec2 hL = vec2(-0.22 - 0.12 * r.x, 1.94 + 0.14 * r.w + pump * 0.85) + toward;
      hL.x = mix(hL.x, sd * (0.12 + 0.1 * r.x), pr);
      d = min(d, sdSeg(p, shL, hL, 0.042));
      d = min(d, sdCircle(p - hL, 0.05));
    }
  } else {
    d = smin(d, sdSeg(p, shL, vec2(-sw - 0.04, 0.62), 0.05), 0.04);
    if (r.w < max(uPhones, reach * 0.85)) {
      // telefonu kaldırmış: ekranı parlıyor
      vec2 hp = vec2(mix(0.16, sd * 0.26, pr), 1.86);
      d = min(d, sdSeg(p, shR, hp, 0.042));
      phone = sdBox(p - hp - vec2(0.0, 0.06), vec2(0.04, 0.07), 0.01);
      d = min(d, phone);
    } else {
      d = smin(d, sdSeg(p, shR, vec2(sw + 0.04, 0.62), 0.05), 0.04);
    }
  }

  float px = max(fwidth(d), 1e-4);
  float alpha = clamp(0.5 - d / px, 0.0, 1.0);
  if (alpha <= 0.01) discard;
  float lw = px * 1.2;                                   // ~1 piksellik kontur
  float edge = clamp(1.0 - abs(d + lw * 0.5) / (lw * 0.5 + px * 0.5), 0.0, 1.0);

  float fog = exp(-pow(uFog * vDepth, 2.0));
  vec3 fill = vec3(0.016, 0.016, 0.02) + uTint * 0.05 * uGlow + uSpotCol * vD.z * 0.16;
  vec3 rim = (uRim * (0.55 + 0.45 * uGlow) + uTint * 0.2) * (0.75 + 0.5 * r.x) + uSpotCol * vD.z * 1.1;
  vec3 c = mix(fill, rim, edge);
  // Telefon ekranı sahibine bakar: arkadan görünce parlar, önden görünce sırtı karanlık (flaş noktası hariç)
  if (phone < 0.0) c = mix(vec3(0.75, 0.85, 1.0) * 1.6, vec3(0.03), smoothstep(-0.2, 0.4, vO.x));
  gl_FragColor = vec4(c * fog, alpha);
}`;

export class Crowd {
  // positions: [x0, z0, x1, z1, ...]
  constructor(positions, { y = 0, scale = [0.92, 1.08] } = {}) {
    const n = positions.length / 2;
    const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    const a = new Float32Array(n * 4), r = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      a[i * 4] = positions[i * 2];
      a[i * 4 + 1] = positions[i * 2 + 1];
      a[i * 4 + 2] = scale[0] + Math.random() * (scale[1] - scale[0]);
      a[i * 4 + 3] = Math.random();
      for (let j = 0; j < 4; j++) r[i * 4 + j] = Math.random();
    }
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('iR', new THREE.InstancedBufferAttribute(r, 4));
    g.instanceCount = n;
    this.max = n;
    this.uniforms = {
      uY: { value: y }, uKick: { value: 0 }, uJump: { value: 0 }, uBass: { value: 0 }, uSway: { value: 0 }, uBt: { value: 0 },
      uHands: { value: 0 }, uPump: { value: 0 }, uNod: { value: 0 }, uPhones: { value: 0 }, uGlow: { value: 0 }, uFog: { value: 0.03 },
      uRim: { value: new THREE.Color(0.34, 0.34, 0.37) }, uTint: { value: new THREE.Color(0, 0, 0) },
      uDrone: { value: new THREE.Vector3(0, -100, 0) }, uDroneOn: { value: 0 },
      uFocus: { value: new THREE.Vector2(0, -3) },
      uSpot: { value: new THREE.Vector3(0, 0, 1) }, uSpotI: { value: 0 }, uSpotCol: { value: new THREE.Color(0.8, 0.86, 1) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: vertex, fragmentShader: fragment, alphaToCoverage: true,
    });
    this.geometry = g;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }

  setCount(n) { this.geometry.instanceCount = Math.max(0, Math.min(this.max, Math.round(n))); }

  set(values) {
    for (const k in values) {
      const u = this.uniforms[k];
      if (!u) continue;
      if (u.value.isColor || u.value.isVector3 || u.value.isVector2) u.value.copy(values[k]);
      else u.value = values[k];
    }
  }

  dispose() {
    this.geometry.dispose();
    this.mesh.material.dispose();
  }
}

// Kalabalık yerleşimi: titreşimli ızgara. Sıra, sahneye yakınları öne alır (kalabalık azaldıkça arkalar boşalır).
export function placeCrowd(area, blocked = [], spacing = 0.62) {
  const pts = [];
  for (let z = area.zMin; z <= area.zMax; z += spacing) {
    for (let x = area.xMin; x <= area.xMax; x += spacing) {
      const px = x + (Math.random() - 0.5) * spacing * 0.7;
      const pz = z + (Math.random() - 0.5) * spacing * 0.7;
      if (blocked.some((b) => px > b.x0 && px < b.x1 && pz > b.z0 && pz < b.z1)) continue;
      const depth = area.zMax - area.zMin;
      pts.push({ x: px, z: pz, prio: (pz - area.zMin) / depth + Math.random() * 0.6 + Math.abs(px) / (area.xMax - area.xMin) * 0.3 });
    }
  }
  pts.sort((a, b) => a.prio - b.prio);
  const out = new Float32Array(pts.length * 2);
  pts.forEach((p, i) => { out[i * 2] = p.x; out[i * 2 + 1] = p.z; });
  return out;
}
