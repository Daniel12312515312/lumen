// Home, Search, Library and the playlist / album / liked / artist pages.
import { $, el, esc, icon, setIcon, art, artistNames, greeting, debounce, store, haptic, fmtLong } from './util.js';
import { sp, isDemo } from './client.js';
import { player } from './player.js';
import { go, back, takePreview } from './nav.js';
import { lib } from './lib.js';
import { trackRow, itemRow, card, itemArt, itemSub, markPlaying } from './rows.js';
import { trackActions, settingsSheet, itemActions, homeEditor } from './sheets.js';
import { pins } from './pins.js';
import { statsView } from './stats.js';
import { toast } from './ui.js';
import { mountInstall } from './install.js';

export function createView(r) {
  switch (r.type) {
    case 'playlist': return collectionView('playlist', r.id, takePreview(r.key));
    case 'album': return collectionView('album', r.id, takePreview(r.key));
    case 'liked': return collectionView('liked');
    case 'artist': return artistView(r.id, takePreview(r.key));
    case 'artistliked': return artistLikedView(r.id);
    default: return { home: homeView, search: searchView, library: libraryView, stats: statsView }[r.tab]();
  }
}

/* ───────── shared helpers ───────── */
const spinner = '<div class="list-foot"><div class="spinner"></div></div>';
const skRows = n => Array.from({ length: n }, () => '<div class="row"><div class="row-art sk"></div><div class="row-text"><div class="sk sk-line" style="width:62%"></div><div class="sk sk-line" style="width:38%;margin-top:8px"></div></div></div>').join('');
const skCards = n => `<div class="hscroll">${Array.from({ length: n }, () => '<div class="card"><div class="card-art sk"></div><div class="sk sk-line" style="width:80%;margin-top:10px"></div></div>').join('')}</div>`;
const errorBox = msg => `<div class="empty"><b>Something went wrong</b>${esc(msg || 'Couldn’t reach Spotify.')}<br><button class="more-btn" data-retry style="margin-top:14px">Try again</button></div>`;

function openItem(x) {
  if (!x) return;
  if (x.type === 'liked') go('liked');
  else if (x.type === 'playlist' || x.type === 'album' || x.type === 'artist') go(`${x.type}/${x.id}`);
}

/** Wire click / long-press on a list of track rows. */
function wireTracks(container, getTracks, onPlay) {
  container.addEventListener('click', e => {
    const row = e.target.closest('.row.track');
    if (!row || !container.contains(row)) return;
    const t = getTracks(row)[Number(row.dataset.i)];
    if (!t) return;
    if (e.target.closest('.row-more')) { trackActions(t); return; }
    haptic();
    onPlay(Number(row.dataset.i), t, row);
  });
  container.addEventListener('contextmenu', e => {
    const row = e.target.closest('.row.track');
    if (!row) return;
    e.preventDefault();
    const t = getTracks(row)[Number(row.dataset.i)];
    if (t) { haptic(12); trackActions(t); }
  });
}

/** Pin-to-Home toggle in a page's top bar. */
function wirePin(btn, item) {
  const paint = () => {
    const on = pins.isPinned(item.uri);
    btn.innerHTML = icon(on ? 'pinFill' : 'pin');
    btn.classList.toggle('on', on);
  };
  btn.classList.remove('hidden');
  paint();
  pins.on(paint);
  btn.addEventListener('click', () => {
    haptic();
    if (pins.isPinned(item.uri)) { pins.unpin(item.uri); toast('Removed from Home'); } else { pins.pin(item); toast('Pinned to Home'); }
  });
}

/** Floating glass bubbles over a sub-page: back · name (once scrolled) · more. */
const topbar = (more = true) => `<div class="topbar"><button class="icon-btn tb-btn lg back" aria-label="Back">${icon('chevLeft')}</button>`
  + `<div class="topbar-title lg"></div>`
  + (more ? `<button class="icon-btn tb-btn lg tb-more" aria-label="More">${icon('more')}</button>` : '<span class="topbar-gap"></span>') + '</div>';

function wireTopbar(v, threshold = 190, onMore) {
  const bar = $('.topbar', v);
  $('.back', v).onclick = () => back();
  if (onMore) $('.tb-more', v)?.addEventListener('click', onMore);
  let solid = false;
  v.addEventListener('scroll', () => {
    const s = v.scrollTop > threshold;
    if (s !== solid) { solid = s; bar.classList.toggle('solid', s); }
    bar.classList.toggle('scrolled', v.scrollTop > 8);
  }, { passive: true });
}

