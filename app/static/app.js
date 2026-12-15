/* =====================================================================
   FONOTECA — biblioteca, reproductor, escenario y ajustes.
   JavaScript sin frameworks: la biblioteca llega completa en un JSON y
   aquí se agrupa, se ordena y se busca.
   ===================================================================== */
"use strict";

// Textos en el idioma elegido: llegan del servidor (i18n.py) en un JSON dentro de la página.
const I18N = (() => { try { return JSON.parse(document.getElementById("i18n").textContent); } catch (_) { return { lang: "en", locale: "en-US", s: {} }; } })();
const LANG = I18N.lang, LOCALE = I18N.locale;
const num = (n) => Number(n || 0).toLocaleString(LOCALE);
// tr("toast.next_one", { title }) · con { n } elige singular o plural
function tr(key, vars = {}) {
  let s = I18N.s[key];
  if (s == null) return key;
  if (Array.isArray(s)) s = s[vars.n === 1 ? 0 : 1];
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (k === "n" && typeof vars.n === "number" ? num(vars.n) : vars[k]) : m));
}
const tn = (key, n, vars = {}) => tr(key, { ...vars, n });
function setLang(l) {
  document.cookie = `fn_lang=${l}; path=/; max-age=31536000; samesite=lax`;
  location.reload();
}

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const icon = (n, cls = "") => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
};
const fmtLong = (s) => {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  if (h) return `${h} h ${m} min`;
  return `${Math.max(1, m)} min`;
};
const plural = (n, key) => tn(key, n);

// X-Fonoteca: el servidor rechaza cambios que no lo traigan (otro sitio no puede ponerlo)
async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { "X-Fonoteca": "1", ...(opts.headers || {}) } });
  if (!r.ok) {
    let m = "";
    try { m = (await r.json()).error; } catch (_) { /* */ }
    throw new Error(m || tr("err.server", { status: r.status }));
  }
  return r.json();
}
const send = (url, body, method = "POST") => api(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
const store = {
  get(k, d) { try { const v = localStorage.getItem("fono." + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem("fono." + k, JSON.stringify(v)); } catch (_) { /* */ } },
};

function toast(msg, err = false, ms = 3800) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.innerHTML = msg;
  $("#toasts").append(el);
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 350); }, ms);
}

// ------------------------------------------------------------- formatos ---
const NATIVE_CODECS = new Set(["mp3", "flac", "vorbis", "opus", "aac", "pcm"]);
const NATIVE_EXT = new Set(["mp3", "flac", "fla", "ogg", "oga", "opus", "m4a", "m4b", "aac", "adts", "wav", "wave", "webm", "weba"]);
const needsT = (t) => !t.local && !(NATIVE_EXT.has(t.ext) && NATIVE_CODECS.has(t.codec));
const CODEC_NAME = {
  mp3: "mp3", mp2: "mpeg layer ii", flac: "flac", vorbis: "ogg vorbis", opus: "opus", aac: "aac", pcm: "wav",
  alac: tr("codec.alac"), wma: "wma", "wma-lossless": tr("codec.wma_lossless"), ape: "monkey's audio", wavpack: "wavpack",
  tta: "true audio", aiff: "aiff", dsd: "dsd", ac3: "dolby digital", mpc: "musepack", ofr: "optimfrog", tak: "tak",
  speex: "speex", amr: "amr", wav: "wav",
};
const STICK = { pcm: "WAV", vorbis: "OGG", "wma-lossless": "WMA", wavpack: "WV", aiff: "AIFF", mpc: "MPC" };
const khz = (sr) => (sr / 1000).toFixed(sr % 1000 ? 1 : 0);
const kbps = (t) => Math.round((t.bitrate || 0) / 1000);
function fmtShort(t) {
  if (t.local) return (t.ext || "audio").toLowerCase();
  if (t.lossless && t.samplerate) return `${t.codec === "pcm" ? "wav" : CODEC_NAME[t.codec] || t.codec} ${t.bits ? t.bits + "/" : ""}${khz(t.samplerate)}`;
  return `${CODEC_NAME[t.codec] || t.codec} ${kbps(t) ? kbps(t) + "k" : ""}`.trim();
}
function formatLine(t) {
  if (t.local) return tr("fmt.local");
  const name = CODEC_NAME[t.codec] || t.codec;
  const res = t.samplerate ? `${t.bits ? t.bits + " bits / " : ""}${khz(t.samplerate)} khz` : "";
  if (needsT(t)) {
    return tr(t.lossless ? "fmt.conv_lossless" : "fmt.conv", { name });
  }
  if (t.codec === "pcm") return tr("fmt.wav", { res });
  if (t.lossless) return tr("fmt.lossless", { name, res });
  return `${tr("fmt.lossy", { name, kbps: kbps(t) || "?" })} ${t.samplerate ? khz(t.samplerate) + " khz." : ""}`.trim();
}
function sticker(t) {
  const big = t.local ? (t.ext || "local").toUpperCase().slice(0, 4) : (STICK[t.codec] || (t.codec || t.ext || "?").toUpperCase()).slice(0, 4);
  let small = "";
  if (t.lossless && t.samplerate) small = `${t.bits || 16}/${khz(t.samplerate)}`;
  else if (kbps(t)) small = `${kbps(t)} kbps`;
  return `<b>${esc(big)}</b><span>${esc(small)}</span>`;
}

// ------------------------------------------------------------ biblioteca ---
const L = { tracks: [], byId: new Map(), albums: [], albumMap: new Map(), artists: [], artistMap: new Map(),
  folders: new Map(), version: 0, name: "", hasRG: false };
const isVarious = (s) => /^(varios|various|va|varios artistas|various artists)$/i.test((s || "").trim());
const primaryArtist = (s) => (s || "").split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();
const DISC_DIR = /^(cd|disc|disco|disk)[\s._-]*\d+/i;
const baseName = (p) => (p || "").split("/").pop();
const parentDir = (p) => { const i = (p || "").lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };

function buildLibrary(d) {
  L.version = d.version;
  L.name = d.name || tr("default_name");
  const F = d.fields;
  L.tracks = d.tracks.map((a) => {
    const t = {};
    for (let i = 0; i < F.length; i++) t[F[i]] = a[i];
    t.s = norm(`${t.title} ${t.artist} ${t.album} ${t.albumartist} ${t.file} ${t.genre} ${t.folder}`);
    return t;
  });
  L.byId = new Map(L.tracks.map((t) => [t.id, t]));
  L.hasRG = L.tracks.some((t) => t.rgt != null);
  // álbumes: por etiqueta (y artista del álbum, o carpeta); sin etiqueta, la carpeta es el álbum
  const am = new Map();
  const albumDir = (f) => (DISC_DIR.test(baseName(f)) ? parentDir(f) : f);
  const dominant = new Map();
  for (const t of L.tracks) {
    if (!t.album) continue;
    const k = `a:${norm(t.album)}|${albumDir(t.folder)}`;
    const m = dominant.get(t.folder) || new Map();
    m.set(k, (m.get(k) || 0) + 1);
    dominant.set(t.folder, m);
  }
  for (const t of L.tracks) {
    let key;
    if (t.album) key = `a:${norm(t.album)}|${albumDir(t.folder)}`;
    else {
      const m = dominant.get(t.folder);
      key = m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0][0] : `d:${t.folder}`;
    }
    t.akey = key;
    let a = am.get(key);
    if (!a) am.set(key, (a = { key, name: key.startsWith("d:") ? baseName(t.folder) || tr("lib.loose") : "", folder: key.startsWith("d:"), tracks: [], year: 0, added: 0 }));
    if (!a.name && t.album) a.name = t.album;
    a.tracks.push(t);
  }
  for (const a of am.values()) {
    a.tracks.sort((x, y) => (x.disc || 0) - (y.disc || 0) || (x.track || 999) - (y.track || 999) || x.title.localeCompare(y.title, "es"));
    const t0 = a.tracks[0];
    const arts = new Set(a.tracks.map((t) => primaryArtist(t.artist)).filter(Boolean));
    a.artist = t0.albumartist || (arts.size === 1 ? [...arts][0] : arts.size ? tr("lib.various") : "");
    a.year = Math.max(0, ...a.tracks.map((t) => t.year || 0));
    a.added = Math.max(...a.tracks.map((t) => t.added || 0));
    a.duration = a.tracks.reduce((s, t) => s + (t.duration || 0), 0);
    a.cover = a.tracks.find((t) => t.cover) || null;
    a.dir = t0.folder;
    a.discs = new Set(a.tracks.map((t) => t.disc || 0)).size;
    a.s = norm(`${a.name} ${a.artist}`);
  }
  L.albumMap = am;
  L.albums = [...am.values()];
  // artistas
  const ar = new Map();
  for (const t of L.tracks) {
    const names = new Set();
    if (t.albumartist && !isVarious(t.albumartist)) names.add(t.albumartist);
    if (t.artist) names.add(primaryArtist(t.artist));
    for (const n of names) {
      const k = norm(n);
      let a = ar.get(k);
      if (!a) ar.set(k, (a = { key: k, name: n, tracks: [], albums: new Set() }));
      a.tracks.push(t);
      a.albums.add(t.akey);
    }
  }
  for (const a of ar.values()) {
    a.duration = a.tracks.reduce((s, t) => s + (t.duration || 0), 0);
    a.albumList = [...a.albums].map((k) => L.albumMap.get(k)).filter((x) => x && !x.folder)
      .sort((x, y) => (y.year || 0) - (x.year || 0));
  }
  L.artistMap = ar;
  L.artists = [...ar.values()].sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));
  // carpetas
  const fm = new Map();
  const node = (p) => {
    let n = fm.get(p);
    if (!n) {
      fm.set(p, (n = { path: p, name: p ? baseName(p) : tr("music"), subs: new Set(), tracks: [], count: 0, dur: 0, cover: null }));
      if (p) node(parentDir(p)).subs.add(p);
    }
    return n;
  };
  node("");
  for (const t of L.tracks) {
    node(t.folder).tracks.push(t);
    let p = t.folder;
    for (;;) {
      const n = node(p);
      n.count++; n.dur += t.duration || 0;
      if (!n.cover && t.cover) n.cover = t;
      if (!p) break;
      p = parentDir(p);
    }
  }
  for (const n of fm.values()) n.tracks.sort((a, b) => (a.disc || 0) - (b.disc || 0) || (a.track || 999) - (b.track || 999) || a.file.localeCompare(b.file, "es"));
  L.folders = fm;
}

