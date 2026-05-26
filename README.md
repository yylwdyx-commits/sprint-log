# sprint-log

> Quantify a developer's output across a time window. Render a poster you can share.

`sprint-log` walks your project directories, counts what got shipped, and prints a person-day estimate calibrated against industry outsourcing rates. It produces a JSON report and a poster image suitable for a portfolio, a slide, or a desktop wallpaper.

It works standalone, and also installs as a [Claude Code](https://docs.anthropic.com/claude/docs/claude-code) skill so you can ask in natural language.

![sample poster](examples/sample.png)

## Install

```bash
git clone https://github.com/<your-org>/sprint-log.git
cd sprint-log
cp sprintlog.config.example.json sprintlog.config.json
# edit sprintlog.config.json: roots, time window, optional tagline overrides
```

To enable as a Claude Code skill, symlink (or copy) into your skills directory:

```bash
ln -s "$PWD" ~/.claude/skills/sprint-log
```

Then in Claude Code: *"Run sprint-log on my projects from Feb to May."*

## Usage

One-shot:

```bash
node scripts/run.mjs --config sprintlog.config.json
```

Ad-hoc, no config file:

```bash
node scripts/run.mjs --roots ~/code,~/work --since 2026-02-01 --until 2026-05-26
```

Pipeline (compose with other tools):

```bash
node scripts/scan.mjs     --config sprintlog.config.json \
  | node scripts/estimate.mjs --config sprintlog.config.json \
  | node scripts/render.mjs   --config sprintlog.config.json
```

Outputs land in `out/`:
- `out/estimate.json` — raw scan + per-project breakdown + summary
- `out/sprint-log.png` — the poster

## What the numbers mean

For each project that has code in your window, `sprint-log` records:

| Field | Source |
|---|---|
| `firstActivity` / `lastActivity` | `git log` if available, file mtimes otherwise |
| `loc` | Newline count across files with configured extensions |
| `hasDeploy` | True if any of: `Dockerfile`, `deploy.sh`, `deploy.mjs`, `.github/workflows`, `vercel.json`, `netlify.toml`, `ecosystem.config.*`, `fly.toml`, `render.yaml`, `app.yaml`, or `package.json` has a `deploy*` script |

It then estimates person-days as a band:

```
loPersonDays = loc / locPerPersonDayLow   + (hasDeploy ? deployOverheadLowDays  : 0)
hiPersonDays = loc / locPerPersonDayHigh  + (hasDeploy ? deployOverheadHighDays : 0)
```

Defaults (configurable in `sprintlog.config.json`):

| Knob | Default | Why |
|---|---:|---|
| `locPerPersonDayLow` | 300 | Strong solo IC pace, AI-assisted, terse codebase |
| `locPerPersonDayHigh` | 120 | Full-stack outsourcing team with QA + comms overhead |
| `deployOverheadLowDays` | 4 | Domain + SSL + basic CI |
| `deployOverheadHighDays` | 12 | Above, plus monitoring + on-call handoff |
| `codingDayRatio` | 0.6 | Fraction of calendar days that are real coding days |
| `industryRateLowRMB` | 2000 | Lower bound of full-stack outsourcing day rate |
| `industryRateHighRMB` | 3500 | Upper bound |

The rate range comes from publicly cited China Software Industry Association data for full-stack outsourcing. Substitute your local market's bands by editing the config.

## Customizing the poster

The poster template is plain HTML with `{{var}}` placeholders. Override any of these in `config.poster`:

| Placeholder | Default |
|---|---|
| `title` | `SPRINT LOG` |
| `topRightTag` | `solo` |
| `taglineTop` | auto-generated from data |
| `taglineBottom` | auto-generated from data |
| `signatureLeft` | empty |
| `signatureRight` | empty |
| `width`, `height` | 2560, 1440 |

If you want a completely different design, replace `templates/poster.html` with your own — any `{{var}}` matching the names above will be substituted.

## Caveats

- LOC is a noisy proxy. A 200-line cron job that runs production traffic is worth more than 2,000 lines of scaffolding.
- The `hasDeploy` heuristic counts the presence of deploy artifacts, not whether the project is actually live.
- The estimate is a band, not a quote. Read it as "this is the right order of magnitude" — never as a billing baseline.
- This tool does not attempt quality assessment. It cannot tell you whether what you shipped was good.

## Requirements

- Node.js ≥ 18
- Chrome, Chromium, Edge, or Brave installed (auto-detected on macOS and Linux). Override with `CHROME_PATH` env var if needed.

## License

MIT — see [LICENSE](LICENSE).
