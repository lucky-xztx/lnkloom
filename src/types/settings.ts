export type EditorMode = 'rich' | 'source';
export type LineEnding = 'preserve' | 'lf' | 'crlf';
export type FrameRateLimit = 'auto' | '60' | '30' | 'off';

export function normalizeThemeId(id: string): string {
  if (id === 'miuix-liquid') return 'liquid-glass';
  if (id === 'miuix-liquid-dark') return 'liquid-glass-dark';
  return id;
}

export function normalizeFrameRateLimit(raw: unknown): FrameRateLimit {
  return raw === '60' || raw === '30' || raw === 'off' ? raw : 'auto';
}

export function isValidAssetsFolderName(name: string): boolean {
  const stem = name.split('.')[0].trimEnd();
  return !!name && [...name].length <= 64 && !/[. ]$/.test(name) && !/[\\/:*?"<>|\p{Cc}]/u.test(name)
    && !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/i.test(stem);
}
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
  showDeskPet: boolean;
  showDailyQuote: boolean;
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
  frameRateLimit: FrameRateLimit;
  tempDataDir: string;
}

export const defaultSettings: AppSettings = {
  theme: 'apple-glass', customCss: '', showSidebar: true, sidebarWidth: 252,
  showStatusBar: true, showDeskPet: true, showDailyQuote: true,
  fontFamily: 'system', codeFontFamily: 'system',
  codeBlockStyle: 'macos', codeBlockLineNumbers: true,
  fontSize: 17, lineHeight: 1.75, contentMaxWidth: 780, defaultMode: 'rich',
  autoSave: false, autoSaveDelayMs: 800, spellCheck: false, typewriterMode: false,
  focusMode: false, tabSize: 2, lineEnding: 'preserve',
  imageInsertStrategy: 'relative', assetsFolderName: 'assets', frameRateLimit: 'auto', tempDataDir: '',
};
