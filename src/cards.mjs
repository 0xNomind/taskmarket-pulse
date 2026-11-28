// Share cards (1200 x 630) for every chain view and section, drawn as SVG and
// rendered to PNG at build time. Brand: ground + maroon glow, lockup top-left,
// taskmarket.dev in Departure Mono, one serif headline with one magenta italic word.

import { C, FONT, esc, int, money, pct, utcStamp, dayLabel, sankey, swarm, columns, heatHourOfWeek, short } from './render.mjs';
import { VIEW_LABEL, STATUS_LABEL } from './config.mjs';

const W = 1200, H = 630, PADX = 64;
const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const place = (svg, x, y) => `<g transform="translate(${x},${y})">${inner(svg)}</g>`;
const text = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-family="${o.font || FONT.sans}" font-size="${o.size || 20}" font-weight="${o.weight || 500}" fill="${o.fill || C.muted}" text-anchor="${o.anchor || 'start'}">${o.raw ? s : esc(s)}</text>`;

// Headline with one accent word: parts = [before, accent, after]
function headline([a, em, b = ''], { x = PADX, y = 236, size = 62, maxChars = 34 } = {}) {
  // wrap on words, keeping the accent word as a unit
  const words = [...a.split(' ').filter(Boolean).map((w) => ({ w })), { w: em, em: true }, ...b.split(' ').filter(Boolean).map((w) => ({ w }))];
  const lines = [[]];
  let len = 0;
  for (const wd of words) {
    if (len + wd.w.length > maxChars && lines[lines.length - 1].length) {
      lines.push([]);
      len = 0;
    }
    lines[lines.length - 1].push(wd);
    len += wd.w.length + 1;
  }
  return lines
    .slice(0, 2)
    .map((ln, i) => `<text x="${x}" y="${y + i * size * 1.02}" font-family="${FONT.serif}" font-size="${size}" fill="${C.cream}">${ln.map((wd) => (wd.em ? `<tspan font-style="italic" fill="${C.magenta}">${esc(wd.w)}</tspan>` : esc(wd.w))).join(' ')}</text>`)
    .join('');
}

function frame(model, view, body, { lockup }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><radialGradient id="glow" cx="0.86" cy="0.02" r="0.75" gradientTransform="translate(0.86 0.02) scale(1 1.6) translate(-0.86 -0.02)"><stop offset="0" stop-color="${C.maroon}" stop-opacity="1"/><stop offset="1" stop-color="${C.maroon}" stop-opacity="0"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="${C.ground}"/><rect width="${W}" height="${H}" fill="url(#glow)"/>
<image x="${PADX}" y="52" width="372" height="${Math.round((372 * 176) / 971)}" href="${lockup}" xlink:href="${lockup}"/>
${text(W - PADX, 100, 'taskmarket.dev', { font: FONT.mono, size: 26, fill: C.muted, anchor: 'end' })}
${body}
${text(PADX, 596, `Market pulse, unofficial · ${VIEW_LABEL[view]} · data as of ${utcStamp(model.asOf)}`, { size: 19, fill: C.muted })}
</svg>`;
}

function stat(x, y, label, value, { size = 44 } = {}) {
  return text(x, y, value, { font: FONT.mono, size, fill: C.cream }) + text(x, y + 30, label, { size: 18, fill: C.muted });
}

