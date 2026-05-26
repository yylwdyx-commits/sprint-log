#!/usr/bin/env node
// estimate.mjs — turn scan.mjs output into person-day estimates.
//
// Pipe usage:
//   node scan.mjs ... | node estimate.mjs --config sprintlog.config.json
//
// Formula (defaults; all knobs configurable in config.estimate):
//   loPersonDays = loc / locPerPersonDayLow   + (hasDeploy ? deployOverheadLowDays  : 0)
//   hiPersonDays = loc / locPerPersonDayHigh  + (hasDeploy ? deployOverheadHighDays : 0)
//
// Rationale (see README):
//   - "LOC per person-day" for full-stack outsourcing benchmarks at 120–300 in published
//     studies, including QA/comms overhead. We use that range as bounds, not a point estimate.
//   - Deploy overhead captures domain/SSL/CI/monitoring work that LOC undercounts.
//   - The output is a *band*, never a single number.

import { promises as fs } from 'node:fs';
import process from 'node:process';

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

async function readStdinJson() {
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

function estimateOne(p, e) {
  const lo = (p.loc / e.locPerPersonDayLow)  + (p.hasDeploy ? e.deployOverheadLowDays  : 0);
  const hi = (p.loc / e.locPerPersonDayHigh) + (p.hasDeploy ? e.deployOverheadHighDays : 0);
  return {
    ...p,
    personDays: {
      low:  Math.round(lo * 10) / 10,
      high: Math.round(hi * 10) / 10,
    },
  };
}

function businessDaysBetween(sinceIso, untilIso) {
  if (!sinceIso || !untilIso) return null;
  const start = new Date(sinceIso);
  const end = new Date(untilIso);
  const ms = end - start;
  if (ms <= 0) return 0;
  return Math.round(ms / 86400000) + 1;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg = await loadConfig(args.config);
  const e = {
    locPerPersonDayHigh: 120,
    locPerPersonDayLow:  300,
    deployOverheadHighDays: 12,
    deployOverheadLowDays:  4,
    industryRateLowRMB:  2000,
    industryRateHighRMB: 3500,
    ...(cfg.estimate || {}),
  };

  const codingDayRatio = cfg.codingDayRatio ?? 0.6;

  const data = await readStdinJson();
  const projects = data.projects.map(p => estimateOne(p, e));

  const totalLoc = projects.reduce((s, p) => s + p.loc, 0);
  const totalLow = projects.reduce((s, p) => s + p.personDays.low, 0);
  const totalHigh = projects.reduce((s, p) => s + p.personDays.high, 0);
  const deployCount = projects.filter(p => p.hasDeploy).length;

  const calendarDays = businessDaysBetween(data.window.since, data.window.until);
  const codingDays = calendarDays ? Math.round(calendarDays * codingDayRatio) : null;

  const summary = {
    projectCount: projects.length,
    productionDeploys: deployCount,
    totalLoc,
    personDays: {
      low:  Math.round(totalLow * 10) / 10,
      high: Math.round(totalHigh * 10) / 10,
    },
    calendarDays,
    codingDays,
    perCodingDay: codingDays && codingDays > 0
      ? {
          low:  Math.round((totalLow  / codingDays) * 10) / 10,
          high: Math.round((totalHigh / codingDays) * 10) / 10,
        }
      : null,
    outsourcingEquivalentRMB: {
      low:  Math.round(totalLow  * e.industryRateLowRMB),
      high: Math.round(totalHigh * e.industryRateHighRMB),
    },
    formula: {
      locPerPersonDayLow:  e.locPerPersonDayLow,
      locPerPersonDayHigh: e.locPerPersonDayHigh,
      deployOverheadLowDays:  e.deployOverheadLowDays,
      deployOverheadHighDays: e.deployOverheadHighDays,
      codingDayRatio,
    },
  };

  process.stdout.write(JSON.stringify({ ...data, projects, summary }, null, 2) + '\n');
}

main().catch(err => {
  console.error('estimate.mjs failed:', err);
  process.exit(1);
});
