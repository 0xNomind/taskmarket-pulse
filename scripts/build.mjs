#!/usr/bin/env node
// Builds the static site into dist/ from data/snapshot.json:
//   dist/index.html             the dashboard (server-side rendered, data embedded)
//   dist/data/snapshot.json     the raw API snapshot behind this build
//   dist/data/model.json        every computed number on the page
//   dist/og/<chain>-<view>.png  share cards (1200 x 630)
//   dist/v/<chain>/<view>/      share pages that carry each card
//
//   SITE_URL=https://you.github.io/taskmarket-pulse/ node scripts/build.mjs

import { readFile, writeFile, mkdir, rm, copyFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Resvg } from '@resvg/resvg-js';
import { computeModel } from '../src/compute.mjs';
import { renderPage, renderSharePage } from '../src/page.mjs';
import { cardSvg } from '../src/cards.mjs';
import { VIEW_KEYS, VIEW_LABEL, SHARE_VIEWS, SECTIONS } from '../src/config.mjs';
import { utcStamp } from '../src/render.mjs';

const root = new URL('../', import.meta.url);
const p = (rel) => new URL(rel, root);
const DIST = p('dist/');
let SITE_URL = process.env.SITE_URL || '';
if (SITE_URL && !SITE_URL.endsWith('/')) SITE_URL += '/';

const t0 = Date.now();
const snapshot = JSON.parse(await readFile(p('data/snapshot.json'), 'utf8'));
const model = computeModel(snapshot);

await rm(DIST, { recursive: true, force: true });
for (const d of ['assets/fonts', 'data', 'og', 'v']) await mkdir(new URL(d, DIST), { recursive: true });

// ---- code assets, in a folder named by their content hash (safe caching) ----
const codeFiles = ['src/app.js', 'src/render.mjs', 'src/config.mjs'];
const hash = createHash('sha256');
for (const f of codeFiles) hash.update(await readFile(p(f)));
const codeDir = `assets/${hash.digest('hex').slice(0, 10)}/`;
await mkdir(new URL(codeDir, DIST), { recursive: true });
for (const f of codeFiles) await copyFile(p(f), new URL(codeDir + f.split('/').pop(), DIST));

for (const f of await readdir(p('assets/fonts'))) {
  if (f.endsWith('.woff2') || f.endsWith('.txt')) await copyFile(p(`assets/fonts/${f}`), new URL(`assets/fonts/${f}`, DIST));
}

// ---- brand images, resized with resvg (no image tooling needed) ----
const lockupPng = await readFile(p('assets/brand/taskmarket-lockup.png'));
const markPng = await readFile(p('assets/brand/taskmarket-mark.png'));
const dataUri = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
function resize(buf, w, h) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image width="${w}" height="${h}" href="${dataUri(buf)}"/></svg>`;
  return new Resvg(svg, { fitTo: { mode: 'original' } }).render().asPng();
}
await writeFile(new URL('assets/lockup.png', DIST), resize(lockupPng, 340, Math.round((340 * 176) / 971)));
await writeFile(new URL('assets/favicon.png', DIST), resize(markPng, 64, 64));
await writeFile(new URL('assets/touch-icon.png', DIST), resize(markPng, 180, 180));

const assets = {
  lockup: 'assets/lockup.png',
  favicon: 'assets/favicon.png',
  touch: 'assets/touch-icon.png',
  app: codeDir + 'app.js',
  fonts: {
    serif: 'assets/fonts/instrument-serif-regular.woff2',
    serifItalic: 'assets/fonts/instrument-serif-italic.woff2',
    sans: 'assets/fonts/inter-tight-var.woff2',
    mono: 'assets/fonts/departure-mono.woff2',
  },
};

// ---- model (fetched by the page script for chain and range switches) ----
const modelJson = JSON.stringify(model);
assets.model = `data/model.${createHash('sha256').update(modelJson).digest('hex').slice(0, 10)}.json`;
await writeFile(new URL(assets.model, DIST), modelJson);

// ---- page ----
const css = (await readFile(p('src/styles.css'), 'utf8')).replace(/\n\s*/g, '\n');
const html = renderPage(model, { siteUrl: SITE_URL, css, assets });
await writeFile(new URL('index.html', DIST), html);
await writeFile(new URL('data/model.json', DIST), modelJson);
await copyFile(p('data/snapshot.json'), new URL('data/snapshot.json', DIST));
await writeFile(new URL('.nojekyll', DIST), '');
await writeFile(new URL('robots.txt', DIST), 'User-agent: *\nAllow: /\n');

// ---- share cards + share pages ----
const fontFiles = (await readdir(p('assets/fonts/card'))).map((f) => p(`assets/fonts/card/${f}`).pathname);
const cardAssets = { lockup: dataUri(lockupPng) };
let cards = 0;
for (const view of VIEW_KEYS) {
  for (const section of SHARE_VIEWS) {
    const svg = cardSvg(model, view, section, cardAssets);
    const png = new Resvg(svg, {
      fitTo: { mode: 'width', value: 1200 },
      font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'Inter Tight' },
    }).render().asPng();
    await writeFile(new URL(`og/${view}-${section}.png`, DIST), png);
    const label = `${VIEW_LABEL[view]} · ${SECTIONS.find((s) => s.id === section).label}`;
    const headline = `Taskmarket market data (${VIEW_LABEL[view]}), as of ${utcStamp(model.asOf)}. Unofficial dashboard built from the public API.`;
    await mkdir(new URL(`v/${view}/${section}/`, DIST), { recursive: true });
    await writeFile(new URL(`v/${view}/${section}/index.html`, DIST), renderSharePage(model, { siteUrl: SITE_URL, view, section, label, headline }));
    cards++;
  }
}

console.log(`built dist/ for data as of ${model.asOf}: index.html ${(html.length / 1024).toFixed(0)} KB, ${cards} share cards, ${Date.now() - t0} ms`);
