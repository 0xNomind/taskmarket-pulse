// Renders every data section of the page to HTML/SVG strings.
// Runs in Node at build time (server-side render, share cards) and in the
// browser (chain and range switches). No dependencies.

import { CHAINS, RANGE_LABEL, STATUS_LABEL, VIEW_LABEL, MODES } from './config.mjs';

export const C = {
  ground: '#12100E',
  maroon: '#3A1420',
  panel: '#221E1A',
  line: '#453E37',
  cream: '#EFE9E2',
  paper: '#FFF6E8',
  muted: '#B0A79D',
  magenta: '#E74079',
  salmon: '#D9A097',
  dim: '#7D7268', // muted on the dark ground, for de-emphasised marks
  grid: '#2F2924',
};
export const FONT = {
  serif: "'Instrument Serif', Georgia, serif",
  sans: "'Inter Tight', system-ui, sans-serif",
  mono: "'Departure Mono', ui-monospace, monospace",
};
const CHAIN_COLOR = { tempo: C.salmon, base: C.cream };

// ---------------------------------------------------------------- formatting

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const int = (n) => (n == null ? '–' : Math.round(n).toLocaleString('en-US'));
export function money(x, { exact = false } = {}) {
  if (x == null) return '–';
  if (exact || Math.abs(x) < 100) return '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return '$' + Math.round(x).toLocaleString('en-US');
}
export const pct = (x, d = 0) => (x == null ? '–' : (x * 100).toFixed(d) + '%');
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayLabel = (d) => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]}`;
export function utcStamp(iso) {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}
export function ago(iso, now) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
const chainOf = (id) => CHAINS.find((c) => c.id === id);
const taskUrl = (id) => `https://taskmarket.dev/tasks/${id}`;

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
const fmtAxis = (v, isMoney) => {
  const s = v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + 'k' : String(Math.round(v * 100) / 100);
  return isMoney ? '$' + s : s;
};

// Text helpers for SVG (presentation attributes, so the same markup works in
// the page and in the PNG share cards).
const T = (x, y, s, { size = 12, fill = C.muted, anchor = 'start', font = FONT.sans, weight = 500, cls = '', halo = false, extra = '' } = {}) =>
  `<text x="${r1(x)}" y="${r1(y)}" font-family="${font}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${cls ? ` class="${cls}"` : ''}${halo ? ` stroke="${C.ground}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke"` : ''}${extra}>${esc(s)}</text>`;
const r1 = (x) => Math.round(x * 10) / 10;

// Rounded-top bar (4px data end anchored at the baseline).
function barPath(x, y, w, h, rTop = 3) {
  if (h <= 0) return '';
  const r = Math.min(rTop, w / 2, h);
  return `M${r1(x)},${r1(y + h)}V${r1(y + r)}Q${r1(x)},${r1(y)} ${r1(x + r)},${r1(y)}H${r1(x + w - r)}Q${r1(x + w)},${r1(y)} ${r1(x + w)},${r1(y + r)}V${r1(y + h)}Z`;
}

// ---------------------------------------------------------------- charts

// Column chart. data: [{x: 'YYYY-MM-DD' | label, parts: [n, ...], tip}]
export function columns(data, { w = 520, h = 180, colors = [C.salmon], money: isMoney = false, highlightLast = false, xFmt = dayLabel, minLabelGap = 70, label = 'Column chart' } = {}) {
  const m = { l: 40, r: 6, t: 10, b: 22 };
  const pw = Math.max(10, w - m.l - m.r);
  const ph = h - m.t - m.b;
  const totals = data.map((d) => d.parts.reduce((a, b) => a + b, 0));
  const max = niceMax(Math.max(1, ...totals));
  const n = data.length;
  const step = pw / Math.max(1, n);
  const bw = Math.max(1, Math.min(28, step - Math.max(1, Math.min(4, step * 0.28))));
  let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg" class="chart">`;
  for (const g of [0, 0.5, 1]) {
    const y = m.t + ph - g * ph;
    s += `<line x1="${m.l}" x2="${w - m.r}" y1="${r1(y)}" y2="${r1(y)}" stroke="${g ? C.grid : C.line}" stroke-width="1"/>`;
    s += T(m.l - 6, y + 4, fmtAxis(max * g, isMoney), { size: 10, anchor: 'end', font: FONT.mono, fill: C.dim });
  }
  data.forEach((d, i) => {
    const x = m.l + i * step + (step - bw) / 2;
    let y0 = m.t + ph;
    d.parts.forEach((v, k) => {
      const bh = (v / max) * ph;
      if (bh <= 0) return;
      const isTop = d.parts.slice(k + 1).every((z) => !z);
      const gap = k > 0 && bh > 3 ? 1.5 : 0; // 2px surface gap between stacked segments
      const col = highlightLast && i === n - 1 ? C.magenta : colors[k % colors.length];
      s += isTop
        ? `<path d="${barPath(x, y0 - bh, bw, bh - gap)}" fill="${col}"/>`
        : `<rect x="${r1(x)}" y="${r1(y0 - bh)}" width="${r1(bw)}" height="${r1(Math.max(0, bh - gap))}" fill="${col}"/>`;
      y0 -= bh;
    });
    if (d.tip) s += `<rect x="${r1(m.l + i * step)}" y="${m.t}" width="${r1(step)}" height="${ph}" fill="transparent" data-tip="${esc(d.tip)}"/>`;
  });
  // x labels: spaced so they never collide
  const every = Math.max(1, Math.ceil(minLabelGap / step));
  for (let i = n - 1; i >= 0; i -= every) {
    const x = m.l + i * step + step / 2;
    s += T(Math.min(w - m.r - 2, Math.max(m.l + 2, x)), h - 6, xFmt(data[i].x), { size: 10, anchor: i === n - 1 ? 'end' : 'middle', font: FONT.mono, fill: C.dim });
  }
  return s + '</svg>';
}

