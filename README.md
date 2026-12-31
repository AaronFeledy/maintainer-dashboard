# Lando Maintainer Dashboard

A dashboard for [Lando](https://github.com/lando) maintainers to monitor repository health, surface unengaged issues and PRs, and triage across the Lando GitHub organization. Today prioritizes first replies and recommended actions; Fleet retains the original sortable overview and per-repository drilldowns.

## Tech Stack

- **Framework:** [SolidJS](https://www.solidjs.com/)
- **Routing:** [TanStack Solid Router](https://tanstack.com/router)
- **Data fetching:** [TanStack Solid Query](https://tanstack.com/query)
- **Tables:** [TanStack Solid Table](https://tanstack.com/table)
- **Styling:** [Tailwind CSS v4](https://tailwindcss.com/) with GitHub-style theming (light + dark mode)
- **Build tool:** [Vite](https://vite.dev/)
- **Runtime / package manager:** [Bun](https://bun.sh/)
- **Linting / formatting:** [Biome](https://biomejs.dev/)
- **Testing:** [Vitest](https://vitest.dev/)
- **Hosting:** [Netlify](https://www.netlify.com/) (static deploy)

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) and Node 24+ (the live service and history tests use built-in SQLite).
- For a fresh GitHub sync: Python 3.11+ and an authenticated GitHub CLI (`gh auth status`). No additional Python packages. Static browsing does not require authentication.

### Setup

```bash
bun install --frozen-lockfile
bun run workbench
```

Open [http://localhost:4178](http://localhost:4178) for the live app. It serves the production build on loopback only. Rebuild after UI changes. Use `bun run dev` at [http://localhost:3000](http://localhost:3000) for Vite hot reload against the checked-in static snapshot. The Netlify build requires no live API or browser-side credentials.

## Available Scripts

| Script | Command | Description |
|--------|---------|-------------|
| `workbench` | `bun run workbench` | Build and start live mode on port 4178 |
| `snapshot` | `bun run snapshot` | Fetch public data and update `public/data/workbench.json` |
| `export` | `bun run export` | Save the local snapshot and app as `lando-workbench.html` |
| `dev` | `bun run dev` | Start Vite dev server on port 3000 |
| `build` | `bun run build` | Production build to `dist/` |
| `preview` | `bun run preview` | Preview the production build locally |
| `check` | `bun run check` | Run Biome lint + format checks |
| `test` | `bun run test` | Run Vitest tests |
| `lint` | `bun run lint` | Run Biome linter only |
| `format` | `bun run format` | Run Biome formatter only |

**Quality gate:** `bun run build && bun run check`. Also run `bunx tsc --noEmit`, `bun run test` and `python3 -B -m unittest discover -s scripts/workbench`.

## Using the dashboard

- **Today** shows new community issues and PRs awaiting a first maintainer comment or review in the previous seven days, including drafts and failing PRs. Bots, maintainer authors and unknown histories are not counted. Critical regressions come before first replies, then pins and score. Click a score to inspect the evidence. Manage profiles, private notes, waiting, snoozes and acknowledgements locally. The original `lando.attention.v1.` browser preferences work on the same origin. They are not exported.
- **Fleet** (`/fleet`) keeps URL-backed search, language, red flag and unengaged filters, sortable repository columns, health and default scores. `/repo/php`, `/repo/php/issues` and `/repo/php/prs` are example detail routes. The older `/?search=php` link also opens the overview. **Unengaged** (`/urgent`) is the older backlog, separate from the first-reply window.
- **PRs**, **Issues** and **Releases** provide searchable organization-wide views. **Campaigns** groups cross-repository changes by shared package target, action update, matching title or release failure. These are investigation leads, not proof of a common cause. npm checks distinguish a published version from an unsuccessful workflow.
- **History** compares observations, not every GitHub event. Queue exits need not be merges or closures. The same default scoring rules are used at both ends. In live mode up to 1,000 observations or 90 days are kept in `tmp/workbench/history.sqlite`; no browser-local notes are stored there. Static generation retains up to 90 trend points and compares to the previous feed. Only successful, complete snapshots enter history.

## Data pipeline

`src/workbench/attention.js` is shared by the UI and history calculations. Default weights are 35 release / 25 PR / 25 issue / 15 health. Profiles reduce release noise for legacy projects and sites. Unreleased commits require a stable tag and verified release branch. Commit subjects estimate maintenance and fix types. Missing evidence is not a successful check. The coverage panel describes collection limits.

**Live:** `scripts/workbench/server.mjs` serves `dist/`, returns cached data immediately, and streams fresh activity, backlog, release and publication phases on demand. The cache is valid for 15 minutes, with a 30-second refresh cooldown. Clients share an in-flight collector. Only final validated data replaces `tmp/workbench/data.json`. A connection failure preserves the last good snapshot. Browser-local editors can defer updates. Export downloads a single HTML file with public data and hash navigation; it never refreshes.

**Static:** `.github/workflows/fetch-data.yml` runs every two hours or manually. GitHub CLI uses the workflow token to read public, non-archived Lando repositories. `scripts/workbench/snapshot.mjs` creates the portable JSON feed from the same Python collector used locally. The workflow commits public data only. Reloading a static site reads that published feed, not the live GitHub API. No SQLite file or credentials are deployed.

**Compatibility:** `src/workbench/project.ts` derives the original table, urgent list and detail schemas from this single snapshot. The prior `scripts/fetch-github-data.ts`, registry and per-repository JSON files remain for legacy use and static fallback; they are not the primary feed. Running the legacy script alone does not refresh Today.

## Deployment

The dashboard is deployed as a static site on Netlify. Configuration is in `netlify.toml`:

- **Build command:** `bun run build`
- **Publish directory:** `dist`
- **SPA routing:** all paths redirect to `/index.html` with status 200

## Configuration

Fleet thresholds are defined in `src/config/thresholds.ts`; personal scoring weights are adjustable on Today:

| Setting | Default | Description |
|---------|---------|-------------|
| `issueRedFlag` | 20 | Open issues count that triggers a red flag |
| `prRedFlag` | 5 | Open PRs count that triggers a red flag |
| `staleReleaseDays` | 180 | Days since last release to show a warning |
| `commitRedFlag` | 50 | Commits since release that triggers a red flag |
| `unengagedDays` | 3 | Days without engagement before an item is flagged |

## License

See the [Lando](https://github.com/lando) organization for license information.