const coverURL = (t, s = 320) => (t && t.cover ? `api/cover/${t.id}?s=${s}&v=${t.cover}` : "");
function coverHTML(t, label, sub, folder = false, size = 320) {
  if (t && t.cover) return `<img loading="lazy" decoding="async" src="${coverURL(t, size)}" alt="">`;
  return `<div class="noart${folder ? " folder" : ""}"><b>${esc(label)}</b><span>${esc(sub || "")}</span></div>`;
}
// Portada en miniatura para las listas. Sin portada: un cuadrito con la inicial del álbum
// (o de la carpeta) en un tono de la edición, siempre el mismo para el mismo álbum.
function miniCover(t) {
  if (t.cover) return `<img loading="lazy" decoding="async" src="${coverURL(t, 96)}" alt="">`;
  const name = t.album || baseName(t.folder) || t.title || "?";
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const ini = (name.match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase();
  return `<span class="tile" style="--mix:${18 + (h % 5) * 11}%">${esc(ini)}</span>`;
}
// Portada de una playlist: mosaico de 2×2 con sus primeros cuatro álbumes distintos
// (con menos, la portada del primero; sin portadas, su nombre en tipografía).
function plCovers(tracks, max = 4) {
  const out = [], seen = new Set();
  for (const t of tracks) if (t.cover && !seen.has(t.akey)) { seen.add(t.akey); out.push(t); if (out.length >= max) break; }
  return out;
}
function collageHTML(tracks, name, size = 320) {
  const cv = plCovers(tracks);
  if (cv.length >= 4) return `<div class="collage">${cv.map((t) => `<img loading="lazy" decoding="async" src="${coverURL(t, size)}" alt="">`).join("")}</div>`;
  if (cv.length) return coverHTML(cv[0], name, "", false, size);
  return `<div class="noart"><b>${esc(name)}</b><span>playlist</span></div>`;
}
function libDuration() { return L.tracks.reduce((s, t) => s + (t.duration || 0), 0); }

// --------------------------------------------------------------- ajustes ---
let S = { edition: "auto", visual: "halo", intensity: 1, quality: "auto", rg: "track", bg_mode: "figura", bg_opacity: 1, bg_side: "derecha", lyrics: true };
let FONDO = { custom: false };
let PLAYLISTS = [];
async function saveSettings(patch) {
  Object.assign(S, patch);
  try { S = await send("api/settings", patch, "PUT"); } catch (e) { toast(tr("toast.settings_fail", { msg: esc(e.message) }), true); }
}

// -------------------------------------------------------------- ediciones ---
const hexRGB = (h) => { h = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
const EDS = {
  "auto": { name: tr("ed.auto"), desc: tr("ed.auto_desc") },
  "auto-noche": { name: tr("ed.auto-noche"), desc: tr("ed.auto-noche_desc") },
  papel: { name: tr("ed.papel"), field: "#f1e9d8", ink: "#1c1813", v1: "#6d5fd0", v2: "#e07a2c", dark: 0 },
  cobalto: { name: tr("ed.cobalto"), field: "#1c46b5", ink: "#f4f7ff", v1: "#bfe6ff", v2: "#ff7a6e", dark: 1 },
  rosa: { name: tr("ed.rosa"), field: "#d55b77", ink: "#fff7f4", v1: "#fff3f5", v2: "#7af5c1", dark: 1 },
  lila: { name: tr("ed.lila"), field: "#dcd6f2", ink: "#1d1838", v1: "#6c58ea", v2: "#f07f97", dark: 0 },
  limon: { name: tr("ed.limon"), field: "#f3e6a1", ink: "#2b1442", v1: "#5c1f96", v2: "#e5579a", dark: 0 },
  cielo: { name: tr("ed.cielo"), field: "#3cb0de", ink: "#ffffff", v1: "#ffffff", v2: "#ffe27a", dark: 1 },
  acero: { name: tr("ed.acero"), field: "#c8d2e3", ink: "#15213f", v1: "#2f4fd0", v2: "#8f55c9", dark: 0 },
  medianoche: { name: tr("ed.medianoche"), field: "#0f1218", ink: "#ece6d9", v1: "#9fb6ff", v2: "#ff9a6a", dark: 1 },
};
const AUTO_VARS = ["--field", "--field2", "--ink", "--accent", "--accent2", "--paper", "--paper-ink", "--paper-accent", "--on-accent"];
let autoPal = null;
const hsl = (h, s, l) => `hsl(${Math.round(h)} ${Math.round(clamp(s, 0, 1) * 100)}% ${Math.round(clamp(l, 0, 1) * 100)}%)`;
function hslRGB(h, s, l) {
  s = clamp(s, 0, 1); l = clamp(l, 0, 1);
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
// Colores de una portada: el tono más vivo manda; el segundo, si es distinto, acompaña.
function paletteFromImage(img) {
  const c = document.createElement("canvas");
  c.width = c.height = 40;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(img, 0, 0, 40, 40);
  let d;
  try { d = x.getImageData(0, 0, 40, 40).data; } catch (_) { return null; }
  const bins = new Float32Array(36), sat = new Float32Array(36);
  let vivid = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, ch = mx - mn;
    if (ch < 0.04) continue;
    const s = ch / (1 - Math.abs(2 * l - 1) + 1e-6);
    let h = mx === r ? ((g - b) / ch) % 6 : mx === g ? (b - r) / ch + 2 : (r - g) / ch + 4;
    h = (h * 60 + 360) % 360;
    const w = Math.pow(s * (1 - Math.abs(l - 0.5) * 1.6), 1.6);
    const k = Math.floor(h / 10) % 36;
    bins[k] += w; sat[k] += s * w; vivid += w;
  }
  const sm = bins.map((_, i) => bins[(i + 35) % 36] * 0.5 + bins[i] + bins[(i + 1) % 36] * 0.5);
  let i1 = 0;
  for (let i = 1; i < 36; i++) if (sm[i] > sm[i1]) i1 = i;
  let i2 = -1;
  for (let i = 0; i < 36; i++) {
    const dd = Math.min(Math.abs(i - i1), 36 - Math.abs(i - i1));
    if (dd >= 5 && sm[i] > sm[i1] * 0.22 && (i2 < 0 || sm[i] > sm[i2])) i2 = i;
  }
  const h1 = i1 * 10 + 5, h2 = i2 >= 0 ? i2 * 10 + 5 : (h1 + 38) % 360;
  const sf = clamp((vivid / 1600) * 3.2, 0.12, 1);
  return { h1, h2, sf };
}
const lum = (c) => { const f = (v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// busca la luminosidad más cercana a 'l' que dé contraste suficiente contra el fondo
function legibleL(h, s, l, fieldRGB, min, night) {
  for (let i = 0; i < 40; i++) {
    if (contrast(hslRGB(h, s, l), fieldRGB) >= min) return l;
    l += night ? 0.015 : -0.015;
  }
  return l;
}
function autoVars(p, night) {
  const { h1, h2, sf } = p;
  const fieldL = night ? hslRGB(h1, 0.45 * sf, 0.1) : hslRGB(h1, 0.4 * sf, 0.885);
  const aL = legibleL(h1, 0.75 * sf + 0.1, night ? 0.66 : 0.45, fieldL, 3.6, night);
  const a2L = legibleL(h2, 0.7 * sf + 0.1, night ? 0.64 : 0.52, fieldL, 2.6, night);
  // texto encima del acento (el botón de aleatorio): blanco o tinta, el que contraste más
  const acc = hslRGB(h1, (night ? 0.8 : 0.75) * sf + 0.1, aL);
  const onAccent = contrast(acc, [1, 1, 1]) >= contrast(acc, [0.06, 0.06, 0.09]) ? "#ffffff" : "#101218";
  if (!night) return {
    vars: { "--field": hsl(h1, 0.4 * sf, 0.885), "--field2": hsl(h1, 0.5 * sf, 0.935), "--ink": hsl(h1, 0.5 * sf, 0.12),
      "--accent": hsl(h1, 0.75 * sf + 0.1, aL), "--accent2": hsl(h2, 0.7 * sf + 0.1, a2L), "--paper": hsl(h1, 0.4 * sf, 0.975),
      "--paper-ink": hsl(h1, 0.5 * sf, 0.12), "--paper-accent": hsl(h1, 0.75 * sf + 0.1, aL), "--on-accent": onAccent },
    vis: { field: hslRGB(h1, 0.4 * sf, 0.885), ink: hslRGB(h1, 0.5 * sf, 0.12), c1: hslRGB(h1, 0.8 * sf + 0.1, 0.42), c2: hslRGB(h2, 0.75 * sf + 0.1, 0.5), dark: 0 },
  };
  return {
    vars: { "--field": hsl(h1, 0.45 * sf, 0.1), "--field2": hsl(h1, 0.5 * sf, 0.15), "--ink": hsl(h1, 0.25 * sf, 0.93),
      "--accent": hsl(h1, 0.8 * sf + 0.1, aL), "--accent2": hsl(h2, 0.8 * sf + 0.1, a2L), "--paper": hsl(h1, 0.35 * sf, 0.075),
      "--paper-ink": hsl(h1, 0.2 * sf, 0.92), "--paper-accent": hsl(h1, 0.8 * sf + 0.1, aL), "--on-accent": onAccent },
    vis: { field: hslRGB(h1, 0.45 * sf, 0.1), ink: hslRGB(h1, 0.25 * sf, 0.93), c1: hslRGB(h1, 0.85 * sf + 0.1, 0.66), c2: hslRGB(h2, 0.8 * sf + 0.1, 0.62), dark: 1 },
  };
}
function applyEdition() {
  const ed = S.edition, root = document.documentElement;
  const auto = ed === "auto" || ed === "auto-noche";
  const night = ed === "auto-noche";
  let vis;
  if (auto && autoPal) {
    const v = autoVars(autoPal, night);
    root.dataset.ed = night ? "medianoche" : "papel";
    for (const [k, val] of Object.entries(v.vars)) root.style.setProperty(k, val);
    vis = v.vis;
  } else {
    for (const k of AUTO_VARS) root.style.removeProperty(k);
    const key = auto ? (night ? "medianoche" : "papel") : ed;
    const e = EDS[key] || EDS.papel;
    root.dataset.ed = key;
    vis = { field: hexRGB(e.field), ink: hexRGB(e.ink), c1: hexRGB(e.v1), c2: hexRGB(e.v2), dark: e.dark };
  }
  root.classList.toggle("dark", !!vis.dark);
  Vis.setPalette(vis);
  let meta = $('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement("meta"); meta.name = "theme-color"; document.head.append(meta); }
  requestAnimationFrame(() => { meta.content = getComputedStyle(root).getPropertyValue("--field").trim(); });
}
function updateAutoFromCover(t) {
  if (!S.edition.startsWith("auto")) return;
  if (!t || !t.cover) { autoPal = null; applyEdition(); return; }
  const img = new Image();
  img.onload = () => { autoPal = paletteFromImage(img); applyEdition(); };
  img.onerror = () => { autoPal = null; applyEdition(); };
  img.src = coverURL(t, 96);
}

// ---------------------------------------------------------- lista de pistas ---
const ROW_H = 50;
let TLS = [];   // listas de pistas de la vista actual
class TrackList {
  constructor(items, opt = {}) {
    this.items = items;
    this.opt = opt;
    this.id = TLS.length;
    this.virtual = items.length > 160 && !opt.discs;
    // portada chiquita en lugar del número, salvo en la página del álbum (ahí todas
    // comparten portada y el número de pista sí dice algo)
    this.art = opt.num !== "track";
    TLS.push(this);
  }
  html() {
    const o = this.opt;
    const head = o.noHead ? "" : `<div class="tl-head"><span></span><span>${tr("tl.title")}</span>${o.album === false ? "" : `<span class="c-alb">${tr("tl.album")}</span>`}<span class="c-dur">${tr("tl.dur")}</span><span></span></div>`;
    let body;
    if (this.virtual) body = `<div class="tl-body virtual" style="height:${this.items.length * ROW_H}px"></div>`;
    else {
      let lastDisc = null;
      body = `<div class="tl-body">${this.items.map((t, i) => {
        let h = "";
        if (o.discs && t.disc !== lastDisc) { lastDisc = t.disc; h = `<div class="disc-h">${tr("tl.disc", { n: t.disc || 1 })}</div>`; }
        return h + this.row(t, i);
      }).join("")}</div>`;
    }
    return `<div class="tl${o.album === false ? " no-album" : ""}${this.art ? " art" : ""}" data-tl="${this.id}">${head}${body}</div>`;
  }
  row(t, i) {
    const o = this.opt;
    const cur = P.cur && P.cur.id === t.id;
    const n = o.num === "track" ? (t.track || "·") : i + 1;
    const top = this.virtual ? ` style="top:${i * ROW_H}px"` : "";
    const art = o.artist === false ? "" : esc(t.artist || tr("no_artist"));
    const sub = [art, o.showFolder ? esc(t.folder) : ""].filter(Boolean).join(" · ");
    const lead = this.art ? `<span class="mini-cov">${miniCover(t)}</span>`
      : o.reorder ? `<span class="n c-grip">${icon("grip")}</span>` : `<span class="n">${n}</span>`;
    return `<div class="tr${cur ? " cur" : ""}" data-i="${i}" data-id="${t.id}"${top}${o.reorder ? ' draggable="true"' : ""}>`
      + `<span class="c-n${this.art ? " art" : ""}">${lead}<span class="eq"><span></span><span></span><span></span></span><span class="pl">${icon("play")}</span></span>`
      + `<span class="c-t"><b>${esc(t.title)}${t.fav ? icon("heart-on", "heart") : ""}</b><span>${sub || "&nbsp;"}${o.fmt ? `<i class="fmt">${esc(fmtShort(t))}</i>` : ""}</span></span>`
      + (o.album === false ? "" : `<span class="c-alb">${esc(t.album || (t.folder ? baseName(t.folder) : ""))}</span>`)
      + `<span class="c-dur">${t.duration ? fmtTime(t.duration) : ""}</span>`
      + `<button class="ib c-more" data-act="more" title="${tr("more")}">${icon("more")}</button></div>`;
  }
  mount(root) {
    this.el = $(`[data-tl="${this.id}"]`, root);
    this.body = this.el ? $(".tl-body", this.el) : null;
    if (this.virtual) { this.paint(true); }
  }
  paint(force) {
    if (!this.virtual || !this.body) return;
    const lib = $("#lib");
    const top = this.body.getBoundingClientRect().top - lib.getBoundingClientRect().top;
    const start = clamp(Math.floor(-top / ROW_H) - 10, 0, this.items.length);
    const end = clamp(start + Math.ceil(lib.clientHeight / ROW_H) + 22, 0, this.items.length);
    if (!force && start === this.s0 && end === this.e0) return;
    this.s0 = start; this.e0 = end;
    let h = "";
    for (let i = start; i < end; i++) h += this.row(this.items[i], i);
    this.body.innerHTML = h;
  }
}
function markCurrent() {
  $$(".tr.cur").forEach((r) => r.classList.remove("cur"));
  if (P.cur) $$(`.tr[data-id="${CSS.escape(P.cur.id)}"]`).forEach((r) => r.classList.add("cur"));
}

// ------------------------------------------------------------------ vistas ---
const VIEW = { name: "", arg: "", scroll: {} };
const SORTS = {
  canciones: {
    artista: [tr("sort.artist"), (a, b) => (a.albumartist || a.artist || "\uffff").localeCompare(b.albumartist || b.artist || "\uffff", "es", { sensitivity: "base" }) || (a.album || "\uffff").localeCompare(b.album || "\uffff", "es") || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0)],
    titulo: [tr("sort.title"), (a, b) => a.title.localeCompare(b.title, "es", { sensitivity: "base" })],
    album: [tr("sort.album"), (a, b) => (a.album || "~").localeCompare(b.album || "~", "es", { sensitivity: "base" }) || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0)],
    recientes: [tr("sort.recent_songs"), (a, b) => b.added - a.added || a.title.localeCompare(b.title, "es")],
    duracion: [tr("sort.length"), (a, b) => b.duration - a.duration],
  },
  albumes: {
    artista: [tr("sort.artist"), (a, b) => (a.artist || "~").localeCompare(b.artist || "~", "es", { sensitivity: "base" }) || (a.year || 0) - (b.year || 0)],
    anio: [tr("sort.year"), (a, b) => (b.year || 0) - (a.year || 0) || a.name.localeCompare(b.name, "es")],
    titulo: [tr("sort.title"), (a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" })],
    recientes: [tr("sort.recent_albums"), (a, b) => b.added - a.added],
  },
};
const SMART = {
  fav: { name: tr("smart.fav"), k: "♥", desc: tr("smart.fav_desc"), get: () => L.tracks.filter((t) => t.fav).sort((a, b) => a.title.localeCompare(b.title, "es")) },
  top: { name: tr("smart.top"), k: "↑", desc: tr("smart.top_desc"), get: () => L.tracks.filter((t) => t.plays > 0).sort((a, b) => b.plays - a.plays || b.last - a.last).slice(0, 100) },
  nuevas: { name: tr("smart.new"), k: "+", desc: tr("smart.new_desc"), get: () => [...L.tracks].sort((a, b) => b.added - a.added).slice(0, 100) },
  nunca: { name: tr("smart.never"), k: "○", desc: tr("smart.never_desc"), get: () => L.tracks.filter((t) => !t.plays).sort((a, b) => b.added - a.added) },
};

function header({ kicker = "", title = "", tag = "", specs = [], chips = "", back = false, shot = null, long = false, sup = "" }) {
  return `<div class="vh${shot ? " with-shot" : ""}">`
    + `<div class="vh-top">${back ? `<button class="ib vh-back" data-act="back" title="${tr("back")}">${icon("back")}</button>` : ""}<span class="kicker">${kicker}</span></div>`
    + `<h1 class="vh-title${long || title.length > 28 ? " long" : ""}">${esc(title)}${sup ? `<sup>${sup}</sup>` : ""}</h1>`
    + (tag ? `<p class="vh-tag">${tag}</p>` : "")
    + (specs.length ? `<ul class="vh-specs">${specs.map((s) => `<li>${s}</li>`).join("")}</ul>` : "")
    + (chips ? `<div class="chips">${chips}</div>` : "")
    + (shot ? `<div class="vh-shot">${shot}</div>` : "")
    + `</div>`;
}
const chip = (label, act, extra = "", on = false) => `<button class="chip${on ? " on" : ""}" data-act="${act}" ${extra}><i></i>${label}</button>`;
// El aleatorio resalta en todas las vistas: color de acento, ícono y, si no suena nada, un pulso suave.
const hotChip = (label, act) => `<button class="chip hot" data-act="${act}">${icon("shuffle")}${label}</button>`;
function scanNote() {
  const st = STATUS;
  if (!st.scanning) return "";
  const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
  return `<div class="scanbar"><span>${st.total ? tr("scan.tags", { done: num(st.done), total: num(st.total) }) : tr("scan.looking")}</span><span class="track"><span style="width:${pct}%"></span></span></div>`;
}
function emptyLib() {
  const st = STATUS;
  const pick = (l) => `<div class="chips" style="margin-top:14px"><button class="chip solid" data-act="pick-folder"><i></i>${l}</button></div>`;
  if (!st.chosen) return `<div class="empty">${tr("empty.no_folder")}${pick(tr("empty.choose"))}</div>`;
  if (!st.ok) return `<div class="empty">${tr("empty.missing", { lib: esc(st.library) })}${pick(tr("empty.choose_other"))}</div>`;
  if (st.scanning) return `<div class="empty">${tr("empty.reading", { lib: esc(st.library) })}</div>`;
  return `<div class="empty">${tr("empty.none", { lib: esc(st.library) })}${pick(tr("empty.choose_other"))}</div>`;
}

function albumCard(a) {
  const sub = a.folder ? tr("card.folder") : [a.artist, a.year || ""].filter(Boolean).join(" · ");
  const fmt = a.tracks[0] ? fmtShort(a.tracks[0]) : "";
  return `<div class="ac" data-alb="${esc(a.key)}"><div class="ac-cover">${coverHTML(a.cover, a.name, a.folder ? tr("card.folder") : fmt, a.folder)}`
    + `<button class="ac-play" data-act="play-album" title="${tr("play")}">${icon("play")}</button></div>`
    + `<div class="ac-name">${esc(a.name)}</div><div class="ac-sub">${esc(sub)}</div></div>`;
}
function miniStack(tracksWithCover, label, folder = false) {
  const list = tracksWithCover.slice(0, 3);
  if (!list.length) return `<div class="mini icon"><div>${icon(folder ? "folder" : "disc")}</div></div>`;
  return `<div class="mini">${list.map((t) => `<div>${coverHTML(t, label, "", folder, 96)}</div>`).join("")}</div>`;
}

const RENDER = {
  albumes() {
    const sort = store.get("sort.albumes", "artista");
    const list = [...L.albums].sort(SORTS.albumes[sort]?.[1] || SORTS.albumes.artista[1]);
    const chips = hotChip(tr("albums.shuffle"), "shuffle-all")
      + Object.entries(SORTS.albumes).map(([k, v]) => chip(v[0], "sort", `data-k="albumes" data-v="${k}"`, k === sort)).join("");
    return header({ kicker: `${tr("lib.library")} · ${plural(L.albums.filter((a) => !a.folder).length, "n.albums")}`, title: tr("albums.title"),
      tag: tr("albums.tag"), chips })
      + scanNote() + (list.length ? `<div class="grid">${list.map(albumCard).join("")}</div>` : emptyLib());
  },
  canciones() {
    const sort = store.get("sort.canciones", "artista");
    const list = [...L.tracks].sort(SORTS.canciones[sort]?.[1] || SORTS.canciones.artista[1]);
    const tl = new TrackList(list, { fmt: true });
    const chips = hotChip(tr("shuffle"), "shuffle-list")
      + Object.entries(SORTS.canciones).map(([k, v]) => chip(v[0], "sort", `data-k="canciones" data-v="${k}"`, k === sort)).join("");
    VIEW.list = list;
    return header({ kicker: `${tr("lib.library")} · ${plural(L.tracks.length, "n.songs")} · ${fmtLong(libDuration())}`, title: tr("songs.title"),
      tag: tr("songs.tag"), chips }) + scanNote() + (list.length ? tl.html() : emptyLib());
  },
  album(key) {
    const a = L.albumMap.get(key);
    if (!a) return notFound(tr("album.gone"));
    VIEW.list = a.tracks;
    const t0 = a.tracks[0];
    const tl = new TrackList(a.tracks, { album: false, num: "track", discs: a.discs > 1, fmt: false, artist: a.tracks.some((t) => t.artist !== a.artist) });
    const art = a.artist && !a.folder ? `<a href="#/artista/${encodeURIComponent(norm(isVarious(a.artist) ? primaryArtist(t0.artist) : a.artist))}">${esc(a.artist)}</a>` : "";
    const specs = [
      tr("album.spec", { tracks: plural(a.tracks.length, "n.tracks"), dur: fmtLong(a.duration) }),
      formatLine(t0),
      a.folder ? "" : `<a href="#/carpeta/${encodeURIComponent(a.dir)}">${tr("album.folder", { dir: esc(a.dir || tr("album.root")) })}</a>`,
    ].filter(Boolean);
    const chips = `<button class="chip solid" data-act="play-view"><i></i>${tr("play")}</button>` + hotChip(tr("shuffle"), "shuffle-list")
      + chip(tr("to_queue"), "queue-view") + chip(tr("to_playlist"), "list-view");
    return header({ kicker: `${a.folder ? tr("card.folder") : tr("album.kicker")}${a.year ? " · " + a.year : ""}`, title: a.name, tag: art || (a.folder ? esc(a.dir) : ""),
      specs, chips, back: true, shot: coverHTML(a.cover, a.name, fmtShort(t0), a.folder, 640) }) + tl.html();
  },
  artistas() {
    if (!L.artists.length) return header({ kicker: tr("lib.library"), title: tr("artists.title") }) + emptyLib();
    let h = "", letter = "";
    for (const a of L.artists) {
      const l = norm(a.name[0] || "#").toUpperCase().replace(/[^A-Z]/, "#");
      if (l !== letter) { letter = l; h += `<div class="letter">${l}</div>`; }
      const covers = a.albumList.map((x) => x.cover).filter(Boolean);
      if (!covers.length) { const c = a.tracks.find((t) => t.cover); if (c) covers.push(c); }
      h += `<div class="row" data-go="#/artista/${encodeURIComponent(a.key)}">${miniStack(covers, a.name)}`
        + `<div class="row-t"><b>${esc(a.name)}</b><span>${a.albumList.length ? plural(a.albumList.length, "n.albums") + " · " : ""}${plural(a.tracks.length, "n.songs")}</span></div>`
        + `<span class="num">${fmtTime(a.duration)}</span></div>`;
    }
    return header({ kicker: `${tr("lib.library")} · ${plural(L.artists.length, "n.artists")}`, title: tr("artists.title"), tag: tr("artists.tag") })
      + `<div class="rows">${h}</div>`;
  },
  artista(key) {
    const a = L.artistMap.get(key);
    if (!a) return notFound(tr("artist.gone"));
    const list = [...a.tracks].sort(SORTS.canciones.album[1]);
    VIEW.list = list;
    const tl = new TrackList(list, { fmt: false });
    const chips = `<button class="chip solid" data-act="play-view"><i></i>${tr("artist.play_all")}</button>` + hotChip(tr("shuffle"), "shuffle-list") + chip(tr("to_queue"), "queue-view");
    return header({ kicker: tr("artist.kicker"), title: a.name, tag: tr(a.albumList.length ? "artist.tag_albums" : "artist.tag", { songs: plural(a.tracks.length, "n.songs"), albums: plural(a.albumList.length, "n.albums"), dur: fmtLong(a.duration) }), chips, back: true })
      + (a.albumList.length ? `<h2 class="sec-title">${tr("albums.title")}<small>${a.albumList.length}</small></h2><div class="grid">${a.albumList.map(albumCard).join("")}</div>` : "")
      + `<h2 class="sec-title">${tr("songs.title")}<small>${list.length}</small></h2>` + tl.html();
  },
  carpetas(path = "") {
    const n = L.folders.get(path);
    if (!n) return notFound(tr("folders.gone"));
    const crumbs = [`<a href="#/carpetas">${tr("music")}</a>`];
    if (path) {
      let acc = "";
      for (const part of path.split("/")) { acc = acc ? `${acc}/${part}` : part; crumbs.push(`<i>/</i><a href="#/carpeta/${encodeURIComponent(acc)}">${esc(part)}</a>`); }
    }
    const subs = [...n.subs].map((p) => L.folders.get(p)).sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" }));
    const rows = subs.map((s) => {
      const covers = [];
      const seen = new Set();
      const walk = (x) => { for (const t of x.tracks) if (t.cover && !seen.has(t.akey)) { seen.add(t.akey); covers.push(t); if (covers.length >= 3) return; } for (const p of x.subs) { if (covers.length >= 3) return; walk(L.folders.get(p)); } };
      walk(s);
      return `<div class="row" data-go="#/carpeta/${encodeURIComponent(s.path)}">${miniStack(covers, s.name, true)}<div class="row-t"><b>${esc(s.name)}</b><span>${plural(s.count, "n.songs")}${s.subs.size ? ` · ${plural(s.subs.size, "n.folders")}` : ""}</span></div><span class="num">${fmtTime(s.dur)}</span></div>`;
    }).join("");
    VIEW.list = n.tracks;
    VIEW.folder = path;
    const tl = n.tracks.length ? new TrackList(n.tracks, { album: true, num: "index", fmt: true }) : null;
    const chips = n.count ? `<button class="chip solid" data-act="play-folder"><i></i>${tr("folders.play")}</button>` + hotChip(tr("shuffle"), "shuffle-folder") + chip(tr("to_queue"), "queue-folder") : "";
    return header({ kicker: `<span class="crumbs">${crumbs.join("")}</span>`, title: path ? n.name : tr("folders.title"),
      tag: n.count ? tr("folders.tag", { songs: plural(n.count, "n.songs") }) : "", chips, back: !!path })
      + scanNote() + (rows ? `<div class="rows">${rows}</div>` : "")
      + (tl ? `${rows ? `<h2 class="sec-title">${tr("folders.here")}<small>${n.tracks.length}</small></h2>` : ""}${tl.html()}` : "")
      + (!n.count ? emptyLib() : "");
  },
  carpeta(path) { return RENDER.carpetas(path); },
  listas() {
    const smart = Object.entries(SMART).map(([k, sm]) => {
      const n = sm.get().length;
      return `<div class="pl-card" data-go="#/lista/${k}"><span class="k">${sm.k}</span><b>${sm.name}</b><span>${plural(n, "n.songs")}</span></div>`;
    }).join("");
    const cards = PLAYLISTS.map((p) => {
      const ts = p.items.map((id) => L.byId.get(id)).filter(Boolean);
      const dur = ts.reduce((a, t) => a + (t.duration || 0), 0);
      return `<div class="ac" data-pl="${p.id}"><div class="ac-cover">${collageHTML(ts, p.name)}`
        + (ts.length ? `<button class="ac-play" data-act="play-pl" title="${tr("play")}">${icon("play")}</button>` : "")
        + `</div><div class="ac-name">${esc(p.name)}</div><div class="ac-sub">${ts.length ? `${plural(ts.length, "n.songs")} · ${fmtLong(dur)}` : tr("pls.empty_card")}</div></div>`;
    }).join("");
    const nueva = `<div class="ac ac-new" data-act="new-list"><div class="ac-cover"><div class="new-pl">${icon("plus")}<b>${tr("pls.new_big")}</b><span>playlist</span></div></div>`
      + `<div class="ac-name">${tr("pls.new")}</div><div class="ac-sub">${tr("pls.new_sub")}</div></div>`;
    return header({ kicker: tr("pls.kicker", { yours: plural(PLAYLISTS.length, "n.yours") }), title: tr("pls.title"), tag: tr("pls.tag"),
      chips: `<button class="chip solid" data-act="new-list">${icon("plus")}${tr("pls.new")}</button>` })
      + `<h2 class="sec-title">${tr("pls.yours")}<small>${PLAYLISTS.length}</small></h2><div class="grid">${nueva}${cards}</div>`
      + `<h2 class="sec-title">${tr("pls.smart")}<small>${Object.keys(SMART).length}</small></h2><div class="pl-smart">${smart}</div>`;
  },
  lista(id) {
    const smart = SMART[id];
    let list, name, chips, tag, user = null;
    if (smart) {
      list = smart.get(); name = smart.name; tag = smart.desc;
      chips = `<button class="chip solid" data-act="play-view"><i></i>${tr("play")}</button>` + hotChip(tr("shuffle"), "shuffle-list") + chip(tr("pl.save_as"), "list-copy");
    } else {
      user = PLAYLISTS.find((p) => String(p.id) === String(id));
      if (!user) return notFound(tr("pl.gone"));
      list = user.items.map((x) => L.byId.get(x)).filter(Boolean);
      name = user.name;
      const missing = user.items.length - list.length;
      tag = missing ? tn("pl.missing", missing) : "";
      const open = PLADD.pid === user.id;
      chips = (list.length ? `<button class="chip solid" data-act="play-view"><i></i>${tr("play")}</button>` + hotChip(tr("shuffle"), "shuffle-list") : "")
        + `<button class="chip${open ? " on" : ""}" data-act="pl-add-toggle">${icon("plus")}${tr("pl.add_songs")}</button>`
        + chip(tr("pl.rename"), "list-rename") + `<a class="chip" href="api/playlists/${user.id}.m3u" download><i></i>${tr("pl.export")}</a>` + chip(tr("pl.delete"), "list-delete");
    }
    VIEW.list = list;
    VIEW.playlist = user;
    const tl = new TrackList(list, { fmt: false, reorder: !!user && list.length <= 160, num: "index" });
    const empty = user
      ? `<div class="empty">${tr("pl.empty_user")}</div>`
      : `<div class="empty">${tr("pl.empty_smart")}</div>`;
    return header({ kicker: `${user ? tr("pl.kicker_user") : tr("pl.kicker_smart")} · ${plural(list.length, "n.songs")} · ${fmtLong(list.reduce((a, t) => a + t.duration, 0))}`,
      title: name, tag, chips, back: true, shot: collageHTML(list, name, 320) })
      + (user && PLADD.pid === user.id ? addPanelHTML(user) : "")
      + (list.length ? tl.html() : empty);
  },
  buscar(q) {
    const terms = norm(q).split(/\s+/).filter(Boolean);
    if (!terms.length) return RENDER.albumes();
    const match = (s) => terms.every((w) => s.includes(w));
    const songs = L.tracks.filter((t) => match(t.s)).sort((a, b) => {
      const na = norm(a.title).startsWith(terms[0]) ? 0 : 1, nb = norm(b.title).startsWith(terms[0]) ? 0 : 1;
      return na - nb || a.title.localeCompare(b.title, "es");
    });
    const albums = L.albums.filter((a) => match(a.s)).slice(0, 12);
    const artists = L.artists.filter((a) => match(norm(a.name))).slice(0, 8);
    VIEW.list = songs;
    const tl = new TrackList(songs, { fmt: true });
    return header({ kicker: tr("search.kicker", { songs: plural(songs.length, "n.songs") }), title: `“${q}”`, long: q.length > 14,
      chips: songs.length ? `<button class="chip solid" data-act="play-view"><i></i>${tr("search.play")}</button>` + hotChip(tr("shuffle"), "shuffle-list") : "" })
      + (artists.length ? `<h2 class="sec-title">${tr("artists.title")}<small>${artists.length}</small></h2><div class="rows">${artists.map((a) => `<div class="row" data-go="#/artista/${encodeURIComponent(a.key)}">${miniStack(a.albumList.map((x) => x.cover).filter(Boolean), a.name)}<div class="row-t"><b>${esc(a.name)}</b><span>${plural(a.tracks.length, "n.songs")}</span></div><span></span></div>`).join("")}</div>` : "")
      + (albums.length ? `<h2 class="sec-title">${tr("albums.title")}<small>${albums.length}</small></h2><div class="grid">${albums.map(albumCard).join("")}</div>` : "")
      + (songs.length ? `<h2 class="sec-title">${tr("songs.title")}<small>${songs.length}</small></h2>${tl.html()}` : `<div class="empty">${tr("search.none", { q: esc(q) })}</div>`);
  },
};
function notFound(msg) { return header({ kicker: tr("notfound.kicker"), title: tr("notfound.title"), tag: msg, back: true }); }

function parseHash() {
  const h = location.hash.replace(/^#\/?/, "");
  const i = h.indexOf("/");
  const name = (i < 0 ? h : h.slice(0, i)) || "albumes";
  let arg = i < 0 ? "" : h.slice(i + 1);
  try { arg = decodeURIComponent(arg); } catch (_) { /* */ }
  return { name: RENDER[name] ? name : "albumes", arg };
}
function render(keepScroll = false) {
  const { name, arg } = parseHash();
  const lib = $("#lib");
  const key = `${name}/${arg}`;
  if (!keepScroll) VIEW.scroll[`${VIEW.name}/${VIEW.arg}`] = lib.scrollTop;
  const prevScroll = keepScroll ? lib.scrollTop : VIEW.scroll[key] || 0;
  VIEW.name = name; VIEW.arg = arg; VIEW.list = null; VIEW.playlist = null;
  TLS = [];
  const v = $("#view");
  v.innerHTML = RENDER[name](arg);
  if (!keepScroll) { v.style.animation = "none"; void v.offsetWidth; v.style.animation = ""; }
  TLS.forEach((t) => t.mount(v));
  lib.scrollTop = prevScroll;
  TLS.forEach((t) => t.paint(true));
  const root = { album: "albumes", artista: "artistas", carpeta: "carpetas", lista: "listas", buscar: "" }[name] ?? name;
  $$("#nav .chip").forEach((c) => c.classList.toggle("on", c.dataset.nav === root));
  if (name !== "buscar" && document.activeElement !== $("#q")) $("#q").value = "";
}
window.addEventListener("hashchange", () => render());
$("#lib").addEventListener("scroll", () => TLS.forEach((t) => t.paint()), { passive: true });
window.addEventListener("resize", debounce(() => TLS.forEach((t) => t.paint(true)), 100));

// ---------------------------------------------------------- reproductor ---
const audio = $("#audio");
const P = { queue: [], orig: null, idx: -1, shuffle: false, repeat: "off", cur: null, ctx: null, rg: null, vol: null, analyser: null,
  tried: false, counted: false, listened: 0, lastT: 0, errors: 0, locals: new Map(), lyrics: null, lyrIdx: -1, volume: 0.9, muted: false };
const trackOf = (id) => (String(id).startsWith("local:") ? P.locals.get(id) : L.byId.get(id));

function ensureGraph() {
  if (P.ctx) { if (P.ctx.state === "suspended") P.ctx.resume(); return; }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    P.ctx = new Ctx({ latencyHint: "playback" });
    const src = P.ctx.createMediaElementSource(audio);
    P.rg = P.ctx.createGain();
    P.analyser = P.ctx.createAnalyser();
    P.analyser.fftSize = 4096;
    P.analyser.smoothingTimeConstant = 0.5;
    P.analyser.minDecibels = -110;
    P.analyser.maxDecibels = -10;
    P.vol = P.ctx.createGain();
    src.connect(P.rg); P.rg.connect(P.analyser); P.analyser.connect(P.vol); P.vol.connect(P.ctx.destination);
    Vis.attach(P.analyser);
    applyVolume(); applyRG();
  } catch (e) {
    console.warn("sin Web Audio:", e);
  }
}
function applyVolume() {
  const g = P.muted ? 0 : P.volume * P.volume;
  if (P.vol) { P.vol.gain.setTargetAtTime(g, P.ctx.currentTime, 0.02); audio.volume = 1; }
  else audio.volume = P.muted ? 0 : P.volume;
  const r = $("#vol");
  r.value = P.volume; r.style.setProperty("--p", `${P.volume * 100}%`);
  $("#b-mute use").setAttribute("href", P.muted || P.volume === 0 ? "#i-mute" : "#i-vol");
}
function applyRG() {
  if (!P.rg) return;
  const t = P.cur;
  let db = 0;
  if (t && S.rg !== "off" && !t.local) {
    const v = S.rg === "album" ? (t.rga ?? t.rgt) : (t.rgt ?? t.rga);
    db = v != null ? v : L.hasRG ? -6 : 0;
  }
  P.rg.gain.setTargetAtTime(clamp(Math.pow(10, db / 20), 0.05, 2.5), P.ctx.currentTime, 0.05);
}

function setQueue(ids, start = 0, play = true) {
  ids = ids.filter((id) => trackOf(id));
  if (!ids.length) return;
  start = clamp(start, 0, ids.length - 1);
  if (P.shuffle) {
    P.orig = ids.slice();
    const first = ids[start];
    const rest = ids.filter((_, i) => i !== start);
    shuffleArr(rest);
    P.queue = [first, ...rest]; P.idx = 0;
  } else { P.queue = ids.slice(); P.orig = null; P.idx = start; }
  load(play);
  renderQueue();
}
function shuffleArr(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function playIds(ids, start = 0) { setQueue(ids, start, true); }
function shuffleIds(ids) {
  if (!ids.length) return;
  if (!P.shuffle) { P.shuffle = true; updateModes(); }
  setQueue(ids, Math.floor(Math.random() * ids.length), true);
}
function addNext(ids) {
  ids = ids.filter((id) => trackOf(id));
  if (!ids.length) return;
  if (P.idx < 0) { setQueue(ids, 0, false); toast(tr("toast.ready_queue")); return; }
  P.queue.splice(P.idx + 1, 0, ...ids);
  if (P.orig) P.orig.push(...ids);
  renderQueue(); saveState();
  toast(ids.length === 1 ? tr("toast.next_one", { title: esc(trackOf(ids[0]).title) }) : tr("toast.next_many", { n: ids.length }));
}
function addQueue(ids) {
  ids = ids.filter((id) => trackOf(id));
  if (!ids.length) return;
  if (P.idx < 0) { setQueue(ids, 0, false); toast(tr("toast.ready_queue")); return; }
  P.queue.push(...ids);
  if (P.orig) P.orig.push(...ids);
  renderQueue(); saveState();
  toast(ids.length === 1 ? tr("toast.queue_one", { title: esc(trackOf(ids[0]).title) }) : tr("toast.queue_many", { n: ids.length }));
}

function streamURL(t, force) { return t.local ? t.url : `api/stream/${t.id}${force ? "?t=1" : ""}`; }
function load(play = true, at = 0) {
  const id = P.queue[P.idx];
  const t = trackOf(id);
  if (!t) { if (P.queue.length) next(true); return; }
  P.cur = t; P.tried = false; P.counted = false; P.listened = 0; P.lastT = at;
  audio.src = streamURL(t);
  if (at) {
    const seek = () => { try { audio.currentTime = at; } catch (_) { /* */ } };
    audio.addEventListener("loadedmetadata", seek, { once: true });
  }
  setState(play && needsT(t) ? tr("state.converting") : "");
  if (play) { ensureGraph(); audio.play().catch(() => { /* lo maneja 'error' o la política de autoplay */ }); }
  applyRG();
  onTrackChange(t);
  saveState();
  prepareNext();
}
function prepareNext() {
  const n = trackOf(P.queue[P.idx + 1]);
  if (n && needsT(n)) fetch(`api/prepare/${n.id}`, { method: "POST", headers: { "X-Fonoteca": "1" } }).catch(() => {});
}
function togglePlay() {
  if (!P.cur) {
    const list = VIEW.list && VIEW.list.length ? VIEW.list : L.tracks;
    if (list.length) playIds(list.map((t) => t.id), 0);
    return;
  }
  ensureGraph();
  if (audio.paused) audio.play().catch((e) => toast(tr("toast.play_fail", { msg: esc(e.message) }), true));
  else audio.pause();
}
function next(auto = false) {
  if (!P.queue.length) return;
  if (auto && P.repeat === "one") { audio.currentTime = 0; audio.play(); return; }
  if (P.idx < P.queue.length - 1) P.idx++;
  else if (P.repeat === "all") {
    P.idx = 0;
    if (P.shuffle && P.queue.length > 2) {
      const last = P.queue[P.queue.length - 1];
      shuffleArr(P.queue);
      if (P.queue[0] === last) [P.queue[0], P.queue[1]] = [P.queue[1], P.queue[0]];
    }
  } else {
    if (auto) setState(tr("state.end"));
    else toast(tr("toast.last"), false, 1600);
    return;
  }
  load(true);
  renderQueue();
}
function prev() {
  if (!P.queue.length) return;
  if (audio.currentTime > 3 || P.idx === 0 && P.repeat !== "all") { audio.currentTime = 0; return; }
  P.idx = P.idx > 0 ? P.idx - 1 : P.queue.length - 1;
  load(true);
  renderQueue();
}
function toggleShuffle() {
  P.shuffle = !P.shuffle;
  if (P.queue.length) {
    const cur = P.queue[P.idx];
    if (P.shuffle) {
      P.orig = P.queue.slice();
      const rest = P.queue.filter((_, i) => i !== P.idx);
      P.queue = [cur, ...shuffleArr(rest)]; P.idx = 0;
    } else if (P.orig) {
      P.queue = P.orig; P.orig = null; P.idx = Math.max(0, P.queue.indexOf(cur));
    }
  }
  updateModes(); renderQueue(); saveState();
  toast(tr(P.shuffle ? "toast.shuffle_on" : "toast.shuffle_off"), false, 1800);
}
function cycleRepeat() {
  P.repeat = { off: "all", all: "one", one: "off" }[P.repeat];
  updateModes(); saveState();
  toast(tr(`toast.repeat_${P.repeat}`), false, 1800);
}
function updateModes() {
  $("#b-shuf").classList.toggle("on", P.shuffle);
  const r = $("#b-rep");
  r.classList.toggle("on", P.repeat !== "off");
  r.classList.toggle("rep-one", P.repeat === "one");
}
function setState(s) { $("#tp-state").textContent = s; }

audio.addEventListener("play", () => { document.body.classList.add("playing"); Vis.setPlaying(true); setPlayIcon(); stageKicker(); });
audio.addEventListener("pause", () => { document.body.classList.remove("playing"); Vis.setPlaying(false); setPlayIcon(); stageKicker(); saveState(); });
audio.addEventListener("playing", () => { setState(""); P.errors = 0; });
audio.addEventListener("waiting", () => setState(P.cur && needsT(P.cur) && audio.currentTime < 0.5 ? tr("state.converting") : tr("state.loading")));
audio.addEventListener("ended", () => next(true));
audio.addEventListener("durationchange", () => { $("#t-dur").textContent = fmtTime(audio.duration || P.cur?.duration); });
audio.addEventListener("error", () => {
  const t = P.cur;
  if (!t || !audio.getAttribute("src")) return;
  if (!P.tried && !t.local) {
    // el navegador no pudo con el archivo tal cual: se lo pedimos convertido
    P.tried = true;
    const at = audio.currentTime || 0;
    setState(tr("state.converting"));
    audio.src = streamURL(t, true);
    if (at) audio.addEventListener("loadedmetadata", () => { audio.currentTime = at; }, { once: true });
    audio.play().catch(() => {});
    return;
  }
  P.errors++;
  toast(tr("toast.cant_play", { title: esc(t.title) }), true);
  setState(tr("state.cant_play"));
  if (P.errors < 4 && P.idx < P.queue.length - 1) setTimeout(() => next(true), 1200);
});
audio.addEventListener("timeupdate", () => {
  const ct = audio.currentTime;
  const d = ct - P.lastT;
  if (!audio.paused && d > 0 && d < 1.5) P.listened += d;
  P.lastT = ct;
  const dur = audio.duration || P.cur?.duration || 0;
  if (P.cur && !P.cur.local && !P.counted && P.listened >= Math.min(30, dur * 0.5)) {
    P.counted = true;
    const t = P.cur;
    t.plays = (t.plays || 0) + 1; t.last = Date.now() / 1000;
    send(`api/played/${t.id}`).then((r) => { if (r && r.version) L.version = r.version; }).catch(() => {});
  }
  if ("mediaSession" in navigator && navigator.mediaSession.setPositionState && dur && isFinite(dur)) {
    try { navigator.mediaSession.setPositionState({ duration: dur, playbackRate: audio.playbackRate, position: Math.min(ct, dur) }); } catch (_) { /* */ }
  }
});
setInterval(() => { if (!audio.paused) saveState(); }, 5000);
function setPlayIcon() { $("#b-play use").setAttribute("href", audio.paused ? "#i-play" : "#i-pause"); }

function saveState() {
  // los archivos arrastrados desde la compu no sobreviven a una recarga: se guarda la cola sin ellos
  const keep = P.queue.map((id, i) => [id, i]).filter(([id]) => !String(id).startsWith("local:"));
  const libCur = P.cur && !P.cur.local;
  const cur = libCur ? P.cur.id : ((keep.find(([, i]) => i > P.idx) || keep.filter(([, i]) => i < P.idx).pop() || [null])[0]);
  store.set("player", { queue: keep.map(([id]) => id), orig: P.orig && P.orig.filter((id) => !String(id).startsWith("local:")),
    t: libCur ? audio.currentTime || 0 : 0, shuffle: P.shuffle, repeat: P.repeat, cur });
  store.set("vol", { v: P.volume, m: P.muted });
}
function restoreState() {
  const v = store.get("vol", null);
  if (v) { P.volume = v.v; P.muted = v.m; }
  applyVolume();
  const s = store.get("player", null);
  if (!s) return;
  P.shuffle = !!s.shuffle; P.repeat = s.repeat || "off";
  P.queue = (s.queue || []).filter((id) => L.byId.has(id));
  P.orig = s.orig ? s.orig.filter((id) => L.byId.has(id)) : null;
  P.idx = s.cur ? P.queue.indexOf(s.cur) : -1;
  updateModes();
  if (P.idx >= 0) load(false, s.t || 0);
  renderQueue();
}

// barra de progreso
const bar = $("#bar");
let dragging = false;
function barRatio(e) { const r = bar.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1); }
bar.addEventListener("pointerdown", (e) => { if (!P.cur) return; dragging = true; bar.classList.add("drag"); bar.setPointerCapture(e.pointerId); moveBar(e); });
bar.addEventListener("pointermove", (e) => {
  const dur = audio.duration || P.cur?.duration || 0;
  const k = barRatio(e);
  const tip = $("#bar-tip");
  tip.style.left = `${k * 100}%`; tip.textContent = fmtTime(k * dur);
  if (dragging) moveBar(e);
});
bar.addEventListener("pointerup", (e) => {
  if (!dragging) return;
  dragging = false; bar.classList.remove("drag");
  const dur = audio.duration || 0;
  if (dur) audio.currentTime = barRatio(e) * dur;
});
function moveBar(e) { const k = barRatio(e); $("#bar-fill").style.width = `${k * 100}%`; $("#bar-knob").style.left = `${k * 100}%`; }
function paintProgress() {
  const dur = audio.duration || P.cur?.duration || 0;
  const ct = audio.currentTime || 0;
  if (!dragging) {
    const k = dur ? clamp(ct / dur, 0, 1) : 0;
    $("#bar-fill").style.width = `${k * 100}%`;
    $("#bar-knob").style.left = `${k * 100}%`;
  }
  if (dur && audio.buffered.length) $("#bar-buf").style.width = `${clamp(audio.buffered.end(audio.buffered.length - 1) / dur, 0, 1) * 100}%`;
  const s = fmtTime(ct);
  const tc = $("#t-cur");
  if (tc.textContent !== s) tc.textContent = s;
}

// volumen
$("#vol").addEventListener("input", (e) => { P.volume = +e.target.value; P.muted = false; applyVolume(); });
$("#vol").addEventListener("change", saveState);
$("#b-mute").addEventListener("click", () => { P.muted = !P.muted; applyVolume(); saveState(); });
$("#b-play").addEventListener("click", togglePlay);
$("#b-next").addEventListener("click", () => next(false));
$("#b-prev").addEventListener("click", prev);
$("#b-shuf").addEventListener("click", toggleShuffle);
$("#b-rep").addEventListener("click", cycleRepeat);
$("#b-fav").addEventListener("click", () => P.cur && !P.cur.local && setFav([P.cur.id], !P.cur.fav));
$("#np-cover").addEventListener("click", () => { if (P.cur && !P.cur.local) location.hash = `#/album/${encodeURIComponent(P.cur.akey)}`; });

// media session (teclas multimedia, pantalla de bloqueo)
if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch (_) { /* */ } };
  h("play", () => { ensureGraph(); audio.play(); });
  h("pause", () => audio.pause());
  h("previoustrack", prev);
  h("nexttrack", () => next(false));
  h("seekbackward", (d) => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); });
  h("seekforward", (d) => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10)); });
  h("seekto", (d) => { audio.currentTime = d.seekTime; });
}