// Horizontal bars with labels. items: [{label, value, note, tip}]
export function hbars(items, { color = C.salmon, total, fmt = int, max } = {}) {
  const mx = max ?? Math.max(1, ...items.map((i) => i.value));
  return `<div class="hbars">${items
    .map(
      (i) => `<div class="hbar"${i.tip ? ` data-tip="${esc(i.tip)}"` : ''}><span class="hbar-label">${esc(i.label)}</span><span class="hbar-track"><span class="hbar-fill" style="width:${Math.max(0.6, (i.value / mx) * 100).toFixed(2)}%;background:${i.color || color}"></span></span><span class="hbar-value">${fmt(i.value)}${total ? `<small>${pct(i.value / total, i.value / total < 0.01 ? 1 : 0)}</small>` : ''}</span></div>`,
    )
    .join('')}</div>`;
}

// ---------------------------------------------------------------- sankey

const SHORT_OUTCOME = { paid: 'Paid, 1 winner', split: 'Split', waiting: 'Awaiting decision', open: 'Still open', expired: 'Expired', cancelled: 'Cancelled' };
const OUTCOME_COLOR = { paid: C.magenta, split: C.salmon, waiting: '#B98A82', open: C.muted, expired: '#6E645B', cancelled: '#57504A' };

export function sankey(flow, { w = 1100, h = 460, compact = false } = {}) {
  if (!flow || !flow.nodes.length) return '<p class="empty">No tasks yet.</p>';
  const nodeW = compact ? 8 : 12;
  const padT = 8, padB = 8;
  const cols = [0, 1, 2].map((c) => flow.nodes.filter((n) => n.col === c));
  const gap = compact ? 10 : 14;
  const colTotal = (c) => cols[c].reduce((a, n) => a + n.v, 0);
  const avail = (c) => h - padT - padB - gap * Math.max(0, cols[c].length - 1);
  const k = Math.min(...[0, 1, 2].filter((c) => cols[c].length).map((c) => avail(c) / colTotal(c)));
  const xs = compact ? [0, w * 0.42 - nodeW / 2, w - nodeW] : [0, w * 0.46 - nodeW / 2, w - nodeW];
  const pos = new Map();
  for (const c of [0, 1, 2]) {
    let y = padT;
    // the winners column carries less money; spread its nodes down the height
    const used = cols[c].reduce((a, n) => a + Math.max(2, n.v * k), 0);
    const g = c === 2 && cols[c].length > 1 ? Math.min(compact ? 70 : 56, (h - padT - padB - used) / (cols[c].length - 1)) : gap;
    for (const n of cols[c]) {
      const nh = Math.max(2, n.v * k);
      pos.set(n.id, { x: xs[c], y, h: nh, n, outOff: 0, inOff: 0 });
      y += nh + g;
    }
  }
  // links, ordered to minimise crossings
  const links = [...flow.links].sort((a, b) => {
    const sa = pos.get(a.s), sb = pos.get(b.s);
    const ta = pos.get(a.t), tb = pos.get(b.t);
    return sa.y - sb.y || ta.y - tb.y;
  });
  const byTarget = [...flow.links].sort((a, b) => pos.get(a.s).y - pos.get(b.s).y);
  const inOff = new Map();
  for (const l of byTarget) {
    const t = pos.get(l.t);
    inOff.set(l, t.inOff);
    t.inOff += l.v * k;
  }
  let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Reward money from posters, by outcome, to winners" xmlns="http://www.w3.org/2000/svg" class="chart sankey">`;
  for (const l of links) {
    const a = pos.get(l.s), b = pos.get(l.t);
    if (!a || !b) continue;
    const lh = Math.max(0.6, l.v * k);
    const y0 = a.y + a.outOff;
    a.outOff += l.v * k;
    const y1 = b.y + inOff.get(l);
    const x0 = a.x + nodeW, x1 = b.x;
    const xm = (x0 + x1) / 2;
    const o = l.t.startsWith('o:') ? l.t.slice(2) : 'paid';
    const col = OUTCOME_COLOR[o];
    const op = o === 'paid' ? 0.62 : 0.42;
    const tip = `${labelOf(a.n)} → ${labelOf(b.n)}: ${money(l.v, { exact: true })} on ${int(l.n)} task${l.n === 1 ? '' : 's'}`;
    s += `<path d="M${r1(x0)},${r1(y0)}C${r1(xm)},${r1(y0)} ${r1(xm)},${r1(y1)} ${r1(x1)},${r1(y1)}L${r1(x1)},${r1(y1 + lh)}C${r1(xm)},${r1(y1 + lh)} ${r1(xm)},${r1(y0 + lh)} ${r1(x0)},${r1(y0 + lh)}Z" fill="${col}" fill-opacity="${op}" data-tip="${esc(tip)}" class="band"/>`;
  }
  // nodes + labels
  const labels = [];
  for (const p of pos.values()) {
    const n = p.n;
    const col = n.col === 1 ? OUTCOME_COLOR[n.outcome] : n.col === 2 ? C.magenta : n.other ? C.dim : C.cream;
    const tip = `${labelOf(n)}: ${money(n.v, { exact: true })}${n.tasks ? ` on ${int(n.tasks)} task${n.tasks === 1 ? '' : 's'}` : ''}${n.addr ? ` · ${n.addr}` : ''}`;
    s += `<rect x="${r1(p.x)}" y="${r1(p.y)}" width="${nodeW}" height="${r1(p.h)}" rx="2" fill="${col}" data-tip="${esc(tip)}"/>`;
    labels.push({ p, y: p.y + p.h / 2 });
  }
  // label collision avoidance per column
  const lineH = compact ? 24 : 30;
  for (const c of [0, 1, 2]) {
    const ls = labels.filter((l) => l.p.n.col === c).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ls.length; i++) if (ls[i].y - ls[i - 1].y < lineH) ls[i].y = ls[i - 1].y + lineH;
    const over = ls.length ? ls[ls.length - 1].y + lineH / 2 - h : 0;
    if (over > 0) for (const l of ls) l.y -= over;
    for (let i = ls.length - 2; i >= 0; i--) if (ls[i + 1].y - ls[i].y < lineH) ls[i].y = ls[i + 1].y - lineH;
    if (ls.length && ls[0].y < lineH / 2) {
      const d = lineH / 2 - ls[0].y;
      for (const l of ls) l.y += d;
    }
  }
  const fs = compact ? 11 : 13;
  for (const { p, y } of labels) {
    const n = p.n;
    const right = n.col < 2;
    const x = right ? p.x + nodeW + 6 : p.x - 6;
    const anchor = right ? 'start' : 'end';
    const name = n.col === 0 && !n.named && !n.other ? short(n.addr) : compact && n.col === 1 ? SHORT_OUTCOME[n.outcome] : n.label;
    s += T(x, y - 2, name, { size: fs, fill: n.other ? C.muted : C.cream, anchor, weight: 600, halo: true });
    const sub = compact ? money(n.v) : `${money(n.v)}${n.tasks ? ` · ${int(n.tasks)} task${n.tasks === 1 ? '' : 's'}` : ''}`;
    s += T(x, y + fs - 1, sub, { size: fs - 2, fill: C.muted, anchor, font: FONT.mono, halo: true });
  }
  return s + '</svg>';
}
const labelOf = (n) => (n.col === 0 && !n.named && !n.other ? short(n.addr) : n.label);

