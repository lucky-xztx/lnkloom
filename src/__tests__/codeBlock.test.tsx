import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from '../components/Editor/MarkdownEditor';
import { useEditorStore } from '../stores/useEditorStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { desktop } from '../bridge/tauri';

function openMarkdown(content: string) {
  useEditorStore.setState((state) => ({
    content, savedContent: content, richMetrics: null, mode: 'rich', dirty: false, documentId: state.documentId + 1,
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

describe('富文本同步时机', () => {
  it('先刷新指标，平时不改 Markdown 缓冲，仅在一次自动保存延迟后序列化', async () => {
    const settings = useSettingsStore.getState().settings;
    const before = useEditorStore.getState();
    const write = vi.spyOn(desktop, 'saveDocument').mockResolvedValue(undefined);
    vi.useFakeTimers();
    try {
      useEditorStore.setState({ path: 'preview.md', busy: false, notice: null });
      useSettingsStore.setState({ settings: { ...settings, autoSave: true, autoSaveDelayMs: 750 } });
      openMarkdown('');
      expect(useEditorStore.getState().richMetrics).toBeNull();
      fireEvent.paste(screen.getByRole('textbox', { name: 'Markdown 所见即所得编辑区' }), { clipboardData: {
        files: [], getData: (type: string) => type === 'text/html' ? '<h2>新标题</h2><p>正文</p>' : '',
      } });
      await act(async () => vi.advanceTimersByTimeAsync(120));
      expect(useEditorStore.getState().richMetrics).toMatchObject({ wordCount: 5, headings: [{ level: 2, text: '新标题' }] });
      expect(useEditorStore.getState().content).toBe('');
      await act(async () => vi.advanceTimersByTimeAsync(629));
      expect(write).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(write).toHaveBeenCalledExactlyOnceWith('preview.md', '## 新标题\n\n正文');
    } finally {
      cleanup();
      vi.useRealTimers();
      write.mockRestore();
      useSettingsStore.setState({ settings });
      useEditorStore.setState(before);
    }
  });
});

describe('编辑器剪贴板', () => {
  it('仍从 VS Code 剪贴板元数据保留代码的语言', async () => {
    const { container } = openMarkdown('');
    const editable = await screen.findByRole('textbox', { name: 'Markdown 所见即所得编辑区' });
    fireEvent.paste(editable, { clipboardData: { files: [], getData: (type: string) =>
      type === 'vscode-editor-data' ? '{"mode":"javascript"}' : type === 'text/plain' ? 'const a = 1;' : '' } });
    await waitFor(() => expect(container.querySelector('.code-block .hljs-keyword')?.textContent).toBe('const'));
    act(() => useEditorStore.getState().setMode('source'));
    expect(useEditorStore.getState().content).toContain('```javascript\nconst a = 1;');
  });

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
