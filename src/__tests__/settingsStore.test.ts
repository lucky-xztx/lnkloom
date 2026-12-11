import { beforeEach, describe, expect, it } from 'vitest';
import { useSettingsStore } from '../stores/useSettingsStore';
import { defaultSettings } from '../types/settings';

beforeEach(async () => {
  localStorage.clear();
  await useSettingsStore.getState().load();
});

describe('设置状态', () => {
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
      'miuix-liquid', 'miuix-liquid-dark', 'apple-glass', 'apple-glass-dark', 'minimal-light', 'vellum-paper',
      'matcha-mist', 'obsidian-night', 'slate-nord', 'rose-pine',
    ]);
    expect(document.documentElement.dataset.theme).toBe('apple-glass');
    expect(document.documentElement.style.getPropertyValue('--ink-font-size')).toBe('17px');
  });

  it('切换两种 MIUIX 主题并记住最后选择', async () => {
    const { update, load } = useSettingsStore.getState();
    await update({ theme: 'miuix-liquid' });
    expect(document.documentElement.dataset.theme).toBe('miuix-liquid');
    await update({ theme: 'miuix-liquid-dark' });
    expect(document.documentElement.dataset.theme).toBe('miuix-liquid-dark');
    await load();
    expect(useSettingsStore.getState().settings.theme).toBe('miuix-liquid-dark');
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

  it('恢复默认设置并清空自定义样式', async () => {
    await useSettingsStore.getState().update({ theme: 'slate-nord', lineHeight: 2, customCss: 'body { color: red; }' });
    await useSettingsStore.getState().reset();
    expect(useSettingsStore.getState().settings).toEqual(defaultSettings);
    expect(document.documentElement.dataset.theme).toBe('apple-glass');
    expect(document.querySelector('#inkloom-custom-css')?.textContent).toBe('');
  });
});
