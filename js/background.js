// Living background: rotating, heavily blurred copies of the cover (Beautiful-Lyrics style)
// plus an accent colour pulled from the artwork.
import { clamp } from './util.js';

// Two stacked canvases (A/B). Each is painted ONCE per cover; the slow drift is a CSS transform
// (compositor only) and the cross-fade is a CSS opacity transition, so the page has no per-frame JS.
const wrap = document.getElementById('bg');
const layers = [document.getElementById('bg-a'), document.getElementById('bg-b')];
// the song screen carries its own copy, so it slides up already wearing the right colours (no black flash)
const npLayers = [...document.querySelectorAll('#np-bg .bg-layer')];
const LAYERS = [
  { s: 1.9, x: -.22, y: -.2, r: .6, ph: 0 },
  { s: 1.55, x: .28, y: .2, r: -.9, ph: 1.7 },
  { s: 1.25, x: -.16, y: .36, r: 1.2, ph: 3.1 },
  { s: 1.05, x: .24, y: -.34, r: -1.5, ph: 4.4 },
];
let currentUrl = null, front = 0;

function paint(canvas, img) {
  const W = canvas.width = 120;
  const H = canvas.height = Math.max(120, Math.round(W * innerHeight / innerWidth));
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.filter = 'blur(8px) saturate(2.1) brightness(1.35)'; // one-time cost
  const base = Math.max(W, H);
  for (const L of LAYERS) {
    const size = base * L.s;
    ctx.save();
    ctx.translate(W / 2 + L.x * W, H / 2 + L.y * H);
    ctx.rotate(L.r + L.ph);
    ctx.drawImage(img, -size / 2, -size / 2, size, size);
    ctx.restore();
  }
}

function show(img) {
  const next = layers[1 - front];
  paint(next, img);
  next.classList.add('on');
  layers[front].classList.remove('on');
  const nn = npLayers[1 - front], np0 = npLayers[front];
  if (nn) {
    nn.width = next.width; nn.height = next.height;
    nn.getContext('2d').drawImage(next, 0, 0);
    nn.classList.add('on');
    np0.classList.remove('on');
  }
  front = 1 - front;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => {
      if (img.crossOrigin) { // retry without CORS: still drawable, just no colour sampling
        const plain = new Image();
        plain.onload = () => resolve(plain);
        plain.onerror = reject;
        plain.src = src;
      } else reject(new Error('image failed'));
    };
    img.src = src;
  });
}

/* ───── Colour sampling ───── */
function rgb2hsl(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > .5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}
function hsl2rgb(h, s, l) {
  const f = n => {
    const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

function analyze(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 32, 32);
  let data;
  try { data = x.getImageData(0, 0, 32, 32).data; } catch { return null; }
  let lum = 0, ar = 0, ag = 0, ab = 0;
  const bins = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    lum += .2126 * r + .7152 * g + .0722 * b;
    ar += r; ag += g; ab += b;
    const [h, s, l] = rgb2hsl(r, g, b);
    const w = s * (1 - Math.abs(l - .5) * 1.7);
    if (w <= .06) continue;
    const k = Math.round(h * 18) % 18;
    const e = bins.get(k) || { w: 0, r: 0, g: 0, b: 0 };
    e.w += w; e.r += r * w; e.g += g * w; e.b += b * w;
    bins.set(k, e);
  }
  const n = data.length / 4;
  let best = null;
  for (const e of bins.values()) if (!best || e.w > best.w) best = e;
  let accent = [236, 236, 246];
  if (best && best.w > 10) {
    const [h, s] = rgb2hsl(best.r / best.w, best.g / best.w, best.b / best.w);
    accent = hsl2rgb(h, clamp(s, .5, .92), .7);
  }
  return { accent, lum: lum / n, avg: [ar / n, ag / n, ab / n].map(v => Math.round(v * 255)) };
}

function applyColors(info) {
  const root = document.documentElement.style;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!info) {
    root.setProperty('--accent', '#ececf6');
    root.setProperty('--shade', '.3');
    meta?.setAttribute('content', '#000000');
    return;
  }
  const [r, g, b] = info.accent;
  root.setProperty('--accent', `rgb(${r}, ${g}, ${b})`);
  root.setProperty('--on-accent', (.2126 * r + .7152 * g + .0722 * b) / 255 > .55 ? '#0b0b0f' : '#ffffff');
  root.setProperty('--shade', (.1 + info.lum * .2).toFixed(3)); // calm: darker, so text stays crisp
  // phone: the status bar stays pure black (the screen reads as one piece). PC: the window's title bar takes the
  // background's own colour, so it melts into the app instead of sitting on top as a black strip
  let tc = '#000000';
  if (matchMedia('(min-width: 1000px)').matches && info.avg) {
    const k = .82 * Math.max(.3, 1 - (.1 + info.lum * .2) - .1); // the colour layer's opacity × the shade on top
    tc = '#' + info.avg.map(v => Math.round(Math.min(255, v * k)).toString(16).padStart(2, '0')).join('');
  }
  meta?.setAttribute('content', tc);
}

function defaultArt() {
  // no song yet: a faint neutral glow on black (no colour cast)
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(24, 20, 2, 32, 32, 46);
  g.addColorStop(0, 'rgba(255,255,255,.55)');
  g.addColorStop(.5, 'rgba(120,130,160,.22)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = '#000';
  x.fillRect(0, 0, 64, 64);
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return c;
}

export const background = {
  init() {
    show(defaultArt());
    let t;
    addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (lastImg) paint(layers[front], lastImg); }, 250); });
  },
  async setImage(url) {
    if (url === currentUrl) return;
    currentUrl = url;
    if (!url) { lastImg = defaultArt(); show(lastImg); applyColors(null); return; }
    try {
      const img = await loadImage(url);
      if (url !== currentUrl) return;
      lastImg = img;
      show(img);
      applyColors(analyze(img));
    } catch { /* keep the previous backdrop */ }
  },
};
let lastImg = null;
