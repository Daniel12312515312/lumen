// liquid-glass.js - real liquid glass for the web, from the Prism music app. One file, no dependencies, ES module.
//   import { liquidGlass } from "./liquid-glass.js"; liquidGlass();   // then put data-glass="button|pill|bar|lens|sheet" on any element
// The same file also runs as its own Web Worker (it builds the displacement maps off the main thread).
// Tune the look by editing the LG presets below (or mutate the exported LG object before calling liquidGlass()).
const IOR = 1.5;
export const LG = {
  // bez: bezel width (CSS px, or a share of the short half-side when < 1); thick: glass height / bezel
  // blur: frost (px); bright: how much the glass darkens what is behind it; lift: light caught by the body (top, bottom)
  // dome: a lens all the way in, magnifying the middle 1/(1-dome)x; rim: the edge band where the outside sweeps in
  // (share of the half-side); disp: dispersion (rainbow fringes)
  button: { thick: 1.0, blur: 0,   sat: 1.12, bright: 1.0,  spec: 1.0,  lift: [0.085, 0.03], streak: 0.075, dome: 0.72, disp: 0.34, shade: 0.5, glow: 2.4 },
  pill:   { thick: 0.9, blur: 0,   sat: 1.08, bright: 1.05, spec: 0.85, lift: [0.08, 0.035], streak: 0.04,  dome: 0.62, disp: 0.3, shade: 0.4, glow: 2 },
  bar:    { thick: 1.0, blur: 0.6, sat: 1.15, bright: 0.92, spec: 0.9,  lift: [0.085, 0.03], streak: 0.025, dome: 0.8, disp: 0.34, shade: 0.48, glow: 2.4 },
  lens:   { thick: 1.0, blur: 0.6, sat: 1.12, bright: 0.84, spec: 0.9,  lift: [0.075, 0.02], streak: 0.025, dome: 0.8, disp: 0.34, shade: 0.48, glow: 2.4 },
  sheet:  { bez: 34,   thick: 0.95, blur: 3,   sat: 1.12, bright: 0.6,  spec: 0.85, lift: [0.07, 0.02],  streak: 0.018, pow: 2.0, out: 1, disp: 0 },
};
const EDGE = 1.7;   // px over which the refraction fades out at the very rim
// 1-D displacement profile for a glass of the given thickness, in units of the bezel width
const PROFILES = new Map();
const sq4 = x => Math.pow(1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 4), 0.25);
function lgProfile(thick) {
  let P = PROFILES.get(thick); if (P) return P;
  const N = 256;
  P = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const x = i / N, e = 0.001, xa = Math.max(0, x - e), xb = Math.min(1, x + e);
    const slope = thick * (sq4(xb) - sq4(xa)) / (xb - xa);              // dh/dx of the surface
    const t1 = Math.atan(slope), t2 = Math.asin(Math.sin(t1) / IOR);   // incidence, refraction (Snell)
    P[i] = thick * sq4(x) * Math.tan(t1 - t2);                         // lateral travel down to the backdrop
  }
  PROFILES.set(thick, P); return P;
}
const lgSlope = (thick, x) => { const e = 0.002; return thick * (sq4(x + e) - sq4(x - e)) / (2 * e); };
// everything that only depends on the distance in from the edge, sampled every 1/8 px across the bezel
const LINE_W = 1.05;
function lgTables(o, bev) {
  const P = lgProfile(o.thick), N = P.length - 1, R = 8, n = Math.ceil(bev * R) + 2;
  const D = new Float32Array(n), Ln = new Float32Array(n), In = new Float32Array(n), Gl = new Float32Array(n);
  let dmax = 0;
  for (let i = 0; i < n; i++) {
    const u = i / R; if (u >= bev) continue;
    const xb = u / bev, fi = xb * N, i0 = Math.min(N - 1, Math.floor(fi)), t = fi - i0;
    const ramp = u >= EDGE ? 1 : (u / EDGE) * (u / EDGE) * (3 - 2 * u / EDGE);
    if (o.dome) {
      // a lens all the way in: every point looks toward the middle by a share of its distance from it, so the
      // middle is magnified 1/(1-dome)x; the rim sweeps from the outside world into that over a band o.rim wide,
      // which stretches what is behind into streaks along the edge (the thick-acrylic look)
      const f = Math.pow(1 - xb, o.fall || 2.2);
      D[i] = o.dome * bev * f * ramp;
    } else D[i] = bev * (P[i0] * (1 - t) + P[i0 + 1] * t) * ramp * (o.pow || 1);     // refraction, px
    dmax = Math.max(dmax, D[i]);
    Ln[i] = Math.exp(-(u * u) / (LINE_W * LINE_W));                           // the thin bright edge
    In[i] = Math.exp(-Math.pow(Math.max(0, u - 2.2) / 1.8, 2)) * 0.55;        // a softer band just inside it
    Gl[i] = Math.pow(1 - xb, 2.2) * Math.min(1, lgSlope(o.thick, xb) / 4) * (o.glow || 1);    // glow where the surface tilts
  }
  return { D, Ln, In, Gl, R, n, dmax };
}
// how much of each rim term a normal gets, by dot(normal, light): key light from above and a little left, a weaker
// bounce from the bottom-right, close to nothing along the sides (512 steps)
const DIRK = 512, DIR = (() => {
  const a = new Float32Array(DIRK + 1), b = new Float32Array(DIRK + 1), c = new Float32Array(DIRK + 1);
  for (let k = 0; k <= DIRK; k++) {
    const dl = k / DIRK * 2 - 1, tl = Math.max(0, dl), br = Math.max(0, -dl);
    a[k] = 0.06 + 0.94 * Math.pow(tl, 2.0) + 0.36 * Math.pow(br, 2.4);
    b[k] = 0.03 + 0.5 * Math.pow(tl, 1.8) + 0.2 * Math.pow(br, 2.2);
    c[k] = 0.025 + 0.2 * Math.pow(tl, 1.3) + 0.1 * Math.pow(br, 1.6);
  }
  return { a, b, c };
})();
const LX = -0.6, LY = -0.8, NEUTRAL = 0xff008080; // R=G=128 (no displacement), B=0 (no light), A=255
function lgBevel(w, h, rad, o) {
  const hx = w / 2, hy = h / 2, short = Math.min(hx, hy), r = Math.min(rad, hx, hy);
  let bev = o.bez < 1 ? short * o.bez : o.bez;
  if (o.dome) return { hx, hy, r, bev: Math.max(3, Math.min(short * 0.98, o.bmax || 64)) };   // a lens all the way to the middle of bars and buttons, a wide rim band on big panels
  return { hx, hy, r, bev: Math.max(3, Math.min(bev, short * 0.92, r > 4 ? Math.max(r, short * 0.5) : bev)) };
}
// the refraction + rim map as RGBA pixels: R,G displacement, B rim light
function lgMap(w, h, rad, o, sc) {
  const W = Math.max(1, Math.round(w * sc)), H = Math.max(1, Math.round(h * sc));
  const { hx, hy, r, bev } = lgBevel(w, h, rad, o);
  const T = lgTables(o, bev), spec = o.spec * 255;
  const max = Math.max(0.5, T.dmax), k127 = 127 / max;
  const img = new ImageData(W, H), u32 = new Uint32Array(img.data.buffer);
  u32.fill(NEUTRAL);
  // only the bezel needs work: full rows near the top and bottom, side bands in between
  const edge = Math.max(r, bev) + 1, side = Math.min(W, Math.ceil((bev + 1) * sc));
  // signed distance to a rounded rect of corner radius rr, and its outward normal
  const sdf = (px, py, rr) => {
    const qx = Math.abs(px) - hx + rr, qy = Math.abs(py) - hy + rr;
    if (qx > 0 && qy > 0) { const L = Math.sqrt(qx * qx + qy * qy) || 1e-6; return [L - rr, (px < 0 ? -qx : qx) / L, (py < 0 ? -qy : qy) / L]; }
    return qx > qy ? [qx - rr, px < 0 ? -1 : 1, 0] : [qy - rr, 0, py < 0 ? -1 : 1];
  };
  // the lens bends along a rounder outline (corner radius at least the bezel), so its corners turn smoothly
  // instead of creasing where a side's normal meets the corner's; the rim light keeps the real outline
  const rB = o.dome ? Math.max(r, Math.min(bev, hx, hy)) : r;
  const px1 = (i, j) => {
    const px = (i + 0.5) / sc - hx, py = (j + 0.5) / sc - hy;
    const [d, nx0, ny0] = sdf(px, py, r);
    const u = d < 0 ? -d : 0;
    if (u >= bev) return NEUTRAL;
    const fi = u * T.R, i0 = fi | 0, t = fi - i0;
    const L = (a) => a[i0] + (a[i0 + 1] - a[i0]) * t;
    let m, nx = nx0, ny = ny0;
    // how far it bends comes from the real outline, so the corners get the full rim too; only the direction
    // comes from the rounder outline, which keeps the corners from creasing
    m = L(T.D);
    if (rB !== r) { const [, a2, b2] = sdf(px, py, rB); nx = a2; ny = b2; }
    const k = Math.round((nx0 * LX + ny0 * LY + 1) * 0.5 * DIRK);
    const s = L(T.Ln) * DIR.a[k] + L(T.In) * DIR.b[k] + L(T.Gl) * DIR.c[k];
    // rays bend inward, toward the thicker glass; o.out: the rim pulls in what lies just outside instead
    const sg = o.out ? 1 : -1;
    const R = Math.round(128 + sg * nx * m * k127), G = Math.round(128 + sg * ny * m * k127), B = Math.min(255, Math.round(s * spec));
    return (0xff000000 | (B << 16) | (G << 8) | R) >>> 0;
  };
  for (let j = 0; j < H; j++) {
    const py = (j + 0.5) / sc - hy, row = j * W;
    if (Math.abs(py) > hy - edge) { for (let i = 0; i < W; i++) u32[row + i] = px1(i, j); continue; }
    for (let i = 0; i < side; i++) u32[row + i] = px1(i, j);
    for (let i = Math.max(side, W - side); i < W; i++) u32[row + i] = px1(i, j);
  }
  return { img, scale: max * 255 / 127, bev };
}
// the light the body of the glass catches (low resolution, it is all soft): brighter at the top,
// plus a few faint wavy reflection streaks drawn as contour lines of a smooth noise field
function lgLight(w, h, rad, o, sc) {
  const ls = o.dome ? sc : Math.min(sc, Math.max(w, h) > 150 ? 0.5 : 1);
  const bevL = o.dome ? lgBevel(w, h, rad, o).bev : 0;
  const W = Math.max(1, Math.round(w * ls)), H = Math.max(1, Math.round(h * ls));
  const hx = w / 2, hy = h / 2, r = Math.min(rad, hx, hy);
  const img = new ImageData(W, H), dd = img.data;
  const seed = (Math.imul(w | 0, 73856093) ^ Math.imul(h | 0, 19349663)) | 0;
  const rnd = (i, j) => { let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + seed) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967295; };
  const vn = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = rnd(i, j), b = rnd(i + 1, j), c = rnd(i, j + 1), e = rnd(i + 1, j + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + e) * sx * sy;
  };
  const short = Math.min(w, h), F = 1 / Math.max(22, Math.min(short * 0.75, 150));   // one wave every ~F^-1 px
  const lw = Math.max(1.6, Math.min(4, short * 0.035)) * F * 0.9;                      // streak half-width, noise units
  const [lt, lb] = o.lift, st = o.streak;
  for (let j = 0; j < H; j++) {
    const y = (j + 0.5) / ls, py = y - hy, yn = y / h, lift = lt + (lb - lt) * yn * yn * (3 - 2 * yn);
    for (let i = 0; i < W; i++) {
      const x = (i + 0.5) / ls, px = x - hx;
      const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r;
      const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0, d = Math.min(Math.max(qx, qy), 0) + Math.sqrt(ox * ox + oy * oy) - r;
      const a = Math.min(1, Math.max(0, 0.5 - d));
      if (a <= 0) continue;
      if (o.shade) {
        const u = -d, L = Math.sqrt(ox * ox + oy * oy);
        let gx, gy; if (qx > 0 && qy > 0) { gx = (px < 0 ? -qx : qx) / L; gy = (py < 0 ? -qy : qy) / L; } else if (qx > qy) { gx = px < 0 ? -1 : 1; gy = 0; } else { gx = 0; gy = py < 0 ? -1 : 1; }
        const away = Math.max(0, -(gx * LX + gy * LY)), b1 = (u - bevL * 0.2) / Math.max(1.5, bevL * 0.16), b2 = (u - 2.6) / 1.15;
        const sh = o.shade * (Math.exp(-b1 * b1) * (0.4 + 0.6 * away) + 0.75 * Math.exp(-b2 * b2));
        dd[(j * W + i) * 4 + 1] = Math.min(255, Math.round(sh * a * 255));
      }
      const nx = x * F, ny = y * F;
      const fv = vn(nx * 0.55 + 51, ny * 0.55 + 9);
      if (fv < 0.45) { dd[(j * W + i) * 4] = Math.round(lift * a * 255); continue; }
      const n = vn(nx, ny) * 0.7 + vn(nx * 2.03 + 17.3, ny * 2.03 + 5.1) * 0.3;
      const s1 = (n - 0.5) / lw;
      const fade = fv < 0.45 ? 0 : fv > 0.8 ? 1 : ((fv - 0.45) / 0.35) * ((fv - 0.45) / 0.35) * (3 - 2 * (fv - 0.45) / 0.35);   // streaks come and go
      const streak = Math.exp(-s1 * s1) * fade;
      const v = (lift + st * streak) * a;
      const k = (j * W + i) * 4;
      dd[k] = Math.min(255, Math.round(v * 255)); dd[k + 3] = 255;
    }
  }
  for (let k = 3; k < dd.length; k += 4) dd[k] = 255;
  return img;
}
// both maps for one piece of glass: the refraction + rim map and the low-resolution light map
export function buildMaps(kind, w, h, rad, pressed, sc, preset) {
  let o = preset || LG[kind] || LG.bar;   // the preset travels with the job, so tuning LG on the main thread also reaches the worker
  // held down: the rim and the body catch about a third more light
  if (pressed) o = { ...o, spec: o.spec * 1.3, lift: o.lift.map(v => v * 1.45), streak: o.streak * 1.3 };
  const m = lgMap(w, h, rad, o, sc);
  return { m: m.img, l: lgLight(w, h, rad, o, sc), scale: m.scale, o };
}
// worker side: build, encode to PNG and send the blobs back
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const png = async (img) => { const c = new OffscreenCanvas(img.width, img.height); c.getContext('2d').putImageData(img, 0, 0); return c.convertToBlob({ type: 'image/png' }); };
  self.onmessage = async (e) => {
    const { id, kind, w, h, rad, pressed, sc, preset } = e.data;
    try {
      const r = buildMaps(kind, w, h, rad, pressed, sc, preset);
      const [mb, lb] = await Promise.all([png(r.m), png(r.l)]);
      self.postMessage({ id, mb, lb, scale: r.scale });
    } catch (er) { self.postMessage({ id, err: String(er && er.message || er) }); }
  };
}

