// Kontrol paneli, HUD ve klavye kısayolları. Ayarlar tarayıcıda saklanır.
import { VENUES } from './venue.js';
import { CAM_MODES } from './director.js';
import { STYLES } from './styles.js';
import { INSTRUMENTS, WAVE_COLS } from './audio.js';

const KEY = 'stage.settings.v2';
const defaults = { venue: 'club', camera: 'auto', crowd: 70, style: 'auto', light: 1, sensitivity: 1, strobe: true, labels: true, inputId: '' };
function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
export const settings = { ...defaults, ...load() };
if (!VENUES[settings.venue]) settings.venue = defaults.venue;
if (!CAM_MODES[settings.camera]) settings.camera = defaults.camera;
if (settings.style !== 'auto' && !STYLES[settings.style]) settings.style = 'auto';
const save = () => localStorage.setItem(KEY, JSON.stringify(settings));
const $ = (id) => document.getElementById(id);

const SECTIONS = { normal: 'GROOVE', breakdown: 'BREAKDOWN', build: 'BUILD-UP', drop: 'DROP' };
// Rekordbox "3 Band" renkleri: bas mavi, mid turuncu, tiz beyaz (üst üste katmanlar)
const WAVE_LAYERS = [
  { k: 1, color: '#1f5fff', gain: 1.0 },
  { k: 2, color: '#ff9a1a', gain: 1.25 },
  { k: 3, color: '#f4f4f4', gain: 1.8 },
];