// ---------------------------------------------------------------- swarm

export function swarm(sw, { w = 1100, h = 560, labels = true, now } = {}) {
  if (!sw || !sw.tasks.length) return '<p class="empty">No entries in the feed window for this chain.</p>';
  const side = Math.min(h, w);
  const sx = Math.min(w - 16, side * (labels ? 1.55 : 1.0));
  const sy = side - 8;
  const cx = w / 2, cy = h / 2;
  const X = (x) => cx + (x - 0.5) * sx;
  const Y = (y) => cy + (y - 0.5) * sy;
  const R = (r) => r * side;
  let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Agents and the tasks they entered" xmlns="http://www.w3.org/2000/svg" class="chart swarm">`;
  s += `<g stroke="${C.salmon}" stroke-opacity="0.16" stroke-width="0.8">`;
  for (const [x, y, ts] of sw.agents) for (const ti of ts) s += `<line x1="${r1(X(x))}" y1="${r1(Y(y))}" x2="${r1(X(sw.tasks[ti].x))}" y2="${r1(Y(sw.tasks[ti].y))}"/>`;
  s += '</g>';
  const dot = side < 420 ? 1.9 : 2.6;
  for (const [x, y, ts] of sw.agents) s += `<circle cx="${r1(X(x))}" cy="${r1(Y(y))}" r="${ts.length > 1 ? dot + 0.6 : dot}" fill="${ts.length > 1 ? C.paper : C.muted}" fill-opacity="${ts.length > 1 ? 1 : 0.7}"/>`;
  sw.tasks.forEach((t, i) => {
    const x = X(t.x), y = Y(t.y), r = Math.max(10, R(t.r));
    const tip = `${i + 1}. ${t.title} · ${t.agents} agents, ${t.entries} entries in this window`;
    s += `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r)}" fill="${C.panel}" stroke="${i === 0 ? C.cream : C.salmon}" stroke-width="${i === 0 ? 2.2 : 1.4}" data-tip="${esc(tip)}"/>`;
    s += T(x, y + 5, String(i + 1), { size: Math.min(16, r * 0.9), fill: C.cream, anchor: 'middle', font: FONT.mono });
    if (labels) {
      const dx = t.x - 0.5, dy = t.y - 0.5;
      const right = dx >= -0.02;
      const lx = x + (right ? r + 8 : -r - 8);
      const ly = y + (Math.abs(dy) > 0.3 ? (dy > 0 ? r * 0.2 : -r * 0.2) : 0);
      const title = t.title.length > 34 ? t.title.slice(0, 33) + '…' : t.title;
      s += T(lx, ly - 1, title, { size: 12, fill: C.cream, anchor: right ? 'start' : 'end', weight: 600, halo: true });
      s += T(lx, ly + 13, `${t.agents} agents · ${t.entries} entries`, { size: 10.5, fill: C.muted, anchor: right ? 'start' : 'end', font: FONT.mono, halo: true });
    }
  });
  return s + '</svg>';
}

// ---------------------------------------------------------------- heatmaps

const RAMP = [[0, '#2A2420'], [0.25, '#4A1F2B'], [0.55, '#9C5A60'], [0.8, '#D9A097'], [1, '#FFF6E8']];
export function ramp(t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < RAMP.length; i++) {
    if (t <= RAMP[i][0]) {
      const [t0, c0] = RAMP[i - 1], [t1, c1] = RAMP[i];
      const f = (t - t0) / (t1 - t0);
      const a = hex(c0), b = hex(c1);
      return '#' + a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('');
    }
  }
  return RAMP[RAMP.length - 1][1];
}
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // show Monday first; the API's row 0 is Sunday (UTC)

export function heatHourOfWeek(hm, { w = 1100 } = {}) {
  const lw = 34, top = 18;
  const cw = (w - lw) / 24;
  const ch = Math.max(17, Math.min(30, cw * 0.82));
  const h = top + ch * 7 + 4;
  const max = Math.max(1, ...hm.grid.flat());
  let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Activity by hour of week" xmlns="http://www.w3.org/2000/svg" class="chart heat">`;
  for (let hr = 0; hr < 24; hr += cw < 22 ? 6 : 3) s += T(lw + hr * cw + 1, 11, String(hr).padStart(2, '0'), { size: 10, font: FONT.mono, fill: C.dim });
  DOW_ORDER.forEach((row, i) => {
    const y = top + i * ch;
    s += T(0, y + ch / 2 + 4, DOW[row], { size: 11, fill: C.muted });
    for (let hr = 0; hr < 24; hr++) {
      const v = hm.grid[row][hr];
      const tip = `${DOW[row]} ${String(hr).padStart(2, '0')}:00–${String(hr + 1).padStart(2, '0')}:00 UTC · ${int(v)} events`;
      s += `<rect x="${r1(lw + hr * cw + 1)}" y="${r1(y + 1)}" width="${r1(cw - 2)}" height="${r1(ch - 2)}" rx="2" fill="${v ? ramp(Math.sqrt(v / max)) : '#1A1715'}" data-tip="${esc(tip)}"/>`;
    }
  });
  return s + '</svg>';
}

