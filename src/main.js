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
import { Particles } from './particles.js';
import { Director } from './director.js';
import { initUI, settings } from './ui.js';
import { lighting } from './shading.js';

// ---------- Render ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
scene.fog = new THREE.FogExp2(0x050308, 0.03);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 1000);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.95, 0.55, 0.2);
composer.addPass(bloom);
composer.addPass(new OutputPass());

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

// ---------- Sahne durumu ----------
const audio = new AudioEngine();
const director = new Director(camera, renderer.domElement);
let venue, crowd, dj, lights, particles;

function loadVenue(key) {
  if (venue) {
    scene.remove(venue.group, crowd.mesh, dj.mesh);
    venue.dispose(); crowd.dispose(); dj.dispose(); lights.dispose(); particles.dispose();
  }
  venue = buildVenue(key);
  scene.add(venue.group);
  scene.fog.density = venue.cfg.fog;
  const a = venue.crowdArea;
  crowd = new Crowd(placeCrowd({ ...a, max: venue.cfg.maxCrowd, target: new THREE.Vector3(0, 0, -venue.cfg.stageD / 2) }));
  scene.add(crowd.mesh);
  dj = new Crowd([{ x: 0, z: 0, yaw: 0, scale: 1, energy: 1 }]);
  dj.mesh.position.set(venue.dj.x, venue.dj.y, venue.dj.z);
  scene.add(dj.mesh);
  lights = new LightRig(venue, scene);
  particles = new Particles(scene);
  director.setVenue(venue);
  setCrowd(settings.crowd);
}
function setCrowd(pct) { crowd.setCount(venue.cfg.maxCrowd * (pct / 100) ** 1.3); }

// ---------- Tür / palet ----------
let styleKey = 'house';
let styleCandidate = null, styleVotes = 0, styleTimer = 0;
const palette = STYLES.house.palette.map((h) => new THREE.Color(h));
const targetPalette = palette.map((c) => c.clone());
function applyStyle(key) {
  styleKey = key;
  STYLES[key].palette.forEach((h, i) => targetPalette[i].setHex(h));
}

// ---------- Kalabalık davranışı ----------
const crowdState = { uJump: 0, uBounce: 0, uHands: 0, uPump: 0, uSway: 0, uHeadbang: 0, uPhones: 0 };
function crowdTargets(d) {
  const st = d.style, e = d.act;
  let t;
  switch (d.section) {
    case 'drop': {
      const fade = Math.min(1, d.dropAge / 20);
      t = { uJump: 1, uBounce: 1, uHands: 0.9 - 0.45 * fade, uPump: 1, uSway: 0.05, uHeadbang: st.headbang, uPhones: 0.03 };
      break;
    }
    case 'breakdown':
      t = { uJump: 0, uBounce: 0.2, uHands: 0.25, uPump: 0, uSway: 0.9, uHeadbang: 0.05, uPhones: 0.2 };
      break;
    case 'build':
      t = { uJump: 0.2 * d.build, uBounce: 0.4 + 0.6 * d.build, uHands: 0.3 + 0.65 * d.build, uPump: d.build, uSway: 0.5 * (1 - d.build), uHeadbang: 0.15, uPhones: 0.15 * (1 - d.build) };
      break;
    default: {
      const energy = Math.min(1, d.energy * 1.2);
      t = { uJump: st.jump * (0.2 + 0.7 * energy), uBounce: 0.8, uHands: 0.1 + 0.4 * d.high * energy, uPump: 0.5, uSway: st.sway * 0.5, uHeadbang: st.headbang * (0.3 + 0.6 * d.bass), uPhones: 0.05 };
    }
  }
  for (const k in t) if (k !== 'uPhones') t[k] *= e;
  t.uPhones *= Math.min(1, e * 2);
  return t;
}

