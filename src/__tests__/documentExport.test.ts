import { describe, expect, it, vi } from 'vitest';
import {
  buildPrintBody, downloadTextFile, extractInlineImageSpans, extractLocalImageSources, markdownToExportDocument,
  markdownToPlainText, markdownToStandaloneHtml, rewriteImageDestinations,
} from '../utils/documentExport';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7FoAAAAASUVORK5CYII=';
const draft = 'inkloom-draft://paste-7.png';
const sample = [
  '# Heading', '', '**Bold** and *italic*, <u>underlined</u>, ~~strike~~, ==highlight==, H~2~O, x^2^.', '',
  '3. first', '   - nested', '4. second', '', '- [x] finished', '- [ ] undone', '',
  '> A quote', '> with a second line', '', '```js', '  const one = 1;', '```', '',
  '| Column | Other |', '| --- | --- |', '| red | **blue** |', '', '---', '',
  '![Photo](./assets/photo.png)', '', 'More [text](https://example.com) with ![icon](./assets/icon.png).',
].join('\n');

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('document export', () => {
  it('writes a standalone styled document with only safe embedded images', async () => {
    const resolve = vi.fn(async (src: string) => {
      if (src === './ref.png') return 'data:image/svg+xml;base64,PHN2Zz4=';
      if (src === './missing.png') throw new Error('missing');
      return png;
    });
    const markdown = [
      sample, '', `![draft](${draft}) ![inline](${png}) ![repeat](./assets/photo.png)`, '',
      '![Remote](https://remote.invalid/img.png) ![SVG](data:image/svg+xml;base64,PHN2Zz4=) ![gone](./missing.png)', '',
      '![reference][image]', '', '[image]: ./ref.png', '',
      '<script>window.bad = 1</script>', '', '<iframe src="https://frame.invalid"></iframe>', '',
      '<img alt="event" src="https://event.invalid/p.png" onerror="window.bad = 2" srcset="https://set.invalid/a.png 2x">', '',
      '<a href="javascript:alert(1)" onclick="alert(2)">evil</a>', '',
      '<link rel="prefetch" href="https://prefetch.invalid"><meta http-equiv="refresh" content="url=https://redirect.invalid">',
    ].join('\n');
    const html = await markdownToStandaloneHtml(markdown, 'A&B </title><script>bad</script>', resolve);
    const doc = parse(html);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(doc.title).toBe('A&B </title><script>bad</script>');
    expect(doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toContain('img-src data:');
    expect(doc.querySelector('head style')?.textContent).toContain('@media print');
    expect(doc.querySelector('article h1')?.textContent).toBe('Heading');
    expect(doc.querySelector('pre code .hljs-keyword')?.textContent).toBe('const');
    expect(doc.querySelector('pre code')?.textContent).toBe('  const one = 1;');
    expect(doc.querySelector('table td strong')?.textContent).toBe('blue');
    expect(doc.querySelector('.export-task-mark')?.textContent?.trim()).toBe('☑');
    expect([...doc.querySelectorAll('img')].map((el) => el.getAttribute('src'))).toEqual(Array(5).fill(png));
    expect(resolve.mock.calls.map(([src]) => src)).toEqual(['./assets/photo.png', './assets/icon.png', draft, './missing.png', './ref.png']);
    expect(doc.querySelector('script,iframe,link,[onclick],[onerror],[srcset],a[href^="javascript:"],meta[http-equiv="refresh"]')).toBeNull();
    expect(doc.body.textContent).toContain('Remote SVG gone');
    expect(doc.body.textContent).toContain('reference');
    expect(html).not.toContain('https://remote.invalid');
  });

  it('creates printable markup without activating raw content or reading unsupported paths', async () => {
    const load = vi.fn(async () => png);
    const html = await buildPrintBody([
      '![parent](../outside.png)', '![encoded](./%2e%2e/outside.png)',
      '![slash](./abc%2Foutside.png)', '![absolute](/outside.png)', '![device](./%4e%55%4c.png)',
      '![external](https://outside.invalid/track.png)', '![file](file:///outside.png)', '', '<svg onload="bad()"></svg>',
    ].join('\n'), load);
    expect(html).toMatch(/^<article class="export-document">/);
    expect(parse(html).querySelector('img,svg')).toBeNull();
    expect(parse(html).body.textContent).toContain('parent');
    expect(load).not.toHaveBeenCalled();
  });

  it('emits typed Word blocks and marked runs without markup artifacts', () => {
    const doc = markdownToExportDocument(sample, 'Example');
    expect(doc.title).toBe('Example');
    expect(doc.blocks[0]).toEqual({ type: 'heading', level: 1, runs: [{ text: 'Heading' }] });
    expect(doc.blocks[1]).toMatchObject({ type: 'paragraph' });
    if (doc.blocks[1].type !== 'paragraph') throw new Error('missing paragraph');
    expect(doc.blocks[1].runs).toEqual(expect.arrayContaining([
      { text: 'Bold', bold: true }, { text: 'italic', italic: true }, { text: 'underlined', underline: true },
      { text: 'strike', strike: true }, { text: 'highlight', highlight: true }, { text: '2', sub: true }, { text: '2', sup: true },
    ]));
    expect(doc.blocks.filter(({ type }) => type === 'listItem')).toEqual([
      { type: 'listItem', level: 0, ordered: true, number: 3, runs: [{ text: 'first' }] },
      { type: 'listItem', level: 1, ordered: false, runs: [{ text: 'nested' }] },
      { type: 'listItem', level: 0, ordered: true, number: 4, runs: [{ text: 'second' }] },
      { type: 'listItem', level: 0, ordered: false, checked: true, runs: [{ text: 'finished' }] },
      { type: 'listItem', level: 0, ordered: false, checked: false, runs: [{ text: 'undone' }] },
    ]);
    expect(doc.blocks).toEqual(expect.arrayContaining([
      { type: 'quote', runs: [{ text: 'A quote\nwith a second line' }] },
      { type: 'codeBlock', language: 'js', text: '  const one = 1;' },
      { type: 'table', rows: [[[{ text: 'Column' }], [{ text: 'Other' }]], [[{ text: 'red' }], [{ text: 'blue', bold: true }]]] },
      { type: 'horizontalRule' }, { type: 'image', alt: 'Photo', src: './assets/photo.png' },
      { type: 'paragraph', runs: [
        { text: 'More ' }, { text: 'text', link: 'https://example.com' }, { text: ' with ' },
        { text: 'icon', src: './assets/icon.png' }, { text: '.' },
      ] },
    ]));
  });

  it('keeps readable list, quote, code, table and image text in plain text output', () => {
    const text = markdownToPlainText(sample);
    expect(text).toContain('Heading\n\nBold and italic, underlined, strike, highlight, H2O, x2.');
    expect(text).toContain('3. first\n  - nested\n4. second\n- [x] finished\n- [ ] undone');
    expect(text).toContain('> A quote\n> with a second line\n\n  const one = 1;');
    expect(text).toContain('Column\tOther\nred\tblue');
    expect(text).toContain('Photo\n\nMore text with icon.');
  });
});

describe('image destinations in the source document', () => {
  const source = [
    '\uFEFF![exact](./assets/a.png "title")', '',
    'An inline `![exact](./assets/a.png "title")` example and real ![exact](./assets/a.png "title")', '',
    'A multiline `code', '![exact](./assets/a.png "title")', 'span`.', '',
    String.raw`\![exact](./assets/a.png "title") [ordinary](./assets/a.png)`, '',
    '```md', '![exact](./assets/a.png "title")', '```', '',
    '    ![exact](./assets/a.png "title")', '',
    '> ![angle](<./folder/name with space.png> "Caption")', '',
    '[![linked](./assets/a.png)](https://example.com)', '',
    '1. Nested', '', '   - ![exact](./assets/a.png "title")', '   - ![balanced](./image(1).png)', '',
    '![reference][asset]', '', '[asset]: ./only-reference.png', '',
    `![draft](${draft}) ![remote](https://example.com/photo.png) ![inline](${png})`, '',
    '![outside](../outside.png) ![protocol-relative](//evil.test/a.png) ![alias](./%2e%2e/a.png)',
  ].join('\r\n');

  it('extracts unique local inline image destinations only', () => {
    expect(extractLocalImageSources(source)).toEqual(['./assets/a.png', './folder/name with space.png', './image(1).png']);
  });

  it('reports UTF-16 positions for actual nested and draft images in a CRLF snapshot', () => {
    const image = '![图](./nested.png)';
    const prefix = `\uFEFF😀 \`示例\r\n${image}\`\r\n\r\n- first\r\n  - second\r\n    - ![图](`;
    const suffix = `)\r\n\r\n![草稿](`;
    const relative = './nested.png';
    const text = `${prefix}${relative}${suffix}${draft})`;
    const draftStart = prefix.length + relative.length + suffix.length;
    expect(extractInlineImageSpans(text)).toEqual([
      { src: relative, start: prefix.length, end: prefix.length + relative.length },
      { src: draft, start: draftStart, end: draftStart + draft.length },
    ]);
  });

  it('does not treat an image spelling inside alt text as a rendered image', () => {
    const nested = `![Outer ![Inner](./inner.png)](./outer.png)`;
    expect(extractLocalImageSources(nested)).toEqual(['./outer.png']);
    expect(rewriteImageDestinations(`${nested}\n\n![Inner](./inner.png)`, { './inner.png': './new.png' }))
      .toBe(`${nested}\n\n![Inner](./new.png)`);
  });

  it('edits only actual image destination spans in the current source', () => {
    const result = rewriteImageDestinations(source, {
      './assets/a.png': './new/a.png', './folder/name with space.png': './new/b & c.png',
      './image(1).png': './new/image(1).png', [draft]: './new/d.png', './only-reference.png': './no.png',
    });
    expect(result).toContain('\uFEFF![exact](./new/a.png "title")\r\n');
    expect(result).toContain('`![exact](./assets/a.png "title")` example and real ![exact](./new/a.png "title")');
    expect(result).toContain('`code\r\n![exact](./assets/a.png "title")\r\nspan`');
    expect(result).toContain(String.raw`\![exact](./assets/a.png "title") [ordinary](./assets/a.png)`);
    expect(result).toContain('```md\r\n![exact](./assets/a.png "title")\r\n```');
    expect(result).toContain('    ![exact](./assets/a.png "title")');
    expect(result).toContain('> ![angle](<./new/b%20%26%20c.png> "Caption")');
    expect(result).toContain('[![linked](./new/a.png)](https://example.com)');
    expect(result).toContain('   - ![exact](./new/a.png "title")\r\n   - ![balanced](./new/image%281%29.png)');
    expect(result).toContain('[asset]: ./only-reference.png');
    expect(result).toContain('![draft](./new/d.png)');
    expect(rewriteImageDestinations(source, new Map([['./assets/a.png', 'https://evil.test/a.png']]))).toBe(source);
  });
});

it('creates one browser download and releases its object URL', () => {
  vi.useFakeTimers();
  const url = window.URL;
  const create = vi.fn(() => 'blob:https://example.test/test');
  const revoke = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends url {}, { createObjectURL: create, revokeObjectURL: revoke }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.isConnected).toBe(true);
    expect(this.download).toBe('notes.txt');
    expect(this.href).toBe('blob:https://example.test/test');
  });
  try {
    expect(create).not.toHaveBeenCalled();
    downloadTextFile('notes.txt', 'Some notes', 'text/plain;charset=utf-8');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: 'text/plain;charset=utf-8', size: 10 }));
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download="notes.txt"]')).toBeNull();
    vi.runOnlyPendingTimers();
    expect(revoke).toHaveBeenCalledWith('blob:https://example.test/test');
  } finally { click.mockRestore(); vi.unstubAllGlobals(); vi.useRealTimers(); }
});
