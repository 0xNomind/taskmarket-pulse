// Browser side: chain and range switches, links per view, tooltips, relative
// times. The page arrives fully rendered; this script only fetches the model
// JSON published with the same build (never the Taskmarket API).

import { SECTION_RENDER, sectionPulse, ago, utcStamp } from './render.mjs';
import { VIEW_KEYS, VIEW_LABEL, RANGES, SECTIONS } from './config.mjs';

// The page arrives fully rendered; the model (every number, as JSON from the
// same build) is only needed for switching chains and ranges.
const holder = document.getElementById('model');
let model = null;
const modelReady = fetch(holder.dataset.src, { credentials: 'omit' })
  .then((r) => (r.ok ? r.json() : fetch('data/model.json').then((x) => x.json())))
  .then((m) => (model = m))
  .catch(() => null);
const state = { view: 'all', range: '30d', section: null, feedType: '' };
const RANGED = new Set(['time', 'rhythm']);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ---- links: #<chain>/<section>[/<range>] ----
function readHash() {
  const [v, sec, r] = decodeURIComponent(location.hash.slice(1)).split('/');
  if (VIEW_KEYS.includes(v)) state.view = v;
  if (SECTIONS.some((s) => s.id === sec)) state.section = sec;
  if (RANGES.includes(r)) state.range = r;
}
function hashFor(section = state.section) {
  const parts = [state.view, section || 'pulse'];
  if (RANGED.has(section) && state.range !== '30d') parts.push(state.range);
  return '#' + parts.join('/');
}
function writeHash() {
  history.replaceState(null, '', hashFor());
}

// ---- scrolling to a view ----
// Offscreen sections are skipped by the browser until needed (fast first
// paint); before jumping to a section, lay them all out so it lands exactly.
function goTo(id, smooth) {
  document.documentElement.classList.add('cv-off');
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }));
}

// ---- rendering ----
function widthOf(el) {
  return Math.max(280, Math.floor(el.getBoundingClientRect().width));
}
function renderSection(id) {
  const el = $(`[data-render="${id}"]`);
  if (!el || !model) return;
  el.innerHTML = SECTION_RENDER[id](model, { ...state, width: widthOf(el), now: Date.now() });
}
function renderPulse() {
  if (!model) return;
  const p = sectionPulse(model, state);
  $('[data-h1]').innerHTML = p.h1;
  $('[data-render="pulse-tiles"]').innerHTML = p.tiles;
  $('[data-render="pulse-note"]').innerHTML = p.note;
  $('[data-render="pulse-compare"]').innerHTML = p.compare;
  $('[data-render="pulse-spark"]').innerHTML = p.spark;
  $('[data-eyebrow]').textContent = VIEW_LABEL[state.view];
}
function renderAll() {
  renderPulse();
  Object.keys(SECTION_RENDER).forEach(renderSection);
  syncControls();
}
function syncControls() {
  $$('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  $$('[data-range]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.range === state.range)));
  $$('[data-nav]').forEach((a) => (a.href = `#${state.view}/${a.dataset.nav}`));
  $$('[data-share]').forEach((a) => (a.href = `v/${state.view}/${a.dataset.share}/`));
  $$('[data-card]').forEach((a) => (a.href = `og/${state.view}-${a.dataset.card}.png`));
}

// ---- controls ----
document.addEventListener('click', async (e) => {
  const v = e.target.closest('[data-view]');
  if (v) {
    state.view = v.dataset.view;
    await modelReady;
    renderAll();
    writeHash();
    return;
  }
  const r = e.target.closest('[data-range]');
  if (r) {
    state.range = r.dataset.range;
    await modelReady;
    for (const id of RANGED) renderSection(id);
    syncControls();
    state.section = r.closest('[data-section]')?.dataset.section || state.section;
    writeHash();
    return;
  }
  const ft = e.target.closest('[data-feedtype]');
  if (ft) {
    state.feedType = ft.dataset.feedtype;
    renderSection('feed');
    return;
  }
  const nav = e.target.closest('[data-nav]');
  if (nav) {
    e.preventDefault();
    state.section = nav.dataset.nav;
    writeHash();
    goTo(state.section, true);
    return;
  }
  const share = e.target.closest('[data-share]');
  if (share) {
    e.preventDefault();
    const url = new URL(share.getAttribute('href'), location.href).href;
    const title = `${VIEW_LABEL[state.view]} · ${SECTIONS.find((s) => s.id === share.dataset.share)?.label} · Taskmarket market pulse`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title, url });
      else {
        await navigator.clipboard.writeText(url);
        share.textContent = 'Copied';
        share.classList.add('done');
        setTimeout(() => {
          share.textContent = 'Link';
          share.classList.remove('done');
        }, 1600);
      }
    } catch {
      location.href = url;
    }
  }
});

// ---- tooltips (mouse, touch and keyboard focus) ----
const tip = $('#tip');
function showTip(target, x, y) {
  tip.textContent = target.getAttribute('data-tip');
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 14));
  const top = y + 18 + r.height > window.innerHeight ? y - r.height - 12 : y + 18;
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}
document.addEventListener('pointermove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (t) showTip(t, e.clientX, e.clientY);
  else tip.hidden = true;
});
document.addEventListener('pointerdown', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (t && e.pointerType !== 'mouse') showTip(t, e.clientX, e.clientY);
});
document.addEventListener('scroll', () => (tip.hidden = true), { passive: true });

// ---- relative times ----
function tick() {
  const now = Date.now();
  $$('.feed time[datetime]').forEach((t) => (t.textContent = ago(t.getAttribute('datetime'), now)));
  const asOf = holder.dataset.asof;
  const rel = ago(asOf, now);
  $$('[data-asof-short]').forEach((t) => (t.textContent = `${utcStamp(asOf).replace(/^\d+ \w+ \d+, /, '')} (${rel})`));
}

// ---- section highlight in the nav ----
const io = new IntersectionObserver(
  (entries) => {
    for (const en of entries) {
      if (en.isIntersecting) $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === en.target.id));
    }
  },
  { rootMargin: '-45% 0px -50% 0px' },
);
$$('section[id]').forEach((s) => io.observe(s));

// ---- re-render on width changes ----
// The page arrives rendered for a desktop width; only redraw when the real
// width differs (phones, tablets), and do it after the first paint.
let lastW = Number(holder.dataset.ssrWidth) || 0;
let rt;
new ResizeObserver(() => {
  const w = Math.round(document.querySelector('main').getBoundingClientRect().width);
  if (Math.abs(w - lastW) < 8) return;
  lastW = w;
  clearTimeout(rt);
  rt = setTimeout(() => modelReady.then(() => Object.keys(SECTION_RENDER).forEach(renderSection)), 120);
}).observe(document.querySelector('main'));

// Once the page has loaded, lay out every section (so full-page screenshots,
// printing and find-in-page see everything).
const layoutAll = () => setTimeout(() => document.documentElement.classList.add('cv-off'), 200);
if (document.readyState === 'complete') layoutAll();
else window.addEventListener('load', layoutAll, { once: true });

readHash();
syncControls();
if (state.view !== 'all' || state.range !== '30d') modelReady.then(renderAll);
tick();
setInterval(tick, 30_000);
if (state.section) goTo(state.section, false);
window.addEventListener('hashchange', async () => {
  readHash();
  await modelReady;
  renderAll();
  if (state.section) goTo(state.section, true);
});