/** A soft glow of a cover behind a page head: drawn tiny once, then stretched by the GPU (no live blur). */
function paintGlow(box, url) {
  if (!box || box.dataset.url === (url || '')) return;
  box.dataset.url = url || '';
  if (!url) { box.innerHTML = ''; return; }
  const img = new Image();
  img.onload = () => {
    if (box.dataset.url !== url) return;
    const c = document.createElement('canvas');
    c.width = 48; c.height = 40;
    const x = c.getContext('2d');
    x.filter = 'blur(4px) saturate(1.6)';
    x.drawImage(img, -8, -10, 64, 64);
    x.filter = 'none';
    // fade out towards the edges, baked into the pixels (no CSS mask to re-apply while scrolling).
    // An ellipse that reaches fully transparent well inside the page's visible width (the box overhangs the page by
    // 15% each side and the page clips it): so the glow never ends in a hard edge at the side menu or the right side.
    x.globalCompositeOperation = 'destination-in';
    x.save();
    x.translate(24, 13);
    x.scale(14.5, 26);
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(.35, 'rgba(0,0,0,.9)');
    g.addColorStop(.6, 'rgba(0,0,0,.55)');
    g.addColorStop(.8, 'rgba(0,0,0,.2)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(-2, -2, 4, 4);
    x.restore();
    box.replaceChildren(c);
    requestAnimationFrame(() => c.classList.add('on'));
  };
  img.src = url;
}

function playTrackInContext(t) {
  if (t.album?.uri) player.playContext(t.album.uri, { offsetUri: t.uri, track: t });
  else player.playUris([t]);
}

/* ───────── Home ───────── */
function homeView() {
  const v = el(`<div class="view home">
    <header class="page-head"><h1 class="page-title">${greeting()}</h1>
      <div class="head-actions"><button class="icon-btn home-edit" aria-label="Edit Home screen">${icon('pencil')}</button>
      <button class="avatar" aria-label="Settings">${icon('settings')}</button></div></header>
    <div class="install-slot"></div>
    <div class="home-body"><div class="shortcuts">${'<div class="shortcut sk"></div>'.repeat(8)}</div>
      <div class="sec-h"><h2>Recently played</h2></div>${skCards(4)}</div></div>`);
  const body = $('.home-body', v);
  const avatar = $('.avatar', v);
  mountInstall($('.install-slot', v));
  avatar.onclick = () => settingsSheet();
  $('.home-edit', v).onclick = () => { haptic(); homeEditor(); };
  let data = null, loadedAt = 0;

  async function load() {
    loadedAt = Date.now();
    const [me, recent, topA, pls] = await Promise.allSettled([lib.me(), sp.recent(), sp.topArtists(), lib.playlists()]);
    if (me.value) {
      player.me = me.value;
      avatar.innerHTML = me.value.image ? `<img src="${esc(me.value.image)}" alt="">` : esc(me.value.name.slice(0, 1).toUpperCase());
    }
    if ([recent, topA, pls].every(r => r.status === 'rejected')) {
      body.innerHTML = errorBox(recent.reason?.message);
      body.querySelector('[data-retry]').onclick = load;
      return;
    }
    const R = recent.value || [];
    const seen = new Set();
    const recentTracks = R.filter(x => !seen.has(x.track.id) && seen.add(x.track.id)).slice(0, 14);
    data = {
      auto: await buildShortcuts(R, pls.value || []),
      recent: recentTracks,
      artists: topA.value || [],
    };
    render();
  }

  /** Liked Songs (if shown) + pinned items, or the automatic picks until something is pinned. */
  function shortcuts() {
    const liked = pins.showLiked ? [{ type: 'liked', name: 'Liked Songs' }] : [];
    if (pins.custom) return [...liked, ...pins.list];
    pins.auto = data.auto.slice(0, 8 - liked.length); // what you see is what the first pin keeps
    return [...liked, ...pins.auto];
  }

  function renderShortcuts() {
    const wrap = $('.sc-wrap', body);
    if (!wrap) return;
    data.shortcuts = shortcuts();
    wrap.innerHTML = data.shortcuts.length
      ? `<div class="shortcuts">${data.shortcuts.map((s, i) => `<button class="shortcut" data-i="${i}">${itemArt(s, 'sc-art')}<span>${esc(s.name)}</span></button>`).join('')}</div>`
      : `<button class="note-card glass-card sc-empty">Pin albums, playlists or artists here — tap <b>Edit</b> or long-press any of them.</button>`;
  }

  function render() {
    const d = data;
    body.innerHTML = `<div class="sc-wrap"></div>`
      + (d.recent.length ? `<div class="sec-h"><h2>Recently played</h2></div><div class="hscroll" data-k="recent">${d.recent.map((x, i) => card({ ...x.track, image: x.track.album.image }, i, artistNames(x.track))).join('')}</div>` : '')
      + (d.artists.length ? `<div class="sec-h"><h2>Your top artists</h2></div><div class="hscroll" data-k="artists">${d.artists.slice(0, 12).map((a, i) => card(a, i, '')).join('')}</div>` : '');
    renderShortcuts();
    markPlaying(body);
  }
  pins.on(() => { if (data) renderShortcuts(); });

  body.addEventListener('click', e => {
    if (!data) return;
    if (e.target.closest('.sc-empty')) { haptic(); homeEditor(); return; }
    const sc = e.target.closest('.shortcut');
    if (sc) { haptic(); openItem(data.shortcuts[Number(sc.dataset.i)]); return; }
    const c = e.target.closest('.card');
    if (c) {
      const k = c.parentElement.dataset.k, i = Number(c.dataset.i);
      haptic();
      if (k === 'artists') openItem(data.artists[i]);
      if (k === 'recent') {
        const { track, context } = data.recent[i];
        if (context?.uri && (context.type === 'playlist' || context.type === 'album')) player.playContext(context.uri, { offsetUri: track.uri, track });
        else playTrackInContext(track);
      }
    }
  });
  body.addEventListener('contextmenu', e => {
    if (!data) return;
    const sc = e.target.closest('.shortcut');
    const c = e.target.closest('.card');
    if (!sc && !c) return;
    e.preventDefault();
    if (sc) { itemActions(data.shortcuts[Number(sc.dataset.i)]); return; }
    const k = c.parentElement.dataset.k, i = Number(c.dataset.i);
    if (k === 'recent') trackActions(data.recent[i].track);
    if (k === 'artists') itemActions(data.artists[i]);
  });

  load();
  return { el: v, onShow() { if (Date.now() - loadedAt > 5 * 60_000) load(); } };
}

async function buildShortcuts(R, PL) {
  const out = [];
  const seen = new Set();
  let lookups = 0;
  for (const { track, context } of R) {
    if (out.length >= 8) break;
    const uri = context?.uri;
    if (!uri || seen.has(uri) || uri.endsWith(':collection')) continue;
    seen.add(uri);
    const [, type, id] = uri.split(':');
    if (type === 'album') out.push({ type: 'album', id, uri, name: track.album.name, image: track.album.image, artists: track.artists });
    else if (type === 'playlist') {
      let p = PL.find(x => x.id === id);
      if (!p && lookups < 3) { lookups++; p = await sp.playlistMeta(id).catch(() => null); }
      if (p) out.push(p);
    } else if (type === 'artist' && lookups < 3) {
      lookups++;
      const a = await sp.artist(id).catch(() => null);
      if (a) out.push(a);
    }
  }
  for (const p of PL) {
    if (out.length >= 8) break;
    if (!out.some(x => x.id === p.id)) out.push(p);
  }
  return out;
}

/* ───────── Search ───────── */
// compare names loosely: case, accents, Hebrew vowel marks, punctuation, spaces and a leading "the" don't count
const loose = s => String(s || '').toLowerCase().normalize('NFKD').replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** 'exact' when the search is the name, 'close' for a small typo or a name still being typed, else false. */
function nameMatch(query, name) {
  const a = loose(query), b = loose(name);
  if (!a || !b) return false;
  if (a === b) return 'exact';
  if (a.length >= 3 && b.startsWith(a) && a.length >= b.length * .6) return 'close';
  return editDistance(a, b) <= (b.length <= 4 ? 0 : b.length <= 8 ? 1 : 2) ? 'close' : false;
}

function searchView() {
  const v = el(`<div class="view search has-topbar">
    <h1 class="page-title search-title">Search</h1>
    <div class="search-head"><label class="search-box lg">${icon('search')}
      <input type="search" placeholder="Songs, artists, albums…" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false">
      <button class="clear hidden" aria-label="Clear">${icon('x')}</button></label></div>
    <div class="search-body"></div></div>`);
  const input = $('input', v), clear = $('.clear', v), body = $('.search-body', v), head = $('.search-head', v);
  const RKEY = 'lumen.recentSearch';
  let q = '', res = null, seq = 0, recents = store(RKEY) || [];

  function remember(x) {
    const slim = x.type === 'track' ? x : { type: x.type, id: x.id, uri: x.uri, name: x.name, image: x.image, owner: x.owner, artists: x.artists };
    recents = [slim, ...recents.filter(r => r.uri !== x.uri)].slice(0, 20);
    store(RKEY, recents);
  }

  function renderRecent() {
    if (!recents.length) {
      body.innerHTML = `<div class="empty"><b>Find your music</b>Search for songs, artists, albums and playlists.</div>`;
      return;
    }
    body.innerHTML = `<div class="recent-h"><div><h2>Things you opened</h2><small>Songs, artists, albums and playlists you found here</small></div><button data-k="clear">Clear all</button></div><div class="list" data-k="recent">`
      + recents.map((x, i) => `<div class="recent-item">${x.type === 'track' ? trackRow(x, i) : itemRow(x, i)}<button class="recent-x" data-rm="${i}" aria-label="Remove ${esc(x.name || '')} from recents">${icon('x')}</button></div>`).join('') + '</div>';
    markPlaying(body);
  }

  /** The band goes first only when the search is its name (or close: a typo, still typing); otherwise the song. */
  function pickTop() {
    const t = res.tracks[0];
    const a = res.artists.slice(0, 3).find(x => nameMatch(q, x.name));
    if (a) return t && nameMatch(q, t.name) === 'exact' && nameMatch(q, a.name) !== 'exact' ? t : a;
    return t || res.albums[0] || res.playlists[0] || res.artists[0] || null;
  }

  function renderResults() {
    const { tracks, artists, albums, playlists } = res;
    if (!tracks.length && !artists.length && !albums.length && !playlists.length) {
      body.innerHTML = '<div class="empty"><b>No results</b>Try a different spelling or another search.</div>';
      return;
    }
    const top = pickTop();
    res.top = top;
    body.innerHTML = (top ? `<div class="sec-h"><h2>Top result</h2></div><button class="top-result glass-card" data-k="top">`
        + art(top.image || top.album?.image, 'tr-art' + (top.type === 'artist' ? ' round' : ''), top.type === 'artist' ? 'artist' : 'music')
        + `<div style="min-width:0"><div class="tr-name">${esc(top.name)}</div><div class="tr-type">${top.type === 'track' ? `Song · ${esc(artistNames(top))}` : esc(itemSub(top))}</div></div></button>` : '')
      + (tracks.length ? `<div class="sec-h"><h2>Songs</h2></div><div class="list" data-k="songs">${tracks.map((t, i) => trackRow(t, i)).join('')}</div>`
        + (res.tracksNext ? '<button class="more-btn" data-k="more">More songs</button>' : '') : '')
      + (artists.length ? `<div class="sec-h"><h2>Artists</h2></div><div class="hscroll" data-k="artists">${artists.map((a, i) => card(a, i, 'Artist')).join('')}</div>` : '')
      + (albums.length ? `<div class="sec-h"><h2>Albums</h2></div><div class="hscroll" data-k="albums">${albums.map((a, i) => card(a, i, [a.year, artistNames(a)].filter(Boolean).join(' · '))).join('')}</div>` : '')
      + (playlists.length ? `<div class="sec-h"><h2>Playlists</h2></div><div class="hscroll" data-k="playlists">${playlists.map((p, i) => card(p, i, p.owner)).join('')}</div>` : '');
    markPlaying(body);
  }

  const run = debounce(async () => {
    const my = ++seq;
    if (!q) { renderRecent(); return; }
    body.innerHTML = spinner;
    try {
      const r = await sp.search(q);
      if (my !== seq) return;
      res = r;
      renderResults();
    } catch (e) {
      if (my === seq) body.innerHTML = errorBox(e.message);
    }
  }, 320);

  input.addEventListener('input', () => {
    q = input.value.trim();
    clear.classList.toggle('hidden', !input.value);
    run();
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  clear.addEventListener('click', e => {
    e.preventDefault();
    input.value = '';
    q = '';
    clear.classList.add('hidden');
    renderRecent();
    input.focus();
  });
  v.addEventListener('scroll', () => head.classList.toggle('solid', v.scrollTop > 60), { passive: true });
  v.addEventListener('touchmove', () => { if (document.activeElement === input) input.blur(); }, { passive: true });

  body.addEventListener('click', async e => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      e.stopImmediatePropagation();
      haptic(4);
      const it = rm.parentElement, i = Number(rm.dataset.rm);
      recents = recents.filter((_, k2) => k2 !== i);
      store(RKEY, recents);
      it.classList.add('gone');
      setTimeout(renderRecent, 260);
      return;
    }
    if (k === 'clear') { recents = []; store(RKEY, recents); renderRecent(); return; }
    if (k === 'more') {
      const btn = e.target.closest('[data-k="more"]');
      btn.disabled = true;
      try {
        const more = await sp.search(q, res.tracksNext, 'track');
        const start = res.tracks.length;
        res.tracks.push(...more.tracks);
        res.tracksNext = more.tracksNext;
        $('[data-k="songs"]', body).insertAdjacentHTML('beforeend', more.tracks.map((t, i) => trackRow(t, start + i)).join(''));
        markPlaying(body);
        if (res.tracksNext == null) btn.remove(); else btn.disabled = false;
      } catch { btn.disabled = false; toast('Couldn’t load more'); }
      return;
    }
    if (k === 'top') {
      haptic();
      remember(res.top);
      if (res.top.type === 'track') playTrackInContext(res.top); else openItem(res.top);
      return;
    }
    const c = e.target.closest('.card');
    if (c) {
      const list = res[c.parentElement.dataset.k];
      const x = list?.[Number(c.dataset.i)];
      if (x) { haptic(); remember(x); openItem(x); }
      return;
    }
    const item = e.target.closest('.row.item');
    if (item && item.closest('.list')?.dataset.k === 'recent') { haptic(); openItem(recents[Number(item.dataset.i)]); }
  });
  body.addEventListener('contextmenu', e => {
    const c = e.target.closest('.card');
    const item = e.target.closest('.row.item');
    const top = e.target.closest('[data-k="top"]');
    let x = null;
    if (c) x = res?.[c.parentElement.dataset.k]?.[Number(c.dataset.i)];
    else if (item && item.closest('.list')?.dataset.k === 'recent') x = recents[Number(item.dataset.i)];
    else if (top && res?.top && res.top.type !== 'track') x = res.top;
    if (!x) return;
    e.preventDefault();
    itemActions(x);
  });
  wireTracks(body, row => (row.closest('.list')?.dataset.k === 'recent' ? recents : res?.tracks || []), (i, t) => {
    remember(t);
    playTrackInContext(t);
  });

  renderRecent();
  return { el: v, onShow() { if (!q) renderRecent(); } };
}

/* ───────── Library ───────── */
function libraryView() {
  const v = el(`<div class="view library">
    <header class="page-head"><h1 class="page-title">Library</h1></header>
    <div class="chips"><button class="chip" data-f="playlist">Playlists</button><button class="chip" data-f="album">Albums</button><button class="chip" data-f="artist">Artists</button></div>
    <div class="lib-list">${skRows(9)}</div></div>`);
  const list = $('.lib-list', v);
  let filter = store('lumen.libFilter') || null, items = null, shown = [], loadedAt = 0;

  async function load() {
    loadedAt = Date.now();
    const [pl, al, ar] = await Promise.allSettled([lib.playlists(), lib.albums(), lib.artists()]);
    if ([pl, al, ar].every(r => r.status === 'rejected')) {
      list.innerHTML = errorBox(pl.reason?.message);
      list.querySelector('[data-retry]').onclick = load;
      return;
    }
    items = [{ type: 'liked', name: 'Liked Songs' }, ...(pl.value || []), ...(al.value || []), ...(ar.value || [])];
    render();
  }
  function render() {
    v.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.f === filter));
    if (!items) return;
    shown = items.filter(x => !filter || x.type === filter || (filter === 'playlist' && x.type === 'liked'));
    list.innerHTML = shown.length ? shown.map((x, i) => itemRow(x, i)).join('') : '<div class="empty">Nothing here yet.</div>';
  }
  v.querySelector('.chips').addEventListener('click', e => {
    const c = e.target.closest('.chip');
    if (!c) return;
    haptic();
    filter = filter === c.dataset.f ? null : c.dataset.f;
    store('lumen.libFilter', filter);
    render();
    v.scrollTo({ top: 0 });
  });
  list.addEventListener('click', e => {
    const row = e.target.closest('.row.item');
    if (row) { haptic(); openItem(shown[Number(row.dataset.i)]); }
  });
  list.addEventListener('contextmenu', e => {
    const row = e.target.closest('.row.item');
    if (!row) return;
    e.preventDefault();
    itemActions(shown[Number(row.dataset.i)]);
  });

  render();
  load();
  return { el: v, onShow() { if (Date.now() - loadedAt > 10 * 60_000) { lib.invalidate(); load(); } } };
}

