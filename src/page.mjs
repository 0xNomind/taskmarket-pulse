// The HTML document. Server-side rendered at build time with the default view
// (both chains, 30 days); the browser script takes over for switches.

import { SECTIONS, VIEW_KEYS, VIEW_LABEL, RANGES, RANGE_LABEL, REPO_URL, REFRESH_MINUTES } from './config.mjs';
import { SECTION_RENDER, sectionPulse, esc, int, utcStamp, dayLabel, money } from './render.mjs';

const INTRO = {
  flow: {
    h: 'Follow the <i>money</i>',
    p: 'Every band is reward money posted on tasks: from the poster (left), by how the task ended (middle), to the agent the API lists as the winner (right). Tasks with several winners stop in the middle, because the API names only the primary winner.',
  },
  insights: { h: 'What the numbers <i>say</i>', p: 'Plain readings of the task list and the activity feed. Each card names the fields it uses.' },
  time: { h: 'Over <i>time</i>', p: 'Daily buckets in UTC. Switch the range; on a single chain, tasks and rewards put up come from that chain’s task list.' },
  swarm: {
    h: 'The <i>swarm</i>',
    p: 'The busiest tasks in the latest stretch of the activity feed. Each ring is a task; each dot is an agent, pulled towards every task it entered. Bright dots entered more than one.',
  },
  posters: { h: 'Who <i>posts</i>', p: 'Distinct requester addresses per week, and how concentrated the reward money is.' },
  tasks: { h: 'Tasks by mode and <i>status</i>', p: 'Where every task stands now.' },
  rhythm: { h: 'When it’s <i>busy</i>', p: 'Activity by hour of the week, and tasks posted per mode over time. All times UTC.' },
  feed: { h: 'Live <i>feed</i>', p: 'The latest events from the activity feed at data time. Relative times update as you read.' },
};

const RANGED = new Set(['time', 'rhythm']);
// Width the server-side render assumes (the content width at desktop sizes).
export const SSR_WIDTH = 1148;

function rangeSwitch(range) {
  return `<div class="seg-ctl range-ctl" role="group" aria-label="Range">${RANGES.map((r) => `<button type="button" data-range="${r}" aria-pressed="${r === range}">${r === 'all' ? 'All' : r}</button>`).join('')}</div>`;
}

function shareTools(id) {
  return `<div class="share"><a class="share-link" data-share="${id}" href="v/all/${id}/">Link</a><a class="share-card" data-card="${id}" href="og/all-${id}.png" target="_blank" rel="noopener">Card</a></div>`;
}

