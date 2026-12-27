/*
 * Sound. The engine is six recorded loops (OpenGameArt, CC0) cross-faded and
 * pitch-shifted by rpm; crash, glass and starter are recordings too (CC0).
 * Wind and tyres on snow stay procedural (filtered noise).
 */
const BASE = 'assets/sounds/';
const ENGINE_FILES = ['engine_0.wav', 'engine_1.wav', 'engine_2.wav', 'engine_3.wav', 'engine_4.wav', 'engine_5.wav'];
// rpm each loop sounds natural at (as a fraction of redline)
const ENGINE_AT = [0.13, 0.3, 0.45, 0.6, 0.76, 0.92];
// voice of each car: pitch multiplier and low-pass brightness
const VOICE = { 4: { pitch: 1.12, bright: 1.15 }, 6: { pitch: 1.0, bright: 1.0 }, 8: { pitch: 0.8, bright: 0.8 } };

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('zimnik.muted') === '1';
    this.lastCrash = 0;
    this.buf = {};
    this.layers = [];
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    // engine bus
    this.eFilter = ctx.createBiquadFilter();
    this.eFilter.type = 'lowpass';
    this.eFilter.frequency.value = 2400;
    this.eFilter.Q.value = 0.8;
    this.eGain = ctx.createGain();
    this.eGain.gain.value = 0;
    this.eFilter.connect(this.eGain).connect(this.master);

    // noise for wind and tyres
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    this.wFilter = ctx.createBiquadFilter();
    this.wFilter.type = 'lowpass';
    this.wFilter.frequency.value = 500;
    this.wGain = ctx.createGain();
    this.wGain.gain.value = 0;
    this.sFilter = ctx.createBiquadFilter();
    this.sFilter.type = 'bandpass';
    this.sFilter.frequency.value = 1100;
    this.sFilter.Q.value = 0.7;
    this.sGain = ctx.createGain();
    this.sGain.gain.value = 0;
    src.connect(this.wFilter).connect(this.wGain).connect(this.master);
    src.connect(this.sFilter).connect(this.sGain).connect(this.master);
    src.start();

    this.ready = this.load();
  }

  async load() {
    const get = async (f) => {
      const r = await fetch(BASE + f);
      return this.ctx.decodeAudioData(await r.arrayBuffer());
    };
    const names = [...ENGINE_FILES, 'crash.ogg', 'glass.wav', 'start.wav'];
    const bufs = await Promise.all(names.map((n) => get(n).catch(() => null)));
    names.forEach((n, i) => (this.buf[n] = bufs[i]));
    this.layers = ENGINE_FILES.map((f, i) => {
      const b = this.buf[f];
      if (!b) return null;
      const s = this.ctx.createBufferSource();
      s.buffer = b;
      s.loop = true;
      const g = this.ctx.createGain();
      g.gain.value = 0;
      s.connect(g).connect(this.eFilter);
      s.start(0, Math.random() * b.duration);
      return { src: s, gain: g, at: ENGINE_AT[i] };
    }).filter(Boolean);
    this.play('start.wav', 0.55);
  }

  play(name, vol = 1, rate = 1) {
    const b = this.buf[name];
    if (!this.ctx || !b) return false;
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    s.connect(g).connect(this.master);
    s.start();
    return true;
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('zimnik.muted', m ? '1' : '0');
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  engine(rpm, load, cyl, speed, slip, offroad, running, redline = 6500) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const voice = VOICE[cyl] || VOICE[6];
    const x = Math.max(0.08, Math.min(1.05, rpm / redline));
    // cross-fade between the two loops around the current rpm
    const L = this.layers;
    for (let i = 0; i < L.length; i++) {
      const a = L[i].at;
      const lo = i > 0 ? L[i - 1].at : a - 0.2;
      const hi = i < L.length - 1 ? L[i + 1].at : a + 0.3;
      let w = 0;
      if (x <= a) w = Math.max(0, (x - lo) / (a - lo));
      else w = Math.max(0, (hi - x) / (hi - a));
      if (i === 0 && x < a) w = 1;
      if (i === L.length - 1 && x > a) w = 1;
      w = Math.sin((w * Math.PI) / 2); // equal-power
      L[i].gain.gain.setTargetAtTime(w, t, 0.04);
      L[i].src.playbackRate.setTargetAtTime((x / a) * voice.pitch, t, 0.03);
    }
    this.eFilter.frequency.setTargetAtTime((700 + load * 2600 + x * 2200) * voice.bright, t, 0.05);
    this.eGain.gain.setTargetAtTime(running ? 0.22 + load * 0.2 : 0, t, 0.08);
    this.wGain.gain.setTargetAtTime(Math.min(0.2, speed / 150), t, 0.1);
    this.wFilter.frequency.setTargetAtTime(300 + speed * 18, t, 0.1);
    const crunch = Math.min(0.28, slip * 0.03 + (offroad ? speed * 0.006 : speed * 0.0012));
    this.sGain.gain.setTargetAtTime(crunch, t, 0.06);
  }

  silence() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const g of [this.eGain, this.wGain, this.sGain]) g.gain.setTargetAtTime(0, t, 0.05);
  }

  crash(strength, kind, near = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this.lastCrash < 0.09 && strength < 0.5) return;
    this.lastCrash = t;
    const vol = (near ? 1 : 0.45) * Math.min(1, 0.15 + strength);
    // recorded crunch for real hits, softer and lower for trees
    if (strength > 0.12) this.play('crash.ogg', vol * (kind === 'tree' ? 0.7 : 1), kind === 'tree' ? 0.75 : 0.9 + Math.random() * 0.25);
    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(90, t);
    thump.frequency.exponentialRampToValueAtTime(35, t + 0.25);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(vol * 0.9, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    thump.connect(tg).connect(this.master);
    thump.start(t);
    thump.stop(t + 0.35);
    if (kind === 'tree') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 500 + strength * 700;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol * 0.6, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + strength * 0.5);
      src.connect(f).connect(g).connect(this.master);
      src.start(t, Math.random());
      src.stop(t + 1);
    }
  }

  /* Cigarette sounds, synthesised: lighter strike, the drag and the exhale. */
  cig(kind) {
    if (!this.ctx || !this.noise) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const burst = (type, freq, q, vol, a, d, off = 0) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + off);
      g.gain.linearRampToValueAtTime(vol, t + off + a);
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + a + d);
      src.connect(f).connect(g).connect(this.master);
      src.start(t + off, Math.random() * 0.5);
      src.stop(t + off + a + d + 0.05);
      return f;
    };
    if (kind === 'lighter') {
      burst('highpass', 3500, 0.7, 0.5, 0.002, 0.03); // the click
      burst('bandpass', 5200, 1.2, 0.22, 0.005, 0.09, 0.03); // flint
      burst('bandpass', 1400, 0.6, 0.05, 0.12, 1.2, 0.08); // the flame
    } else if (kind === 'inhale') {
      const f = burst('bandpass', 900, 0.9, 0.06, 0.35, 0.9);
      f.frequency.linearRampToValueAtTime(1500, t + 1.1);
      for (let i = 0; i < 7; i++) burst('highpass', 4000, 1, 0.05 + Math.random() * 0.05, 0.001, 0.012, 0.2 + Math.random() * 0.9); // crackle
    } else if (kind === 'exhale') {
      const f = burst('lowpass', 1100, 0.5, 0.08, 0.15, 1.3);
      f.frequency.linearRampToValueAtTime(500, t + 1.4);
    }
  }

  glass(near = true) {
    if (!this.ctx) return;
    this.play('glass.wav', near ? 0.6 : 0.2, 0.9 + Math.random() * 0.25);
  }
}
