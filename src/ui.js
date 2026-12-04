// Kontrol paneli, HUD ve klavye kısayolları. Ayarlar tarayıcıda saklanır.
import { VENUES } from './venue.js';
import { CAM_MODES } from './director.js';
import { STYLES } from './styles.js';

const KEY = 'stage-settings-v1';
const defaults = { venue: 'club', camera: 'auto', crowd: 70, style: 'auto', light: 1, sensitivity: 1, strobe: true, inputId: '' };
export const settings = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
if (!VENUES[settings.venue]) settings.venue = defaults.venue;
if (!CAM_MODES[settings.camera]) settings.camera = defaults.camera;
const save = () => localStorage.setItem(KEY, JSON.stringify(settings));

const $ = (id) => document.getElementById(id);
const SECTION_TR = { normal: 'Groove', breakdown: 'Breakdown', build: 'Build-up', drop: 'DROP' };

function segmented(el, options, current, onPick) {
  el.innerHTML = '';
  for (const [value, label] of Object.entries(options)) {
    const b = document.createElement('button');
    b.textContent = label;
    b.dataset.value = value;
    b.classList.toggle('on', value === current);
    b.addEventListener('click', () => {
      el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      onPick(value);
    });
    el.appendChild(b);
  }
}

export function initUI({ audio, onVenue, onCrowd, onCamera, onStyle }) {
  const status = (msg, err = false) => { $('srcLabel').textContent = msg; $('srcLabel').classList.toggle('err', err); };
  const run = async (fn) => {
    try { await fn(); $('start').classList.add('hidden'); }
    catch (e) { status(e.message || String(e), true); }
  };

  // Ses kaynakları
  async function refreshInputs() {
    const sel = $('inputSel');
    const list = await audio.listInputs().catch(() => []);
    sel.innerHTML = '';
    list.forEach((d, i) => {
      const o = document.createElement('option');
      o.value = d.deviceId;
      o.textContent = d.label || `Giriş ${i + 1}`;
      sel.appendChild(o);
    });
    if (list.some((d) => d.deviceId === settings.inputId)) sel.value = settings.inputId;
  }
  refreshInputs();
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshInputs);
  $('btnInput').onclick = () => run(async () => {
    settings.inputId = $('inputSel').value;
    save();
    await audio.useInput(settings.inputId);
    await refreshInputs();
  });
  $('btnSystem').onclick = () => run(() => audio.useSystemAudio());
  $('fileIn').onchange = (e) => e.target.files[0] && run(() => audio.useFile(e.target.files[0]));
  $('btnDemo').onclick = () => run(() => audio.useDemo());
  $('startDemo').onclick = () => run(() => audio.useDemo());
  $('startClose').onclick = () => { $('start').classList.add('hidden'); $('panel').classList.remove('hidden'); };
  audio.addEventListener('sourcechange', () => status(audio.sourceLabel));

  // Mekan / kamera
  const venueOpts = Object.fromEntries(Object.entries(VENUES).map(([k, v]) => [k, v.name]));
  segmented($('venueSeg'), venueOpts, settings.venue, (v) => { settings.venue = v; save(); onVenue(v); });
  const setCam = (m) => {
    settings.camera = m; save(); onCamera(m);
    $('camSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.value === m));
  };
  segmented($('camSeg'), CAM_MODES, settings.camera, setCam);

  // Kaydırıcılar
  const bindRange = (id, key, fmt, cb) => {
    const el = $(id);
    el.value = settings[key];
    const show = () => { $(id + 'Val').textContent = fmt(settings[key]); };
    el.oninput = () => { settings[key] = Number(el.value); show(); save(); cb?.(settings[key]); };
    show();
  };
  bindRange('crowd', 'crowd', (v) => `%${v}`, onCrowd);
  bindRange('light', 'light', (v) => `%${Math.round(v * 100)}`);
  bindRange('sens', 'sensitivity', (v) => `${v.toFixed(2)}x`);
  $('strobe').checked = settings.strobe;
  $('strobe').onchange = () => { settings.strobe = $('strobe').checked; save(); };

  // Tür
  const sel = $('styleSel');
  sel.innerHTML = '<option value="auto">Otomatik (BPM + ton)</option>' +
    Object.entries(STYLES).map(([k, s]) => `<option value="${k}">${s.name}</option>`).join('');
  sel.value = settings.style;
  sel.onchange = () => { settings.style = sel.value; save(); onStyle(sel.value); };
  onStyle(settings.style);

  // Eylemler
  $('btnDrop').onclick = () => audio.triggerDrop();
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
  $('btnFull').onclick = fullscreen;
  const togglePanel = () => $('panel').classList.toggle('hidden');
  $('btnPanel').onclick = togglePanel;

  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (k === 'h') document.body.classList.toggle('clean');
    else if (k === 'f') fullscreen();
    else if (k === 'd') audio.triggerDrop();
    else if (k >= '1' && k <= '7') setCam(Object.keys(CAM_MODES)[Number(k) - 1]);
  });

  // HUD
  const meters = ['sub', 'bass', 'lowMid', 'mid', 'highMid', 'high'].map((k) => {
    const el = document.createElement('i');
    $('meters').appendChild(el);
    return [k, el];
  });
  let hudT = 0;
  return {
    hud(d, a, styleName, time) {
      for (const [k, el] of meters) el.style.transform = `scaleY(${Math.max(0.03, a.bands[k])})`;
      $('beatDot').style.opacity = 0.15 + 0.85 * d.pulse;
      if (time - hudT < 0.2) return;
      hudT = time;
      $('bpm').textContent = a.bpm ? a.bpm.toFixed(1) : '--';
      $('genre').textContent = styleName + (settings.style === 'auto' ? ' (oto)' : '');
      $('section').textContent = d.act > 0.3 ? SECTION_TR[d.section] : 'Sessiz';
      $('section').dataset.s = d.act > 0.3 ? d.section : 'silent';
    },
  };
}