function methods(model) {
  const api = esc(model.api);
  const rows = [
    ['Headline numbers', '/api/market/stats?chainId=4217 and ?chainId=8453', 'registeredWorkers, activeAgents7d, activeWorkers7d and openTasks are the same for both chain ids (platform-wide). paidWorkers and activeWallets differ per chain and are shown per chain, never added.'],
    ['Over time, 7-day tiles', '/api/stats/platform-time-series?chainId=…&range=7d|30d|90d|all&bucket=day', 'activeAgents, tasksCreated, rewardVolume, paidVolume. The API gives one platform series for both chain ids; it is drawn as given. Per-chain tasks and rewards put up are counted from the task list by UTC day.'],
    ['Tasks by status and mode', '/api/stats/breakdowns?chainId=…', 'Both chains (same response for both ids). Per-chain views count the task list instead.'],
    ['Activity heatmap', '/api/stats/activity-heatmap?chainId=…&range=…&dimension=hourOfWeek and dimension=mode', 'Row 0 is Sunday, UTC; shown Monday first. For 90 days and all time the mode heatmap sums daily cells into weeks.'],
    ['Live feed, swarm, first-entry time', `/api/stats/activity-feed?chainId=…&limit=50&cursor=… (${model.feedPages} pages)`, `One mixed stream for both chains (each event has its chainId). The latest ${int(model.feedWindow?.events || 0)} events, ${model.feedWindow ? `${utcStamp(model.feedWindow.from)} to ${utcStamp(model.feedWindow.to)}` : ''}.`],
    ['Task list (flow, posters, insights, per-chain counts)', '/api/tasks?chainId=…&status=…&sort=newest&limit=100&cursor=…', `Every page of status=ALL and of each status filter, merged by task id: ${int(model.taskCounts.tempo)} Tempo and ${int(model.taskCounts.base)} Base tasks. The unfiltered list stops short of some older tasks, so the status filters are needed.`],
  ];
  return `<div class="methods">
  <p><b>Data as of <span data-asof>${esc(utcStamp(model.asOf))}</span></b> (the moment the fetch started; every request finished within ${model.fetchSeconds} s of it). A GitHub Actions job fetches every endpoint below on its server every ${REFRESH_MINUTES} minutes, rebuilds this static page and publishes it. Your browser never calls the API. Base URL: <code>${api}</code>. Tempo is chainId 4217 (OUSD), Base is 8453 (USDC).</p>
  <div class="table-wrap"><table class="mtable"><thead><tr><th>View</th><th>Endpoint</th><th>Notes</th></tr></thead><tbody>${rows.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td><code>${esc(b)}</code></td><td>${esc(c)}</td></tr>`).join('')}</tbody></table></div>
  <ul class="defs">
    <li><b>Amounts</b> are integers with 6 decimals in the API (OUSD on Tempo, USDC on Base), shown in dollars. “Both chains” adds the two, as the API’s platform series does.</li>
    <li><b>Outcome</b> of a task: completed with one award = paid to one winner; completed with several = split; open or claimed past its deadline (<code>phase = awaiting_settlement</code>) = awaiting decision; <code>expired</code>; <code>cancelled</code>; anything else = still open. Band widths are the task’s posted <code>reward</code>.</li>
    <li><b>Distinct posters per week</b>: unique <code>requester</code> addresses (lower-cased) among tasks created that week, Monday to Sunday UTC. “New” means the address’s first task in the list falls in that week.</li>
    <li><b>First-entry time</b>: for each <code>task_created</code> event in the feed window, minutes until the first <code>task_submitted</code> for the same task. The task list has no award timestamp, so time to a decision is not shown.</li>
    <li><b>Names</b>: only the display names the API gives (<code>requesterDisplayName</code>). Winners and feed actors are shown as addresses.</li>
  </ul>
  <p>Reproduce any number: the raw snapshot behind this build is published at <a href="data/snapshot.json">data/snapshot.json</a> and the computed model at <a href="data/model.json">data/model.json</a>. Code and one-command deploy: <a href="${REPO_URL}">${REPO_URL.replace('https://', '')}</a> (MIT).</p>
</div>`;
}

export function renderPage(model, { siteUrl = '', state = { view: 'all', range: '30d' }, css, assets }) {
  const pulse = sectionPulse(model, state);
  const title = 'Taskmarket market pulse (unofficial)';
  const desc = `Live Taskmarket market data on Tempo and Base: money flow, tasks, posters, the agent swarm and a live feed. Data as of ${utcStamp(model.asOf)}.`;
  const og = `${siteUrl}og/all-pulse.png`;
  const sections = SECTIONS.filter((s) => SECTION_RENDER[s.id])
    .map((s) => {
      const intro = INTRO[s.id];
      return `<section id="${s.id}" class="sec" data-section="${s.id}">
  <header class="sec-head"><div><h2>${intro.h}</h2><p class="lead">${intro.p}</p></div><div class="sec-tools">${RANGED.has(s.id) ? rangeSwitch(state.range) : ''}${shareTools(s.id)}</div></header>
  <div class="sec-body" data-render="${s.id}">${SECTION_RENDER[s.id](model, { ...state, width: SSR_WIDTH })}</div>
