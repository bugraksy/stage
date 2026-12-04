// Mekanlar: geometri + ışık/kamera/efekt montaj noktaları.
// Koordinatlar: sahnenin ön kenarı z=0, sahne z<0'da, seyirci z>0'da; +y yukarı.
import * as THREE from 'three';
import { withLighting, lightingGLSL } from './shading.js';

export const VENUES = {
  club: {
    name: 'Kulüp', indoor: true, floorW: 26, floorD: 26, ceiling: 8.5,
    stageW: 12, stageD: 5, stageH: 1.1, screenW: 11, screenH: 4.2, maxCrowd: 650,
    heads: 8, lasers: 1, strobes: 4, fog: 0.035, wall: 0x0c0b12, floor: 0x14121a, bar: true,
  },
  warehouse: {
    name: 'Warehouse', indoor: true, floorW: 34, floorD: 40, ceiling: 12,
    stageW: 14, stageD: 6, stageH: 1.4, screenW: 13, screenH: 5, maxCrowd: 1600,
    heads: 12, lasers: 2, strobes: 8, fog: 0.04, wall: 0x1a1918, floor: 0x1d1c1b, pillars: true,
  },
  festival: {
    name: 'Festival Ana Sahne', indoor: false, floorW: 80, floorD: 95, ceiling: null,
    stageW: 34, stageD: 12, stageH: 2.4, screenW: 26, screenH: 10, maxCrowd: 6000,
    heads: 18, lasers: 3, strobes: 12, fog: 0.011, floor: 0x0d140d, pyro: true,
  },
};

