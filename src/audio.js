// Ses kaynağı + analiz.
// Asıl analiz ses iş parçacığında (analyzer.worklet.js) sabit ~11.6 ms adımlarla yapılır; buradaki kod
// her ekran karesinde biriken adımları sırayla işler. Böylece kick/hi-hat algılama ve BPM, ekran
// 60 FPS de olsa 15 FPS de olsa aynı sonucu verir.
// Her enstrüman bandı için iki sinyal üretilir:
//   level: son birkaç saniyenin dinamik aralığına göre 0..1. Sıkıştırılmış (mastering'li) müzikte de
//          tavana yapışmaz: sabit ses ~0.5'te durur, vuruşlar ve boşluklar 0 ile 1 arasında oynar.
//   hit:   o banda özgü ani enerji artışı (vuruş) algılanınca 1'e sıçrar, sönümlenir.
// Görseller doğrudan bu sinyallere bağlıdır. BPM saati yalnızca ışık hareketlerinin temposu ve
// bölüm (breakdown / build-up / drop) takibi içindir.
import { startDemo } from './demo.js';
import workletUrl from './analyzer.worklet.js?url';

// hz: [alt, üst] kesim. Alt ≤ 25 Hz ise yüksek geçiren, üst ≥ 15 kHz ise alçak geçiren filtre yok.
export const INSTRUMENTS = {
  // gate: bandın son tepesine bu kadar dB yakın olmayan vuruş sayılmaz (kick bandına düşen bas notaları elenir)
  kick:  { label: 'KICK',    hz: [20, 120],     hit: { gap: 0.2,  decay: 7,  min: 6, gate: 4 } },
  bass:  { label: 'BASS',    hz: [40, 250] },
  mid:   { label: 'MID',     hz: [300, 3000] },
  clap:  { label: 'CLAP',    hz: [1500, 5000],  hit: { gap: 0.15, decay: 6,  min: 5 } },
  ride:  { label: 'RIDE',    hz: [4000, 12000] },
  hats:  { label: 'HI-HATS', hz: [7000, 20000], hit: { gap: 0.07, decay: 12, min: 4 } },
};
const INST_KEYS = Object.keys(INSTRUMENTS);
// Rekordbox / Mixxx tarzı 3 bant dalga: Mixxx'in analyzerwaveform.cpp'sindeki ayrım (600 Hz / 4000 Hz).
const LOW_MID_HZ = 600, MID_HIGH_HZ = 4000;
const lr4 = (type, hz) => [[type, hz], [type, hz]];
const bandFilters = ([lo, hi]) => [...(lo > 25 ? lr4('hp', lo) : []), ...(hi < 15000 ? lr4('lp', hi) : [])];
const WAVE_FILTERS = [bandFilters([0, LOW_MID_HZ]), bandFilters([LOW_MID_HZ, MID_HIGH_HZ]), bandFilters([MID_HIGH_HZ, 20000])];
const HOP_SECS = 0.01161; // Mixxx kStepSecs: 44.1 kHz'de 512 örnek
export const WAVE_COLS = 360; // HUD'daki dalga: her sütun bir adım (~4 s geçmiş)

const BPM_MIN = 78; // BPM bu aralığa katlanır: [78, 180)
const BPM_MAX = 180;
const MIN_RANGE = 10; // dB: dinamik aralık en az bu kadar sayılır (sabit ses ~0.5'te durur)
const SILENCE_DB = -95;
const HIT_HIST = 130; // vuruş eşiği için ~1.5 s geçmiş (adım sayısı)

const ema = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const toDb = (power) => 10 * Math.log10(power + 1e-12);

