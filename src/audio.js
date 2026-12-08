// Synthesized sound, no assets. Everything goes through a "worn VHS" bus:
// muffled low-pass, wow & flutter (modulated delay), soft tape saturation, hiss and dropouts.
// Ambient: a low drone on a tritone, with the second voice several octaves above the fundamental.
// UI: muffled electronic blips, terminal chatter, tracking-glitch sounds on screen changes.

const DRONE_ROOT = 41.2;                       // E1
const TRITONE = Math.pow(2, 6 / 12);
const DRONE_HIGH = DRONE_ROOT * 8 * TRITONE;   // A#4, three octaves + a tritone above

export class Sfx {
  constructor() { this.ctx = null; this.muted = false; this.lastTick = 0; }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    const now = ctx.currentTime;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    this.master.connect(ctx.destination);

    // ---- tape bus: in -> wow/flutter delay -> saturation -> low-pass -> high-pass -> dropout gain -> master
    this.bus = ctx.createGain();
    const wow = ctx.createDelay(0.1);
    wow.delayTime.value = 0.012;
    const lfoWow = ctx.createOscillator(); lfoWow.frequency.value = 0.55;
    const gWow = ctx.createGain(); gWow.gain.value = 0.0016;
    const lfoFlut = ctx.createOscillator(); lfoFlut.frequency.value = 7.3;
    const gFlut = ctx.createGain(); gFlut.gain.value = 0.00018;
    lfoWow.connect(gWow).connect(wow.delayTime);
    lfoFlut.connect(gFlut).connect(wow.delayTime);
    lfoWow.start(); lfoFlut.start();
    const sat = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(x * 1.8) / Math.tanh(1.8); }
    sat.curve = curve;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; lp.Q.value = 0.4;
    const lp2 = ctx.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 4200;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 45;
    this.dropout = ctx.createGain();
    this.bus.connect(wow).connect(sat).connect(lp).connect(lp2).connect(hp).connect(this.dropout).connect(this.master);
    this.tapeLP = lp;

    // ---- noise buffers
    const len = ctx.sampleRate * 2;
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    const wd = this.white.getChannelData(0);
    for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const bd = this.brown.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { b = (b + 0.04 * (Math.random() * 2 - 1)) / 1.04; bd[i] = b * 6; }

    // ---- hiss (léger souffle), slightly pumping
    const hiss = this.loop(this.white);
    const hf = ctx.createBiquadFilter(); hf.type = 'bandpass'; hf.frequency.value = 5200; hf.Q.value = 0.5;
    const hg = ctx.createGain(); hg.gain.value = 0.022;
    const hl = ctx.createOscillator(); hl.frequency.value = 0.13;
    const hlg = ctx.createGain(); hlg.gain.value = 0.008;
    hl.connect(hlg).connect(hg.gain); hl.start();
    hiss.connect(hf).connect(hg).connect(this.master);
    // mains hum, very faint
    const hum = ctx.createOscillator(); hum.frequency.value = 50;
    const humG = ctx.createGain(); humG.gain.value = 0.01;
    hum.connect(humG).connect(this.bus); hum.start();

    // ---- drone: low root (saw + sub) and a thin high tritone far above
    this.drone = ctx.createGain();
    this.drone.gain.setValueAtTime(0, now);
    this.drone.gain.linearRampToValueAtTime(1, now + 6);
    this.drone.connect(this.bus);
    const lowF = ctx.createBiquadFilter(); lowF.type = 'lowpass'; lowF.frequency.value = 180; lowF.Q.value = 3;
    const lowG = ctx.createGain(); lowG.gain.value = 0.16;
    for (const det of [-6, 5]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = DRONE_ROOT; o.detune.value = det;
      o.connect(lowF); o.start();
    }
    const sub = ctx.createOscillator(); sub.frequency.value = DRONE_ROOT / 2;
    const subG = ctx.createGain(); subG.gain.value = 0.22;
    sub.connect(subG).connect(this.drone); sub.start();
    // slow filter breathing on the root
    const fl = ctx.createOscillator(); fl.frequency.value = 0.045;
    const flg = ctx.createGain(); flg.gain.value = 110;
    fl.connect(flg).connect(lowF.frequency); fl.start();
    lowF.connect(lowG).connect(this.drone);
    // high voice: two near-unison sines beating slowly, with a slow swell
    const hiG = ctx.createGain(); hiG.gain.value = 0.012;
    for (const det of [0, 7]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = DRONE_HIGH; o.detune.value = det;
      o.connect(hiG); o.start();
    }
    const sw = ctx.createOscillator(); sw.frequency.value = 0.07;
    const swg = ctx.createGain(); swg.gain.value = 0.009;
    sw.connect(swg).connect(hiG.gain); sw.start();
    hiG.connect(this.drone);

    // ---- engine rumble
    const eng = this.loop(this.brown);
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 300;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    eng.connect(this.engFilter).connect(this.engGain).connect(this.bus);

    this.scheduleDropouts();
  }

  loop(buf) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.start(0, Math.random() * 1.5);
    return s;
  }

  /** Random short tape dropouts and tracking wobbles. */
  scheduleDropouts() {
    const ctx = this.ctx;
    const next = () => {
      if (!this.ctx) return;
      const t = ctx.currentTime + 0.05;
      const d = 0.04 + Math.random() * 0.15;
      this.dropout.gain.setValueAtTime(1, t);
      this.dropout.gain.linearRampToValueAtTime(0.25 + Math.random() * 0.4, t + 0.02);
      this.dropout.gain.linearRampToValueAtTime(1, t + d);
      setTimeout(next, 4000 + Math.random() * 14000);
    };
    setTimeout(next, 5000);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  /** Ambient level: louder in menus, softer in flight. */
  ambience(level) {
    if (!this.ctx) return;
    this.drone.gain.setTargetAtTime(level, this.ctx.currentTime, 1.2);
  }

  engine(level) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engGain.gain.setTargetAtTime(Math.min(1, Math.abs(level)) * 0.55, t, 0.05);
    this.engFilter.frequency.setTargetAtTime(160 + Math.abs(level) * 520, t, 0.05);
  }

  /** Muffled electronic tone through the tape bus. */
  beep(freq = 880, dur = 0.06, type = 'square', vol = 0.12, when = 0, glide = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * glide), t + dur);
    f.type = 'lowpass'; f.frequency.value = Math.min(2400, freq * 3);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(this.bus);
    o.start(t); o.stop(t + dur + 0.03);
  }

  noise(dur, { vol = 0.3, f0 = 1200, f1 = 300, q = 1, type = 'bandpass', when = 0, buf } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const s = ctx.createBufferSource(); s.buffer = buf || this.white;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.bus);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------ UI
  /** Selection: a short muffled "keypress" blip with a dull thock under it. */
  select() {
    this.beep(1046, 0.05, 'square', 0.07, 0, 0.92);
    this.beep(523, 0.07, 'triangle', 0.08, 0.012);
    this.noise(0.03, { vol: 0.12, f0: 900, f1: 400, q: 2 });
  }

  /** Slider tick (rate-limited). */
  tick() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this.lastTick < 0.045) return;
    this.lastTick = t;
    this.beep(1900 + Math.random() * 200, 0.018, 'square', 0.035);
  }

  /** Screen change: a mis-tracked video tape — noise burst sweeping down, head-switch thump, wobbling tone. */
  transition() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    this.noise(0.32, { vol: 0.32, f0: 3200, f1: 180, q: 0.8 });
    this.noise(0.12, { vol: 0.5, f0: 140, f1: 60, q: 1, type: 'lowpass', buf: this.brown, when: 0.02 });
    // tracking tone: detuned pair sliding and wobbling
    for (const [f, d] of [[620, 0], [655, 0.015]]) {
      const o = ctx.createOscillator(), g = ctx.createGain(), lf = ctx.createOscillator(), lg = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f, t + d);
      o.frequency.exponentialRampToValueAtTime(f * 0.55, t + d + 0.28);
      lf.frequency.value = 23; lg.gain.value = 40;
      lf.connect(lg).connect(o.frequency);
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.linearRampToValueAtTime(0.05, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.3);
      o.connect(g).connect(this.bus);
      o.start(t + d); lf.start(t + d); o.stop(t + d + 0.32); lf.stop(t + d + 0.32);
    }
    // the tape briefly loses tracking: bus muffles then recovers
    this.tapeLP.frequency.cancelScheduledValues(t);
    this.tapeLP.frequency.setValueAtTime(700, t);
    this.tapeLP.frequency.exponentialRampToValueAtTime(2600, t + 0.45);
    this.dropout.gain.setValueAtTime(0.4, t);
    this.dropout.gain.linearRampToValueAtTime(1, t + 0.25);
  }

  /** Terminal chatter (ship computer printing data). */
  chatter(dur = 0.9) {
    if (!this.ctx) return;
    let t = 0;
    while (t < dur) {
      const f = [880, 1175, 1318, 1568, 1760, 2093][Math.floor(Math.random() * 6)];
      this.beep(f, 0.025 + Math.random() * 0.02, 'square', 0.04, t);
      t += 0.035 + Math.random() * 0.05;
    }
  }

  denied() { this.beep(147, 0.22, 'sawtooth', 0.1, 0, 0.8); this.beep(139, 0.22, 'sawtooth', 0.08, 0.02, 0.8); }

  countdown(final) {
    if (final) { this.beep(1318, 0.35, 'square', 0.1); this.beep(659, 0.35, 'triangle', 0.08); }
    else this.beep(880, 0.09, 'square', 0.09);
  }

  nodeDone() { this.beep(1568, 0.08, 'square', 0.08); this.beep(2093, 0.12, 'square', 0.07, 0.09); }

  touchdown(hard) { this.noise(hard ? 0.4 : 0.25, { vol: hard ? 0.7 : 0.4, f0: 300, f1: 50, q: 0.7, type: 'lowpass', buf: this.brown }); }

  crash() {
    this.noise(1.6, { vol: 1.1, f0: 2200, f1: 50, q: 0.6, type: 'lowpass', buf: this.brown });
    this.noise(0.5, { vol: 0.5, f0: 4000, f1: 300, q: 0.7 });
    // alarm klaxon (two alternating tones)
    for (let i = 0; i < 4; i++) {
      this.beep(i % 2 ? 466 : 587, 0.28, 'sawtooth', 0.07, 0.45 + i * 0.3);
    }
  }

  win() {
    // slow, muffled minor-ish chord arpeggio
    [[220, 0], [330, 0.14], [392, 0.28], [587, 0.42]].forEach(([f, w]) => this.beep(f, 0.9, 'triangle', 0.09, w));
    this.chatter(0.6);
  }

  lose() { [311, 262, 208].forEach((f, i) => this.beep(f, 0.35, 'sawtooth', 0.07, 0.2 + i * 0.22, 0.96)); }

  // legacy name
  blip() { this.select(); }
}