export function initUI({ audio, onVenue, onCrowd, onCamera, onStyle, onLabels }) {
  const status = (t) => { $('srcStatus').textContent = t; };
  const run = async (fn) => {
    try {
      await fn();
      $('start').classList.add('hidden');
      status(audio.sourceLabel);
    } catch (e) {
      const msg = e && e.name === 'NotAllowedError' ? 'İzin verilmedi ya da paylaşım iptal edildi.' : (e && e.message) || String(e);
      status('Hata: ' + msg);
      $('panel').classList.remove('hidden');
      $('start').classList.add('hidden');
    }
  };

  // ---- Kaynaklar ----
  async function refreshInputs() {
    try {
      const list = await audio.listInputs();
      const sel = $('inputSel');
      sel.innerHTML = '';
      list.forEach((d, i) => {
        const o = document.createElement('option');
        o.value = d.deviceId;
        o.textContent = d.label || `Giriş ${i + 1}`;
        sel.appendChild(o);
      });
      if (list.some((d) => d.deviceId === settings.inputId)) sel.value = settings.inputId;
    } catch { /* izin yoksa liste boş kalır */ }
  }
  refreshInputs();
  $('btnInput').onclick = () => run(async () => {
    settings.inputId = $('inputSel').value;
    save();
    await audio.useInput(settings.inputId);
    refreshInputs();
  });
  $('btnTab').onclick = $('startTab').onclick = () => run(() => audio.useSystemAudio());
  $('fileIn').onchange = (e) => e.target.files[0] && run(() => audio.useFile(e.target.files[0]));
  $('btnDemo').onclick = $('startDemo').onclick = () => run(() => audio.useDemo());
  $('startPanel').onclick = () => { $('start').classList.add('hidden'); $('panel').classList.remove('hidden'); };
  audio.addEventListener('sourcechange', () => status(audio.sourceLabel));

  // ---- Seçim grupları ----
  const seg = (rootId, items, current, onPick) => {
    const root = $(rootId);
    const buttons = {};
    for (const [key, label] of items) {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => { select(key); onPick(key); };
      root.appendChild(b);
      buttons[key] = b;
    }
    const select = (key) => { for (const k in buttons) buttons[k].classList.toggle('on', k === key); };
    select(current);
    return select;
  };
  seg('venues', Object.entries(VENUES).map(([k, v]) => [k, v.name]), settings.venue, (k) => {
    settings.venue = k; save(); onVenue(k);
  });
  const setCam = seg('cams', Object.entries(CAM_MODES), settings.camera, (k) => {
    settings.camera = k; save(); onCamera(k);
  });
  const camKeys = Object.keys(CAM_MODES);

  const styleSel = $('style');
  styleSel.innerHTML = '<option value="auto">Otomatik (BPM + ton)</option>' +
    Object.entries(STYLES).map(([k, s]) => `<option value="${k}">${s.name}</option>`).join('');
  styleSel.value = settings.style;
  styleSel.onchange = () => { settings.style = styleSel.value; save(); onStyle(settings.style); };

  const slider = (id, key, fmt, cb) => {
    const el = $(id);
    el.value = settings[key];
    const show = () => { if (fmt) fmt(Number(el.value)); };
    show();
    el.oninput = () => { settings[key] = Number(el.value); save(); show(); cb && cb(settings[key]); };
  };
  slider('crowd', 'crowd', (v) => { $('crowdVal').textContent = v + '%'; }, onCrowd);
  slider('light', 'light');
  slider('sens', 'sensitivity');
  const check = (id, key, cb) => {
    const el = $(id);
    el.checked = settings[key];
    el.onchange = () => { settings[key] = el.checked; save(); cb && cb(el.checked); };
  };
  check('strobe', 'strobe');
  const labelsCb = $('labelsOn');
  check('labelsOn', 'labels', onLabels);

  // ---- Köşe butonları, kısayollar ----
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
  const togglePanel = () => $('panel').classList.toggle('hidden');
  $('btnDrop').onclick = () => audio.triggerDrop();
  $('btnFull').onclick = fullscreen;
  $('btnPanel').onclick = togglePanel;
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'h') document.body.classList.toggle('clean');
    else if (k === 'f') fullscreen();
    else if (k === 'p') togglePanel();
    else if (k === 'd') audio.triggerDrop();
    else if (k === 'l') { labelsCb.checked = !labelsCb.checked; labelsCb.onchange(); }
    else if (k >= '1' && k <= String(camKeys.length)) {
      const m = camKeys[Number(k) - 1];
      settings.camera = m; save(); setCam(m); onCamera(m);
    }
  });

  // ---- HUD ----
  const meters = {};
  for (const key in INSTRUMENTS) {
    const row = document.createElement('div');
    row.className = 'meter';
    row.innerHTML = `<span>${INSTRUMENTS[key].label}</span><div class="bar"><i></i></div><b></b>`;
    $('meters').appendChild(row);
    meters[key] = { bar: row.querySelector('i'), dot: row.querySelector('b') };
  }
  const canvas = $('wave');
  const g = canvas.getContext('2d');
  let lastSection = '';

  return {
    // Drone görüşündeyken kamera göstergesi (drone yoksa gizli)
    osd(drone) {
      $('osd').classList.toggle('off', !drone);
      if (!drone) return;
      $('osdAlt').textContent = `H ${drone.altitude.toFixed(1)} m`;
      $('osdSpd').textContent = `${drone.speed.toFixed(1)} m/s`;
    },
    hud(audio, styleName) {
      $('bpm').textContent = audio.bpm ? audio.bpm.toFixed(1) : '--';
      if (audio.section !== lastSection) {
        lastSection = audio.section;
        const el = $('section');
        el.textContent = SECTIONS[audio.section];
        el.className = 'badge ' + audio.section;
      }
      $('styleName').textContent = styleName + (settings.style === 'auto' ? ' (oto)' : '');
      for (const key in meters) {
        const s = audio.inst[key];
        meters[key].bar.style.transform = `scaleX(${s.level.toFixed(3)})`;
        meters[key].dot.style.opacity = (s.hit || 0).toFixed(3);
      }
      // Kayan 3 bant dalga (en yeni sütun sağda)
      const W = canvas.width, H = canvas.height, mid = H / 2;
      g.clearRect(0, 0, W, H);
      const cw = W / WAVE_COLS;
      for (const layer of WAVE_LAYERS) {
        g.fillStyle = layer.color;
        for (let i = 0; i < WAVE_COLS; i++) {
          const j = ((audio.waveHead + i) % WAVE_COLS) * 4;
          const h = Math.min(1, audio.wave[j + layer.k] * layer.gain) * mid;
          if (h > 0.4) g.fillRect(i * cw, mid - h, cw + 0.4, h * 2);
        }
      }
    },
  };
}
