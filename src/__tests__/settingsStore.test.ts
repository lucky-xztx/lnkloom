import { beforeEach, describe, expect, it } from 'vitest';
import { useSettingsStore } from '../stores/useSettingsStore';
import { defaultSettings } from '../types/settings';

beforeEach(async () => {
  localStorage.clear();
  await useSettingsStore.getState().load();
});

describe('设置状态', () => {
  it('使用内置预设和默认排版', () => {
    expect(useSettingsStore.getState().settings).toEqual(defaultSettings);
    expect(useSettingsStore.getState().themes.map((theme) => theme.id)).toEqual([
      'apple-glass', 'apple-glass-dark', 'minimal-light', 'vellum-paper', 'matcha-mist', 'obsidian-night', 'slate-nord', 'rose-pine',
    ]);
    expect(document.documentElement.dataset.theme).toBe('apple-glass');
    expect(document.documentElement.style.getPropertyValue('--ink-font-size')).toBe('17px');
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