async function setFav(ids, fav) {
  for (const id of ids) {
    const t = L.byId.get(id);
    if (!t) continue;
    t.fav = fav ? 1 : 0;
    try { const r = await send(`api/fav/${id}`, { fav }); if (r && r.version) L.version = r.version; } catch (e) { toast(esc(e.message), true); }
  }
  updateFavBtn();
  if (VIEW.name === "lista" || VIEW.name === "listas") render(true);
  else $$(".tr").forEach((r) => { if (ids.includes(r.dataset.id)) { const t = L.byId.get(r.dataset.id); const b = $(".c-t b", r); if (b) b.innerHTML = esc(t.title) + (t.fav ? icon("heart-on", "heart") : ""); } });
  toast(fav ? (ids.length === 1 ? tr("toast.fav_one") : tr("toast.fav_many", { n: ids.length })) : tr("toast.unfav"), false, 1800);
}
function updateFavBtn() {
  const b = $("#b-fav");
  const on = !!(P.cur && P.cur.fav);
  b.classList.toggle("on", on);
  $("use", b).setAttribute("href", on ? "#i-heart-on" : "#i-heart");
  b.hidden = !P.cur || !!P.cur.local;
  updatePlAddBtn();
}

// ------------------------------------------------------------- escenario ---
const KANJI = { halo: ["輪", tr("vis.halo")], aurora: ["極光", tr("vis.aurora")], trama: ["網点", tr("vis.trama")], cresta: ["稜線", tr("vis.cresta")], apagado: ["静", tr("vis.apagado")] };
function stageKicker() {
  const k = $("#st-kicker");
  if (!P.cur) { k.innerHTML = `${esc(L.name.toLowerCase())} <span class="jp">音</span>`; return; }
  k.innerHTML = `${tr(audio.paused ? "stage.paused" : "stage.now")} <span class="jp">音</span>`;
}
// El titular crece lo más posible sin chocar con la portada ni con la letra.
function fitTitle() {
  const el = $("#st-title"), head = $("#st-head"), stage = $("#stage"), shot = $("#st-shot");
  const W = head.clientWidth, H = stage.clientHeight;
  if (!W || !H) return;
  const words = el.textContent.trim().split(/\s+/).length;
  const maxLines = words > 1 ? 2 : 1;
  const below = shot.hidden ? H * 0.24 : shot.offsetHeight + 40;
  const lyr = P.lyrics && P.lyrics.synced && S.lyrics ? 120 : 16;
  const budget = Math.max(50, H * 0.91 - below - head.offsetTop - $("#st-kicker").offsetHeight - 14 - $("#st-sub").offsetHeight - 14 - lyr);
  let lo = 26, hi = Math.min(H * 0.34, 260), best = lo;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    el.style.fontSize = mid + "px";
    const h = el.offsetHeight;
    const ok = el.scrollWidth <= W + 1 && h <= mid * (0.86 * maxLines + 0.12) + 4 && h <= budget;
    if (ok) { best = mid; lo = mid; } else hi = mid;
  }
  el.style.fontSize = best + "px";
  stage.style.setProperty("--lyr-top", `${head.offsetTop + head.offsetHeight + 22}px`);
}
function specLines(t) {
  if (t.local) return [tr("stage.local1"), tr("stage.local2"), tr("stage.local3")];
  const L2 = [formatLine(t)];
  if (t.track) L2.push(`${tr("stage.track", { n: t.track })}${t.tracks ? tr("stage.of", { n: t.tracks }) : ""}${t.disc ? tr("stage.disc", { n: t.disc }) : ""}.`);
  const ch = t.channels === 1 ? tr("stage.mono") : t.channels === 2 ? tr("stage.stereo") : t.channels ? tr("stage.channels", { n: t.channels }) : "";
  L2.push(`${tr("stage.music", { dur: fmtTime(t.duration) })}${ch ? " " + ch + "." : ""}`);
  const gy = [t.genre && t.genre.toLowerCase(), t.year].filter(Boolean).join(". ");
  if (gy) L2.push(gy + ".");
  L2.push(t.plays ? tn("stage.plays", t.plays) : tr("stage.first"));
  return L2;
}
let stageSwap = 0;
function renderStage(t, animate = true) {
  const title = $("#st-title"), shot = $("#st-shot");
  const apply = () => {
    if (!t) {
      title.textContent = L.name || "fonoteca";
      $("#st-sub").innerHTML = `${tr("stage.idle_sub")}<small>${tr("stage.idle_small")}</small>`;
      $("#st-specs").innerHTML = L.tracks.length ? [
        `${plural(L.tracks.length, "n.songs")}.`,
        `${plural(L.albums.filter((a) => !a.folder).length, "n.albums")}. ${plural(L.artists.length, "n.artists")}.`,
        tr("stage.music", { dur: fmtLong(libDuration()) }),
        tr("stage.formats"),
      ].map((s) => `<li>${s}</li>`).join("") : "";
      $("#st-year").textContent = String(new Date().getFullYear());
      shot.hidden = true;
      document.body.classList.add("no-track");
    } else {
      title.textContent = t.title;
      const alb = [t.album, t.year].filter(Boolean).join(" · ");
      $("#st-sub").innerHTML = `${esc(t.artist || tr("no_artist"))}${alb ? `<small>${esc(alb)}</small>` : ""}`;
      $("#st-specs").innerHTML = specLines(t).map((s) => `<li>${esc(s)}</li>`).join("");
      $("#st-year").textContent = t.year ? String(t.year) : "";
      const img = $("#st-cover");
      shot.hidden = false;
      document.body.classList.remove("no-track");
      if (t.cover) { img.src = coverURL(t, 640); img.hidden = false; shot.querySelector(".noart")?.remove(); }
      else {
        img.removeAttribute("src"); img.hidden = true;
        shot.querySelector(".noart")?.remove();
        shot.insertAdjacentHTML("afterbegin", coverHTML(null, t.album || t.title, fmtShort(t)));
      }
      $("#st-sticker").innerHTML = sticker(t);
    }
    stageKicker();
    stageSide();
    $("#st-sign").textContent = "@" + norm(L.name || "fonoteca").replace(/[^a-z0-9]+/g, "");
    fitTitle();
    title.classList.remove("swap"); shot.classList.remove("swap");
  };
  if (!animate) return apply();
  const n = ++stageSwap;
  title.classList.add("swap"); shot.classList.add("swap");
  setTimeout(() => { if (n === stageSwap) apply(); }, 280);
}
function stageSide() {
  const [k, name] = KANJI[S.visual] || KANJI.halo;
  $("#st-side").innerHTML = `<b>${k}</b>　${name}`;
}
function updateCenter(instant = false) {
  const st = $("#stage").getBoundingClientRect();
  let fx = 0.6;
  if (document.body.classList.contains("has-fig")) {
    // el visual va detrás de la figura
    fx = { derecha: 0.64, centro: 0.5, izquierda: 0.38 }[S.bg_side] || 0.64;
  }
  if (st.width < 20) { Vis.setCenter(innerWidth / 2, innerHeight / 2, Math.min(innerWidth, innerHeight) * 0.42, instant); return; }
  const x = st.left + st.width * fx, y = st.top + st.height * 0.47;
  Vis.setCenter(x, y, Math.min(st.width, st.height) * 0.5, instant);
  $("#field-arc").style.setProperty("--arc-x", `${(x / innerWidth) * 100}%`);
  document.documentElement.style.setProperty("--arc-x", `${(x / innerWidth) * 100}%`);
}
function onTrackChange(t) {
  $("#np-title").textContent = t ? t.title : tr("nothing_playing");
  $("#np-artist").textContent = t ? [t.artist, t.album].filter(Boolean).join(" — ") : tr("band.hint");
  $("#np-cover").hidden = !t;
  const img = $("#np-img");
  if (t && t.cover) img.src = coverURL(t, 96); else img.removeAttribute("src");
  $("#t-dur").textContent = fmtTime(t?.duration);
  document.title = t ? `${t.title} — ${t.artist || L.name}` : L.name;
  updateFavBtn();
  markCurrent();
  renderStage(t);
  Vis.setCover(t && t.cover ? coverURL(t, 320) : null);
  updateAutoFromCover(t);
  loadLyrics(t);
  if ("mediaSession" in navigator && t) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist || "", album: t.album || "",
        artwork: t.cover ? [{ src: new URL(coverURL(t, 96), location.href).href, sizes: "96x96", type: "image/jpeg" },
          { src: new URL(coverURL(t, 640), location.href).href, sizes: "640x640", type: "image/jpeg" }] : [],
      });
    } catch (_) { /* */ }
  }
  if ($("#queue").classList.contains("open")) renderQueue();
}

