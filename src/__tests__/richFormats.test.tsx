import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { desktop } from '../bridge/tauri';
import { MarkdownEditor } from '../components/Editor/MarkdownEditor';
import { useEditorStore } from '../stores/useEditorStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { defaultSettings } from '../types/settings';
import { buildPrintBody, markdownToExportDocument, markdownToPlainText, markdownToStandaloneHtml } from '../utils/documentExport';
import { markdownToHtml, richTextSupported } from '../utils/markdownCodec';
import { renderMathToHtml } from '../utils/mathRenderer';
import { renderMermaidSvg } from '../utils/mermaidRenderer';
import { readEmbedSource, sanitizeStaticHtmlPreview } from '../utils/pasteSanitizer';

const mermaid = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn(async (_id: string, body: string) => {
  if (!body.startsWith('flowchart')) throw new Error('invalid diagram');
  return { svg: '<svg width="96" height="32"><text x="4" y="12">流程</text></svg>' };
}) }));
vi.mock('mermaid', () => ({ default: mermaid }));

const web = '<iframe src="https://www.youtube.com/embed/demo" title="网页演示"></iframe>';
const media = '<video controls src="https://media.example.com/demo.mp4"></video>';
const table = '<table><tr><th colspan="2">合并表头</th></tr><tr><td>甲</td><td>乙</td></tr></table>';
const markdown = [
  '---\ntitle: 混排示例\ntags: [demo]\n---',
  '# 不用退回源码',
  '按 <kbd>Ctrl</kbd>，<font color="#007aff">彩色字</font>，行内公式 $E=mc^2$ 和 [站点][site]。',
  '<center>居中正文</center>',
  '$$\n\\frac{a}{b}\n$$',
  '```mermaid\nflowchart LR\n  A[开始] --> B[结束]\n```',
  '> [!TIP] 先读这里\n> 提示框正文',
  '<details open>\n<summary>折叠摘要</summary>\n\n**折叠正文**\n\n</details>',
  '<img src="./assets/example.png" alt="说明图" width="50%">',
  '引用脚注[^译者]。',
  '[^译者]: 脚注正文',
  '```python {line=2}\nprint("keep")\n```',
  '<!-- 仅源码的注释 -->', web, media, table,
  '[site]: https://example.com "永久地址"',
].join('\n\n');

const objectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const revokeUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
beforeEach(() => {
  useEditorStore.getState().registerRichSerializer(null);
  useEditorStore.setState({ ...useEditorStore.getInitialState(), content: '', savedContent: '' });
  useSettingsStore.setState({ settings: { ...defaultSettings } });
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  if (objectUrl) Object.defineProperty(URL, 'createObjectURL', objectUrl); else Reflect.deleteProperty(URL, 'createObjectURL');
  if (revokeUrl) Object.defineProperty(URL, 'revokeObjectURL', revokeUrl); else Reflect.deleteProperty(URL, 'revokeObjectURL');
  vi.restoreAllMocks();
});