/* ───────── Playlist / Album / Liked Songs ───────── */
/** The shuffle button is a switch, like Spotify's: it lights up while shuffle is on, and every song you
 *  skip to then comes in random order. With nothing playing yet it only remembers the choice for Play. */
function toggleShuffle() {
  haptic();
  const on = !player.pb?.shuffle;
  if (player.pb?.device) player.shuffle(); else player.local({ shuffle: on });
  toast(on ? 'Shuffle on' : 'Shuffle off');
}
function wireShuffleBtn(v, root) {
  const paint = () => {
    const b = $('[data-a="shuffle"]', root);
    if (!b) return;
    const on = !!player.pb?.shuffle;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  player.on(t => { if (v.isConnected && t === 'state') paint(); });
  return paint;
}

function collectionView(kind, id, preview) {
  const v = el(`<div class="view coll has-topbar">
    ${topbar(kind !== 'liked')}
    <div class="ch">
      <div class="ch-bg"></div>
      <div class="ch-art-wrap">${kind === 'liked' ? `<div class="ch-art liked-art">${icon('heartFill')}</div>`
        : preview?.image ? art(preview.image, 'ch-art') : '<div class="ch-art sk"></div>'}</div>
      <h1 class="ch-name">${kind === 'liked' ? 'Liked Songs' : '<span class="sk sk-line"></span>'}</h1>
      <div class="ch-meta"><span class="sk sk-line"></span></div>
      <div class="ch-desc hidden"></div>
      <div class="ch-actions"></div>
    </div>
    <div class="tracklist${kind === 'album' ? ' nums' : ''}">${skRows(6)}</div><div class="list-foot"></div></div>`);
  wireTopbar(v, 330, () => info && itemActions(info));
  const head = $('.ch', v), list = $('.tracklist', v), foot = $('.list-foot', v);
  let info = null, tracks = [], next = null, pager = null, loading = false, saved = false;
  if (preview?.image) paintGlow($('.ch-bg', v), preview.image);

  async function load() {
    try {
      if (kind === 'liked') {
        const p = await sp.likedPage(0);
        info = { type: 'liked', name: 'Liked Songs', total: p.total };
        tracks = p.items; next = p.next;
        pager = o => sp.likedPage(o);
      } else if (kind === 'playlist') {
        info = await sp.playlist(id);
        if (info.firstPage) { tracks = info.firstPage.items; next = info.firstPage.next; pager = o => sp.playlistItems(id, o); }
      } else {
        info = await sp.album(id);
        tracks = info.firstPage.items; next = info.firstPage.next;
        pager = o => sp.albumTracks(id, o, info.ref || info);
      }
    } catch (e) {
      $('.ch-meta', v).innerHTML = '';
      list.innerHTML = errorBox(e.message);
      list.querySelector('[data-retry]').onclick = () => { list.innerHTML = skRows(6); load(); };
      return;
    }
    renderHead();
    if (kind === 'playlist') wirePin($('[data-a="pin"]', head), info);
    if (kind === 'playlist' && !info.firstPage) {
      list.innerHTML = '<div class="note-card glass-card"><b>Song list not available</b><br>Spotify only lets apps show the songs of playlists you created. You can still play or shuffle this playlist.</div>';
    } else {
      list.innerHTML = tracks.map((t, i) => trackRow(t, i, { num: kind === 'album' })).join('') || '<div class="empty">No songs yet.</div>';
      markPlaying(list);
    }
    if (kind === 'album') sp.libraryContains([info.uri]).then(([v2]) => { saved = !!v2; paintSave(); }).catch(() => {});
    observe();
  }

  /** Header: big centered cover with its glow behind, name + details under it, a row of glass buttons. */
  function renderHead() {
    const count = info.total ?? tracks.length;
    const minutes = count && tracks.length >= count ? fmtLong(tracks.reduce((s, t) => s + (t.duration || 0), 0)) : '';
    const kindLabel = kind === 'album' ? ({ single: 'Single', compilation: 'Compilation' }[info.albumType] || 'Album') : 'Playlist';
    const by = kind === 'album' ? artistNames(info) : kind === 'playlist' ? info.owner : (player.me?.name || '');
    const meta = [by ? `<b class="ch-by">${esc(by)}</b>` : '', kind === 'album' ? esc(info.year || '') : '',
      count != null ? `${count} song${count === 1 ? '' : 's'}` : '', minutes].filter(Boolean).join(' · ');
    const cover = info.imageLarge || info.image;
    if (kind !== 'liked') {
      paintGlow($('.ch-bg', v), info.image || cover);
      const cur = $('.ch-art', v);
      if (cur?.tagName === 'IMG' && cover) { // already showing the tapped cover: swap in the sharp one once it's loaded
        if (cur.getAttribute('src') !== cover) { const big = new Image(); big.onload = () => { cur.src = cover; }; big.src = cover; }
      } else $('.ch-art-wrap', v).innerHTML = art(cover, 'ch-art');
    }
    $('.ch-name', v).textContent = info.name;
    $('.ch-meta', v).innerHTML = [kindLabel, meta].filter(Boolean).join(' · ');
    const desc = $('.ch-desc', v);
    desc.textContent = info.description || '';
    desc.classList.toggle('hidden', !info.description);
    const side = kind === 'album' ? `<button class="icon-btn" data-a="save" aria-label="Save to library">${icon('heart')}</button>`
      : kind === 'playlist' ? `<button class="icon-btn" data-a="pin" aria-label="Pin to Home">${icon('pin')}</button>` : '<span class="ch-gap"></span>';
    $('.ch-actions', v).innerHTML = `<button class="icon-btn" data-a="shuffle" aria-label="Shuffle">${icon('shuffle')}</button>`
      + `<button class="ch-play" data-a="play" aria-label="Play">${icon('play')}</button>` + side;
    $('.topbar-title', v).textContent = info.name;
    paintPlay();
    paintShuffle();
  }

  /** Is this playlist / album what Spotify is playing right now (playing or paused)? */
  function isCurrent() {
    if (!info || !player.track) return false;
    const ctx = player.pb?.context?.uri;
    if (kind === 'liked') return !!ctx?.endsWith(':collection') || (!ctx && tracks.some(t => t.uri === player.track.uri));
    return ctx === info.uri;
  }

  /** The big round button shows pause while this collection is playing. */
  function paintPlay() {
    const b = $('.ch-play', head);
    if (!b) return;
    const on = isCurrent() && player.playing;
    setIcon(b, on ? 'pause' : 'play');
    b.setAttribute('aria-label', on ? 'Pause' : 'Play');
  }
  player.on(type => { if (v.isConnected && (type === 'state' || type === 'track' || type === 'context')) paintPlay(); });
  const paintShuffle = wireShuffleBtn(v, head);

  function paintSave() {
    const b = $('[data-a="save"]', head);
    if (!b) return;
    b.innerHTML = icon(saved ? 'heartFill' : 'heart');
    b.classList.toggle('on', saved);
  }

  async function toggleSave() {
    haptic();
    saved = !saved;
    paintSave();
    try {
      if (saved) await sp.librarySave([info.uri]); else await sp.libraryRemove([info.uri]);
      toast(saved ? 'Saved to your library' : 'Removed from your library');
      lib.invalidate('al');
    } catch (err) { saved = !saved; paintSave(); player.handleError(err); }
  }

  function play(shuffle) {
    haptic();
    const total = info.total ?? tracks.length;
    const rnd = total ? Math.floor(Math.random() * Math.min(total, tracks.length || total)) : 0;
    if (kind === 'liked') { if (tracks.length) player.playLiked(tracks, shuffle ? rnd : 0, shuffle); return; }
    player.playContext(info.uri, {
      offsetPosition: shuffle ? (total ? rnd : undefined) : 0,
      track: shuffle ? tracks[rnd] : tracks[0],
      shuffle,
    });
  }

  head.addEventListener('click', e => {
    if (!info) return;
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'play') { if (isCurrent()) { haptic(); player.toggle(); } else play(!!player.pb?.shuffle); } // pause / resume if it's already on
    if (a === 'shuffle') toggleShuffle();
    if (a === 'save') toggleSave();
    if (e.target.closest('.ch-by') && kind === 'album' && info.artists?.[0]?.id) go(`artist/${info.artists[0].id}`);
  });
  wireTracks(list, () => tracks, (i, t) => {
    if (kind === 'liked') player.playLiked(tracks, i);
    else player.playContext(info.uri, { offsetUri: t.uri, track: t });
  });

  function observe() {
    if (next == null || !pager) return;
    const io = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || loading || next == null) return;
      loading = true;
      foot.innerHTML = '<div class="spinner"></div>';
      try {
        const p = await pager(next);
        const start = tracks.length;
        tracks.push(...p.items);
        next = p.next;
        list.insertAdjacentHTML('beforeend', p.items.map((t, i) => trackRow(t, start + i, { num: kind === 'album' })).join(''));
        markPlaying(list);
      } catch { next = null; }
      foot.innerHTML = '';
      loading = false;
      if (next == null) io.disconnect();
    }, { root: v, rootMargin: '700px' });
    io.observe(foot);
  }

  load();
  return { el: v };
}

