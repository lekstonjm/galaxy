// Tiny WebAudio synth: engine rumble, UI blips, crash, capture jingle. No assets.
export class Sfx {
  constructor() { this.ctx = null; this.muted = false; }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);
    // looping noise for the engine
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { b = (b + 0.04 * (Math.random() * 2 - 1)) / 1.04; d[i] = b * 6; }
    this.noiseBuf = buf;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 300;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    src.connect(this.engFilter).connect(this.engGain).connect(this.master);
    src.start();
    // background hum (CRT flyback whine, very low)
    const hum = ctx.createOscillator();
    hum.type = 'sine'; hum.frequency.value = 50;
    const hg = ctx.createGain(); hg.gain.value = 0.015;
    hum.connect(hg).connect(this.master); hum.start();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  engine(level) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engGain.gain.setTargetAtTime(Math.min(1, Math.abs(level)) * 0.5, t, 0.05);
    this.engFilter.frequency.setTargetAtTime(200 + Math.abs(level) * 500, t, 0.05);
  }

  beep(freq = 880, dur = 0.06, type = 'square', vol = 0.15, when = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  crash() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(2000, t); f.frequency.exponentialRampToValueAtTime(60, t + 1.2);
    const g = ctx.createGain(); g.gain.setValueAtTime(1.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
    s.connect(f).connect(g).connect(this.master);
    s.start(t); s.stop(t + 1.5);
  }

  win() { [523, 659, 784, 1046].forEach((f, i) => this.beep(f, 0.18, 'square', 0.12, i * 0.11)); }
  lose() { [392, 330, 262].forEach((f, i) => this.beep(f, 0.22, 'sawtooth', 0.1, i * 0.14)); }
}