// ---------- Döngü ----------
const drive = { palette };
let dropTime = -1e9, lastDropBeat = 0, wasBuildHigh = false;
audio.addEventListener('drop', () => {
  drive.dropNow = true;
  dropTime = audio.time;
  lastDropBeat = audio.beatCount;
  const cfg = venue.cfg;
  particles.co2(venue.co2);
  particles.confetti({ w: cfg.floorW * 0.8, z0: venue.crowdArea.zMin, d: Math.min(venue.crowdArea.zMax - venue.crowdArea.zMin, 30), y: cfg.indoor ? cfg.ceiling - 0.5 : 18 }, palette, cfg.indoor ? 1500 : 2500);
});

const clock = new THREE.Clock();
const ui = initUI({
  audio,
  onVenue: loadVenue,
  onCrowd: setCrowd,
  onCamera: (m) => director.setMode(m),
  onStyle: (s) => { if (s !== 'auto') applyStyle(s); },
});
loadVenue(settings.venue);
director.setMode(settings.camera);

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.1);
  const time = clock.elapsedTime;
  audio.sensitivity = settings.sensitivity;
  audio.update(dt);

  // Otomatik tür: 8 saniye kararlı kalırsa değiştir
  styleTimer += dt;
  if (settings.style === 'auto' && styleTimer > 1 && audio.bpm > 0) {
    styleTimer = 0;
    const c = classify(audio.bpm, audio.centroid);
    if (c === styleCandidate) styleVotes++; else { styleCandidate = c; styleVotes = 1; }
    if (styleVotes >= 8 && c !== styleKey) applyStyle(c);
  }
  for (let i = 0; i < palette.length; i++) palette[i].lerp(targetPalette[i], 1 - Math.exp(-dt * 1.5));

  const b = audio.bands;
  Object.assign(drive, {
    dt, time, act: audio.activity, bt: audio.beatTime, beat: audio.beatCount, phase: audio.phase,
    tick: audio.tick, pulse: audio.beatPulse, kick: audio.kickPulse, bpm: audio.bpm,
    bass: Math.max(b.sub, b.bass), mid: (b.lowMid + b.mid) / 2, high: (b.highMid + b.high) / 2,
    level: audio.level, energy: audio.slow.level, section: audio.section, build: audio.buildProgress,
    dropAge: audio.time - dropTime, style: STYLES[styleKey], spec: audio.spectrum,
    master: settings.light, strobeOn: settings.strobe,
  });

  // Drop sonrası ilk 8 beat alev (festival); build zirvesinde CO2
  if (venue.cfg.pyro && drive.section === 'drop' && drive.tick && audio.beatCount - lastDropBeat < 8) particles.flames(venue.pyro);
  const buildHigh = drive.section === 'build' && drive.build > 0.95;
  if (buildHigh && !wasBuildHigh) particles.co2(venue.co2);
  wasBuildHigh = buildHigh;

  // Kalabalık
  const target = crowdTargets(drive);
  for (const k in target) crowdState[k] += (target[k] - crowdState[k]) * (1 - Math.exp(-dt / 0.5));
  crowd.set({ ...crowdState, uBeat: drive.bt });
  drive.crowdJump = crowdState.uJump;
  dj.set({ uBeat: drive.bt, uBounce: 0.6 * drive.act, uHeadbang: 0.7 * drive.act, uHands: drive.section === 'drop' && drive.dropAge < 2 ? 1 : 0, uSway: 0.3 * drive.act, uPump: 1 });

  lights.update(dt, drive);
  particles.update(dt, time);
  director.update(dt, drive);
  dj.mesh.visible = director.showDj;

  // Pus ışıkları yutsun: sis rengi sahne rengine kayar
  scene.fog.color.copy(lighting.uStageCol.value).multiplyScalar(0.03 + 0.05 * lighting.uStageInt.value);
  bloom.strength = 0.8 + 0.4 * drive.pulse * drive.act;

  composer.render();
  ui.hud(drive, audio, STYLES[styleKey].name, time);
  drive.dropNow = false;
}
frame();