export function cardSvg(model, view, section, assets) {
  const V = model.views[view];
  const s7 = model.series['7d'];
  const since = dayLabel(s7[0].d);
  const sum = (k) => s7.reduce((a, r) => a + (r[k] || 0), 0);
  let body = '';
  switch (section) {
    case 'pulse': {
      const tasks = view === 'all' ? sum('tasks') : sum(view === 'tempo' ? 'tT' : 'tB');
      const paid = sum('paid');
      const posted = view === 'all' ? sum('posted') : sum(view === 'tempo' ? 'pT' : 'pB');
      body += headline(view === 'all' ? [`${int(tasks)} tasks posted and ${money(paid)} paid out since`, `${since}.`] : [`${int(tasks)} tasks and ${money(posted)} in rewards posted on ${VIEW_LABEL[view]} since`, `${since}.`], { maxChars: 30 });
      const ms = model.market;
      const pw = view === 'all' ? `${int(ms.tempo.paidWorkers)} / ${int(ms.base.paidWorkers)}` : int(ms[view].paidWorkers);
      body += stat(PADX, 440, 'active agents, 7 days', int(ms.tempo.activeAgents7d));
      body += stat(PADX + 270, 440, 'open tasks', int(ms.tempo.openTasks));
      body += stat(PADX + 500, 440, 'registered workers', int(ms.tempo.registeredWorkers));
      body += stat(PADX + 800, 440, view === 'all' ? 'paid workers, Tempo / Base' : 'paid workers', pw);
      break;
    }
    case 'flow': {
      body += headline(['Where', money(V.rewardTotal), 'in rewards went.'], { y: 210, size: 54, maxChars: 40 });
      body += place(sankey(V.flow, { w: 1072, h: 300, compact: true }), PADX, 250);
      break;
    }
    case 'insights': {
      const P = V.posters;
      body += headline([`Half of all reward money came from ${P.halfCount} of ${int(P.total)}`, 'posters.'], { maxChars: 34 });
      const picks = V.insights.filter((i) => ['dead', 'waiting', 'speed', 'growth'].includes(i.id)).slice(0, 3);
      picks.forEach((i, k) => {
        const x = PADX + k * 360;
        body += text(x, 430, i.big, { font: FONT.mono, size: 40, fill: C.cream });
        const words = i.head.split(' ');
        const lines = [''];
        for (const w of words) {
          if ((lines[lines.length - 1] + ' ' + w).length > 30) lines.push(w);
          else lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + w).trim();
        }
        lines.slice(0, 3).forEach((ln, j) => (body += text(x, 466 + j * 24, ln, { size: 19, fill: C.muted })));
      });
      break;
    }
    case 'time': {
      const rows = model.series['30d'];
      const key = view === 'all' ? 'tasks' : view === 'tempo' ? 'tT' : 'tB';
      const total = rows.reduce((a, r) => a + (r[key] || 0), 0);
      body += headline([`${int(total)} tasks posted in the last 30`, 'days.'], { y: 210, size: 54, maxChars: 44 });
      body += text(PADX, 270, 'Tasks posted per day', { size: 18, fill: C.cream, weight: 600 });
      body += place(columns(rows.map((r) => ({ x: r.d, parts: [r[key] || 0] })), { w: 520, h: 270, colors: [C.salmon] }), PADX, 284);
      body += text(PADX + 552, 270, 'Rewards paid per day (both chains)', { size: 18, fill: C.cream, weight: 600 });
      body += place(columns(rows.map((r) => ({ x: r.d, parts: [r.paid] })), { w: 520, h: 270, colors: [C.magenta], money: true }), PADX + 552, 284);
      break;
    }
    case 'swarm': {
      const sw = V.swarm;
      if (sw) {
        body += headline(['The', 'swarm', ''], { y: 236, size: 64, maxChars: 20 });
        body += text(PADX, 300, `${int(sw.window.submissions)} entries from ${int(sw.totalAgents)} agents`, { size: 24, fill: C.cream, weight: 600 });
        body += text(PADX, 332, `in the latest stretch of the activity feed.`, { size: 22, fill: C.muted });
        body += text(PADX, 380, `${int(sw.multi)} agents entered two or more`, { size: 22, fill: C.muted });
        body += text(PADX, 408, `of the ${sw.tasks.length} busiest tasks.`, { size: 22, fill: C.muted });
        body += text(PADX, 470, `Busiest: ${sw.tasks[0].title.slice(0, 40)}${sw.tasks[0].title.length > 40 ? '…' : ''}`, { size: 19, fill: C.muted });
        body += place(swarm(sw, { w: 560, h: 450, labels: false }), 580, 120);
      } else body += headline(['No entries in the feed window for', VIEW_LABEL[view] + '.']);
      break;
    }
    case 'posters': {
      const P = V.posters;
      body += headline([`${int(P.last7)} posters this week,`, `${P.fresh7} new.`], { y: 210, size: 54, maxChars: 40 });
      const weeks = P.weeks.filter((w, i) => i >= P.weeks.findIndex((x) => x.posters > 0));
      body += text(PADX, 270, 'Distinct task posters per week (bright: first task that week)', { size: 18, fill: C.cream, weight: 600 });
      body += place(columns(weeks.map((w) => ({ x: w.w, parts: [w.posters - w.fresh, w.fresh] })), { w: 640, h: 270, colors: [C.cream, C.salmon], minLabelGap: 90 }), PADX, 284);
      body += text(PADX + 700, 330, `${pct(P.top5Share)}`, { font: FONT.mono, size: 54, fill: C.cream });
      body += text(PADX + 700, 366, 'of reward money from', { size: 20, fill: C.muted });
      body += text(PADX + 700, 392, 'the top 5 posters.', { size: 20, fill: C.muted });
      body += text(PADX + 700, 460, `${P.halfCount} of ${int(P.total)}`, { font: FONT.mono, size: 40, fill: C.cream });
      body += text(PADX + 700, 494, 'posters put up half of it.', { size: 20, fill: C.muted });
      break;
    }
    case 'tasks': {
      const api = view === 'all' && model.breakdowns.all;
      const status = api ? api.status.map((s) => [s.status, s.count]) : Object.entries(V.statusList);
      const mode = api ? api.mode.map((m) => [m.mode, m.count]) : Object.entries(V.modeList);
      const total = status.reduce((a, [, n]) => a + n, 0);
      body += headline([`${int(total)} tasks, by mode and`, 'status.'], { y: 210, size: 54, maxChars: 40 });
      const bars = (list, x0, title) => {
        let s = text(x0, 272, title, { size: 18, fill: C.cream, weight: 600 });
        const mx = Math.max(...list.map(([, n]) => n));
        list.sort((a, b) => b[1] - a[1]).slice(0, 6).forEach(([k, n], i) => {
          const y = 292 + i * 40;
          s += text(x0, y + 20, STATUS_LABEL[k] || k, { size: 18, fill: C.muted });
          s += `<rect x="${x0 + 170}" y="${y + 5}" width="${Math.max(3, (n / mx) * 250)}" height="18" rx="4" fill="${C.salmon}"/>`;
          s += text(x0 + 520, y + 20, int(n), { font: FONT.mono, size: 18, fill: C.cream, anchor: 'end' });
        });
        return s;
      };
      body += bars(status, PADX, 'By status') + bars(mode, PADX + 560, 'By mode');
      break;
    }
    case 'rhythm': {
      const hm = model.heat['30d'];
      body += headline(['When the market is', 'busy.'], { y: 210, size: 54, maxChars: 40 });
      body += text(PADX, 262, `Activity by hour of the week, last 30 days, UTC (${int(hm.total)} events, both chains)`, { size: 18, fill: C.cream, weight: 600 });
      body += place(heatHourOfWeek(hm, { w: 1072 }), PADX, 276);
      break;
    }
    case 'feed': {
      body += headline(['Live', 'feed.'], { y: 210, size: 54, maxChars: 40 });
      V.feed.slice(0, 6).forEach((e, i) => {
        const y = 272 + i * 46;
        const verb = { task_created: 'posted', task_submitted: 'entered', task_claimed: 'claimed', task_rated: 'rated', task_pitched: 'pitched for' }[e.type] || e.type;
        body += text(PADX, y + 18, e.ts.slice(11, 16) + ' UTC', { font: FONT.mono, size: 18, fill: C.muted });
        body += text(PADX + 130, y + 18, short(e.actor), { font: FONT.mono, size: 18, fill: C.muted });
        body += text(PADX + 290, y + 18, `${verb}  ${e.title.slice(0, 58)}${e.title.length > 58 ? '…' : ''}`, { size: 20, fill: C.cream });
      });
      break;
    }
  }
  return frame(model, view, body, assets);
}
