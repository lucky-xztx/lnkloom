import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { common, createLowlight } from 'lowlight';
import { describe, expect, it, vi } from 'vitest';
import { createIncrementalHighlightPlugin } from '../utils/incrementalHighlight';

const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: { group: 'inline' },
  paragraph: { group: 'block', content: 'inline*' },
  codeBlock: { group: 'block', content: 'text*', code: true, attrs: { language: { default: null } } },
} });
const code = (src: string, language = 'javascript') => schema.node('codeBlock', { language }, schema.text(src));
const paragraph = (text: string) => schema.node('paragraph', null, schema.text(text));
function setup() {
  const lowlight = createLowlight(common);
  const highlight = vi.fn(lowlight.highlight);
  const plugin = createIncrementalHighlightPlugin({ name: 'codeBlock', lowlight: { ...lowlight, highlight }, defaultLanguage: null });
  const prose = paragraph('正文段落一');
  const blocks = Array.from({ length: 30 }, (_, i) => code(`const a = ${i};\nconst b = ${i + 1};`));
  const doc = schema.node('doc', null, [prose, ...blocks]);
  const state = EditorState.create({ doc, plugins: [plugin] });
  return { state, plugin, highlight, pos: prose.nodeSize, first: blocks[0] };
}

describe('增量高亮', () => {
  it('光标移动不重绘，正文编辑只映射旧装饰，代码编辑只高亮改动块', () => {
    const { state, plugin, highlight, pos } = setup();
    expect(highlight).toHaveBeenCalledTimes(30);
    highlight.mockClear();
    const moved = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos + 1)));
    expect(plugin.getState(moved)).toBe(plugin.getState(state));
    const proseEdit = moved.apply(moved.tr.insertText('第二行', 2));
    expect(highlight).not.toHaveBeenCalled();
    const edited = proseEdit.apply(proseEdit.tr.insertText('x', pos + 1 + '第二行'.length));
    expect(highlight).toHaveBeenCalledExactlyOnceWith('javascript', expect.stringMatching(/^xconst/));
    expect(plugin.getState(edited)?.find().length).toBeGreaterThan(30);
  });
  it('处理空映射的语言属性变化和同一次事务中前面的插入', () => {
    const { state, plugin, highlight, pos, first } = setup();
    highlight.mockClear();
    const edited = state.apply(state.tr.setNodeAttribute(pos, 'language', 'python').insertText('增加', 2));
    expect(highlight).toHaveBeenCalledExactlyOnceWith('python', first.textContent);
    const cleared = edited.apply(edited.tr.setNodeAttribute(pos + 2, 'language', 'local-unknown'));
    expect(plugin.getState(cleared)?.find(pos + 3, pos + 1 + first.nodeSize)).toHaveLength(0);
    expect(highlight).toHaveBeenCalledTimes(1);
  });
  it('转为普通段落时清除原代码块的全部高亮，而不是只清理首尾', () => {
    const { state, plugin, highlight, pos, first } = setup();
    highlight.mockClear();
    const replaced = state.apply(state.tr.setBlockType(pos + 1, pos + 2, schema.nodes.paragraph));
    expect(plugin.getState(replaced)?.find(pos + 1, pos + first.nodeSize - 1)).toHaveLength(0);
    expect(highlight).not.toHaveBeenCalled();
  });
});
