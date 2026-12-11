import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MarkdownEditor } from '../components/Editor/MarkdownEditor';
import { useEditorStore } from '../stores/useEditorStore';

function openMarkdown(content: string) {
  useEditorStore.setState((state) => ({
    content, savedContent: content, mode: 'rich', dirty: false, documentId: state.documentId + 1,
  }));
  return render(<MarkdownEditor />);
}

beforeEach(() => { useEditorStore.getState().registerRichSerializer(null); });
afterEach(cleanup);

describe('富文本代码块', () => {
  it('选择 Python 更新高亮和围栏语言，行号不进入文档', async () => {
    const code = 'def greet():\n    return "hello"';
    const { container } = openMarkdown(`\`\`\`\n${code}\n\`\`\``);
    const picker = await screen.findByRole<HTMLInputElement>('combobox', { name: '代码块语言' });
    expect(picker.value).toBe('纯文本');
    expect(container.querySelector('.code-block-lines')?.textContent).toBe('1\n2');
    expect(container.querySelector('.hljs-keyword')).toBeNull();
    fireEvent.click(picker);
    expect(document.activeElement).toBe(picker);
    expect(useEditorStore.getState().dirty).toBe(false);
    fireEvent.change(picker, { target: { value: 'py' } });
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(picker.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Python' }).id);
    fireEvent.keyDown(picker, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: '代码块语言' })).toBeNull();
      const selected = screen.getByRole<HTMLInputElement>('combobox', { name: '代码块语言' });
      expect(document.activeElement).toBe(selected);
      expect(selected.value).toBe('Python');
      expect(container.querySelector('.hljs-keyword')?.textContent).toBe('def');
    });
    expect(useEditorStore.getState().dirty).toBe(true);
    act(() => useEditorStore.getState().setMode('source'));
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Markdown 源码编辑区' }).value).toBe(`\`\`\`python\n${code}\n\`\`\``);
  });

  it('保留未登记的围栏名称，按纯文本显示', async () => {
    const markdown = '```local-lang\nlet n = 1\n```';
    const { container } = openMarkdown(markdown);
    expect((await screen.findByRole<HTMLInputElement>('combobox', { name: '代码块语言' })).value).toBe('local-lang');
    expect(container.querySelector('[class^="hljs-"]')).toBeNull();
    act(() => useEditorStore.getState().setMode('source'));
    expect(useEditorStore.getState().content).toBe(markdown);
  });
});
