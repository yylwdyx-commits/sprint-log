#!/usr/bin/env node
// render.mjs — render the poster from estimate.mjs output.
//
// Usage:
//   cat estimate.json | node render.mjs --config sprintlog.config.json
//   node render.mjs --in estimate.json --config sprintlog.config.json
//
// Looks up a Chrome/Chromium/Edge binary across macOS and Linux.

import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      args[k] = v;
    }
  }
  return args;
}

async function loadConfig(p) {
  if (!p) return {};
  return JSON.parse(await fs.readFile(p, 'utf8'));
}

async function readInput(args) {
  if (args.in) return JSON.parse(await fs.readFile(args.in, 'utf8'));
  return new Promise((resolve, reject) => {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', d => buf += d);
    process.stdin.on('end', () => {
      try { resolve(JSON.parse(buf)); } catch (e) { reject(e); }
    });
    process.stdin.on('error', reject);
  });
}

async function findBrowser() {
  const env = process.env.CHROME_PATH || process.env.CHROMIUM_PATH;
  if (env) {
    try { await fs.access(env); return env; } catch { /* fall through */ }
  }
  const candidates = process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ] : [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/snap/bin/chromium',
  ];
  for (const c of candidates) {
    try { await fs.access(c); return c; } catch { /* keep trying */ }
  }
  throw new Error(
    'No Chrome/Chromium binary found. Set CHROME_PATH or install one of: ' +
    candidates.join(', ')
  );
}

function formatNumber(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '');
  if (n >= 1_000) {
    const v = n / 1000;
    return v >= 100 ? Math.round(v).toString() : v.toFixed(1).replace(/\.0$/, '');
  }
  return String(n);
}

function locUnit(n) {
  if (n >= 1_000_000) return 'M';
  if (n >= 1_000) return 'k';
  return '';
}

function pad3(n) { return String(n ?? 0).padStart(3, '0'); }

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fillTemplate(tpl, vars) {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in vars)) return '';
    return String(vars[key] ?? '');
  });
}

function buildVars(data, poster) {
  const s = data.summary;
  const span = s.codingDays && s.codingDays > 0
    ? `${s.perCodingDay?.low ?? '—'}–${s.perCodingDay?.high ?? '—'}`
    : '—';
  const teamYears = s.personDays?.high
    ? (s.personDays.high / 220).toFixed(1).replace(/\.0$/, '')
    : '—';

  // Default tagline copy only fills in if the user hasn't provided one.
  // Keep the default neutral — no personal voice baked in.
  const taglineTopDefault =
    `person-days / coding day &nbsp;<span class="accent">·</span>&nbsp; ` +
    `≈ <span class="accent">${teamYears}</span> person-years of equivalent output`;

  const taglineBottomDefault =
    `<span class="prompt">$</span>scanned <span class="accent">${s.projectCount}</span> projects ` +
    `<span class="dim">·</span> <span class="accent">${s.productionDeploys}</span> with deploy signals<br>` +
    `<span class="prompt">$</span>window: ${data.window.since || '—'} → ${data.window.until || '—'} ` +
    `<span class="dim">·</span> coding-day ratio <span class="accent">${s.formula.codingDayRatio}</span>`;

  return {
    width: poster.width ?? 2560,
    height: poster.height ?? 1440,
    title: escapeHtml(poster.title ?? 'SPRINT LOG'),
    since: escapeHtml(data.window.since ?? ''),
    until: escapeHtml(data.window.until ?? ''),
    topRightTagBlock: poster.topRightTag
      ? `<span class="dot">·</span><span>${escapeHtml(poster.topRightTag)}</span>`
      : '',

    daysNum: pad3(s.calendarDays ?? 0),
    daysLabel: 'DAYS',
    deploysNum: pad3(s.productionDeploys ?? 0),
    deploysLabel: 'PRODUCTION&nbsp;DEPLOYS',
    locNum: formatNumber(s.totalLoc ?? 0),
    locUnit: locUnit(s.totalLoc ?? 0),
    locLabel: 'LINES&nbsp;SHIPPED',
    personDaysNum: Math.round(((s.personDays?.low ?? 0) + (s.personDays?.high ?? 0)) / 2),
    personDaysLabel: 'PERSON-DAYS&nbsp;EQUIVALENT',

    leadFigure: span,
    leadUnit: '',
    taglineTopHtml: poster.taglineTop && poster.taglineTop.length > 0
      ? poster.taglineTop : taglineTopDefault,
    taglineBottomHtml: poster.taglineBottom && poster.taglineBottom.length > 0
      ? poster.taglineBottom : taglineBottomDefault,

    signatureLeft: escapeHtml(poster.signatureLeft ?? ''),
    signatureRight: escapeHtml(poster.signatureRight ?? ''),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg = await loadConfig(args.config);
  const poster = {
    template: 'templates/poster.html',
    output: 'out/sprint-log.png',
    width: 2560,
    height: 1440,
    title: 'SPRINT LOG',
    topRightTag: '',
    taglineTop: '',
    taglineBottom: '',
    signatureLeft: '',
    signatureRight: '',
    ...(cfg.poster || {}),
  };
  if (args.output) poster.output = args.output;
  if (args.template) poster.template = args.template;
  if (args.title) poster.title = args.title;

  const data = await readInput(args);
  const templatePath = path.isAbsolute(poster.template)
    ? poster.template
    : path.join(REPO_ROOT, poster.template);
  const tpl = await fs.readFile(templatePath, 'utf8');
  const vars = buildVars(data, poster);
  const html = fillTemplate(tpl, vars);

  const tmpHtml = path.join(REPO_ROOT, 'tmp');
  await fs.mkdir(tmpHtml, { recursive: true });
  const htmlPath = path.join(tmpHtml, 'poster.html');
  await fs.writeFile(htmlPath, html, 'utf8');

  const outPath = path.isAbsolute(poster.output)
    ? poster.output
    : path.join(REPO_ROOT, poster.output);
  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const browser = await findBrowser();
  await exec(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-sandbox',
    `--window-size=${poster.width},${poster.height}`,
    `--screenshot=${outPath}`,
    `file://${htmlPath}`,
  ]);

  console.error(`rendered: ${outPath}`);
  process.stdout.write(JSON.stringify({ output: outPath }, null, 2) + '\n');
}

main().catch(err => {
  console.error('render.mjs failed:', err);
  process.exit(1);
});
