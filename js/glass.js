// Liquid glass: elements with class "lg" really refract what scrolls behind them.
//
// How: Chromium can use an SVG filter as a backdrop-filter. For every glass size we draw a small
// displacement map (a rounded "lens" whose rim pulls the picture inwards), then the filter blurs
// the backdrop, boosts its colour and bends it through that map. With the rainbow rim on, the red,
// green and blue channels bend by slightly different amounts, like real glass.
// Everything here runs once per size (maps are cached); scrolling only re-runs the GPU filter.
// Browsers without SVG backdrop filters keep the plain frosted blur from the CSS.
import { store } from './util.js';

const NS = 'http://www.w3.org/2000/svg';
const UA = navigator.userAgent;
const chromium = /Chrome\/\d|Chromium\/\d/.test(UA) && !/Firefox\//.test(UA);

/** 'liquid' = the Prism engine (liquid-glass.js): a thick lens that really bends what moves behind it,
 *  'full' = bending + rainbow rim, 'prism' = a thick crystal lens: clear, the whole inside warps toward the rim with
 *  a loud rainbow split (the "prism warp" look), 'lite' = bending only, 'frost' = blur only */
export const GLASS_MODES = ['liquid', 'full', 'prism', 'lite', 'frost'];
// Rainbow is the look (the user prefers it to the Prism engine); one-time move off 'liquid', which was the default for a day
if (!store('lumen.glass2')) { if (store('lumen.glass') === 'liquid') store('lumen.glass', 'full'); store('lumen.glass2', 1); }
let mode = GLASS_MODES.includes(store('lumen.glass')) ? store('lumen.glass') : 'full';

let defs = null;
const filters = new Map(); // key → id
const els = new Set();
let ro = null, seq = 0;

function ensureDefs() {
  if (defs) return defs;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
  defs = document.createElementNS(NS, 'defs');
  svg.append(defs);
  document.body.prepend(svg);
  return defs;
}

/**
 * Displacement map for a w×h rounded rectangle (radius r) with a curved rim `bezel` px wide.
 * R/G hold the x/y offset (128 = none). Inside the rim the offset points inwards, strongest at the
 * very edge and fading to nothing — a convex lens edge, like the photos.
 */
