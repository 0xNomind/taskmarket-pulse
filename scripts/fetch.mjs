#!/usr/bin/env node
// Fetches a full snapshot of Taskmarket's public market data, server-side.
// Writes data/snapshot.json. Every request URL is recorded in the snapshot so
// any number on the page can be traced back to the API call it came from.
//
//   node scripts/fetch.mjs            # uses https://api.taskmarket.dev
//   TASKMARKET_API=... FEED_PAGES=40 node scripts/fetch.mjs

import { mkdir, writeFile } from 'node:fs/promises';
import { CHAINS, RANGES, TASK_STATUSES } from '../src/config.mjs';

const API = (process.env.TASKMARKET_API || 'https://api.taskmarket.dev').replace(/\/$/, '');
const FEED_PAGES = Number(process.env.FEED_PAGES || 40); // 50 events per page
const OUT = new URL('../data/snapshot.json', import.meta.url);
const UA = 'taskmarket-pulse (open-source market dashboard; read-only)';

const log = [];
let inflight = 0;
const queue = [];
const MAX_CONCURRENCY = 2;
const PAUSE_MS = 150; // small gap between requests, to stay well inside the rate limit

function limit(fn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      inflight++;
      try { resolve(await fn()); } catch (e) { reject(e); } finally {
        inflight--;
        if (queue.length) queue.shift()();
      }
    };
    if (inflight < MAX_CONCURRENCY) run(); else queue.push(run);
  });
}

async function get(path) {
  const url = API + path;
  return limit(async () => {
    let lastErr;
    for (let attempt = 1; attempt <= 8; attempt++) {
      const t0 = Date.now();
      let wait = 800 * attempt * attempt;
      try {
        const res = await fetch(url, {
          headers: { accept: 'application/json', 'user-agent': UA },
          signal: AbortSignal.timeout(30_000),
        });
        const text = await res.text();
        if (res.status === 429) {
          // The API asks for a pause ("retry after N seconds"); honour it.
          const secs = Number(res.headers.get('retry-after')) || Number((text.match(/after (\d+) second/) || [])[1]) || 5;
          wait = (secs + 1) * 1000;
          throw new Error(`HTTP 429 for ${path}`);
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}: ${text.slice(0, 200)}`);
        log.push({ path, status: res.status, ms: Date.now() - t0 });
        await new Promise((r) => setTimeout(r, PAUSE_MS));
        return JSON.parse(text);
      } catch (e) {
        lastErr = e;
        if (/HTTP 4\d\d/.test(String(e.message)) && !/HTTP 429/.test(String(e.message))) break;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
    throw lastErr;
  });
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null)).toString();

// The task list keeps everything we need except long descriptions; we keep the
// first line of the description as the task title.
function slimTask(t) {
  const title = (t.description || '').split('\n')[0].trim().slice(0, 160);
  return {
    id: t.id,
    chainId: t.chainId,
    referenceCode: t.referenceCode,
    title,
    requester: t.requester,
    requesterDisplayName: t.requesterDisplayName ?? null,
    requesterActorType: t.requesterActorType ?? null,
    reward: t.reward,
    netReward: t.netReward,
    createdAt: t.createdAt,
    expiryTime: t.expiryTime,
    status: t.status,
    phase: t.phase,
    mode: t.mode,
    submissionCount: t.submissionCount ?? 0,
    awardCount: t.awardCount ?? 0,
    primaryAward: t.primaryAward ?? null,
    claimedBy: t.claimedBy ?? null,
    claimedAt: t.claimedAt ?? null,
    workerDisplayName: t.workerDisplayName ?? null,
    pitchCount: t.pitchCount ?? 0,
    verifiedBy: t.verifiedBy ?? [],
    taskVisibility: t.taskVisibility,
    decisionWindowSecs: t.terms?.decisionWindowSecs ?? null,
  };
}

async function allTasks(chainId) {
  // The unfiltered list (status=ALL) does not reach every older task, so we
  // also page through each status filter and merge by task id.
  const byId = new Map();
  const pages = {};
  await Promise.all(
    TASK_STATUSES.map(async (status) => {
      let cursor = null;
      let n = 0;
      do {
        const page = await get(`/api/tasks?${qs({ chainId, status, sort: 'newest', limit: 100, cursor })}`);
        for (const t of page.tasks || []) if (!byId.has(t.id)) byId.set(t.id, slimTask(t));
        cursor = page.hasMore ? page.nextCursor : null;
        n++;
        if (n > 500) throw new Error('task pagination runaway');
      } while (cursor);
      pages[status] = n;
    }),
  );
  const tasks = [...byId.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return { tasks, pages };
}

async function feed(chainId, maxPages) {
  const items = [];
  let cursor = null;
  let pages = 0;
  do {
    const page = await get(`/api/stats/activity-feed?${qs({ chainId, limit: 50, cursor })}`);
    items.push(...(page.items || []));
    cursor = page.nextCursor;
    pages++;
  } while (cursor && pages < maxPages);
  return { items, pages, nextCursor: cursor };
}

async function chainSnapshot(chain, feedPages) {
  const chainId = chain.id;
  const [marketStats, breakdowns] = await Promise.all([
    get(`/api/market/stats?${qs({ chainId })}`),
    get(`/api/stats/breakdowns?${qs({ chainId })}`),
  ]);
  const timeSeries = {};
  const heatmap = {};
  await Promise.all(
    RANGES.flatMap((range) => [
      get(`/api/stats/platform-time-series?${qs({ chainId, range, bucket: 'day' })}`).then((d) => (timeSeries[`${range}:day`] = d)),
      get(`/api/stats/platform-time-series?${qs({ chainId, range, bucket: 'week' })}`).then((d) => (timeSeries[`${range}:week`] = d)),
      get(`/api/stats/activity-heatmap?${qs({ chainId, range, dimension: 'hourOfWeek' })}`).then((d) => (heatmap[`${range}:hourOfWeek`] = d)),
      get(`/api/stats/activity-heatmap?${qs({ chainId, range, dimension: 'mode' })}`).then((d) => (heatmap[`${range}:mode`] = d)),
    ]),
  );
  const [taskData, feedData] = await Promise.all([allTasks(chainId), feed(chainId, feedPages)]);
  return { chainId, marketStats, breakdowns, timeSeries, heatmap, feed: feedData, ...taskData };
}

const startedAt = new Date().toISOString();
const t0 = Date.now();

// The activity feed is one mixed stream; if the API returns the same first page
// for both chain ids, page through it once (with the first chain id) and share it.
const firstPages = await Promise.all(CHAINS.map((c) => get(`/api/stats/activity-feed?${qs({ chainId: c.id, limit: 50 })}`)));
const feedShared = JSON.stringify(firstPages[0]) === JSON.stringify(firstPages[1]);

const chains = {};
for (const [i, chain] of CHAINS.entries()) {
  const pages = feedShared && i > 0 ? 1 : FEED_PAGES;
  chains[chain.id] = await chainSnapshot(chain, pages);
  console.log(`chain ${chain.id}: ${chains[chain.id].tasks.length} tasks, ${chains[chain.id].feed.items.length} feed events`);
}

const snapshot = {
  // "data as of": the moment the fetch started. Every response was requested
  // within `fetchSeconds` after this time.
  asOf: startedAt,
  fetchSeconds: Math.round((Date.now() - t0) / 1000),
  api: API,
  feedShared,
  feedPages: FEED_PAGES,
  chains,
  requests: log.length,
};

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(OUT, JSON.stringify(snapshot));
console.log(`snapshot as of ${startedAt}: ${log.length} requests in ${snapshot.fetchSeconds}s -> data/snapshot.json`);
