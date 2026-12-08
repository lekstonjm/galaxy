// Flight controls.
//  - throttle (gaz): 0..1, keeps its position (on-screen vertical slider, ↑/↓ keys, Shift = 100 %, X = cut)
//  - attitude (assiette): rotation rate -1..1 (on-screen stick that springs back, ←/→ keys)
//  - SAS hold modes are handled by the game; manual rotation overrides them while held.
// Optional: phone tilt (forward = throttle, left/right = rotation), chosen in the settings.

const DEG = Math.PI / 180;

export class Input {
  constructor(settings) {
    this.settings = settings;
    this.throttle = 0;
    this.turn = 0;
    this.touchTurn = 0;       // set by the on-screen stick
    this.keys = new Set();
    this.hasTilt = false; this.tiltSeen = false;
    this.pitch = 0; this.roll = 0; this.pitch0 = 0; this.roll0 = 0;
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (k === 'x') this.throttle = 0;
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.keys.clear());
  }

  get tiltMode() { return this.settings.control === 'tilt'; }

  /** Must be called from a user gesture (iOS permission prompt). */
  async enableTilt() {
    if (this.hasTilt || typeof DeviceOrientationEvent === 'undefined') return this.hasTilt;
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return false;
      }
    } catch { return false; }
    addEventListener('deviceorientation', (e) => this.onOrientation(e));
    this.hasTilt = true;
    return true;
  }

  onOrientation(e) {
    if (e.beta == null || e.gamma == null) return;
    const b = e.beta * DEG, g = e.gamma * DEG;
    // gravity in device coordinates, rotated into the screen frame
    const gx = Math.sin(g) * Math.cos(b), gy = -Math.sin(b), gz = -Math.cos(g) * Math.cos(b);
    const ang = ((screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0) * DEG;
    const sx = gx * Math.cos(ang) - gy * Math.sin(ang);
    const sy = gx * Math.sin(ang) + gy * Math.cos(ang);
    const pitch = Math.atan2(-gz, -sy);
    const roll = Math.asin(Math.max(-1, Math.min(1, sx)));
    const k = this.tiltSeen ? 0.35 : 1;
    this.pitch += (pitch - this.pitch) * k;
    this.roll += (roll - this.roll) * k;
    if (!this.tiltSeen) { this.tiltSeen = true; this.calibrate(); }
  }

  calibrate() { this.pitch0 = this.pitch; this.roll0 = this.roll; }

  tiltVector() {
    const s = this.settings;
    const range = [22, 15, 10][s.sensitivity] * DEG;
    let p = (this.pitch - this.pitch0) / range, r = (this.roll - this.roll0) / range;
    if (s.invertThrust) p = -p;
    if (s.invertTurn) r = -r;
    return { p: Math.max(-1, Math.min(1, p)), r: Math.max(-1, Math.min(1, r)) };
  }

  update(dt) {
    const k = this.keys;
    let turn = this.touchTurn;
    if (k.has('arrowleft') || k.has('a') || k.has('q')) turn = -1;
    if (k.has('arrowright') || k.has('d')) turn = 1;
    if (k.has('arrowup') || k.has('w') || k.has('z')) this.throttle = Math.min(1, this.throttle + dt * 1.2);
    if (k.has('arrowdown') || k.has('s')) this.throttle = Math.max(0, this.throttle - dt * 1.2);
    if (k.has('shift')) this.throttle = 1;
    if (this.tiltMode && this.tiltSeen) {
      const { p, r } = this.tiltVector();
      this.throttle = Math.max(0, (p - 0.15) / 0.85);
      if (!turn) turn = Math.abs(r) < 0.12 ? 0 : Math.sign(r) * ((Math.abs(r) - 0.12) / 0.88) ** 2;
    }
    this.turn = Math.max(-1, Math.min(1, turn));
  }
}
