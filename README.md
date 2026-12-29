# Repo Watch

A static dashboard of my public GitHub repositories: last activity, CI state on the default branch, open Dependabot pull requests and security alert counts, with a verdict for each one (active, maintain, rebuild, dormant, archive).

Published with GitHub Pages at <https://techmefr.github.io/repo-watch/>.

## What is public

Only public repositories appear. Open security alerts are shown as counts per severity, never with package or advisory names. Dismissed (accepted) alerts are listed with their severity and advisory identifier so they can be followed; dismissal comments are never published, and alerts dismissed as inaccurate are ignored. Private repositories are never read into `site/data.json`.

## Refresh the data

The collector needs the GitHub CLI, authenticated as the repository owner (Dependabot alerts are only readable by maintainers).

```bash
node scripts/collect.mjs
git add site/data.json
git commit -m "chore: refresh data"
git push
```

Pushing `site/**` redeploys the page.

## Verdicts

| Verdict  | Rule                                                                  |
| -------- | --------------------------------------------------------------------- |
| active   | Recent commit, CI green or missing, no alert                          |
| maintain | CI red, security alerts, more than 3 pending Dependabot PRs, or a fix released for an accepted alert |
| watch    | Nothing else to do, but a dismissed alert has no fix yet              |
| rebuild  | No commit for 6 months and CI red or missing                          |
| dormant  | No commit for 6 months but CI green                                   |
| archive  | Already archived, or no commit for a year                             |

The computed verdict can be overridden per repository in `data/verdicts.json`:

```json
{ "charpente": { "verdict": "active", "note": "Rewrite planned in January" } }
```

## Run locally

```bash
node scripts/collect.mjs
python3 -m http.server 8000 --directory site
```
