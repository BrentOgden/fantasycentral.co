import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { updateHistoricalGoogleSheet } from '../google-sheets-history.mjs';

const A = 'Alice Fixture';
const B = 'Bob Fixture';
const vpHeaders = ['VPs', 'Owner', 'Seasons (of 3)', 'Year 1', 'Year 2', 'Year 3', ...Array.from({ length: 14 }, (_, i) => 'Week ' + (i + 1))];
const priorSnapshot = {
  week: 13,
  espn: [
    { ownerName: A, Wins: 7, Losses: 6, Points: 1300, Times: 3 },
    { ownerName: B, Wins: 6, Losses: 7, Points: 1200, Times: 10 },
  ],
  mfl: [
    { ownerName: A, franchiseId: '0001', victoryPoints: 13 },
    { ownerName: B, franchiseId: '0002', victoryPoints: 6 },
  ],
};

function fixtures() {
  return {
    Sheet1: [['Wins', 'Owner', 'Winning %'], [17, A, 17 / 33], [16, B, 16 / 33]],
    Sheet2: [['Losses', 'Owner', 'Winning %'], [16, A, 17 / 33], [17, B, 16 / 33]],
    Sheet3: [['Times', 'Owner'], [8, A], [15, B]],
    Sheet4: [['Points', 'Owner', 'Year'], [1300, A, '2026'], [1200, B, '2026']],
    Sheet5: [['Points', 'Owner', 'Year']],
    Sheet6: [['Points', 'Owner', 'Year']],
    Sheet7: [['Wins', 'Owner', 'Year'], [7, A, '2026'], [6, B, '2026']],
    Sheet8: [['Losses', 'Owner', 'Year'], [6, A, '2026'], [7, B, '2026']],
    Sheet9: [['Points', 'Owner', 'Year'], [120, A, '2026 Week 13']],
    Sheet10: [['Points', 'Owner', 'Year'], [80, B, '2026 Week 13']],
    Sheet11: [['Points', 'Owner', 'Year'], [80, B, '2026 Week 13']],
    Sheet12: [['Winning %', 'Wins', 'Losses', 'Owner'], [17 / 33, 17, 16, A], [16 / 33, 16, 17, B]],
    Sheet13: [['Owner', 'Money Won'], [A, 100]],
    Sheet14: [['Points', 'Owner', 'Seasons', 'Average/Season', 'Extra'], [4000, A, 2, 2000, 'preserve A'], [3800, B, 2, 1900, 'preserve B']],
    VPs: [
      vpHeaders,
      [33, 'Alice', 2, 20, 13, 0, ...Array(13).fill(1), ''],
      [21, 'Bob', 2, 15, 6, 0, ...Array(6).fill(1), ...Array(7).fill(0), ''],
    ],
    '_Automation Log': [
      ['Season', 'Week', 'Processed At', 'Snapshot JSON'],
      [2026, 13, '2026-12-08T16:00:00Z', JSON.stringify(priorSnapshot)],
    ],
  };
}

const rangeSheet = (range) => range.split('!')[0].replace(/^'|'$/g, '');
function mockSheets(tables = fixtures()) {
  const calls = [];
  return {
    tables,
    calls,
    client: {
      spreadsheets: {
        get: async () => ({ data: { sheets: Object.keys(tables).map(title => ({ properties: { title } })) } }),
        batchUpdate: async () => { throw new Error('Fixture log sheet already exists'); },
        values: {
          batchGet: async ({ ranges }) => ({
            data: { valueRanges: ranges.map(range => ({ range, values: structuredClone(tables[rangeSheet(range)] || []) })) },
          }),
          batchClear: async ({ requestBody }) => {
            calls.push('clear');
            for (const range of requestBody.ranges) tables[rangeSheet(range)] = [];
          },
          batchUpdate: async ({ requestBody }) => {
            calls.push('write');
            for (const { range, values } of requestBody.data) tables[rangeSheet(range)] = structuredClone(values);
          },
          append: async ({ range, requestBody }) => {
            calls.push('log');
            tables[rangeSheet(range)].push(...structuredClone(requestBody.values));
          },
        },
      },
    },
  };
}

function data(points = 1400) {
  const completedWeeks = Array.from({ length: 13 }, (_, i) => ({
    week: i + 1,
    results: [{ ownerName: A, score: i < 3 ? 120 : 80 }, { ownerName: B, score: 100 }],
  }));
  completedWeeks.push(
    { week: 14, results: [{ ownerName: A, score: points - 1270 }, { ownerName: B, score: 100 }] },
    // Defensive check: these must never contribute to Week 14 history.
    { week: 15, results: [{ ownerName: A, score: 1 }, { ownerName: B, score: 999 }] },
  );
  return {
    espn: {
      standings: [
        { ownerName: A, wins: 8, losses: 6, pointsFor: points },
        { ownerName: B, wins: 6, losses: 8, pointsFor: 1300 },
      ],
      completedWeeks, currentWeekResults: completedWeeks[13].results,
    },
    mfl: {
      standings: [
        { ownerName: A, franchiseId: '0001', record: { victoryPoints: 14 } },
        { ownerName: B, franchiseId: '0002', record: { victoryPoints: 7 } },
      ],
    },
  };
}

