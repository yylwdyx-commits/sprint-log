---
name: sprint-log
description: Measure a developer's actual output across a time window by scanning local project directories for LOC, deploy signals, and activity, then estimate outsourcing-equivalent person-days and render a shareable poster. Use when the user wants to quantify their productivity, compare solo output to outsourcing rates, generate a portfolio/brag image, or audit a sprint after the fact.
---

# sprint-log

A Claude Code skill that quantifies a developer's output over a chosen time window and renders a poster summarizing it.

## When to invoke

- "How productive was I this quarter?"
- "Estimate my output as person-days."
- "What would this cost outsourced?"
- "Make me a sprint-log poster from my projects in `~/code`."

## How it works

1. **Scan** — walk one or more root directories, treat each immediate subdir as a project, count lines of source (configurable extensions), record activity window via `git log` (preferred) or file mtimes, detect deploy signals (Dockerfile, deploy scripts, CI configs, vercel/netlify/fly/render, pm2 ecosystem, `package.json#scripts.deploy`).
2. **Estimate** — apply a configurable formula:
   - `loPersonDays = loc / 300 + (hasDeploy ? 4 : 0)`
   - `hiPersonDays = loc / 120 + (hasDeploy ? 12 : 0)`
   - Sum across projects. Divide by `calendarDays × codingDayRatio` to get per-coding-day output.
3. **Render** — fill a parameterized HTML template, screenshot it at the configured resolution via headless Chrome/Chromium.

The formula bands are documented in `README.md`. The poster template is fully customizable; all vibey copy is config-driven, not hardcoded.

## Running it

From the skill directory:

```bash
node scripts/run.mjs --config sprintlog.config.json
# or
node scripts/run.mjs --roots ~/code --since 2026-02-01 --until 2026-05-26 --output out/poster.png
```

Or step by step:

```bash
node scripts/scan.mjs --config sprintlog.config.json \
  | node scripts/estimate.mjs --config sprintlog.config.json \
  | node scripts/render.mjs --config sprintlog.config.json
```

## Output

- `out/estimate.json` — raw data + summary
- `out/sprint-log.png` — poster (default 2560×1440)

## What this skill does NOT do

- Pretend any single number is "the truth." Output is always a band.
- Read closed repos or private cloud data.
- Make claims about quality — only counts lines, deploys, and elapsed days.

## Caveats

LOC is a coarse proxy. The estimate is calibrated against published outsourcing rate bands (China Software Industry Association: ¥2,000–3,500 per full-stack person-day), not against any single developer's actual delivery. Treat the output as an order-of-magnitude conversation starter, not a billing baseline.