// ----------------------------------------------------------------- letra ---
function parseLRC(text) {
  const lines = [];
  let offset = 0;
  const om = text.match(/\[offset:\s*([+-]?\d+)\]/i);
  if (om) offset = parseInt(om[1], 10) / 1000;
  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!tags.length) continue;
    const txt = raw.replace(/\[[^\]]*\]/g, "").replace(/<\d+:\d+(?:\.\d+)?>/g, "").trim();
    for (const m of tags) lines.push({ t: parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(":", ".")) - offset, text: txt });
  }
  lines.sort((a, b) => a.t - b.t);
  return lines;
}
async function loadLyrics(t) {
  P.lyrics = null; P.lyrIdx = -1;
  $("#st-lyric").hidden = true;
  if (!t || t.local) { renderLyricsPanel(); return; }
  const id = t.id;
  try {
    const r = await api(`api/lyrics/${id}`);
    if (!P.cur || P.cur.id !== id) return;
    if (r.text && r.text.trim()) {
      const synced = parseLRC(r.text);
      P.lyrics = synced.length >= 2 ? { synced, text: r.text } : { synced: null, text: r.text.replace(/\[[a-z]+:[^\]]*\]\s*/gi, "").trim() };
    }
  } catch (_) { /* sin letra */ }
  $("#b-lyr").classList.toggle("on", !!P.lyrics);
  renderLyricsPanel();
  fitTitle();
}
function paintLyrics() {
  const ly = P.lyrics;
  const box = $("#st-lyric");
  if (!ly || !ly.synced || !S.lyrics) { if (!box.hidden) box.hidden = true; return; }
  const t = audio.currentTime + 0.15;
  const arr = ly.synced;
  let i = -1, lo = 0, hi = arr.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m].t <= t) { i = m; lo = m + 1; } else hi = m - 1; }
  if (i === P.lyrIdx) return;
  P.lyrIdx = i;
  const now = i >= 0 ? arr[i].text : "";
  const nxt = arr[i + 1] ? arr[i + 1].text : "";
  box.hidden = !now && !nxt;
  box.classList.add("swap");
  setTimeout(() => {
    $(".now", box).textContent = now || "♪";
    $(".next", box).textContent = nxt;
    box.classList.remove("swap");
  }, 160);
  const pl = $("#q-list .lyr-line.on");
  if (pl) pl.classList.remove("on");
  const el = $(`#q-list .lyr-line[data-i="${i}"]`);
  if (el) { el.classList.add("on"); if (QTAB === "letra" && $("#queue").classList.contains("open")) el.scrollIntoView({ block: "center", behavior: "smooth" }); }
}

