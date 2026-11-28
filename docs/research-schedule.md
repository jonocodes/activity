# Research: getting reliable hourly runs when GitHub's `schedule` trigger doesn't fire

> Researched 2026-11-28 against GitHub Docs, the GitHub Terms, githubstatus.com, GitHub staff replies in `github.com/orgs/community` discussions, the docs and pricing pages of each hosted service, and the source of comparable projects. Run counts marked **measured** come from the public Actions API (`gh api …/actions/runs?event=schedule`), read on 2026-11-28 around 18:10 UTC. User reports in community threads are labeled as such. Anything not confirmed in a primary source is marked **unverified**.

The question: `build.yml` has `cron: '23 * * * *'` but got only 3 scheduled runs in its first 25 hours (00:06, 08:03 and 16:58 UTC on 2026-11-28). Two new probe workflows on a 15-minute cron got none in 90 minutes. `workflow_dispatch` runs start within seconds. How do people get dependable periodic runs without running their own server?

## TL;DR

- **GitHub promises nothing about timing.** The docs say only that `schedule` "can be delayed during periods of high loads", that the start of every hour is a high-load time, and that "some queued jobs may be dropped" ([events reference](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)). The only documented numbers are the 5-minute minimum interval and the 60-day inactivity rule. No priority, quota, plan difference or new-workflow rule is documented. Anything you read about those is folklore.
- **What we see is not the documented "high load" behavior; it's a known 2026 problem.** Since about 2026-08-26, more than 20 community threads report scheduled runs arriving 2 to 10 hours late, or not at all, while `workflow_dispatch` on the same workflow starts in seconds ([#206019](https://github.com/orgs/community/discussions/206019), [#207346](https://github.com/orgs/community/discussions/207346), [#214219](https://github.com/orgs/community/discussions/214219) and more, section 2). No GitHub staff member has replied in any of those threads, and githubstatus.com has no incident for it. The last staff statement was in January 2026, about a different, fixed bug.
- **It hits some workflows and not others.** **Measured:** Simon Willison's long-running hourly scraper got every slot in the last 42 hours, 4 to 24 minutes late. Ours, Upptime's, and several others got one run every 6 to 10 hours, whatever the cron says (section 2). Changing the minute, re-enabling, renaming or pushing did not help anyone who reported trying it in 2026.
- **The standard fix is an outside scheduler calling `workflow_dispatch`.** GitHub's API starts those runs at once. It needs a fine-grained token with **Actions: write** on the one repo. The cheapest no-code host is **cron-job.org** (free, POST with headers and body, run history, failure emails) ([FAQ](https://cron-job.org/en/faq/)). Cloudflare Workers cron, Upstash QStash, Deno Deploy and Google Cloud Scheduler also work, with more setup (section 3).
- **A GitHub-only option exists, with no secret and no outside account:** a small workflow that dispatches `build.yml` and then itself, delayed by an **environment wait timer**. The wait doesn't use a runner and "will not count towards your billable time" ([environments reference](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#wait-timer)). `GITHUB_TOKEN` is allowed to do this: "`workflow_dispatch` and `repository_dispatch` events always create workflow runs" ([GITHUB_TOKEN docs](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs)). Nobody I found has published measurements of this pattern, so it needs a prototype (section 3.2).
- **Recommendation:** keep the `schedule` trigger as a fallback and as the thing we measure. Prototype the wait-timer chain for a day; if it holds, make it the default because forks need no secret and no outside account. Otherwise, or in addition, document cron-job.org as the supported external trigger. Measure both with one `just` recipe over the Actions API, which costs nothing (sections 5 and 6).

## 1. What GitHub documents

### The `schedule` event

From the events reference ([schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)), verbatim:

> The `schedule` event can be delayed during periods of high loads of GitHub Actions workflow runs. High load times include the start of every hour. If the load is sufficiently high enough, some queued jobs may be dropped. To decrease the chance of delay, schedule your workflow to run at a different time of the hour.

Other documented rules on the same page and in the workflow syntax:

- "The shortest interval you can run scheduled workflows is once every 5 minutes" ([workflow syntax, `on.schedule`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onschedule)).
- "Scheduled workflows will only run on the default branch" and "run on the latest commit on the default branch".
- "In a public repository, scheduled workflows are automatically disabled when no repository activity has occurred in 60 days." Forks start with scheduled workflows disabled ([disable and enable workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)).
- The actor: if a user with write access commits a change to the `cron` schedule, "the workflow will be reactivated, and that user will become the `actor`". "Notifications for scheduled workflows are sent to the user who last modified the cron syntax in the workflow file."
- For Enterprise Managed Users only, a schedule won't run if its last actor has been deprovisioned.
- A schedule can now carry an IANA `timezone` key next to `cron` ([workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onschedule)). Default is UTC. It has no bearing on reliability.

