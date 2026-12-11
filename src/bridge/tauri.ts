import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { DocumentPayload, FileNode } from '../types/document';
import type { ExportDocument } from '../utils/documentExport';
import type { SearchOptions } from '../utils/searchMatch';
import { defaultSettings, type AiLayoutPreset, type AiProvider, type AppSettings, type SystemFont } from '../types/settings';
import { builtinThemes, type ThemeMeta } from '../types/theme';

const settingsKey = 'inkloom.preview.settings';
const draftKey = 'inkloom.preview.draft';
const previewPath = '预览草稿.md';
export interface DataDirInfo {
  activePath: string;
  installDataPath: string | null;
  defaultFallbackPath: string;
  isCustom: boolean;
  fallbackReason: string | null;
}
export interface SavedImageResult { markdownSrc: string; previewUrl: string }
export interface SaveDocumentResult { savedContent: string; promotedMap: Record<string, string> }
export interface WorkspaceMatch { start: number; end: number; line: number; column: number; preview: string }
export interface WorkspaceSearchResult {
  groups: { path: string; relativePath: string; matches: WorkspaceMatch[] }[];
  totalMatches: number; matchedFiles: number; scannedFiles: number; skippedFiles: number; truncated: boolean; planToken: string | null;
}
export interface WorkspaceReplaceResult {
  filesChanged: number; replacements: number; updatedPaths: string[]; skippedConflicts: string[]; errors: { path: string; message: string }[];
}
export interface AiEndpoint { provider: AiProvider; baseUrl: string }
export interface AiConnection extends AiEndpoint { model: string }
export interface AiLayoutRequest extends AiConnection { preset: AiLayoutPreset; instruction: string; markdown: string }
export interface AiLayoutResult { summary: string[]; markdown: string }
export interface AiKeyStatus { configured: boolean; masked?: string | null }

export const isDesktop = isTauri();
function desktopAi<T>(command: string, args: Record<string, unknown>): Promise<T> {
  if (!isDesktop) return Promise.reject(new Error('在线 AI 仅在桌面版可用。'));
  return invoke<T>(command, args);
}
export const ai = {
  keyStatus: (endpoint: AiEndpoint) => desktopAi<AiKeyStatus>('get_ai_key_status', { ...endpoint }),
  saveKey: (endpoint: AiEndpoint, apiKey: string) => desktopAi<AiKeyStatus>('save_ai_api_key', { ...endpoint, apiKey }),
  test: (connection: AiConnection, apiKey?: string) => desktopAi<void>('test_ai_connection', { ...connection, apiKey }),
  format: (request: AiLayoutRequest) => desktopAi<AiLayoutResult>('format_markdown_with_ai', { ...request }),
};
export type BackdropMode = 'none' | 'liquid-light' | 'liquid-dark';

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
  async setBackdrop(mode: BackdropMode): Promise<void> {
    if (isDesktop) await invoke('set_window_backdrop', { mode });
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
    if (isDesktop) return invoke('pick_open_document');
    if (localStorage.getItem(draftKey) !== null) return previewPath;
    throw new Error('浏览器预览没有已保存的草稿；打开本地文件请使用桌面版。');
  },
  async pickWorkspace(): Promise<string | null> {
    if (isDesktop) return invoke('pick_workspace');
    throw new Error('打开本地文件夹请使用桌面版。');
  },
  async pickSavePath(defaultName?: string): Promise<string | null> {
    return isDesktop ? invoke('pick_save_document', { defaultName }) : previewPath;
  },
  async readDocument(path: string): Promise<DocumentPayload> {
    if (isDesktop) return invoke('read_document', { path });
    return { path, content: localStorage.getItem(draftKey) ?? welcome };
  },
  async saveDocument(path: string, content: string): Promise<void> {
    if (isDesktop) await invoke('save_document', { path, content });
    else localStorage.setItem(draftKey, content);
  },
  async saveDocumentWithDrafts(path: string, content: string, draftTokens: string[], assetsFolderName: string): Promise<SaveDocumentResult> {
    if (!isDesktop) throw new Error('浏览器预览不访问桌面草稿目录。');
    return invoke('save_document_with_drafts', { path, content, draftTokens, assetsFolderName });
  },
  async saveDocumentWithAssets(path: string, sourceDocumentPath: string | null, content: string, draftTokens: string[], relativeImages: string[], assetsFolderName: string, imageSpans?: { start: number; end: number }[]): Promise<SaveDocumentResult> {
    if (!isDesktop) throw new Error('跨目录复制文档图片需要桌面版。');
    return invoke('save_document_with_assets', { path, sourceDocumentPath, content, draftTokens, relativeImages, assetsFolderName, imageSpans });
  },
  async exportHtml(html: string, defaultName: string): Promise<string | null> {
    return isDesktop ? invoke('export_html_file', { html, defaultName }) : null;
  },
  async exportText(text: string, defaultName: string): Promise<string | null> {
    return isDesktop ? invoke('export_text_file', { text, defaultName }) : null;
  },
  async exportDocx(doc: ExportDocument, documentPath: string | null, defaultName: string): Promise<string | null> {
    if (!isDesktop) throw new Error('Word 导出需要桌面版。');
    return invoke('export_docx_file', { doc, documentPath, defaultName });
  },
  async searchWorkspace(workspace: string, options: SearchOptions): Promise<WorkspaceSearchResult> {
    if (!isDesktop) throw new Error('工作区搜索需要桌面版。');
    return invoke('search_workspace', { workspace, options });
  },
  async replaceInWorkspace(workspace: string, planToken: string, replacement: string): Promise<WorkspaceReplaceResult> {
    if (!isDesktop) throw new Error('工作区替换需要桌面版。');
    return invoke('replace_in_workspace', { workspace, planToken, replacement });
  },
  async pickDirectory(): Promise<string | null> {
    return isDesktop ? invoke('pick_temp_data_dir') : null;
  },
  async getDataDirInfo(): Promise<DataDirInfo> {
    return isDesktop ? invoke('get_data_dir_info') : {
      activePath: '', installDataPath: null, defaultFallbackPath: '', isCustom: false,
      fallbackReason: '浏览器预览不能访问桌面数据目录。',
    };
  },
  async savePastedImage(documentPath: string | null, base64Data: string, assetsFolderName: string): Promise<SavedImageResult> {
    if (!isDesktop) throw new Error('浏览器预览不写入桌面图片文件。');
    return invoke('save_pasted_image', { documentPath, base64Data, assetsFolderName });
  },
  async readLocalImage(documentPath: string | null, src: string): Promise<string> {
    if (!isDesktop) throw new Error('本地相对图片需要桌面版。');
    return invoke('read_local_image', { documentPath, src });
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
