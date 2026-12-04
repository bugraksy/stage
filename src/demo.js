// Test için sentezlenmiş kısa bir house seti: groove → breakdown → build-up → drop (32 bar döngü).
const BPM = 126;

export function startDemo(ctx, out) {
  const spb = 60 / BPM;
  const step16 = spb / 4;
  const noise = makeNoise(ctx);
  const master = ctx.createGain();
  master.gain.value = 0.55;
  master.connect(out);

  let step = 0;
  let next = ctx.currentTime + 0.1;
  const timer = setInterval(() => {
    while (next < ctx.currentTime + 0.25) {
      schedule(step, next);
      next += step16;
      step++;
    }
  }, 25);

  const chords = [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59]];
  const bassNotes = [45, 41, 43, 40];

  function schedule(s, t) {
    const bar = Math.floor(s / 16) % 32;
    const i = s % 16;
    const breakdown = bar >= 16 && bar < 24;
    const build = bar >= 20 && bar < 24;
    const chord = Math.floor(bar / 2) % 4;

    if (!breakdown) {
      if (i % 4 === 0) kick(t);
      if (i % 4 === 2) hat(t, 0.18, 0.12);
      if (i === 4 || i === 12) clap(t);
      if ([2, 3, 6, 10, 11, 14].includes(i)) bass(t, bassNotes[chord] - 12);
    }
    if (i % 2 === 1) hat(t, breakdown ? 0.04 : 0.07, 0.03);
    if (i === 0 && bar % 2 === 0 && (breakdown || bar >= 8)) pad(t, chords[chord], spb * 8);
    if (build) {
      const local = bar - 20;
      const every = local < 2 ? 4 : local < 3 ? 2 : 1;
      if (i % every === 0) snare(t, 0.08 + 0.05 * local + 0.002 * i);
      if (i === 0 && local === 0) riser(t, spb * 16);
    }
  }

  function env(t, a, d, peak = 1) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    g.connect(master);
    return g;
  }
  function kick(t) {
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    o.connect(env(t, 0.002, 0.45, 1.2));
    o.start(t); o.stop(t + 0.5);
  }
  function noiseHit(t, type, freq, q, a, d, vol) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    src.connect(f).connect(env(t, a, d, vol));
    src.start(t); src.stop(t + a + d + 0.05);
  }
  function hat(t, vol, d) { noiseHit(t, 'highpass', 8000, 0.7, 0.001, d, vol); }
  function clap(t) { noiseHit(t, 'bandpass', 1500, 1.2, 0.003, 0.18, 0.35); }
  function snare(t, vol) { noiseHit(t, 'bandpass', 2000, 0.8, 0.002, 0.12, vol); }
  function bass(t, midi) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = mtof(midi);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 320; f.Q.value = 4;
    o.connect(f).connect(env(t, 0.005, 0.16, 0.45));
    o.start(t); o.stop(t + 0.2);
  }
  function pad(t, notes, len) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 1400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.4);
    g.gain.setValueAtTime(0.09, t + len - 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    f.connect(g).connect(master);
    for (const n of notes) for (const det of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = mtof(n);
      o.detune.value = det;
      o.connect(f);
      o.start(t); o.stop(t + len);
    }
  }
  function riser(t, len) {
    const src = ctx.createBufferSource();
    src.buffer = noise; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(9000, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + len);
    g.gain.setValueAtTime(0.0001, t + len + 0.01);
    src.connect(f).connect(g).connect(master);
    src.start(t); src.stop(t + len + 0.05);
  }

  return () => {
    clearInterval(timer);
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    setTimeout(() => master.disconnect(), 300);
  };
}

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

function makeNoise(ctx) {
  const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