### What is not documented

I found no documented priority, quota or threshold of any kind: nothing per repo, per account, per plan, for new workflows, for the number of scheduled workflows, or for frequency. The docs say nothing about delays beyond the paragraph above. There's no SLA and no API that shows whether a schedule is registered or which slot a run belongs to: `github.event.schedule` holds only the cron string that fired ([events reference](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)). A dropped slot leaves no run, no log and no notification.

Claims like "new or inactive repos are deprioritized" or "free accounts get lower priority" are repeated in community answers, but nobody cites a source. One user asked for the documentation behind them and got none ([#185355](https://github.com/orgs/community/discussions/185355)). Treat them as folklore.

### GitHub staff statements

- **January 2026, staff-confirmed bug, fixed.** Ryan Troost (`SrRyan`, GitHub site admin, "Software Engineer @actions") answered on 2026-01-26: "We identified a related change from last week that was rolled back today. Any commit pushed to the default branch will resync the impacted scheduled workflows." He added: "Schedules that run during periods of high load (e.g., midnight UTC) may be delayed or, if load is sufficiently high, potentially dropped" ([#185355](https://github.com/orgs/community/discussions/185355), same text in [#185024](https://github.com/orgs/community/discussions/185024)). Tingluo Huang (`TingluoHuang`, GitHub) said in [#185024](https://github.com/orgs/community/discussions/185024): "There was a recently enabled feature flag on the server side that causes this issue for newly created schedule workflow. The feature flag has been disabled, push any new change … should fix those broken schedule workflows." In February, SrRyan did a "manual sync" for one user's repo.
- **August to November 2026: silence.** I read 25 discussions about missing or late scheduled runs from this period (listed in Sources) and checked every commenter's profile for GitHub staff. None had replied by 2026-11-28. Every thread gets the automatic "Your Product Feedback Has Been Submitted" reply. Users on the Free plan report that GitHub Support closes their tickets and points them to the community forum ([#206019](https://github.com/orgs/community/discussions/206019), [#207370](https://github.com/orgs/community/discussions/207370)).
- **The often-quoted 2020 "3 to 10 minutes" line** comes from `BrightRan` in the old community forum: "Generally the delay time is about 3 to 10 minutes. Sometimes it may be more time, even dozens of minutes or more than one hour. However, if the delay time is too long, the scheduled workflow may be not triggered at that day" ([#27130](https://github.com/orgs/community/discussions/27130)). Upptime's 2021 post repeats it as the official line ([post](https://upptime.js.org/blog/2021/01/22/github-actions-schedule-not-working/)), but his GitHub profile is not marked as GitHub staff. Treat it as historical.
- **Status page.** The incident feed for the last weeks has no incident about scheduled workflows. The Actions incidents it does list are short (minutes to an hour) and about delayed or failed runs in general ([githubstatus history](https://www.githubstatus.com/history)). The 2026-11-11 incident is worth knowing: "Nearly all GitHub Actions runs triggered between 20:18 and 20:55 UTC were delayed or failed" ([incident](https://www.githubstatus.com/incidents/dvy0t3mvh1lg)). No trigger is immune to that.

## 2. How bad it is, and what makes it better or worse

### Is "about 90% missing" commonly reported?

**In 2025, no.** I found no wave of reports like today's. The 2025 Actions incidents I came across were short platform-wide delays of minutes to an hour (**unverified** in detail; I didn't go through the 2025 status history).

**Since 2026-08-26, yes.** User reports, all with `workflow_dispatch` working normally:

| Report | Cron | What happened |
|---|---|---|
| [#206019](https://github.com/orgs/community/discussions/206019) (public, opened 2026-08-27) | daily `30 21`, `30 8` | Was 15–41 min late every day until 08-26, then 3.5 h, 10.7 h late, then no run at all. 12 replies with the same date, some on off-peak minutes (`:15`, `:23`, `:38`, `:47`) |
| [#207346](https://github.com/orgs/community/discussions/207346) (private) | `0 7,12,16 * * *` | 88 days of 3/3 runs, then 0–2 a day, 4–5 h late. Rename, disable/enable and pushes didn't help |
| [#207370](https://github.com/orgs/community/discussions/207370) (private, Free) | several daily | Median delay up to 4 h 32 min; `workflow_dispatch` started in the same minute in 209 of 209 runs |
| [#207346, comment](https://github.com/orgs/community/discussions/207346) (Oct) | `17 * * * *` | 3 runs in 24 h; a new `*/5` workflow and a brand-new repo got none in 25 min |
| [#207346, comment](https://github.com/orgs/community/discussions/207346) (Sep) | old weekly + new `*/10` | Old registration still runs, 4.5–5.5 h late. New workflows in three repos got 0 runs |
| [#211258](https://github.com/orgs/community/discussions/211258) (private, Free) | `17 * * * *` | 5, 5 and 7 runs a day out of 24 |
| [#212402](https://github.com/orgs/community/discussions/212402) (public) | every 10 min | A replier counted 15 runs in 77 h, about 97% missing |
| [#206019, comment](https://github.com/orgs/community/discussions/206019) (public, Nov) | `7,37 * * * *` | 1 run in 50+ slots; Support ticket auto-closed on the Free plan |
| [#214219](https://github.com/orgs/community/discussions/214219) (public, 2026-11-28) | `8,38 * * * *` and daily | Daily jobs about 9–10 h late, growing from about 4 h in October; the half-hourly one ran 2–3 times a day |
| **Us**, `jonocodes/activity` (public, repo made 2026-11-25) | `23 * * * *` | 3 runs in 25 h (88% missing), 7 h 57 min and 8 h 55 min apart |

### Measured: who is affected

Read from the public Actions API on 2026-11-28. "Expected" counts slots in the window.

| Repo, workflow | Cron | Scheduled runs | Notes |
|---|---|---|---|
| `simonw/scrape-hacker-news-by-domain`, `scrape.yml` | `17 * * * *` | 42 of 42 since 11-27 00:00 | 4–24 min after each slot. Workflow created 2022, file last edited 2026-10-21 |
| `simonw/simonwillisonblog-backup`, `backup.yml` | `26 */2 * * *` | 21 of 21 | 2–18 min late |
| `simonw/pge-outages`, `fetch.yml` | `*/10 * * * *` | 236 of about 253 (93%) | |
| `home-assistant/core`, `lock.yml` | `0 * * * *` | 25 in 24 h | On the top of the hour, yet complete |
| `nodejs/node`, `auto-start-ci.yml` | `3/5 * * * *` | 132 of 288 in 24 h (46%) | High frequency loses slots even in a healthy repo |
| **`jonocodes/activity`, `build.yml`** | `23 * * * *` | 3 of 25 | Workflow created 2026-11-27 |
| `upptime/upptime`, `uptime.yml` | `*/5 * * * *` | 8 runs from 11-26 to 11-28 | One every 6.5–9.5 h |
| `ichrob/gold-dashboard1`, `bob-self-healing.yml` | every 10 min | 8 runs from 11-26 to 11-28 | One every 6–9 h |
| `SupplementScout/supplementscout`, `jons-offer-refresh.yml` | `47 4 * * *` | 1 a day | Arrives about 9–9.7 h late |

What the numbers suggest (my inference, not confirmed by GitHub):

- **Affected workflows get about one run every 6 to 10 hours, whatever their cron.** A 5-minute, a 10-minute and an hourly cron all land in the same rhythm, and daily ones arrive once, hours late. A community member reached the same model from other repos: only one schedule event seems to be pending per workflow, and each takes the current delay to arrive ([#214219](https://github.com/orgs/community/discussions/214219), [#214062](https://github.com/orgs/community/discussions/214062)).
- **The run is created late; it doesn't wait for a runner.** In our runs, and in every report that checked, `created_at` equals `run_started_at` to the second. So the delay is in creating the event, not in runner capacity ([#207346](https://github.com/orgs/community/discussions/207346)).
- **It isn't one repo's state.** One user ran the same cron in two repos for 14 days. Each day both runs were created within a minute of each other and were equally late ([#207346](https://github.com/orgs/community/discussions/207346)). Another saw two repos on one account get the same 2 h 47 min delay, 35 seconds apart ([#207346](https://github.com/orgs/community/discussions/207346)). That points to the account or something above it, but **unverified**.

### Factors: evidence versus folklore

| Factor | Status | Evidence |
|---|---|---|
| Minute choice (avoid `:00`) | Documented as reducing delay under load | Docs advise it. In the 2026 problem it made no difference: many reporters already used `:15`–`:47` and moved minutes without effect ([#206019](https://github.com/orgs/community/discussions/206019)). Measured: `home-assistant/core` on `:00` gets every slot. Keep `:23`; it doesn't hurt |
| High frequency | Evidence: more slots lost | Measured: `nodejs/node` at 5 minutes gets 46% in a healthy repo; `pge-outages` at 10 minutes gets 93%; hourly gets 100%. In affected repos the frequency doesn't matter, as above |
| New workflow or new repo | Strong anecdotal evidence | Several reports of new workflows getting 0 runs for hours while older ones in the same repo still run late ([#207346](https://github.com/orgs/community/discussions/207346), [#212271](https://github.com/orgs/community/discussions/212271), [#214062](https://github.com/orgs/community/discussions/214062)). The January 2026 bug hit "newly created schedule workflow" (staff). But Simon Willison's workflows edited in Sept–Oct 2026 are fine, so it isn't just "edited recently" |
| Editing the cron line | Plausible, user analysis | Each edit seems to restart the wait, so repeated edits hide late runs ([#214062](https://github.com/orgs/community/discussions/214062)). Don't edit the cron while measuring |
| Pushing, disable/enable, renaming | Fixed the January 2026 bug (staff); no effect since August (users) | [#185355](https://github.com/orgs/community/discussions/185355); [#207346](https://github.com/orgs/community/discussions/207346), [#206019](https://github.com/orgs/community/discussions/206019) |
| Free versus paid plan | Folklore | Most reporters say they're on Free, but some are orgs of unknown plan, and nobody has compared. No doc mentions plan |
| Repo activity | Documented only as the 60-day rule | "New or inactive repos get skipped" is undocumented ([#185355](https://github.com/orgs/community/discussions/185355)) |
| Who last edited the cron | Documented for actor and notifications only | A suspended or deleted actor is said to stop schedules; the docs say this only for EMU accounts |
| Number of scheduled workflows | No evidence either way | |
| The keep-alive `gh workflow enable` | Ruled out by our own A/B probes | Recorded in commit `07e80f8` |

## 3. Workarounds without our own server

### Background: what each needs

- **`workflow_dispatch` is the trigger to call.** `POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches` with body `{"ref":"main"}`. It now returns 200 with the new run's ID and URLs ([REST: workflows](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)). A fine-grained token needs the repository permission **Actions: write**; a classic token needs `repo` ([fine-grained permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens#repository-permissions-for-actions)).
- **`repository_dispatch` is worse for us.** `POST /repos/{owner}/{repo}/dispatches` needs **Contents: write**, which can push code ([same page, Contents](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens#repository-permissions-for-contents)).
- **What an Actions: write token can do if it leaks:** dispatch, cancel, re-run and delete runs; delete logs, artifacts and caches; enable or disable workflows ([same page, Actions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens#repository-permissions-for-actions)). It can't read secrets or push code. It could also dispatch `build.yml` with `force: true` and skip the shrink guard; the page would still only hold collected public data. Scope it to the one repo.
- **Making the token is one link.** GitHub supports pre-filled token links, for example `https://github.com/settings/personal-access-tokens/new?name=activity-dispatch&actions=write&expires_in=366`. `expires_in` accepts 1 to 366 days or `none`; the user still picks the repository ([managing PATs](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#pre-filling-fine-grained-personal-access-token-details-using-url-parameters)). Fine-grained tokens "always include read-only access to all public repositories", and unused tokens are removed after a year (same page).
- **`GITHUB_TOKEN` can trigger it.** Events caused by `GITHUB_TOKEN` normally create no runs, but "`workflow_dispatch` and `repository_dispatch` events always create workflow runs" ([GITHUB_TOKEN docs](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs)). The job needs `permissions: actions: write`, which `build.yml` already has for the keep-alive.
- **Rate limits are no issue.** 24 dispatches a day is far below the 1,000 requests per hour per repo for `GITHUB_TOKEN`, 5,000 per hour for a PAT, and 1,500 trigger events per 10 seconds per repo ([Actions limits](https://docs.github.com/en/actions/reference/limits)).

### 3.1 Hosted cron services calling `workflow_dispatch`

All of these need the fine-grained token above stored at the service. A community reply describes the setup that replaces `schedule`: keep `schedule`, add `workflow_dispatch`, call the API from outside, and keep a `concurrency` group so a double trigger is harmless ([#206019](https://github.com/orgs/community/discussions/206019)). Several users report this works for them (Cloudflare Worker cron in [#206019](https://github.com/orgs/community/discussions/206019), cron-job.org in [#212519](https://github.com/orgs/community/discussions/212519)). I found no published reliability numbers for any of the services.

| Service | Cost | Fit | Reliability statement | Fork setup |
|---|---|---|---|---|
| **cron-job.org** | "Our service is entirely free of charge"; no job limit, "fair usage" expected | Any method, "arbitrary custom headers", request body; every minute at most; 30 s timeout; last 50 runs kept; failure emails; disables a job after repeated failures ([FAQ](https://cron-job.org/en/faq/)) | "we cannot give a promise or a guarantee on punctuality" (same) | Easiest: web form, paste URL, three headers and the body. Also a REST API (`PUT /jobs`, 100 requests a day) if we want a scripted setup ([REST API](https://docs.cron-job.org/rest-api.html)). Ignores a custom `User-Agent` and sends its own |
| **Cloudflare Workers Cron Triggers** | Free plan: 5 cron triggers per account, 100,000 requests a day, 10 ms CPU per run (waiting on `fetch` isn't CPU) ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | A few lines of JS calling the API; token as a Worker secret | Cron runs "on underutilized machines"; changes take up to 15 minutes to reach the network and "scheduled invocations can be missed until propagation completes"; the last 100 runs are visible ([cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)). No delivery guarantee stated | Needs a Cloudflare account and a deploy (`wrangler`, or pasting into the dashboard) |
| **Upstash QStash** schedules | Free: 1,000 messages a day, 10 active schedules ([pricing](https://upstash.com/pricing/qstash)) | Headers prefixed `Upstash-Forward-` are passed on, so `Upstash-Forward-Authorization` carries the token ([publishing](https://upstash.com/docs/qstash/howto/publishing)) | Retries until a 2xx; each retry counts as a message (same pages). "It can take up to 60 seconds for the schedule to be loaded" ([schedules](https://upstash.com/docs/qstash/features/schedules)) | One `curl` or a console form; needs an Upstash account |
| **Deno Deploy** `Deno.cron` | Free orgs: up to 10 crons per revision; each run billed as one request ([cron reference](https://docs.deno.com/deploy/reference/cron/)) | Small TS file | No retries unless you set `backoffSchedule`; no delivery guarantee stated (same) | Needs a Deno Deploy account and a deploy |
| **Netlify scheduled functions** | "available on all pricing plans"; 30 s limit ([docs](https://docs.netlify.com/build/functions/scheduled-functions/)) | A function in a Netlify site | No statement | Needs a Netlify site just for this |
| **Google Cloud Scheduler** | "Each Google billing account gets 3 jobs per month free", then $0.10 per job per month ([pricing](https://cloud.google.com/scheduler/pricing)) | HTTP target with headers; configurable retries | No statement found | Needs a GCP project and a billing account (a card), so heavy for a fork owner |
| **GitLab pipeline schedules** | Free tier: 400 compute minutes a month ([compute minutes](https://docs.gitlab.com/ci/pipelines/compute_minutes/)); an hourly `curl` job is 720 jobs a month, which may come close to that (**unverified**) | GitLab.com allows schedules every 5 minutes at most (`*/5 * * * *`) ([GitLab.com settings](https://docs.gitlab.com/user/gitlab_com/)) | No statement found; schedules run with the owner's permissions and go inactive if the owner is removed ([schedules](https://docs.gitlab.com/ci/pipelines/schedules/)) | Needs a GitLab account and a project; the token sits in GitLab CI variables |
| **Vercel cron** | Hobby: once a day only, ±59 min ([usage](https://vercel.com/docs/cron-jobs/usage-and-pricing)) | Unusable for hourly on the free plan | | |

### 3.2 Self-chaining inside GitHub (no outside service, no PAT)

A run can start the next run, because a `workflow_dispatch` sent with `GITHUB_TOKEN` always creates a run (above). The problem is the hour in between. Two ways to wait:

- **Environment wait timer (the interesting one).** A job that names an environment with a wait timer is held for that many minutes before it starts. "The time (in minutes) must be an integer between 1 and 43,200 (30 days). Wait time will not count towards your billable time." On Free, Pro and Team plans, wait timers are "only available for public repositories" ([environments reference](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#wait-timer)). A workflow run may last 35 days including waiting ([limits](https://docs.github.com/en/actions/reference/limits)). No runner sits idle.
- **`sleep 3600` in a job.** Works, but holds a GitHub-hosted runner idle for an hour, hits the 6-hour job limit after a few cycles ([limits](https://docs.github.com/en/actions/reference/limits)), and is the kind of burden the Terms frown on (section 3.5). Not recommended.

A sketch of the wait-timer chain, as a separate workflow so the waiting run never holds `build.yml`'s concurrency group:

```yaml
# .github/workflows/tick.yml
name: tick
on:
  workflow_dispatch:
  schedule:
    - cron: '53 */6 * * *'        # restarts a broken chain, however late it arrives
concurrency: { group: tick, cancel-in-progress: true }   # at most one chain alive
permissions: { actions: write }
jobs:
  tick:
    runs-on: ubuntu-latest
    environment: hourly            # environment with a 60-minute wait timer
    steps:
      - run: |
          gh workflow run build.yml --repo "$GITHUB_REPOSITORY"
          gh workflow run tick.yml  --repo "$GITHUB_REPOSITORY"
        env: { GH_TOKEN: "${{ github.token }}" }
```

- **Why the concurrency rule keeps one chain:** "By default, any existing `pending` job or workflow in the same concurrency group will be canceled and the new queued job or workflow will take its place" ([workflow syntax, concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency)). With `cancel-in-progress: true`, a fresh `tick` also replaces one that is waiting. So a late `schedule` firing or a manual start restarts the chain instead of forking it.
- **Setup for a fork:** create the `hourly` environment with `wait_timer: 60` once, in Settings or with `gh api -X PUT repos/OWNER/REPO/environments/hourly -F wait_timer=60` ([environments API](https://docs.github.com/en/rest/deployments/environments)). That needs admin rights, so it can't be done from `GITHUB_TOKEN`, but it's a one-line `just` recipe. Environments aren't copied to forks (**unverified**, but forks don't copy settings or secrets).
- **Unknowns, so prototype first:** whether wait timers are honored to the minute (**unverified**); whether each waiting job adds a deployment record to the environment's history (likely, cosmetic, **unverified**); and whether `workflow_dispatch` from `GITHUB_TOKEN` is ever affected by the scheduler problem (it isn't a schedule event, and our manual dispatches start in seconds, but **unverified** for this path). A GitHub-wide incident that cancels runs, like 2026-11-11, breaks the chain until the 6-hourly `schedule` or a person restarts it. Drift is a few seconds per cycle.

### 3.3 Other ideas

- **A GitHub App.** Apps react to webhooks; GitHub gives them no timer. Something would still have to host the app and its clock, so it's no better than 3.1.
- **Another repo's `schedule`.** Same scheduler, same problem.
- **Rendering on request instead of on a schedule.** `github-readme-stats` serves cards from a Vercel function on each request, so there's no schedule to miss (section 4). That needs a hosted function with a token and its own caching. It's a different architecture from ours, so I note it only for completeness.

### 3.4 Make lateness harmless anyway

Whatever triggers the run, two cheap habits limit the damage:

- **Collect everything since the last run, not "the last hour".** A late or dropped run then costs freshness, not data ([#211258](https://github.com/orgs/community/discussions/211258)). We already re-fetch everything each run, so we're fine.
- **Show the build time on the page.** Visitors and the owner then see staleness at a glance. The page already does: its footer says "Updated N ago", counted in the browser from when the data was fetched.

### 3.5 Terms of service

From the GitHub Terms for Additional Products, Actions section ([terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions)), Actions should not be used for:

> Any activity that places a burden on our servers, where that burden is disproportionate to the benefits provided to users (for example, don't use Actions as a content delivery network or as part of a serverless application, but a low benefit Action could be ok if it’s also low burden); or

> If using GitHub-hosted runners, any other activity unrelated to the production, testing, deployment, or publication of the software project associated with the repository where GitHub Actions are used.

The Acceptable Use Policies also forbid using "our servers for any form of excessive automated bulk activity" or placing "undue burden on our servers through automated means" ([acceptable use, section 4](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies)).

How each option fits (my reading, not a GitHub ruling):

- **External cron calling `workflow_dispatch`:** ordinary API use, 24 calls a day. The run it starts does what the hourly `schedule` was meant to do anyway. No concern.
- **Building and deploying the page hourly:** it is the "publication of the software project" itself, and scheduled scrape-and-publish workflows are a widely published pattern ([git-scraper-template](https://github.com/simonw/git-scraper-template)). Low concern.
- **Wait-timer chain:** uses a documented feature, no runner while waiting, one short job an hour. It is an off-label use of a deployment protection rule. Low burden, so low concern, but it's the one option a reviewer might find odd.
- **Sleeping runners:** an idle runner for no build work is the clearest case of "burden … disproportionate to the benefits". Avoid.
- No Terms text mentions idle or sleeping jobs by name. The Codespaces and Pages sections don't apply.

## 4. How comparable projects handle it

| Project | Trigger | Stance |
|---|---|---|
| Simon Willison's git scraping | `schedule` (`6,26,46 * * * *` in the 2020 post; the template defaults to daily `23 6 * * *` and suggests `42 * * * *` for hourly), plus `push` and `workflow_dispatch` ([post](https://simonwillison.net/2020/Oct/9/git-scraping/), [template](https://github.com/simonw/git-scraper-template/blob/main/.github/workflows/scrape.yml)) | Accepts it. Off-the-hour minutes as a courtesy. His old workflows run on time today (measured, section 2) |
| Upptime (uptime monitor and status page on Actions and Pages) | `schedule` `*/5 * * * *` plus `repository_dispatch` | Its 2021 post: "There's really not much we can do, with the exception of manually triggering the workflow using an external scheduler" ([post](https://upptime.js.org/blog/2021/01/22/github-actions-schedule-not-working/)). Its own `uptime.yml` now gets a run every 6–10 h (measured) |
| `github-readme-stats` | Hosted: on request, from Vercel. Self-hosted Actions variant: daily `0 3 * * *` ([README](https://github.com/anuraghazra/github-readme-stats#github-actions)) | Avoids schedules for the hosted card; daily for the Actions variant |
| `jamesgeorge007/github-activity-readme` | `*/30 * * * *` plus `workflow_dispatch`; empty commits to beat the 60-day rule ([README](https://github.com/jamesgeorge007/github-activity-readme)) | Accepts it |
| `gautamkrishnar/blog-post-workflow` | Daily `0 0 * * *`; says hourly "may be unnecessary" ([README](https://github.com/gautamkrishnar/blog-post-workflow)) | Accepts it; low frequency |

The pattern: profile and activity updaters run daily or every 30 minutes and simply live with the lateness. The only project here whose value depends on timing, Upptime, tells users to bring an external scheduler. None of them use a self-chaining workflow.

## 5. Recommendation for this project

1. **Keep `schedule: '23 * * * *'` unchanged.** It's the fallback, the keep-alive still matters for it, and it's what we measure. Don't edit the cron line while measuring, since edits seem to restart the wait.
2. **Prototype the wait-timer chain (section 3.2) for a day.** It needs no secret, no outside account and nothing a fork owner must trust, which suits a forkable tool whose repo, logs and page are public. Setup is one `just` recipe to create the environment. If dispatches arrive within a few minutes of each hour for a day, make it the default and record the decision in `docs/design.md`.
3. **Document cron-job.org as the supported external trigger,** either as the fallback if the chain fails or as an alternative for owners who prefer it. Setup: the pre-filled token link (Actions: write, only this repo, 366 days), then a cron-job.org job at `23 * * * *` that POSTs `{"ref":"main"}` to `https://api.github.com/repos/OWNER/REPO/actions/workflows/build.yml/dispatches` with `Authorization: Bearer …`, `Accept: application/vnd.github+json` and `X-GitHub-Api-Version: 2022-11-28`. Never pass `force`. Both need a README update.
4. **Avoid double builds cheaply.** The `activity-build` concurrency group already serializes runs. If `schedule` recovers and both triggers fire, a first step can exit when `github.event_name == 'schedule'` and a successful run started less than 40 minutes ago. Extra builds are harmless otherwise: public-repo minutes are free ([billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)).
5. **Don't** use sleeping runners, `repository_dispatch` (Contents: write), Vercel Hobby (daily only), or anything needing a card (Google Cloud) as the default.

## 6. Measuring how often scheduled runs fire, cheaply

The Actions API already records every run with its trigger, so measurement needs no extra service:

- **`just schedule-log`** (built 2026-11-28, `src/schedule.ts`) reads the scheduled runs from the Actions API and prints the share of slots that ran, how late each run was, and the longest gap. A variant with `event=workflow_dispatch` would measure the chain or cron-job.org. `createdAt` equal to `startedAt` confirms the delay is in event creation. It costs nothing and works for any fork.
- **Keep the `schedule` trigger even after adding another trigger.** Its runs keep `event: schedule`, so the measurement continues for free and shows when GitHub recovers.
- **Optional alerting:** a free dead man's switch, such as Healthchecks.io's free plan (20 checks, $0) ([pricing](https://healthchecks.io/pricing/)), pinged by the last step. It tells you when no run of any kind happened. Users in the threads use exactly this ([#206019](https://github.com/orgs/community/discussions/206019), [#212519](https://github.com/orgs/community/discussions/212519)). cron-job.org's own history (last 50 calls) and failure emails cover the external trigger.
- **For comparison,** run the same report against a known-healthy repo like `simonw/scrape-hacker-news-by-domain`. It separates "GitHub is broken for everyone" from "our workflow is in the slow group".

## Sources

GitHub docs and terms:

- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule
- https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax (`on.schedule`, `concurrency`)
- https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows
- https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs
- https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#wait-timer
- https://docs.github.com/en/rest/deployments/environments
- https://docs.github.com/en/actions/reference/limits
- https://docs.github.com/en/billing/concepts/product-billing/github-actions
- https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event
- https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event
- https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens
- https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
- https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions
- https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies
- https://www.githubstatus.com/history (RSS feed read 2026-11-28) and https://www.githubstatus.com/incidents/dvy0t3mvh1lg

GitHub staff replies (January 2026):

- https://github.com/orgs/community/discussions/185355 (`SrRyan`)
- https://github.com/orgs/community/discussions/185024 (`TingluoHuang`, `SrRyan`)

Community reports, user evidence only (no staff replies as of 2026-11-28):

- https://github.com/orgs/community/discussions/27130 (2020)
- https://github.com/orgs/community/discussions/201472, https://github.com/orgs/community/discussions/201738 (July 2026)
- https://github.com/orgs/community/discussions/206019, https://github.com/orgs/community/discussions/206134, https://github.com/orgs/community/discussions/207346, https://github.com/orgs/community/discussions/207370 (Aug–Sep 2026)
- https://github.com/orgs/community/discussions/209838, https://github.com/orgs/community/discussions/210111, https://github.com/orgs/community/discussions/211258 (Oct 2026)
- https://github.com/orgs/community/discussions/212271, https://github.com/orgs/community/discussions/212356, https://github.com/orgs/community/discussions/212402, https://github.com/orgs/community/discussions/212519, https://github.com/orgs/community/discussions/213360, https://github.com/orgs/community/discussions/213855, https://github.com/orgs/community/discussions/213871, https://github.com/orgs/community/discussions/214049, https://github.com/orgs/community/discussions/214062, https://github.com/orgs/community/discussions/214082, https://github.com/orgs/community/discussions/214185, https://github.com/orgs/community/discussions/214219 (Nov 2026)

Hosted services:

- https://cron-job.org/en/faq/ and https://docs.cron-job.org/rest-api.html
- https://developers.cloudflare.com/workers/configuration/cron-triggers/ and https://developers.cloudflare.com/workers/platform/limits/
- https://upstash.com/pricing/qstash, https://upstash.com/docs/qstash/features/schedules, https://upstash.com/docs/qstash/howto/publishing
- https://docs.deno.com/deploy/reference/cron/
- https://docs.netlify.com/build/functions/scheduled-functions/
- https://cloud.google.com/scheduler/pricing
- https://docs.gitlab.com/ci/pipelines/schedules/, https://docs.gitlab.com/user/gitlab_com/, https://docs.gitlab.com/ci/pipelines/compute_minutes/
- https://vercel.com/docs/cron-jobs/usage-and-pricing
- https://healthchecks.io/pricing/

Comparable projects:

- https://simonwillison.net/2020/Oct/9/git-scraping/ and https://github.com/simonw/git-scraper-template
- https://upptime.js.org/blog/2021/01/22/github-actions-schedule-not-working/
- https://github.com/anuraghazra/github-readme-stats
- https://github.com/jamesgeorge007/github-activity-readme
- https://github.com/gautamkrishnar/blog-post-workflow

Measured run data (public Actions API, read 2026-11-28 ~18:10 UTC): `jonocodes/activity`, `simonw/scrape-hacker-news-by-domain`, `simonw/simonwillisonblog-backup`, `simonw/pge-outages`, `home-assistant/core`, `nodejs/node`, `python/cpython`, `upptime/upptime`, `ichrob/gold-dashboard1`, `SupplementScout/supplementscout`, `58285474/tvbox`.
