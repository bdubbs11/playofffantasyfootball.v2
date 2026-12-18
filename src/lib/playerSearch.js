const CANONICAL_NAME_MAPPINGS = {
  'brian thomas': 'brian thomas jr',
  'travis etienne': 'travis etienne jr',
  'luther burden iii': 'luther burden',
  'luther burden': 'luther burden',
  'a.j. brown': 'aj brown',
  'aj brown': 'aj brown',
  'c.j. stroud': 'cj stroud',
  'cj stroud': 'cj stroud',
  'jsn': 'jaxon smith-njigba',
  'cmc': 'christian mccaffrey',
  'andres borregales': 'andy borregales',
};

export function createMatchableName(name) {
  if (!name) return '';
  return name
    .toLowerCase()
    .trim()
    .replace(/\./g, '')
    .replace(/\s+(jr|sr|iii|ii|iv|v)$/i, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePlayerName(name) {
  if (!name) return '';
  const lowerName = name.toLowerCase().trim();
  if (CANONICAL_NAME_MAPPINGS[lowerName]) return CANONICAL_NAME_MAPPINGS[lowerName];
  const matchable = createMatchableName(name);
  if (CANONICAL_NAME_MAPPINGS[matchable]) return CANONICAL_NAME_MAPPINGS[matchable];
  return matchable;
}

function levenshtein(str1, str2) {
  const matrix = Array.from({ length: str2.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= str1.length; j += 1) matrix[0][j] = j;
  for (let i = 1; i <= str2.length; i += 1) {
    for (let j = 1; j <= str1.length; j += 1) {
      matrix[i][j] = str2[i - 1] === str1[j - 1]
        ? matrix[i - 1][j - 1]
        : Math.min(matrix[i - 1][j - 1] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j] + 1);
    }
  }
  return matrix[str2.length][str1.length];
}

function closestDistance(query, name) {
  const compactQuery = query.replace(/\s+/g, '');
  const words = name.split(' ').filter(Boolean);
  let best = levenshtein(compactQuery, name.replace(/\s+/g, ''));
  words.forEach(word => {
    best = Math.min(best, levenshtein(compactQuery, word));
  });
  return best;
}

export function searchPlayers(players, query, limit = 6) {
  const normalizedQuery = normalizePlayerName(query);
  if (!normalizedQuery) return [];

  const ranked = [];
  players.forEach(player => {
    const name = normalizePlayerName(player.name);
    const team = normalizePlayerName(player.team);
    let rank = null;

    if (name.startsWith(normalizedQuery) || team.startsWith(normalizedQuery)) rank = 0;
    else if (name.includes(normalizedQuery) || team.includes(normalizedQuery)) rank = 1;
    else if (closestDistance(normalizedQuery, name) <= 2 || closestDistance(normalizedQuery, team) <= 2) rank = 2;

    if (rank !== null) ranked.push({ player, rank, name });
  });

  ranked.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return ranked.slice(0, limit).map(item => item.player);
}
