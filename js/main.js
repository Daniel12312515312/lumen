// Boot, routing and the first-run setup screen.
import { $, $$, esc, icon, store } from './util.js';
import { auth, DEFAULT_CLIENT_ID } from './auth.js';
import { spotify } from './spotify.js';
import { createMock } from './mock.js';
import { setClient } from './client.js';
import { player } from './player.js';
import { background } from './background.js';
import { initNowPlaying, toggleLyrics, toggleFull, isFull } from './nowplaying.js';
import { createView } from './views.js';
import { parseRoute, navStack, TABS, goTab, go, setPreview } from './nav.js';
import { glass } from './glass.js';
import { markPlaying, itemArt, itemSub } from './rows.js';
import { lib } from './lib.js';
import { mountInstall } from './install.js';
import { pins } from './pins.js';
import { sleepTimer } from './sleeptimer.js';
import { itemActions } from './sheets.js';
import { overlayCount } from './ui.js';
import { listening } from './history.js';
import { initQueue } from './queue.js';
import { wireSwipeToQueue } from './swipe.js';
import { initHandoff } from './handoff.js';
import { maybeAutoRecap } from './recap.js';

const LOGO = '<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect x="9" y="12" width="22" height="5" rx="2.5" fill="#1DB954" opacity=".7"/><rect x="9" y="21.5" width="30" height="5" rx="2.5" fill="#1ED760"/><rect x="9" y="31" width="17" height="5" rx="2.5" fill="#1DB954" opacity=".7"/></svg>';

/* ───────── Router + page transitions ───────── */
// Opening a playlist / album / artist zooms the new page out of the cover you tapped (the cover
// itself flies into place); going back shrinks the page into that cover again; tabs cross-fade.
// Only transform + opacity animate, so the GPU does all of it.
const cache = new Map();
let current = null;
const HERO_SRC = '.card, .shortcut, .row.item, .top-result, .side-item, .st-card';
const HERO_ART = '.card-art, .sc-art, .row-art, .tr-art, .side-art, .st-img';
const HERO_DST = '.ch-art, .ah-photo';
const origins = new Map(); // page key → { el: cover it was opened from, x, y }
let lastTap = null, lastTapAt = 0, leaving = null, fly = null;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

document.addEventListener('click', e => {
  const src = e.target.closest?.(HERO_SRC);
  if (src) { lastTap = src; lastTapAt = performance.now(); }
}, true);

function finishLeaving() {
  if (!leaving) return;
  const { el, cls } = leaving;
  leaving = null;
  el.classList.remove(cls);
  el.style.zIndex = '';
  if (el !== current?.el) el.classList.add('off');
}
function finishFly() {
  if (!fly) return;
  fly.anim.cancel();
  fly.node.remove();
  fly.src.classList.remove('hero-src');
  fly.view.classList.remove('hero-wait');
  fly = null;
}

