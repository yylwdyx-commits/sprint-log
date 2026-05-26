#!/usr/bin/env node
// run.mjs — convenience entrypoint: scan + estimate + render in one call.
//
// Usage:
//   node scripts/run.mjs --config sprintlog.config.json
//   node scripts/run.mjs --roots ~/code --since 2026-02-01 --until 2026-05-26 --output out/poster.png
//
// Falls back to defaults when no config is given.

import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const stdio = opts.stdio
      || (opts.stdinData != null ? ['pipe', 'inherit', 'inherit'] : 'inherit');
    const ch = spawn(cmd, args, { ...opts, stdio });
    ch.on('error', reject);
    ch.on('exit', code => code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)));
    if (opts.stdinData != null) {
      ch.stdin.end(opts.stdinData);
    }
  });
}

async function captureStdout(cmd, args) {
  return new Promise((resolve, reject) => {
    const ch = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    ch.stdout.setEncoding('utf8');
    ch.stdout.on('data', d => out += d);
    ch.on('error', reject);
    ch.on('exit', code => code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}`)));
  });
}

async function pipe(cmdA, argsA, cmdB, argsB) {
  return new Promise((resolve, reject) => {
    const a = spawn(cmdA, argsA, { stdio: ['ignore', 'pipe', 'inherit'] });
    const b = spawn(cmdB, argsB, { stdio: ['pipe', 'pipe', 'inherit'] });
    a.stdout.pipe(b.stdin);
    let out = '';
    b.stdout.setEncoding('utf8');
    b.stdout.on('data', d => out += d);
    let failed = false;
    const finish = () => { if (!failed) resolve(out); };
    a.on('error', e => { failed = true; reject(e); });
    b.on('error', e => { failed = true; reject(e); });
    let aDone = false, bDone = false;
    a.on('exit', code => { if (code !== 0) { failed = true; reject(new Error(`${cmdA} exited ${code}`)); } aDone = true; if (bDone) finish(); });
    b.on('exit', code => { if (code !== 0) { failed = true; reject(new Error(`${cmdB} exited ${code}`)); } bDone = true; if (aDone) finish(); });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const scanScript = path.join(__dirname, 'scan.mjs');
  const estimateScript = path.join(__dirname, 'estimate.mjs');
  const renderScript = path.join(__dirname, 'render.mjs');

  const passthrough = [];
  for (const k of ['config', 'roots', 'since', 'until']) {
    if (args[k]) { passthrough.push(`--${k}`, args[k]); }
  }
  const renderArgs = [];
  for (const k of ['config', 'output', 'template', 'title']) {
    if (args[k]) { renderArgs.push(`--${k}`, args[k]); }
  }

  // scan → estimate (capture)
  const estimateJson = await pipe('node', [scanScript, ...passthrough], 'node', [estimateScript, ...(args.config ? ['--config', args.config] : [])]);

  // also write the JSON to out/ for debugging
  const outDir = path.resolve(process.cwd(), 'out');
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, 'estimate.json'), estimateJson, 'utf8');

  // render
  await run('node', [renderScript, ...renderArgs], { stdinData: estimateJson });

  // also dump a brief text summary to stderr
  try {
    const data = JSON.parse(estimateJson);
    const s = data.summary;
    console.error('');
    console.error('  projects:           ' + s.projectCount);
    console.error('  production deploys: ' + s.productionDeploys);
    console.error('  lines shipped:      ' + s.totalLoc);
    console.error('  person-days band:   ' + s.personDays.low + ' – ' + s.personDays.high);
    if (s.perCodingDay) {
      console.error('  per coding day:     ' + s.perCodingDay.low + ' – ' + s.perCodingDay.high);
    }
    console.error('');
  } catch { /* ignore */ }
}

main().catch(err => {
  console.error('run.mjs failed:', err);
  process.exit(1);
});
