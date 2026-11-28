// Retakes the README's screenshots of the live page: a desktop in light mode and a phone in dark mode, into docs/img/.
// Usage: node src/cli/screenshots.ts [--url URL]   (default: this repo's GitHub Pages address, from GITHUB_REPOSITORY or the clone's origin)
// Needs `npm install` (playwright-core) and a Chromium: CHROMIUM_PATH, or playwright's own (`npx playwright-core install chromium`).
import { repoFromGitRemote } from './render.ts';

/** The GitHub Pages address of owner/repo; a user site repo (owner.github.io) is served from the root. */
export function pagesUrl(repo: string): string {
  const [owner, name] = repo.toLowerCase().split('/');
  return name === `${owner}.github.io` ? `https://${name}/` : `https://${owner}.github.io/${name}/`;
}

/** The README shows one of each; the page's own toggle stays on Auto, so it follows the browser's color scheme. */
export const SHOTS = [
  { file: 'page-desktop.png', colorScheme: 'light', viewport: { width: 1100, height: 1250 }, deviceScaleFactor: 1, isMobile: false },
  { file: 'page-phone.png', colorScheme: 'dark', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true },
] as const;

if (import.meta.url === `file://${process.argv[1]}`) {
  const fail = (m: string): never => { console.error(`screenshots: ${m}`); process.exit(1); };
  const urlArg = process.argv.indexOf('--url');
  const repo = process.env.GITHUB_REPOSITORY || repoFromGitRemote();
  const url = urlArg > 0 ? process.argv[urlArg + 1] : repo ? pagesUrl(repo) : fail('no GitHub repo: pass --url, set GITHUB_REPOSITORY=owner/repo, or run inside a clone with a GitHub origin');
  const { chromium } = await import('playwright-core').catch(() => fail('playwright-core is missing: run `npm install`'));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    .catch((e: Error) => fail(`can't start Chromium (set CHROMIUM_PATH, or run \`npx playwright-core install chromium\`): ${e.message.split('\n')[0]}`));
  for (const { file, ...opts } of SHOTS) {
    const context = await browser.newContext({ ...opts, hasTouch: opts.isMobile });
    const page = await context.newPage();
    const res = await page.goto(url, { waitUntil: 'networkidle' });
    if (!res?.ok()) fail(`${url} answered ${res?.status() ?? 'nothing'}`);
    await page.waitForTimeout(500);   // site.js fills in ages after load
    await page.screenshot({ path: `docs/img/${file}` });
    console.log(`docs/img/${file}: ${opts.colorScheme}, ${opts.viewport.width} px wide at ${opts.deviceScaleFactor}×`);
    await context.close();
  }
  await browser.close();
  console.log(`from ${url}`);
}