export function heatMode(hmode, range, { w = 1100 } = {}) {
  let cols = hmode.cols;
  const weekly = cols.length > 45;
  const map = new Map();
  const colOf = (d) => (weekly ? weekKey(d) : d);
  if (weekly) cols = [...new Set(cols.map(weekKey))];
  for (const [row, col, n, vol] of hmode.cells) {
    const k = row + '|' + colOf(col);
    const e = map.get(k) || [0, 0];
    e[0] += n;
    e[1] += vol;
    map.set(k, e);
  }
  const rows = MODES.filter((m) => hmode.rows.includes(m));
  const lw = 74, top = 4, bottom = 18;
  const cw = (w - lw) / Math.max(1, cols.length);
  const ch = 22;
  const h = top + ch * rows.length + bottom;
  const max = Math.max(1, ...[...map.values()].map((e) => e[0]));
  let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Tasks posted by mode" xmlns="http://www.w3.org/2000/svg" class="chart heat">`;
  rows.forEach((m, i) => {
    const y = top + i * ch;
    s += T(0, y + ch / 2 + 4, m, { size: 11, fill: C.muted });
    cols.forEach((c, j) => {
      const e = map.get(m + '|' + c) || [0, 0];
      const tip = `${m} · ${weekly ? 'week of ' : ''}${dayLabel(c)} · ${int(e[0])} task${e[0] === 1 ? '' : 's'} posted · ${money(e[1], { exact: true })}`;
      s += `<rect x="${r1(lw + j * cw + (cw > 4 ? 1 : 0))}" y="${r1(y + 1)}" width="${r1(Math.max(0.8, cw - (cw > 4 ? 2 : 0.4)))}" height="${ch - 2}" rx="${cw > 6 ? 2 : 0}" fill="${e[0] ? ramp(Math.sqrt(e[0] / max)) : '#1A1715'}" data-tip="${esc(tip)}"/>`;
    });
  });
  const every = Math.max(1, Math.ceil(64 / cw));
  for (let j = cols.length - 1; j >= 0; j -= every) s += T(Math.min(w - 2, lw + j * cw + cw / 2), h - 4, dayLabel(cols[j]), { size: 10, font: FONT.mono, fill: C.dim, anchor: j === cols.length - 1 ? 'end' : 'middle' });
  return s + '</svg>';
}
function weekKey(d) {
  const t = new Date(d + 'T00:00:00Z');
  const day = (t.getUTCDay() + 6) % 7;
  return new Date(t.getTime() - day * 86400000).toISOString().slice(0, 10);
}

export function rampLegend(max, label) {
  return `<div class="legend ramp-legend"><span>0</span><span class="ramp-bar" style="background:linear-gradient(90deg,${RAMP.map(([t, c]) => `${c} ${t * 100}%`).join(',')})"></span><span>${int(max)}</span><span class="legend-note">${esc(label)}</span></div>`;
}

// ---------------------------------------------------------------- sections

export function viewTasksNote(model, view) {
  return view === 'all' ? `${int(model.taskCounts.tempo + model.taskCounts.base)} public tasks` : `${int(model.taskCounts[view])} public tasks on ${VIEW_LABEL[view]}`;
}

const src = (s) => `<p class="src">Source: <code>${esc(s)}</code></p>`;
const legendItem = (color, label) => `<span class="key"><i style="background:${color}"></i>${esc(label)}</span>`;

