import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import fc from 'fast-check';
import { common, createLowlight } from 'lowlight';
import { marked } from 'marked';
import { expect, it } from 'vitest';
import { extractInlineImageSpans, extractLocalImageSources, rewriteImageDestinations } from '../utils/documentExport';
import { createIncrementalHighlightPlugin } from '../utils/incrementalHighlight';
import { visitContent } from '../utils/markdown';
import { extractDraftImageTokens, richTextIssue } from '../utils/markdownCodec';
import { richTextMatches } from '../utils/richSearchPlugin';
import { advanceSpring } from '../utils/spring';

const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: { group: 'inline' },
  paragraph: { group: 'block', content: 'inline*' },
  codeBlock: { group: 'block', content: 'text*', code: true, attrs: { language: { default: 'js' } } },
} });
const text = fc.array(fc.constantFrom('中', 'a', '🚀', 'Ａ', 'ab', 'á', ' ', 'α'), { maxLength: 12 }).map(s => s.join(''));

it('嵌套列表、引用和表格的遍历顺序与 Markdown 解析器一致', () => {
  const block = fc.constantFrom('# 示例', '1. **标题**\n   - 子项', '> 折行\n> [网站](https://example.org)',
    '```ts\nlet n = 0\n```', '|甲|乙|\n|---|---|\n|1|**2**|', '普通段落 *Em*');
  fc.assert(fc.property(fc.array(block, { maxLength: 12 }), fragments => {
    const tokens = marked.lexer(fragments.join('\n\n'));
    const expected: string[] = [], actual: string[] = [];
    marked.walkTokens(tokens, token => { expected.push(token.raw); });
    visitContent(tokens, token => actual.push(token.raw));
    expect(actual).toEqual(expected);
  }));
});

it('折叠标题、正文、脚注和提示框中的链接与图片都经过检查', () => {
  const templates = ['<details>\n<summary>ITEM</summary>\n\n正文\n\n</details>',
    '<details><summary>标题</summary>\n\nITEM\n\n</details>', '[^id]: ITEM', '> [!NOTE]\n> ITEM'];
  fc.assert(fc.property(fc.constantFrom(...templates), fc.nat(), (template, id) => {
    expect(richTextIssue(template.replace('ITEM', '[链接](javascript:noop)'))).toBeTruthy();
    expect(extractDraftImageTokens(template.replace('ITEM', `![图](inkloom-draft://${id}.png)`))).toEqual([`${id}.png`]);
  }));
});

it('任何编辑或匹配上限变化后，继续查找与独立逐段查找一致', () => {
  fc.assert(fc.property(fc.array(text, { minLength: 1, maxLength: 10 }), fc.integer({ min: 0, max: 20 }), (lines, limit) => {
    const regex = /a|中|🚀/gu;
    for (const content of [lines, ['a🚀', ...lines]]) {
      const doc = schema.node('doc', null, content.map(s => schema.node('paragraph', null, s ? schema.text(s) : undefined)));
      let offset = 1;
      const expected = content.flatMap(s => {
        const starts = Array.from(s.matchAll(/a|中|🚀/gu), m => offset + m.index);
        offset += s.length + 2;
        return starts;
      });
      for (const cap of [1000, 1000, limit, 1000]) {
        const result = richTextMatches(doc, regex, cap);
        expect(result.matches.map(hit => hit.start)).toEqual(expected.slice(0, cap));
        expect(result.truncated).toBe(expected.length > cap);
      }
    }
  }));
});

it('随机插入、删除、改语言和批量修改后，增量高亮等于从零重建', () => {
  const lowlight = createLowlight(common);
  const plugin = () => createIncrementalHighlightPlugin({ name: 'codeBlock', lowlight, defaultLanguage: null });
  const initial = schema.node('doc', null, ['codeBlock', 'paragraph', 'codeBlock'].map(type =>
    schema.node(type, null, schema.text('const x = 12;'))));
  const edits = fc.array(fc.record({
    block: fc.integer({ min: 0, max: 2 }), insert: fc.constantFrom('return ', 'x', '3', '', '"', '中文'),
    at: fc.nat(), action: fc.constantFrom('edit', 'toggle', 'batch', 'language'),
  }), { minLength: 1, maxLength: 12 });
  fc.assert(fc.property(edits, operations => {
    const live = plugin();
    let state = EditorState.create({ doc: initial, plugins: [live] });
    for (const { block, insert, at, action } of operations) {
      const { doc, tr } = state;
      const node = doc.child(block);
      const pos = doc.resolve(0).posAtIndex(block);
      const start = pos + 1 + at % (node.content.size + 1);
      if (action === 'toggle') tr.setBlockType(pos + 1, pos + 1, schema.nodes[node.type.name === 'paragraph' ? 'codeBlock' : 'paragraph']);
      else if (action === 'language' && node.type.name === 'codeBlock') tr.setNodeAttribute(pos, 'language', at % 2 ? 'python' : 'unknown');
      else {
        tr.insertText(insert, start, Math.min(start + 1, pos + 1 + node.content.size));
        if (action === 'batch') tr.insertText('let ', 1);
      }
      state = state.apply(tr);
    }
    const fresh = plugin();
    const rebuilt = EditorState.create({ doc: state.doc, plugins: [fresh] });
    expect(live.getState(state)!.find()).toEqual(fresh.getState(rebuilt)!.find());
  }));
});

it('图片改写只改变实际行内图片，保留示例、转义、嵌套标签和换行', () => {
  const fragments = [
    ['![图](PATH)', true], ['`![图](PATH)`', false], ['\\![图](PATH)', false],
    ['[链接](PATH)', false], ['```md\n![图](PATH)\n```', false], ['> ![图](<PATH> "图")', true],
    ['![外层 ![图](PATH)](./outer.png)', false], ['- [![图](PATH)](https://example.org)', true],
  ] as const;
  fc.assert(fc.property(fc.array(fc.constantFrom(...fragments), { maxLength: 15 }), fc.boolean(), text, (blocks, crlf, prefix) => {
    const src = './图片/a.png', next = './assets/b.png';
    const render = (replace: boolean) => [prefix, ...blocks.map(([raw, real]) => raw.replace('PATH', replace && real ? next : src))]
      .join('\n\n').replaceAll('\n', crlf ? '\r\n' : '\n');
    const markdown = render(false);
    const spans = extractInlineImageSpans(markdown);
    expect(spans.every(s => markdown.slice(s.start, s.end) === s.src)).toBe(true);
    expect(extractLocalImageSources(markdown).includes(src)).toBe(blocks.some(([, real]) => real));
    expect(rewriteImageDestinations(markdown, { [src]: next })).toBe(render(true));
  }));
});

it('弹簧在任意帧间隔拆分后仍保持同一位置和速度', () => {
  const seconds = fc.integer({ min: 0, max: 500 }).map(ms => ms / 1000);
  fc.assert(fc.property(seconds, seconds, fc.integer({ min: -20, max: 20 }), fc.boolean(), (a, b, velocity, reverse) => {
    const one = { position: .42, velocity }, split = { ...one };
    const target = Number(reverse);
    advanceSpring(one, target, a + b, 19, .72);
    advanceSpring(split, target, a, 19, .72);
    advanceSpring(split, target, b, 19, .72);
    expect(split.position).toBeCloseTo(one.position, 10);
    expect(split.velocity).toBeCloseTo(one.velocity, 10);
  }));
});
