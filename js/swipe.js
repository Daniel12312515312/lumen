// Swipe a song sideways (either way) to add it to the queue — like Spotify's swipe on a song.
// The song slides inside its glass panel and uncovers a "queue" bubble that stays put behind it.
// Moves are written once per frame and only touch transform / opacity, so it stays smooth.
import { icon, haptic } from './util.js';
import { player } from './player.js';

const ARM = 0.26; // share of the row's width to drag before letting go adds it

export function wireSwipeToQueue() {
  let g = null, swallowClick = false, raf = 0;

  const canSwipe = row => row && !row.classList.contains('dim') && /^spotify:(track|episode|local):/.test(row.dataset.uri || '')
    && !row.closest('#np, #queue, #sheet-root');

  function paint() {
    raf = 0;
    if (!g?.on) return;
    const { row, hint, dx, lim } = g;
    row.style.transform = `translate3d(${dx}px,0,0)`;
    const side = dx < 0 ? 'right' : 'left';
    if (hint.dataset.side !== side) { hint.dataset.side = side; }
    const t = Math.min(1, Math.abs(dx) / lim);
    hint.style.setProperty('--t', t.toFixed(3));
  }

  addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || g) return; // on PC: right-click → Add to queue
    const row = e.target.closest?.('.row.track');
    if (!canSwipe(row) || e.target.closest('.row-more')) return;
    g = { id: e.pointerId, row, x0: e.clientX, y0: e.clientY, dx: 0, on: false, armed: false, w: row.offsetWidth || innerWidth };
    g.lim = g.w * ARM;
  }, { passive: true });

  addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { g = null; return; } // it's a scroll
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      g.on = true;
      g.x0 += Math.sign(dx) * 12; // start from where the drag was recognised: no jump
      const host = g.row.parentElement;
      g.hint = document.createElement('span');
      g.hint.className = 'sw-hint';
      g.hint.innerHTML = `<i>${icon('addQueue')}</i>`;
      g.hint.style.top = `${g.row.offsetTop}px`;
      g.hint.style.height = `${g.row.offsetHeight}px`;
      host.insertBefore(g.hint, g.row);
      g.row.getAnimations().forEach(a => a.cancel());
      g.row.classList.remove('sw-fade', 'sw-added');
      g.row.classList.add('swiping');
      try { g.row.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    // follows the finger, with resistance past the point where it's armed
    const raw = e.clientX - g.x0, lim = g.lim;
    const mag = Math.abs(raw) <= lim ? Math.abs(raw) : lim + (Math.abs(raw) - lim) * .3;
    g.dx = Math.sign(raw) * mag;
    const armed = Math.abs(raw) >= lim;
    if (armed !== g.armed) { g.armed = armed; g.hint.classList.toggle('armed', armed); if (armed) haptic(8); }
    if (!raf) raf = requestAnimationFrame(paint);
  }, { passive: true });

  const end = e => {
    if (!g || e.pointerId !== g.id) return;
    const { row, hint, on, armed, dx } = g;
    g = null;
    if (!on) return;
    cancelAnimationFrame(raf); raf = 0;
    swallowClick = true; // the lift would otherwise count as a tap on the song
    setTimeout(() => { swallowClick = false; }, 60);
    const add = armed && e.type === 'pointerup';
    // spring home; the bubble shrinks away underneath
    row.style.transform = '';
    if (add) row.classList.add('sw-added'); // lights up while it springs home
    const back = row.animate([{ transform: `translate3d(${dx}px,0,0)` }, { transform: 'none' }],
      { duration: add ? 520 : 420, easing: 'cubic-bezier(.3,1.3,.5,1)' });
    hint.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, delay: add ? 160 : 0, easing: 'ease', fill: 'forwards' });
    back.onfinish = back.oncancel = () => {
      // the glass under the row fades out instead of snapping away
      row.classList.remove('swiping');
      row.classList.add('sw-fade');
      setTimeout(() => { row.classList.remove('sw-fade', 'sw-added'); hint.remove(); }, add ? 900 : 620);
    };
    if (add) {
      haptic(14);
      player.addToQueue({ uri: row.dataset.uri, name: row.querySelector('.row-title')?.textContent || '' });
    }
  };
  addEventListener('pointerup', end, true);
  addEventListener('pointercancel', end, true);
  // window capture runs before every other click handler
  addEventListener('click', e => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; } }, true);
}
