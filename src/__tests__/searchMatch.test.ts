import { describe, expect, it } from 'vitest';
import { compileSearchPattern, defaultSearch, findTextMatches, formatReplacement, type SearchOptions } from '../utils/searchMatch';

function pattern(query: string, options: Partial<SearchOptions> = {}) {
  const { regex, error } = compileSearchPattern({ ...defaultSearch, ...options, query });
  if (!regex) throw new Error(error ?? 'missing pattern');
  return regex;
}

describe('document matching', () => {
  it('matches literal punctuation and honors case sensitivity', () => {
    const literal = '.*+?^${}()|[]\\';
    const { matches } = findTextMatches(`a${literal}z`, pattern(literal));
    expect(matches).toMatchObject([{ start: 1, end: 1 + literal.length, text: literal }]);
    expect(findTextMatches('Note NOTE note', pattern('note')).matches).toHaveLength(3);
    expect(findTextMatches('Note NOTE note', pattern('note', { caseSensitive: true })).matches).toHaveLength(1);
  });

  it('uses exterior Unicode word boundaries, including combining marks and connectors', () => {
    const words = { wholeWord: true };
    expect(findTextMatches('cat cat_a cat2 cat中 (cat) cat\u200D!', pattern('cat', words)).matches.map(({ start }) => start)).toEqual([0, 21]);
    expect(findTextMatches('汉字，汉；汉A', pattern('汉', words)).matches.map(({ start }) => start)).toEqual([3]);
    expect(findTextMatches('é É é\u0301 pré', pattern('é', words)).matches).toHaveLength(2);
    expect(findTextMatches('(a+b) a+b2 aa+b', pattern('a+b', words)).matches).toHaveLength(1);
  });

  it('expands named and numbered captures and leaves literal replacement text untouched', () => {
    const [first, second] = findTextMatches('ab a', pattern('(?<part>a)(b)|a', { useRegex: true })).matches;
    expect(formatReplacement(first, '$&/$1/$<part>/$$/$2/$12/$9', true)).toBe('ab/a/a/$/b/a2/$9');
    expect(formatReplacement(second, '$2/$<missing>', true)).toBe('/');
    expect(formatReplacement(first, '$&-$1-$$', false)).toBe('$&-$1-$$');
  });

  it.each(['(?=a)', '(?<!a)', '(a)\\1', '(a+)+', 'a+b*', 'x'.repeat(201)])('rejects unsupported expressions: %s', (query) => {
    expect(compileSearchPattern({ ...defaultSearch, query, useRegex: true })).toMatchObject({ regex: null, error: expect.any(String) });
  });

  it('advances zero-width matches by code point and reports truncated results', () => {
    const empty = pattern('(?:)', { useRegex: true });
    expect(findTextMatches('😀a', empty).matches.map(({ start, end }) => [start, end])).toEqual([[0, 0], [2, 2], [3, 3]]);
    expect(findTextMatches('aaa', pattern('a'), 2)).toMatchObject({ matches: [{ start: 0 }, { start: 1 }], truncated: true });
    expect(findTextMatches('aa', pattern('a'), 2).truncated).toBe(false);
  });
});