/** A copy of `from` flies onto `to` (both stay hidden meanwhile). */
function flyHero(from, to, view, duration) {
  finishFly();
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  const onScreen = r => r.width > 4 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  if (!onScreen(a) || !onScreen(b)) return;
  const node = from.cloneNode(true);
  node.classList.add('hero-fly');
  node.classList.remove('hero-src');
  const ra = parseFloat(getComputedStyle(from).borderTopLeftRadius) || 0;
  const rb = parseFloat(getComputedStyle(to).borderTopLeftRadius) || 0;
  Object.assign(node.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
  $('#app').append(node);
  const sx = a.width / b.width, sy = a.height / b.height;
  // the start corner looks as round as the source: the radius is drawn before the scale
  const anim = node.animate([
    { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${sx}, ${sy})`, borderRadius: `${ra / sx}px / ${ra / sy}px` },
    { transform: 'none', borderRadius: `${rb}px / ${rb}px` },
  ], { duration, easing: 'cubic-bezier(.2,.85,.25,1)', fill: 'forwards' });
  from.classList.add('hero-src');
  view.classList.add('hero-wait');
  fly = { node, anim, src: from, view };
  anim.onfinish = () => {
    if (fly?.anim !== anim) return;
    fly = null;
    from.classList.remove('hero-src');
    view.classList.remove('hero-wait');
    // the real cover is drawn again under the copy: fade the copy out
    node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).onfinish = () => node.remove();
  };
}

function showRoute() {
  const r = parseRoute();
  if (location.hash !== r.key) history.replaceState(history.state, '', r.key);

  let dir = 'in';
  const i = navStack.lastIndexOf(r.key);
  if (i >= 0 && i === navStack.length - 2) { navStack.pop(); dir = 'back'; }
  else if (i >= 0 && i === navStack.length - 1) dir = null;
  else { navStack.push(r.key); if (navStack.length > 60) navStack.splice(0, navStack.length - 60); }
  // between two tab roots it's a cross-fade, not a zoom
  if (!r.type && dir && !(current && parseRoute(current.key).type)) dir = 'fade';
  if (!r.type && dir === 'in') dir = 'fade';
  if (reduced.matches) dir = null;

  // where did this page come from? (the cover that was just tapped)
  let srcArt = null;
  if (dir === 'in' && r.type && lastTap?.isConnected && performance.now() - lastTapAt < 1500) {
    srcArt = lastTap.querySelector(HERO_ART) || null;
    const rc = (srcArt || lastTap).getBoundingClientRect();
    origins.set(r.key, { el: srcArt, x: rc.left + rc.width / 2, y: rc.top + rc.height / 2 });
    if (srcArt?.tagName === 'IMG') setPreview(r.key, { image: srcArt.currentSrc || srcArt.src });
  }
  lastTap = null;

  let entry = cache.get(r.key);
  if (!entry) {
    entry = createView(r);
    entry.key = r.key;
    cache.set(r.key, entry);
    $('#views').append(entry.el);
  }
  const prev = current;
  finishLeaving();
  finishFly();
  entry.el.classList.remove('off', 'pg-in', 'pg-back-in', 'pg-fade', 'pg-out', 'pg-back-out');
  entry.el.style.zIndex = '';
  if (prev && prev !== entry) {
    if (dir === 'in' || dir === 'back') {
      // the old page stays drawn while it animates away, then it's hidden
      const cls = dir === 'in' ? 'pg-out' : 'pg-back-out';
      const o = dir === 'back' ? origins.get(prev.key) : null;
      prev.el.style.setProperty('--ox', o ? `${o.x}px` : '50%');
      prev.el.style.setProperty('--oy', o ? `${o.y}px` : '40%');
      prev.el.classList.add(cls);
      prev.el.style.zIndex = dir === 'in' ? '1' : '3';
      const done = prev.el;
      leaving = { el: done, cls };
      done.addEventListener('animationend', function end(e) {
        if (e.target !== done) return;
        done.removeEventListener('animationend', end);
        if (leaving?.el === done) finishLeaving();
      });
    } else prev.el.classList.add('off');
  }
  current = entry;
  if (dir && prev !== entry) {
    const o = origins.get(r.key);
    entry.el.style.setProperty('--ox', o ? `${o.x}px` : '50%');
    entry.el.style.setProperty('--oy', o ? `${o.y}px` : '40%');
    entry.el.style.zIndex = dir === 'in' ? '2' : '';
    // the cover flies to (or back from) its place on the new page
    if (dir === 'in' && srcArt) {
      const dst = entry.el.querySelector(HERO_DST);
      if (dst) flyHero(srcArt, dst, entry.el, 540);
    } else if (dir === 'back' && prev) {
      const back = origins.get(prev.key), from = prev.el.querySelector(HERO_DST);
      if (back?.el?.isConnected && from && entry.el.contains(back.el)) flyHero(from, back.el, prev.el, 480);
    }
    const cls = { in: 'pg-in', back: 'pg-back-in', fade: 'pg-fade' }[dir];
    const node = entry.el;
    node.classList.add(cls);
    node.addEventListener('animationend', function end(e) {
      if (e.target !== node) return;
      node.removeEventListener('animationend', end);
      node.classList.remove(cls); // nothing left animating on the page once it's in
      node.style.zIndex = '';
    });
  }
  entry.onShow?.();
  const ti = String(Math.max(0, TABS.indexOf(r.tab)));
  const root = document.documentElement.style;
  if (root.getPropertyValue('--ti') !== ti) {
    if (root.getPropertyValue('--ti')) // the dock's glass lens stretches a little as it slides
      $('.tab-ind')?.animate([{ scale: '1 1' }, { scale: '1.2 .88', offset: .35 }, { scale: '1 1' }], { duration: 560, easing: 'ease-out' });
    root.setProperty('--ti', ti);
  }
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === r.tab));
  markPlaying(entry.el);
  trim();
}

function trim() {
  const keep = new Set(navStack.slice(-10));
  TABS.forEach(t => keep.add(`#/${t}`));
  for (const [k, e] of cache) {
    if (!keep.has(k) && e !== current && e.el !== leaving?.el) { e.el.remove(); cache.delete(k); origins.delete(k); }
  }
}

function wireTabs() {
  const labels = { home: 'Home', search: 'Search', library: 'Library', stats: 'Stats' };
  $$('.tab').forEach(t => {
    t.innerHTML = `${icon(t.dataset.tab)}<span>${labels[t.dataset.tab]}</span>`;
    t.addEventListener('click', () => {
      const r = parseRoute();
      if (r.tab === t.dataset.tab && !r.type) {
        current?.el.scrollTo({ top: 0, behavior: 'smooth' });
        if (t.dataset.tab === 'search') current?.el.querySelector('input')?.focus();
      } else goTab(t.dataset.tab);
    });
  });
}

/* ───────── Desktop side menu: pinned items ───────── */
let sideItems = [];
async function renderSidePins() {
  const el = $('.side-pins');
  if (!el) return;
  const liked = pins.showLiked ? [{ type: 'liked', name: 'Liked Songs' }] : [];
  let list = pins.custom ? pins.list : pins.auto;
  if (!pins.custom && !list.length) list = (await lib.playlists().catch(() => [])).slice(0, 8);
  sideItems = [...liked, ...list];
  el.innerHTML = '<div class="side-h">Pinned</div>' + sideItems.map((x, i) => `<button class="side-item" data-i="${i}">${itemArt(x, 'side-art')}`
    + `<span class="side-text"><span class="side-name">${esc(x.name)}</span><span class="side-sub">${esc(itemSub(x))}</span></span></button>`).join('');
}
function wireSide() {
  const el = $('.side-pins');
  el.addEventListener('click', e => {
    const b = e.target.closest('.side-item');
    const x = b && sideItems[Number(b.dataset.i)];
    if (!x) return;
    if (x.type === 'liked') go('liked'); else go(`${x.type}/${x.id}`);
  });
  el.addEventListener('contextmenu', e => {
    const b = e.target.closest('.side-item');
    if (!b) return;
    e.preventDefault();
    itemActions(sideItems[Number(b.dataset.i)]);
  });
  pins.on(renderSidePins);
  renderSidePins();
}

/* ───────── PC: keyboard shortcuts + hover play buttons ───────── */
function wireKeys() {
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, [contenteditable]')) return;
    const k = e.key;
    if (document.body.classList.contains('rc-open') && k !== 'Escape') return; // the recap has its own keys
    if (k === ' ' || k === 'k') { e.preventDefault(); player.toggle(); }
    else if (k === 'ArrowRight' && e.shiftKey) player.seek(player.position() + 10_000);
    else if (k === 'ArrowLeft' && e.shiftKey) player.seek(player.position() - 10_000);
    else if (k === 'ArrowRight') player.next();
    else if (k === 'ArrowLeft') player.prev();
    else if (k === 'l' || k === 'L') toggleLyrics();
    else if (k === 's' || k === 'S') player.shuffle();
    else if (k === '/') { e.preventDefault(); goTab('search'); setTimeout(() => $('.view.search input')?.focus(), 80); }
    else if (k === 'f' || k === 'F') toggleFull();
    else if (k === 'Escape' && isFull()) toggleFull();
    else if (k === 'Escape' && overlayCount()) history.back();
    else return;
  });
  // the round play button that appears on covers when hovering with a mouse
  document.addEventListener('click', e => {
    const b = e.target.closest('.card-play');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    player.playContext(b.dataset.uri);
  }, true);
  // the song that's already playing: clicking / tapping it (or its hover button) pauses or
  // resumes instead of restarting it — on the phone and the PC alike
  document.addEventListener('click', e => {
    const row = e.target.closest('.row.track.playing');
    if (!row || e.target.closest('.row-more')) return;
    e.preventDefault();
    e.stopPropagation();
    player.toggle();
  }, true);
}

/* ───────── Setup ───────── */
function showSetup(err) {
  $('#app').classList.add('hidden');
  const s = $('#setup');
  s.classList.remove('hidden');
  const uri = auth.redirectUri;
  const insecure = location.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname);
  const builtIn = !!DEFAULT_CLIENT_ID && !localStorage.getItem('lumen.clientId');
  s.innerHTML = `<div class="setup-wrap">
    <div class="logo">${LOGO}</div>
    <h1>Lumen</h1>
    <p>A cleaner, glassy skin for your Spotify — with glowing synced lyrics.</p>
    <div class="install-slot"></div>
    ${err ? `<div class="setup-error">${esc(err)}</div>` : ''}
    ${insecure ? '<div class="setup-error">Open Lumen from its https address (GitHub Pages) — Spotify sign-in needs a secure page.</div>' : ''}
    <div class="${builtIn ? 'hidden' : ''}">
    <div class="step glass-card"><h3><span class="step-n">1</span>Create a Spotify app</h3>
      <p>Open the <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">Spotify Developer Dashboard</a>, tap <b>Create app</b> and tick <b>Web API</b>.</p></div>
    <div class="step glass-card"><h3><span class="step-n">2</span>Add this Redirect URI</h3>
      <p>Paste it exactly as shown, including the last slash.</p>
      <div class="copy-field"><code>${esc(uri)}</code><button data-copy>Copy</button></div></div>
    <div class="step glass-card"><h3><span class="step-n">3</span>Paste your Client ID</h3>
      <p>It’s on your app’s page in the dashboard (Settings → Basic information).</p>
      <input class="text-input" id="cid" placeholder="Client ID" value="${esc(auth.clientId)}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
    </div>
    <button class="primary-btn" id="connect">Connect Spotify</button>
    <button class="ghost-btn" id="demo">Try the demo first</button>
  </div>`;
  mountInstall($('.install-slot', s));
  const cid = $('#cid', s), connect = $('#connect', s);
  const check = () => { connect.disabled = cid.value.trim().length < 20; };
  check();
  cid.addEventListener('input', check);
  $('[data-copy]', s).addEventListener('click', e => {
    navigator.clipboard?.writeText(uri).then(() => { e.target.textContent = 'Copied ✓'; });
  });
  connect.addEventListener('click', () => {
    const v = cid.value.trim();
    if (v && v !== DEFAULT_CLIENT_ID) auth.setClientId(v);
    else localStorage.removeItem('lumen.clientId');
    auth.login();
  });
  $('#demo', s).addEventListener('click', () => {
    store('lumen.demo', true);
    location.reload();
  });
}

