import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarCompanion } from '../components/Sidebar/SidebarCompanion';
import { PomodoroSettings } from '../components/Settings/PomodoroSettings';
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
  for (const key of Object.keys(localStorage)) if (key.startsWith('inkloom.pomodoro.completed.')) localStorage.removeItem(key);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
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
    expect(button('开始短休息计时').textContent).toContain('05:00');
    expect(screen.getByText('今日专注 1 次')).toBeTruthy();
    expect(useEditorStore.getState()).toMatchObject({ feedback: expect.stringContaining('专注完成'), notice: null });
    act(() => vi.advanceTimersByTime(2800));
    expect(interval).toHaveBeenCalledTimes(2);
    fireEvent.click(button('开始短休息计时'));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('空闲时采用最新时长，不改变进行中或暂停的阶段', () => {
    vi.useFakeTimers();
    render(<><SidebarCompanion /><PomodoroSettings /></>);
    const duration = screen.getByRole('spinbutton', { name: '专注时长' });
    fireEvent.change(duration, { target: { value: '45' } });
    expect(button('开始专注计时').textContent).toContain('45:00');
    fireEvent.click(button('开始专注计时'));
    act(() => vi.advanceTimersByTime(2200));
    fireEvent.change(duration, { target: { value: '15' } });
    expect(button('暂停专注计时').textContent).toContain('44:58');
    fireEvent.click(button('暂停专注计时'));
    fireEvent.change(duration, { target: { value: '10' } });
    expect(button('开始专注计时').textContent).toContain('44:58');
    fireEvent.click(button('开始专注计时'));
    act(() => vi.advanceTimersByTime(1000));
    expect(button('暂停专注计时').textContent).toContain('44:57');
    fireEvent.click(button('重置专注计时'));
    expect(button('开始专注计时').textContent).toContain('10:00');
  });

  it('快捷设置可以选择阶段和时长；支持 Escape、点击外部以及隐藏侧栏关闭', () => {
    const { rerender } = render(<SidebarCompanion />);
    const gear = button('番茄钟快捷设置');
    fireEvent.click(gear);
    const popover = screen.getByRole('dialog', { name: '番茄钟快捷设置' });
    expect(document.activeElement).toBe(within(popover).getByRole('button', { name: '关闭番茄钟快捷设置' }));
    fireEvent.click(within(popover).getByRole('button', { name: '长休息' }));
    expect(button('开始长休息计时').textContent).toContain('15:00');
    fireEvent.click(within(popover).getByRole('button', { name: '60' }));
    expect(button('开始专注计时').textContent).toContain('60:00');
    expect(useSettingsStore.getState().settings.pomodoroFocusMinutes).toBe(60);
    fireEvent.keyDown(popover, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(gear);
    fireEvent.click(gear);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(gear);
    rerender(<SidebarCompanion visible={false} />);
    rerender(<SidebarCompanion />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('用绝对截止时间推进阶段，自动开始时只保留一个轮询，且休息不计为专注', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 12));
    const start = Date.now();
    const interval = vi.spyOn(window, 'setInterval');
    useSettingsStore.setState({ settings: { ...defaultSettings, pomodoroFocusMinutes: 1, pomodoroShortBreakMinutes: 1,
      pomodoroLongBreakMinutes: 2, pomodoroLongBreakInterval: 2, pomodoroAutoStartBreak: true, pomodoroAutoStartFocus: true } });
    render(<SidebarCompanion />);
    fireEvent.click(button('开始专注计时'));
    vi.setSystemTime(start + 85_000);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(button('暂停短休息计时').textContent).toContain('01:00');
    expect(screen.getByText('今日专注 1 次')).toBeTruthy();
    act(() => vi.advanceTimersByTime(60_000));
    expect(button('暂停专注计时').textContent).toContain('01:00');
    expect(screen.getByText('今日专注 1 次')).toBeTruthy();
    act(() => vi.advanceTimersByTime(60_000));
    expect(button('暂停长休息计时').textContent).toContain('02:00');
    expect(screen.getByText('今日专注 2 次')).toBeTruthy();
    expect(interval).toHaveBeenCalledOnce();
  });

  it('跨午夜后只记录实际完成日期，重新挂载读取当天计数', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 23, 59, 30));
    useSettingsStore.setState({ settings: { ...defaultSettings, pomodoroFocusMinutes: 1 } });
    const mounted = render(<SidebarCompanion />);
    fireEvent.click(button('开始专注计时'));
    mounted.rerender(<SidebarCompanion visible={false} />);
    act(() => vi.advanceTimersByTime(60_000));
    mounted.rerender(<SidebarCompanion />);
    expect(screen.getByText('今日专注 1 次')).toBeTruthy();
    expect(localStorage.getItem('inkloom.pomodoro.completed.2026-12-11')).toBeNull();
    expect(localStorage.getItem('inkloom.pomodoro.completed.2026-12-12')).toBe('1');
    mounted.unmount();
    render(<SidebarCompanion />);
    expect(screen.getByText('今日专注 1 次')).toBeTruthy();
    act(() => vi.advanceTimersByTime(86_370_000));
    expect(screen.getByText('今日专注 0 次')).toBeTruthy();
  });

  it('支持在自定义提示中输入空格，并按 Unicode 字符限制长度', () => {
    render(<PomodoroSettings />);
    const input = screen.getByRole('textbox', { name: '自定义完成提示' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Good ' } });
    expect(input.value).toBe('Good ');
    fireEvent.change(input, { target: { value: `${input.value}job` } });
    expect(useSettingsStore.getState().settings.pomodoroCustomMessage).toBe('Good job');
    fireEvent.change(input, { target: { value: '🌙'.repeat(121) } });
    fireEvent.blur(input);
    expect(input.value).toBe('🌙'.repeat(120));
  });

  it('应用内自定义提示保留文档错误；只在显式授权后发送系统通知', async () => {
    vi.useFakeTimers();
    const delivered = vi.fn();
    class MockNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn(async () => { MockNotification.permission = 'granted'; return MockNotification.permission; });
      constructor(title: string, options?: NotificationOptions) { delivered(title, options); }
    }
    vi.stubGlobal('Notification', MockNotification);
    useSettingsStore.setState({ settings: { ...defaultSettings, pomodoroFocusMinutes: 1, pomodoroShortBreakMinutes: 1,
      pomodoroCustomMessage: ' 写得好！ ', pomodoroSound: 'none' } });
    useEditorStore.setState({ notice: '文档打不开' });
    render(<><SidebarCompanion /><PomodoroSettings /></>);
    fireEvent.click(button('开始专注计时'));
    act(() => vi.advanceTimersByTime(60_000));
    expect(useEditorStore.getState()).toMatchObject({ notice: '文档打不开', feedback: '写得好！' });
    expect(MockNotification.requestPermission).not.toHaveBeenCalled();
    expect(delivered).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(button('授权系统通知')); });
    expect(MockNotification.requestPermission).toHaveBeenCalledOnce();
    fireEvent.click(button('开始短休息计时'));
    act(() => vi.advanceTimersByTime(60_000));
    expect(delivered).toHaveBeenCalledOnce();
    expect(delivered).toHaveBeenCalledWith('Inkloom · 番茄钟', expect.objectContaining({ body: '写得好！' }));
    fireEvent.click(screen.getByRole('switch', { name: '系统通知' }));
    fireEvent.click(button('开始专注计时'));
    act(() => vi.advanceTimersByTime(60_000));
    expect(delivered).toHaveBeenCalledOnce();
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