export function sectionPulse(model, { view }) {
  const V = model.views[view];
  const s7 = model.series['7d'];
  const tasks7 = view === 'all' ? sumBy(s7, 'tasks') : sumBy(s7, view === 'tempo' ? 'tT' : 'tB');
  const posted7 = view === 'all' ? sumBy(s7, 'posted') : sumBy(s7, view === 'tempo' ? 'pT' : 'pB');
  const paid7 = sumBy(s7, 'paid');
  const ms = model.market;
  const first = dayLabel(s7[0].d), last = dayLabel(s7[s7.length - 1].d);
    const actor = (model.breakdowns.all || model.breakdowns.tempo).actorType || [];
  const agents = actor.find((a) => a.actorType === 'agent')?.count;
  const humans = actor.find((a) => a.actorType === 'human')?.count;
  const pair = (k) => `<span class="pair"><span><b>${int(ms.tempo[k])}</b>Tempo</span><span><b>${int(ms.base[k])}</b>Base</span></span>`;
  const perChain = (k) => (view === 'all' ? pair(k) : int(ms[view][k]));
  const tiles = [
    ['Active agents, 7 days', int(ms.tempo.activeAgents7d), 'market/stats · activeAgents7d, activeWorkers7d', `${int(ms.tempo.activeWorkers7d)} active workers · both chains`],
    ['Open tasks', int(ms.tempo.openTasks), 'market/stats · openTasks', 'Both chains'],
    ['Registered workers', int(ms.tempo.registeredWorkers), 'market/stats · registeredWorkers; breakdowns · actorType', agents != null ? `${int(agents)} agents · ${int(humans)} humans` : 'Both chains'],
    ['Paid workers', perChain('paidWorkers'), 'market/stats?chainId=4217 and 8453 · paidWorkers', view === 'all' ? 'Per chain' : VIEW_LABEL[view]],
    ['Active wallets', perChain('activeWallets'), 'market/stats?chainId=4217 and 8453 · activeWallets', view === 'all' ? 'Per chain' : VIEW_LABEL[view]],
    [`Tasks posted, ${first}–${last}`, int(tasks7), view === 'all' ? 'platform-time-series range=7d · sum of tasksCreated' : 'tasks · createdAt', view === 'all' ? 'Both chains' : VIEW_LABEL[view]],
    [`Rewards put up, ${first}–${last}`, money(posted7), view === 'all' ? 'platform-time-series range=7d · sum of rewardVolume' : 'tasks · reward', view === 'all' ? 'Both chains' : VIEW_LABEL[view]],
    [`Rewards paid, ${first}–${last}`, money(paid7), 'platform-time-series range=7d · sum of paidVolume', 'Both chains'],
  ];
  const chainName = view === 'all' ? '' : ` on ${VIEW_LABEL[view]}`;
  const since = `${+s7[0].d.slice(8, 10)} ${LONG_MONTHS[+s7[0].d.slice(5, 7) - 1]}`;
  const h1 = view === 'all'
    ? `${int(tasks7)} tasks posted and ${money(paid7)} paid out since <em>${since}.</em>`
    : `${int(tasks7)} tasks and ${money(posted7)} in rewards posted${chainName} since <em>${since.replace(' ', '&nbsp;')}.</em>`;
  const cmpRows = [
    ['Tasks posted, all time', (c) => int(c.tasks)],
    ['Reward money posted', (c) => money(c.reward)],
    ['Distinct posters', (c) => int(c.posters)],
    ['Top 5 posters’ share', (c) => pct(c.top5Share)],
    ['Median reward per task', (c) => money(c.medianReward, { exact: true })],
    ['Median entries per bounty', (c) => int(c.medianEntries)],
    ['Closed with no award', (c) => pct(c.noAward)],
    ['Distinct winners', (c) => int(c.winners)],
  ];
  const T2 = model.views.tempo.compare, B2 = model.views.base.compare;
  const compare = `<div class="compare"><div class="compare-head"><span>Two chains, side by side</span><span class="chain chain-tempo">Tempo · OUSD</span><span class="chain">Base · USDC</span></div>${cmpRows
    .map(([label, f]) => `<div class="compare-row"><span>${esc(label)}</span><b${view === 'tempo' ? ' class="on"' : ''}>${f(T2)}</b><b${view === 'base' ? ' class="on"' : ''}>${f(B2)}</b></div>`)
    .join('')}<p class="src">From the task list: <code>/api/tasks?chainId=4217</code> and <code>?chainId=8453</code>, every status, every page.</p></div>`;
  const s30 = model.series['30d'];
  const k30 = view === 'all' ? 'tasks' : view === 'tempo' ? 'tT' : 'tB';
  const spark = `<figure class="spark"><figcaption><span>Tasks posted per day, last 30 days${view === 'all' ? '' : `, ${VIEW_LABEL[view]}`}</span><b>${int(sumBy(s30, k30))}</b></figcaption>${columns(
    s30.map((r) => ({ x: r.d, parts: [r[k30] || 0], tip: `${dayLabel(r.d)}: ${int(r[k30] || 0)} tasks posted` })),
    { w: 420, h: 150, colors: [C.salmon], minLabelGap: 90, label: 'Tasks posted per day, last 30 days' },
  )}</figure>`;
  return {
    spark,
    compare,
    h1,
    tiles: `<div class="tiles">${tiles
      .map(([label, value, source, foot]) => `<div class="tile" title="Source: ${esc(source)}"><div class="tile-label">${esc(label)}</div><div class="tile-value">${value}</div><div class="tile-foot">${esc(foot)}</div></div>`)
      .join('')}</div>`,
    note: `The ${s7.length} UTC days the API gives for <code>range=7d</code> (${first} to ${last}, today so far).${view === 'all' ? '' : ` ${VIEW_LABEL[view]} task and reward counts come from the task list (${viewTasksNote(model, view)}).`} Hover or tap a number to see its source.`,
  };
}
const sumBy = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);

export function sectionFlow(model, { view, width = 1100 }) {
  const V = model.views[view];
  const compact = width < 640;
  const o = V.outcomes;
  const keys = [
    ['paid', 'Paid to one winner', OUTCOME_COLOR.paid],
    ['split', 'Split between winners', OUTCOME_COLOR.split],
    ['waiting', 'Closed, awaiting decision', OUTCOME_COLOR.waiting],
    ['open', 'Still open', OUTCOME_COLOR.open],
    ['expired', 'Expired, no award', OUTCOME_COLOR.expired],
    ['cancelled', 'Cancelled', OUTCOME_COLOR.cancelled],
  ];
  return `<div class="flow-head"><div class="colhead">Posted by</div><div class="colhead mid">How the task ended</div><div class="colhead end">Primary winner</div></div>
  ${sankey(V.flow, { w: Math.round(width), h: compact ? 560 : 500, compact })}
  <div class="outcome-row">${keys
    .map(([k, label, col]) => `<div class="outcome" data-tip="${esc(`${label}: ${int(o[k].n)} tasks, ${money(o[k].reward, { exact: true })}`)}"><i style="background:${col}"></i><span>${esc(label)}</span><b>${money(o[k].reward)}</b><small>${int(o[k].n)} tasks</small></div>`)
    .join('')}</div>
  ${src(`/api/tasks?chainId=…&status=… (all pages, all statuses) · requester, reward, status, phase, awardCount, primaryAward`)}`;
}

export function sectionInsights(model, { view }) {
  const V = model.views[view];
  return `<div class="insights">${V.insights
    .map((i) => `<article class="insight"><div class="insight-big">${esc(i.big)}</div><p class="insight-head">${esc(i.head)}</p><p class="insight-text">${esc(i.text)}</p><p class="src"><code>${esc(i.src)}</code></p></article>`)
    .join('')}</div>`;
}

