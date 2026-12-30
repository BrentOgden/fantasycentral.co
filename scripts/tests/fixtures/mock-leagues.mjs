// Preloaded in an isolated subprocess. All HTTP requests are faked or rejected.
import assert from 'node:assert/strict';

const expectedSeason = Number(process.env.FIXTURE_SEASON);
const expectedWeek = Number(process.env.FIXTURE_WEEK);
const latestWeek = Number(process.env.FIXTURE_LATEST_WEEK);
const fixedTime = new Date(process.env.FIXTURE_NOW).getTime();
const RealDate = globalThis.Date;
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [fixedTime]));
  }
  static now() { return fixedTime; }
};

const espn = {
  members: [
    { id: 'a', firstName: 'Alice', lastName: 'Fixture' },
    { id: 'b', firstName: 'Bob', lastName: 'Fixture' },
  ],
  teams: [
    { id: 1, name: 'Fixture A', primaryOwner: 'a', playoffSeed: 1, record: { overall: { wins: 8, losses: 6, pointsFor: 1400 } } },
    { id: 2, name: 'Fixture B', primaryOwner: 'b', playoffSeed: 2, record: { overall: { wins: 6, losses: 8, pointsFor: 1300 } } },
  ],
  status: { currentMatchupPeriod: latestWeek },
  schedule: Array.from({ length: latestWeek }, (_, i) => ({
    matchupPeriodId: i + 1,
    winner: 'HOME',
    // Ensure the old weekly-record writer would have modified the fixture.
    home: { teamId: 1, totalPoints: 999 },
    away: { teamId: 2, totalPoints: 1 },
  })),
};
const mflLeague = {
  league: {
    franchises: { franchise: [
      { id: '0001', name: 'MFL A', owner_name: 'Alice Fixture' },
      { id: '0002', name: 'MFL B', owner_name: 'Bob Fixture' },
    ] },
  },
};
const mflStandings = {
  leagueStandings: { franchise: [
    { id: '0001', h2hw: 8, h2hl: 6, pf: 1400, vp: 14 },
    { id: '0002', h2hw: 6, h2hl: 8, pf: 1300, vp: 7 },
  ] },
};
const mflResults = {
  weeklyResults: {
    matchup: [{
      franchise: [
        { id: '0001', score: 120, result: 'W' },
        { id: '0002', score: 110, result: 'L' },
      ],
    }],
  },
};

globalThis.fetch = async (value) => {
  const url = new URL(value);
  if (url.hostname === 'lm-api-reads.fantasy.espn.com') {
    assert.match(url.pathname, new RegExp('/seasons/' + expectedSeason + '/'));
    return { ok: true, json: async () => structuredClone(espn) };
  }
  if (url.hostname === 'api.myfantasyleague.com') {
    assert.equal(url.pathname, '/' + expectedSeason + '/export');
    switch (url.searchParams.get('TYPE')) {
      case 'league': return { ok: true, json: async () => structuredClone(mflLeague) };
      case 'leagueStandings': return { ok: true, json: async () => structuredClone(mflStandings) };
      case 'weeklyResults':
        assert.equal(url.searchParams.get('W'), String(expectedWeek));
        return { ok: true, json: async () => structuredClone(mflResults) };
      default: throw new Error('Unexpected MFL fixture request: ' + url);
    }
  }
  throw new Error('Unexpected network request (all external access is forbidden): ' + url);
};