// ------------------------------------------------------------ cola/letra ---
let QTAB = "cola";
function openPanel(tab) {
  const q = $("#queue");
  if (q.classList.contains("open") && QTAB === tab) { q.classList.remove("open"); return; }
  QTAB = tab;
  q.classList.add("open");
  renderQueue();
}
function renderQueue() {
  $("#q-count").textContent = P.queue.length > 1 ? String(Math.max(0, P.queue.length - P.idx - 1)) : "";
  const q = $("#queue");
  if (!q.classList.contains("open")) return;
  if (QTAB === "letra") return renderLyricsPanel();
  $(".q-title", q).textContent = tr("queue.title");
  $(".kicker", q).textContent = P.queue.length ? tr("queue.next", { songs: plural(Math.max(0, P.queue.length - P.idx - 1), "n.songs") }) : tr("queue.empty_k");
  $("#q-chips").innerHTML = `<button class="chip on" data-qtab="cola"><i></i>${tr("queue.tab")}</button><button class="chip" data-qtab="letra"><i></i>${tr("lyrics.tab")}</button>`
    + `<button class="chip" data-act="q-save"><i></i>${tr("pl.save_as")}</button><button class="chip" data-act="q-clear"><i></i>${tr("queue.clear")}</button>`;
  const row = (id, i) => {
    const t = trackOf(id);
    if (!t) return "";
    const cls = i < P.idx ? " past" : i === P.idx ? " cur" : "";
    return `<div class="tr${cls}" data-qi="${i}" data-id="${esc(id)}" draggable="${i > P.idx}">`
      + `<span class="c-n">${i > P.idx ? `<span class="n c-grip">${icon("grip")}</span>` : `<span class="n">${i === P.idx ? "" : "·"}</span>`}<span class="eq"><span></span><span></span><span></span></span></span>`
      + `<span class="q-cov">${coverHTML(t.cover ? t : null, t.title, "", false, 96)}</span>`
      + `<span class="c-t"><b>${esc(t.title)}</b><span>${esc(t.artist || "")}</span></span>`
      + `<span class="c-dur">${fmtTime(t.duration)}</span>`
      + `<button class="ib c-more" data-act="q-remove" title="${tr("queue.remove")}">${icon("close")}</button></div>`;
  };
  let h = "";
  const past = P.queue.slice(0, P.idx);
  if (past.length) h += `<div class="q-sep">${tr("queue.played")}</div>` + past.map((id, i) => row(id, i)).join("");
  if (P.idx >= 0) h += `<div class="q-sep">${tr("queue.now")}</div>` + row(P.queue[P.idx], P.idx);
  const up = P.queue.slice(P.idx + 1);
  if (up.length) h += `<div class="q-sep">${tr("queue.after")}</div>` + up.map((id, k) => row(id, P.idx + 1 + k)).join("");
  if (!P.queue.length) h = `<div class="empty">${tr("queue.empty")}</div>`;
  const list = $("#q-list");
  list.innerHTML = h;
  const cur = $(".tr.cur", list);
  if (cur) cur.scrollIntoView({ block: "center" });
}
function renderLyricsPanel() {
  const q = $("#queue");
  if (!q.classList.contains("open") || QTAB !== "letra") return;
  $(".q-title", q).textContent = tr("lyrics.title");
  $(".kicker", q).textContent = P.cur ? P.cur.title.toLowerCase() : tr("nothing_playing");
  $("#q-chips").innerHTML = `<button class="chip" data-qtab="cola"><i></i>${tr("queue.tab")}</button><button class="chip on" data-qtab="letra"><i></i>${tr("lyrics.tab")}</button>`
    + (P.lyrics && P.lyrics.synced ? `<button class="chip${S.lyrics ? " on" : ""}" data-act="lyr-stage"><i></i>${tr("lyrics.stage")}</button>` : "");
  const ly = P.lyrics;
  let h;
  if (!ly) h = `<div class="empty">${tr("lyrics.none")}</div>`;
  else if (ly.synced) h = `<div class="lyr">${ly.synced.map((l, i) => `<p class="lyr-line${i === P.lyrIdx ? " on" : ""}" data-i="${i}" data-t="${l.t}">${esc(l.text) || "♪"}</p>`).join("")}</div>`;
  else h = `<div class="lyr plain">${esc(ly.text).replace(/\n/g, "<br>")}</div>`;
  $("#q-list").innerHTML = h;
}
$("#queue").addEventListener("click", async (e) => {
  const tab = e.target.closest("[data-qtab]");
  if (tab) { QTAB = tab.dataset.qtab; renderQueue(); return; }
  const line = e.target.closest(".lyr-line");
  if (line) { audio.currentTime = +line.dataset.t; return; }
  const act = e.target.closest("[data-act]")?.dataset.act;
  const row = e.target.closest(".tr");
  if (act === "q-remove" && row) {
    const i = +row.dataset.qi;
    if (i === P.idx) { P.queue.splice(i, 1); if (P.queue.length) { P.idx = Math.min(i, P.queue.length - 1); load(!audio.paused); } else { P.idx = -1; audio.pause(); audio.removeAttribute("src"); P.cur = null; onTrackChange(null); } }
    else { P.queue.splice(i, 1); if (i < P.idx) P.idx--; }
    renderQueue(); saveState(); return;
  }
  if (act === "q-clear") {
    const cur = P.queue[P.idx];
    P.queue = cur ? [cur] : []; P.idx = cur ? 0 : -1; P.orig = null;
    renderQueue(); saveState(); return;
  }
  if (act === "q-save") {
    const ids = P.queue.filter((id) => !String(id).startsWith("local:"));
    if (!ids.length) return;
    const name = await ask(tr("queue.save_title"), tr("pl.name"), tr("queue.save_default", { date: new Date().toLocaleDateString(LOCALE, { day: "numeric", month: "short" }) }));
    if (name) { await createPlaylist(name, ids); }
    return;
  }
  if (act === "lyr-stage") { await saveSettings({ lyrics: !S.lyrics }); P.lyrIdx = -2; renderLyricsPanel(); return; }
  if (row && !e.target.closest("button")) { P.idx = +row.dataset.qi; load(true); renderQueue(); }
});
$("#q-close").addEventListener("click", () => $("#queue").classList.remove("open"));
$("#b-queue").addEventListener("click", () => openPanel("cola"));
$("#b-lyr").addEventListener("click", () => openPanel("letra"));
// arrastrar para reordenar la cola
dragSort($("#q-list"), ".tr[draggable=true]", (from, to, after) => {
  const i = +from.dataset.qi;
  let j = +to.dataset.qi;
  const [id] = P.queue.splice(i, 1);
  if (j > i) j--;
  if (after) j++;
  P.queue.splice(Math.max(P.idx + 1, j), 0, id);
  renderQueue(); saveState();
});