// =====================================================================================================
// DOM side: turns every [data-glass] element into glass. Main thread only (never runs inside the worker).
//
// How it reaches the screen: each glass element gets `backdrop-filter: url(#lgN)`, an SVG filter made of
//   - feImage (displacement map: R,G = how far each pixel is bent, B = rim light)
//   - feImage (light map: body light + reflection streaks, G = inner shade)
//   - feDisplacementMap x3 (red, green and blue bend by slightly different amounts = rainbow fringes)
//   - feColorMatrix (tint), feComposite (rim, light, shade)
// so it bends the REAL page behind it (text, images, video, anything), not a screenshot of it.
// Chromium only (Chrome, Edge, Electron, Android WebView). Elsewhere you get the frosted-blur fallback in the CSS.
// =====================================================================================================
const SVGNS = 'http://www.w3.org/2000/svg';
const sameAdd = (a, b, res) => `<feComposite in="${a}" in2="${b}" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="${res}"/>`;
// red, green and blue bend by slightly different amounts, so strong refraction leaves rainbow fringes
function dispersion(scale, k) {
  const one = (c, f, mtx) => `<feDisplacementMap in="SourceGraphic" in2="m" scale="${(scale * f).toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="d${c}"/>
      <feColorMatrix in="d${c}" type="matrix" values="${mtx}" result="c${c}"/>`;
  return one('r', 1 - k, '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0') + one('g', 1, '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0') + one('b', 1 + k, '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0') +
    sameAdd('cr', 'cg', 'crg') + sameAdd('crg', 'cb', 'd0');
}
// the glass's own colour: a little saturation, and how much it darkens what is behind it
function lgTint(o) {
  const s = o.sat, b = o.bright, R = 0.2126, G = 0.7152, B = 0.0722, f = v => (v * b).toFixed(4);
  return [f(R + (1 - R) * s), f(G - G * s), f(B - B * s), 0, 0,
          f(R - R * s), f(G + (1 - G) * s), f(B - B * s), 0, 0,
          f(R - R * s), f(G - G * s), f(B + (1 - B) * s), 0, 0,
          0, 0, 0, 1, 0].join(' ');
}
const toURL = (c) => new Promise(res => { if (c.toBlob) c.toBlob(b => res(b ? URL.createObjectURL(b) : c.toDataURL()), 'image/png'); else res(c.toDataURL()); });
const canvasOf = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d', { willReadFrequently: true }).putImageData(img, 0, 0); return c; };

