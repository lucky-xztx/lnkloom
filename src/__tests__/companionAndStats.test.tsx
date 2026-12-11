import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarCompanion } from '../components/Sidebar/SidebarCompanion';
import { MarkdownEditor } from '../components/Editor/MarkdownEditor';
import { StatusBar } from '../components/StatusBar/StatusBar';
import { buildTableOfContents, formatLocalDate } from '../components/Editor/EditorContextMenu';
import { formatQuoteMarkdown, getDailyQuoteIndex, writingQuotes } from '../data/quotes';
import { computeDocumentStats, estimateReadingMinutes } from '../utils/docMetrics';
import { useEditorStore } from '../stores/useEditorStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { defaultSettings } from '../types/settings';

beforeEach(() => {
  useEditorStore.getState().registerRichSerializer(null);
  useEditorStore.setState({ ...useEditorStore.getInitialState(), content: '', savedContent: '' });
  useSettingsStore.setState({ settings: { ...defaultSettings } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
const button = (name: string) => screen.getByRole('button', { name });

// ProseMirror scrolls the caret after an insertion; jsdom has no range layout.
for (const [key, value] of Object.entries({ getClientRects: () => [], getBoundingClientRect: () => new DOMRect() })) {
  if (!(key in Range.prototype)) Object.defineProperty(Range.prototype, key, { value, configurable: true });
}

const fixture = '# Hi\n\n猫 A😀\n\n```js\nx y\n```';

describe('离线内容与统计', () => {
  it('同一个本地日期使用同一句，支持写成 Markdown 引用', () => {
    const date = new Date(2026, 11, 11, 2);
    const selected = getDailyQuoteIndex(date);
    expect(selected).toBe(getDailyQuoteIndex(new Date(2026, 11, 11, 23)));
    expect(getDailyQuoteIndex(new Date(2026, 11, 12))).toBe((selected + 1) % writingQuotes.length);
    expect(formatQuoteMarkdown({ text: '读书破万卷，下笔如有神。', author: '杜甫' })).toBe('> 「读书破万卷，下笔如有神。」\n> —— 杜甫');
  });

  it('统计规范化的换行、Unicode 字符与 Markdown 块结构', () => {
    expect(estimateReadingMinutes(0)).toBe(0);
    expect(estimateReadingMinutes(300)).toBe(1);
    expect(estimateReadingMinutes(601)).toBe(3);
    expect(computeDocumentStats('\uFEFF' + fixture.replaceAll('\n', '\r\n'))).toEqual({
      words: 6, chars: 25, charsNoSpaces: 16, lines: 7, paragraphs: 1, headings: 1, codeBlocks: 1, readingMinutes: 1,
    });
    expect(computeDocumentStats('')).toMatchObject({ chars: 0, lines: 0, readingMinutes: 0 });
  });

  it('格式化本地日期，将不连续标题收敛为合法的层级', () => {
    expect(formatLocalDate(new Date(2026, 1, 3, 23, 59))).toBe('2026-02-03');
    expect(buildTableOfContents('### 甲\n\n###### 甲一\n\n### 乙\n\n#### 乙一')).toBe('- 甲\n  - 甲一\n- 乙\n  - 乙一');
    expect(buildTableOfContents('```md\n# 只是示例\n```')).toBe('');
  });
});

describe('侧栏陪伴', () => {
  it('抚摸会回应并可切换名言；禁用两项时移除卡片', () => {
    const { container } = render(<SidebarCompanion />);
    expect(screen.getByText('坐在纸边，陪你写。')).toBeTruthy();
    fireEvent.click(button('抚摸墨灵小猫'));
    expect(screen.getByText('摸到一只墨灵。')).toBeTruthy();
    const quote = writingQuotes[getDailyQuoteIndex()];
    expect(screen.getByText(quote.text)).toBeTruthy();
    fireEvent.click(button('换一句'));
    expect(screen.queryByText(quote.text)).toBeNull();
    act(() => useSettingsStore.setState({ settings: { ...defaultSettings, showDeskPet: false } }));
    expect(screen.queryByRole('button', { name: '抚摸墨灵小猫' })).toBeNull();
    expect(screen.getByRole('region', { name: '每日一句' })).toBeTruthy();
    act(() => useSettingsStore.setState({ settings: { ...defaultSettings, showDeskPet: false, showDailyQuote: false } }));
    expect(container.firstChild).toBeNull();
  });

  it.each(['rich', 'source'] as const)('把选中的离线引用插入 %s 缓冲', async (mode) => {
    useEditorStore.setState({ mode, content: mode === 'source' ? '\uFEFF正文' : '正文' });
    const { container } = render(<><MarkdownEditor /><SidebarCompanion /></>);
    if (mode === 'source') {
      const field = screen.getByRole('textbox', { name: 'Markdown 源码编辑区' }) as HTMLTextAreaElement;
      field.setSelectionRange(field.value.length, field.value.length);
    }
    fireEvent.click(button('插入引用'));
    const quote = writingQuotes[getDailyQuoteIndex()];
    if (mode === 'rich') {
      await waitFor(() => expect(container.querySelector('.tiptap blockquote')?.textContent).toContain(quote.text));
      expect(useEditorStore.getState().flushRichContent()).toContain('> 「');
    } else {
      expect(useEditorStore.getState().content).toBe(`\uFEFF正文\n\n${formatQuoteMarkdown(quote)}`);
    }
    expect(useEditorStore.getState()).toMatchObject({ dirty: true, feedback: '已插入引用。', notice: null });
  });

  it('闲置不轮询；计时可暂停、重置、完成，卸载会清理计时器', () => {
    vi.useFakeTimers();
    const interval = vi.spyOn(window, 'setInterval');
    const { unmount } = render(<SidebarCompanion />);
    expect(interval).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(button('开始专注计时'));
    expect(interval).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(2000));
    expect(button('暂停专注计时').textContent).toContain('24:58');
    fireEvent.click(button('暂停专注计时'));
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(5000));
    expect(button('开始专注计时').textContent).toContain('24:58');
    fireEvent.click(button('重置专注计时'));
    expect(button('开始专注计时').textContent).toContain('25:00');
    fireEvent.click(button('开始专注计时'));
    act(() => vi.advanceTimersByTime(25 * 60 * 1000));
    expect(button('开始专注计时').textContent).toContain('00:00');
    expect(useEditorStore.getState()).toMatchObject({ feedback: expect.stringContaining('专注完成'), notice: null });
    act(() => vi.advanceTimersByTime(2800));
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(button('开始专注计时'));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('在状态栏按需取最新快照，并支持 Esc 和点外部关闭', () => {
  useEditorStore.setState({ content: 'old', savedContent: 'old' });
  const serialize = vi.fn(() => fixture);
  useEditorStore.getState().registerRichSerializer(serialize);
  useEditorStore.getState().markDirty();
  render(<StatusBar onSettings={() => {}} />);
  expect(serialize).not.toHaveBeenCalled();
  const trigger = screen.getByTitle('查看文档统计');
  expect(trigger.textContent).toContain('约 1 分钟');
  fireEvent.click(trigger);
  const stats = screen.getByRole('dialog', { name: '文档统计' });
  expect(serialize).toHaveBeenCalledOnce();
  expect(within(stats).getByText('25')).toBeTruthy();
  expect(within(stats).getByText('16')).toBeTruthy();
  fireEvent.keyDown(button('关闭文档统计'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(serialize).toHaveBeenCalledOnce();
});
