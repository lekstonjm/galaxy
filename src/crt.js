// WebGL post-processing: phosphor persistence + CRT monitor look.
// The game draws white vector lines on black into a 2D canvas; this turns it into a
// green vector display: glow, horizontal bleeding ("ligne baveuse"), rolling vertical-sync
// bar, scanlines, thick grain, flicker, barrel distortion and vignette.

const VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const PERSIST_FS = `
precision mediump float;
uniform sampler2D uScene;
uniform sampler2D uPrev;
uniform float uDecay;
uniform vec2 uPx;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(uScene, vUv).rgb;
  // previous frame, slightly smeared to the right: the beam's afterglow drags
  vec3 p = texture2D(uPrev, vUv).rgb * 0.7 + texture2D(uPrev, vUv - vec2(uPx.x, 0.0)).rgb * 0.3;
  p = max(p * uDecay - 0.004, 0.0);
  gl_FragColor = vec4(max(s, p), 1.0);
}`;

const FINAL_FS = `
precision mediump float;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uPx;
uniform float uTime;
uniform float uAmt;      // overall effect strength 0..1
uniform float uGlitch;   // 0..1 burst (crash, warp...)
uniform float uFlash;    // 0..1 white flash
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 tap(vec2 uv) { return texture2D(uTex, uv).rgb; }

void main() {
  // barrel distortion
  vec2 c = vUv * 2.0 - 1.0;
  float r2 = dot(c, c);
  c *= 1.0 + uAmt * (0.035 * r2 + 0.02 * r2 * r2);
  vec2 uv = c * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

  // rolling vertical-sync bar (a soft band drifting down the screen)
  float barY = fract(-uTime * 0.085);
  float dy = uv.y - barY;
  dy -= floor(dy + 0.5);
  float bar = exp(-dy * dy / 0.0035);

  // glitch band: an occasional thin strip torn sideways
  float gSeed = floor(uTime * 2.3);
  float gOn = step(0.78 - uGlitch, hash(vec2(gSeed, 3.1)));
  float gY = hash(vec2(gSeed, 7.7));
  float gH = 0.01 + 0.05 * hash(vec2(gSeed, 1.3)) + uGlitch * 0.15;
  float band = gOn * step(abs(uv.y - gY), gH);

  // per-scanline horizontal jitter
  float line = floor(uv.y * uRes.y * 0.5);
  float tFrame = floor(uTime * 30.0);
  float jitter = (hash(vec2(line, tFrame)) - 0.5);
  uv.x += uAmt * jitter * (0.0007 + bar * 0.004 + band * 0.02 + uGlitch * 0.01);
  uv.x += uAmt * band * (hash(vec2(gSeed, 9.0)) - 0.5) * 0.06;

  // core + horizontal bleed (smear trailing to the right of bright lines)
  vec3 col = tap(uv) * 1.0;
  vec3 bleed = vec3(0.0);
  float w = 0.55;
  for (int i = 1; i <= 6; i++) {
    bleed += tap(uv - vec2(uPx.x * float(i) * 2.2, 0.0)) * w;
    w *= 0.62;
  }
  col += bleed * uAmt * (0.55 + bar * 0.8 + band * 1.5);

  // glow (cheap 2-ring blur)
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    vec2 d = vec2(cos(a), sin(a)) * uPx;
    glow += tap(uv + d * 3.0) + tap(uv + d * 7.0) * 0.6;
  }
  col += glow * 0.07;

  // phosphor tint (P1 green), hot cores go toward white
  float lum = dot(col, vec3(0.333));
  vec3 phosphor = vec3(0.25, 1.0, 0.42);
  vec3 outc = phosphor * lum + vec3(0.55, 0.65, 0.5) * pow(max(lum - 0.75, 0.0), 2.0);

  // scanlines
  float scan = 0.5 + 0.5 * sin(uv.y * uRes.y * 3.14159 * 0.5);
  outc *= mix(1.0, 0.72 + 0.28 * scan, uAmt);

  // thick grain (2-3 px cells), sync bar brightens and adds noise
  vec2 cell = floor(uv * uRes / 2.5);
  float n = hash(cell + fract(uTime * 7.13) * 91.7);
  outc += (n - 0.5) * uAmt * (0.09 + bar * 0.08 + uGlitch * 0.25) * vec3(0.5, 1.0, 0.6);
  outc += bar * uAmt * 0.045 * vec3(0.5, 1.0, 0.6);
  outc += band * 0.03;

  // refresh flicker
  outc *= 1.0 - uAmt * (0.035 * sin(uTime * 59.0) + 0.02 * hash(vec2(tFrame, 1.0)));

  // vignette
  float vig = smoothstep(1.6, 0.45, length(c * vec2(0.85, 1.0)));
  outc *= mix(1.0, vig, 0.65 * uAmt + 0.15);
  // faint ambient phosphor glow of the glass
  outc += vec3(0.0, 0.018, 0.008) * vig;

  outc += uFlash * vec3(0.6, 1.0, 0.7);
  gl_FragColor = vec4(outc, 1.0);
}`;

export class CRT {
  constructor(glCanvas, sceneCanvas) {
    this.canvas = glCanvas;
    this.scene = sceneCanvas;
    const gl = glCanvas.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    this.gl = gl;
    if (!gl) return;
    this.ok = true;
    this.pPersist = this.program(VS, PERSIST_FS);
    this.pFinal = this.program(VS, FINAL_FS);
    const buf = this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.sceneTex = this.texture();
    this.fb = [this.target(), this.target()];
    this.cur = 0;
    this.w = this.h = 0;
  }

  program(vs, fs) {
    const gl = this.gl;
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }

  texture() {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  target() {
    const gl = this.gl;
    const tex = this.texture();
    const fbo = gl.createFramebuffer();
    return { tex, fbo };
  }

  resize(w, h) {
    if (!this.ok || (w === this.w && h === this.h)) return;
    const gl = this.gl;
    this.w = w; this.h = h;
    for (const t of this.fb) {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  render({ time, dt, amount = 1, glitch = 0, flash = 0, persistence = 0.8 }) {
    const gl = this.gl;
    const w = this.w, h = this.h;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // upload the vector scene
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.scene);

    // persistence pass
    const src = this.fb[this.cur], dst = this.fb[1 - this.cur];
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.pPersist.p);
    gl.uniform1i(this.pPersist.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(this.pPersist.u.uPrev, 1);
    gl.uniform1f(this.pPersist.u.uDecay, Math.pow(persistence, dt * 60));
    gl.uniform2f(this.pPersist.u.uPx, 1 / w, 1 / h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.cur = 1 - this.cur;

    // final pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.pFinal.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, dst.tex);
    const u = this.pFinal.u;
    gl.uniform1i(u.uTex, 0);
    gl.uniform2f(u.uRes, w, h);
    gl.uniform2f(u.uPx, 1 / w, 1 / h);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uAmt, amount);
    gl.uniform1f(u.uGlitch, glitch);
    gl.uniform1f(u.uFlash, flash);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