const metal = new THREE.MeshStandardMaterial({ color: 0x2a2a30, metalness: 0.8, roughness: 0.35 });
const black = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.6 });

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function floorMaterial(color) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: withLighting({ uColor: { value: new THREE.Color(color) } }),
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      ${lightingGLSL}
      void main() {
        vec2 g = abs(fract(vWorld.xz * 0.5) - 0.5);
        float tile = 0.85 + 0.15 * smoothstep(0.47, 0.5, max(g.x, g.y));
        vec3 c = stageLight(vWorld, vec3(0.0, 1.0, 0.0), uColor * tile);
        // sahneye bakan parlak yansıma şeridi
        float sheen = pow(max(0.0, 1.0 - abs(vWorld.x) / 30.0), 2.0) * exp(-max(vWorld.z, 0.0) * 0.06);
        c += uStageCol * uStageInt * sheen * 0.12;
        gl_FragColor = vec4(c, 1.0);
        #include <fog_fragment>
      }`,
  });
}

function skyDome() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uGlow: { value: new THREE.Color(0x3a1a5a) } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uGlow; varying vec3 vDir;
      void main(){ float h = max(vDir.y, 0.0);
        vec3 c = mix(uGlow * 0.6, vec3(0.002, 0.004, 0.015), pow(h, 0.35));
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), mat);
  const n = 1500, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random() * Math.PI * 2, v = Math.random() * 0.9 + 0.08;
    const r = 380;
    pos.set([Math.cos(u) * Math.cos(v * Math.PI / 2) * r, Math.sin(v * Math.PI / 2) * r, Math.sin(u) * Math.cos(v * Math.PI / 2) * r], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xaab4ff, size: 1.2, sizeAttenuation: false, fog: false }));
  const grp = new THREE.Group();
  grp.add(dome, stars);
  return grp;
}

export function buildVenue(key) {
  const cfg = VENUES[key];
  const { floorW, floorD, stageW, stageD, stageH, screenW, screenH } = cfg;
  const group = new THREE.Group();
  const emissive = []; // ışık modülünün renklendireceği LED şerit materyalleri

  // Zemin
  const floorExtra = cfg.indoor ? 0 : 160;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(floorW + floorExtra, floorD + stageD + 6 + floorExtra), floorMaterial(cfg.floor));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, (floorD - stageD - 6) / 2);
  group.add(floor);

  // Sahne platformu ve ön LED şeridi
  group.add(box(stageW, stageH, stageD, black, 0, stageH / 2, -stageD / 2));
  const lip = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  emissive.push(lip);
  group.add(box(stageW, 0.06, 0.06, lip, 0, stageH - 0.03, 0.02));

  // DJ kabini
  const boothZ = -Math.min(stageD * 0.45, 3);
  const boothY = stageH;
  group.add(box(2.8, 1.0, 0.85, black, 0, boothY + 0.5, boothZ));
  const boothLed = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  emissive.push(boothLed);
  group.add(box(2.7, 0.75, 0.02, boothLed, 0, boothY + 0.45, boothZ + 0.44));
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.4, metalness: 0.3 });
  const jogMat = new THREE.MeshBasicMaterial({ color: 0x33ccff, toneMapped: false });
  for (const x of [-0.95, -0.55, 0.55, 0.95]) {
    group.add(box(0.36, 0.08, 0.42, deckMat, x, boothY + 1.04, boothZ - 0.05));
    const jog = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.125, 24), jogMat);
    jog.rotation.x = -Math.PI / 2;
    jog.position.set(x, boothY + 1.085, boothZ - 0.08);
    group.add(jog);
  }
  group.add(box(0.5, 0.09, 0.42, deckMat, 0, boothY + 1.045, boothZ - 0.05));
  for (let i = 0; i < 4; i++) {
    const fader = box(0.03, 0.012, 0.05, jogMat, -0.15 + i * 0.1, boothY + 1.095, boothZ - 0.1);
    group.add(fader);
  }

  // LED ekran yeri (materyali ışık modülü verir)
  const screens = [{ w: screenW, h: screenH, pos: new THREE.Vector3(0, stageH + 0.4 + screenH / 2, -stageD + 0.25), rotY: 0 }];

  // Truss
  const trussY = stageH + screenH + 1.8;
  const trussFrontZ = -0.6, trussBackZ = -stageD * 0.65;
  for (const z of [trussFrontZ, trussBackZ]) group.add(box(stageW + 2, 0.35, 0.35, metal, 0, trussY, z));
  for (const x of [-(stageW / 2 + 1), stageW / 2 + 1]) {
    for (const z of [trussFrontZ, trussBackZ]) group.add(box(0.35, trussY, 0.35, metal, x, trussY / 2, z));
  }

  // Moving head yerleri: ön ve arka truss boyunca + sahne zemini
  const heads = [];
  const perRow = Math.ceil(cfg.heads / 2);
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < perRow && heads.length < cfg.heads; i++) {
      const x = (i / (perRow - 1) - 0.5) * stageW;
      heads.push(new THREE.Vector3(x, trussY - 0.4, r === 0 ? trussFrontZ : trussBackZ));
    }
  }
  if (cfg.pyro) {
    for (let i = 0; i < 6; i++) heads.push(new THREE.Vector3((i / 5 - 0.5) * stageW * 0.9, stageH + 0.3, -0.8));
  }
  const fixtureGeo = new THREE.BoxGeometry(0.35, 0.4, 0.35);
  for (const h of heads) {
    const fx = new THREE.Mesh(fixtureGeo, black);
    fx.position.copy(h).y += 0.25;
    group.add(fx);
  }

  const lasers = [];
  for (let i = 0; i < cfg.lasers; i++) {
    const x = cfg.lasers === 1 ? 0 : (i / (cfg.lasers - 1) - 0.5) * stageW * 0.7;
    lasers.push(new THREE.Vector3(x, cfg.lasers === 1 ? trussY - 0.5 : stageH + 0.2, cfg.lasers === 1 ? trussFrontZ : -0.4));
  }

  const strobes = [];
  for (let i = 0; i < cfg.strobes; i++) {
    strobes.push(new THREE.Vector3(((i + 0.5) / cfg.strobes - 0.5) * (stageW + 1), trussY + 0.35, trussFrontZ));
  }

  // Hoparlör kuleleri
  for (const s of [-1, 1]) {
    const x = s * (stageW / 2 + 1.8);
    const h = cfg.indoor ? 3.2 : 4;
    group.add(box(1.4, h, 1.2, black, x, h / 2, 0.2));
    if (!cfg.indoor) {
      for (let i = 0; i < 10; i++) {
        const m = box(1.3, 0.45, 1.0, black, x, trussY + 2 - i * 0.5, 0.6 + i * 0.03);
        m.rotation.x = i * 0.025;
        group.add(m);
      }
    }
  }

  // Seyirci alanı
  const crowdArea = { xMin: -floorW / 2 + 1, xMax: floorW / 2 - 1, zMin: cfg.indoor ? 1.6 : 3.2, zMax: floorD - 1 };
  const pyro = [], co2 = [];
  for (let i = 0; i < 4; i++) co2.push(new THREE.Vector3((i / 3 - 0.5) * stageW * 0.85, stageH, -0.3));

  if (cfg.indoor) {
    const room = new THREE.Mesh(
      new THREE.BoxGeometry(floorW, cfg.ceiling, floorD + stageD + 6),
      new THREE.MeshStandardMaterial({ color: cfg.wall, roughness: 0.9, side: THREE.BackSide }),
    );
    room.position.set(0, cfg.ceiling / 2 - 0.01, (floorD - stageD - 6) / 2);
    group.add(room);
  }

  if (cfg.bar) {
    const barZ = floorD - 1.2;
    group.add(box(12, 1.1, 1.2, black, 0, 0.55, barZ));
    const barLed = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    emissive.push(barLed);
    group.add(box(12, 0.05, 0.05, barLed, 0, 1.12, barZ - 0.62));
    group.add(box(12, 0.05, 0.05, barLed, 0, 2.6, floorD - 0.05));
    crowdArea.zMax = barZ - 1.5;
  }

  let blocked = null;
  if (cfg.pillars) {
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x3a3836, roughness: 0.95 });
    const px = [-floorW / 2 + 7, floorW / 2 - 7];
    const pz = [];
    for (let z = 10; z < floorD - 2; z += 10) pz.push(z);
    for (const x of px) for (const z of pz) group.add(box(0.8, cfg.ceiling, 0.8, pillarMat, x, cfg.ceiling / 2, z));
    for (const z of pz) group.add(box(floorW, 0.6, 0.5, pillarMat, 0, cfg.ceiling - 0.3, z));
    blocked = (x, z) => px.some((cx) => pz.some((cz) => Math.abs(x - cx) < 0.9 && Math.abs(z - cz) < 0.9));
  }
  crowdArea.blocked = blocked;

  if (!cfg.indoor) {
    group.add(skyDome());
    // Çatı ve kuleler
    const roofY = trussY + 3;
    group.add(box(stageW + 8, 0.8, stageD + 4, metal, 0, roofY, -stageD / 2));
    for (const x of [-(stageW / 2 + 4), stageW / 2 + 4]) {
      for (const z of [1, -stageD - 1]) group.add(box(0.8, roofY, 0.8, metal, x, roofY / 2, z));
    }
    // Yan ekranlar
    for (const s of [-1, 1]) {
      screens.push({ w: 9, h: 5.2, pos: new THREE.Vector3(s * (stageW / 2 + 9), stageH + 6, -0.5), rotY: -s * 0.25 });
    }
    // Bariyer
    group.add(box(stageW + 6, 1.1, 0.15, metal, 0, 0.55, 2.2));
    // Alev noktaları
    for (let i = 0; i < 8; i++) pyro.push(new THREE.Vector3((i / 7 - 0.5) * stageW, stageH, -0.3));
    // Uzaktaki ağaçlar (siluet)
    const treeGeo = new THREE.ConeGeometry(2.5, 9, 6).translate(0, 4.5, 0);
    const trees = new THREE.InstancedMesh(treeGeo, new THREE.MeshBasicMaterial({ color: 0x020403 }), 140);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 140; i++) {
      const a = (i / 140) * Math.PI * 2;
      const r = 120 + Math.random() * 40;
      const s = 0.7 + Math.random() * 0.8;
      m.makeScale(s, s * (0.8 + Math.random() * 0.6), s).setPosition(Math.cos(a) * r, 0, 30 + Math.sin(a) * r);
      trees.setMatrixAt(i, m);
    }
    group.add(trees);
  }

  const crowdMid = (crowdArea.zMin + crowdArea.zMax) / 2;
  const scale = cfg.indoor ? 1 : 2.5;
  const cams = {
    dj: { pos: new THREE.Vector3(0, stageH + 1.72, boothZ - 0.75), look: new THREE.Vector3(0, 1.4, Math.min(crowdMid, 20)) },
    front: { pos: new THREE.Vector3(1.8, 1.72, crowdArea.zMin + 4 * scale), look: new THREE.Vector3(0, stageH + screenH * 0.45, -stageD) },
    side: { pos: new THREE.Vector3(stageW / 2 + 1.5, stageH + 3 * scale, 1.2), look: new THREE.Vector3(-stageW * 0.3, 1.5, crowdMid * 0.7) },
    wide: {
      pos: new THREE.Vector3(0, cfg.indoor ? cfg.ceiling - 1.6 : 14, crowdArea.zMax - (cfg.indoor ? 1 : 10)),
      look: new THREE.Vector3(0, stageH + screenH * 0.4, -stageD / 2),
    },
    drone: {
      orbit: true,
      center: new THREE.Vector3(0, stageH + 2, crowdMid * 0.45),
      radius: cfg.indoor ? Math.min(floorW, floorD) * 0.42 : 45,
      height: cfg.indoor ? cfg.ceiling - 1.5 : 22,
    },
  };

  return {
    cfg, group, emissive, screens, heads, lasers, strobes, pyro, co2, crowdArea, cams,
    dj: { x: 0, z: boothZ - 0.7, y: stageH },
    stageLightPos: new THREE.Vector3(0, trussY, -stageD * 0.3),
    trussY,
    dispose() {
      group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const mt of mats) if (mt !== metal && mt !== black) mt.dispose();
      });
    },
  };
}
