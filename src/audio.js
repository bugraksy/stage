// Ses kaynağı + analiz: bantlar, kick algılama, BPM, beat saati, breakdown/build/drop.
import { startDemo } from './demo.js';

const BANDS = {
  sub: [20, 60],
  bass: [60, 150],
  lowMid: [150, 500],
  mid: [500, 2000],
  highMid: [2000, 6000],
  high: [6000, 16000],
};
const SPEC_BINS = 64;
const BPM_MIN = 78; // BPM bu aralığa katlanır: [78, 180)
const BPM_MAX = 180;

const ema = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

export class AudioEngine extends EventTarget {
  constructor() {
    super();
    this.ctx = null;
    this.sourceLabel = 'Kaynak yok';
    this.sensitivity = 1;

    this.bands = {};
    this.raw = {};
    this._peaks = {};
    for (const k in BANDS) { this.bands[k] = 0; this.raw[k] = 0; this._peaks[k] = 0.08; }
    this.level = 0;
    this._levelPeak = 0.05;
    this.spectrum = new Uint8Array(SPEC_BINS);
    this.centroid = 1500; // Hz, yavaş ortalama ("parlaklık")

    // Beat
    this._prevLow = null;
    this._fluxHist = [];
    this._lastOnset = -1;
    this._onsets = [];
    this._bpmTimer = 0;
    this._bpmCandidate = 0;
    this.bpm = 0;
    this.phase = 0;      // beat içindeki konum 0..1
    this.beatCount = 0;  // beat saatinin saydığı beat'ler
    this.tick = false;   // bu karede beat saati vurdu
    this.onset = false;  // bu karede kick algılandı
    this.beatPulse = 0;  // tick'te 1, sönümlenir
    this.kickPulse = 0;  // onset'te 1, sönümlenir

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

  // ---------- Kaynaklar ----------

  async _ensure() {
    if (!this.ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      // Görseller için yumuşatılmış analiz
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.55;
      this.analyser.minDecibels = -95;
      this.analyser.maxDecibels = -15;
      // Kick algılama için yumuşatmasız analiz
      this.beatAnalyser = ctx.createAnalyser();
      this.beatAnalyser.fftSize = 1024;
      this.beatAnalyser.smoothingTimeConstant = 0;
      this.beatAnalyser.minDecibels = -95;
      this.beatAnalyser.maxDecibels = -15;

      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.beatFreq = new Uint8Array(this.beatAnalyser.frequencyBinCount);
      this.timeBuf = new Float32Array(this.analyser.fftSize);

      const binHz = ctx.sampleRate / this.analyser.fftSize;
      const toBin = (hz) => Math.min(this.freq.length - 1, Math.max(1, Math.round(hz / binHz)));
      this._bandBins = {};
      for (const k in BANDS) {
        const a = toBin(BANDS[k][0]);
        this._bandBins[k] = [a, Math.max(a, toBin(BANDS[k][1]))];
      }
      this._specBins = [];
      for (let i = 0; i < SPEC_BINS; i++) {
        const f0 = 30 * Math.pow(16000 / 30, i / SPEC_BINS);
        const f1 = 30 * Math.pow(16000 / 30, (i + 1) / SPEC_BINS);
        const a = toBin(f0);
        this._specBins.push([a, Math.max(a, toBin(f1))]);
      }
      const beatBinHz = ctx.sampleRate / this.beatAnalyser.fftSize;
      this._kickBins = [Math.max(1, Math.floor(40 / beatBinHz)), Math.ceil(140 / beatBinHz)];
      this._binHz = binHz;
      this.ctx = ctx;
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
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
    this.sourceLabel = 'Kaynak yok';
  }

  _connect(node, label) {
    this.input = node;
    node.connect(this.analyser);
    node.connect(this.beatAnalyser);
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

  // Aynı bilgisayardaki DJ yazılımının sesi (Chrome/Edge, "Sistem sesini paylaş").
  async useSystemAudio() {
    await this._ensure();
    this._disconnect();
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
    });
    const track = stream.getAudioTracks()[0];
    if (!track) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('Ses paylaşılmadı. "Tüm ekran"ı seçip "Sistem sesini de paylaş" kutusunu işaretle.');
    }
    this.stream = stream;
    track.addEventListener('ended', () => this._sourceEnded());
    this._connect(this.ctx.createMediaStreamSource(stream), 'Sistem sesi');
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

  // ---------- Analiz (her kare) ----------

  update(dt) {
    this.time += dt;
    this.tick = false;
    this.onset = false;
    this.beatPulse = Math.max(0, this.beatPulse - dt * 4);
    this.kickPulse = Math.max(0, this.kickPulse - dt * 5);
    if (!this.input) {
      this.activity = ema(this.activity, 0, dt, 0.5);
      for (const k in BANDS) this.bands[k] = ema(this.bands[k], 0, dt, 0.3);
      this.level = ema(this.level, 0, dt, 0.3);
      this.spectrum.fill(0);
      return;
    }
    dt = Math.min(dt, 0.1);
    this._analyseSpectrum(dt);
    this._detectOnset(dt);
    this._updateBpm(dt);
    this._advanceClock(dt);
    this._updateSections(dt);
  }

  _analyseSpectrum(dt) {
    const f = this.freq;
    this.analyser.getByteFrequencyData(f);
    const sens = this.sensitivity;
    const holdBass = this.section === 'breakdown' || this.section === 'build';

    for (const k in BANDS) {
      const [a, b] = this._bandBins[k];
      let s = 0;
      for (let i = a; i <= b; i++) s += f[i];
      const avg = s / ((b - a + 1) * 255);
      this.raw[k] = avg;
      // Otomatik kazanç: yavaş sönümlenen tepe değerine göre normalize et.
      // Breakdown'da bas tepesi sabit kalır ki sessiz bas "drop" sanılmasın.
      const decay = holdBass && (k === 'sub' || k === 'bass') ? 1 : Math.exp(-dt / 20);
      this._peaks[k] = Math.max(avg, this._peaks[k] * decay, 0.08);
      const norm = Math.min(1, (avg / this._peaks[k]) ** 1.5 * sens);
      const cur = this.bands[k];
      this.bands[k] = ema(cur, norm, dt, norm > cur ? 0.03 : 0.15);
    }

    // Spektrum (LED ekran için, log ölçek)
    for (let i = 0; i < SPEC_BINS; i++) {
      const [a, b] = this._specBins[i];
      let m = 0;
      for (let j = a; j <= b; j++) m = Math.max(m, f[j]);
      this.spectrum[i] = m;
    }

    // Spektral ağırlık merkezi
    let num = 0, den = 0;
    for (let i = 1; i < f.length; i++) { const m = f[i] * f[i]; num += m * i; den += m; }
    if (den > 0) this.centroid = ema(this.centroid, (num / den) * this._binHz, dt, 4);

    // Genel seviye (RMS)
    this.analyser.getFloatTimeDomainData(this.timeBuf);
    let sum = 0;
    for (let i = 0; i < this.timeBuf.length; i++) sum += this.timeBuf[i] * this.timeBuf[i];
    const rms = Math.sqrt(sum / this.timeBuf.length);
    this._levelPeak = Math.max(rms, this._levelPeak * Math.exp(-dt / 20), 0.02);
    this.level = ema(this.level, Math.min(1, (rms / this._levelPeak) * sens), dt, 0.08);
    this.activity = ema(this.activity, rms > 0.004 ? 1 : 0, dt, rms > 0.004 ? 0.3 : 1.5);
  }

  _detectOnset(dt) {
    const f = this.beatFreq;
    this.beatAnalyser.getByteFrequencyData(f);
    const [a, b] = this._kickBins;
    if (!this._prevLow) this._prevLow = new Float32Array(b - a + 1);
    let flux = 0;
    for (let i = a; i <= b; i++) {
      const d = f[i] - this._prevLow[i - a];
      if (d > 0) flux += d;
      this._prevLow[i - a] = f[i];
    }
    const h = this._fluxHist;
    h.push(flux);
    if (h.length > 50) h.shift();
    let mean = 0;
    for (const v of h) mean += v;
    mean /= h.length;
    let vr = 0;
    for (const v of h) vr += (v - mean) ** 2;
    const std = Math.sqrt(vr / h.length);

    const minGap = 0.27; // ~220 BPM üstü sayılmaz
    if (h.length > 20 && flux > mean + 1.4 * std && flux > 20 &&
        this.time - this._lastOnset > minGap && this.activity > 0.5) {
      this._lastOnset = this.time;
      this.onset = true;
      this.kickPulse = 1;
      this._onsets.push(this.time);
      while (this._onsets.length && this.time - this._onsets[0] > 10) this._onsets.shift();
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
        for (let k = Math.max(0, Math.floor(c - 3)); k <= Math.min(hist.length - 1, Math.ceil(c + 3)); k++) {
          hist[k] += w * Math.exp(-((k - c) ** 2) / 2);
        }
      }
    }
    let best = 0, total = 0;
    for (let k = 0; k < hist.length; k++) { total += hist[k]; if (hist[k] > hist[best]) best = k; }
    if (total <= 0) return;
    // Alt-bin hassasiyeti için ağırlıklı ortalama
    let n = 0, d = 0;
    for (let k = Math.max(0, best - 2); k <= Math.min(hist.length - 1, best + 2); k++) { n += hist[k] * k; d += hist[k]; }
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

  // Faz kilitli beat saati: kick olmasa da (breakdown) tempoda akmaya devam eder.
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
    const bass = (this.bands.sub + this.bands.bass) / 2;
    const high = (this.bands.highMid + this.bands.high) / 2;
    const F = this.fast, S = this.slow;
    F.level = ema(F.level, this.level, dt, 0.4);
    F.bass = ema(F.bass, bass, dt, 0.3);
    F.high = ema(F.high, high, dt, 0.4);
    S.level = ema(S.level, this.level, dt, 6);
    S.bass = ema(S.bass, bass, dt, 6);
    S.high = ema(S.high, high, dt, 6);

    this._lvlTimer += dt;
    if (this._lvlTimer > 0.25) {
      this._lvlTimer = 0;
      this._lvlHist.push(F.level + F.high);
      if (this._lvlHist.length > 16) this._lvlHist.shift();
    }

    if (this.activity < 0.3) return;
    const bassLow = F.bass < 0.3;
    const bassBack = F.bass > 0.5;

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
        const hist = this._lvlHist;
        const rising = hist.length >= 12 && hist[hist.length - 1] - hist[0] > 0.12;
        if (this.section === 'breakdown' && this._breakdownT > 2 && rising) this.section = 'build';
        if (this.section === 'build') {
          this.buildProgress = Math.min(1, this.buildProgress + dt / 12);
        }
        break;
      }
    }
    if (this.section !== 'build') this.buildProgress = Math.max(0, this.buildProgress - dt);
  }

  get beatTime() { return this.beatCount + this.phase; }
}
