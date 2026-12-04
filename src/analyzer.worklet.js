// Ses iş parçacığında sabit adımlı bant analizi (ekran kare hızından bağımsız).
// Mixxx'ten alınanlar: ~11.6 ms adım (analyzerqueenmarybeats.cpp, kStepSecs = 0.01161) ve
// her adımda filtrelenmiş sinyalin tepe değeri (analyzerwaveform.cpp: "max, not average").
// Her bant için tepe |y| ve ortalama y² (enerji) gönderilir.
// Mesaj: Float32Array [zaman, tümü.tepe, tümü.enerji, (bant.tepe, bant.enerji) × bant sayısı]

// RBJ biquad, Q = 1/√2 (Butterworth). İki tanesi art arda = 4. derece Linkwitz-Riley.
function biquad(type, f0) {
  const w = (2 * Math.PI * Math.min(f0, sampleRate * 0.45)) / sampleRate;
  const c = Math.cos(w), alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b1 = type === 'lp' ? 1 - c : -(1 + c);
  const b0 = type === 'lp' ? b1 / 2 : -b1 / 2;
  return { b0: b0 / a0, b1: b1 / a0, b2: b0 / a0, a1: (-2 * c) / a0, a2: (1 - alpha) / a0, z1: 0, z2: 0 };
}

class StageAnalyzer extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.hop = processorOptions.hop;
    this.bands = processorOptions.bands.map((stages) => stages.map(([type, hz]) => biquad(type, hz)));
    this.acc = new Float64Array(2 + 2 * this.bands.length);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0];
    if (!ch || ch.length === 0) return true; // kaynak bağlı değil
    const L = ch[0], R = ch[1] || ch[0];
    const acc = this.acc, bands = this.bands, nb = bands.length;
    for (let i = 0; i < L.length; i++) {
      const x = (L[i] + R[i]) * 0.5;
      const ax = Math.abs(x);
      if (ax > acc[0]) acc[0] = ax;
      acc[1] += x * x;
      for (let b = 0; b < nb; b++) {
        let y = x;
        for (const f of bands[b]) { // transposed direct form II
          const o = f.b0 * y + f.z1;
          f.z1 = f.b1 * y - f.a1 * o + f.z2;
          f.z2 = f.b2 * y - f.a2 * o;
          y = o;
        }
        const j = 2 + 2 * b;
        const ay = Math.abs(y);
        if (ay > acc[j]) acc[j] = ay;
        acc[j + 1] += y * y;
      }
      if (++this.n === this.hop) {
        const out = new Float32Array(1 + acc.length);
        out[0] = currentTime + (i + 1) / sampleRate;
        for (let k = 0; k < acc.length; k++) out[k + 1] = k % 2 ? acc[k] / this.hop : acc[k];
        this.port.postMessage(out, [out.buffer]);
        acc.fill(0);
        this.n = 0;
      }
    }
    // Sessizlikte filtre durumlarındaki çok küçük sayılar (denormal) işlemciyi yavaşlatmasın
    for (const chain of bands) for (const f of chain) {
      if (Math.abs(f.z1) < 1e-20) f.z1 = 0;
      if (Math.abs(f.z2) < 1e-20) f.z2 = 0;
    }
    return true;
  }
}

registerProcessor('stage-analyzer', StageAnalyzer);
