import { invoke, isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { DocumentPayload, FileNode } from '../types/document';
import { defaultSettings, type AppSettings, type SystemFont } from '../types/settings';
import { builtinThemes, type ThemeMeta } from '../types/theme';

const settingsKey = 'inkloom.preview.settings';
const draftKey = 'inkloom.preview.draft';
const previewPath = '预览草稿.md';
const filters = [{ name: 'Markdown', extensions: ['md', 'markdown'] }];
export const isDesktop = isTauri();

export const windowActions = {
  async minimize(): Promise<void> {
    if (isDesktop) await getCurrentWindow().minimize();
  },
  async toggleMaximize(): Promise<void> {
    if (isDesktop) await getCurrentWindow().toggleMaximize();
  },
  async close(): Promise<void> {
    if (isDesktop) await getCurrentWindow().close();
  },
  async isMaximized(): Promise<boolean> {
    return isDesktop ? getCurrentWindow().isMaximized() : false;
  },
  async onResized(listener: () => void): Promise<() => void> {
    return isDesktop ? getCurrentWindow().onResized(listener) : () => {};
  },
  async setTheme(mode: ThemeMeta['mode']): Promise<void> {
    if (isDesktop) await getCurrentWindow().setTheme(mode);
  },
};
export const welcome = `# 从一页开始

Inkloom 是一个把正文放在中心的 Markdown 编辑器。

## 按自己的方式写

- 在所见即所得和源码之间切换，不用离开正文。
- 试试暖纸、暗夜或冷灰主题，调出舒服的字号和行距。
- 打开本地 Markdown 文件，或从空白的一页开始。

> 给文字一点空间，给思路留一盏灯。

## 快捷操作

使用 **Ctrl / ⌘ + S** 保存；使用 **Ctrl / ⌘ + /** 切换编辑模式。

\`\`\`python
message = "Hello, Inkloom"
print(message)
\`\`\`
`;

const previewFonts: SystemFont[] = [
  { name: 'Arial', monospace: false }, { name: 'Consolas', monospace: true },
  { name: 'Cascadia Code', monospace: true }, { name: 'Menlo', monospace: true },
  { name: 'Microsoft YaHei UI', monospace: false }, { name: 'PingFang SC', monospace: false },
  { name: 'Segoe UI', monospace: false }, { name: '宋体', monospace: false },
  { name: '微软雅黑', monospace: false }, { name: '苹方', monospace: false },
];

export const desktop = {
  async getSystemFonts(): Promise<SystemFont[]> {
    return isDesktop ? invoke('get_system_fonts') : previewFonts;
  },
  async initialDocument(): Promise<DocumentPayload | null> {
    if (isDesktop) return null;
    const content = localStorage.getItem(draftKey);
    return content === null ? null : { path: previewPath, content };
  },
  async pickDocument(): Promise<string | null> {
    if (isDesktop) return open({ multiple: false, filters });
    if (localStorage.getItem(draftKey) !== null) return previewPath;
    throw new Error('浏览器预览没有已保存的草稿；打开本地文件请使用桌面版。');
  },
  async pickWorkspace(): Promise<string | null> {
    if (isDesktop) return open({ directory: true, multiple: false });
    throw new Error('打开本地文件夹请使用桌面版。');
  },
  async pickSavePath(): Promise<string | null> {
    return isDesktop ? save({ filters, defaultPath: '未命名.md' }) : previewPath;
  },
  async readDocument(path: string): Promise<DocumentPayload> {
    if (isDesktop) return invoke('read_document', { path });
    return { path, content: localStorage.getItem(draftKey) ?? welcome };
  },
  async saveDocument(path: string, content: string): Promise<void> {
    if (isDesktop) await invoke('save_document', { path, content });
    else localStorage.setItem(draftKey, content);
  },
  async workspaceTree(path: string): Promise<FileNode[]> {
    return isDesktop ? invoke('workspace_tree', { path }) : [];
  },
  async getSettings(): Promise<AppSettings> {
    if (isDesktop) return invoke('get_settings');
    return { ...defaultSettings, ...JSON.parse(localStorage.getItem(settingsKey) ?? '{}') };
  },
  async putSettings(settings: AppSettings): Promise<void> {
    if (isDesktop) await invoke('put_settings', { settings });
    else localStorage.setItem(settingsKey, JSON.stringify(settings));
  },
  async resetSettings(): Promise<AppSettings> {
    if (isDesktop) return invoke('reset_settings');
    localStorage.removeItem(settingsKey);
    return { ...defaultSettings };
  },
  async getThemes(): Promise<ThemeMeta[]> {
    return isDesktop ? invoke('get_themes') : builtinThemes;
  },
  async getThemeCss(id: string): Promise<string> {
    return isDesktop ? invoke('get_theme_css', { id }) : '';
  },
};
