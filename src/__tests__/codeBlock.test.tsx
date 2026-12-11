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

describe('编辑器剪贴板', () => {
  it('粘贴 Office 式 HTML 时保留表格和加粗，不再插入附加快照', async () => {
    const { container } = openMarkdown('');
    const editable = await screen.findByRole('textbox', { name: 'Markdown 所见即所得编辑区' });
    const file = new File(['bytes'], 'preview.png', { type: 'image/png' });
    const html = '<h2>网页标题</h2><div><span style="font-weight:700">重点</span></div><table><tr><th>A</th></tr><tr><td>B</td></tr></table>';
    fireEvent.paste(editable, { clipboardData: { files: [file], getData: (type: string) => type === 'text/html' ? html : '' } });
    expect(container.querySelector('h2')?.textContent).toBe('网页标题');
    expect(container.querySelector('strong')?.textContent).toBe('重点');
    expect(container.querySelector('td')?.textContent).toBe('B');
    expect(container.querySelector('.document-image')).toBeNull();
    act(() => useEditorStore.getState().setMode('source'));
    expect(useEditorStore.getState().content).toContain('| A |\n| --- |\n| B |');
  });

  it('粘贴内存中的图片文件后显示，切换源码保留图片引用', async () => {
    const { container } = openMarkdown('');
    const editable = await screen.findByRole('textbox', { name: 'Markdown 所见即所得编辑区' });
    const file = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'clip.png', { type: 'image/png' });
    fireEvent.paste(editable, { clipboardData: { files: [file], getData: () => '' } });
    await waitFor(() => expect(container.querySelector('.document-image img')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/));
    act(() => useEditorStore.getState().setMode('source'));
    expect(useEditorStore.getState().content).toContain('![clip.png](data:image/png;base64,');
  });
});
