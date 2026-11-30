import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cronSlots, scheduleReport, formatReport, freshness, formatFreshness } from '../src/schedule.ts';

const d = (s: string) => new Date(`${s}Z`);
const iso = (ds: Date[]) => ds.map(x => x.toISOString().slice(0, 16));

test('cronSlots lists every slot of an hourly-style cron in a window', () => {
  assert.deepEqual(iso(cronSlots('23 * * * *', d('2026-11-28T00:00'), d('2026-11-28T03:00'))),
    ['2026-11-28T00:23', '2026-11-28T01:23', '2026-11-28T02:23']);
  assert.deepEqual(iso(cronSlots('8,38 * * * *', d('2026-11-28T00:10'), d('2026-11-28T01:10'))),
    ['2026-11-28T00:38', '2026-11-28T01:08']);
  assert.deepEqual(iso(cronSlots('*/20 2 * * *', d('2026-11-28T00:00'), d('2026-11-29T00:00'))),
    ['2026-11-28T02:00', '2026-11-28T02:20', '2026-11-28T02:40']);
});

test('cronSlots refuses crons it cannot expand rather than guessing', () => {
  assert.throws(() => cronSlots('0 0 * * 1', d('2026-11-28T00:00'), d('2026-11-29T00:00')), /day/);
});

// The real record of the first 25 hours: 3 scheduled runs of '23 * * * *'.
const live = {
  cron: '23 * * * *',
  since: d('2026-11-27T15:59:14'),
  now: d('2026-11-28T17:38:00'),
  runs: [d('2026-11-28T16:58:22'), d('2026-11-28T08:03:50'), d('2026-11-28T00:06:34')],
};

test('each run is matched to the slot it belongs to, and how late it started', () => {
  const r = scheduleReport(live);
  assert.deepEqual(r.runs.map(x => [x.start.toISOString().slice(11, 16), x.slot.toISOString().slice(11, 16), x.lateMinutes]),
    [['00:06', '23:23', 43], ['08:03', '07:23', 40], ['16:58', '16:23', 35]]);
});

test('the report counts slots asked for against runs that started', () => {
  const r = scheduleReport(live);
  assert.equal(r.slots, 26, '16:23 on the 27th through 17:23 on the 28th');
  assert.equal(r.ran, 3);
  assert.equal(r.medianLateMinutes, 40);
  assert.equal(r.longestGapMinutes, 8 * 60 + 54, '08:03:50 to 16:58:22, whole minutes');
  assert.equal(r.sinceLastMinutes, 39);
});

test('the gap before the first run counts, so a schedule that never fires shows it', () => {
  const r = scheduleReport({ ...live, runs: [] });
  assert.equal(r.ran, 0);
  assert.equal(r.medianLateMinutes, null);
  assert.equal(r.longestGapMinutes, 25 * 60 + 38, 'the whole window');
  assert.equal(r.sinceLastMinutes, null);
});

test('formatReport says it plainly', () => {
  const text = formatReport({ repo: 'someone/activity', workflow: 'build.yml', ...live }, scheduleReport(live));
  assert.match(text, /^someone\/activity build\.yml, cron "23 \* \* \* \*", since 2026-11-27 15:59 UTC/);
  assert.match(text, /Ran 3 of 26 scheduled slots \(12%\)/);
  assert.match(text, /late by: median 40 min, max 43 min/);
  assert.match(text, /Longest wait between scheduled runs: 8 h 54 min\. Last scheduled run: 39 min ago\./);
  assert.match(text, /2026-11-28 16:58 {2}slot 16:23 {2}35 min late/);
});

test('freshness counts every successful build, whatever started it, and the longest the page went without one', () => {
  const builds = [
    { start: d('2026-11-28T16:58:22'), event: 'schedule' },
    { start: d('2026-11-28T09:30:00'), event: 'workflow_dispatch' },
    { start: d('2026-11-28T08:03:50'), event: 'schedule' },
  ];
  const f = freshness({ since: live.since, now: live.now, builds });
  assert.equal(f.builds, 3);
  assert.deepEqual(f.byEvent, { schedule: 2, workflow_dispatch: 1 });
  assert.equal(f.longestGapMinutes, 16 * 60 + 4, 'from the window start, 15:59:14, to the first build, 08:03:50');
  assert.equal(f.sinceLastMinutes, 39);
  assert.match(formatFreshness(f), /^Successful builds, any trigger: 3 \(schedule 2, workflow_dispatch 1\)\. Longest without one: 16 h 4 min\. Last: 39 min ago\.$/);
});
