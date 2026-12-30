import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { resolveAuditSeason, historySkipReason } from '../audit-history-policy.mjs';

const audit = fileURLToPath(new URL('../weekly-audit.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/mock-leagues.mjs', import.meta.url));

test('season rollover uses the previous NFL season in January and February', () => {
  assert.equal(resolveAuditSeason(undefined, new Date('2027-01-05T16:00:00Z')), 2026);
  assert.equal(resolveAuditSeason('', new Date('2027-02-09T16:00:00Z')), 2026);
  assert.equal(resolveAuditSeason('', new Date('2027-09-07T15:00:00Z')), 2027);
  assert.equal(resolveAuditSeason('2025', new Date('2027-01-05T16:00:00Z')), 2025);
  assert.throws(() => resolveAuditSeason('not a year'), /four-digit/);
});

test('Week 14 is included; all later weeks and unsafe backdated weeks skip history', () => {
  assert.equal(historySkipReason(14, 14), null);
  assert.equal(historySkipReason(1, 1), null);
  for (const week of [15, 16, 17, 18]) assert.match(historySkipReason(week, week), /postseason/);
  assert.match(historySkipReason(14, 17), /cannot safely be used for that week/);
  assert.match(historySkipReason(13, 14), /cannot safely be used for that week/);
  assert.throws(() => historySkipReason(-1, 14), /positive integer/);
});

async function runAuditFixture(t, {
  week, latestWeek = week, now = '2027-01-05T16:00:00Z',
  explicitSeason = '', expectedSeason = 2026, manualWeek = '',
}) {
  const root = await mkdtemp(path.join(tmpdir(), 'fantasycentral-audit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src/components/dataSources'), { recursive: true });
  const historyPath = path.join(root, 'src/sheetsData.json');
  const originalHistory = JSON.stringify({
    Sheet9: [{ Points: 150, Owner: 'Historical high', Year: '2026 Week 14' }],
    Sheet10: [{ Points: 50, Owner: 'Historical low', Year: '2026 Week 14' }],
    Sheet3: [{ Times: 4, Owner: 'Alice Fixture' }],
    VPs: [{ Owner: 'Alice Fixture', 'Week 14': 1 }],
  }, null, 2) + '\n';
  await writeFile(historyPath, originalHistory);
  // Explicitly do not inherit real API or Google credentials from the environment.
  const env = {
    PATH: process.env.PATH || '',
    SEASON: explicitSeason,
    WEEK: manualWeek,
    ESPN_LEAGUE_ID: 'fixture',
    MFL_LEAGUE_ID: 'fixture',
    ESPN_SWID: 'synthetic',
    ESPN_S2: 'synthetic',
    GOOGLE_SHEETS_ID: 'not-a-live-spreadsheet',
    GOOGLE_SERVICE_ACCOUNT_JSON: '',
    FIXTURE_SEASON: String(expectedSeason),
    FIXTURE_WEEK: String(week),
    FIXTURE_LATEST_WEEK: String(latestWeek),
    FIXTURE_NOW: now,
  };
  const child = spawnSync(process.execPath, ['--import', fixture, audit], {
    cwd: root, env, encoding: 'utf8', timeout: 10000,
  });
  assert.equal(child.status, 0, [child.stdout, child.stderr, child.error].filter(Boolean).join('\n'));
  const weekly = JSON.parse(await readFile(path.join(root, 'src/components/dataSources/weeklyData.json'), 'utf8'));
  assert.equal(weekly.season, expectedSeason);
  assert.equal(weekly.week, week);
  assert.equal(weekly.espn.matchups.length, 1);
  assert.equal(weekly.mfl.matchups.length, 1);
  assert.equal(weekly.espn.awards[0].title, 'High Points');
  assert.equal(await readFile(historyPath, 'utf8'), originalHistory, 'historical site data must be byte-for-byte unchanged');
  const report = await readFile(path.join(root, 'reports/weekly', expectedSeason + '-week-' + String(week).padStart(2, '0') + '.md'), 'utf8');
  assert.match(report, /Record changes: skipped/);
  assert.match(report, /Google Sheet: skipped historical updates and log writes/);
  assert.doesNotMatch(report, /Google Sheet: updated/);
  return report;
}

for (const [week, now] of [
  [15, '2026-12-22T16:00:00Z'],
  [16, '2026-12-29T16:00:00Z'],
  [17, '2027-01-05T16:00:00Z'],
]) {
  test('real entry point publishes Week ' + week + ' and never touches the corrected history', async (t) => {
    const report = await runAuditFixture(t, { week, now });
    assert.match(report, /regular-season history ends at Week 14/);
  });
}

test('explicit season wins at the real entry point even after New Year', async (t) => {
  await runAuditFixture(t, { week: 17, explicitSeason: '2025', expectedSeason: 2025 });
});

test('manual Week 14 during the postseason publishes results without rewriting current history', async (t) => {
  const report = await runAuditFixture(t, { week: 14, latestWeek: 17, manualWeek: '14' });
  assert.match(report, /cannot safely be used for that week/);
});
