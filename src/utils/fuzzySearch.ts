export function normalizeQuery(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase();
}

type SearchItem = { label: string; aliases: readonly string[] };
export function prepareSearchItems<T extends { value: string; label: string; keywords?: readonly string[] }>(options: readonly T[]): (SearchItem & { option: T })[] {
  return options.map((option) => ({
    option,
    label: normalizeQuery(option.label),
    aliases: [normalizeQuery(option.value), ...(option.keywords ?? []).map(normalizeQuery)],
  }));
}

export function scorePreparedMatch(term: string, { label: target, aliases }: SearchItem): number {
  if (!term) return 1;
  if (target === term) return 1000;
  if (target.startsWith(term)) return 900;
  if (aliases.includes(term)) return 800;
  if (aliases.some((alias) => alias.startsWith(term))) return 700;
  if (target.includes(term)) return 600;
  if (aliases.some((alias) => alias.includes(term))) return 500;

  let next = 0;
  let spread = 0;
  for (const character of term) {
    const found = target.indexOf(character, next);
    if (found === -1) return 0;
    spread += found - next;
    next = found + character.length;
  }
  return 400 - Math.min(spread, 350);
}

export function scoreMatch(query: string, label: string, aliases: readonly string[] = []): number {
  const term = normalizeQuery(query);
  return term ? scorePreparedMatch(term, { label: normalizeQuery(label), aliases: aliases.map(normalizeQuery) }) : 1;
}
