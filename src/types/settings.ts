export type EditorMode = 'rich' | 'source';
export type LineEnding = 'preserve' | 'lf' | 'crlf';

export interface AppSettings {
  theme: string;
  customCss: string;
  showSidebar: boolean;
  sidebarWidth: number;
  showStatusBar: boolean;
  fontFamily: string;
  codeFontFamily: string;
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
  theme: 'minimal-light', customCss: '', showSidebar: true, sidebarWidth: 252,
  showStatusBar: true, fontFamily: 'system-ui, sans-serif', codeFontFamily: 'ui-monospace, monospace',
  fontSize: 17, lineHeight: 1.75, contentMaxWidth: 780, defaultMode: 'rich',
  autoSave: false, autoSaveDelayMs: 800, spellCheck: false, typewriterMode: false,
  focusMode: false, tabSize: 2, lineEnding: 'preserve',
  imageInsertStrategy: 'relative', assetsFolderName: 'assets',
};