/* ───────── Boot ───────── */
function start() {
  $('#setup').classList.add('hidden');
  $('#app').classList.remove('hidden');
  wireTabs();
  wireSide();
  wireKeys();
  mountInstall($('.side-install'));
  initNowPlaying();
  initQueue();
  wireSwipeToQueue();
  initHandoff();
  sleepTimer.init();
  lib.me().then(me => { player.me = me; }).catch(() => {});
  player.on(type => {
    if (type === 'auth') { auth.logout(); showSetup('Your Spotify session ended — please connect again.'); }
    if (type === 'library') lib.invalidate();
  });
  addEventListener('hashchange', showRoute);
  if (!location.hash.startsWith('#/')) history.replaceState(null, '', '#/home');
  showRoute();
  player.start();
  // keep the on-device listening history growing: Spotify only remembers the last 50 plays
  const later = fn => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 6000 }) : setTimeout(fn, 4000));
  later(() => listening.syncRecent().catch(() => {}).finally(() => setTimeout(maybeAutoRecap, 1500)));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) later(() => listening.syncRecent()); });
  setInterval(() => { if (!document.hidden) listening.syncRecent(); }, 15 * 60_000);
}

async function boot() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // a new version took over → reload once so the whole app runs the new code
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded && !$('#np.open')) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      // apps on a phone stay alive for days: look for a new version whenever Lumen comes back
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
  }
  background.init();
  glass.init();
  const params = new URLSearchParams(location.search);
  if (params.has('demo')) {
    store('lumen.demo', true);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  if (params.has('code') || params.has('error')) {
    try { await auth.handleRedirect(); } catch (e) { showSetup(e.message); return; }
  }
  if (store('lumen.demo')) { setClient(createMock(), true); start(); return; }
  if (auth.clientId && auth.loggedIn) { setClient(spotify, false); start(); return; }
  showSetup();
}

boot();
