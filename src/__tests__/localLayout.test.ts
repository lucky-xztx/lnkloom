import { describe, expect, it } from 'vitest';
import { diagnoseLocalLayout, diffLocalLayout, formatLocalLayout } from '../utils/localLayout';

describe('local Markdown layout', () => {
  it('repairs top-level compact headings and extra separator lines idempotently', () => {
    const source = '#Draft\n\n\t \n\n##   Chapter\n###小节\n\nA  spaced paragraph.\n';
    const expected = '# Draft\n\n## Chapter\n### 小节\n\nA  spaced paragraph.\n';
    expect(formatLocalLayout(source)).toBe(expected);
    expect(formatLocalLayout(expected)).toBe(expected);
    expect(formatLocalLayout(source, 'clean-only')).toBe('#Draft\n\n## Chapter\n###小节\n\nA  spaced paragraph.\n');
  });

  it('leaves normalized, empty, and structurally ambiguous input alone', () => {
    for (const source of ['', '\uFEFF', '# Good\n\nBody.\n', 'body text\n#tag\n#other', '#Setext title\n---\n', '#Keep hard break  \nNext line', '#123\nText', '#######invalid\n']) {
      expect(formatLocalLayout(source)).toBe(source);
    }
  });

  it('preserves BOM, line endings, and the original final newline status', () => {
    const source = '\uFEFF#Title\r\n\r\n \r\nbody\r\n\r\n\n##Second\rfinal';
    expect(formatLocalLayout(source)).toBe('\uFEFF# Title\r\n\r\nbody\r\n\r\n\n## Second\rfinal');
    expect(formatLocalLayout('#Title\r\r\rBody\r')).toBe('# Title\r\rBody\r');
    expect(formatLocalLayout('A\r \n \nB')).toBe('A\r \nB');
  });

  it('preserves YAML, TOML, footnotes, hard breaks, links, images, and definitions', () => {
    const yaml = '---\r\ntitle: Example\r\nnotes: |\r\n  #no edit\r\n  \r\n  \r\n  body\r\n...\r\n';
    const toml = '+++\nnotes = """\n#no edit\n\n\nbody\n"""\n+++\n';
    const opaque = [
      'Line with a hard break  \nAnother hard break\\\nNext line.',
      '![alt text](images/plot%20one.png "title") [the link](https://example.test/a?q=1#frag)',
      '[ref]: <https://example.test/resource>\n  "Keep this title"',
      '[^foot]: Note text\n\n\n    #Literal code',
      'Heading with [reference][ref]',
    ].join('\n\n\n');
    expect(formatLocalLayout(`${yaml}\r\n#Title\r\n\r\n${opaque}`)).toBe(`${yaml}\r\n# Title\r\n\r\n${opaque}`);
    expect(formatLocalLayout(`${toml}\n#Title\n\n${opaque}`)).toBe(`${toml}\n# Title\n\n${opaque}`);
    expect(formatLocalLayout('---\ntitle: malformed\n\n#No edit')).toBe('---\ntitle: malformed\n\n#No edit');
  });

  it('preserves fenced, indented, and math blocks, including fence lookalikes', () => {
    const literals = [
      '````mermaid\n#Do not edit\n```\n    ````\n\t````\n- ````\n\n\n#Still literal\n`````',
      '~~~text\n#Literal\n \n \n#Literal too\n~~~',
      '$$\nx + $$\n\n\n#Literal math\n$$',
      '\\[\nx-y\n\n\n#Literal math\n\\]',
      '    #Indented code\n\n\n    echo preserve',
    ].join('\n\n');
    expect(formatLocalLayout(`${literals}\n\n#Outside\n`)).toBe(`${literals}\n\n# Outside\n`);
    expect(formatLocalLayout('#First\n\n```js\n\n\n#Untouched')).toBe('# First\n\n```js\n\n\n#Untouched');
  });

  it('preserves HTML, embeds, lists, callouts, and directive containers', () => {
    const literals = [
      '<div class="widget"><!-- note -->\n<div>\n#Do not edit\n</div>\n\n\n#Still HTML\n</div>',
      '<iframe\n  src="https://example.test"\n>\n#Embed content\n\n\n#Keep intact\n</iframe>',
      '<!--\n#Inside comment\n\n\n#Still comment\n-->',
      '> [!NOTE]\n> #Quoted\n>\n>\n> ```md\n> ##Fenced quote\n> ```',
      '-   [x] Preserve task marker\n  lazy continuation\n\n\n    - Child item\n\n\n- [ ] Second item',
      '- ```md\n  #Literal list code\n\n\n  #More list code\n  ```',
      '::: note\n#Directive body\n\n\n#Preserve these lines\n:::',
    ].join('\n\n');
    expect(formatLocalLayout(`${literals}\n\n#Outside`)).toBe(`${literals}\n\n# Outside`);
  });
});