// Zarf takipçisi: tepe yavaşça iner, taban yavaşça çıkar; değer bu aralıktaki konumdur.
// Uzaktayken hızlı yaklaşırlar, böylece sessizlikten sonra müzik başlayınca birkaç saniyede oturur.
function tracker() { return { pk: -60, fl: -60 }; }
function dynamicLevel(t, db, dt) {
  t.pk = db > t.pk ? db : t.pk - dt * (3 + 0.3 * (t.pk - db));
  t.fl = db < t.fl ? db : t.fl + dt * (2 + 0.5 * (db - t.fl));
  const range = Math.max(t.pk - t.fl, MIN_RANGE);
  const lo = (t.pk + t.fl - range) / 2;
  return clamp01((db - lo) / range) * clamp01((db - SILENCE_DB) / 15);
}

export class AudioEngine extends EventTarget {
  constructor() {
    super();
    this.ctx = null;
    this.sourceLabel = 'Kaynak yok';
    this.sensitivity = 1;

    // Enstrümanlar: { db, level, hit, presence }
    this.inst = {};
    this._inst = {};
    for (const k of INST_KEYS) {
      this.inst[k] = { db: -120, level: 0, hit: 0, presence: 0 };
      this._inst[k] = { tr: tracker(), pow: 0, longPk: -40, mx: -120, prev: [-120, -120, -120, -120], hist: [], last: -1 };
    }
    this.level = 0;
    this._levelTr = tracker();
    this._levelLongPk = -30;
    this._levelPow = 0;
    this.levelPresence = 0;
    this.centroid = 1500; // Hz, yavaş ortalama ("parlaklık")
    // Kayan dalga: halka tampon, sütun başına [tümü, low, mid, high] tepe değerleri (0..1, otomatik kazançlı)
    this.wave = new Float32Array(WAVE_COLS * 4);
    this.waveHead = 0;
    this._wavePeak = 0.05;
    this._hops = [];
    this.hopDt = HOP_SECS;

    // Kick → BPM
    this.lastKick = -10;
    this.kickAmp = 0;
    this._onsets = []; // ses saatine göre kick zamanları
    this._bpmTimer = 0;
    this._bpmCandidate = 0;
    this.bpm = 0;
    this.phase = 0;      // beat içindeki konum 0..1
    this.beatCount = 0;  // beat saatinin saydığı beat'ler
    this.tick = false;   // bu karede beat saati vurdu
    this.onset = false;  // bu karede kick algılandı
    this.beatPulse = 0;  // tick'te 1, sönümlenir

    // Bölümler
    this.fast = { level: 0, bass: 0, high: 0 };
    this.slow = { level: 0, bass: 0, high: 0 };
    this.section = 'normal'; // normal | breakdown | build | drop
    this.buildProgress = 0;
    this._lowBassT = 0;
    this._breakdownT = 0;
    this._dropUntil = 0;
    this._lvlHist = [];
    this._lvlTimer = 0;
    this.activity = 0;   // müzik çalıyor mu (0..1)
    this.time = 0;
  }

  _ensure() {
    this._ready ||= this._init();
    return this._ready.then(() => this.ctx.state === 'suspended' && this.ctx.resume());
  }

