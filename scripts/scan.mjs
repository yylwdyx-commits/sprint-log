#!/usr/bin/env node
// scan.mjs — walk one or more roots, collect per-project metrics.
//
// Usage:
//   node scan.mjs --config sprintlog.config.json
//   node scan.mjs --roots ~/code/proj-a,~/code/proj-b --since 2026-02-01 --until 2026-05-26
//
// Output: JSON to stdout. Each project entry contains:
//   { name, root, firstActivity, lastActivity, daysActive, files, loc, hasDeploy, deploySignalsFound }
//
// "Project" detection: each immediate subdirectory of a root is treated as a project;
// if a root itself contains source files (no obvious "monorepo" structure), it is treated
// as a single project. Symlinks and hidden directories at the top level are skipped.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import process from 'node:process';

const exec = promisify(execFile);

const DEFAULT_EXCLUDE = new Set([
  'node_modules', '.next', 'dist', 'build', '.git',
  'vendor', '.venv', 'venv', '__pycache__', 'target',
  '.turbo', '.cache', 'coverage', 'out',
]);

const DEFAULT_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.java', '.kt', '.swift',
  '.rb', '.php', '.css', '.scss', '.html', '.sql', '.sh',
]);

const DEFAULT_DEPLOY_SIGNALS = [
  'Dockerfile', 'deploy.sh', 'deploy.mjs',
  '.github/workflows', 'vercel.json', 'netlify.toml',
  'ecosystem.config.js', 'ecosystem.config.cjs',
  'fly.toml', 'render.yaml', 'app.yaml',
];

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

async function loadConfig(configPath) {
  if (!configPath) return {};
  const raw = await fs.readFile(configPath, 'utf8');
  return JSON.parse(raw);
}

function resolveOpts(args, cfg) {
  const scan = cfg.scan || {};
  return {
    roots: (args.roots ? String(args.roots).split(',') : cfg.roots || ['.']).map(p =>
      path.resolve(p.replace(/^~/, process.env.HOME || ''))
    ),
    since: args.since || cfg.since || null,
    until: args.until || cfg.until || null,
    excludeDirs: new Set(scan.excludeDirs || [...DEFAULT_EXCLUDE]),
    extensions: new Set(scan.extensions || [...DEFAULT_EXTS]),
    deploySignals: scan.deploySignals || DEFAULT_DEPLOY_SIGNALS,
  };
}

function inWindow(date, since, until) {
  if (since && date < since) return false;
  if (until && date > until) return false;
  return true;
}

async function* walk(dir, excludeDirs, depth = 0) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.git')) continue;
    if (excludeDirs.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      yield* walk(full, excludeDirs, depth + 1);
    } else if (e.isFile()) {
      yield full;
    }
  }
}

async function countLines(filePath) {
  try {
    const data = await fs.readFile(filePath, 'utf8');
    let n = 0;
    for (let i = 0; i < data.length; i++) if (data.charCodeAt(i) === 10) n++;
    if (data.length && data.charCodeAt(data.length - 1) !== 10) n++;
    return n;
  } catch {
    return 0;
  }
}

async function detectDeploy(root, signals) {
  const found = [];
  for (const sig of signals) {
    try {
      const st = await fs.stat(path.join(root, sig));
      if (st) found.push(sig);
    } catch { /* ignore */ }
  }
  try {
    const pkgRaw = await fs.readFile(path.join(root, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw);
    if (pkg.scripts && Object.keys(pkg.scripts).some(s => /^deploy/i.test(s))) {
      found.push('package.json#scripts.deploy');
    }
  } catch { /* ignore */ }
  return found;
}

async function gitWindow(root, since, until) {
  try {
    const args = ['-C', root, 'log', '--pretty=%cI', '-n', '1', '--reverse'];
    if (since) args.push(`--since=${since}`);
    if (until) args.push(`--until=${until}`);
    const { stdout: first } = await exec('git', args);
    const lastArgs = ['-C', root, 'log', '--pretty=%cI', '-n', '1'];
    if (since) lastArgs.push(`--since=${since}`);
    if (until) lastArgs.push(`--until=${until}`);
    const { stdout: last } = await exec('git', lastArgs);
    return {
      first: first.trim() || null,
      last: last.trim() || null,
    };
  } catch {
    return { first: null, last: null };
  }
}

function parseSince(s) {
  if (!s) return null;
  // bare YYYY-MM-DD → start-of-day local time
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s + 'T00:00:00').getTime();
  return new Date(s).getTime();
}
function parseUntil(s) {
  if (!s) return null;
  // bare YYYY-MM-DD → end-of-day local time (inclusive)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s + 'T23:59:59.999').getTime();
  return new Date(s).getTime();
}