describe('混排 Markdown 编辑', () => {
  it('技术标签只显示原文，支持就地修改和切换编号任务，保存后可再打开', async () => {
    const md = [
      '在<configuration></configuration>之间添加 <input type="text"/>，<strong style="color:red">注意</strong>。',
      '4. [ ] 编写\n5. 普通项\n6. [x] 完成',
      '![旧图](file:///D:/notes/old.png)',
      '[备用]: https://example.org "参考"',
    ].join('\n\n');
    vi.spyOn(desktop, 'initialDocument').mockResolvedValue({ path: 'sample.md', content: md });
    const read = vi.spyOn(desktop, 'readLocalImage');
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState()).toMatchObject({ mode: 'rich', notice: null, dirty: false });
    const { container } = render(<MarkdownEditor />);
    await screen.findByText('<configuration>');
    expect(container.querySelector('configuration,input[type="text"],img[src]')).toBeNull();
    expect(container.querySelector('strong [data-color="red"],[data-color="red"] strong')?.textContent).toBe('注意');
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('<input type="text"/>'));
    fireEvent.change(screen.getByLabelText('标签原文'), { target: { value: '<input type="radio"/>' } });
    fireEvent.click(screen.getByText('应用'));
    fireEvent.click(screen.getAllByRole('checkbox', { name: '有序任务完成状态' })[0]);
    act(() => useEditorStore.getState().setMode('source'));
    const saved = useEditorStore.getState().content;
    expect(saved).toMatch(/4\. +\[x\] 编写\s+5\. +普通项\s+6\. +\[x\] 完成/);
    for (const part of ['<configuration></configuration>', '<input type="radio"/>', '[备用]: https://example.org "参考"', 'file:///D:/notes/old.png']) expect(saved).toContain(part);
    act(() => useEditorStore.getState().setMode('rich'));
    await screen.findByText('<input type="radio"/>');
    expect(container.querySelectorAll('ol[start="4"] .ordered-task input:checked')).toHaveLength(2);
    expect(container.querySelector('strong [data-color="red"],[data-color="red"] strong')?.textContent).toBe('注意');
    const exported = await markdownToStandaloneHtml(saved, '示例');
    expect(exported).toContain('&lt;configuration&gt;');
    expect(exported).not.toMatch(/<input|<configuration|data-raw|file:\/\/\/|example\.org/i);
  });

  it('直接打开并渲染新节点，编辑旁边内容后安全往返', async () => {
    vi.spyOn(desktop, 'initialDocument').mockResolvedValue({ path: 'demo.md', content: markdown });
    const createObjectURL = vi.fn(() => 'blob:https://preview.invalid/demo');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState()).toMatchObject({ path: 'demo.md', mode: 'rich', content: markdown, notice: null, dirty: false });
    const { container } = render(<MarkdownEditor />);
    const editor = container.querySelector('.tiptap')!;
    expect(editor.querySelector('script, iframe, video')).toBeNull();
    expect(editor.querySelector('.frontmatter-node')?.textContent).toContain('混排示例');
    await waitFor(() => expect(editor.querySelector('.callout-node[data-callout="tip"]')?.textContent,
      editor.querySelector('[data-callout], blockquote')?.outerHTML ?? editor.innerHTML.slice(0, 4000)).toContain('提示框正文'));
    expect(editor.querySelector('.details-node summary')?.textContent).toBe('折叠摘要');
    expect(editor.querySelector('kbd')?.textContent).toBe('Ctrl');
    expect(editor.querySelector('[data-color="#007aff"]')?.textContent).toBe('彩色字');
    expect(editor.querySelector('[data-align="center"]')?.textContent).toBe('居中正文');
    expect((editor.querySelector('.document-image') as HTMLElement).style.width).toBe('50%');
    expect(editor.querySelector('sup[data-type="footnote-ref"]')?.getAttribute('data-id')).toBe('译者');
    expect(editor.querySelector('.footnote-def')?.textContent).toContain('脚注正文');
    expect(editor.querySelector('.code-meta')?.textContent).toBe('{line=2}');
    expect(editor.querySelector('.html-comment')?.textContent).toContain('仅源码的注释');
    expect(editor.querySelector('.embed-card')?.textContent).toContain('网页演示');
    expect(editor.querySelector('.raw-html-preview th[colspan="2"]')?.textContent).toBe('合并表头');
    await waitFor(() => expect(editor.querySelectorAll('.katex')).toHaveLength(2));
    expect((await screen.findByRole('img', { name: 'Mermaid 图表' })).getAttribute('src')).toMatch(/^blob:/u);
    fireEvent.click(screen.getByRole('button', { name: '源码' }));
    expect(screen.queryByRole('img', { name: 'Mermaid 图表' })).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://preview.invalid/demo');
    fireEvent.click(screen.getByRole('button', { name: '收起详情' }));
    expect(editor.querySelector('.details-node')?.getAttribute('data-open')).toBe('false');
    expect(useEditorStore.getState().dirty).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '提示' }));
    await waitFor(() => expect(editor.querySelector('.callout-node')?.getAttribute('data-callout')).toBe('important'));
    let saved = '';
    act(() => { saved = useEditorStore.getState().flushRichContent(); });
    expect(richTextSupported(saved)).toBe(true);
    expect(saved).toMatch(/^---\ntitle: 混排示例/u);
    for (const sample of [web, media, table, '<!-- 仅源码的注释 -->', '> [!IMPORTANT] 先读这里', '```python {line=2}', '```mermaid', '[^译者]', 'width="50%"', '[站点](https://example.com "永久地址")']) expect(saved).toContain(sample);
  });

  it('文档目录外的图片保持占位，绝不读取路径也不丢失原引用', async () => {
    const local = [String.raw`![旧图](C:\Users\demo\a.png)`, '![上级](../a.png)', '![根目录](/tmp/example.png)'].join('\n\n');
    const read = vi.spyOn(desktop, 'readLocalImage');
    vi.spyOn(desktop, 'initialDocument').mockResolvedValue({ path: 'local.md', content: local });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState()).toMatchObject({ mode: 'rich', notice: null, content: local });
    const { container } = render(<MarkdownEditor />);
    await waitFor(() => expect(container.querySelectorAll('.image-placeholder')).toHaveLength(3));
    expect(container.querySelector('.tiptap img[src]')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    let saved = '';
    act(() => { useEditorStore.getState().markDirty(); saved = useEditorStore.getState().flushRichContent(); });
    for (const value of [String.raw`C:\Users\demo\a.png`, '../a.png', '/tmp/example.png']) expect(saved).toContain(value);
    expect(richTextSupported(saved)).toBe(true);
  });

  it('活动脚本仍保持源码编辑，手工转换也不会生成可运行网页', async () => {
    const unsafe = '# 示例\r\n\r\n<iframe src="https://example.com" srcdoc="<script>bad</script>"></iframe>';
    vi.spyOn(desktop, 'initialDocument').mockResolvedValue({ path: 'unsafe.md', content: unsafe });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState()).toMatchObject({ mode: 'source', content: unsafe, dirty: false });
    expect(useEditorStore.getState().notice).toContain('第 3 行：HTML');
    expect(markdownToHtml(unsafe)).not.toMatch(/<script|<iframe|\ssrcdoc=/i);
    expect(readEmbedSource(`${web}<script>bad</script>`)).toBeNull();
    const cleaned = sanitizeStaticHtmlPreview('<table><tr><td colspan="2" onclick="bad()">safe</td></tr></table><img src="https://bad.invalid/a" alt="image"><svg onload="bad()"></svg><a href="jav&#x61;script:bad()">visible</a>');
    expect(cleaned).toContain('colspan="2"');
    expect(cleaned).toContain('visible');
    expect(cleaned).not.toMatch(/onclick|onload|javascript:|https:\/\/bad|<svg|<img/i);
  });
});

