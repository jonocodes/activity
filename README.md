# activity

One static page with all your public GitHub activity: commits (including other people's repos), repos you created and forked, issues, pull requests, discussions, the projects you choose to feature, public orgs, and a per-project breakdown. Private repos are left out for now; showing them is a [planned feature](https://github.com/jonocodes/activity/issues/3).

GitHub spreads this across the profile graph, the repositories tab, search and per-repo views, each with its own time window. Discussions only show up in search, and the activity feed forgets after 30 days. This puts it all on one page that you host yourself.

**Live example:** https://jonocodes.github.io/activity/ (the author's page, rebuilt about hourly). Design and decisions: [docs/design.md](docs/design.md).

<img src="docs/img/page-desktop.png" alt="The live page on a desktop, in light mode: the headline, stats, license and language bars, the contribution heatmap, and the feed" width="68%"> <img src="docs/img/page-phone.png" alt="The same page on a phone, in dark mode" width="28%">

## How it works

- A GitHub Actions workflow in your fork runs about once an hour. It fetches your public activity from the GitHub API, renders one static HTML page, and deploys it to GitHub Pages. How it gets started every hour is less obvious than it should be; see [Hourly rebuilds](#hourly-rebuilds). Each run fetches everything again (a few minutes); keeping data between runs, for speed and for history GitHub forgets, [may come later](https://github.com/jonocodes/activity/issues/2).
- Visitors get a plain static page. Nothing in the browser calls GitHub. The main page holds the last 12 months; each older year is its own small page, loaded only when you open that year, so the first load stays small on a phone. It follows the visitor's light or dark system setting, and a button in the corner switches it.
- The token can only read public data, so nothing private can end up on the page or in the public Actions logs.
- Settings are Actions variables in your fork's settings, not files in the repo, and all of them are optional. You never edit code, so "Sync fork" keeps working.

## Setup for a fork

1. **Fork** this repo, then open your fork's **Actions** tab and enable workflows (forks start with them off).
2. **Token:** create a fine-grained token (GitHub → Settings → Developer settings → Fine-grained tokens) with repository access **Public repositories (read-only)**, no other permissions, and an expiry of a year or less. Add it to your fork as the `GH_PAT` secret (Settings → Secrets and variables → Actions → Secrets).
3. **Pages:** Settings → Pages → Source: **GitHub Actions**.
4. **Optional settings** as Actions variables (Settings → Secrets and variables → Actions → Variables), for example `ACTIVITY_TIMEZONE`. They're listed in [Settings](docs/design.md#settings) and [.env.example](.env.example); none are required.
5. **First run:** Actions → build → Run workflow. It takes about 6 minutes, then the page is at `https://<you>.github.io/<repo>/`.
6. **Hourly rebuilds:** run `just setup-hourly`, or do it by hand: Settings → Environments → New environment, name it `hourly`, tick **Wait timer** and set 60 minutes, save; then Actions → tick → Run workflow. Without this step the page still rebuilds, but only when GitHub's cron gets around to it (see below).

### Hourly rebuilds

`build.yml` has an hourly cron, but GitHub treats `schedule` as best effort, with no guarantee of any kind. Since about August 2026 it often runs hours late or not at all: this repo's hourly cron ran 15% of its slots, with gaps of up to 12 hours. Many others report the same, and GitHub hasn't responded. The details and sources are in [docs/research-schedule.md](docs/research-schedule.md).

So a second workflow does the hourly work. `tick.yml` waits an hour in the `hourly` environment, whose wait timer holds no runner and isn't billed, then starts `build.yml` and the next tick. It uses only the workflow's built-in token: no extra secret, no outside service. Every build checks the chain is alive and restarts it if not, so a failed tick only costs one cron run's delay. A tick refuses to run unless the environment's wait timer is at least 30 minutes, since without it the chain would loop. The cron stays, as a fallback and so its reliability can be measured: `just schedule-log` prints both how often the cron fired and the longest the page went without a successful build.

**Alternative: an outside scheduler.** If the chain ever stops working, a free hosted cron such as [cron-job.org](https://cron-job.org) can start the build instead. Create a fine-grained token with access to **only this repository** and the permission **Actions: Read and write**, nothing else. Then add a job that runs hourly at :23 and sends:
- `POST https://api.github.com/repos/<you>/<repo>/actions/workflows/build.yml/dispatches`
- headers `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`
- body `{"ref":"main"}`

That token can start, cancel and delete workflow runs in this repo, but can't read secrets or change code. Keep it at the scheduler only.

**When a run fails** it doesn't deploy, so the page keeps the last good version, and GitHub emails you. A run also refuses to deploy if the number of items fell by more than 10% since the live version; if that drop is real (you deleted repos, say), run the workflow by hand with **force** ticked. Renew the token before it expires; GitHub emails you a few days ahead.

## Methodology

How the page decides what to show. The reasons behind each rule are in the Decisions table of [docs/design.md](docs/design.md). All of these rules are built: collection in `src/github/`, display in `src/model.ts`.

**What's collected**
- Public activity only. The token can only read public data, and anything marked private is dropped on arrival anyway, in case a token can see more. The log reports how many items were dropped, never their names.
- Items: commits, pull requests, issues, issue and commit comments, discussions, discussion replies, reviews, and repos you created or forked. Your public org memberships and GitHub's daily contribution counts are collected too.
- Every timestamp is stored in UTC.

**Commits**
- Commits in your own repos, forks included, come from each repo's default branch. Commits in other people's repos come from GitHub's commit search, which only covers default branches.
- A fork is read only from the day you forked it; older commits belong to the upstream.
- Each commit is counted once. When the same commit is found in several repos, it's credited to the one that isn't a fork; if all are forks, to your own fork. A commit that exists only in your fork stays with your fork.

**Repos and forks**
- **Projects** shows your favorites (if set) and then your own repos. **Contributing to** shows other people's repos you've worked in.
- A fork you made to contribute upstream isn't listed on its own: your commits in it (and the odd pull request or issue opened inside it) are counted on the upstream's row in Contributing to, with a link to the fork.
- A fork you've **adopted**, meaning you've opened 3 or more pull requests or issues inside it, is your own project: it's listed under Projects as "fork of …" and keeps its own commits. Pull requests you send upstream still count on the upstream's row, so a fork can show in both places without anything counted twice. The fork's name isn't used to decide this, since upstream repos get renamed too.
- A fork whose upstream was deleted is listed under Projects, marked as such. Forks with no work of yours aren't listed, though "forked X" still appears in the feed.
- Projects and Contributing to are ordered by **Top**: every commit, pull request, issue and discussion counts, and its weight halves for each year of its age. So a repo ranks high when it has a lot of work and recent work. Visitors can switch a list to **Recent** (last active first) or **Most work** (all-time total).
- Favorites (`ACTIVITY_FAVORITES`) are shown in your order and aren't repeated in the list below them. A favorite that isn't a public repo GitHub knows about is left out; the run's log says how many, without names.

**Feed and dates**
- Which day an item falls on is decided by your time zone (`ACTIVITY_TIMEZONE`). Items of the same kind, in the same repo, on the same day become one expandable row: commits from 2, everything else from 3.
- Everything is stored in UTC. Days, groups, weeks and active days follow your time zone, because the page is built once for every visitor. The page never says "today" or "yesterday": dates are plain, items under a week old show their age ("5 h ago"), and hovering a date shows its exact time in the visitor's own time zone.
- The footer of every page says when its data was fetched ("Updated 24 min ago"), so a page left over from failing runs shows its age, and links the repo the page is built from (your fork).
- Issue and commit comments are collected but hidden unless `ACTIVITY_FEED_COMMENTS` is on.

**Profile and stats**
- The line under the title is just "N years of open source" and a link to your GitHub achievements. The years count whole years from your earliest dated work, which can be older than your GitHub account (imported history keeps its dates).
- "Active days" is how many days in the last 12 months had any contribution, on GitHub's own calendar. Like your GitHub profile, that calendar (and the heatmap and contribution count) may include work in private repos as bare counts, if your profile shows private contributions; no private details reach the page.

**When something goes wrong**
- A run fails, and doesn't deploy, on an API error that persists after retries, or a GraphQL error. GitHub's commit search sometimes times out and reports incomplete results: the search is retried, then split into smaller date ranges, and the run only fails if a single day stays incomplete. A deleted repo is simply skipped.
- A rate-limit wait of up to 90 seconds is waited out; a longer one fails the run.
- The live page stays as it was until a run succeeds. A run also refuses to deploy if the number of items fell by more than 10% (build step 5).

## Development

Needs Node 24 or later and [just](https://github.com/casey/just); bring them however you like (your own dev environment files, such as `.envrc` or `.flox/`, are gitignored). Then `npm install`, which adds the type-checker and, for `just screenshots` only, `playwright-core`.

Copy `.env.example` to `.env` and set `GH_PAT` and `ACTIVITY_USER` to run against the live API (the Justfile loads `.env`); tests run offline from fixtures. For `GH_PAT`, create a fine-grained token (GitHub → Settings → Developer settings → Fine-grained tokens) with repository access **Public repositories (read-only)**, no other permissions, and an **expiry of one year or less**: some organizations (NixOS, for one) refuse fine-grained tokens that live longer, even for public data, and a run then fails. Renew it before it expires; GitHub emails you a few days ahead, and an expired token makes every run fail.

- `just test` runs the offline tests (`node:test`, TypeScript run directly, no build step);
- `just typecheck` type-checks;
- `just collect` fetches your public data into `state.db` (a few minutes; mostly commit search, which allows 30 requests a minute). It prints counts only, never titles, and drops anything private;
- `just render` builds `dist/` from `state.db` in about a second, with no network; `just render --from-recording` builds it from the recorded fixture instead, so it needs no token;
- `just dev` serves `dist/` on http://localhost:8139 and re-renders whenever a file in `src/` changes (from `state.db`, else the recording). Add `--tailnet` to reach it from your phone over Tailscale;
- `just update-snapshots` accepts an intended change to the rendered page's snapshot;
- `just schedule-log` shows how often GitHub actually ran the hourly cron: each scheduled run, which slot it belongs to and how late it started, against the slots the cron asked for. Then every successful build, whatever started it, and the longest the page went without one. `--days N` narrows the window. Public data, no token needed;
- `just setup-hourly` creates the `hourly` environment and starts the hourly chain (see [Hourly rebuilds](#hourly-rebuilds)). Needs `gh`, logged in as the repo's admin;
- `just screenshots` retakes the two screenshots at the top of this README from your live page: a desktop in light mode and a phone in dark mode, into `docs/img/`. It needs a Chromium: set `CHROMIUM_PATH` to one (on NixOS, the nix store's `playwright-chromium`), or run `npx playwright-core install chromium`. `--url` points it at a custom domain;
- `just record-fixtures` does the same and saves every API exchange to `test/fixtures/recorded/github.json.gz`, which the tests replay. It refuses to save if any response holds private data, so use the public-only token.

**Status:** v1 (build steps 1–5) is built and live: the author's page is https://jonocodes.github.io/activity/, rebuilt about hourly. The collector is in `src/github/`, settings and the render model in `src/settings.ts` and `src/model.ts`, the renderer in `src/render/`, and the workflows in `.github/workflows/`.

## Docs

- [docs/design.md](docs/design.md): decisions, architecture, data sources, schema, settings, testing, build plan, open questions, and the deferred design for private repos.
- [docs/research.md](docs/research.md):
  - what GitHub shows natively;
  - API limits, with live measurements;
  - existing tools (github-readme-stats, lowlighter/metrics, archive-style projects) and why they fall short.
- [docs/research-state-store.md](docs/research-state-store.md): whether to keep the database between runs, with real numbers from the 30-day Events API, the storage options, and the pros and cons (leaning: not yet).
- [docs/research-actions-cache.md](docs/research-actions-cache.md): the GitHub Actions cache, considered and rejected as a store.
- [docs/research-schedule.md](docs/research-schedule.md): why GitHub's hourly cron rarely fires since 2026, what others do about it, and the options that need no server of your own.
- [Issues](https://github.com/jonocodes/activity/issues): future work (state store, private repos, more sources, and so on) and open questions, one issue each.
- Archived prototypes, kept as git tags:
  - [`archive/prototype-views`](https://github.com/jonocodes/activity/tree/archive/prototype-views): the first prototype, three variants of the page;
  - [`archive/prototype-v1`](https://github.com/jonocodes/activity/tree/archive/prototype-v1): the mockup of the v1 page on real data (`just prototype`), replaced by the real page.

## License

GPL-3.0. See [LICENSE](LICENSE).
