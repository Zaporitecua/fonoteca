/* =====================================================================
   Visuales que reaccionan a la música (WebGL 1).

   Análisis: 120 bandas logarítmicas (32 Hz – 16 kHz) con ataque rápido y
   caída lenta, graves/medios/agudos, detección de golpes (kick) y un
   historial de 64 instantes del espectro. Todo viaja al shader en una
   textura de 128×66:
     fila 0      espectro actual (cols 0-119) + kick, nivel, graves, medios, agudos
     fila 1      forma de onda
     filas 2-65  historial (la 2 es la más reciente)

   La música nunca multiplica el tiempo (eso hace que la fase pegue saltos):
   lo que se acelera son fases integradas (uFlow, uFlowHi, uSpin).

   Modos:
     HALO    輪   un círculo que dibuja el espectro y suelta anillos hacia afuera
     AURORA  極光 cortinas de luz; el espectro las levanta
     TRAMA   網点 semitono de risografía a dos tintas: sol y horizonte de barras
     CRESTA  稜線 los últimos segundos del espectro como un paisaje en perspectiva
   ===================================================================== */
(() => {
  "use strict";
  const BANDS = 120, COLS = 128, ROWS = 66, HIST = 64, ROWS_PER_SEC = 20;

  const VERT = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }";

  const HEAD = `
precision highp float;
uniform vec2 uRes, uCenter;
uniform float uScale, uPx, uTime, uFlow, uFlowHi, uSpin;
uniform float uBass, uMid, uHigh, uKick, uLevel, uAmp, uShift;
uniform vec3 uField, uInk, uC1, uC2;
uniform float uDark, uHasCover;
uniform sampler2D uData, uCover;
#define PI 3.14159265
float spec(float u){ u = clamp(u, 0.0, 1.0); return texture2D(uData, vec2((u * 119.0 + 0.5) / 128.0, 0.5 / 66.0)).r; }
float hist(float u, float k){ k = clamp(k, 0.0, 63.0); return texture2D(uData, vec2((clamp(u, 0.0, 1.0) * 119.0 + 0.5) / 128.0, (2.5 + k) / 66.0)).r; }
float histCol(float c, float k){ k = clamp(k, 0.0, 63.0); return texture2D(uData, vec2((c + 0.5) / 128.0, (2.5 + k) / 66.0)).r; }
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
vec4 outc(vec3 c, float a){ a = clamp(a, 0.0, 1.0); return vec4(clamp(c, 0.0, 1.0) * a, a); }
`;

  // ------------------------------------------------------------- HALO 輪 ---
  const HALO = HEAD + `
void main(){
  vec2 p = (gl_FragCoord.xy - uCenter) / uScale;
  float r = length(p);
  float u = abs(atan(p.x, p.y)) / PI;          // 0 arriba, 1 abajo (espejo izq/der)
  float f = 1.0 - u;                            // graves abajo, agudos arriba
  float px = uPx / uScale;
  float s = (spec(f - 0.05) + 2.0 * spec(f - 0.025) + 3.0 * spec(f) + 2.0 * spec(f + 0.025) + spec(f + 0.05)) / 9.0;
  float amp = 0.2 * uAmp;
  float R0 = 0.56 * (1.0 + 0.012 * sin(uTime * 0.7));
  float Rc = R0 * (1.0 + 0.05 * uBass * uAmp + 0.03 * uKick * uAmp) + amp * s;
  float d = abs(r - Rc);
  float w = (1.2 + 2.4 * uLevel * uAmp) * px;
  float line = 1.0 - smoothstep(w - px, w + px, d);
  float glow = exp(-d / (0.02 + 0.05 * uBass)) * (0.2 + 0.8 * s) * 0.55;
  float inner = smoothstep(Rc, Rc - 0.3, r) * (0.05 + 0.10 * uBass + 0.12 * uKick) * uAmp;

  // anillos del historial: cada uno es el espectro de hace j instantes y viaja hacia afuera
  float spacing = 0.036;
  float base = R0 + 0.04;
  float jf = (r - base) / spacing - uShift;
  float echo = 0.0, ej = 0.0;
  for (int i = -6; i <= 1; i++){
    float j = floor(jf) + float(i);
    if (j < 0.0 || j > 62.0) continue;
    float hv = (hist(f - 0.03, j) + 2.0 * hist(f, j) + hist(f + 0.03, j)) * 0.25;
    float kk = histCol(120.0, j);
    float fade = exp(-j / 16.0) * smoothstep(0.0, 2.0, j + uShift);
    float Rj = base + (j + uShift) * spacing + amp * 0.55 * fade * hv;
    float wj = (0.7 + 2.2 * kk) * px;
    float l = (1.0 - smoothstep(wj - 0.6 * px, wj + px, abs(r - Rj))) * fade * (0.3 + 0.7 * hv + 0.9 * kk);
    if (l > echo){ echo = l; ej = j; }
  }
  vec3 ring = uDark > 0.5 ? mix(uC1, vec3(1.0), 0.55) : uInk;
  vec3 ecol = mix(uC1, uC2, smoothstep(2.0, 34.0, ej));
  vec3 col = ring * (line + glow * 0.6) + ecol * echo + uC1 * inner;
  float a = line + glow * 0.6 + echo + inner;
  gl_FragColor = outc(col / max(a, 1e-3), a);
}`;

  // ---------------------------------------------------------- AURORA 極光 ---
  const AURORA = HEAD + `
void main(){
  vec2 fc = gl_FragCoord.xy;
  float y = fc.y / uRes.y;
  float x = (fc.x - uCenter.x) / uRes.y;
  float sx = clamp(abs(fc.x - uCenter.x) / (uRes.x * 0.55), 0.0, 1.0);
  vec3 col = vec3(0.0); float acc = 0.0;
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    float depth = 1.0 - fi * 0.26;
    float xx = x * (1.1 + fi * 0.45) + fi * 5.17;
    float t = uFlow * (0.10 + fi * 0.03);
    float warp = fbm(vec2(xx * 0.9 + t, fi * 3.1 + t * 0.4));
    float fold = sin(xx * 2.3 + warp * 3.2 + t * 2.0) * 0.6 + sin(xx * 5.1 - t * 1.3 + fi) * 0.25;
    float base = 0.34 + fi * 0.11 + 0.065 * fold + 0.07 * (warp - 0.5);
    float sv = spec(mix(0.03, 0.9, clamp(sx + 0.05 * fold, 0.0, 1.0)));
    float h = (0.10 + 0.32 * sv * uAmp + 0.10 * uBass * uAmp) * depth;
    float dy = y - base;
    float lower = smoothstep(-0.006 - 0.01 * fi, 0.006, dy);
    float tail = exp(-max(dy, 0.0) / max(h, 0.02));
    float cx = xx + fold * 0.35;
    float rn = noise(vec2(cx * 46.0, uFlowHi * 0.8 + fi * 7.0));
    float rays = 0.25 + 0.75 * rn * rn;
    rays *= 0.45 + 0.55 * noise(vec2(cx * 9.0, uFlow * 0.12 + fi));
    float I = lower * tail * rays * (0.3 + 0.7 * sv + 0.5 * uKick * uAmp * (1.0 - fi * 0.3)) * depth;
    I += exp(-abs(dy) / 0.012) * 0.28 * depth * (0.3 + sv) * (0.6 + 0.4 * rays);
    vec3 c = mix(uC1, uC2, smoothstep(0.0, h * 1.5, dy));
    col += c * I; acc += I;
  }
  vec3 c = col / max(acc, 1e-3);
  float a = 1.0 - exp(-acc * 1.5);
  if (uDark > 0.5){
    c = mix(c, vec3(1.0), smoothstep(0.7, 1.6, acc) * 0.35);
    vec2 g = fc / (uPx * 38.0);
    vec2 id = floor(g);
    float hs = hash(id);
    if (hs > 0.82){
      vec2 sp = vec2(hash(id + 3.1), hash(id + 7.7));
      float dd = length(fract(g) - sp) * 38.0;
      float tw = 0.5 + 0.5 * sin(uTime * (1.0 + hs * 3.0) + hs * 40.0);
      float st = (1.0 - smoothstep(0.6, 1.6, dd)) * tw * smoothstep(0.35, 0.9, y) * (1.0 - a);
      c = mix(c, vec3(1.0), st / max(a + st, 1e-3));
      a = a + st * 0.8;
    }
  }
  gl_FragColor = outc(c, a);
}`;

  // ----------------------------------------------------------- TRAMA 網点 ---
  const TRAMA = HEAD + `
uniform vec2 uKickOff;
float toneA(vec2 q){
  vec2 p = (q - uCenter) / uScale;
  float Rs = 0.64 * (1.0 + 0.05 * uBass * uAmp + 0.03 * uKick * uAmp);
  vec2 c = vec2(0.0, 0.08);
  float r = length(p - c);
  float sun = smoothstep(Rs + 0.01, Rs * 0.35, r);
  float sy = (p.y - c.y) / Rs;
  float band = fract(sy * 6.5 + uFlow * 0.06);
  float gap = clamp(0.55 - sy * 0.75, 0.0, 0.9) * step(sy, 0.25);
  sun *= smoothstep(gap - 0.06, gap + 0.06, band);
  float cloud = smoothstep(0.5, 0.85, fbm(q / uScale * 1.4 + vec2(uFlow * 0.05, 0.0))) * (0.18 + 0.35 * uMid * uAmp);
  return max(sun * (0.75 + 0.25 * uLevel), cloud);
}
float toneB(vec2 q){
  float u = clamp(abs(q.x - uCenter.x) / (uRes.x * 0.55), 0.0, 1.0);
  float nb = 34.0;
  float bi = floor(u * nb);
  float v = spec((bi + 0.5) / nb * 0.92);
  float yb = q.y / uRes.y;
  float H = 0.05 + 0.42 * v * uAmp;
  float inBar = step(0.12, fract(u * nb)) * step(fract(u * nb), 0.9);
  float bars = smoothstep(H + 0.01, H - 0.03, yb) * clamp(0.35 + (H - yb) / max(H, 0.05) * 0.9, 0.0, 1.0) * inBar;
  float floorT = smoothstep(0.06, 0.0, yb) * 0.5;
  float cloud = smoothstep(0.55, 0.9, fbm(q / uScale * 1.1 + vec2(3.0, uFlow * 0.04))) * (0.12 + 0.3 * uHigh * uAmp);
  return max(max(bars, floorT), cloud);
}
float screenA(vec2 fc, float cell){
  float a = 0.2618; float c = cos(a), s = sin(a);
  vec2 q = vec2(c * fc.x + s * fc.y, -s * fc.x + c * fc.y);
  vec2 ctr = (floor(q / cell) + 0.5) * cell;
  vec2 cs = vec2(c * ctr.x - s * ctr.y, s * ctr.x + c * ctr.y);
  float rad = sqrt(clamp(toneA(cs), 0.0, 1.0)) * cell * 0.72;
  return 1.0 - smoothstep(rad - 0.7 * uPx, rad + 0.7 * uPx, length(q - ctr));
}
float screenB(vec2 fc, float cell){
  float a = 1.309; float c = cos(a), s = sin(a);
  vec2 q = vec2(c * fc.x + s * fc.y, -s * fc.x + c * fc.y);
  vec2 ctr = (floor(q / cell) + 0.5) * cell;
  vec2 cs = vec2(c * ctr.x - s * ctr.y, s * ctr.x + c * ctr.y);
  float rad = sqrt(clamp(toneB(cs), 0.0, 1.0)) * cell * 0.72;
  return 1.0 - smoothstep(rad - 0.7 * uPx, rad + 0.7 * uPx, length(q - ctr));
}
void main(){
  float cell = 9.0 * uPx;
  vec2 fc = gl_FragCoord.xy;
  float A = screenA(fc, cell);
  float B = screenB(fc + uKickOff * uPx, cell);
  float a = 1.0 - (1.0 - A) * (1.0 - B);
  vec3 col;
  if (uDark > 0.5) col = (A * uC1 + B * uC2) / max(A + B, 1e-3);
  else col = (A * (1.0 - B) * uC1 + B * (1.0 - A) * uC2 + A * B * uC1 * uC2) / max(a, 1e-3);
  gl_FragColor = outc(col, a * 0.92);
}`;

  // ---------------------------------------------------------- CRESTA 稜線 ---
  // El espectro de los últimos segundos como un paisaje en perspectiva, visto de cerca: una
  // línea por instante, la de enfrente es lo que suena ahora y ocupa todo el ancho; las de
  // atrás se van achicando hacia el horizonte. Graves al centro, agudos a los lados. Cada
  // golpe deja una línea más gruesa en la segunda tinta que se ve viajar al fondo.
  const CRESTA = HEAD + `
uniform float uPush;
float crest(float u, float k){        // espectro suavizado (3 muestras) para curvas limpias
  return (hist(u - 0.025, k) + 2.0 * hist(u, k) + hist(u + 0.025, k)) * 0.25;
}
float ridge(float X, float k, float rowId){   // X: -1..1 a lo ancho de la fila
  float ax = sqrt(X * X + 0.0012);           // redondea el centro (sin pico en V)
  float env = smoothstep(1.0, 0.12, ax);
  env *= env;
  float v = crest(0.04 + min(ax, 1.0) * 0.82, k);
  float jit = noise(vec2(X * 8.0, rowId * 0.731));
  return env * (pow(v, 1.6) + 0.05 * jit);
}
void main(){
  float px = uPx / uRes.y;
  vec2 p = vec2((gl_FragCoord.x - uCenter.x) / uRes.y, gl_FragCoord.y / uRes.y);
  const float N = 40.0;
  float yh = 0.63;                            // horizonte
  float Hc = 0.57;                            // la fila de enfrente queda abajo, en y = 0.06
  float dz = 0.075;                           // profundidad entre filas (de 1 a 4)
  float Wx = max(0.62 * uRes.x / uRes.y, 0.55); // a lo ancho de toda la pantalla
  float A = 0.21 * uAmp;
  vec3 ink = uDark > 0.5 ? mix(uC1, vec3(1.0), 0.6) : uInk;
  vec3 outCol = vec3(0.0); float outA = 0.0;
  for (int i = 0; i < 40; i++){
    float fi = float(i);
    float pos = fi + uShift;                  // se recorre suave hacia el horizonte
    float z = 1.0 + pos * dz;
    float yb = yh - Hc / z;
    if (p.y < yb - px * 3.0) break;           // las de atrás quedan más arriba
    float X = p.x * z / Wx;
    if (abs(X) > 1.0) continue;
    float rowId = uPush - fi;                 // id fijo de la fila mientras viaja
    float hgt = A * ridge(X, fi, rowId) / z;
    float top = yb + hgt;
    float kk = histCol(120.0, fi);
    float w = (0.55 + 1.6 / z + 2.2 * kk * uAmp / z) * px;
    float d = p.y - top;
    if (abs(d) < 0.15){
      // grosor medido perpendicular a la curva: las pendientes no se adelgazan ni se puntean
      float e = 0.003;
      float hgt2 = A * ridge((p.x + e) * z / Wx, fi, rowId) / z;
      float slope = (hgt2 - hgt) / e;
      d /= sqrt(1.0 + slope * slope);
    }
    float cov = 1.0 - smoothstep(w - 0.6 * px, w + 0.6 * px, abs(d));
    if (cov > 0.002){
      float fade = clamp(pos * 1.5, 0.0, 1.0) * (1.0 - smoothstep(N - 14.0, N - 1.0, pos));
      vec3 c = mix(uC1, ink, smoothstep(0.0, 4.0, pos));   // la línea que nace va en color
      c = mix(c, uC2, smoothstep(0.15, 0.6, kk));          // los golpes, en la segunda tinta
      outCol = c;
      outA = cov * fade * (0.3 + 0.7 / (z * z));            // lo lejano, más tenue
      break;
    }
    if (p.y < top) break;                     // tapado por esta cresta
  }
  gl_FragColor = outc(outCol, outA);
}`;

  const MODES = { halo: HALO, aurora: AURORA, trama: TRAMA, cresta: CRESTA };
  const NAMES = ["uRes", "uCenter", "uScale", "uPx", "uTime", "uFlow", "uFlowHi", "uSpin", "uBass", "uMid",
    "uHigh", "uKick", "uLevel", "uAmp", "uShift", "uField", "uInk", "uC1", "uC2", "uDark", "uHasCover",
    "uData", "uCover", "uKickOff", "uPush"];

  let canvas, gl, quad, dataTex, coverTex, progs = {}, mode = "halo", lost = false;
  const data = new Uint8Array(COLS * ROWS);
  let analyser = null, fbuf = null, tbuf = null, binHz = 0, bandBins = [];
  const raw = new Float32Array(BANDS), sm = new Float32Array(BANDS);
  let bass = 0, mid = 0, high = 0, level = 0, kick = 0, eAvg = 0, eDev = 0.05, lastKick = 0, prevE = 0;
  let flow = 0, flowHi = 0, spin = 0, histAcc = 0, pushCount = 0, kickOff = [0, 0];
  let amp = 1, quality = "auto", scale = 0.75, ftAvg = 16, lastAdapt = 0;
  let playing = false, hasCover = 0;
  const pal = { cur: null, tgt: null };
  const ctr = { cur: null, tgt: [0, 0, 300] };
  let onFrame = null, last = performance.now(), t0 = performance.now(), frameN = 0;

  function compile(src, type) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const e = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error(e);
    }
    return s;
  }
  function program(name) {
    if (progs[name]) return progs[name];
    const p = gl.createProgram();
    gl.attachShader(p, compile(VERT, gl.VERTEX_SHADER));
    gl.attachShader(p, compile(MODES[name], gl.FRAGMENT_SHADER));
    gl.bindAttribLocation(p, 0, "p");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (const n of NAMES) u[n] = gl.getUniformLocation(p, n);
    return (progs[name] = { p, u });
  }
  function makeTex() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function setupGL() {
    gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" })
      || canvas.getContext("experimental-webgl", { alpha: true, premultipliedAlpha: true });
    if (!gl) return false;
    progs = {};
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    dataTex = makeTex();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, COLS, ROWS, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
    coverTex = makeTex();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    hasCover = 0;
    if (Vis._coverImg) uploadCover(Vis._coverImg);
    return true;
  }

  // ------------------------------------------------------------ análisis ---
  function setupBands() {
    const sr = analyser.context.sampleRate;
    binHz = sr / analyser.fftSize;
    const n = analyser.frequencyBinCount;
    bandBins = [];
    for (let b = 0; b < BANDS; b++) {
      const lo = 32 * Math.pow(16000 / 32, b / BANDS), hi = 32 * Math.pow(16000 / 32, (b + 1) / BANDS);
      const fc = Math.sqrt(lo * hi);
      bandBins.push({ a: Math.min(n - 1, Math.floor(lo / binHz)), b: Math.min(n - 1, Math.max(Math.floor(lo / binHz) + 1, Math.ceil(hi / binHz))),
        x: fc / binHz, tilt: 4.2 * Math.log2(Math.max(fc, 60) / 140) });
    }
    fbuf = new Float32Array(n);
    tbuf = new Float32Array(analyser.fftSize);
  }

  function analyse(dt, now) {
    if (analyser) {
      analyser.getFloatFrequencyData(fbuf);
      for (let b = 0; b < BANDS; b++) {
        const bb = bandBins[b];
        let db;
        if (bb.b - bb.a <= 1) {
          // banda más angosta que un bin: interpola
          const i = Math.min(fbuf.length - 2, Math.floor(bb.x)), f = bb.x - i;
          db = fbuf[i] * (1 - f) + fbuf[i + 1] * f;
        } else {
          let p = 0;
          for (let i = bb.a; i < bb.b; i++) p += Math.pow(10, fbuf[i] / 10);
          db = 10 * Math.log10(p / (bb.b - bb.a) + 1e-12);
        }
        let v = (db + bb.tilt + 80) / 52;
        v = v < 0 || !isFinite(v) ? 0 : v > 1 ? 1 : v;
        raw[b] = v * v * (3 - 2 * v);
      }
      analyser.getFloatTimeDomainData(tbuf);
      let rms = 0;
      for (let i = 0; i < tbuf.length; i += 2) rms += tbuf[i] * tbuf[i];
      rms = Math.sqrt(rms / (tbuf.length / 2));
      level += (Math.min(1, rms * 3.4) - level) * Math.min(1, dt * 10);
      for (let i = 0; i < 128; i++) {
        const v = tbuf[Math.floor(i * tbuf.length / 128)];
        data[COLS + i] = Math.max(0, Math.min(255, 128 + v * 127));
      }
    } else {
      raw.fill(0);
      level *= Math.exp(-dt * 4);
    }
    const kA = Math.min(1, dt * 30), kR = Math.min(1, dt * 6.5);
    let sb = 0, nb = 0, smid = 0, nm = 0, sh = 0, nh = 0, eK = 0, nK = 0;
    for (let b = 0; b < BANDS; b++) {
      const v = raw[b];
      sm[b] += (v - sm[b]) * (v > sm[b] ? kA : kR);
      const fc = 32 * Math.pow(500, (b + 0.5) / BANDS);
      if (fc < 150) { sb += sm[b]; nb++; }
      else if (fc < 2200) { smid += sm[b]; nm++; }
      else if (fc < 12000) { sh += sm[b]; nh++; }
      if (fc > 38 && fc < 130) { eK += v; nK++; }
      data[b] = sm[b] * 255;
    }
    bass += (sb / nb - bass) * Math.min(1, dt * 12);
    mid += (smid / nm - mid) * Math.min(1, dt * 10);
    high += (sh / nh - high) * Math.min(1, dt * 12);
    // golpes: energía de 40-130 Hz que sube muy por encima de su promedio
    const e = eK / nK;
    const rise = e - prevE;
    prevE = e;
    const thr = eAvg + 0.06 + 1.3 * eDev;
    if (e > thr && rise > 0.02 && now - lastKick > 180) {
      kick = Math.min(1, 0.55 + (e - thr) * 3);
      lastKick = now;
      const ang = Math.random() * Math.PI * 2;
      kickOff = [Math.cos(ang) * 5, Math.sin(ang) * 5];
    }
    eAvg += (e - eAvg) * Math.min(1, dt * 2.2);
    eDev += (Math.abs(e - eAvg) - eDev) * Math.min(1, dt * 2.2);
    kick *= Math.exp(-dt * 6.5);
    kickOff[0] *= Math.exp(-dt * 5); kickOff[1] *= Math.exp(-dt * 5);
    data[120] = kick * 255; data[121] = level * 255; data[122] = bass * 255; data[123] = mid * 255; data[124] = high * 255;
    // historial
    histAcc += dt * ROWS_PER_SEC;
    let pushes = 0;
    while (histAcc >= 1 && pushes < 4) {
      data.copyWithin(3 * COLS, 2 * COLS, 65 * COLS);
      data.set(data.subarray(0, COLS), 2 * COLS);
      histAcc -= 1; pushes++; pushCount = (pushCount + 1) % 4096;
    }
    if (histAcc >= 1) histAcc %= 1;
    // fases integradas: la energía las acelera, nunca multiplica el tiempo
    flow += dt * (0.35 + 1.5 * (bass * 0.5 + mid * 0.5) * amp);
    flowHi += dt * (0.5 + 3.2 * high * amp);
    spin += dt * (0.5 + 1.1 * level * amp);
  }

  // ------------------------------------------------------------- dibujo ---
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = quality === "alta" ? 1 : quality === "baja" ? 0.5 : scale;
    const k = mode === "trama" ? Math.max(s, 0.85) : s;
    const w = Math.max(2, Math.round(innerWidth * dpr * k)), h = Math.max(2, Math.round(innerHeight * dpr * k));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return w / innerWidth;
  }

  function lerp3(a, b, k) { for (let i = 0; i < 3; i++) a[i] += (b[i] - a[i]) * k; }

  function draw(now, dt) {
    if (!gl || lost) return;
    const pxr = resize();
    const pr = program(mode);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(pr.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, dataTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, COLS, ROWS, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, coverTex);
    const u = pr.u, c = ctr.cur, P = pal.cur;
    gl.uniform1i(u.uData, 0);
    gl.uniform1i(u.uCover, 1);
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
    gl.uniform2f(u.uCenter, c[0] * pxr, canvas.height - c[1] * pxr);
    gl.uniform1f(u.uScale, c[2] * pxr);
    gl.uniform1f(u.uPx, pxr);
    gl.uniform1f(u.uTime, ((now - t0) / 1000) % 3600);
    gl.uniform1f(u.uFlow, flow % 2000);
    gl.uniform1f(u.uFlowHi, flowHi % 2000);
    gl.uniform1f(u.uSpin, spin % (Math.PI * 2));
    gl.uniform1f(u.uBass, bass); gl.uniform1f(u.uMid, mid); gl.uniform1f(u.uHigh, high);
    gl.uniform1f(u.uKick, kick); gl.uniform1f(u.uLevel, level); gl.uniform1f(u.uAmp, amp);
    gl.uniform1f(u.uShift, histAcc);
    gl.uniform3fv(u.uField, P.field); gl.uniform3fv(u.uInk, P.ink);
    gl.uniform3fv(u.uC1, P.c1); gl.uniform3fv(u.uC2, P.c2);
    gl.uniform1f(u.uDark, P.dark);
    gl.uniform1f(u.uHasCover, hasCover);
    if (u.uKickOff) gl.uniform2f(u.uKickOff, kickOff[0], kickOff[1]);
    if (u.uPush) gl.uniform1f(u.uPush, pushCount);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function adapt(now, dt) {
    ftAvg += (dt * 1000 - ftAvg) * 0.05;
    if (quality !== "auto" || now - lastAdapt < 1500) return;
    lastAdapt = now;
    if (ftAvg > 24 && scale > 0.45) scale = Math.max(0.45, scale * 0.85);
    else if (ftAvg < 14 && scale < 1) scale = Math.min(1, scale * 1.08);
  }

  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    last = now;
    frameN++;
    analyse(dt, now);
    if (pal.cur && pal.tgt) {
      const k = Math.min(1, dt * 2.2);
      for (const key of ["field", "ink", "c1", "c2"]) lerp3(pal.cur[key], pal.tgt[key], k);
      pal.cur.dark += (pal.tgt.dark - pal.cur.dark) * Math.min(1, dt * 6);
    }
    if (ctr.cur) lerp3(ctr.cur, ctr.tgt, Math.min(1, dt * 3));
    if (onFrame) { try { onFrame(dt, now); } catch (e) { console.error(e); } }
    if (mode === "apagado" || document.hidden || !pal.cur || !ctr.cur) return;
    // en pausa y sin energía basta con la mitad de cuadros
    if (!playing && level < 0.01 && frameN % 2) return;
    draw(now, dt);
    adapt(now, dt);
  }

  function uploadCover(img) {
    if (!gl) return;
    gl.bindTexture(gl.TEXTURE_2D, coverTex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      hasCover = 1;
    } catch (e) { hasCover = 0; }
  }

  const Vis = {
    ok: false,
    init(cv) {
      canvas = cv;
      if (!setupGL()) { canvas.classList.add("off"); return false; }
      canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; });
      canvas.addEventListener("webglcontextrestored", () => { setupGL(); lost = false; });
      this.ok = true;
      requestAnimationFrame(loop);
      return true;
    },
    attach(an) { analyser = an; setupBands(); },
    setMode(m) {
      mode = MODES[m] || m === "apagado" ? m : "halo";
      canvas.classList.toggle("off", mode === "apagado");
      if (gl && mode !== "apagado") { try { program(mode); } catch (e) { console.error(e); } }
    },
    setIntensity(x) { amp = +x || 1; },
    setQuality(q) { quality = q; },
    setPlaying(p) { playing = !!p; },
    setPalette(p) {
      const t = { field: p.field.slice(), ink: p.ink.slice(), c1: p.c1.slice(), c2: p.c2.slice(), dark: p.dark ? 1 : 0 };
      pal.tgt = t;
      if (!pal.cur) pal.cur = { field: t.field.slice(), ink: t.ink.slice(), c1: t.c1.slice(), c2: t.c2.slice(), dark: t.dark };
    },
    setCenter(x, y, s, instant) {
      ctr.tgt = [x, y, s];
      if (!ctr.cur || instant) ctr.cur = [x, y, s];
    },
    setCover(url) {
      if (!url) { hasCover = 0; Vis._coverImg = null; return; }
      const img = new Image();
      img.onload = () => { Vis._coverImg = img; uploadCover(img); };
      img.onerror = () => { hasCover = 0; };
      img.src = url;
    },
    onFrame(fn) { onFrame = fn; },
    levels() { return { bass, mid, high, kick, level }; },
    _coverImg: null,
  };
  window.Vis = Vis;
})();