describe('local Markdown diagnosis', () => {
  it('chooses among meeting, study, technical, and general article presets', () => {
    expect(diagnoseLocalLayout('# 会议纪要\n\n## 行动项\n- [ ] 提交草稿')).toBe('meeting-brief');
    expect(diagnoseLocalLayout('#Study Guide\n\n## Key concepts\n\n$$\nx^2\n$$')).toBe('study-summary');
    expect(diagnoseLocalLayout('# API reference\n\n```ts\nconsole.log(42);\n```')).toBe('tech-note');
    expect(diagnoseLocalLayout('```python\nprint(42)\n```')).toBe('tech-note');
    expect(diagnoseLocalLayout('# A walk on the river\n\nSome ordinary prose.')).toBe('article');
  });

  it('ignores suggestive words in protected text and does not treat diagrams as code', () => {
    expect(diagnoseLocalLayout('---\ntitle: API installation\n---\n\n<!--\n# Meeting minutes\n-->\n\n```mermaid\n# Key Concepts\n```')).toBe('article');
  });
});

describe('local layout diff', () => {
  it('reports aligned context and counts line insertions and removals', () => {
    expect(diffLocalLayout('before\n#Title\n\n\nBody\n', 'before\n# Title\n\nBody\n')).toEqual({
      lines: [
        { type: 'equal', text: 'before' },
        { type: 'remove', text: '#Title' },
        { type: 'remove', text: '' },
        { type: 'add', text: '# Title' },
        { type: 'equal', text: '' },
        { type: 'equal', text: 'Body' },
      ],
      truncated: false,
      added: 1,
      removed: 2,
    });
    expect(diffLocalLayout('untouched\n', 'untouched\n')).toEqual({ lines: [], truncated: false, added: 0, removed: 0 });
    expect(diffLocalLayout('last', 'last\n')).toMatchObject({ added: 1, removed: 1 });
    expect(diffLocalLayout('', 'first\n')).toMatchObject({ added: 1, removed: 0 });
  });

  it('retains the exact diff for a small change inside a long document', () => {
    const context = Array.from({ length: 1_100 }, (_, i) => `Context ${i}\n`).join('');
    expect(diffLocalLayout(`${context}Old\n${context}`, `${context}New\n${context}`)).toMatchObject({ added: 1, removed: 1, truncated: false });
  });

  it('bounds expensive rewrites and unusually long individual preview lines', () => {
    const before = 'before\n'.repeat(900);
    const after = 'after\n'.repeat(900);
    const diff = diffLocalLayout(before, after);
    expect(diff).toMatchObject({ truncated: true, added: 900, removed: 900 });
    expect(diff.lines.length).toBeLessThanOrEqual(240);
    expect(diff.lines.some((line) => line.type === 'add')).toBe(true);
    expect(diff.lines.some((line) => line.type === 'remove')).toBe(true);
    expect(diffLocalLayout('x'.repeat(5_000), 'y'.repeat(5_000)).lines.every(({ text }) => text.length <= 500)).toBe(true);
    expect(diffLocalLayout('x'.repeat(2_000_001), '')).toMatchObject({ truncated: true, lines: [] });
    expect(diffLocalLayout('\n'.repeat(20_001), '')).toMatchObject({ truncated: true, lines: [] });
  });
});
