export type AiProvider = 'openai' | 'claude';
export type AiLayoutPreset = 'auto' | 'tech-note' | 'article' | 'study-summary' | 'meeting-brief' | 'clean-only';
export type PomodoroSound = 'chime' | 'bell' | 'wood' | 'digital' | 'none';

export const aiPresets: Record<AiLayoutPreset, string> = {
  auto: '智能推荐', 'tech-note': '技术笔记', article: '文章', 'study-summary': '学习总结',
  'meeting-brief': '会议纪要', 'clean-only': '只清理格式',
};
export const aiDefaults = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', name: 'OpenAI 兼容' },
  claude: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-20250514', name: 'Claude / Anthropic' },
};

export type EditorMode = 'rich' | 'source';
export type LineEnding = 'preserve' | 'lf' | 'crlf';
export type FrameRateLimit = 'auto' | '60' | '30' | 'off';
export type MotionStyle = 'subtle' | 'standard' | 'fluid';
export type TypingEffect = 'off' | 'glow' | 'ripple';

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
  motionStyle: MotionStyle;
  typingEffect: TypingEffect;
  tempDataDir: string;
  aiProvider: AiProvider;
  aiBaseUrl: string;
  aiModel: string;
  aiDefaultPreset: AiLayoutPreset;
  aiCustomPrompt: string;
  pomodoroFocusMinutes: number;
  pomodoroShortBreakMinutes: number;
  pomodoroLongBreakMinutes: number;
  pomodoroLongBreakInterval: number;
  pomodoroAutoStartBreak: boolean;
  pomodoroAutoStartFocus: boolean;
  pomodoroSound: PomodoroSound;
  pomodoroVolume: number;
  pomodoroNotify: boolean;
  pomodoroCustomMessage: string;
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
  motionStyle: 'standard', typingEffect: 'off',
  aiProvider: 'openai', aiBaseUrl: '', aiModel: '', aiDefaultPreset: 'auto', aiCustomPrompt: '',
  pomodoroFocusMinutes: 25, pomodoroShortBreakMinutes: 5, pomodoroLongBreakMinutes: 15,
  pomodoroLongBreakInterval: 4, pomodoroAutoStartBreak: false, pomodoroAutoStartFocus: false,
  pomodoroSound: 'chime', pomodoroVolume: 70, pomodoroNotify: true, pomodoroCustomMessage: '',
};

export function normalizeFeatureSettings(settings: AppSettings): AppSettings {
  const limit = (value: number, min: number, max: number, fallback: number) =>
    Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
  const text = (value: unknown, max: number) => typeof value === 'string' ? [...value.trim()].slice(0, max).join('') : '';
  return {
    ...settings,
    motionStyle: settings.motionStyle === 'subtle' || settings.motionStyle === 'fluid' ? settings.motionStyle : 'standard',
    typingEffect: settings.typingEffect === 'glow' || settings.typingEffect === 'ripple' ? settings.typingEffect : 'off',
    aiProvider: settings.aiProvider === 'claude' ? 'claude' : 'openai',
    aiBaseUrl: text(settings.aiBaseUrl, 2048), aiModel: text(settings.aiModel, 200),
    aiDefaultPreset: Object.hasOwn(aiPresets, settings.aiDefaultPreset) ? settings.aiDefaultPreset : 'auto',
    aiCustomPrompt: text(settings.aiCustomPrompt, 1000),
    pomodoroFocusMinutes: limit(settings.pomodoroFocusMinutes, 1, 180, 25),
    pomodoroShortBreakMinutes: limit(settings.pomodoroShortBreakMinutes, 1, 60, 5),
    pomodoroLongBreakMinutes: limit(settings.pomodoroLongBreakMinutes, 1, 90, 15),
    pomodoroLongBreakInterval: limit(settings.pomodoroLongBreakInterval, 2, 10, 4),
    pomodoroSound: ['chime', 'bell', 'wood', 'digital', 'none'].includes(settings.pomodoroSound) ? settings.pomodoroSound : 'chime',
    pomodoroVolume: limit(settings.pomodoroVolume, 0, 100, 70),
    pomodoroAutoStartBreak: settings.pomodoroAutoStartBreak === true,
    pomodoroAutoStartFocus: settings.pomodoroAutoStartFocus === true,
    pomodoroNotify: settings.pomodoroNotify !== false,
    pomodoroCustomMessage: text(settings.pomodoroCustomMessage, 120),
  };
}
