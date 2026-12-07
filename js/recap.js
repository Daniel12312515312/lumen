// Monthly recap, Wrapped-style: a few full-screen story slides about one month of listening.
// Opens by itself once for last month (first time Lumen opens in a new month), and from the Stats tab any time.
// Everything comes from the history Lumen keeps on the device (history.js). Motion is transform/opacity only.
import { esc, icon, haptic, store } from './util.js';
import { listening, RECAP_MIN_PLAYS } from './history.js';
import { player } from './player.js';
import { pushOverlay } from './ui.js';

const SLIDE_MS = 6500;
const SEEN = 'lumen.recapSeen';
const monthName = (y, m) => new Date(y, m, 1).toLocaleDateString('en-US', { month: 'long' });
const hourLabel = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;

let root = null, state = null;

function mood(h) {
  if (h >= 22 || h < 4) return ['Night owl', 'Your music came alive after dark.'];
  if (h < 11) return ['Early riser', 'You started your days with music.'];
  if (h < 17) return ['Daytime listener', 'Music kept your days moving.'];
  return ['Evening soul', 'Evenings were your music time.'];
}

/** A soft glow from a cover, drawn tiny once and stretched by the GPU (no live blur). */
function glow(url) {
  const c = document.createElement('canvas');
  c.className = 'rc-glow';
  c.width = 40; c.height = 70;
  if (!url) return c;
  const img = new Image();
  if (!url.startsWith('data:')) img.crossOrigin = 'anonymous';
  img.onload = () => {
    const x = c.getContext('2d');
    x.filter = 'blur(6px) saturate(1.7) brightness(1.1)';
    x.drawImage(img, -14, -4, 68, 78);
    c.classList.add('on');
  };
  img.src = url;
  return c;
}

function slides(s) {
  const month = monthName(s.y, s.m);
  const top = s.topArtists[0], song = s.topSongs[0];
  const peak = s.hours.indexOf(Math.max(...s.hours));
  const [moodName, moodLine] = mood(peak);
  const max = Math.max(...s.hours, 1);
  const cover = (u, cls = '') => (u ? `<img class="${cls}" src="${esc(u)}" alt="">` : `<div class="${cls} ph">${icon('music')}</div>`);
  const a = (d, html, cls = '') => `<div class="rc-in ${cls}" style="--d:${d}ms">${html}</div>`;
  const out = [];

  out.push({ bg: song?.image, html:
    a(0, `<div class="rc-eyebrow">Lumen recap</div>`)
    + a(120, `<h1 class="rc-month">${esc(month)}</h1>`)
    + a(320, `<p class="rc-lead">${s.y !== new Date().getFullYear() ? s.y + ' · ' : ''}Here’s how your month sounded.</p>`)
    + a(520, `<div class="rc-hint">Tap to continue</div>`) });

  out.push({ bg: song?.image, html:
    a(0, `<div class="rc-eyebrow">You listened for</div>`)
    + a(120, `<div class="rc-big" data-count="${s.minutes}">0</div>`)
    + a(240, `<div class="rc-unit">minutes</div>`)
    + a(460, `<p class="rc-lead">That’s ${Math.max(1, Math.round(s.minutes / 60)).toLocaleString()} hours of music.</p>`)
    + a(620, `<div class="rc-chips"><span><b>${s.plays.toLocaleString()}</b> plays</span><span><b>${s.songs.toLocaleString()}</b> songs</span><span><b>${s.artists.toLocaleString()}</b> artists</span></div>`) });

  if (top) out.push({ bg: top.image, html:
    a(0, `<div class="rc-eyebrow">Your top artist</div>`)
    + a(140, cover(top.image, 'rc-artist'), 'rc-artist-wrap')
    + a(320, `<h2 class="rc-name">${esc(top.name)}</h2>`)
    + a(420, `<p class="rc-lead">${top.minutes.toLocaleString()} minutes together</p>`)
    + (s.topArtists.length > 1 ? a(600, `<ol class="rc-list rc-small" start="2">${s.topArtists.slice(1, 5).map(x => `<li><span>${esc(x.name)}</span><em>${x.minutes.toLocaleString()} min</em></li>`).join('')}</ol>`) : '') });

  if (song) out.push({ bg: song.image, html:
    a(0, `<div class="rc-eyebrow">Your top songs</div>`)
    + s.topSongs.map((t, i) => a(160 + i * 110, `<div class="rc-song${i ? '' : ' first'}"><b class="rc-rank">${i + 1}</b>${cover(t.image, 'rc-cover')}`
      + `<div class="rc-song-text"><span>${esc(t.name)}</span><small>${esc(t.artist)}</small></div><em>${t.n}×</em></div>`)).join('') });

  if (s.plays) out.push({ bg: song?.image, html:
    a(0, `<div class="rc-eyebrow">Your listening clock</div>`)
    + a(120, `<h2 class="rc-name">${esc(moodName)}</h2>`)
    + a(240, `<p class="rc-lead">${esc(moodLine)} You listened most around <b>${hourLabel(peak)}</b>.</p>`)
    + a(400, `<div class="rc-clock">${s.hours.map((c, h) => `<i class="${h === peak ? 'peak' : ''}" style="--v:${(c / max).toFixed(3)};--k:${h}"></i>`).join('')}</div>`
      + '<div class="rc-axis"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span></div>') });

  const tiles = s.topSongs.slice(0, 4).map(t => t.image).filter(Boolean);
  out.push({ bg: song?.image, last: true, html:
    a(0, `<div class="rc-card glass-card">`
      + `<div class="rc-collage n${Math.max(1, tiles.length)}">${(tiles.length ? tiles : [null]).map(u => cover(u)).join('')}</div>`
      + `<div class="rc-card-month">${esc(month)} ${s.y}</div>`
      + `<div class="rc-card-grid"><div><small>Minutes</small><b>${s.minutes.toLocaleString()}</b></div><div><small>Plays</small><b>${s.plays.toLocaleString()}</b></div>`
      + `<div><small>Top artist</small><b>${esc(top?.name || '—')}</b></div><div><small>Top song</small><b>${esc(song?.name || '—')}</b></div></div></div>`)
    + (song?.uri ? a(260, `<button class="rc-play" data-k="play">${icon('play')}Play your top song</button>`) : '')
    + a(360, `<button class="rc-done" data-k="close">Done</button>`) });
  return out;
}