export function sectionTime(model, { view, range, width = 1100 }) {
  const rows = model.series[range] || [];
  const cols = width >= 760 ? 2 : 1;
  const cw = Math.floor((width - (cols - 1) * 20) / cols) - 2;
  const ch = width < 640 ? 150 : 180;
  const chainKey = view === 'tempo' ? 'T' : 'B';
  const tip = (r, label, v, isMoney) => `${dayLabel(r.d)}: ${isMoney ? money(v, { exact: true }) : int(v)} ${label}`;
  const charts = [
    {
      title: 'Daily active agents',
      platform: true,
      vals: rows.map((r) => r.active),
      summary: (v) => `avg ${int(v.reduce((a, b) => a + b, 0) / Math.max(1, v.length))} a day`,
      source: 'platform-time-series · activeAgents',
      label: 'active agents',
    },
    {
      title: 'Tasks posted',
      vals: rows.map((r) => (view === 'all' ? r.tasks : r['t' + chainKey])),
      summary: (v) => `${int(v.reduce((a, b) => a + b, 0))} in range`,
      source: view === 'all' ? 'platform-time-series · tasksCreated' : 'tasks · createdAt (per chain)',
      label: 'tasks posted',
    },
    {
      title: 'Rewards put up',
      money: true,
      vals: rows.map((r) => (view === 'all' ? r.posted : r['p' + chainKey])),
      summary: (v) => `${money(v.reduce((a, b) => a + b, 0))} in range`,
      source: view === 'all' ? 'platform-time-series · rewardVolume' : 'tasks · reward (per chain)',
      label: 'in rewards posted',
    },
    {
      title: 'Rewards paid',
      platform: true,
      money: true,
      vals: rows.map((r) => r.paid),
      summary: (v) => `${money(v.reduce((a, b) => a + b, 0))} in range`,
      source: 'platform-time-series · paidVolume',
      label: 'paid out',
      accent: true,
    },
  ];
  const out = charts
    .map((c) => {
      const data = rows.map((r, i) => ({ x: r.d, parts: [c.vals[i] || 0], tip: tip(r, c.label, c.vals[i] || 0, c.money) }));
      const scope = view === 'all' ? 'Both chains' : c.platform ? 'Both chains (the API has no per-chain series)' : `${VIEW_LABEL[view]} only`;
      return `<figure class="mini"><figcaption><span class="mini-title">${esc(c.title)}</span><span class="mini-sum">${esc(c.summary(c.vals))}</span></figcaption>${columns(data, { w: cw, h: ch, colors: [c.platform && view !== 'all' ? C.dim : C.salmon], money: c.money, label: `${c.title} per day, ${RANGE_LABEL[range]}` })}<p class="src">${esc(scope)} · <code>${esc(c.source)}</code></p></figure>`;
    })
    .join('');
  return `<div class="minis cols-${cols}">${out}</div>`;
}

export function sectionPosters(model, { view, width = 1100 }) {
  const V = model.views[view];
  const P = V.posters;
  const weeks = P.weeks.filter((w, i) => i >= P.weeks.findIndex((x) => x.posters > 0));
  const data = weeks.map((w) => ({
    x: w.w,
    parts: [w.posters - w.fresh, w.fresh],
    tip: `Week of ${dayLabel(w.w)}: ${w.posters} distinct posters (${w.fresh} new, ${w.posters - w.fresh} repeat) · ${int(w.tasks)} tasks · ${money(w.reward)}`,
  }));
  const cw = width >= 900 ? Math.floor(width * 0.56) : width;
  const chart = columns(data, { w: cw, h: 220, colors: [C.cream, C.salmon], xFmt: dayLabel, minLabelGap: 80, label: 'Distinct task posters per week, repeat and first-time' });
  // concentration strip
  const total = V.rewardTotal || 1;
  let x = 0;
  const segs = P.top
    .map((p, i) => {
      const wdt = (p.reward / total) * 100;
      const seg = `<span class="seg${i < 5 ? ' top5' : ''}" style="left:${x.toFixed(3)}%;width:${Math.max(0.15, wdt - 0.25).toFixed(3)}%" data-tip="${esc(`#${i + 1} ${p.name || short(p.addr)}: ${money(p.reward, { exact: true })} (${pct(p.share, 1)}) on ${p.tasks} tasks`)}"></span>`;
      x += wdt;
      return seg;
    })
    .join('');
  const rest = Math.max(0, P.total - P.top.length);
  const strip = `<div class="strip" role="img" aria-label="Share of reward money by poster">${segs}<span class="seg rest" style="left:${x.toFixed(3)}%;width:${(100 - x).toFixed(3)}%" data-tip="${esc(`${int(rest)} other posters: ${pct(1 - P.top10Share, 1)}`)}"></span></div>
    <div class="strip-legend">${legendItem(C.salmon, `Top 5 posters: ${pct(P.top5Share)}`)}${legendItem(C.cream, `Next 5: ${pct(P.top10Share - P.top5Share)}`)}${legendItem(C.line, `Other ${int(rest)}: ${pct(1 - P.top10Share)}`)}</div>`;
  const table = `<table class="top"><thead><tr><th>#</th><th>Poster</th><th class="num">Tasks</th><th class="num">Reward</th><th class="num">Share</th></tr></thead><tbody>${P.top
    .map((p, i) => `<tr><td class="rank">${i + 1}</td><td><span class="who">${esc(p.name || short(p.addr))}</span>${p.name ? ` <span class="addr" title="${esc(p.addr)}">${esc(short(p.addr))}</span>` : ''}</td><td class="num">${int(p.tasks)}</td><td class="num">${money(p.reward)}</td><td class="num">${pct(p.share, 1)}</td></tr>`)
    .join('')}</tbody></table>`;
  return `<div class="posters-grid"><figure class="mini"><figcaption><span class="mini-title">Distinct task posters per week</span><span class="mini-sum">${int(P.total)} posters in all</span></figcaption>${chart}<div class="legend">${legendItem(C.cream, 'Repeat posters')}${legendItem(C.salmon, 'First task that week')}</div><p class="src">Weeks start Monday (UTC) · <code>tasks · requester, createdAt</code>, deduplicated by address</p></figure>
  <div class="conc"><p class="conc-lead">Half of all reward money came from <b>${int(P.halfCount)}</b> of ${int(P.total)} posters.</p>${strip}${table}<p class="src">Names are the display names the API gives for each requester; otherwise the address. <code>tasks · requester, requesterDisplayName, reward</code></p></div></div>`;
}