class GlassFilters {
  constructor(useWorker = true) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    this.defs = document.createElementNS(SVGNS, 'defs'); svg.append(this.defs); document.body.append(svg);
    this.svg = svg; this.made = new Map(); this.n = 0; this.jobs = new Map(); this.jn = 0;
    // the maps are built and PNG-encoded in a worker (this same file); if that cannot start (file://, old browser), on the main thread
    try {
      if (!useWorker) throw 0;
      this.worker = new Worker(import.meta.url, { type: 'module' });
      this.worker.onmessage = (e) => this.done(e.data);
      this.worker.onerror = () => this.noWorker();
    } catch { this.worker = null; }
  }
  noWorker() {
    if (!this.worker) return;
    try { this.worker.terminate(); } catch {}
    this.worker = null;
    const jobs = [...this.jobs.values()]; this.jobs.clear();
    for (const j of jobs) this.local(j);
  }
  local(j) {
    setTimeout(() => {
      const r = buildMaps(j.kind, j.w, j.h, j.rad, j.pressed, j.sc, j.preset);
      Promise.all([toURL(canvasOf(r.m)), toURL(canvasOf(r.l))]).then(([um, ul]) => this.make(j, um, ul, r.scale));
    }, 0);
  }
  done({ id, mb, lb, scale, err }) {
    const j = this.jobs.get(id); if (!j) return;
    this.jobs.delete(id);
    if (err) return this.local(j);
    this.make(j, URL.createObjectURL(mb), URL.createObjectURL(lb), scale);
  }
  make(j, um, ul, scale) {
    const { entry, key, w, h } = j, o = LG[j.kind] || LG.bar, sc = j.sc;
    if (this.made.get(key) !== entry) { for (const u of [um, ul]) if (u.startsWith('blob:')) URL.revokeObjectURL(u); return; }
    entry.urls = [um, ul];
    const f = document.createElementNS(SVGNS, 'filter');
    f.setAttribute('id', entry.id); f.setAttribute('color-interpolation-filters', 'sRGB');
    f.setAttribute('x', '0'); f.setAttribute('y', '0'); f.setAttribute('width', String(w)); f.setAttribute('height', String(h)); f.setAttribute('filterUnits', 'userSpaceOnUse');
    // frost after the bend: it also smooths the steps feDisplacementMap's nearest-pixel sampling leaves on curved edges
    const fr = Math.max(o.blur, 0.6 / sc);
    f.innerHTML = `<feImage href="${um}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>
      <feImage href="${ul}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="lm"/>
      ${o.disp ? dispersion(scale, o.disp) : `<feDisplacementMap in="SourceGraphic" in2="m" scale="${scale.toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="d0"/>`}
      <feGaussianBlur in="d0" stdDeviation="${fr.toFixed(2)}" edgeMode="duplicate" result="d"/>
      <feColorMatrix in="d" type="matrix" values="${lgTint(o)}" result="t"/>
      <feColorMatrix in="m" type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 1 0 0" result="s"/>
      <feColorMatrix in="lm" type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 1 0 0 0 0" result="l"/>
      <feColorMatrix in="lm" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0" result="sh"/>
      <feComposite in="sh" in2="t" operator="over" result="ts"/>
      ${sameAdd('s', 'l', 'sl')}${sameAdd('ts', 'sl', 'out')}`;
    this.defs.append(f);
    entry.ready = true;
    const waiters = entry.waiters || []; entry.waiters = [];
    for (const fn of waiters) fn();
  }
  // the filter id for this size, or null while its maps are still being built (then `onReady` is called)
  get(kind, w, h, rad, pressed, onReady) {
    const sc = Math.min(devicePixelRatio || 1, 2);   // the map at the screen's own resolution: crisp rims
    const key = `${kind}${pressed ? '+' : ''}-${w}x${h}-${Math.round(rad)}-${sc}`;
    const have = this.made.get(key);
    if (have) {
      this.made.delete(key); this.made.set(key, have);
      if (have.ready) return have.id;
      if (onReady) have.waiters.push(onReady);
      return null;
    }
    const entry = { id: 'lg' + (++this.n), ready: false, urls: [], waiters: onReady ? [onReady] : [] };
    this.made.set(key, entry);
    while (this.made.size > 64) {   // keep the newest 64 sizes
      const [k0, e0] = this.made.entries().next().value; this.made.delete(k0);
      const old = document.getElementById(e0.id); if (old) old.remove();
      for (const u of e0.urls) if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    }
    const j = { id: ++this.jn, entry, key, kind, w, h, rad, pressed, sc, preset: LG[kind] };
    if (this.worker) { this.jobs.set(j.id, j); this.worker.postMessage({ id: j.id, kind, w, h, rad, pressed, sc, preset: j.preset }); }
    else this.local(j);
    return null;
  }
}

// Chromium (Chrome, Edge, Electron, Android WebView) can use an SVG filter as backdrop-filter. Safari and Firefox cannot.
export const supportsLiquidGlass = () =>
  typeof CSS !== 'undefined' && /Chrome\/\d/.test(navigator.userAgent) && CSS.supports('backdrop-filter', 'url(#a)');

// liquidGlass()  -> finds every [data-glass="button|pill|bar|lens|sheet"] (now and later) and turns it into glass.
//   options.press   (default true)  buttons get class "pressed" while held, and catch more light
//   options.worker  (default true)  build the maps in a Web Worker made from this very file. Pass false when a bundler
//                   (Vite, webpack, Next...) has merged this file into a bundle: the maps are then built on the main thread.
// returns { refresh(), destroy(), supported }
export function liquidGlass(options = {}) {
  const root = document.documentElement;
  if (!supportsLiquidGlass()) { root.classList.add('lg-fallback'); return { supported: false, refresh() {}, destroy() {} }; }
  root.classList.add('lg-on');
  const F = new GlassFilters(options.worker !== false), state = new WeakMap();   // state: el -> { key, size, timer, tmp }
  const ro = new ResizeObserver(entries => { for (const e of entries) schedule(e.target); });
  const st = el => { let s = state.get(el); if (!s) state.set(el, s = {}); return s; };
  // a size that keeps changing (something animating its height) gets a map once it holds still
  function schedule(el) {
    const s = st(el);
    clearTimeout(s.timer);
    if (!s.key && !s.tmp) return apply(el);   // brand new: right now
    s.timer = setTimeout(() => apply(el), 90);
  }
  function clear(el) { const s = state.get(el); if (s && (s.key || s.tmp)) { el.style.backdropFilter = ''; s.key = s.tmp = null; } }
  function apply(el) {
    if (!el.isConnected) return;
    // glass inside glass gets no backdrop of its own (it would only double the cost)
    if (el.parentElement && el.parentElement.closest('[data-glass]')) return clear(el);
    const w = el.offsetWidth, h = el.offsetHeight; if (w < 2 || h < 2) return;
    const kind = LG[el.dataset.glass] ? el.dataset.glass : 'bar', s = st(el);
    const rs = getComputedStyle(el).borderTopLeftRadius; let rad = parseFloat(rs) || 0;
    if (rs.includes("%")) rad = rad / 100 * Math.min(w, h);   // border-radius: 50% etc.
    const pr = kind === 'button' && el.classList.contains('pressed');
    const key = `${kind}${pr ? '+' : ''}-${w}x${h}-${Math.round(rad)}-${devicePixelRatio}`;
    if (s.key === key) return;
    const id = F.get(kind, w, h, rad, pr, () => apply(el));
    if (!id) {
      // maps still on the way: the same frost and tint, without the bend, for those few frames
      if (!s.key && !s.tmp) { const o = LG[kind]; s.tmp = 1; el.style.backdropFilter = `blur(${o.blur}px) saturate(${o.sat}) brightness(${o.bright})`; }
      return;
    }
    s.key = key; s.tmp = null; el.style.backdropFilter = `url(#${id})`;
  }
  const watch = (n) => {
    if (n.nodeType !== 1) return;
    if (n.matches('[data-glass]')) { ro.observe(n); schedule(n); }
    for (const el of n.querySelectorAll('[data-glass]')) { ro.observe(el); schedule(el); }
  };
  watch(document.body);
  const mo = new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(watch);
      else if (m.target.matches && m.target.matches('[data-glass]')) { ro.observe(m.target); schedule(m.target); }
    }
  });
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-glass', 'class'] });
  let rt; const onResize = () => { clearTimeout(rt); rt = setTimeout(() => document.querySelectorAll('[data-glass]').forEach(schedule), 160); };
  addEventListener('resize', onResize);
  // held buttons catch more light (and zoom a touch less)
  const down = e => { const b = e.target.closest && e.target.closest('[data-glass="button"]'); if (b) b.classList.add('pressed'); };
  const up = () => document.querySelectorAll('[data-glass].pressed').forEach(b => b.classList.remove('pressed'));
  if (options.press !== false) { addEventListener('pointerdown', down, { passive: true }); addEventListener('pointerup', up, { passive: true }); addEventListener('pointercancel', up, { passive: true }); }
  return {
    supported: true,
    refresh() { document.querySelectorAll('[data-glass]').forEach(el => { const s = st(el); s.key = null; schedule(el); }); },
    destroy() {
      ro.disconnect(); mo.disconnect(); removeEventListener('resize', onResize); removeEventListener('pointerdown', down); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      document.querySelectorAll('[data-glass]').forEach(el => { el.style.backdropFilter = ''; }); F.svg.remove(); root.classList.remove('lg-on');
    },
  };
}