async function testRoot(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'fantasycentral-history-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src'), { recursive: true });
  return root;
}
const rowFor = (table, owner) => {
  const ownerCol = table[0].indexOf('Owner');
  return table.slice(1).find(row => row[ownerCol] === owner);
};
const historicalTables = (tables) => Object.fromEntries(
  Object.entries(tables).filter(([name]) => name !== '_Automation Log'),
);

test('Week 14 writes the historical totals once, excludes playoff scores and preserves rerun deltas', async (t) => {
  const root = await testRoot(t);
  const mock = mockSheets();
  const run = (points = 1400) => updateHistoricalGoogleSheet({
    season: 2026, week: 14, ...data(points), root, sheetsClient: mock.client,
  });
  const first = await run();
  assert.equal(first.updatedTabs.length, 11);
  assert.deepEqual(mock.calls, ['clear', 'write', 'log']);
  assert.deepEqual(rowFor(mock.tables.Sheet12, A).slice(1), [18, 16, A]);
  assert.deepEqual(rowFor(mock.tables.Sheet12, B).slice(1), [16, 18, B]);
  assert.equal(rowFor(mock.tables.Sheet3, A)[0], 9);
  assert.equal(rowFor(mock.tables.Sheet3, B)[0], 15, 'playoff high score must not add a high-point win');
  assert.equal(rowFor(mock.tables.Sheet14, A)[0], 4100);
  assert.equal(rowFor(mock.tables.Sheet14, A)[2], 2);
  assert.equal(rowFor(mock.tables.Sheet14, A)[4], 'preserve A');
  assert.deepEqual(mock.tables.VPs[0], vpHeaders);
  assert.equal(rowFor(mock.tables.VPs, 'Alice')[vpHeaders.indexOf('Week 14')], 1);
  assert.equal(rowFor(mock.tables.VPs, 'Alice')[vpHeaders.indexOf('Year 2')], 14);
  assert.deepEqual(mock.tables.Sheet13, fixtures().Sheet13);
  const afterFirst = structuredClone(historicalTables(mock.tables));
  const firstJson = await readFile(path.join(root, 'src/sheetsData.json'), 'utf8');

  await run();
  assert.deepEqual(historicalTables(mock.tables), afterFirst, 'same Week 14 inputs must not double-count');
  assert.equal(await readFile(path.join(root, 'src/sheetsData.json'), 'utf8'), firstJson);

  await run(1410); // A verified score correction during the same week.
  assert.equal(rowFor(mock.tables.Sheet14, A)[0], 4110, 'same-week correction applies only the net delta');
  const afterCorrection = structuredClone(historicalTables(mock.tables));
  const correctedJson = await readFile(path.join(root, 'src/sheetsData.json'), 'utf8');
  await run(1410);
  assert.deepEqual(historicalTables(mock.tables), afterCorrection, 'newest same-week snapshot must be the baseline');
  assert.equal(await readFile(path.join(root, 'src/sheetsData.json'), 'utf8'), correctedJson);
  const corrected = JSON.parse(correctedJson);
  assert.equal(Object.hasOwn(corrected.VPs[0], 'Week 15'), false);
  assert.equal(mock.tables['_Automation Log'].length, 6); // Header, Week 13, four Week 14 runs.
});

test('direct postseason calls refuse before any Google access, even if a client is supplied', async (t) => {
  const root = await testRoot(t);
  const trap = new Proxy({}, { get() { throw new Error('No spreadsheet access should occur'); } });
  for (const week of [15, 16, 17, 18]) {
    await assert.rejects(
      () => updateHistoricalGoogleSheet({ season: 2026, week, ...data(), root, sheetsClient: trap }),
      /restricted to regular-season/,
    );
  }
});

test('a later historical log blocks a backdated write before clears or updates', async (t) => {
  const root = await testRoot(t);
  const tables = fixtures();
  tables['_Automation Log'].push([2026, 16, '2026-12-29T16:00:00Z', JSON.stringify({ ...priorSnapshot, week: 16 })]);
  const before = structuredClone(tables);
  const mock = mockSheets(tables);
  await assert.rejects(
    () => updateHistoricalGoogleSheet({ season: 2026, week: 14, ...data(), root, sheetsClient: mock.client }),
    /already contains Week 16/,
  );
  assert.deepEqual(mock.calls, []);
  assert.deepEqual(mock.tables, before);
});
