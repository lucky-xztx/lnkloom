import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Editor, Extension } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FindReplaceBar } from '../components/Editor/FindReplaceBar';
import { MarkdownEditor } from '../components/Editor/MarkdownEditor';
import { useEditorStore } from '../stores/useEditorStore';
import { createRichSearchPlugin } from '../utils/richSearchPlugin';

const request = { replace: true, revision: 1 };
const change = (label: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const button = (name: string) => screen.getByRole('button', { name });
let editor: Editor | undefined;
let host: HTMLElement | undefined;
const nativeCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');

beforeEach(() => {
  useEditorStore.getState().registerRichSerializer(null);
  useEditorStore.setState(useEditorStore.getInitialState());
});
afterEach(() => {
  cleanup();
  editor?.destroy();
  host?.remove();
  editor = undefined;
  host = undefined;
  if (nativeCommand) Object.defineProperty(document, 'execCommand', nativeCommand);
  else Reflect.deleteProperty(document, 'execCommand');
});

describe('find and replace controls', () => {
  it('starts on the selected rich-text occurrence across marks and only replaces that occurrence', () => {
    host = document.createElement('div');
    document.body.append(host);
    const rich = editor = new Editor({ element: host, extensions: [StarterKit],
      content: '<p>墨迹 <strong>墨</strong><em>迹</em></p>' });
    rich.commands.setTextSelection({ from: 4, to: 6 });
    render(<FindReplaceBar editor={rich} request={request} onClose={() => {}} />);
    const query = screen.getByRole('textbox', { name: '查找内容' }) as HTMLInputElement;
    expect(query.value).toBe('墨迹');
    expect(document.activeElement).toBe(query);
    expect([query.selectionStart, query.selectionEnd]).toEqual([0, 2]);
    expect(screen.getByRole('status').textContent).toBe('2 / 2');
    change('替换为', '文字');
    fireEvent.click(button('替换'));
    expect(rich.getText()).toBe('墨迹 文字');
  });

  it('does not combine text on opposite sides of a hard break into a search', () => {
    const rich = editor = new Editor({ extensions: [StarterKit], content: '<p>墨<br>迹</p>' });
    rich.commands.setTextSelection({ from: 1, to: 4 });
    render(<FindReplaceBar editor={rich} request={request} onClose={() => {}} />);
    expect((screen.getByRole('textbox', { name: '查找内容' }) as HTMLInputElement).value).toBe('');
  });

  it.each([
    { reason: 'overlap', content: 'aaa aa', start: 1, end: 3, wholeWord: false },
    { reason: 'result cap', content: 'a'.repeat(5001), start: 5000, end: 5001, wholeWord: false },
    { reason: 'whole-word filter', content: 'cat cats', start: 4, end: 7, wholeWord: true },
  ])('leaves replacement inactive when a selection is excluded by $reason', ({ content, start, end, wholeWord }) => {
    useEditorStore.setState({ mode: 'source', content });
    const closeFind = vi.fn();
    const { rerender } = render(<MarkdownEditor closeFind={closeFind} />);
    const source = screen.getByRole('textbox', { name: 'Markdown 源码编辑区' }) as HTMLTextAreaElement;
    source.focus();
    source.setSelectionRange(start, end);
    rerender(<MarkdownEditor find={request} closeFind={closeFind} />);
    if (wholeWord) fireEvent.click(button('全词匹配'));
    expect([source.selectionStart, source.selectionEnd]).toEqual([start, end]);
    expect(screen.getByRole('status').textContent).toMatch(/^0 \/ /);
    expect(button('替换').hasAttribute('disabled')).toBe(true);
    expect(button('全部替换').hasAttribute('disabled')).toBe(true);
    fireEvent.click(button('下一个匹配'));
    expect(source.selectionStart).toBe(0);
    expect(button('替换').hasAttribute('disabled')).toBe(false);
  });

  it('keeps a regex when switching panels and takes a fresh source selection literally', () => {
    useEditorStore.setState({ mode: 'source', content: 'a.b axb a.b\n另一行' });
    const closeFind = vi.fn();
    const { rerender } = render(<MarkdownEditor closeFind={closeFind} />);
    const source = screen.getByRole('textbox', { name: 'Markdown 源码编辑区' }) as HTMLTextAreaElement;
    const open = (revision: number, replace: boolean) => rerender(<MarkdownEditor find={{ revision, replace }} closeFind={closeFind} />);
    source.focus();
    source.setSelectionRange(8, 11);
    open(1, false);
    const query = screen.getByRole('textbox', { name: '查找内容' }) as HTMLInputElement;
    expect(query.value).toBe('a.b');
    expect(screen.getByRole('status').textContent).toBe('2 / 2');
    expect([source.selectionStart, source.selectionEnd]).toEqual([8, 11]);
    fireEvent.click(button('正则表达式'));
    change('查找内容', 'a[x]b');
    open(2, true);
    expect(query.value).toBe('a[x]b');
    expect(button('正则表达式').getAttribute('aria-pressed')).toBe('true');
    change('替换为', 'new');
    fireEvent.click(button('收起替换'));
    expect(screen.queryByRole('textbox', { name: '替换为' })).toBeNull();
    fireEvent.click(button('展开替换'));
    expect((screen.getByRole('textbox', { name: '替换为' }) as HTMLInputElement).value).toBe('new');
    source.focus();
    source.setSelectionRange(8, 11);
    open(3, true);
    expect(query.value).toBe('a.b');
    expect(button('正则表达式').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('status').textContent).toBe('2 / 2');
    source.focus();
    source.setSelectionRange(8, 14);
    open(4, false);
    expect(query.value).toBe('a.b');
  });

  it('finds across marks but not images or hard breaks, navigates, and isolates undo', async () => {
    host = document.createElement('div');
    document.body.append(host);
    const rich = editor = new Editor({ element: host, extensions: [StarterKit, Image.configure({ inline: true }), Extension.create({
      name: 'testSearch', addProseMirrorPlugins: () => [createRichSearchPlugin()],
    })], content: '<p><strong>No</strong><em>te</em> note No<br>te No<img src="photo.png">te</p>' });
    rich.view.dispatch(rich.state.tr.insertText('prior ', 1));
    const initial = rich.getHTML();
    const close = vi.fn();
    const { rerender } = render(<FindReplaceBar editor={rich} request={request} onClose={close} />);
    change('查找内容', 'note');
    expect(screen.getByRole('status').textContent).toBe('1 / 2');
    expect([...host.querySelectorAll('.search-match-active')].map((node) => node.textContent).join('')).toBe('Note');
    fireEvent.click(button('上一个匹配'));
    expect(screen.getByRole('status').textContent).toBe('2 / 2');
    expect(host.querySelector('.search-match-active')?.textContent).toBe('note');
    fireEvent.click(button('下一个匹配'));
    expect(screen.getByRole('status').textContent).toBe('1 / 2');
    change('替换为', 'changed');
    fireEvent.click(button('替换'));
    expect(rich.getText()).toContain('prior changed note');
    act(() => { rich.commands.undo(); });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('1 / 2'));
    fireEvent.click(button('全部替换'));
    expect(rich.getText()).toContain('prior changed changed');
    act(() => { rich.commands.undo(); });
    expect(rich.getHTML()).toBe(initial);
    act(() => { rich.commands.undo(); });
    expect(rich.getText()).not.toContain('prior ');
    fireEvent.keyDown(screen.getByRole('textbox', { name: '查找内容' }), { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(rich.view.dom);
    rerender(<></>);
    expect(host.querySelector('.search-match')).toBeNull();
  });

  it('sends source replacements as single native undoable edits and preserves BOM and caret', () => {
    const input = '\uFEFF猫 😀 猫 猫';
    useEditorStore.setState({ mode: 'source', content: input, savedContent: input });
    render(<MarkdownEditor find={request} closeFind={() => {}} />);
    const textarea = screen.getByRole('textbox', { name: 'Markdown 源码编辑区' }) as HTMLTextAreaElement;
    const edits: { value: string; start: number; end: number }[] = [];
    // jsdom has no native editing history; verify the single edit contract, then simulate the browser undo input.
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn((command: string, _ui: boolean, value: string) => {
      expect(command).toBe('insertText');
      expect(document.activeElement).toBe(textarea);
      edits.push({ value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd });
      textarea.setRangeText(value, textarea.selectionStart, textarea.selectionEnd, 'end');
      return true;
    }) });
    change('查找内容', '猫');
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 2]);
    fireEvent.click(button('下一个匹配'));
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([6, 7]);
    change('替换为', '鱼');
    fireEvent.click(button('替换'));
    expect(useEditorStore.getState().content).toBe('\uFEFF猫 😀 鱼 猫');
    expect(textarea.selectionStart).toBe(7);
    fireEvent.click(button('全部替换'));
    expect(textarea.value).toBe('\uFEFF鱼 😀 鱼 鱼');
    expect(edits).toEqual([{ value: input, start: 6, end: 7 }, { value: '\uFEFF猫 😀 鱼 猫', start: 1, end: 9 }]);
    fireEvent.input(textarea, { target: { value: edits[1].value }, inputType: 'historyUndo' });
    expect(useEditorStore.getState().content).toBe(edits[1].value);
    fireEvent.input(textarea, { target: { value: input }, inputType: 'historyUndo' });
    expect(useEditorStore.getState()).toMatchObject({ content: input, dirty: false });
  });
});
