import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { AudioEngine } from './audio.js';
import { STYLES, classify } from './styles.js';
import { buildVenue } from './venue.js';
import { Crowd, placeCrowd } from './crowd.js';
import { LightRig } from './lights.js';
import { Labels } from './labels.js';
import { Director } from './director.js';
import { Drone } from './drone.js';
import { initUI, settings } from './ui.js';

// ---------- Render ----------
// WebGL açılamazsa (GPU çökmelerinden sonra tarayıcı kapatabiliyor) düğmeleri ölü bırakmak yerine nedenini göster.
function showGpuError() {
  document.querySelector('#start .card').innerHTML = `
    <h1>STAGE</h1>
    <p><b>Tarayıcı 3D çizimi (WebGL) açmadı.</b> Genelde ekran kartı sürücüsü birkaç kez çöktükten sonra tarayıcı bunu kapatır.</p>
    <ul>
      <li>Tarayıcıyı <b>tamamen</b> kapatıp aç (tüm pencereler; sağ alttaki sistem tepsisinde de açık kalmasın).</li>
      <li>Ayarlar → Sistem → <b>“Kullanılabilir olduğunda grafik hızlandırmayı kullan”</b> açık olsun.</li>
      <li>Olmazsa sayfayı diğer tarayıcıda (Edge / Chrome) aç.</li>
    </ul>
    <div class="row"><button class="primary" onclick="location.reload()">Yeniden dene</button></div>`;
}
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
} catch (err) {
  showGpuError();
  throw err;
}
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); // three.js geri gelince sahneyi yeniden kurar
  console.warn('WebGL bağlamı kaybedildi; geri yüklenmesi bekleniyor.');
});
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
scene.fog = new THREE.FogExp2(0x000000, 0.03);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 500);

// Ara görüntüde MSAA yok: AMD Radeon iGPU + ANGLE/D3D11'de MSAA'lı yarım hassasiyetli hedef ile bloom
// birlikte ekranı tamamen karartıyordu (ölçüldü: samples 4 → 0/81 aydınlık nokta, samples 0 → 57/81).
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.85, 0.45, 0.22);
composer.addPass(bloom);
composer.addPass(new OutputPass());

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

// ---------- Sahne ----------
const audio = new AudioEngine();
const director = new Director(camera, renderer.domElement);
const labels = new Labels(document.getElementById('labels'));
let venue, crowd, dj, rig, drone;

function loadVenue(key) {
  if (venue) {
    scene.remove(venue.group, crowd.mesh, dj.mesh, drone.group);
    venue.dispose(); crowd.dispose(); dj.dispose(); rig.dispose(); drone.dispose();
  }
  venue = buildVenue(key);
  scene.add(venue.group);
  scene.fog.density = venue.cfg.fog;
  crowd = new Crowd(placeCrowd(venue.crowdArea, venue.blocked));
  dj = new Crowd(new Float32Array([venue.booth.x, venue.booth.z]), { y: venue.booth.y, scale: [1, 1] });
  scene.add(crowd.mesh, dj.mesh);
  for (const c of [crowd, dj]) c.set({ uFog: venue.cfg.fog });
  crowd.set({ uFocus: new THREE.Vector2(venue.booth.x, venue.booth.z) });
  dj.set({ uFocus: new THREE.Vector2(0, venue.crowdArea.zMax) }); // DJ kalabalığa bakar
  rig = new LightRig(venue, scene);
  drone = new Drone(venue);
  scene.add(drone.group);
  director.setVenue(venue, drone);
  setCrowd(settings.crowd);
}

function setCrowd(pct) {
  crowd.setCount(Math.min(crowd.max, (venue.cfg.maxCrowd * pct) / 100));
}

let styleKey = 'techno', style = STYLES.techno, styleTimer = 0;
function applyStyle(key) {
  styleKey = key;
  style = STYLES[key];
  const css = (hex) => '#' + hex.toString(16).padStart(6, '0');
  labels.setColor('bass', css(style.laser[0]));
  labels.setColor('mid', css(style.laser[1]));
}

// ---------- Kalabalık davranışı (tamamen sesten) ----------
const crowdState = { uJump: 0, uHands: 0, uSway: 0, uPhones: 0 };
const ema = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