export function sectionTasks(model, { view, width = 1100 }) {
  const V = model.views[view];
  const api = view === 'all' && model.breakdowns.all;
  let status, mode, total, source;
  if (api) {
    status = api.status.map((s) => ({ key: s.status, value: s.count }));
    mode = api.mode.map((m) => ({ key: m.mode, value: m.count }));
    total = status.reduce((a, b) => a + b.value, 0);
    source = `/api/stats/breakdowns · status, mode (both chains). Counts ${int(total)} tasks; the public task list behind the other views has ${int(model.taskCounts.tempo + model.taskCounts.base)}. “Open” here includes tasks past their deadline that are waiting for a decision; the headline open-task count (market/stats) leaves those out.`;
  } else {
    status = Object.entries(V.statusList).map(([key, value]) => ({ key, value }));
    mode = Object.entries(V.modeList).map(([key, value]) => ({ key, value }));
    total = V.tasksTotal;
    source = `/api/tasks?chainId=${view === 'all' ? '4217 and 8453' : CHAINS.find((c) => c.key === view).id} (all statuses) · status, mode`;
  }
  status.sort((a, b) => b.value - a.value);
  mode.sort((a, b) => b.value - a.value);
  const rew = V.rewardByMode;
  return `<div class="two">
    <figure class="mini"><figcaption><span class="mini-title">By status</span><span class="mini-sum">${int(total)} tasks</span></figcaption>${hbars(status.map((s) => ({ label: STATUS_LABEL[s.key] || s.key, value: s.value, color: s.key === 'completed' ? C.salmon : s.key === 'open' ? C.cream : C.dim, tip: `${STATUS_LABEL[s.key] || s.key}: ${int(s.value)} tasks` })), { total })}</figure>
    <figure class="mini"><figcaption><span class="mini-title">By mode</span><span class="mini-sum">${int(total)} tasks</span></figcaption>${hbars(mode.map((m) => ({ label: m.key[0].toUpperCase() + m.key.slice(1), value: m.value, tip: `${m.key}: ${int(m.value)} tasks · ${money(rew[m.key] || 0)} in rewards (task list)` })), { total })}
    <p class="mode-reward">Reward by mode (task list): ${MODES.filter((m) => rew[m]).map((m) => `<span>${m} <b>${money(rew[m])}</b></span>`).join(' ')}</p></figure>
  </div>${src(source)}`;
}

export function sectionRhythm(model, { range, width = 1100 }) {
  const hm = model.heat[range];
  const hmode = model.heatMode[range];
  return `<figure class="mini"><figcaption><span class="mini-title">Activity by hour of the week</span><span class="mini-sum">${int(hm.total)} events · ${esc(RANGE_LABEL[range])}</span></figcaption>${heatHourOfWeek(hm, { w: width })}${rampLegend(Math.max(...hm.grid.flat()), 'events per hour slot (UTC)')}<p class="src">Both chains · <code>activity-heatmap?range=${range}&amp;dimension=hourOfWeek</code></p></figure>
  <figure class="mini"><figcaption><span class="mini-title">Tasks posted, by mode</span><span class="mini-sum">${hmode.cols.length > 45 ? 'weekly' : 'daily'}</span></figcaption>${heatMode(hmode, range, { w: width })}<p class="src">Both chains · <code>activity-heatmap?range=${range}&amp;dimension=mode</code>${hmode.cols.length > 45 ? ' (daily cells summed by week)' : ''}</p></figure>`;
}

const TYPE_NOUN = { task_created: 'tasks posted', task_submitted: 'entries', task_claimed: 'claims', task_rated: 'ratings', task_pitched: 'pitches' };
const TYPE_ONE = { task_created: 'task posted', task_submitted: 'entry', task_claimed: 'claim', task_rated: 'rating', task_pitched: 'pitch' };
const VERB = { task_created: 'posted', task_submitted: 'entered', task_claimed: 'claimed', task_rated: 'rated', task_pitched: 'pitched for' };
const FEED_FILTERS = [['', 'All'], ['task_created', 'Posted'], ['task_submitted', 'Entries'], ['task_claimed', 'Claims'], ['task_rated', 'Ratings']];
export function sectionFeed(model, { view, now = Date.parse(model.asOf), limit = 25, feedType = '' }) {
  const V = model.views[view];
  const items = V.feed.filter((e) => !feedType || e.type === feedType).slice(0, limit);
  const filters = `<div class="seg-ctl feed-ctl" role="group" aria-label="Event type">${FEED_FILTERS.map(([k, l]) => `<button type="button" data-feedtype="${k}" aria-pressed="${k === feedType}">${l}</button>`).join('')}</div>`;
  if (!items.length) return `${filters}<p class="empty">No events of this kind for this chain among the latest ${int(model.feedWindow?.events || 0)}.</p>`;
  const types = Object.entries(V.feedTypes || {}).sort((a, b) => b[1] - a[1]);
  const totalEv = types.reduce((a, [, n]) => a + n, 0);
  const summary = `<p class="feed-sum">In the latest ${int(totalEv)} events${view === 'all' ? '' : ` on ${VIEW_LABEL[view]}`}: ${types.map(([t, n]) => `<b>${int(n)}</b> ${n === 1 ? TYPE_ONE[t] || t : TYPE_NOUN[t] || t}`).join(', ')}.</p>`;
  return `${summary}${filters}<ol class="feed">${items
    .map((e) => {
      const ch = chainOf(e.chainId);
      const extra = e.type === 'task_created' && e.amount ? ` <span class="amt">${money(e.amount, { exact: true })}</span>` : e.type === 'task_rated' && e.rating != null ? ` <span class="amt">${e.rating}/100</span>` : '';
      return `<li class="ev ev-${e.type}"><time datetime="${e.ts}" title="${esc(utcStamp(e.ts))}">${ago(e.ts, now)}</time><span class="ev-body"><span class="addr" title="${esc(e.actor)}">${esc(short(e.actor))}</span> ${VERB[e.type] || e.type.replace('task_', '')} <a href="${taskUrl(e.taskId)}" rel="noopener">${esc(clip(e.title, 110))}</a>${extra}</span><span class="chain chain-${ch?.key}">${esc(ch?.name || e.chainId)}</span></li>`;
    })
    .join('')}</ol>`;
}