function countUp(el) {
  const to = Number(el.dataset.count) || 0, t0 = performance.now(), dur = 1400;
  const step = now => {
    if (!el.isConnected) return;
    const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(to * e).toLocaleString();
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function show(i) {
  const st = state;
  if (!st) return;
  i = Math.max(0, Math.min(st.list.length - 1, i));
  st.i = i;
  const sl = st.list[i];
  const stage = root.querySelector('.rc-stage');
  const node = document.createElement('div');
  node.className = 'rc-slide';
  node.innerHTML = sl.html;
  stage.replaceChildren(node);
  node.querySelectorAll('[data-count]').forEach(countUp);
  // the colours behind change with the slide: cross-fade to a new glow
  if (sl.bg !== st.bgUrl) {
    st.bgUrl = sl.bg;
    const bg = root.querySelector('.rc-bg'), g = glow(sl.bg);
    bg.append(g);
    const old = [...bg.children].slice(0, -1);
    setTimeout(() => old.forEach(o => o.remove()), 900);
  }
  root.querySelectorAll('.rc-seg').forEach((seg, k) => {
    seg.classList.toggle('done', k < i);
    seg.classList.remove('run');
    if (k === i && !sl.last) { void seg.offsetWidth; seg.classList.add('run'); }
  });
  clearTimeout(st.timer);
  if (!sl.last) st.timer = setTimeout(() => show(st.i + 1), SLIDE_MS);
}

function pause(on) {
  if (!state) return;
  root.classList.toggle('held', on);
  clearTimeout(state.timer);
  if (!on && !state.list[state.i].last) {
    // resume: the bar keeps going from where it was, the slide gets the rest of its time
    const an = root.querySelectorAll('.rc-seg i')[state.i]?.getAnimations()[0];
    const left = an ? SLIDE_MS - (Number(an.currentTime) || 0) : SLIDE_MS;
    state.timer = setTimeout(() => show(state.i + 1), Math.max(400, left));
  }
}

function close() {
  if (!state) return;
  clearTimeout(state.timer);
  state = null;
  root.classList.remove('open');
  document.body.classList.remove('rc-open');
  setTimeout(() => { if (!state) { root.querySelector('.rc-stage').replaceChildren(); root.querySelector('.rc-bg').replaceChildren(); } }, 500);
}

function build() {
  root = document.createElement('section');
  root.id = 'recap';
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = `<div class="rc-bg"></div><div class="rc-shade"></div>
    <div class="rc-top"><div class="rc-segs"></div><button class="icon-btn tb-btn lg rc-x" aria-label="Close">${icon('x')}</button></div>
    <div class="rc-stage"></div>`;
  document.body.append(root);
  let down = null;
  root.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    down = { t: performance.now(), x: e.clientX };
    pause(true);
  });
  root.addEventListener('pointerup', e => {
    if (!down || e.target.closest('button')) return;
    const held = performance.now() - down.t > 350;
    const x = down.x;
    down = null;
    pause(false);
    if (held || !state) return; // a long press only pauses
    haptic(4);
    if (x < innerWidth * .3) show(state.i - 1);
    else if (state.list[state.i].last) return;
    else show(state.i + 1);
  });
  root.addEventListener('pointercancel', () => { down = null; pause(false); });
  root.addEventListener('click', e => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (e.target.closest('.rc-x') || k === 'close') { history.back(); return; }
    if (k === 'play' && state) {
      const t = state.s.topSongs[0];
      haptic();
      player.playUris([{ uri: t.uri, name: t.name, artists: [{ name: t.artist }], album: { image: t.image } }], 0);
      history.back();
    }
  });
  addEventListener('keydown', e => {
    if (!state) return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); if (!state.list[state.i].last) show(state.i + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(state.i - 1); }
  });
}

/** Open the recap for month m (0-11) of year y. */
export async function openRecap(y, m) {
  const s = await listening.month(y, m);
  if (s.plays < 1) return false;
  if (!root) build();
  const list = slides(s);
  state = { s, list, i: 0, timer: 0, bgUrl: undefined };
  root.querySelector('.rc-segs').innerHTML = list.map(() => '<span class="rc-seg"><i></i></span>').join('');
  root.style.setProperty('--slide-ms', `${SLIDE_MS}ms`);
  root.classList.add('open');
  root.setAttribute('aria-hidden', 'false');
  document.body.classList.add('rc-open');
  pushOverlay('recap', () => { close(); root.setAttribute('aria-hidden', 'true'); });
  show(0);
  return true;
}

/** Once a month: the first time Lumen opens in a new month, last month's recap plays by itself (if there's enough). */
export async function maybeAutoRecap() {
  const now = new Date(), y = now.getMonth() ? now.getFullYear() : now.getFullYear() - 1, m = (now.getMonth() + 11) % 12;
  const key = `${y}-${m}`;
  if (store(SEEN) === key || state) return;
  try {
    const s = await listening.month(y, m);
    if (s.plays < RECAP_MIN_PLAYS) return;
    store(SEEN, key);
    openRecap(y, m);
  } catch { /* no history yet */ }
}

export { monthName };