function updateCrowd(d) {
  const I = d.inst, st = d.style;
  const energy = Math.max(I.kick.level, I.bass.level);
  let t;
  switch (d.section) {
    case 'drop': {
      const fade = Math.min(1, Math.max(0, (d.dropAge - 8) / 8));
      t = { uJump: 1 - 0.4 * fade, uHands: 0.85 - 0.45 * fade, uSway: 0.05, uPhones: 0.02 };
      break;
    }
    case 'breakdown':
      t = { uJump: 0.03, uHands: 0.12 + 0.3 * I.mid.level, uSway: 0.9, uPhones: 0.28 };
      break;
    case 'build':
      t = { uJump: 0.2 * d.build, uHands: 0.3 + 0.6 * d.build, uSway: 0.5 * (1 - d.build), uPhones: 0.12 * (1 - d.build) };
      break;
    default:
      t = { uJump: st.jump * (0.15 + 0.85 * energy), uHands: 0.04 + 0.3 * I.mid.level * energy + 0.08 * I.hats.level, uSway: st.sway * 0.5, uPhones: 0.04 };
  }
  for (const k in t) crowdState[k] = ema(crowdState[k], t[k] * d.act, d.dt, 0.6);
  const live = {
    ...crowdState,
    uKick: I.kick.hit * d.act, uPump: I.kick.hit * d.act, uBass: I.bass.level * d.act, uNod: st.nod, uBt: d.bt,
    uGlow: rig.glow, uTint: rig.tint,
    uDrone: drone.pos, uDroneOn: 1, uSpot: drone.spot, uSpotI: drone.spotI,
  };
  crowd.set(live);
  dj.set({ ...live, uJump: 0, uHands: d.section === 'drop' && d.dropAge < 2 ? 1 : 0, uSway: 0.3 * d.act, uNod: 1, uPhones: 0, uDroneOn: 0, uSpotI: 0 });
}

// ---------- Döngü ----------
let dropTime = -1e9;
let dropNow = false;
audio.addEventListener('drop', () => { dropTime = audio.time; dropNow = true; });

const ui = initUI({
  audio,
  onVenue: loadVenue,
  onCrowd: setCrowd,
  onCamera: (m) => director.setMode(m),
  onStyle: (k) => { if (k === 'auto') styleTimer = 99; else applyStyle(k); },
  onLabels: (v) => labels.setVisible(v),
});

loadVenue(settings.venue);
director.setMode(settings.camera);
applyStyle(settings.style === 'auto' ? styleKey : settings.style);
labels.setVisible(settings.labels);

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  // rAF zaman damgası ilk karede performance.now()'dan önce olabilir: dt asla negatif olmasın
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  audio.sensitivity = settings.sensitivity;
  audio.update(dt);

  if (settings.style === 'auto' && audio.activity > 0.5) {
    styleTimer += dt;
    if (styleTimer > 4) {
      styleTimer = 0;
      const k = classify(audio.bpm, audio.centroid);
      if (k !== styleKey) applyStyle(k);
    }
  }

  const I = audio.inst;
  const d = {
    dt, time: audio.time, act: audio.activity, bt: audio.beatTime, beat: audio.beatCount, tick: audio.tick,
    bpm: audio.bpm, section: audio.section, build: audio.buildProgress, dropNow, dropAge: audio.time - dropTime,
    kickOnset: audio.onset, inst: I, level: audio.level, style, light: settings.light, strobe: settings.strobe,
  };
  rig.update(d);
  drone.update(dt, d);
  updateCrowd(d);
  dj.mesh.visible = director.showDj;
  drone.setFirstPerson(director.inDrone);
  director.update(dt, {
    dropNow, tick: d.tick, beat: d.beat, act: d.act,
    pulse: I.kick.hit, camBob: crowdState.uJump * I.kick.hit * 0.08,
  });
  rig.updateView(camera, renderer.domElement.height / renderer.getPixelRatio());
  labels.update(camera, rig.anchors, I);
  ui.hud(audio, style.name);
  ui.osd(director.inDrone && drone);
  composer.render();
  dropNow = false;
}
requestAnimationFrame(frame);
