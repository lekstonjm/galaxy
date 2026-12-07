// Controls: phone tilt (device orientation) with keyboard and touch fallbacks.
//  - tilt forward  (top of the phone away from you) -> thrust along the ship heading
//  - tilt backward (top of the phone toward you)    -> retro thrust (brake)
//  - tilt / turn the phone left or right             -> rotate the ship
// The neutral pose is captured on calibration, so any comfortable holding angle works.

const DEG = Math.PI / 180;

export class Input {
  constructor(settings) {
    this.settings = settings;
    this.hasTilt = false;
    this.tiltSeen = false;
    this.pitch = 0; this.roll = 0;            // raw angles (rad) in screen frame
    this.pitch0 = 0; this.roll0 = 0;          // neutral pose
    this.calibrated = false;
    this.keys = new Set();
    this.touch = { thrust: 0, turn: 0 };      // on-screen pad
    this.thrust = 0; this.turn = 0;           // outputs in [-1, 1]

    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      this.keys.add(e.key.toLowerCase());
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.keys.clear());
  }

  /** Must be called from a user gesture (iOS permission prompt). */
  async enableTilt() {
    if (this.hasTilt || typeof DeviceOrientationEvent === 'undefined') return this.hasTilt;
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const r = await DeviceOrientationEvent.requestPermission();
        if (r !== 'granted') return false;
      }
    } catch { return false; }
    addEventListener('deviceorientation', (e) => this.onOrientation(e));
    this.hasTilt = true;
    return true;
  }

  onOrientation(e) {
    if (e.beta == null || e.gamma == null) return;
    const b = e.beta * DEG, g = e.gamma * DEG;
    // Gravity direction in device coordinates (x right, y top, z out of the screen).
    let gx = Math.sin(g) * Math.cos(b);
    let gy = -Math.sin(b);
    const gz = -Math.cos(g) * Math.cos(b);
    // Rotate into the screen frame for landscape orientations.
    const ang = ((screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0) * DEG;
    const sx = gx * Math.cos(ang) - gy * Math.sin(ang);
    const sy = gx * Math.sin(ang) + gy * Math.cos(ang);
    // pitch: 0 when upright, +90° when lying flat. roll: + when the right edge goes down.
    const pitch = Math.atan2(-gz, -sy);
    const roll = Math.asin(Math.max(-1, Math.min(1, sx)));
    // light smoothing
    const k = this.tiltSeen ? 0.35 : 1;
    this.pitch += (pitch - this.pitch) * k;
    this.roll += (roll - this.roll) * k;
    if (!this.tiltSeen) { this.tiltSeen = true; this.calibrate(); }
  }

  calibrate() {
    this.pitch0 = this.pitch;
    this.roll0 = this.roll;
    this.calibrated = true;
  }

  /** Normalized tilt in [-1,1] (for the HUD) before dead-zone. */
  tiltVector() {
    const s = this.settings;
    const range = [22, 15, 10][s.sensitivity] * DEG;
    let p = (this.pitch - this.pitch0) / range;
    let r = (this.roll - this.roll0) / range;
    if (s.invertThrust) p = -p;
    if (s.invertTurn) r = -r;
    return { p: Math.max(-1, Math.min(1, p)), r: Math.max(-1, Math.min(1, r)) };
  }

  update() {
    let thrust = 0, turn = 0;
    if (this.tiltSeen) {
      const { p, r } = this.tiltVector();
      thrust = deadzone(p, 0.18);
      turn = deadzone(r, 0.12);
    }
    const k = this.keys;
    if (k.has('arrowup') || k.has('w') || k.has('z')) thrust = 1;
    if (k.has('arrowdown') || k.has('s')) thrust = -1;
    if (k.has('arrowleft') || k.has('a') || k.has('q')) turn = -1;
    if (k.has('arrowright') || k.has('d')) turn = 1;
    if (k.has('shift')) thrust *= 0.25;
    if (this.touch.thrust) thrust = this.touch.thrust;
    if (this.touch.turn) turn = this.touch.turn;
    this.thrust = thrust;
    this.turn = turn;
  }
}

function deadzone(v, dz) {
  const a = Math.abs(v);
  if (a < dz) return 0;
  // quadratic response after the dead-zone for fine control of small burns
  const n = (a - dz) / (1 - dz);
  return Math.sign(v) * n * n;
}