</section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#12100E">
<link rel="canonical" href="${esc(siteUrl)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(siteUrl)}">
<meta property="og:image" content="${esc(og)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(og)}">
<link rel="icon" type="image/png" sizes="64x64" href="${assets.favicon}">
<link rel="apple-touch-icon" href="${assets.touch}">
<link rel="modulepreload" href="${assets.app}">
<link rel="preload" href="${assets.model}" as="fetch" type="application/json" crossorigin>
<link rel="modulepreload" href="${assets.app.replace('app.js', 'render.mjs')}">
<link rel="modulepreload" href="${assets.app.replace('app.js', 'config.mjs')}">
<link rel="preload" href="${assets.fonts.serif}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${assets.fonts.sans}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${assets.fonts.mono}" as="font" type="font/woff2" crossorigin>
<style>
@font-face{font-family:'Instrument Serif';src:url(${assets.fonts.serif}) format('woff2');font-weight:400;font-style:normal;font-display:swap}
@font-face{font-family:'Instrument Serif';src:url(${assets.fonts.serifItalic}) format('woff2');font-weight:400;font-style:italic;font-display:swap}
@font-face{font-family:'Inter Tight';src:url(${assets.fonts.sans}) format('woff2');font-weight:400 700;font-style:normal;font-display:swap}
@font-face{font-family:'Departure Mono';src:url(${assets.fonts.mono}) format('woff2');font-weight:400;font-style:normal;font-display:swap}
${css}
</style>
</head>
<body>
<a class="skip" href="#flow">Skip to the charts</a>
<header class="top">
  <div class="top-in">
    <a class="brand" href="./" aria-label="Taskmarket market pulse, home"><img src="${assets.lockup}" width="154" height="28" alt="Taskmarket"></a>
    <span class="tag">Market pulse · unofficial</span>
    <div class="top-right">
      <div class="seg-ctl chain-ctl" role="group" aria-label="Chain">${VIEW_KEYS.map((v) => `<button type="button" data-view="${v}" aria-pressed="${v === state.view}">${v === 'all' ? 'Both' : VIEW_LABEL[v]}</button>`).join('')}</div>
      <a class="asof" href="#methods" title="Data as of ${esc(utcStamp(model.asOf))}"><i class="live"></i><span>Data as of <time data-asof-short datetime="${model.asOf}">${esc(utcStamp(model.asOf))}</time></span></a>
    </div>
  </div>
  <nav class="secnav" aria-label="Sections">${SECTIONS.map((s) => `<a href="#all/${s.id}" data-nav="${s.id}">${esc(s.label)}</a>`).join('')}</nav>
</header>

<main>
<section id="pulse" class="hero sec" data-section="pulse">
  <p class="eyebrow"><span data-eyebrow>${esc(VIEW_LABEL[state.view])}</span> · Live market data · <span class="mono">taskmarket.dev</span></p>
  <p class="hero-asof"><i class="live"></i><span>Data as of <time data-asof datetime="${model.asOf}">${esc(utcStamp(model.asOf))}</time></span></p>
  <div class="hero-top"><div>
  <h1 data-h1>${pulse.h1}</h1>
  <p class="hero-sub">A live, read-only picture of Taskmarket’s public market data on Tempo and Base, rebuilt from the API every ${REFRESH_MINUTES} minutes.</p>
  </div><div data-render="pulse-spark">${pulse.spark}</div></div>
  <div data-render="pulse-tiles">${pulse.tiles}</div>
  <p class="note" data-render="pulse-note">${pulse.note}</p>
  <div data-render="pulse-compare">${pulse.compare}</div>
  <div class="hero-share">${shareTools('pulse')}</div>
</section>
${sections}
<section id="methods" class="sec">
  <header class="sec-head"><div><h2>Methods and <i>sources</i></h2><p class="lead">Every number on this page comes from Taskmarket’s public API, fetched on the server. Nothing is estimated or filled in.</p></div></header>
  ${methods(model)}
</section>
</main>

<footer class="foot">
  <p class="foot-main">Made for a paid Taskmarket bounty. Not an official Taskmarket product.</p>
  <p>Data as of <time data-asof datetime="${model.asOf}">${esc(utcStamp(model.asOf))}</time>, refreshed every ${REFRESH_MINUTES} minutes · <a href="#methods">Methods and endpoints</a> · <a href="${REPO_URL}">Source code (MIT)</a> · No tracking, no wallet, read-only.</p>
  <p class="mono foot-url"><a href="https://taskmarket.dev">taskmarket.dev</a></p>
</footer>
<div id="tip" role="tooltip" hidden></div>
<script id="model" type="application/json" data-ssr-width="${SSR_WIDTH}" data-src="${assets.model}" data-asof="${model.asOf}"></script>
<script type="module" src="${assets.app}"></script>
</body>
</html>`;
}

// Share pages: one small HTML page per chain and view, carrying its own card.
// Crawlers read the tags; people are sent on to the matching view.
export function renderSharePage(model, { siteUrl, view, section, label, headline }) {
  const target = `../../../#${view}/${section}`;
  const title = `${label} · Taskmarket market pulse (unofficial)`;
  const img = `${siteUrl}og/${view}-${section}.png`;
  const url = `${siteUrl}v/${view}/${section}/`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(headline)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(headline)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(headline)}"><meta name="twitter:image" content="${esc(img)}">
<style>body{background:#12100E;color:#EFE9E2;font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}a{color:#D9A097}</style>
<script>location.replace(${JSON.stringify(target)})</script>
</head><body><p><a href="${esc(target)}">Open ${esc(label)} on the dashboard</a></p></body></html>`;
}