async function scanProject(root, opts) {
  const sinceMs = parseSince(opts.since);
  const untilMs = parseUntil(opts.until);

  let files = 0, loc = 0;
  let firstMs = null, lastMs = null;

  for await (const f of walk(root, opts.excludeDirs)) {
    const ext = path.extname(f);
    if (!opts.extensions.has(ext)) continue;
    let st;
    try { st = await fs.stat(f); } catch { continue; }
    const m = st.mtime.getTime();
    if (sinceMs && m < sinceMs) continue;
    if (untilMs && m > untilMs) continue;
    files++;
    loc += await countLines(f);
    if (firstMs === null || m < firstMs) firstMs = m;
    if (lastMs === null || m > lastMs) lastMs = m;
  }

  const git = await gitWindow(root, opts.since, opts.until);
  const deploySignalsFound = await detectDeploy(root, opts.deploySignals);

  const firstActivity = git.first || (firstMs ? new Date(firstMs).toISOString() : null);
  const lastActivity  = git.last  || (lastMs  ? new Date(lastMs).toISOString()  : null);

  let daysActive = null;
  if (firstActivity && lastActivity) {
    daysActive = Math.max(
      1,
      Math.round((new Date(lastActivity) - new Date(firstActivity)) / 86400000) + 1
    );
  }

  return {
    name: path.basename(root),
    root,
    firstActivity,
    lastActivity,
    daysActive,
    files,
    loc,
    hasDeploy: deploySignalsFound.length > 0,
    deploySignalsFound,
  };
}

async function looksLikeProject(dir, opts) {
  // A directory "looks like a project" if it contains any source file (depth-limited).
  let depth = 0;
  async function probe(d, lvl) {
    if (lvl > 2) return false;
    let entries;
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return false; }
    for (const e of entries) {
      if (e.name.startsWith('.') || opts.excludeDirs.has(e.name)) continue;
      const full = path.join(d, e.name);
      if (e.isFile()) {
        if (opts.extensions.has(path.extname(e.name))) return true;
      } else if (e.isDirectory()) {
        if (await probe(full, lvl + 1)) return true;
      }
    }
    return false;
  }
  return probe(dir, depth);
}

async function discoverProjects(roots, opts) {
  const projects = [];
  for (const root of roots) {
    let st;
    try { st = await fs.stat(root); } catch { continue; }
    if (!st.isDirectory()) continue;

    // Treat each immediate subdir as a project candidate; if root itself has code, also include it as one project.
    const entries = await fs.readdir(root, { withFileTypes: true });
    const subdirs = entries.filter(e => e.isDirectory() && !e.name.startsWith('.') && !opts.excludeDirs.has(e.name));
    let anySub = false;
    for (const e of subdirs) {
      const full = path.join(root, e.name);
      if (await looksLikeProject(full, opts)) {
        projects.push(full);
        anySub = true;
      }
    }
    if (!anySub) {
      if (await looksLikeProject(root, opts)) projects.push(root);
    }
  }
  return projects;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg = await loadConfig(args.config);
  const opts = resolveOpts(args, cfg);

  const projects = await discoverProjects(opts.roots, opts);
  const results = [];
  for (const p of projects) {
    const r = await scanProject(p, opts);
    if (r.files > 0) results.push(r);
  }

  const out = {
    window: { since: opts.since, until: opts.until },
    rootsScanned: opts.roots,
    projects: results.sort((a, b) => b.loc - a.loc),
  };
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}

main().catch(err => {
  console.error('scan.mjs failed:', err);
  process.exit(1);
});