describe('渲染和导出', () => {
  it('KaTeX 使用安全输出，并在无效公式上返回低干扰错误', async () => {
    expect(await renderMathToHtml('E=mc^2', false)).toMatchObject({ html: expect.stringContaining('katex'), error: null });
    expect(await renderMathToHtml('\\frac{', true)).toMatchObject({ error: expect.any(String) });
    expect((await renderMathToHtml('\\href{javascript:void(0)}{x}', false)).html).not.toMatch(/\shref=/i);
  });

  it('图表串行设置浅深主题，拒绝文档内配置并隔离错误', async () => {
    const [first, second] = await Promise.all([renderMermaidSvg('flowchart LR\nA-->B', false), renderMermaidSvg('无效语法', true)]);
    expect(first.svg).toContain('<svg');
    expect(second).toMatchObject({ svg: '', error: expect.any(String) });
    expect(mermaid.initialize).toHaveBeenNthCalledWith(1, expect.objectContaining({ securityLevel: 'strict', theme: 'default' }));
    expect(mermaid.initialize).toHaveBeenNthCalledWith(2, expect.objectContaining({ securityLevel: 'strict', theme: 'dark' }));
    expect(await renderMermaidSvg('%%{init: {securityLevel: "loose"}}%%\nflowchart LR\nA-->B', false)).toMatchObject({ svg: '', error: expect.any(String) });
    expect(mermaid.render).toHaveBeenCalledTimes(2);
  });

  it('导出可阅读的公式、提示框和详情；媒体只保留引用', async () => {
    const html = await markdownToStandaloneHtml(markdown, '演示');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelectorAll('math')).toHaveLength(2);
    expect(doc.querySelector('.export-callout')?.textContent).toContain('先读这里');
    expect(doc.querySelector('details[open] summary')?.textContent).toBe('折叠摘要');
    expect(doc.querySelector('.export-embed a')?.getAttribute('href')).toBe('https://www.youtube.com/embed/demo');
    expect(doc.querySelector('tbody th[colspan="2"]')?.textContent).toBe('合并表头');
    expect(doc.querySelector('script, iframe, video, [data-raw]')).toBeNull();
    expect(html).not.toContain('仅源码的注释');
    expect(await buildPrintBody(markdown)).toContain('class="katex');
    const txt = markdownToPlainText(markdown);
    for (const sample of ['E=mc^2', '\\frac{a}{b}', '提示 · 先读这里', '折叠摘要', '脚注正文', '网页演示：', '合并表头']) expect(txt).toContain(sample);
    expect(txt).not.toMatch(/tags:|仅源码的注释|<iframe/u);
    expect(markdownToExportDocument(markdown, '测试').blocks.some((block) => block.type === 'quote')).toBe(true);
  });
});
