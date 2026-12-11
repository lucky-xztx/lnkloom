import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowControls, useWindowMaximized } from '../components/Window/WindowControls';
import { applySettings, useSettingsStore, watchTransparencyPreference } from '../stores/useSettingsStore';
import type { BackdropMode } from '../bridge/tauri';
import { defaultSettings } from '../types/settings';

const shell = vi.hoisted(() => ({
  desktop: false,
  actions: {
    minimize: vi.fn<() => Promise<void>>(),
    toggleMaximize: vi.fn<() => Promise<void>>(),
    close: vi.fn<() => Promise<void>>(),
    isMaximized: vi.fn<() => Promise<boolean>>(),
    onResized: vi.fn<(listener: () => void) => Promise<() => void>>(),
    setTheme: vi.fn<(scheme: 'light' | 'dark') => Promise<void>>(),
    setBackdrop: vi.fn<(mode: BackdropMode) => Promise<void>>(),
  },
}));

vi.mock('../bridge/tauri', async (load) => ({
  ...await load<typeof import('../bridge/tauri')>(),
  get isDesktop() { return shell.desktop; },
  windowActions: shell.actions,
}));

beforeEach(() => {
  vi.resetAllMocks();
  shell.desktop = true;
  shell.actions.minimize.mockResolvedValue(undefined);
  shell.actions.toggleMaximize.mockResolvedValue(undefined);
  shell.actions.close.mockResolvedValue(undefined);
  shell.actions.isMaximized.mockResolvedValue(false);
  shell.actions.onResized.mockResolvedValue(() => {});
  shell.actions.setTheme.mockResolvedValue(undefined);
  shell.actions.setBackdrop.mockResolvedValue(undefined);
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('自绘窗口控制', () => {
  it('浏览器预览不显示窗口控制，也不调用系统主题接口', async () => {
    shell.desktop = false;
    render(<WindowControls platform="windows" maximized={false} />);
    expect(screen.queryByRole('group', { name: '窗口控制' })).toBeNull();
    await applySettings(defaultSettings);
    expect(shell.actions.setTheme).not.toHaveBeenCalled();
    expect(shell.actions.setBackdrop).not.toHaveBeenCalled();
  });

  it('Windows 按钮调用最小化、切换最大化和关闭请求', () => {
    render(<WindowControls platform="windows" maximized={false} />);
    fireEvent.click(screen.getByRole('button', { name: '最小化窗口' }));
    fireEvent.click(screen.getByRole('button', { name: '最大化窗口' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭窗口' }));
    expect(shell.actions.minimize).toHaveBeenCalledOnce();
    expect(shell.actions.toggleMaximize).toHaveBeenCalledOnce();
    expect(shell.actions.close).toHaveBeenCalledOnce();
  });

  it('缩放时更新还原按钮并注销窗口监听', async () => {
    let resize = () => {};
    const unlisten = vi.fn();
    shell.actions.onResized.mockImplementation(async (listener) => { resize = listener; return unlisten; });
    function TitleBar() { return <WindowControls platform="windows" maximized={useWindowMaximized()} />; }
    const view = render(<TitleBar />);
    await waitFor(() => expect(shell.actions.isMaximized).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: '最大化窗口' })).toBeTruthy();
    shell.actions.isMaximized.mockResolvedValue(true);
    act(() => resize());
    fireEvent.click(await screen.findByRole('button', { name: '还原窗口' }));
    expect(shell.actions.toggleMaximize).toHaveBeenCalledOnce();
    view.unmount();
    await waitFor(() => expect(unlisten).toHaveBeenCalledOnce());
  });

  it('macOS 三色按钮按关闭、最小化、缩放排列', () => {
    render(<WindowControls platform="macos" maximized={false} />);
    const group = screen.getByRole('group', { name: '窗口控制' });
    expect(within(group).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      '关闭窗口', '最小化窗口', '最大化窗口',
    ]);
  });

  it('将内置主题的浅色和深色设置同步到窗口', async () => {
    await applySettings({ ...defaultSettings, theme: 'apple-glass-dark' });
    expect(shell.actions.setTheme).toHaveBeenLastCalledWith('dark');
    expect(shell.actions.setBackdrop).toHaveBeenLastCalledWith('none');
    await applySettings({ ...defaultSettings, theme: 'liquid-glass' });
    expect(shell.actions.setTheme).toHaveBeenLastCalledWith('light');
    expect(shell.actions.setBackdrop).toHaveBeenLastCalledWith('liquid-light');
    await applySettings({ ...defaultSettings, theme: 'liquid-glass-dark' });
    expect(shell.actions.setTheme).toHaveBeenLastCalledWith('dark');
    expect(shell.actions.setBackdrop).toHaveBeenLastCalledWith('liquid-dark');
    await applySettings({ ...defaultSettings, theme: 'vellum-paper' });
    expect(shell.actions.setTheme).toHaveBeenLastCalledWith('light');
    expect(shell.actions.setBackdrop).toHaveBeenLastCalledWith('none');
  });

  it('开启降低透明度时清除材质，关闭时恢复选中的主题材质', async () => {
    const add = vi.fn<(type: string, listener: (event: { matches: boolean }) => void) => void>();
    const remove = vi.fn();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: add, removeEventListener: remove })));
    const prior = useSettingsStore.getState().settings;
    const settings = { ...defaultSettings, theme: 'liquid-glass' };
    useSettingsStore.setState({ settings });
    const stop = watchTransparencyPreference();
    try {
      await applySettings(settings);
      expect(shell.actions.setBackdrop).toHaveBeenLastCalledWith('none');
      const listener = add.mock.calls[0][1];
      listener({ matches: false });
      expect(shell.actions.setBackdrop).toHaveBeenLastCalledWith('liquid-light');
      listener({ matches: true });
      expect(shell.actions.setBackdrop).toHaveBeenLastCalledWith('none');
    } finally {
      stop();
      useSettingsStore.setState({ settings: prior });
    }
    expect(remove).toHaveBeenCalledWith('change', add.mock.calls[0][1]);
  });

  it('原生命令拒绝时保持不透明回退', async () => {
    shell.actions.setBackdrop.mockRejectedValueOnce(new Error('not supported'));
    await applySettings({ ...defaultSettings, theme: 'liquid-glass-dark' });
    expect(document.documentElement.dataset.backdropUnavailable).toBe('true');
    await applySettings(defaultSettings);
    expect(document.documentElement.dataset.backdropUnavailable).toBeUndefined();
  });

  it('未知主题从计算后的 CSS 读取窗口明暗', async () => {
    await applySettings({ ...defaultSettings, theme: 'custom:graphite', customCss: ':root { color-scheme: dark; }' });
    expect(shell.actions.setTheme).toHaveBeenLastCalledWith('dark');
  });
});