function makeMap(w, h, r, bezel) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const hx = w / 2, hy = h / 2, rr = Math.min(r, hx, hy);
  const ix = hx - rr, iy = hy - rr;
  for (let y = 0; y < h; y++) {
    const py = y + .5 - hy, ay = Math.abs(py), qy = ay - iy;
    for (let x = 0; x < w; x++) {
      const px = x + .5 - hx, ax = Math.abs(px), qx = ax - ix;
      // signed distance to the rounded edge (negative inside) and the outward normal
      let dist, nx, ny;
      if (qx > 0 && qy > 0) {
        const L = Math.hypot(qx, qy) || 1;
        dist = L - rr; nx = qx / L; ny = qy / L;
      } else if (qx > qy) { dist = qx - rr; nx = 1; ny = 0; } else { dist = qy - rr; nx = 0; ny = 1; }
      const inset = -dist;
      let m = 0;
      if (inset < bezel) {
        const t = Math.max(0, inset) / bezel;           // 0 at the rim … 1 where the flat top starts
        m = Math.pow(1 - t, 2.2) * (.35 + .65 * (1 - t)); // steep at the rim like a squircle edge
      }
      const sx = px < 0 ? -1 : 1, sy = py < 0 ? -1 : 1;
      const i = (y * w + x) * 4;
      d[i] = 128 - nx * sx * m * 127;  // sample from further inside
      d[i + 1] = 128 - ny * sy * m * 127;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

/**
 * Prism map: a lens all the way in. Every point looks toward the middle by an amount that grows steeply toward
 * the rim, so what's behind is pulled in and stretched along the edges. Directions come from a rounder outline
 * (corner radius at least the lens width) so the corners turn smoothly instead of creasing.
 */
function makePrismMap(w, h, r, bev) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const hx = w / 2, hy = h / 2, rr = Math.min(r, hx, hy), rB = Math.min(Math.max(rr, bev), hx, hy);
  const ix = hx - rr, iy = hy - rr, jx = hx - rB, jy = hy - rB;
  for (let y = 0; y < h; y++) {
    const py = y + .5 - hy, ay = Math.abs(py);
    for (let x = 0; x < w; x++) {
      const px = x + .5 - hx, ax = Math.abs(px);
      // how far in from the real edge
      const qx = ax - ix, qy = ay - iy;
      let dist;
      if (qx > 0 && qy > 0) dist = Math.hypot(qx, qy) - rr; else dist = Math.max(qx, qy) - rr;
      // direction from the rounder outline
      const ux = ax - jx, uy = ay - jy;
      let nx, ny;
      if (ux > 0 && uy > 0) { const L = Math.hypot(ux, uy) || 1; nx = ux / L; ny = uy / L; } else if (ux > uy) { nx = 1; ny = 0; } else { nx = 0; ny = 1; }
      const t = Math.min(1, Math.max(0, -dist) / bev);
      const m = Math.pow(1 - t, 2.1) * (dist > -1.2 ? Math.max(0, -dist) / 1.2 : 1); // eases to 0 right at the rim
      const i = (y * w + x) * 4;
      d[i] = 128 - nx * (px < 0 ? -1 : 1) * m * 127;
      d[i + 1] = 128 - ny * (py < 0 ? -1 : 1) * m * 127;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

function filterFor(w, h, r, bezel, depth, blur, sat) {
  if (mode === 'prism') { // clear crystal: no frost, light colour boost, the whole inside is lens
    const bev = Math.round(Math.max(8, Math.min(Math.min(w, h) / 2 * .96, 70)));
    bezel = bev; depth = Math.round(bev * .7); blur = blur >= 6 ? blur * .6 : .35; sat = 1.15; // big panels with text keep some frost
  }
  const prism = mode === 'prism';
  const rainbow = mode === 'full' || prism;
  const key = `${w}x${h}r${r}b${bezel}d${depth}u${blur}s${sat}${rainbow ? 'c' : ''}${prism ? 'p' : ''}`;
  let id = filters.get(key);
  if (id) return id;
  id = `lg${++seq}`;
  const href = prism ? makePrismMap(w, h, r, bezel) : makeMap(w, h, r, bezel);
  const S = depth * 2; // feDisplacementMap moves by scale × (value − .5)
  const disp = (scale, out) => `<feDisplacementMap in="soft" in2="map" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="${out}"/>`;
  const only = (src, row, out) => `<feColorMatrix in="${src}" type="matrix" values="${row}" result="${out}"/>`;
  const bend = rainbow
    ? (prism ? disp(S * 1.12, 'dr') + disp(S * .86, 'dg') + disp(S * .6, 'db') : disp(S, 'dr') + disp(S * .9, 'dg') + disp(S * .8, 'db'))
      + only('dr', '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', 'r')
      + only('dg', '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0', 'g')
      + only('db', '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0', 'b')
      + '<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/>'
    : disp(S, 'out');
  const f = document.createElementNS(NS, 'filter');
  f.id = id;
  // (no explicit filter region: as a backdrop filter, a user-space region makes Chromium drop the result)
  f.setAttribute('primitiveUnits', 'userSpaceOnUse');
  f.setAttribute('color-interpolation-filters', 'sRGB');
  f.innerHTML = `<feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" edgeMode="duplicate" result="b0"/>`
    + `<feColorMatrix in="b0" type="saturate" values="${sat}" result="soft"/>`
    + `<feImage href="${href}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>`
    + bend;
  ensureDefs().append(f);
  filters.set(key, id);
  return id;
}

function num(cs, name, fallback) {
  const v = parseFloat(cs.getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
}

function apply(el, w, h) {
  if (!w || !h) return;
  w = Math.round(w); h = Math.round(h);
  const cs = getComputedStyle(el);
  if (cs.getPropertyValue('--lg-off').trim() === '1') { // e.g. the PC side menu: not floating glass there
    if (el.style.backdropFilter) { el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; }
    return;
  }
  const r =Math.round(Math.min(parseFloat(cs.borderTopLeftRadius) || 0, w / 2, h / 2));
  const bezel = Math.round(Math.min(num(cs, '--lg-bezel', 16), w / 2, h / 2));
  const depth = num(cs, '--lg-depth', 12);
  const blur = num(cs, '--lg-blur', 5);
  const sat = num(cs, '--lg-sat', 1.7);
  const id = filterFor(w, h, r, bezel, depth, blur, sat);
  const v = `url(#${id})`;
  if (el.style.backdropFilter !== v) { el.style.backdropFilter = v; el.style.webkitBackdropFilter = v; }
}

function onResize(entries) {
  for (const e of entries) {
    const b = e.borderBoxSize?.[0];
    apply(e.target, b ? b.inlineSize : e.contentRect.width, b ? b.blockSize : e.contentRect.height);
  }
}

const real = () => chromium && (mode === 'full' || mode === 'prism' || mode === 'lite');
const liquid = () => chromium && mode === 'liquid';

// ── 'liquid': hand the glass to the Prism engine ──
// Only the few things that float over content get it (cost grows with every glass element):
// round buttons, small pills, the dock, the mini player / handoff / search (one pass, no rainbow), sheets.
let lgApi = null, lgLoading = null;
function kindOf(el) {
  if (el.classList.contains('tb-btn')) return 'button';
  if (el.id === 'tabbar') return 'bar';
  if (el.classList.contains('sheet') || el.classList.contains('np-card')) return 'sheet';
  if (el.id === 'toast' || el.classList.contains('topbar-title') || el.classList.contains('qp-title')) return 'pill';
  return 'lens';
}
function tag(el) {
  if (el.id === 'tabbar' && matchMedia('(min-width: 1000px)').matches) return; // PC side menu: not floating
  el.dataset.glass = kindOf(el);
}
function untag(el) { delete el.dataset.glass; el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; }
function startLiquid() {
  els.forEach(el => { el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; tag(el); });
  lgLoading ||= import('./liquid-glass.js').then(({ liquidGlass, LG }) => {
    // frames first: one displacement pass (no rainbow) on the wide pieces, rainbow only on the dock and bubbles
    LG.lens = { ...LG.lens, disp: 0, dome: 0.7 };
    LG.sheet = { ...LG.sheet, blur: 6, bright: 0.5 };
    return { liquidGlass, LG };
  });
  lgLoading.then(({ liquidGlass }) => { if (liquid() && !lgApi) lgApi = liquidGlass(); });
}
function stopLiquid() {
  lgApi?.destroy(); lgApi = null;
  els.forEach(untag);
}

function attach(el) {
  if (els.has(el)) return;
  els.add(el);
  if (real()) ro.observe(el, { box: 'border-box' });
  else if (liquid()) tag(el);
}
function detach(el) {
  if (!els.delete(el)) return;
  ro?.unobserve(el);
}

/** Find glass elements in (or at) a root. */
function scan(node) {
  if (node.nodeType !== 1) return;
  if (node.classList.contains('lg')) attach(node);
  if (node.firstElementChild) node.querySelectorAll('.lg').forEach(attach);
}
function unscan(node) {
  if (node.nodeType !== 1 || !els.size) return;
  if (node.classList.contains('lg')) detach(node);
  if (node.firstElementChild) node.querySelectorAll('.lg').forEach(detach);
}

export const glass = {
  get mode() { return mode; },
  get supported() { return chromium; },
  init() {
    document.documentElement.classList.toggle('lg-real', real());
    document.documentElement.classList.toggle('lg-prism', chromium && mode === 'prism');
    ro = new ResizeObserver(onResize);
    scan(document.body);
    // new pages, rows, sheets and toasts: pick up their glass as they appear.
    // (Lyrics are rebuilt often and hold no glass, so the song screen's lyric box is skipped.)
    const mo = new MutationObserver(list => {
      for (const m of list) {
        if (m.target.closest?.('.np-lyrics')) continue;
        m.removedNodes.forEach(unscan);
        m.addedNodes.forEach(scan);
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    if (liquid()) startLiquid();
  },
  setMode(m) {
    if (!GLASS_MODES.includes(m) || m === mode) return;
    const was = liquid();
    mode = m;
    store('lumen.glass', m);
    document.documentElement.classList.toggle('lg-real', real());
    document.documentElement.classList.toggle('lg-prism', chromium && mode === 'prism');
    if (was) stopLiquid();
    els.forEach(el => { ro.unobserve(el); el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; });
    if (real()) els.forEach(el => ro.observe(el, { box: 'border-box' }));
    if (liquid()) startLiquid();
  },
};
