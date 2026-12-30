// Both Fantasy Central leagues finish their regular season after Week 14.
export const LAST_REGULAR_SEASON_WEEK = 14;

export function resolveAuditSeason(override, now = new Date()) {
  const value = String(override ?? '').trim();
  if (value) {
    if (!/^\d{4}$/.test(value) || Number(value) === 0) {
      throw new Error('SEASON must be a four-digit NFL season year.');
    }
    return Number(value);
  }

  // The NFL postseason in January and February belongs to the prior year's season.
  const year = now.getUTCFullYear();
  return now.getUTCMonth() < 2 ? year - 1 : year;
}

export const isRegularSeasonWeek = (week) => (
  Number.isInteger(week) && week >= 1 && week <= LAST_REGULAR_SEASON_WEEK
);

export function historySkipReason(week, latestCompletedWeek) {
  if (!Number.isInteger(week) || week < 1) {
    throw new Error('WEEK must be a positive integer.');
  }
  if (week > LAST_REGULAR_SEASON_WEEK) {
    return `Week ${week} is postseason; regular-season history ends at Week ${LAST_REGULAR_SEASON_WEEK}.`;
  }
  // Current API standings are cumulative. A different requested week is not a
  // reliable historical snapshot, even if its individual matchup scores exist.
  if (week !== latestCompletedWeek) {
    return `Week ${week} is not the latest completed week (${latestCompletedWeek}); cumulative standings cannot safely be used for that week.`;
  }
  return null;
}