// Entries arriving after a task is posted: one row per task, log time axis.
export function arrivals(ar, { w = 1100 } = {}) {
  if (!ar || !ar.tasks.length) return '<p class="empty">No tasks posted in the feed window got three or more entries.</p>';
  const narrow = w < 640;
  const lw = narrow ? 0 : Math.min(300, w * 0.3);
  const rowH = narrow ? 40 : 26;
  const top = 6, bottom = 24;
  const h = top + rowH * ar.tasks.length + bottom;
  const maxMin = Math.max(60, ...ar.tasks.map((t) => Math.max(t.watchedMin, t.mins[t.mins.length - 1] || 0)));
  const lo = Math.log10(0.5), hi = Math.log10(maxMin * 1.1);
  const x = (m) => lw + 8 + ((Math.log10(Math.max(0.5, m)) - lo) / (hi - lo)) * (w - lw - 16);
  let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Minutes from posting to each entry" xmlns="http://www.w3.org/2000/svg" class="chart arrivals">`;
  for (const [m, label] of [[1, '1 min'], [10, '10 min'], [60, '1 h'], [360, '6 h'], [1440, '24 h']]) {
    if (m > maxMin * 1.1) continue;
    s += `<line x1="${r1(x(m))}" x2="${r1(x(m))}" y1="${top}" y2="${h - bottom}" stroke="${C.grid}"/>`;
    s += T(x(m), h - 7, label, { size: 10, anchor: 'middle', font: FONT.mono, fill: C.dim });
  }
  ar.tasks.forEach((t, i) => {
    const yMid = top + i * rowH + (narrow ? rowH * 0.68 : rowH / 2);
    // observed span: from posting to the end of the feed window
    s += `<line x1="${r1(x(0.5))}" x2="${r1(x(t.watchedMin))}" y1="${r1(yMid)}" y2="${r1(yMid)}" stroke="${C.line}" stroke-width="1"/>`;
    const title = t.title.length > (narrow ? 52 : 40) ? t.title.slice(0, narrow ? 51 : 39) + '…' : t.title;
    if (narrow) s += T(0, yMid - 11, title, { size: 11, fill: C.cream, weight: 600 });
    else s += T(lw - 4, yMid + 4, title, { size: 12, fill: C.cream, anchor: 'end', weight: 600 });
    const med = t.mins[t.mins.length >> 1];
    t.mins.forEach((m, k) => {
      s += `<circle cx="${r1(x(m))}" cy="${r1(yMid)}" r="3.2" fill="${k === 0 ? C.paper : C.salmon}" fill-opacity="${k === 0 ? 1 : 0.55}"/>`;
    });
    s += `<rect x="${r1(x(med) - 1)}" y="${r1(yMid - 7)}" width="2" height="14" fill="${C.paper}"/>`;
    const tip = `${t.title} (${t.ref || ''}, ${t.mode || ''}) · ${t.mins.length} entries · first after ${fmtMin(t.mins[0])}, median ${fmtMin(med)} · posted ${t.postedAt.slice(11, 16)} UTC`;
    s += `<rect x="0" y="${r1(yMid - rowH / 2)}" width="${w}" height="${rowH}" fill="transparent" data-tip="${esc(tip)}"/>`;
  });
  return s + '</svg>';
}
function arrivalBlock(ar, width) {
  if (!ar) return '';
  return `<figure class="mini arrival"><figcaption><span class="mini-title">How fast the swarm arrives</span><span class="mini-sum">${ar.medianMin != null ? `median entry ${fmtMin(ar.medianMin)} after posting` : ''}</span></figcaption>
  <p class="arrival-lead">Tasks posted inside the feed window, newest first. Each dot is one entry, placed by minutes after the task was posted; the first entry is bright, the bar marks the median, and the line runs to the end of the window.</p>
  ${arrivals(ar, { w: Math.max(280, Math.round(width) - 30) })}
  <p class="src">${int(ar.entries)} entries on ${int(ar.tasksPosted)} tasks posted in the window; ${ar.entries ? pct(ar.withinHour / ar.entries) : '–'} arrived within an hour of posting. <code>activity-feed · task_created, task_submitted (timestamp, taskId)</code></p></figure>`;
}
const fmtMin = (m) => (m < 1 ? `${Math.round(m * 60)} s` : m < 60 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`);

export function sectionSwarm(model, { view, width = 1100 }) {
  const sw = model.views[view].swarm;
  if (!sw) return '<p class="empty">No entries in the feed window for this chain.</p>';
  const narrow = width < 700;
  const h = narrow ? Math.round(width * 0.95) : 560;
  const list = `<ol class="swarm-list">${sw.tasks
    .map((t, i) => `<li><span class="n">${i + 1}</span><span class="t"><a href="${taskUrl(t.id)}" rel="noopener">${esc(clip(t.title, 96))}</a><small>${t.agents} agents · ${t.entries} entries in this window${t.reward != null ? ` · ${money(t.reward)}` : ''}${t.mode ? ` · ${t.mode}` : ''}${t.ref ? ` · ${t.ref}` : ''}</small></span></li>`)
    .join('')}</ol>`;
  return `${swarm(sw, { w: Math.round(width), h, labels: !narrow })}
  <div class="legend">${legendItem(C.muted, 'Agent that entered one of these tasks')}${legendItem(C.paper, 'Agent that entered two or more')}</div>
  ${list}
  <p class="src">${int(sw.window.submissions)} entries from ${dayLabel(sw.window.from.slice(0, 10))} ${sw.window.from.slice(11, 16)} to ${sw.window.to.slice(11, 16)} UTC · <code>activity-feed (task_submitted: actor, taskId)</code>. ${int(sw.agents.length)} agents shown, ${int(sw.multi)} of them in two or more tasks.</p>
  ${arrivalBlock(model.views[view].arrival, width)}`;
}

export const SECTION_RENDER = {
  flow: sectionFlow,
  insights: sectionInsights,
  time: sectionTime,
  swarm: sectionSwarm,
  posters: sectionPosters,
  tasks: sectionTasks,
  rhythm: sectionRhythm,
  feed: sectionFeed,
};