  async _init() {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(workletUrl);
    const hop = Math.round(ctx.sampleRate * HOP_SECS);
    this.hopDt = hop / ctx.sampleRate;
    // Çıkışsız worklet: hoparlöre bağlı olmasa da tarayıcı onu çalıştırır.
    this.worklet = new AudioWorkletNode(ctx, 'stage-analyzer', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 2,
      channelCountMode: 'explicit',
      processorOptions: { hop, bands: [...WAVE_FILTERS, ...INST_KEYS.map((k) => bandFilters(INSTRUMENTS[k].hz))] },
    });
    this.worklet.port.onmessage = (e) => this._hops.push(e.data);
    // Yalnızca tür tahmini için spektral ağırlık merkezi
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this._db = new Float32Array(this.analyser.frequencyBinCount);
    this._binHz = ctx.sampleRate / this.analyser.fftSize;
    this.ctx = ctx;
  }

  _disconnect() {
    if (this._demoStop) { this._demoStop(); this._demoStop = null; }
    if (this.input) { this.input.disconnect(); this.input = null; }
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    if (this.mediaEl) {
      this.mediaEl.pause();
      URL.revokeObjectURL(this.mediaEl.src);
      this.mediaEl = null;
    }
    this._hops.length = 0;
    this.sourceLabel = 'Kaynak yok';
  }

  _connect(node, label) {
    this.input = node;
    node.connect(this.analyser);
    node.connect(this.worklet);
    this.sourceLabel = label;
    this.dispatchEvent(new Event('sourcechange'));
  }

  async listInputs() {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'audioinput');
  }

  // Mikser / ses kartı girişi. Ses hoparlöre geri verilmez (geri besleme olmasın).
  async useInput(deviceId) {
    await this._ensure();
    this._disconnect();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 2,
      },
    });
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    track.addEventListener('ended', () => this._sourceEnded());
    this._connect(this.ctx.createMediaStreamSource(stream), track.label || 'Ses girişi');
  }

  // Tarayıcı sekmesi (YouTube vb.) ya da tüm sistem sesi. Paylaşım penceresinde ses kutusu açık olmalı.
  async useSystemAudio() {
    await this._ensure();
    this._disconnect();
    // Varsayılanda tarayıcı paylaşılan sekmeye geçer ve sahne arkada kalır; CaptureController bunu engeller.
    const controller = 'CaptureController' in window ? new CaptureController() : undefined;
    const stream = await navigator.mediaDevices.getDisplayMedia({
      controller,
      video: { frameRate: { max: 5 }, width: { max: 640 } }, // yalnızca ses lazım; görüntü yakalama hafif kalsın
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
    // Promise çözüldüğü görevin içinde çağrılmalı: arada başka await olmamalı.
    try { controller?.setFocusBehavior('no-focus-change'); } catch { /* tüm ekran paylaşımında desteklenmez */ }
    const track = stream.getAudioTracks()[0];
    if (!track) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('Ses gelmedi. Paylaşım penceresinde YouTube sekmesini seç ve "Sekme sesini de paylaş" açık kalsın.');
    }
    this.stream = stream;
    track.addEventListener('ended', () => this._sourceEnded());
    const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
    this._connect(this.ctx.createMediaStreamSource(stream), surface === 'browser' ? 'Tarayıcı sekmesi' : 'Sistem sesi');
  }

  async useFile(file) {
    await this._ensure();
    this._disconnect();
    const el = new Audio();
    el.src = URL.createObjectURL(file);
    el.loop = true;
    this.mediaEl = el;
    const node = this.ctx.createMediaElementSource(el);
    node.connect(this.ctx.destination);
    this._connect(node, file.name);
    await el.play();
  }

  async useDemo() {
    await this._ensure();
    this._disconnect();
    const out = this.ctx.createGain();
    out.connect(this.ctx.destination);
    this._demoStop = startDemo(this.ctx, out);
    this._connect(out, 'Demo set (126 BPM)');
  }

  _sourceEnded() {
    this._disconnect();
    this.dispatchEvent(new Event('sourcechange'));
  }

  // Elle drop (klavye D / buton)
  triggerDrop() {
    this.section = 'drop';
    const period = this.bpm > 0 ? 60 / this.bpm : 0.5;
    this._dropUntil = this.time + period * 32;
    this._breakdownT = 0;
    this._lowBassT = 0;
    this.beatCount = Math.ceil(this.beatCount / 4) * 4; // drop = bar başı
    this.phase = 0;
    this.tick = true;
    this.beatPulse = 1;
    this.dispatchEvent(new Event('drop'));
  }

  // Kick'ler arası süre (kalabalığın zıplama süresi)
  get kickPeriod() { return Math.min(0.55, Math.max(0.28, this.bpm > 0 ? 60 / this.bpm : 0.47)); }
  get beatTime() { return this.beatCount + this.phase; }

  // ---------- Analiz ----------

  update(dt) {
    this.time += dt;
    this.tick = false;
    this.onset = false;
    this.beatPulse = Math.max(0, this.beatPulse - dt * 4);
    dt = Math.min(dt, 0.1);
    if (!this.input) {
      this.activity = ema(this.activity, 0, dt, 0.5);
      for (const k of INST_KEYS) {
        const s = this.inst[k];
        s.level = ema(s.level, 0, dt, 0.2);
        s.hit *= Math.exp(-dt * 8);
      }
      this.level = ema(this.level, 0, dt, 0.2);
      for (let c = 0; c < Math.max(1, Math.round(dt / this.hopDt)); c++) this._pushColumn(0, 0, 0, 0);
      return;
    }
    // Sekme arka plandayken biriken adımlar: en fazla son ~2 s işlenir
    const hops = this._hops;
    this._hops = [];
    for (let i = Math.max(0, hops.length - 172); i < hops.length; i++) this._hop(hops[i]);
    this._centroid(dt);
    this._updateBpm(dt);
    this._advanceClock(dt);
    this._updateSections(dt);
  }

  // Bir analiz adımı: h = [zaman, tümü.tepe, tümü.enerji, (tepe, enerji) × (3 dalga bandı + enstrümanlar)]
  _hop(h) {
    const dt = this.hopDt, t = h[0];
    const rmsDb = toDb(h[2]);
    const on = rmsDb > -50;
    this.activity = ema(this.activity, on ? 1 : 0, dt, on ? 0.3 : 1.5);
    this.level = this._smooth(this.level, this._shape(dynamicLevel(this._levelTr, rmsDb, dt)), dt);
    // Varlık: ~0.35 s ortalama enerjinin uzun vadeli tepeye göre konumu (iki kick arasındaki boşluk düşürmesin)
    this._levelPow = ema(this._levelPow, h[2], dt, 0.35);
    const levelSm = toDb(this._levelPow);
    this._levelLongPk = Math.max(levelSm, this._levelLongPk - dt * 0.5);
    this.levelPresence = clamp01(1 + (levelSm - this._levelLongPk) / 18);

    // Dalga sütunu (otomatik kazanç: tepe yavaşça iner, kısık kaynaklar da dalgayı doldurur)
    this._wavePeak = Math.max(h[1], this._wavePeak * Math.exp(-dt / 4), 0.02);
    const g = 0.9 / this._wavePeak;
    this._pushColumn(h[1] * g, h[3] * g, h[5] * g, h[7] * g);

    const holdBass = this.section === 'breakdown' || this.section === 'build';
    for (let b = 0; b < INST_KEYS.length; b++) {
      const k = INST_KEYS[b];
      const power = h[10 + 2 * b];
      const bandDb = toDb(power);
      const s = this.inst[k], st = this._inst[k];
      s.db = bandDb;
      s.level = this._smooth(s.level, this._shape(dynamicLevel(st.tr, bandDb, dt)), dt);
      // Uzun vadeli varlık (breakdown'da bas tepesi sabit kalır ki sessiz bas "drop" sanılmasın)
      st.pow = ema(st.pow, power, dt, 0.35);
      const smDb = toDb(st.pow);
      // Breakdown'da bas tepesi çok yavaş iner: sessiz bas "drop" sanılmasın, ama sonsuza kadar da donmasın
      // (daha kısık bir parçaya geçince sahne breakdown'da takılı kalıyordu).
      st.longPk -= dt * (holdBass && (k === 'bass' || k === 'kick') ? 0.15 : 0.5);
      st.longPk = Math.max(smDb, st.longPk);
      s.presence = clamp01(1 + (smDb - st.longPk) / 18);
      const spec = INSTRUMENTS[k].hit;
      if (spec) {
        s.hit *= Math.exp(-dt * spec.decay);
        this._detectHit(k, s, st, spec, bandDb, t);
      }
    }
  }

  _pushColumn(all, low, mid, high) {
    const j = this.waveHead * 4;
    this.wave[j] = Math.min(1, all);
    this.wave[j + 1] = Math.min(1, low);
    this.wave[j + 2] = Math.min(1, mid);
    this.wave[j + 3] = Math.min(1, high);
    this.waveHead = (this.waveHead + 1) % WAVE_COLS;
  }

  _centroid(dt) {
    const db = this._db;
    this.analyser.getFloatFrequencyData(db);
    let num = 0, den = 0;
    for (let i = 0; i < db.length; i++) {
      const w = Number.isFinite(db[i]) ? Math.max(0, (db[i] + 95) * 3.2) ** 2 : 0; // dB-ağırlıklı
      num += w * i; den += w;
    }
    if (den > 0) this.centroid = ema(this.centroid, (num / den) * this._binHz, dt, 4);
  }

  // Hassasiyet: >1 zayıf sesleri yükseltir
  _shape(v) { return v ** (1 / this.sensitivity); }
  _smooth(cur, v, dt) { return ema(cur, v, dt, v > cur ? 0.025 : 0.12); }

  // Vuruş: bant enerjisi son ~46 ms ortalamasının üstüne ani çıkarsa (dB). Eşik, son ~1.5 s'deki
  // artışların ortalaması + 1.5 standart sapma ile mutlak bir alt sınırdan büyük olanıdır.
  _detectHit(k, s, st, spec, db, t) {
    const p = st.prev;
    const odf = Math.max(0, db - (p[0] + p[1] + p[2] + p[3]) / 4);
    p.shift();
    p.push(db);
    const h = st.hist;
    h.push(odf);
    if (h.length > HIT_HIST) h.shift();
    let mean = 0;
    for (const v of h) mean += v;
    mean /= h.length;
    let vr = 0;
    for (const v of h) vr += (v - mean) ** 2;
    const thr = Math.max(spec.min / this.sensitivity, mean + (1.5 / this.sensitivity) * Math.sqrt(vr / h.length));
    st.mx = Math.max(db, st.mx - this.hopDt * 3); // bandın son tepesi, 3 dB/s iner
    if (h.length < 40 || odf <= thr || t - st.last < spec.gap || db < SILENCE_DB + 10) return;
    if (spec.gate && db < st.mx - spec.gate) return;
    st.last = t;
    const strength = Math.min(1, 0.6 + 0.4 * (odf / thr - 1));
    s.hit = Math.max(s.hit, strength);
    if (k === 'kick') {
      this.onset = true;
      this.lastKick = this.time;
      this.kickAmp = strength;
      this._onsets.push(t);
      while (t - this._onsets[0] > 10) this._onsets.shift();
    }
  }

  _updateBpm(dt) {
    this._bpmTimer += dt;
    if (this._bpmTimer < 0.5) return;
    this._bpmTimer = 0;
    const o = this._onsets;
    if (o.length < 6) return;
    // Onset çiftlerinin aralıklarından BPM histogramı (katlanmış)
    const hist = new Float32Array(BPM_MAX - BPM_MIN);
    for (let i = 0; i < o.length; i++) {
      for (let j = i + 1; j < o.length && j <= i + 4; j++) {
        const dtv = o[j] - o[i];
        if (dtv < 0.25 || dtv > 2.5) continue;
        let bpm = 60 / dtv;
        while (bpm < BPM_MIN) bpm *= 2;
        while (bpm >= BPM_MAX) bpm /= 2;
        const w = 1 / (j - i);
        const c = bpm - BPM_MIN;
        for (let q = Math.max(0, Math.floor(c - 3)); q <= Math.min(hist.length - 1, Math.ceil(c + 3)); q++) {
          hist[q] += w * Math.exp(-((q - c) ** 2) / 2);
        }
      }
    }
    let best = 0, total = 0;
    for (let q = 0; q < hist.length; q++) { total += hist[q]; if (hist[q] > hist[best]) best = q; }
    if (total <= 0) return;
    // Alt-bin hassasiyeti için ağırlıklı ortalama
    let n = 0, d = 0;
    for (let q = Math.max(0, best - 2); q <= Math.min(hist.length - 1, best + 2); q++) { n += hist[q] * q; d += hist[q]; }
    const est = BPM_MIN + n / d;

    if (this.bpm === 0 || Math.abs(est - this.bpm) < 2.5) {
      this.bpm = this.bpm === 0 ? est : this.bpm + (est - this.bpm) * 0.3;
      this._bpmCandidate = 0;
    } else if (Math.abs(est - this._bpmCandidate) < 2.5) {
      this._bpmHits = (this._bpmHits || 0) + 1;
      if (this._bpmHits >= 3) { this.bpm = est; this._bpmCandidate = 0; this._bpmHits = 0; }
    } else {
      this._bpmCandidate = est;
      this._bpmHits = 1;
    }
  }

  // Faz kilitli beat saati: ışık hareketlerinin temposu (kick olmasa da akmaya devam eder).
  _advanceClock(dt) {
    if (this.bpm > 0) {
      this.phase += dt * (this.bpm / 60);
      if (this.onset) {
        const err = this.phase - Math.round(this.phase);
        this.phase -= err * 0.3;
      }
      while (this.phase >= 1) {
        this.phase -= 1;
        this.beatCount++;
        if (this.activity > 0.3) { this.tick = true; this.beatPulse = 1; }
      }
    } else if (this.onset) {
      this.phase = 0;
      this.beatCount++;
      this.tick = true;
      this.beatPulse = 1;
    }
  }

  _updateSections(dt) {
    const I = this.inst;
    const bass = Math.max(I.kick.presence, I.bass.presence);
    const high = Math.max(I.hats.presence, I.ride.presence);
    const F = this.fast, S = this.slow;
    F.level = ema(F.level, this.levelPresence, dt, 0.4);
    F.bass = ema(F.bass, bass, dt, 0.3);
    F.high = ema(F.high, high, dt, 0.4);
    S.level = ema(S.level, this.levelPresence, dt, 6);
    S.bass = ema(S.bass, bass, dt, 6);
    S.high = ema(S.high, high, dt, 6);

    this._lvlTimer += dt;
    if (this._lvlTimer > 0.25) {
      this._lvlTimer = 0;
      this._lvlHist.push(F.level + F.high);
      if (this._lvlHist.length > 16) this._lvlHist.shift();
    }

    if (this.activity < 0.3) return;
    // Dans müziğinde breakdown/drop'un en güvenilir işareti kick'in kesilip geri gelmesi; bas seviyesi ikinci
    // işaret. Yalnızca basa bakınca DJ'in bas EQ'sunu kısması ya da sakin bir pasaj da breakdown sanılıyordu.
    const now = this.ctx.currentTime;
    let kicks = 0;
    for (const t of this._onsets) if (now - t < 1.5) kicks++;
    const bassLow = F.bass < 0.45 && (kicks === 0 || F.bass < 0.25); // ~10 dB düşük ve kick yok (ya da bas tamamen gitti)
    const bassBack = F.bass > 0.75 || (kicks >= 2 && F.bass > 0.55);

    switch (this.section) {
      case 'normal':
      case 'drop':
        if (this.section === 'drop' && this.time > this._dropUntil) this.section = 'normal';
        if (bassLow) {
          this._lowBassT += dt;
          if (this._lowBassT > 1.5) { this.section = 'breakdown'; this._breakdownT = this._lowBassT; }
        } else this._lowBassT = 0;
        break;
      case 'breakdown':
      case 'build': {
        if (bassBack) {
          if (this._breakdownT > 4) this.triggerDrop();
          else { this.section = 'normal'; this._lowBassT = 0; }
          break;
        }
        this._breakdownT += dt;
        if (this._breakdownT > 90) { this.section = 'normal'; this._lowBassT = 0; break; } // takılı kalma sigortası
        const hist = this._lvlHist;
        const rising = hist.length >= 12 && hist[hist.length - 1] - hist[0] > 0.12;
        if (this.section === 'breakdown' && this._breakdownT > 2 && rising) this.section = 'build';
        if (this.section === 'build') this.buildProgress = Math.min(1, this.buildProgress + dt / 12);
        break;
      }
    }
    if (this.section !== 'build') this.buildProgress = Math.max(0, this.buildProgress - dt);
  }
}
