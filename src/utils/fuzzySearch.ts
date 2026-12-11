function normalize(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase();
}

export function scoreMatch(query: string, label: string, aliases: readonly string[] = []): number {
  const term = normalize(query);
  if (!term) return 1;
  const target = normalize(label);
  const candidates = aliases.map(normalize);
  if (target === term) return 1000;
  if (target.startsWith(term)) return 900;
  if (candidates.includes(term)) return 800;
  if (candidates.some((alias) => alias.startsWith(term))) return 700;
  if (target.includes(term)) return 600;
  if (candidates.some((alias) => alias.includes(term))) return 500;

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