function dragSort(container, sel, onDrop) {
  let src = null;
  container.addEventListener("dragstart", (e) => {
    const r = e.target.closest(sel);
    if (!r) return;
    src = r; r.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", r.dataset.id || "");
  });
  container.addEventListener("dragover", (e) => {
    if (!src) return;
    const r = e.target.closest(sel);
    $$(".drop-before,.drop-after", container).forEach((x) => x.classList.remove("drop-before", "drop-after"));
    if (!r || r === src) return;
    e.preventDefault();
    const b = r.getBoundingClientRect();
    r.classList.add(e.clientY < b.top + b.height / 2 ? "drop-before" : "drop-after");
  });
  container.addEventListener("drop", (e) => {
    if (!src) return;
    e.preventDefault();
    const r = e.target.closest(sel);
    const after = r && r.classList.contains("drop-after");
    $$(".drop-before,.drop-after", container).forEach((x) => x.classList.remove("drop-before", "drop-after"));
    if (r && r !== src) onDrop(src, r, after);
  });
  container.addEventListener("dragend", () => { if (src) src.classList.remove("dragging"); src = null; $$(".drop-before,.drop-after", container).forEach((x) => x.classList.remove("drop-before", "drop-after")); });
}

// ------------------------------------------------- añadir canciones (panel) ---
// Dentro de una playlist: buscas y con un clic la canción entra. Sin búsqueda sugiere lo
// más reciente. Se re-dibuja solo la parte de resultados para no perder lo que escribes.
let PLADD = { pid: null, q: "" };
function addMatches(q) {
  const terms = norm(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return [...L.tracks].sort((a, b) => b.added - a.added).slice(0, 24);
  return L.tracks.filter((t) => terms.every((w) => t.s.includes(w)))
    .sort((a, b) => (a.album || "").localeCompare(b.album || "", "es") || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0))
    .slice(0, 80);
}
function addResultsHTML(p) {
  const res = addMatches(PLADD.q);
  const inList = new Set(p.items);
  const fresh = res.filter((t) => !inList.has(t.id)).length;
  const head = PLADD.q.trim()
    ? `<span class="kicker">${res.length ? plural(res.length, "n.results") : tr("add.none")}</span>`
      + (fresh > 1 ? `<button class="chip" data-act="pl-add-all"><i></i>${tr(fresh === res.length ? "add.all" : "add.missing", { n: fresh })}</button>` : "")
    : `<span class="kicker">${tr("add.suggest")}</span>`;
  const rows = res.map((t) => {
    const has = inList.has(t.id);
    return `<div class="pr${has ? " in" : ""}" data-add="${t.id}" title="${tr(has ? "add.has" : "add.add")}"><span class="mini-cov">${miniCover(t)}</span>`
      + `<span class="c-t"><b>${esc(t.title)}</b><span>${esc([t.artist, t.album].filter(Boolean).join(" · ") || t.folder)}</span></span>`
      + `<span class="c-dur">${t.duration ? fmtTime(t.duration) : ""}</span><span class="pr-btn">${icon(has ? "check" : "plus")}</span></div>`;
  }).join("");
  return `<div class="pl-add-head2">${head}</div><div class="pl-res">${rows || `<div class="empty">${tr("search.none", { q: esc(PLADD.q) })}</div>`}</div>`;
}
function addPanelHTML(p) {
  return `<section class="pl-add" id="pl-add"><div class="pl-add-head">`
    + `<label class="search pl-q">${icon("search")}<input id="pl-q" type="search" placeholder="${tr("add.placeholder")}" autocomplete="off" spellcheck="false" value="${esc(PLADD.q)}"></label>`
    + `<button class="ib" data-act="pl-add-toggle" title="${tr("close")}">${icon("close")}</button></div>`
    + `<div id="pl-add-body">${addResultsHTML(p)}</div></section>`;
}
function refreshAddResults() {
  const body = $("#pl-add-body"), p = VIEW.playlist;
  if (!body || !p) return;
  const res = $(".pl-res", body), top = res ? res.scrollTop : 0;
  body.innerHTML = addResultsHTML(p);
  const r2 = $(".pl-res", body);
  if (r2) r2.scrollTop = top;
}
async function quickAdd(ids) {
  const p = VIEW.playlist;
  if (!p || !ids.length) return;
  try {
    await send(`api/playlists/${p.id}/add`, { ids });
    await loadPlaylists();
    const res = $("#pl-add .pl-res"), top = res ? res.scrollTop : 0;
    render(true);
    const r2 = $("#pl-add .pl-res");
    if (r2) r2.scrollTop = top;
    // con mouse, el cursor regresa al buscador para seguir; en celular no (abriría el teclado)
    const inp = $("#pl-q");
    if (inp && matchMedia("(hover: hover)").matches) { inp.focus({ preventScroll: true }); inp.setSelectionRange(inp.value.length, inp.value.length); }
    if (ids.length > 1) toast(tn("toast.added_many", ids.length, { name: esc(p.name) }), false, 2200);
  } catch (e) { toast(esc(e.message), true); }
}
$("#view").addEventListener("input", debounce((e) => {
  if (e.target.id !== "pl-q") return;
  PLADD.q = e.target.value;
  refreshAddResults();
}, 120));
$("#view").addEventListener("keydown", (e) => {
  if (e.target.id !== "pl-q") return;
  if (e.key === "Escape") { PLADD = { pid: null, q: "" }; render(true); }
  if (e.key === "Enter") { const first = $("#pl-add .pr:not(.in)"); if (first) quickAdd([first.dataset.add]); }
});

// ---------------------------------------------------------------- listas ---
async function loadPlaylists() {
  try { PLAYLISTS = await api("api/playlists"); } catch (_) { PLAYLISTS = []; }
  if (typeof updatePlAddBtn === "function") updatePlAddBtn();
}
async function createPlaylist(name, ids = []) {
  try {
    const p = await send("api/playlists", { name, items: ids });
    await loadPlaylists();
    toast(tr(ids.length ? "toast.created_with" : "toast.created", { name: esc(p.name), songs: plural(ids.length, "n.songs") }));
    if (VIEW.name === "listas") render(true);
    return p;
  } catch (e) { toast(esc(e.message), true); }
}
async function addToPlaylist(pid, ids) {
  try {
    const p = await send(`api/playlists/${pid}/add`, { ids });
    await loadPlaylists();
    toast(tn("toast.added_to", ids.length, { name: esc(p.name) }));
    if ((VIEW.name === "lista" && String(VIEW.arg) === String(pid)) || VIEW.name === "listas") render(true);
  } catch (e) { toast(esc(e.message), true); }
}
async function savePlaylistItems(p, items) {
  try {
    await send(`api/playlists/${p.id}`, { items }, "PUT");
    await loadPlaylists();
    render(true);
  } catch (e) { toast(esc(e.message), true); }
}

// diálogo para pedir un texto o confirmar
function ask(title, label, value = "", confirmOnly = false) {
  return new Promise((resolve) => {
    const d = $("#ask");
    d.innerHTML = `<div class="sh-head"><div><div class="kicker">fonoteca</div><h2>${esc(title)}</h2></div></div>`
      + `<form class="ask-body" method="dialog">${confirmOnly ? `<p>${label}</p>` : `<input name="v" value="${esc(value)}" placeholder="${esc(label)}" maxlength="120" required>`}`
      + `<div class="ask-btns"><button type="button" class="chip" data-x="0"><i></i>${tr("ask.cancel")}</button><button class="chip solid" value="ok"><i></i>${tr(confirmOnly ? "ask.yes" : "ask.done")}</button></div></form>`;
    const f = $("form", d);
    let done = false;
    const fin = (v) => { if (done) return; done = true; d.close(); resolve(v); };
    f.addEventListener("submit", (e) => { e.preventDefault(); fin(confirmOnly ? true : f.v.value.trim() || null); });
    $("[data-x]", d).addEventListener("click", () => fin(confirmOnly ? false : null));
    d.addEventListener("close", () => fin(confirmOnly ? false : null), { once: true });
    d.showModal();
    if (!confirmOnly) setTimeout(() => { f.v.focus(); f.v.select(); }, 30);
  });
}

// ------------------------------------------------------------------ menú ---
const menu = $("#menu");
function openMenu(x, y, html, handler, above = false) {
  menu.innerHTML = html;
  menu.hidden = false;
  menu.dataset.src = "";
  const r = menu.getBoundingClientRect();
  menu.style.left = `${clamp(x, 8, innerWidth - r.width - 8)}px`;
  menu.style.top = `${clamp(above ? y - r.height : y, 8, innerHeight - r.height - 8)}px`;
  menu.onclick = (e) => {
    const b = e.target.closest("[data-m]");
    if (!b) return;
    const keep = handler(b.dataset.m, b);
    if (!keep) closeMenu();
  };
  setTimeout(() => $(".mi", menu)?.focus(), 0);
}
function closeMenu() { menu.hidden = true; menu.onclick = null; }
document.addEventListener("pointerdown", (e) => {
  if (!menu.hidden && !menu.contains(e.target) && !e.target.closest("#b-pladd")) closeMenu();
  const pop = $("#pop-ed");
  if (!pop.hidden && !pop.contains(e.target) && !e.target.closest("#b-ed")) pop.hidden = true;
});
const mi = (m, ic, label) => `<button class="mi" data-m="${m}">${icon(ic)}${label}</button>`;
function trackMenu(x, y, ids, ctx = {}) {
  const t = trackOf(ids[0]);
  if (!t) return;
  const one = ids.length === 1;
  const libIds = ids.filter((id) => L.byId.has(id));
  let h = `<div class="mh">${one ? esc(t.title.toLowerCase()) : plural(ids.length, "n.songs")}</div>`
    + mi("play", "play", tr("menu.play")) + mi("next", "up-next", tr("menu.next")) + mi("queue", "queue", tr("menu.queue"));
  if (libIds.length) h += mi("list", "plus", tr("menu.to_pl"));
  if (one && !t.local) {
    h += mi("fav", t.fav ? "heart-on" : "heart", tr(t.fav ? "menu.unfav" : "menu.like")) + "<hr>";
    if (t.album) h += mi("album", "disc", tr("menu.album"));
    if (t.artist) h += mi("artist", "lyrics", tr("menu.artist"));
    h += mi("folder", "folder", tr("menu.folder")) + mi("dl", "download", tr("menu.download"));
  }
  if (ctx.playlist) h += "<hr>" + mi("pl-remove", "close", tr("menu.pl_remove"));
  openMenu(x, y, h, (m) => {
    if (m === "play") playIds(ids, 0);
    else if (m === "next") addNext(ids);
    else if (m === "queue") addQueue(ids);
    else if (m === "fav") setFav(ids, !t.fav);
    else if (m === "album") location.hash = `#/album/${encodeURIComponent(t.akey)}`;
    else if (m === "artist") location.hash = `#/artista/${encodeURIComponent(norm(primaryArtist(t.artist)))}`;
    else if (m === "folder") location.hash = `#/carpeta/${encodeURIComponent(t.folder)}`;
    else if (m === "dl") { const a = document.createElement("a"); a.href = `api/stream/${t.id}?dl=1`; a.download = t.file; a.click(); }
    else if (m === "list") { listMenu(x, y, libIds); return true; }
    else if (m === "pl-remove") {
      const p = ctx.playlist;
      const items = p.items.slice();
      items.splice(ctx.index, 1);
      savePlaylistItems(p, items);
    }
    return false;
  });
}
// Menú de playlists. Van primero las que usaste al último (la que estás armando queda
// arriba). Con una sola canción, las que ya la tienen llevan palomita y un clic la quita.
function listMenu(x, y, ids, above = false) {
  const one = ids.length === 1 ? ids[0] : null;
  const t = one ? L.byId.get(one) : null;
  const items = PLAYLISTS.map((p) => {
    const has = !!one && p.items.includes(one);
    return `<button class="mi${has ? " has" : ""}" data-m="pl" data-id="${p.id}" data-has="${has ? 1 : 0}" title="${tr(has ? "menu.pl_has" : "menu.pl_add_here")}">`
      + `${icon(has ? "check" : "queue")}<span>${esc(p.name)}</span>${has ? `<em>${tr("menu.pl_remove_short")}</em>` : ""}</button>`;
  }).join("");
  const h = `<div class="mh">${t ? tr("menu.pl_head_one", { title: esc(t.title.toLowerCase()) }) : tr("menu.pl_head")}</div>` + mi("new", "plus", tr("menu.pl_new"))
    + (PLAYLISTS.length ? `<hr><div class="sub">${items}</div>` : "");
  openMenu(x, y, h, (m, b) => {
    if (m === "new") ask(tr("pls.new"), tr("pl.name")).then((n) => n && createPlaylist(n, ids));
    else if (m === "pl") {
      if (b.dataset.has === "1") removeFromPlaylist(b.dataset.id, one);
      else addToPlaylist(b.dataset.id, ids);
    }
    return false;
  }, above);
}
async function removeFromPlaylist(pid, id) {
  const p = PLAYLISTS.find((x) => String(x.id) === String(pid));
  if (!p) return;
  try {
    await send(`api/playlists/${p.id}`, { items: p.items.filter((x) => x !== id) }, "PUT");
    await loadPlaylists();
    toast(tr("toast.removed_from", { name: esc(p.name) }), false, 2200);
    if ((VIEW.name === "lista" && String(VIEW.arg) === String(p.id)) || VIEW.name === "listas") render(true);
  } catch (e) { toast(esc(e.message), true); }
}
// Botón de la barra de abajo: la canción que suena, a una playlist.
function updatePlAddBtn() {
  const b = $("#b-pladd");
  if (!b) return;
  const t = P.cur;
  const where = t && !t.local ? PLAYLISTS.filter((p) => p.items.includes(t.id)).map((p) => p.name) : [];
  b.hidden = !t || !!t.local;
  b.classList.toggle("on", where.length > 0);
  b.title = where.length ? tr("band.pl_in", { where: where.join(", ") }) : tr("band.pl_add");
}
$("#b-pladd").addEventListener("click", (e) => {
  if (!P.cur || P.cur.local) return;
  if (!menu.hidden && menu.dataset.src === "band") { closeMenu(); return; }
  const r = $("#b-pladd").getBoundingClientRect();
  listMenu(r.left - 10, r.top - 10, [P.cur.id], true);
  menu.dataset.src = "band";
});

