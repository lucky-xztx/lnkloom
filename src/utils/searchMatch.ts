export interface SearchOptions { query: string; caseSensitive: boolean; wholeWord: boolean; useRegex: boolean }
export interface MatchRange { start: number; end: number; text: string; captures: readonly (string | undefined)[]; groups?: Record<string, string | undefined> }
export const defaultSearch: SearchOptions = { query: '', caseSensitive: false, wholeWord: false, useRegex: false };
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = '[\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\p{Join_Control}]';

function isRestrictedPattern(query: string): boolean {
  // The synchronous editor matcher accepts a deliberately small subset. No lookarounds,
  // backreferences, or repeated groups; only one variable-width repeat per expression.
  let inClass = false;
  let repeats = 0;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (ch === '\\') {
      if (!inClass && /[1-9k]/.test(query[i + 1] ?? '')) return true;
      if (['p', 'P'].includes(query[i + 1] ?? '') && query[i + 2] === '{') {
        const end = query.indexOf('}', i + 3);
        if (end >= 0) { i = end; continue; }
      }
      i++; continue;
    }
    if (ch === '[' && !inClass) { inClass = true; continue; }
    if (ch === ']' && inClass) { inClass = false; continue; }
    if (inClass) continue;
    if (ch === '(' && query[i + 1] === '?') {
      if (/^\(\?(?:[=!]|<[=!])/.test(query.slice(i))) return true;
      if (query[i + 2] === ':') { i += 2; continue; }
      if (query[i + 2] === '<') {
        const end = query.indexOf('>', i + 3);
        if (end >= 0) { i = end; continue; }
      }
    }
    if (ch === '{') {
      const count = /^\{(\d+)(?:,(\d*)?)?\}/.exec(query.slice(i));
      if (count) {
        if (query[i - 1] === ')' || Number(count[1]) > 1024 || Number(count[2] || 0) > 1024) return true;
        if (count[0].includes(',') && ++repeats > 1) return true;
        i += count[0].length - 1;
      }
    } else if (ch === '*' || ch === '+' || ch === '?') {
      if (ch === '?' && /[*+?}]/.test(query[i - 1] ?? '')) continue;
      if (query[i - 1] === ')' || ++repeats > 1) return true;
    }
  }
  return false;
}

export function compileSearchPattern(options: SearchOptions): { regex: RegExp | null; error: string | null } {
  const query = options.query;
  if (!query) return { regex: null, error: null };
  if (query.length > (options.useRegex ? 200 : 2048) || (options.useRegex && isRestrictedPattern(query))) {
    return { regex: null, error: '当前文档只支持简易正则。请缩短表达式，避免重复分组、多个不定量词、环视和反向引用。' };
  }
  const input = options.useRegex ? query : escapeRegex(query);
  const pattern = options.wholeWord ? `(?<!${word})(?:${input})(?!${word})` : input;
  try { return { regex: new RegExp(pattern, options.caseSensitive ? 'gmu' : 'gimu'), error: null }; }
  catch { return { regex: null, error: '正则表达式格式不正确。' }; }
}

export function findTextMatches(text: string, regex: RegExp, maxMatches = 5000, deadline = performance.now() + 25): { matches: MatchRange[]; truncated: boolean } {
  regex.lastIndex = 0;
  const matches: MatchRange[] = [];
  while (performance.now() < deadline) {
    const current = regex.exec(text);
    if (!current) return { matches, truncated: false };
    if (matches.length >= maxMatches) break;
    const end = current.index + current[0].length;
    matches.push({ start: current.index, end, text: current[0], captures: current.slice(1), groups: current.groups });
    if (!current[0].length) regex.lastIndex = end + ((text.codePointAt(end) ?? 0) > 0xffff ? 2 : 1);
  }
  return { matches, truncated: true };
}

export function formatReplacement(match: MatchRange, replacement: string, useRegex: boolean): string {
  if (!useRegex) return replacement;
  return replacement.replace(/\$(\$|&|\d{1,2}|<[\w]+>)/g, (full, part: string) => {
    if (part === '$') return '$';
    if (part === '&') return match.text;
    if (part.startsWith('<')) return match.groups ? match.groups[part.slice(1, -1)] ?? '' : full;
    const index = Number(part);
    if (index > 0 && index <= match.captures.length) return match.captures[index - 1] ?? '';
    const first = Number(part[0]);
    if (part.length > 1 && first > 0 && first <= match.captures.length) return (match.captures[first - 1] ?? '') + part.slice(1);
    return full;
  });
}
