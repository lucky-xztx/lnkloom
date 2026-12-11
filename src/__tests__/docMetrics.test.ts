import { DOMSerializer, Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeRichMetrics } from '../utils/docMetrics';
import { countWords } from '../utils/markdown';
import * as codec from '../utils/markdownCodec';

const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: { group: 'inline' },
  paragraph: { content: 'inline*', group: 'block', toDOM: () => ['p', 0] },
  heading: { content: 'inline*', group: 'block', attrs: { level: { default: 2 } }, toDOM: (node) => [`h${node.attrs.level}`, 0] },
  codeBlock: { content: 'text*', group: 'block', attrs: { language: { default: null } },
    toDOM: (node) => ['pre', ['code', { class: node.attrs.language ? `language-${node.attrs.language}` : '' }, 0]] },
}, marks: { link: { toDOM: () => ['a', { href: 'https://example.test/target' }, 0] }, strong: { toDOM: () => ['strong', 0] } } });
afterEach(() => vi.restoreAllMocks());

describe('富文本块级指标', () => {
  it('纯文本与代码块冷缓存走无 DOM 快路径，继续计入围栏语言', () => {
    const heading = schema.node('heading', { level: 3 }, schema.text('混排 Example'));
    const prose = schema.node('paragraph', null, schema.text('a--b do-not-split ~c~ 中文'));
    const code = schema.node('codeBlock', { language: 'rust' }, schema.text('fn main() {}\n\n'));
    const doc = schema.node('doc', null, [heading, prose, code]);
    const serialize = vi.spyOn(codec, 'htmlToMarkdown');
    const result = computeRichMetrics(doc);
    expect(serialize).not.toHaveBeenCalled();
    expect(result.headings[0]).toEqual({ level: 3, text: '混排 Example', line: 1 });
    const el = document.createElement('div');
    el.append(DOMSerializer.fromSchema(schema).serializeFragment(doc.content));
    expect(result.wordCount).toBe(countWords(codec.htmlToMarkdown(el.innerHTML, true)));
  });
  it('只重算变化的块，字数仍由保存使用的 Markdown 语义决定', () => {
    const heading = schema.node('heading', null, schema.text('中文', [schema.mark('strong')]));
    const paragraph = schema.node('paragraph', null, schema.text('link', [schema.mark('link')]));
    const codeBlock = schema.node('codeBlock', { language: 'js' }, schema.text('const x = 1;'));
    const doc = schema.node('doc', null, [heading, paragraph, codeBlock]);
    const serialize = vi.spyOn(codec, 'htmlToMarkdown');
    const initial = computeRichMetrics(doc);
    expect(serialize).toHaveBeenCalledTimes(2);
    expect(initial.headings[0]).toMatchObject({ level: 2, text: '**中文**' });
    const state = EditorState.create({ doc });
    const next = state.apply(state.tr.insertText('增加 ', heading.nodeSize + 3));
    serialize.mockClear();
    const changed = computeRichMetrics(next.doc);
    expect(serialize).toHaveBeenCalledTimes(1);
    expect(changed.headings[0]).toBe(initial.headings[0]);
    const container = document.createElement('div');
    container.append(DOMSerializer.fromSchema(schema).serializeFragment(next.doc.content));
    expect(changed.wordCount).toBe(countWords(codec.htmlToMarkdown(container.innerHTML, true)));
  });
});
