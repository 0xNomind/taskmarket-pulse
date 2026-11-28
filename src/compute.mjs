// Turns a raw API snapshot (data/snapshot.json) into the page model.
// Pure functions only: same snapshot in, same model out.
//
// Conventions
// - Amounts in the API are integer strings with 6 decimals (OUSD on Tempo,
//   USDC on Base). We convert to dollars. "Both chains" adds the two, as the
//   API's own platform series does.
// - Weeks start on Monday, UTC (the same as the API's bucket=week).
// - Display names are only ever the ones the API returns next to an address
//   (requesterDisplayName on a task). Otherwise we show the address.

import { CHAINS, RANGES, MODES, STATUS_LABEL, VIEW_KEYS, REPO_URL, REFRESH_MINUTES } from './config.mjs';

const DAY = 86_400_000;
export const usd = (units) => (units == null ? 0 : Number(BigInt(units)) / 1e6);
const lc = (a) => (a || '').toLowerCase();
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

// Task titles are the first line of a free-text description; drop markdown marks.
export const cleanTitle = (t) => String(t || '').replace(/^[\s#>*_`-]+/, '').replace(/[*_`]+/g, '').trim();

export function weekStart(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return m.toISOString().slice(0, 10);
}

// Deterministic pseudo-random numbers for layouts (so builds are reproducible).
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const sameJSON = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------

export function computeModel(snap) {
  const asOf = snap.asOf;
  const asOfMs = Date.parse(asOf);
  const [tempo, base] = CHAINS.map((c) => snap.chains[c.id]);

  // Which endpoints answer the same for both chain ids? (Today: breakdowns,
  // time series, heatmap and feed are platform-wide; market stats differ in
  // paidWorkers and activeWallets.) We detect it instead of assuming it.
  // The two responses are fetched a few seconds apart, so allow for events that
  // land in between (1%).
  const near = (a, b) => Math.abs(a - b) <= Math.max(2, 0.01 * Math.max(a, b));
  const tsTotal = (c) => sum((c.timeSeries['all:day'] || []).map((r) => r.tasksCreated));
  const hmTotal = (c) => sum((c.heatmap['all:hourOfWeek']?.cells || []).map((x) => x.count));
  const bdTotal = (c) => sum((c.breakdowns.status || []).map((x) => x.count));
  const same = {
    breakdowns: sameJSON(tempo.breakdowns, base.breakdowns) || near(bdTotal(tempo), bdTotal(base)),
    timeSeries: sameJSON(tempo.timeSeries, base.timeSeries) || near(tsTotal(tempo), tsTotal(base)),
    heatmap: sameJSON(tempo.heatmap, base.heatmap) || near(hmTotal(tempo), hmTotal(base)),
    feed: !!snap.feedShared,
    marketStatsDiffer: Object.keys(tempo.marketStats).filter((k) => tempo.marketStats[k] !== base.marketStats[k]),
  };

  const tasksByChain = { tempo: tempo.tasks, base: base.tasks };
  const tasksFor = (v) => (v === 'all' ? [...tempo.tasks, ...base.tasks] : tasksByChain[v]);

  // Feed: one shared stream, or two merged streams.
  let feedItems = same.feed ? tempo.feed.items : [...tempo.feed.items, ...base.feed.items];
  feedItems = dedupeFeed(feedItems).sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  const taskIndex = new Map(tasksFor('all').map((t) => [t.id, t]));

  // ---- API series (per range), with per-chain columns from the task list ----
  const daily = { tempo: dailyFromTasks(tempo.tasks), base: dailyFromTasks(base.tasks) };
  const series = {};
  for (const r of RANGES) {
    const api = (chain) => snap.chains[chain.id].timeSeries[`${r}:day`] || [];
    const rowsT = api(CHAINS[0]);
    const rowsB = api(CHAINS[1]);
    series[r] = rowsT.map((row, i) => {
      const d = row.bucket;
      const rb = same.timeSeries ? row : rowsB.find((x) => x.bucket === d) || {};
      const out = {
        d,
        active: row.activeAgents,
        tasks: row.tasksCreated,
        posted: round(usd(row.rewardVolume)),
        paid: round(usd(row.paidVolume)),
        settlements: row.settlements,
        newAgents: row.newAgents,
        // per chain, from the task list (tasks posted and reward put up that day)
        tT: daily.tempo[d]?.n || 0,
        tB: daily.base[d]?.n || 0,
        pT: round(daily.tempo[d]?.r || 0),
        pB: round(daily.base[d]?.r || 0),
      };
      if (!same.timeSeries) {
        out.activeB = rb.activeAgents;
        out.paidB = round(usd(rb.paidVolume));
      }
      return out;
    });
  }

  // ---- heatmaps ----
  const heat = {};
  const heatMode = {};
  for (const r of RANGES) {
    const hm = tempo.heatmap[`${r}:hourOfWeek`];
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const c of hm?.cells || []) grid[+c.row][+c.col] = c.count;
    heat[r] = { grid, max: hm?.maxCount ?? Math.max(...grid.flat()), total: sum(grid.flat()) };
    const mm = tempo.heatmap[`${r}:mode`];
    const rows = (mm?.rowKeys || []).filter((k) => (mm.cells || []).some((c) => c.row === k));
    heatMode[r] = {
      rows,
      cols: mm?.colKeys || [],
      cells: (mm?.cells || []).map((c) => [c.row, c.col, c.count, round(usd(c.volume))]),
      max: mm?.maxCount ?? 0,
    };
  }

  // ---- per view (both chains / Tempo / Base) ----
  const views = {};
  for (const v of VIEW_KEYS) {
    const tasks = tasksFor(v);
    const events = v === 'all' ? feedItems : feedItems.filter((e) => e.chainId === CHAINS.find((c) => c.key === v).id);
    views[v] = computeView({ v, tasks, events, asOfMs, snap, same, taskIndex });
  }

  // Feed window (what the swarm and timing use).
  const feedWindow = feedItems.length
    ? { from: feedItems[feedItems.length - 1].timestamp, to: feedItems[0].timestamp, events: feedItems.length }
    : null;

  const market = { tempo: tempo.marketStats, base: base.marketStats };
  const breakdowns = same.breakdowns ? { all: tempo.breakdowns } : { tempo: tempo.breakdowns, base: base.breakdowns };

  return {
    asOf,
    fetchSeconds: snap.fetchSeconds,
    api: snap.api,
    repo: REPO_URL,
    refreshMinutes: REFRESH_MINUTES,
    same,
    market,
    breakdowns,
    series,
    heat,
    heatMode,
    feedWindow,
    feedPages: snap.feedPages,
    taskCounts: { tempo: tempo.tasks.length, base: base.tasks.length },
    taskPages: { tempo: tempo.pages, base: base.pages },
    views,
  };
}

function dedupeFeed(items) {
  const seen = new Set();
  return items.filter((e) => {
    const k = `${e.type}|${e.timestamp}|${e.taskId}|${lc(e.actor)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function dailyFromTasks(tasks) {
  const out = {};
  for (const t of tasks) {
    const d = t.createdAt.slice(0, 10);
    (out[d] ||= { n: 0, r: 0 }).n++;
    out[d].r += usd(t.reward);
  }
  return out;
}

// Outcome of a task, from its status and phase.
export function outcomeOf(t) {
  if (t.status === 'completed') return t.awardCount > 1 ? 'split' : 'paid';
  if (t.status === 'expired') return 'expired';
  if (t.status === 'cancelled') return 'cancelled';
  if (t.phase === 'awaiting_settlement') return 'waiting';
  return 'open';
}
export const OUTCOME_LABEL = {
  paid: 'Paid to one winner',
  split: 'Split between winners',
  open: 'Still open',
  waiting: 'Closed, awaiting decision',
  expired: 'Expired, no award',
  cancelled: 'Cancelled',
};
export const OUTCOME_ORDER = ['paid', 'split', 'waiting', 'open', 'expired', 'cancelled'];

function computeView({ v, tasks, events, asOfMs, snap, same, taskIndex }) {
  const rewardTotal = sum(tasks.map((t) => usd(t.reward)));

  // ---- status and mode (from the task list) ----
  const count = (key) => {
    const m = {};
    for (const t of tasks) m[t[key]] = (m[t[key]] || 0) + 1;
    return m;
  };
  const statusList = count('status');
  const modeList = count('mode');
  const rewardByMode = {};
  for (const t of tasks) rewardByMode[t.mode] = (rewardByMode[t.mode] || 0) + usd(t.reward);

  // ---- posters ----
  const posterMap = new Map();
  for (const t of [...tasks].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))) {
    const k = lc(t.requester);
    const p = posterMap.get(k) || { addr: t.requester, name: null, tasks: 0, reward: 0, first: t.createdAt, last: t.createdAt, chains: new Set() };
    p.tasks++;
    p.reward += usd(t.reward);
    p.last = t.createdAt;
    p.chains.add(t.chainId);
    if (t.requesterDisplayName) p.name = t.requesterDisplayName; // latest name the API gives
    posterMap.set(k, p);
  }
  const posters = [...posterMap.values()].sort((a, b) => b.reward - a.reward || b.tasks - a.tasks);
  const shareOf = (n) => (rewardTotal ? sum(posters.slice(0, n).map((p) => p.reward)) / rewardTotal : 0);
  let acc = 0;
  let halfCount = 0;
  for (const p of posters) {
    acc += p.reward;
    halfCount++;
    if (acc >= rewardTotal / 2) break;
  }

  // distinct posters per week (new = first task ever in that week)
  const weekMap = new Map();
  for (const t of tasks) {
    const w = weekStart(t.createdAt);
    const e = weekMap.get(w) || { w, set: new Set(), fresh: new Set(), tasks: 0, reward: 0 };
    const k = lc(t.requester);
    e.set.add(k);
    if (weekStart(posterMap.get(k).first) === w) e.fresh.add(k);
    e.tasks++;
    e.reward += usd(t.reward);
    weekMap.set(w, e);
  }
  const firstWeek = [...weekMap.keys()].sort()[0];
  const weeks = [];
  if (firstWeek) {
    for (let d = Date.parse(firstWeek); d <= asOfMs; d += 7 * DAY) {
      const w = new Date(d).toISOString().slice(0, 10);
      const e = weekMap.get(w);
      weeks.push({ w, posters: e?.set.size || 0, fresh: e?.fresh.size || 0, tasks: e?.tasks || 0, reward: round(e?.reward || 0) });
    }
  }

  // ---- outcomes and money flow ----
  const outcomes = {};
  for (const o of OUTCOME_ORDER) outcomes[o] = { n: 0, reward: 0 };
  for (const t of tasks) {
    const o = outcomeOf(t);
    outcomes[o].n++;
    outcomes[o].reward += usd(t.reward);
  }
  for (const o of OUTCOME_ORDER) outcomes[o].reward = round(outcomes[o].reward);

  const flow = buildFlow(tasks, posters, rewardTotal);

  // ---- winners (primaryAward on completed tasks) ----
  const winMap = new Map();
  const completed = tasks.filter((t) => t.status === 'completed' && t.primaryAward);
  for (const t of completed) {
    const k = lc(t.primaryAward.workerAddress);
    const w = winMap.get(k) || { addr: t.primaryAward.workerAddress, wins: 0, soloReward: 0 };
    w.wins++;
    if (t.awardCount <= 1) w.soloReward += usd(t.reward);
    winMap.set(k, w);
  }
  const winners = [...winMap.values()].sort((a, b) => b.wins - a.wins || b.soloReward - a.soloReward);
  const top10Wins = sum(winners.slice(0, 10).map((w) => w.wins));

  // ---- closed tasks that ended with no award ----
  const closed = tasks.filter((t) => ['completed', 'expired', 'cancelled'].includes(t.status));
  const dead = closed.filter((t) => t.status !== 'completed');
  const deadByMode = {};
  for (const m of MODES) {
    const c = closed.filter((t) => t.mode === m);
    if (c.length >= 5) deadByMode[m] = { closed: c.length, dead: c.filter((t) => t.status !== 'completed').length };
  }

  // ---- waiting for a decision (past the deadline, still open or claimed) ----
  const waiting = tasks.filter((t) => t.phase === 'awaiting_settlement');
  const oldestWait = waiting.length ? Math.max(...waiting.map((t) => asOfMs - Date.parse(t.expiryTime))) : 0;

  // ---- growth: last 7 days vs the 7 days before, by mode (exact timestamps) ----
  const inWin = (t, a, b) => {
    const x = Date.parse(t.createdAt);
    return x > asOfMs - a * DAY && x <= asOfMs - b * DAY;
  };
  const growth = MODES.map((m) => {
    const cur = tasks.filter((t) => t.mode === m && inWin(t, 7, 0)).length;
    const prev = tasks.filter((t) => t.mode === m && inWin(t, 14, 7)).length;
    return { mode: m, cur, prev, pct: prev ? (cur - prev) / prev : null };
  });
  const last7 = tasks.filter((t) => inWin(t, 7, 0));
  const prev7 = tasks.filter((t) => inWin(t, 14, 7));
  const posters7 = new Set(last7.map((t) => lc(t.requester)));
  const fresh7 = [...posters7].filter((k) => Date.parse(posterMap.get(k).first) > asOfMs - 7 * DAY);

  // ---- feed-based timing and swarm ----
  const created = new Map();
  const firstEntry = new Map();
  for (const e of events) {
    if (e.type === 'task_created') created.set(e.taskId, Date.parse(e.timestamp));
  }
  for (const e of events) {
    if (e.type !== 'task_submitted') continue;
    const x = Date.parse(e.timestamp);
    if (!firstEntry.has(e.taskId) || x < firstEntry.get(e.taskId)) firstEntry.set(e.taskId, x);
  }
  const waits = [...created.entries()].filter(([id]) => firstEntry.has(id)).map(([id, c]) => (firstEntry.get(id) - c) / 60_000).filter((m) => m >= 0);
  const timing = {
    createdInWindow: created.size,
    withEntry: waits.length,
    medianMin: waits.length ? round(median(waits), 1) : null,
    withinHour: waits.length ? waits.filter((m) => m <= 60).length : 0,
    withinTen: waits.length ? waits.filter((m) => m <= 10).length : 0,
  };
  const claimWaits = tasks.filter((t) => t.claimedAt).map((t) => (Date.parse(t.claimedAt) - Date.parse(t.createdAt)) / 60_000).filter((m) => m >= 0);

  const swarm = buildSwarm(events, taskIndex, v);

  // Arrival: for tasks posted inside the feed window, when did each entry come in?
  const subsByTask = new Map();
  for (const e of events) {
    if (e.type !== 'task_submitted' || !created.has(e.taskId)) continue;
    const m = (Date.parse(e.timestamp) - created.get(e.taskId)) / 60_000;
    if (m < 0) continue;
    (subsByTask.get(e.taskId) || subsByTask.set(e.taskId, []).get(e.taskId)).push(round(m, 2));
  }
  const allArrivals = [...subsByTask.values()].flat();
  const windowEndMs = events.length ? Date.parse(events[0].timestamp) : asOfMs;
  const arrival = {
    tasks: [...subsByTask.entries()]
      .filter(([, ms]) => ms.length >= 3)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 10)
      .map(([id, ms]) => {
        const ref = taskIndex.get(id);
        return {
          id,
          title: cleanTitle(ref?.title || events.find((e) => e.taskId === id)?.taskTitle).slice(0, 90),
          ref: ref?.referenceCode || null,
          mode: ref?.mode || null,
          postedAt: new Date(created.get(id)).toISOString(),
          watchedMin: round((windowEndMs - created.get(id)) / 60_000, 1),
          mins: ms.sort((a, b) => a - b),
        };
      })
      .sort((a, b) => (a.postedAt < b.postedAt ? 1 : -1)),
    entries: allArrivals.length,
    tasksPosted: created.size,
    medianMin: allArrivals.length ? round(median(allArrivals), 1) : null,
    withinHour: allArrivals.filter((m) => m <= 60).length,
  };

  // ---- busiest task ever (by submissions) ----
  const busiest = [...tasks].sort((a, b) => b.submissionCount - a.submissionCount)[0];

  const feed = events.slice(0, 60).map((e) => ({
    type: e.type,
    ts: e.timestamp,
    taskId: e.taskId,
    title: cleanTitle(taskIndex.get(e.taskId)?.title || e.taskTitle),
    chainId: e.chainId,
    actor: e.actor,
    actorType: e.actorType,
    amount: e.amount != null ? round(usd(e.amount)) : null,
    rating: e.rating,
    ref: taskIndex.get(e.taskId)?.referenceCode || null,
  }));
  const feedTypes = {};
  for (const e of events) feedTypes[e.type] = (feedTypes[e.type] || 0) + 1;

  // ---- insights ----
  const pct = (x) => Math.round(x * 100);
  const insights = [];
  if (posters.length) {
    insights.push({
      id: 'concentration',
      big: `${pct(shareOf(5))}%`,
      head: 'of all reward money came from the top 5 posters.',
      text: `Half of the ${fmtMoney(rewardTotal)} posted came from ${halfCount} of ${posters.length.toLocaleString('en-US')} posters. The top 10 put up ${pct(shareOf(10))}%.`,
      src: '/api/tasks (requester, reward)',
    });
  }
  if (closed.length) {
    const parts = Object.entries(deadByMode).sort((a, b) => b[1].dead / b[1].closed - a[1].dead / a[1].closed).map(([m, d]) => `${m} ${pct(d.dead / d.closed)}% of ${d.closed.toLocaleString('en-US')}`).join(', ');
    insights.push({
      id: 'dead',
      big: `${pct(dead.length / closed.length)}%`,
      head: 'of closed tasks ended with no award.',
      text: `${fmtMoney(sum(dead.map((t) => usd(t.reward))))} in rewards sat on them. ${closed.filter((t) => t.status === 'expired').length.toLocaleString('en-US')} expired and ${closed.filter((t) => t.status === 'cancelled').length.toLocaleString('en-US')} were cancelled, out of ${closed.length.toLocaleString('en-US')} closed tasks. No award, by mode: ${parts}.`,
      src: '/api/tasks (status)',
    });
  }
  insights.push({
    id: 'waiting',
    big: waiting.length.toLocaleString('en-US'),
    head: 'tasks are past their deadline and waiting for the poster to decide.',
    text: waiting.length
      ? `Together they hold ${fmtMoney(sum(waiting.map((t) => usd(t.reward))))} in escrow. The longest has waited ${Math.floor(oldestWait / DAY)} days past its deadline.`
      : 'Every task past its deadline has been settled.',
    src: '/api/tasks (phase = awaiting_settlement, expiryTime)',
  });
  if (timing.withEntry >= 5) {
    insights.push({
      id: 'speed',
      big: timing.medianMin < 60 ? `${Math.round(timing.medianMin)} min` : `${round(timing.medianMin / 60, 1)} h`,
      head: 'is the median wait for a new task’s first entry.',
      text: `${timing.withEntry} of ${timing.createdInWindow} tasks posted in the feed window got an entry inside it; ${pct(timing.withinTen / timing.withEntry)}% of those within 10 minutes and ${pct(timing.withinHour / timing.withEntry)}% within an hour.`,
      src: '/api/stats/activity-feed (task_created, task_submitted)',
    });
  }
  const grow = growth.filter((g) => g.prev >= 3 && g.pct != null).sort((a, b) => b.pct - a.pct)[0];
  if (grow) {
    insights.push({
      id: 'growth',
      big: `${grow.pct >= 0 ? '+' : ''}${pct(grow.pct)}%`,
      head: grow.pct >= 0 ? `${grow.mode} tasks, week on week: the fastest-growing mode.` : `${grow.mode} tasks, week on week: every mode posted less.`,
      text: `${grow.cur} ${grow.mode} tasks in the last 7 days against ${grow.prev} in the 7 days before. All modes: ${last7.length.toLocaleString('en-US')} against ${prev7.length.toLocaleString('en-US')}.`,
      src: '/api/tasks (mode, createdAt)',
    });
  }
  const peakFresh = weeks.reduce((a, b) => (b.fresh > a.fresh ? b : a), weeks[0] || { fresh: 0, w: '' });
  const tasksPerPoster = median(posters.map((p) => p.tasks));
  if (posters.length) {
    const oneOff = posters.filter((p) => p.tasks === 1).length;
    insights.push({
      id: 'perposter',
      big: `${tasksPerPoster}`,
      head: `task${tasksPerPoster === 1 ? '' : 's'} posted by the median poster.`,
      text: `${oneOff.toLocaleString('en-US')} of ${posters.length.toLocaleString('en-US')} posters (${pct(oneOff / posters.length)}%) posted exactly once. The busiest poster has posted ${Math.max(...posters.map((p) => p.tasks)).toLocaleString('en-US')} tasks.`,
      src: '/api/tasks (requester)',
    });
  }
  if (posters7.size) {
    insights.push({
      id: 'newposters',
      big: `${fresh7.length} of ${posters7.size}`,
      head: 'posters in the last 7 days were posting for the first time.',
      text: `${posters7.size - fresh7.length} came back after posting before. ${posters.length.toLocaleString('en-US')} distinct addresses have posted here; the busiest week for newcomers was the week of ${fmtDay(peakFresh.w)}, with ${peakFresh.fresh} first-time posters.`,
      src: '/api/tasks (requester, createdAt)',
    });
  }
  if (winners.length) {
    insights.push({
      id: 'winners',
      big: winners.length.toLocaleString('en-US'),
      head: 'different agents have won a completed task.',
      text: `The 10 most frequent winners took ${pct(top10Wins / completed.length)}% of ${completed.length.toLocaleString('en-US')} completed tasks (counting the primary winner each task lists).`,
      src: '/api/tasks (primaryAward.workerAddress)',
    });
  }
  if (busiest && busiest.submissionCount) {
    insights.push({
      id: 'busiest',
      big: busiest.submissionCount.toLocaleString('en-US'),
      head: 'entries on the busiest task.',
      text: `“${cleanTitle(busiest.title).slice(0, 90)}${cleanTitle(busiest.title).length > 90 ? '…' : ''}” (${busiest.referenceCode}, ${busiest.mode}). Median entries per bounty: ${median(tasks.filter((t) => t.mode === 'bounty').map((t) => t.submissionCount)) ?? 0}.`,
      src: '/api/tasks (submissionCount)',
      taskId: busiest.id,
    });
  }

  return {
    tasksTotal: tasks.length,
    compare: {
      tasks: tasks.length,
      reward: round(rewardTotal),
      posters: posters.length,
      medianReward: round(median(tasks.map((t) => usd(t.reward))) ?? 0),
      medianEntries: median(tasks.filter((t) => t.mode === 'bounty').map((t) => t.submissionCount)) ?? 0,
      noAward: closed.length ? round(dead.length / closed.length, 4) : null,
      winners: winners.length,
      top5Share: round(shareOf(5), 4),
    },
    rewardTotal: round(rewardTotal),
    statusList,
    modeList,
    rewardByMode: Object.fromEntries(Object.entries(rewardByMode).map(([k, x]) => [k, round(x)])),
    outcomes,
    flow,
    posters: {
      total: posters.length,
      top: posters.slice(0, 10).map((p) => ({ addr: p.addr, name: p.name, tasks: p.tasks, reward: round(p.reward), share: rewardTotal ? round(p.reward / rewardTotal, 4) : 0 })),
      top5Share: round(shareOf(5), 4),
      top10Share: round(shareOf(10), 4),
      halfCount,
      weeks,
      last7: posters7.size,
      fresh7: fresh7.length,
    },
    winners: { distinct: winners.length, completed: completed.length, top10Wins },
    dead: { closed: closed.length, dead: dead.length, byMode: deadByMode },
    waiting: { n: waiting.length, reward: round(sum(waiting.map((t) => usd(t.reward)))), oldestDays: Math.floor(oldestWait / DAY) },
    growth,
    last7: { tasks: last7.length, prev: prev7.length },
    timing,
    claimMedianMin: claimWaits.length ? round(median(claimWaits), 1) : null,
    claimN: claimWaits.length,
    swarm,
    arrival,
    feed,
    feedTypes,
    insights,
  };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDay = (d) => `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}`;

function fmtMoney(x) {
  return '$' + Math.round(x).toLocaleString('en-US');
}

// Money flow: posters -> how the task ended -> who was paid.
// Every band is the reward posted on a set of tasks. Only tasks completed with a
// single award flow on to a named winner (the API's primaryAward); for tasks with
// several awards the API lists only the primary winner, so they end in one node.
function buildFlow(tasks, posters, rewardTotal) {
  const TOP_P = 6;
  const TOP_W = 6;
  const topPosters = posters.slice(0, TOP_P).map((p) => lc(p.addr));
  const pKey = (t) => (topPosters.includes(lc(t.requester)) ? 'p:' + lc(t.requester) : 'p:other');

  // winners ranked by single-award reward
  const wr = new Map();
  for (const t of tasks) {
    if (outcomeOf(t) !== 'paid' || !t.primaryAward) continue;
    const k = lc(t.primaryAward.workerAddress);
    wr.set(k, (wr.get(k) || 0) + usd(t.reward));
  }
  const topWinners = [...wr.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_W).map(([k]) => k);
  const wKey = (t) => {
    const k = lc(t.primaryAward.workerAddress);
    return topWinners.includes(k) ? 'w:' + k : 'w:other';
  };

  const links = new Map();
  const add = (s, t, r, n) => {
    const k = s + '>' + t;
    const e = links.get(k) || { s, t, v: 0, n: 0 };
    e.v += r;
    e.n += n;
    links.set(k, e);
  };
  for (const t of tasks) {
    const r = usd(t.reward);
    if (!r) continue;
    const o = outcomeOf(t);
    add(pKey(t), 'o:' + o, r, 1);
    if (o === 'paid' && t.primaryAward) add('o:paid', wKey(t), r, 1);
  }

  const nodes = [];
  const pTotals = new Map();
  for (const l of links.values()) if (l.s.startsWith('p:')) pTotals.set(l.s, (pTotals.get(l.s) || 0) + l.v);
  for (const p of posters.slice(0, TOP_P)) {
    const id = 'p:' + lc(p.addr);
    if (pTotals.has(id)) nodes.push({ id, col: 0, label: p.name || short(p.addr), addr: p.addr, named: !!p.name, v: round(pTotals.get(id)), tasks: p.tasks });
  }
  if (pTotals.has('p:other')) {
    nodes.push({ id: 'p:other', col: 0, label: `${(posters.length - TOP_P).toLocaleString('en-US')} other posters`, v: round(pTotals.get('p:other')), other: true });
  }
  const oTotals = new Map();
  const oCounts = new Map();
  for (const l of links.values()) {
    if (l.t.startsWith('o:')) {
      oTotals.set(l.t, (oTotals.get(l.t) || 0) + l.v);
      oCounts.set(l.t, (oCounts.get(l.t) || 0) + l.n);
    }
  }
  for (const o of OUTCOME_ORDER) {
    const id = 'o:' + o;
    if (oTotals.has(id)) nodes.push({ id, col: 1, label: OUTCOME_LABEL[o], outcome: o, v: round(oTotals.get(id)), tasks: oCounts.get(id) });
  }
  const wTotals = new Map();
  const wCounts = new Map();
  for (const l of links.values()) {
    if (l.t.startsWith('w:')) {
      wTotals.set(l.t, (wTotals.get(l.t) || 0) + l.v);
      wCounts.set(l.t, (wCounts.get(l.t) || 0) + l.n);
    }
  }
  for (const k of topWinners) {
    const id = 'w:' + k;
    const t = tasks.find((x) => x.primaryAward && lc(x.primaryAward.workerAddress) === k);
    if (wTotals.has(id)) nodes.push({ id, col: 2, label: short(t.primaryAward.workerAddress), addr: t.primaryAward.workerAddress, v: round(wTotals.get(id)), tasks: wCounts.get(id) });
  }
  if (wTotals.has('w:other')) {
    nodes.push({ id: 'w:other', col: 2, label: `${(wr.size - topWinners.length).toLocaleString('en-US')} other winners`, v: round(wTotals.get('w:other')), tasks: wCounts.get('w:other'), other: true });
  }
  return {
    total: round(rewardTotal),
    nodes,
    links: [...links.values()].map((l) => ({ ...l, v: round(l.v) })),
    distinctWinners: wr.size,
  };
}

export function short(addr) {
  if (!addr) return '';
  return addr.slice(0, 6) + '…' + addr.slice(-4);
}

// Swarm: in the feed window, which agents submitted to which tasks.
// Tasks sit on a ring; each dot is one agent, pulled towards every task it
// entered. Layout is computed here (deterministic) so the browser only draws.
function buildSwarm(events, taskIndex, v) {
  const subs = events.filter((e) => e.type === 'task_submitted');
  if (!subs.length) return null;
  const perTask = new Map();
  for (const e of subs) {
    const k = e.taskId;
    const x = perTask.get(k) || { id: k, title: e.taskTitle, chainId: e.chainId, n: 0, agents: new Map() };
    x.n++;
    const a = lc(e.actor);
    x.agents.set(a, (x.agents.get(a) || 0) + 1);
    perTask.set(k, x);
  }
  const K = 8;
  const top = [...perTask.values()].sort((a, b) => b.agents.size - a.agents.size || b.n - a.n).slice(0, K);
  if (!top.length) return null;

  // agents and their links
  const agents = new Map();
  top.forEach((t, ti) => {
    for (const [a, n] of t.agents) {
      const g = agents.get(a) || { a, links: [] };
      g.links.push([ti, n]);
      agents.set(a, g);
    }
  });

  // order tasks around the ring so tasks that share agents sit next to each other
  const overlap = (i, j) => [...top[i].agents.keys()].filter((a) => top[j].agents.has(a)).length;
  const order = [0];
  while (order.length < top.length) {
    const last = order[order.length - 1];
    let best = -1;
    let bestScore = -1;
    for (let j = 0; j < top.length; j++) {
      if (order.includes(j)) continue;
      const s = overlap(last, j);
      if (s > bestScore) { bestScore = s; best = j; }
    }
    order.push(best);
  }
  const maxN = Math.max(...top.map((t) => t.agents.size));
  const taskPos = [];
  order.forEach((ti, k) => {
    const ang = -Math.PI / 2 + (k / top.length) * Math.PI * 2;
    taskPos[ti] = { x: 0.5 + 0.36 * Math.cos(ang), y: 0.5 + 0.36 * Math.sin(ang), r: 0.025 + 0.035 * Math.sqrt(top[ti].agents.size / maxN) };
  });

  // force layout for agents (unit square)
  const rand = rng(1234 + v.length);
  const A = [...agents.values()];
  for (const g of A) {
    let x = 0, y = 0, w = 0;
    for (const [ti, n] of g.links) { x += taskPos[ti].x * n; y += taskPos[ti].y * n; w += n; }
    g.x = x / w + (rand() - 0.5) * 0.08;
    g.y = y / w + (rand() - 0.5) * 0.08;
  }
  const minD = Math.max(0.008, Math.min(0.02, 0.45 / Math.sqrt(A.length + 1)));
  for (let it = 0; it < 220; it++) {
    const cool = 1 - it / 240;
    for (const g of A) {
      let fx = 0, fy = 0;
      for (const [ti] of g.links) {
        const p = taskPos[ti];
        const dx = p.x - g.x, dy = p.y - g.y;
        const d = Math.hypot(dx, dy) || 1e-6;
        const target = g.links.length === 1 ? p.r + 0.03 + 0.05 * rand() : 0;
        const k = (d - target) * 0.06;
        fx += (dx / d) * k;
        fy += (dy / d) * k;
      }
      g.vx = fx;
      g.vy = fy;
    }
    // repulsion (grid-free O(n^2) is fine for a few hundred dots)
    for (let i = 0; i < A.length; i++) {
      for (let j = i + 1; j < A.length; j++) {
        const a = A[i], b = A[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD * minD * 4) {
          const d = Math.sqrt(d2) || 1e-6;
          const push = ((minD * 2 - d) / d) * 0.25;
          a.vx -= dx * push; a.vy -= dy * push;
          b.vx += dx * push; b.vy += dy * push;
        }
      }
      // keep out of task discs
      for (const p of taskPos) {
        const a = A[i];
        const dx = a.x - p.x, dy = a.y - p.y;
        const d = Math.hypot(dx, dy) || 1e-6;
        if (d < p.r + minD) { a.vx += (dx / d) * (p.r + minD - d); a.vy += (dy / d) * (p.r + minD - d); }
      }
    }
    for (const g of A) {
      g.x = Math.min(0.98, Math.max(0.02, g.x + g.vx * cool));
      g.y = Math.min(0.98, Math.max(0.02, g.y + g.vy * cool));
    }
  }

  const multi = A.filter((g) => g.links.length > 1).length;
  return {
    window: { from: subs[subs.length - 1].timestamp, to: subs[0].timestamp, submissions: subs.length, events: events.length },
    tasks: top.map((t, i) => {
      const ref = taskIndex.get(t.id);
      return {
        id: t.id,
        title: cleanTitle(ref?.title || t.title).slice(0, 110),
        ref: ref?.referenceCode || null,
        mode: ref?.mode || null,
        reward: ref ? round(usd(ref.reward)) : null,
        chainId: t.chainId,
        agents: t.agents.size,
        entries: t.n,
        allTime: ref?.submissionCount ?? null,
        x: round(taskPos[i].x, 4),
        y: round(taskPos[i].y, 4),
        r: round(taskPos[i].r, 4),
      };
    }),
    agents: A.map((g) => [round(g.x, 4), round(g.y, 4), g.links.map(([ti]) => ti)]),
    totalAgents: new Set(subs.map((e) => lc(e.actor))).size,
    multi,
  };
}