/* ───────── Artist ───────── */
const POPULAR_PREVIEW = 5;
const numRow = (t, i) => trackRow(t, i).replace('>', `><div class="st-num">${i + 1}</div>`);
const likedByArtist = async id => (await lib.liked()).filter(t => t.artists?.some(x => x.id === id));

function artistView(id, preview) {
  const v = el(`<div class="view artist has-topbar">
    ${topbar()}
    <div class="artist-hero">${preview?.image ? `<img class="ah-photo" src="${esc(preview.image)}" alt="">` : '<div class="ah-photo sk"></div>'}<h1></h1></div>
    <div class="ch-actions ar-actions"></div>
    <div class="ar-popular"></div>
    <div class="artist-body">${skCards(3)}</div></div>`);
  wireTopbar(v, 300, () => artist && itemActions(artist));
  const heroEl = $('.artist-hero', v), actions = $('.ar-actions', v), popEl = $('.ar-popular', v), body = $('.artist-body', v);
  let artist = null, albums = [], singles = [], popular = [], popAll = false, liked = null;

  async function load() {
    const [a, al, si] = await Promise.allSettled([sp.artist(id), sp.artistAlbums(id, 'album'), sp.artistAlbums(id, 'single')]);
    if (a.status === 'rejected') {
      heroEl.innerHTML = '';
      body.innerHTML = errorBox(a.reason?.message);
      body.querySelector('[data-retry]').onclick = load;
      return;
    }
    artist = a.value;
    albums = al.value || [];
    singles = si.value || [];
    // the photo fades into the background; just the name on it
    const shown = $('img.ah-photo', heroEl);
    if (shown && artist.imageLarge) { // keep the tapped photo; swap in the sharp one once it's loaded
      const big = new Image(); big.onload = () => { shown.src = artist.imageLarge; }; big.src = artist.imageLarge;
      $('h1', heroEl).textContent = artist.name;
    } else heroEl.innerHTML = (artist.imageLarge ? `<img class="ah-photo" src="${esc(artist.imageLarge)}" alt="">` : `<div class="ah-photo ph">${icon('artist')}</div>`)
      + `<h1>${esc(artist.name)}</h1>`;
    $('.topbar-title', v).textContent = artist.name;
    actions.innerHTML = `<button class="ch-play" data-a="play" aria-label="Play">${icon('play')}</button>`
      + `<button class="icon-btn" data-a="shuffle" aria-label="Shuffle">${icon('shuffle')}</button>`
      + `<button class="icon-btn ar-heart" data-a="liked" aria-label="Your liked songs by ${esc(artist.name)}">${icon('heart')}</button>`
      + `<button class="icon-btn" data-a="pin" aria-label="Pin to Home">${icon('pin')}</button>`;
    wirePin($('[data-a="pin"]', actions), artist);
    paintPlay();
    paintShuffle();
    body.innerHTML = (albums.length ? `<div class="sec-h"><h2>Albums</h2></div><div class="hscroll" data-k="albums">${albums.map((x, i) => card(x, i, x.year)).join('')}</div>` : '')
      + (singles.length ? `<div class="sec-h"><h2>Singles & EPs</h2></div><div class="hscroll" data-k="singles">${singles.map((x, i) => card(x, i, x.year)).join('')}</div>` : '')
      + (!albums.length && !singles.length && !popular.length ? '<div class="empty">No releases to show.</div>' : '');
    loadPopular();
    likedByArtist(id).then(l => { liked = l; paintHeart(); }).catch(() => { liked = []; paintHeart(); });
  }

  /* their most popular songs */
  async function loadPopular() {
    popEl.innerHTML = `<div class="sec-h"><h2>Popular</h2></div>${skRows(3)}`;
    try { popular = await sp.artistTop(id, artist.name); } catch { popular = []; }
    renderPopular();
  }
  function renderPopular() {
    if (!popular.length) { popEl.innerHTML = ''; return; }
    const shown = popAll ? popular : popular.slice(0, POPULAR_PREVIEW);
    popEl.innerHTML = `<div class="sec-h"><h2>Popular</h2></div><div class="list">${shown.map(numRow).join('')}</div>`
      + (popular.length > POPULAR_PREVIEW ? `<button class="more-btn" data-a="more">${popAll ? 'Show less' : 'Show more'}</button>` : '');
    markPlaying(popEl);
  }
  popEl.addEventListener('click', e => {
    if (e.target.closest('[data-a="more"]')) { haptic(); popAll = !popAll; renderPopular(); }
  });
  wireTracks(popEl, () => popular, i => player.playUris(popular, i));

  /* the heart: your liked songs by them (filled, with a count, once there are some) */
  function paintHeart() {
    const b = $('.ar-heart', actions);
    if (!b) return;
    const n = liked?.length || 0;
    b.innerHTML = `${icon(n ? 'heartFill' : 'heart')}${n ? `<span>${n}</span>` : ''}`;
    b.classList.toggle('on', n > 0);
  }

  function isCurrent() { return !!artist && !!player.track && player.pb?.context?.uri === artist.uri; }
  const paintShuffle = wireShuffleBtn(v, actions);
  function paintPlay() {
    const b = $('.ch-play', actions);
    if (!b) return;
    const on = isCurrent() && player.playing;
    setIcon(b, on ? 'pause' : 'play');
    b.setAttribute('aria-label', on ? 'Pause' : 'Play');
  }
  player.on(type => { if (v.isConnected && (type === 'state' || type === 'track' || type === 'context')) paintPlay(); });

  actions.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!artist) return;
    if (a === 'liked') {
      haptic();
      if (liked && !liked.length) toast(`You haven’t liked any songs by ${artist.name} yet`);
      else go(`artistliked/${id}`);
      return;
    }
    if (a === 'shuffle') { toggleShuffle(); return; }
    if (a !== 'play') return;
    haptic();
    if (isCurrent()) player.toggle(); // the big button pauses / resumes this artist
    else player.playContext(artist.uri, { shuffle: !!player.pb?.shuffle });
  });

  body.addEventListener('click', e => {
    const c = e.target.closest('.card');
    if (c) {
      const list = c.parentElement.dataset.k === 'albums' ? albums : singles;
      haptic();
      openItem(list[Number(c.dataset.i)]);
    }
  });
  body.addEventListener('contextmenu', e => {
    const c = e.target.closest('.card');
    if (!c) return;
    e.preventDefault();
    itemActions((c.parentElement.dataset.k === 'albums' ? albums : singles)[Number(c.dataset.i)]);
  });

  load();
  return { el: v };
}

