import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { desktop } from '../bridge/tauri';
import { useSettingsStore } from '../stores/useSettingsStore';
import { defaultSettings } from '../types/settings';

beforeEach(async () => {
  localStorage.clear();
  await useSettingsStore.getState().load();
});

afterEach(() => vi.restoreAllMocks());

describe('设置状态', () => {
  it('连续滑块变化仅写入已经在途的快照和最后一个值', async () => {
    let release!: () => void;
    const original = desktop.putSettings;
    const write = vi.spyOn(desktop, 'putSettings').mockImplementationOnce((settings) =>
      new Promise<void>((resolve) => { release = () => { void original(settings).then(resolve); }; }));
    const { update } = useSettingsStore.getState();
    const jobs = [update({ fontSize: 18 }), update({ fontSize: 19 }), update({ fontSize: 20 }), update({ fontSize: 21 })];
    expect(write).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue('--ink-font-size')).toBe('21px');
    release();
    await Promise.all(jobs);
    expect(write.mock.calls.map(([settings]) => settings.fontSize)).toEqual([18, 21]);
    expect((await desktop.getSettings()).fontSize).toBe(21);
  });

  it('只改字号时不重写主题和自定义 CSS 节点', async () => {
    const { update } = useSettingsStore.getState();
    await update({ customCss: ':root { --ink-border: rebeccapurple; }' });
    const node = document.querySelector('#inkloom-custom-css')?.firstChild;
    const writeVariable = vi.spyOn(document.documentElement.style, 'setProperty');
    await update({ fontSize: 21 });
    expect(document.querySelector('#inkloom-custom-css')?.firstChild).toBe(node);
    expect(writeVariable.mock.calls).toEqual([['--ink-font-size', '21px']]);
  });
  it('系统字体使用平台回退，已选字体按完整族名引用', async () => {
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--ink-font-family')).toBe('system-ui, sans-serif');
    expect(style.getPropertyValue('--ink-code-font')).toBe('ui-monospace, monospace');
    await useSettingsStore.getState().update({ fontFamily: '微软雅黑', codeFontFamily: 'Cascadia Code' });
    expect(style.getPropertyValue('--ink-font-family')).toBe('"微软雅黑", system-ui, sans-serif');
    expect(style.getPropertyValue('--ink-code-font')).toBe('"Cascadia Code", ui-monospace, monospace');
  });

  it('只迁移旧默认字体，不覆盖用户的自定义 CSS 字体栈', async () => {
    localStorage.setItem('inkloom.preview.settings', JSON.stringify({
      fontFamily: '"SF Pro Text", "Segoe UI Variable Text", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif',
      codeFontFamily: 'Consolas, monospace',
    }));
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().settings.fontFamily).toBe('system');
    expect(useSettingsStore.getState().settings.codeFontFamily).toBe('Consolas, monospace');
    expect(document.documentElement.style.getPropertyValue('--ink-code-font')).toBe('Consolas, monospace');
  });
  it('即时切换代码块外观和行号，并写入预览配置', async () => {
    expect(document.documentElement.dataset.codeStyle).toBe('macos');
    expect(document.documentElement.dataset.codeLines).toBe('true');
    await useSettingsStore.getState().update({ codeBlockStyle: 'terminal', codeBlockLineNumbers: false });
    expect(document.documentElement.dataset.codeStyle).toBe('terminal');
    expect(document.documentElement.dataset.codeLines).toBe('false');
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().settings).toMatchObject({ codeBlockStyle: 'terminal', codeBlockLineNumbers: false });
  });
  it('使用内置预设和默认排版', () => {
    expect(useSettingsStore.getState().settings).toEqual(defaultSettings);
    expect(useSettingsStore.getState().themes.map((theme) => theme.id)).toEqual([
      'liquid-glass', 'liquid-glass-dark', 'apple-glass', 'apple-glass-dark', 'minimal-light', 'vellum-paper',
      'matcha-mist', 'obsidian-night', 'slate-nord', 'rose-pine',
    ]);
    expect(document.documentElement.dataset.theme).toBe('apple-glass');
    expect(document.documentElement.style.getPropertyValue('--ink-font-size')).toBe('17px');
  });

  it('切换两种液态玻璃主题并记住最后选择', async () => {
    const { update, load } = useSettingsStore.getState();
    await update({ theme: 'liquid-glass' });
    expect(document.documentElement.dataset.theme).toBe('liquid-glass');
    await update({ theme: 'liquid-glass-dark' });
    expect(document.documentElement.dataset.theme).toBe('liquid-glass-dark');
    await load();
    expect(useSettingsStore.getState().settings.theme).toBe('liquid-glass-dark');
  });

  it('迁移旧主题与动效设置；不覆盖原来的默认磨砂主题', async () => {
    localStorage.setItem('inkloom.preview.settings', JSON.stringify({ theme: 'miuix-liquid-dark', frameRateLimit: 'unsupported', assetsFolderName: '../outside' }));
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().settings).toMatchObject({ theme: 'liquid-glass-dark', frameRateLimit: 'auto', assetsFolderName: 'assets',
      motionStyle: 'standard', typingEffect: 'off' });
    await useSettingsStore.getState().update({ frameRateLimit: '30', motionStyle: 'fluid', typingEffect: 'ripple' });
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().settings.typingEffect).toBe('ripple');
    expect(document.documentElement.dataset.motionStyle).toBe('fluid');
    expect(document.documentElement.dataset.motion).toBe('30');
    expect(localStorage.getItem('inkloom.startup.motion')).toBe('30');
  });

  it('同步主题、排版及样式，并保留浏览器预览设置', async () => {
    await useSettingsStore.getState().update({ theme: 'apple-glass-dark', fontSize: 20, customCss: ':root { --ink-border: pink; }' });
    expect(document.documentElement.dataset.theme).toBe('apple-glass-dark');
    expect(localStorage.getItem('inkloom.startup.theme')).toBe('apple-glass-dark');
    expect(document.documentElement.style.getPropertyValue('--ink-font-size')).toBe('20px');
    expect(document.querySelector('#inkloom-custom-css')?.textContent).toContain('pink');
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().settings.fontSize).toBe(20);
  });

  it('旧设置默认显示桌宠和名言，可分别保存关闭并恢复默认', async () => {
    localStorage.setItem('inkloom.preview.settings', JSON.stringify({ showSidebar: false }));
    const { load, update, reset } = useSettingsStore.getState();
    await load();
    expect(useSettingsStore.getState().settings).toMatchObject({ showDeskPet: true, showDailyQuote: true, showSidebar: false });
    await update({ showDeskPet: false });
    expect(useSettingsStore.getState().settings.showDailyQuote).toBe(true);
    await update({ showDailyQuote: false });
    await load();
    expect(useSettingsStore.getState().settings).toMatchObject({ showDeskPet: false, showDailyQuote: false });
    await reset();
    expect(useSettingsStore.getState().settings).toMatchObject({ showDeskPet: true, showDailyQuote: true });
  });

  it('旧配置兼容 AI 和番茄钟；持久化有效设置并在重置后恢复默认', async () => {
    localStorage.setItem('inkloom.preview.settings', JSON.stringify({ showSidebar: false, pomodoroFocusMinutes: 0, pomodoroVolume: 123, aiDefaultPreset: 'invalid' }));
    const { load, update, reset } = useSettingsStore.getState();
    await load();
    expect(useSettingsStore.getState().settings).toMatchObject({ showSidebar: false, aiProvider: 'openai', aiDefaultPreset: 'auto',
      pomodoroFocusMinutes: 1, pomodoroShortBreakMinutes: 5, pomodoroVolume: 100, pomodoroNotify: true });
    await update({ aiProvider: 'claude', aiModel: ' custom-model ', aiCustomPrompt: '文'.repeat(1001),
      pomodoroLongBreakInterval: 99, pomodoroSound: 'bell', pomodoroCustomMessage: ' 到点了 ' });
    await load();
    expect(useSettingsStore.getState().settings).toMatchObject({ aiProvider: 'claude', aiModel: 'custom-model', aiCustomPrompt: '文'.repeat(1000),
      pomodoroLongBreakInterval: 10, pomodoroSound: 'bell', pomodoroCustomMessage: '到点了' });
    await reset();
    expect(useSettingsStore.getState().settings).toEqual(defaultSettings);
  });

  it('恢复默认设置并清空自定义样式', async () => {
    await useSettingsStore.getState().update({ theme: 'slate-nord', lineHeight: 2, customCss: 'body { color: red; }' });
    await useSettingsStore.getState().reset();
    expect(useSettingsStore.getState().settings).toEqual(defaultSettings);
    expect(document.documentElement.dataset.theme).toBe('apple-glass');
    expect(document.querySelector('#inkloom-custom-css')?.textContent).toBe('');
  });
});
