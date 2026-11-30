// Prints how often GitHub actually ran build.yml's schedule: its scheduled runs, read from the Actions API, against the
// slots its cron asked for; then every successful build, whatever started it, and the longest the page went without one.
// Public data; GH_PAT is used if set (more rate limit), but not needed.
// Usage: node src/cli/schedule-log.ts [--days N]   (default: since the workflow was created)
import { readFileSync } from 'node:fs';
import { formatFreshness, formatReport, freshness, scheduleReport } from '../schedule.ts';
import { repoFromGitRemote } from './render.ts';

const workflow = 'build.yml';
const repo = process.env.GITHUB_REPOSITORY || repoFromGitRemote();
const fail = (m: string): never => { console.error(`schedule-log: ${m}`); process.exit(1); };
if (!repo) fail('no GitHub repo: set GITHUB_REPOSITORY=owner/repo or run inside a clone with a GitHub origin');

const cron = /cron:\s*['"]([^'"]+)['"]/.exec(readFileSync(`.github/workflows/${workflow}`, 'utf8'))?.[1] ?? fail(`no cron in ${workflow}`);
const headers: Record<string, string> = { 'user-agent': 'activity-page', accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
if (process.env.GH_PAT) headers.authorization = `bearer ${process.env.GH_PAT}`;
const api = async (path: string) => {
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}${path}`, { headers });
  if (!r.ok) fail(`GitHub API ${r.status} for ${path || 'the workflow'}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
};

const now = new Date();
const created = new Date((await api('')).created_at);
const daysArg = process.argv.indexOf('--days');
const since = daysArg > 0 ? new Date(Math.max(created.getTime(), now.getTime() - Number(process.argv[daysArg + 1]) * 86_400_000)) : created;

const runs: Date[] = [];
for (let page = 1; ; page++) {
  const { workflow_runs } = await api(`/runs?event=schedule&per_page=100&page=${page}&created=>=${since.toISOString()}`);
  runs.push(...workflow_runs.map((r: { created_at: string }) => new Date(r.created_at)));
  if (workflow_runs.length < 100) break;
}

const builds: { start: Date; event: string }[] = [];
for (let page = 1; ; page++) {
  const { workflow_runs } = await api(`/runs?status=success&per_page=100&page=${page}&created=>=${since.toISOString()}`);
  builds.push(...workflow_runs.map((r: { created_at: string; event: string }) => ({ start: new Date(r.created_at), event: r.event })));
  if (workflow_runs.length < 100) break;
}

const input = { cron, since, now, runs };
console.log(formatReport({ repo: repo!, workflow, ...input }, scheduleReport(input)));
console.log(`\n${formatFreshness(freshness({ since, now, builds }))}`);