/* ───────── Your liked songs by one artist (the heart on their page) ───────── */
function artistLikedView(id) {
  const v = el(`<div class="view coll has-topbar">
    ${topbar(false)}
    <div class="ch">
      <div class="ch-bg"></div>
      <div class="ch-art-wrap al-art"><div class="ch-art round sk"></div></div>
      <h1 class="ch-name"><span class="sk sk-line"></span></h1>
      <div class="ch-meta"></div>
      <div class="ch-actions"></div>
    </div>
    <div class="tracklist">${skRows(6)}</div></div>`);
  wireTopbar(v, 330);
  const head = $('.ch', v), list = $('.tracklist', v);
  let tracks = [];

  async function load() {
    let artist;
    try { [artist, tracks] = await Promise.all([sp.artist(id), likedByArtist(id)]); } catch (e) {
      $('.ch-name', v).innerHTML = '';
      list.innerHTML = errorBox(e.message);
      list.querySelector('[data-retry]').onclick = () => { list.innerHTML = skRows(6); load(); };
      return;
    }
    const img = artist.imageLarge || artist.image;
    paintGlow($('.ch-bg', v), artist.image || img);
    $('.al-art', v).innerHTML = art(img, 'ch-art round', 'artist') + `<span class="al-badge">${icon('heartFill')}</span>`;
    $('.ch-name', v).textContent = artist.name;
    $('.ch-meta', v).textContent = `Liked songs · ${tracks.length} song${tracks.length === 1 ? '' : 's'}`;
    $('.ch-actions', v).innerHTML = `<button class="icon-btn" data-a="shuffle" aria-label="Shuffle">${icon('shuffle')}</button>`
      + `<button class="ch-play" data-a="play" aria-label="Play">${icon('play')}</button><span class="ch-gap"></span>`;
    $('.topbar-title', v).textContent = `Liked · ${artist.name}`;
    list.innerHTML = tracks.map((t, i) => trackRow(t, i)).join('') || '<div class="empty">No liked songs by them yet.</div>';
    markPlaying(list);
    paintPlay();
    paintShuffle();
  }

  // these play as a plain list of songs, so "current" = one of them is playing without a playlist / album
  const isCurrent = () => !!player.track && !player.pb?.context && tracks.some(t => t.uri === player.track.uri);
  const paintShuffle = wireShuffleBtn(v, head);
  function paintPlay() {
    const b = $('.ch-play', head);
    if (!b) return;
    const on = isCurrent() && player.playing;
    setIcon(b, on ? 'pause' : 'play');
    b.setAttribute('aria-label', on ? 'Pause' : 'Play');
  }
  player.on(type => { if (v.isConnected && (type === 'state' || type === 'track' || type === 'context')) paintPlay(); });

  head.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'shuffle') { toggleShuffle(); return; }
    if (!a || !tracks.length) return;
    haptic();
    if (a === 'play' && isCurrent()) { player.toggle(); return; }
    if (a === 'play' && !player.pb?.shuffle) { player.playUris(tracks, 0); return; }
    const mixed = tracks.slice();
    for (let i = mixed.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
    player.playUris(mixed, 0);
  });
  wireTracks(list, () => tracks, i => player.playUris(tracks, i));

  load();
  return { el: v };
}

export { isDemo };
