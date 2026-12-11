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
