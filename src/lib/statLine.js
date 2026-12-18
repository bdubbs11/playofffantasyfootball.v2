const FIELD_LABELS = {
  'passing.passing_completions': 'Completions',
  'passing.passing_attempts': 'Attempts',
  'passing.passing_yards': 'Pass yards',
  'passing.passing_tds': 'Pass TD',
  'passing.interceptions': 'Interceptions',
  'passing.sacks': 'Sacks taken',
  'rushing.rushing_attempts': 'Rushes',
  'rushing.rushing_yards': 'Rush yards',
  'rushing.rushing_tds': 'Rush TD',
  'receiving.receptions': 'Receptions',
  'receiving.receiving_yards': 'Rec yards',
  'receiving.receiving_tds': 'Rec TD',
  'fumbles.LOST': 'Fumbles lost',
  'fumbles.REC': 'Fumbles recovered',
  'kicking.fg_made': 'FG made',
  'kicking.fg_att': 'FG att',
  'kicking.xp_made': 'XP made',
  points_allowed: 'Points allowed',
  sacks: 'Sacks',
  interceptions: 'Interceptions',
  fumbles_recovered: 'Fumbles recovered',
  defensive_tds: 'Defensive TD',
};

function num(value) {
  return value === null || value === undefined || value === '' ? 0 : value;
}

export function isDefenseStats(stats) {
  return Boolean(stats && typeof stats === 'object' && 'points_allowed' in stats);
}

export function formatStatLine(stats) {
  if (!stats || typeof stats !== 'object') return '';

  if (isDefenseStats(stats)) {
    return [
      `${num(stats.points_allowed)} points allowed`,
      `${num(stats.sacks)} sacks`,
      `${num(stats.interceptions)} interceptions`,
      `${num(stats.fumbles_recovered)} fumbles`,
      `${num(stats.defensive_tds)} touchdowns`,
    ].join(', ');
  }

  const parts = [];
  if (stats.passing) {
    parts.push(`${num(stats.passing.passing_completions)}/${num(stats.passing.passing_attempts)}, ${num(stats.passing.passing_yards)} yards, ${num(stats.passing.passing_tds)} TD, ${num(stats.passing.interceptions)} INT`);
  }
  if (stats.rushing) {
    parts.push(`${num(stats.rushing.rushing_attempts)} rushes, ${num(stats.rushing.rushing_yards)} yards, ${num(stats.rushing.rushing_tds)} TD`);
  }
  if (stats.receiving) {
    parts.push(`${num(stats.receiving.receptions)} receptions, ${num(stats.receiving.receiving_yards)} yards, ${num(stats.receiving.receiving_tds)} TD`);
  }
  if (stats.fumbles) {
    parts.push(`${num(stats.fumbles.LOST)} fumbles lost`);
  }
  if (stats.kicking) {
    parts.push(`${num(stats.kicking.fg_made)}/${num(stats.kicking.fg_att)} FG, ${num(stats.kicking.xp_made)} XP`);
  }
  return parts.join(' · ');
}

export function statFields(stats) {
  if (!stats || typeof stats !== 'object') return [];

  if (isDefenseStats(stats)) {
    return ['points_allowed', 'sacks', 'interceptions', 'fumbles_recovered', 'defensive_tds'].map(key => ({
      path: key,
      label: FIELD_LABELS[key],
      value: stats[key] ?? '',
    }));
  }

  const fields = [];
  Object.entries(FIELD_LABELS).forEach(([path, label]) => {
    if (!path.includes('.')) return;
    const [group, key] = path.split('.');
    if (!stats[group] || stats[group][key] === undefined) return;
    fields.push({ path, label, value: stats[group][key] ?? '' });
  });
  return fields;
}

export function setStatField(stats, path, rawValue) {
  const next = JSON.parse(JSON.stringify(stats));
  const value = rawValue === '' ? 0 : Number(rawValue);
  if (Number.isNaN(value)) return stats;
  if (path.includes('.')) {
    const [group, key] = path.split('.');
    next[group][key] = value;
  } else {
    next[path] = value;
  }
  return next;
}