// ------------------------------------------------- clics en la biblioteca ---
function viewIds() { return (VIEW.list || []).map((t) => t.id); }
function folderIds(path) {
  const out = [];
  const walk = (p) => {
    const n = L.folders.get(p);
    if (!n) return;
    out.push(...n.tracks.map((t) => t.id));
    [...n.subs].sort((a, b) => a.localeCompare(b, "es", { numeric: true })).forEach(walk);
  };
  walk(path);
  return out;
}
$("#view").addEventListener("click", async (e) => {
  const actEl = e.target.closest("[data-act]");
  const act = actEl?.dataset.act;
  const row = e.target.closest(".tr");
  const tlEl = e.target.closest("[data-tl]");
  const tl = tlEl ? TLS[+tlEl.dataset.tl] : null;
  if (act === "more" && row && tl) {
    const r = actEl.getBoundingClientRect();
    trackMenu(r.left - 200, r.bottom + 4, [row.dataset.id], { playlist: VIEW.playlist, index: +row.dataset.i });
    return;
  }
  if (row && tl && !e.target.closest("button")) {
    playIds(tl.items.map((t) => t.id), +row.dataset.i);
    return;
  }
  const pr = e.target.closest(".pr[data-add]");
  if (pr) { if (!pr.classList.contains("in")) { pr.classList.add("in"); quickAdd([pr.dataset.add]); } return; }
  const card = e.target.closest(".ac");
  if (card && card.dataset.pl) {
    const p = PLAYLISTS.find((x) => String(x.id) === card.dataset.pl);
    if (act === "play-pl" && p) playIds(p.items.filter((x) => L.byId.has(x)), 0);
    else if (!act) location.hash = `#/lista/${card.dataset.pl}`;
    return;
  }
  if (act === "play-album" && card) { const a = L.albumMap.get(card.dataset.alb); if (a) playIds(a.tracks.map((t) => t.id)); return; }
  if (card && !act) { location.hash = `#/album/${encodeURIComponent(card.dataset.alb)}`; return; }
  const go = e.target.closest("[data-go]");
  if (go && !act) { location.hash = go.dataset.go; return; }
  switch (act) {
    case "back": history.length > 1 ? history.back() : (location.hash = "#/"); break;
    case "sort": store.set(`sort.${actEl.dataset.k}`, actEl.dataset.v); render(true); break;
    case "play-view": playIds(viewIds(), 0); break;
    case "shuffle-list": shuffleIds(viewIds()); break;
    case "shuffle-all": shuffleIds(L.tracks.map((t) => t.id)); break;
    case "queue-view": addQueue(viewIds()); break;
    case "list-view": { const r = actEl.getBoundingClientRect(); listMenu(r.left, r.bottom + 6, viewIds()); break; }
    case "play-folder": playIds(folderIds(VIEW.folder), 0); break;
    case "shuffle-folder": shuffleIds(folderIds(VIEW.folder)); break;
    case "queue-folder": addQueue(folderIds(VIEW.folder)); break;
    case "pick-folder": openSettings("carpeta"); break;
    case "new-list": {
      const n = await ask(tr("pls.new"), tr("pl.name"));
      if (n) {
        const p = await createPlaylist(n);
        if (p) { PLADD = { pid: p.id, q: "" }; location.hash = `#/lista/${p.id}`; setTimeout(() => $("#pl-q")?.focus(), 80); }
      }
      break;
    }
    case "pl-add-toggle": {
      const p = VIEW.playlist;
      if (!p) break;
      PLADD = PLADD.pid === p.id ? { pid: null, q: "" } : { pid: p.id, q: "" };
      render(true);
      if (PLADD.pid) $("#pl-q")?.focus();
      break;
    }
    case "pl-add-all": {
      const p = VIEW.playlist;
      if (!p) break;
      const inList = new Set(p.items);
      quickAdd(addMatches(PLADD.q).map((t) => t.id).filter((x) => !inList.has(x)));
      break;
    }
    case "list-copy": { const n = await ask(tr("pl.save_as"), tr("pl.name"), SMART[VIEW.arg]?.name || tr("pl.my")); if (n) createPlaylist(n, viewIds()); break; }
    case "list-rename": {
      const p = VIEW.playlist;
      const n = await ask(tr("pl.rename"), tr("pl.name"), p.name);
      if (n && n !== p.name) { await send(`api/playlists/${p.id}`, { name: n }, "PUT"); await loadPlaylists(); render(true); }
      break;
    }
    case "list-delete": {
      const p = VIEW.playlist;
      if (await ask(tr("pl.delete_q"), tr("pl.delete_msg", { name: esc(p.name) }), "", true)) {
        await api(`api/playlists/${p.id}`, { method: "DELETE" });
        await loadPlaylists();
        location.hash = "#/listas";
      }
      break;
    }
    default: break;
  }
});
$("#view").addEventListener("contextmenu", (e) => {
  const row = e.target.closest(".tr");
  const card = e.target.closest(".ac");
  if (row && e.target.closest("[data-tl]")) {
    e.preventDefault();
    trackMenu(e.clientX, e.clientY, [row.dataset.id], { playlist: VIEW.playlist, index: +row.dataset.i });
  } else if (card && card.dataset.pl) {
    e.preventDefault();
    const p = PLAYLISTS.find((x) => String(x.id) === card.dataset.pl);
    const ids = p ? p.items.filter((x) => L.byId.has(x)) : [];
    if (ids.length) trackMenu(e.clientX, e.clientY, ids);
  } else if (card && card.dataset.alb) {
    e.preventDefault();
    const a = L.albumMap.get(card.dataset.alb);
    if (a) trackMenu(e.clientX, e.clientY, a.tracks.map((t) => t.id));
  }
});
dragSort($("#view"), ".tr[draggable=true]", (from, to, after) => {
  const p = VIEW.playlist;
  if (!p) return;
  const list = VIEW.list.map((t) => t.id);
  const i = +from.dataset.i;
  let j = +to.dataset.i;
  const [id] = list.splice(i, 1);
  if (j > i) j--;
  list.splice(after ? j + 1 : j, 0, id);
  const missing = p.items.filter((x) => !L.byId.has(x));
  savePlaylistItems(p, [...list, ...missing]);
});

// ------------------------------------------------------------- búsqueda ---
const q = $("#q");
let beforeSearch = null;
q.addEventListener("input", debounce(() => {
  const v = q.value.trim();
  if (v) {
    if (VIEW.name !== "buscar") { beforeSearch = location.hash || "#/"; location.hash = `#/buscar/${encodeURIComponent(v)}`; }
    else { history.replaceState(null, "", `#/buscar/${encodeURIComponent(v)}`); render(); }
  } else if (VIEW.name === "buscar") { location.hash = beforeSearch || "#/"; }
}, 160));
q.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { q.value = ""; q.dispatchEvent(new Event("input")); q.blur(); }
  if (e.key === "Enter") { const first = VIEW.list && VIEW.list[0]; if (first) playIds(viewIds(), 0); }
});

// --------------------------------------------------------- ediciones (UI) ---
function edSwatch(k) {
  const e = EDS[k];
  if (k.startsWith("auto")) {
    const dark = k === "auto-noche";
    return `<button class="ed${S.edition === k ? " on" : ""}" data-ed="${k}" style="background:${dark ? "#13161d" : "#efe8dc"};color:${dark ? "#ece6d9" : "#1c1813"}"><span class="auto-ring"></span><b>${e.name}</b><span style="font:300 10.5px/1.15 Jost">${e.desc}</span></button>`;
  }
  return `<button class="ed${S.edition === k ? " on" : ""}" data-ed="${k}" style="background:${e.field};color:${e.ink}"><b>${e.name}</b><span><i style="background:${e.v1}"></i><i style="background:${e.v2}"></i></span></button>`;
}
function edPicker() { return `<div class="eds">${Object.keys(EDS).map(edSwatch).join("")}</div>`; }
$("#b-ed").addEventListener("click", () => {
  const pop = $("#pop-ed");
  if (!pop.hidden) { pop.hidden = true; return; }
  pop.innerHTML = `<h3>${tr("set.edition")}</h3>${edPicker()}`;
  pop.hidden = false;
  const r = $("#b-ed").getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  pop.style.left = `${clamp(r.right - pop.offsetWidth, 8, innerWidth - pop.offsetWidth - 8)}px`;
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest(".ed[data-ed]");
  if (!b) return;
  const ed = b.dataset.ed;
  $$(".ed").forEach((x) => x.classList.toggle("on", x.dataset.ed === ed));
  S.edition = ed;
  if (ed.startsWith("auto")) updateAutoFromCover(P.cur); else applyEdition();
  saveSettings({ edition: ed });
});

// ----------------------------------------------------------------- visual ---
const VMODES = ["halo", "aurora", "trama", "cresta", "apagado"];
function setVisual(m, save = true) {
  S.visual = m;
  Vis.setMode(m);
  stageSide();
  updateCenter();
  $$(".vm").forEach((x) => x.classList.toggle("on", x.dataset.vm === m));
  if (save) saveSettings({ visual: m });
}
$("#b-vis").addEventListener("click", () => {
  const m = VMODES[(VMODES.indexOf(S.visual) + 1) % VMODES.length];
  setVisual(m);
  toast(`${tr("vis.toast", { name: KANJI[m][1] })} <span class="jp">${KANJI[m][0]}</span>`, false, 1500);
});

// -------------------------------------------------------------- escenario ---
function toggleStage(force) {
  const b = document.body;
  if (innerWidth <= 900) { b.classList.toggle("show-stage", force); }
  else b.classList.toggle("escenario", force);
  const on = b.classList.contains("escenario") || b.classList.contains("show-stage");
  $("#b-stage use").setAttribute("href", on ? "#i-compress" : "#i-expand");
  setTimeout(() => { fitTitle(); updateCenter(); }, 20);
  setTimeout(() => { fitTitle(); updateCenter(); }, 720);
}
$("#b-stage").addEventListener("click", () => toggleStage());
let idleT;
document.addEventListener("pointermove", () => {
  document.body.classList.remove("idle");
  clearTimeout(idleT);
  idleT = setTimeout(() => { if (document.body.classList.contains("escenario")) document.body.classList.add("idle"); }, 3500);
});

// ----------------------------------------------------------------- fondo ---
function applyFondo() {
  const b = document.body;
  const fig = $("#bg-fig"), amb = $("#bg-amb");
  const has = FONDO.custom;
  const asFig = has && S.bg_mode === "figura";
  b.classList.toggle("has-fig", asFig);
  b.classList.toggle("amb", has && S.bg_mode === "ambiente");
  if (asFig) {
    if (fig.getAttribute("src") !== FONDO.url) fig.src = FONDO.url;
    fig.hidden = false;
    fig.className = "bg-fig " + (S.bg_side || "derecha");
  } else { fig.hidden = true; fig.removeAttribute("src"); }
  amb.style.backgroundImage = has && S.bg_mode === "ambiente" ? `url("${FONDO.url}")` : "";
  document.documentElement.style.setProperty("--fig-op", S.bg_opacity);
  document.documentElement.style.setProperty("--amb-op", S.bg_opacity * 0.6);
  updateCenter();
}

