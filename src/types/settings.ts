export type EditorMode = 'rich' | 'source';
export type LineEnding = 'preserve' | 'lf' | 'crlf';
export type CodeBlockStyle = 'macos' | 'minimal' | 'github' | 'terminal';

export interface AppSettings {
  theme: string;
  customCss: string;
  showSidebar: boolean;
  sidebarWidth: number;
  showStatusBar: boolean;
  fontFamily: string;
  codeFontFamily: string;
  codeBlockStyle: CodeBlockStyle;
  codeBlockLineNumbers: boolean;
  fontSize: number;
  lineHeight: number;
  contentMaxWidth: number;
  defaultMode: EditorMode;
  autoSave: boolean;
  autoSaveDelayMs: number;
  spellCheck: boolean;
  typewriterMode: boolean;
  focusMode: boolean;
  tabSize: number;
  lineEnding: LineEnding;
  imageInsertStrategy: string;
  assetsFolderName: string;
}

export const defaultSettings: AppSettings = {
  theme: 'apple-glass', customCss: '', showSidebar: true, sidebarWidth: 252,
  showStatusBar: true,
  fontFamily: '"SF Pro Text", "Segoe UI Variable Text", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif',
  codeFontFamily: '"JetBrains Mono", "Cascadia Code", "SF Mono", ui-monospace, monospace',
  codeBlockStyle: 'macos', codeBlockLineNumbers: true,
  fontSize: 17, lineHeight: 1.75, contentMaxWidth: 780, defaultMode: 'rich',
  autoSave: false, autoSaveDelayMs: 800, spellCheck: false, typewriterMode: false,
  focusMode: false, tabSize: 2, lineEnding: 'preserve',
  imageInsertStrategy: 'relative', assetsFolderName: 'assets',
};
