export type EditorMode = 'rich' | 'source';
export type LineEnding = 'preserve' | 'lf' | 'crlf';
export type CodeBlockStyle = 'macos' | 'minimal' | 'github' | 'terminal';
export interface SystemFont { name: string; monospace: boolean }

const proseSystem = 'system-ui, sans-serif';
const codeSystem = 'ui-monospace, monospace';
const oldProseDefault = '"SF Pro Text", "Segoe UI Variable Text", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif';
const oldCodeDefault = '"JetBrains Mono", "Cascadia Code", "SF Mono", ui-monospace, monospace';

export function normalizeFontChoice(raw: string, monospace: boolean): string {
  const font = raw.trim();
  return !font || font === (monospace ? codeSystem : proseSystem) ||
    font === (monospace ? oldCodeDefault : oldProseDefault) ? 'system' : font;
}

function resolveFont(raw: string, monospace: boolean): string {
  const font = normalizeFontChoice(raw, monospace);
  const fallback = monospace ? codeSystem : proseSystem;
  if (font === 'system') return fallback;
  if (font.includes(',')) return font;
  const safeName = font.replace(/[\u0000-\u001f\u007f]/g, '').replace(/["\\]/g, '\\$&');
  return `"${safeName}", ${fallback}`;
}

export const resolveProseFont = (font: string) => resolveFont(font, false);
export const resolveCodeFont = (font: string) => resolveFont(font, true);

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
  fontFamily: 'system', codeFontFamily: 'system',
  codeBlockStyle: 'macos', codeBlockLineNumbers: true,
  fontSize: 17, lineHeight: 1.75, contentMaxWidth: 780, defaultMode: 'rich',
  autoSave: false, autoSaveDelayMs: 800, spellCheck: false, typewriterMode: false,
  focusMode: false, tabSize: 2, lineEnding: 'preserve',
  imageInsertStrategy: 'relative', assetsFolderName: 'assets',
};
