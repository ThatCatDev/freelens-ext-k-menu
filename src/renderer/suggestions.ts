/**
 * Orders autocomplete values for a typed query: an exact match first, then the
 * values that start with the query, then the ones that contain it, each group
 * alphabetically. Typing "Pod" offers "Pod" before "HorizontalPodAutoscaler".
 */
export function rankSuggestions(values: Iterable<string>, query: string, limit: number): string[] {
  const needle = query.toLowerCase();
  const rank = (value: string) => {
    const lower = value.toLowerCase();

    if (lower === needle) return 0;
    if (lower.startsWith(needle)) return 1;
    return 2;
  };

  return Array.from(new Set(values))
    .filter((value) => value.toLowerCase().includes(needle))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .slice(0, limit);
}