// --------------------------------------------------------------- ajustes ---
const seg = (key, opts) => `<span class="seg" data-seg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(S[key]) === String(v) ? "on" : ""}">${l}</button>`).join("")}</span>`;
async function openSettings(focus) {
  const d = $("#settings");
  let info = null;
  try { info = await api("api/info"); } catch (_) { /* */ }
  const vm = (k, desc) => `<button class="vm${S.visual === k ? " on" : ""}" data-vm="${k}"><em class="jp">${KANJI[k][0]}</em><b>${KANJI[k][1]}</b><span>${desc}</span></button>`;
  d.innerHTML = `<div class="sh-head"><div><div class="kicker">${esc(L.name.toLowerCase())}</div><h2>${tr("set.title")}</h2><p>${tr("set.saved")}</p></div>
    <button class="ib" data-close title="${tr("close")}">${icon("close")}</button></div>
  <div class="sh-body">
    <section class="sh-sec" id="sec-carpeta"><h3>${tr("set.folder")}</h3>
      <p class="fs-now" id="fs-now"></p>
      <form class="fs-go" id="fs-form" autocomplete="off"><input id="fs-path" placeholder="${esc(tr("set.folder_ph"))}" spellcheck="false" aria-label="${tr("set.folder_aria")}"><button class="chip" type="submit"><i></i>${tr("set.go")}</button></form>
      <div class="fs-list" id="fs-list"></div>
      <div class="fs-foot"><span id="fs-info"></span><button class="chip solid" id="fs-use" type="button"><i></i>${tr("set.use")}</button></div>
    </section>
    <section class="sh-sec"><h3>${tr("set.edition")}</h3>${edPicker()}</section>
    <section class="sh-sec"><h3>${tr("set.visual")}</h3>
      <div class="vis-modes">${["halo", "aurora", "trama", "cresta", "apagado"].map((k) => vm(k, tr(`set.vm_${k}`))).join("")}</div>
      <div class="sh-row"><label>${tr("set.intensity")}<small>${tr("set.intensity_s")}</small></label><input type="range" id="st-int" min="0.2" max="2" step="0.05" value="${S.intensity}"></div>
      <div class="sh-row"><span>${tr("set.quality")}<small>${tr("set.quality_s")}</small></span>${seg("quality", [["auto", tr("set.q_auto")], ["alta", tr("set.q_high")], ["baja", tr("set.q_low")]])}</div>
    </section>
    <section class="sh-sec"><h3>${tr("set.bg")}</h3>
      <div class="bgbox">
        <label class="bg-prev" id="bg-drop">${FONDO.custom ? `<img src="${FONDO.url}" alt="">` : tr("set.bg_drop")}<input type="file" id="bg-file" accept="image/*" hidden></label>
        <div>
          <div class="sh-row"><span>${tr("set.bg_mode")}<small>${tr("set.bg_mode_s")}</small></span>${seg("bg_mode", [["figura", tr("set.bg_fig")], ["ambiente", tr("set.bg_amb")]])}</div>
          <div class="sh-row"><span>${tr("set.bg_side")}</span>${seg("bg_side", [["izquierda", tr("set.left")], ["centro", tr("set.center")], ["derecha", tr("set.right")]])}</div>
          <div class="sh-row"><label>${tr("set.opacity")}</label><input type="range" id="st-op" min="0.1" max="1" step="0.05" value="${S.bg_opacity}"></div>
          <div class="sh-row"><span>${tr("set.flat")}<small id="bg-flat-note">${FONDO.flat ? tr("set.flat_found", { swatch: `<span class="swatch" style="background:${FONDO.color}"></span>` }) : tr("set.flat_only")}</small></span>${FONDO.flat ? `<span class="seg" id="bg-flat"><button data-v="1" class="${FONDO.quitar ? "on" : ""}">${tr("set.yes")}</button><button data-v="0" class="${FONDO.quitar ? "" : "on"}">${tr("set.no")}</button></span>` : ""}</div>
          <div class="chips" style="margin-top:10px"><button class="chip" id="bg-pick"><i></i>${tr("set.pick")}</button>${FONDO.custom ? `<button class="chip" id="bg-reset"><i></i>${tr("set.reset")}</button>` : ""}</div>
          <div class="bg-msg" id="bg-msg"></div>
        </div>
      </div>
    </section>
    <section class="sh-sec"><h3>${tr("set.sound")}</h3>
      <div class="sh-row"><span>${tr("set.rg")}<small>${tr("set.rg_s")}${L.hasRG ? "" : tr("set.rg_none")}</small></span>${seg("rg", [["track", tr("set.rg_track")], ["album", tr("set.rg_album")], ["off", tr("set.rg_off")]])}</div>
    </section>
    <section class="sh-sec"><h3>${tr("set.library")}</h3>
      ${info ? `<dl class="info-grid"><dt>${tr("set.songs")}</dt><dd>${num(info.tracks)} · ${num(info.hours)} h · ${num(info.gb)} GB</dd>
        <dt>${tr("set.last_scan")}</dt><dd>${info.status.last ? new Date(info.status.last * 1000).toLocaleString(LOCALE) : tr("set.in_progress")}${info.status.took ? ` (${info.status.took} s)` : ""}</dd>
        <dt>${tr("set.conversions")}</dt><dd>${tr("set.conv_val", { files: plural(info.cache.files, "n.files"), mb: num(info.cache.mb), max: num(info.cache.max_mb) })}</dd></dl>` : ""}
      <div class="chips" style="margin-top:14px"><button class="chip" id="st-rescan"><i></i>${tr("set.rescan")}</button><button class="chip" id="st-cache"><i></i>${tr("set.clear_cache")}</button></div>
    </section>
    <section class="sh-sec"><h3>${tr("set.keys")}</h3>
      <ul class="keys">${[[tr("key.space"), "play"], ["← →", "seek"], ["shift ← →", "prevnext"], ["↑ ↓", "volume"], ["M", "mute"], ["S", "shuffle"], ["R", "repeat"],
        ["V", "visual"], ["F", "stage"], ["shift F", "full"], ["Q", "queue"], ["L", "lyrics"], ["P", "pl"], ["/", "search"], ["esc", "close"]]
        .map(([k, a]) => `<li><kbd>${k}</kbd>${tr(`key.${a}`)}</li>`).join("")}</ul>
    </section>
  </div>`;
  if (!d.open) d.showModal();
  wireSettings(d);
  wireFolderPicker(d, info);
  if (focus === "carpeta") $("#sec-carpeta", d).scrollIntoView({ block: "start" });
}

// Explorador de carpetas del equipo: navega por los discos o pega la ruta como la ves en Windows.
function wireFolderPicker(d, info) {
  const list = $("#fs-list", d), input = $("#fs-path", d), use = $("#fs-use", d), now = $("#fs-now", d);
  let cur = "", shown = "";
  const st = info || STATUS;
  now.innerHTML = st.chosen
    ? `${tr("fs.now", { lib: esc(st.library) })}${st.ok ? (info ? ` · ${plural(info.tracks, "n.songs")}` : "") : tr("fs.missing")}`
    : tr("fs.none");
  async function go(path) {
    list.classList.add("loading");
    let r;
    try { r = await api(`api/fs?path=${encodeURIComponent(path)}`); }
    catch (err) { list.classList.remove("loading"); $("#fs-info", d).innerHTML = `<span class="bad">${esc(err.message)}</span>`; return; }
    list.classList.remove("loading");
    cur = r.path; shown = r.display; input.value = r.display;
    const rows = [];
    if (r.parent !== null) rows.push(`<button type="button" class="fs-row up" data-path="${esc(r.parent)}">${icon("back")}<span>${tr("fs.up")}</span></button>`);
    rows.push(...r.dirs.map((x) => `<button type="button" class="fs-row" data-path="${esc(x.path)}">${icon(r.drives ? "disc" : "folder")}<span>${esc(x.name)}</span></button>`));
    if (!r.dirs.length) rows.push(`<p class="fs-empty">${tr("fs.no_more")}</p>`);
    list.innerHTML = rows.join("");
    list.scrollTop = 0;
    $("#fs-info", d).innerHTML = r.root ? tr(r.drives ? "fs.pick_drive" : "fs.pick_folder")
      : r.current ? tr("fs.current")
      : r.songs ? tr("fs.audio_here", { files: plural(r.songs, "n.audio_files") })
      : tr("fs.no_audio");
    use.disabled = r.root;
  }
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-path]"); if (b) go(b.dataset.path); });
  $("#fs-form", d).addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) go(input.value.trim()); });
  use.addEventListener("click", async () => {
    const typed = input.value.trim();
    use.disabled = true;
    try {
      const r = await send("api/carpeta", { library: typed && typed !== shown ? typed : cur }, "PUT");
      STATUS = { ...STATUS, ...r, scanning: true, total: 0, done: 0 };
      d.close();
      toast(tr("fs.ready", { lib: esc(r.library) }));
      if (["album", "artista", "carpeta", "lista", "buscar"].includes(VIEW.name)) location.hash = "#/albumes";
      await refreshLibrary();
      if (P.cur && !P.cur.local && !L.byId.has(P.cur.id)) setState(tr("state.outside"));
      pollSoon();
    } catch (err) {
      use.disabled = false;
      $("#fs-info", d).innerHTML = `<span class="bad">${esc(err.message)}</span>`;
    }
  });
  go(st.library_host && st.ok ? st.library_host : "");
}
function wireSettings(d) {
  $("[data-close]", d).onclick = () => d.close();
  d.onclick = (e) => { if (e.target === d) d.close(); };
  $$(".vm", d).forEach((b) => (b.onclick = () => setVisual(b.dataset.vm)));
  $("#st-int", d).oninput = (e) => { S.intensity = +e.target.value; Vis.setIntensity(S.intensity); };
  $("#st-int", d).onchange = () => saveSettings({ intensity: S.intensity });
  $("#st-op", d).oninput = (e) => { S.bg_opacity = +e.target.value; applyFondo(); };
  $("#st-op", d).onchange = () => saveSettings({ bg_opacity: S.bg_opacity });
  $$("[data-seg]", d).forEach((sg) => sg.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const key = sg.dataset.seg;
    $$("button", sg).forEach((x) => x.classList.toggle("on", x === b));
    S[key] = b.dataset.v;
    if (key === "quality") Vis.setQuality(S.quality);
    if (key === "rg") applyRG();
    if (key.startsWith("bg_")) applyFondo();
    saveSettings({ [key]: b.dataset.v });
  }));
  const msg = (m, err) => { const el = $("#bg-msg", d); el.innerHTML = m; el.classList.toggle("err", !!err); };
  const drop = $("#bg-drop", d);
  const upload = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return msg(tr("bg.not_image"), true);
    drop.classList.add("busy");
    try {
      const fd = new FormData();
      fd.append("imagen", file);
      FONDO = await api("api/fondo", { method: "POST", body: fd });
      applyFondo();
      await openSettings();
      msg(FONDO.flat ? tr("bg.flat_done", { swatch: `<span class="swatch" style="background:${FONDO.color}"></span>` }) : tr("bg.done"));
    } catch (err) { msg(esc(err.message), true); }
    finally { drop.classList.remove("busy"); }
  };
  $("#bg-file", d).onchange = (e) => upload(e.target.files[0]);
  $("#bg-pick", d).onclick = () => $("#bg-file", d).click();
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => upload(e.dataTransfer.files[0]));
  const flat = $("#bg-flat", d);
  if (flat) flat.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    try {
      FONDO = await send("api/fondo", { quitar: b.dataset.v === "1" }, "PUT");
      $$("button", flat).forEach((x) => x.classList.toggle("on", x === b));
      const img = $("img", drop);
      if (img) img.src = FONDO.url;
      applyFondo();
      msg(tr(FONDO.quitar ? "bg.flat_on" : "bg.flat_off"));
    } catch (err) { msg(esc(err.message), true); }
  };
  const reset = $("#bg-reset", d);
  if (reset) reset.onclick = async () => {
    if (!(await ask(tr("bg.reset_q"), tr("bg.reset_msg"), "", true))) return;
    try {
      FONDO = await api("api/fondo", { method: "DELETE" });
      applyFondo();
      await openSettings();
      msg(tr("bg.reset_done"));
    } catch (err) { msg(esc(err.message), true); }
  };
  $("#st-rescan", d).onclick = async () => { await send("api/rescan"); toast(tr("toast.rescan")); pollSoon(); };
  $("#st-cache", d).onclick = async () => { await send("api/cache/clear"); toast(tr("toast.cache")); openSettings(); };
}
$("#b-set").addEventListener("click", () => openSettings());
$("#b-lang").addEventListener("click", () => setLang(LANG === "es" ? "en" : "es"));

// los deslizadores pintan su parte llena
const paintRange = (r) => r.style.setProperty("--p", `${((r.value - (r.min || 0)) / ((r.max || 1) - (r.min || 0))) * 100}%`);
document.addEventListener("input", (e) => { if (e.target.type === "range") paintRange(e.target); });
new MutationObserver(() => $$('input[type=range]').forEach(paintRange)).observe($("#settings"), { childList: true });

// ------------------------------------------------------------- teclado ---
document.addEventListener("keydown", (e) => {
  const tag = (e.target.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || e.target.isContentEditable) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if ($("#settings").open || $("#ask").open) return;
  const k = e.key;
  if (k === " ") { e.preventDefault(); if (e.target.closest && e.target.closest("button, a")) e.target.blur(); togglePlay(); }
  else if (k === "ArrowRight" && e.shiftKey) next(false);
  else if (k === "ArrowLeft" && e.shiftKey) prev();
  else if (k === "ArrowRight") { e.preventDefault(); audio.currentTime = Math.min((audio.duration || 0) - 0.2, audio.currentTime + 5); }
  else if (k === "ArrowLeft") { e.preventDefault(); audio.currentTime = Math.max(0, audio.currentTime - 5); }
  else if (k === "ArrowUp") { e.preventDefault(); P.volume = clamp(P.volume + 0.05, 0, 1); P.muted = false; applyVolume(); saveState(); }
  else if (k === "ArrowDown") { e.preventDefault(); P.volume = clamp(P.volume - 0.05, 0, 1); applyVolume(); saveState(); }
  else if (k === "m" || k === "M") { P.muted = !P.muted; applyVolume(); saveState(); }
  else if (k === "s" || k === "S") toggleShuffle();
  else if (k === "r" || k === "R") cycleRepeat();
  else if (k === "v" || k === "V") $("#b-vis").click();
  else if (k === "F" && e.shiftKey) {
    if (document.fullscreenElement) document.exitFullscreen(); else { document.documentElement.requestFullscreen?.(); toggleStage(true); }
  }
  else if (k === "f") toggleStage();
  else if (k === "q" || k === "Q") openPanel("cola");
  else if (k === "l" || k === "L") openPanel("letra");
  else if (k === "p" || k === "P") $("#b-pladd").click();
  else if (k === "/") { e.preventDefault(); q.focus(); }
  else if (k === "Escape") {
    if (!menu.hidden) closeMenu();
    else if (!$("#pop-ed").hidden) $("#pop-ed").hidden = true;
    else if ($("#queue").classList.contains("open")) $("#queue").classList.remove("open");
    else if ($("#pl-add")) { PLADD = { pid: null, q: "" }; render(true); }
    else if (document.body.classList.contains("escenario")) toggleStage(false);
  }
});

// ------------------------------------------------- archivos arrastrados ---
const AUDIO_RE = /\.(mp3|flac|ogg|oga|opus|m4a|aac|wav|webm|weba)$/i;
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragenter", (e) => { if (hasFiles(e) && !$("#settings").open) { dragDepth++; document.body.classList.add("dragging"); } });
window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener("drop", (e) => {
  if (!hasFiles(e) || $("#settings").open) return;
  e.preventDefault();
  dragDepth = 0; document.body.classList.remove("dragging");
  const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("audio/") || AUDIO_RE.test(f.name));
  if (!files.length) { toast(tr("drop.not_audio"), true); return; }
  const ids = files.map((f) => {
    const id = `local:${Math.random().toString(36).slice(2, 10)}`;
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    const stem = f.name.replace(/\.[^.]+$/, "");
    const [artist, title] = stem.includes(" - ") ? stem.split(" - ", 2) : ["", stem];
    P.locals.set(id, { id, local: true, title: title.trim(), artist: artist.trim() || tr("drop.local"), album: "", ext, codec: ext, duration: 0, url: URL.createObjectURL(f), cover: "" });
    return id;
  });
  if (P.idx < 0) setQueue(ids, 0, true);
  else { P.queue.splice(P.idx + 1, 0, ...ids); P.idx++; load(true); renderQueue(); }
  toast(tr("drop.queued", { files: plural(ids.length, "n.files") }));
});

// ------------------------------------------------------- sondeo / arranque ---
let STATUS = { scanning: false };
let pollT;
async function poll() {
  clearTimeout(pollT);
  try {
    STATUS = await api("api/status");
    if (STATUS.version !== L.version) await refreshLibrary();
    else if (STATUS.scanning && ["albumes", "canciones", "carpetas"].includes(VIEW.name)) {
      const sb = $(".scanbar");
      if (sb) sb.outerHTML = scanNote(); else render(true);
    } else if (!L.tracks.length && !$("#settings").open) render(true);
  } catch (_) { /* servidor reiniciando */ }
  pollT = setTimeout(poll, STATUS.scanning ? 2500 : document.hidden ? 60000 : 20000);
}
const pollSoon = () => setTimeout(poll, 1200);
async function refreshLibrary() {
  const d = await api("api/library");
  const curId = P.cur && !P.cur.local ? P.cur.id : null;
  buildLibrary(d);
  if (curId) {
    const t = L.byId.get(curId);
    if (t) { P.cur = t; } // misma canción, datos frescos
  }
  if (!$("#menu").hidden || document.querySelector(".tr.dragging")) return;
  render(true);
  if (!P.cur) renderStage(null, false);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });

Vis.onFrame(() => {
  paintProgress();
  paintLyrics();
});

async function init() {
  const okGL = Vis.init($("#vis"));
  const [settings, fondo, lib, status] = await Promise.all([
    api("api/settings").catch(() => S), api("api/fondo").catch(() => FONDO), api("api/library"),
    api("api/status").catch(() => STATUS), loadPlaylists(),
  ]);
  S = settings; FONDO = fondo; STATUS = status;
  buildLibrary(lib);
  if (!okGL) S.visual = "apagado";
  Vis.setMode(S.visual);
  Vis.setIntensity(S.intensity);
  Vis.setQuality(S.quality);
  applyEdition();
  applyFondo();
  updateCenter(true);
  render();
  renderStage(null, false);
  restoreState();
  if (!P.cur) onTrackChange(null);
  updateFavBtn();
  pollT = setTimeout(poll, STATUS.scanning ? 2000 : 15000);
  if (!STATUS.chosen) setTimeout(() => openSettings("carpeta"), 400);
  window.addEventListener("resize", debounce(() => { fitTitle(); updateCenter(); }, 80));
  new ResizeObserver(debounce(() => { fitTitle(); updateCenter(); }, 60)).observe($("#stage"));
  if (document.fonts) document.fonts.ready.then(() => fitTitle());
}
init().catch((e) => { console.error(e); toast(tr("init.fail", { msg: esc(e.message) }), true, 10000); });
