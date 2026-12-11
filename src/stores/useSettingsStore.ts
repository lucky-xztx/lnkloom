import { create } from 'zustand';
import { desktop, isDesktop, windowActions } from '../bridge/tauri';
import { defaultSettings, isValidAssetsFolderName, normalizeFontChoice, normalizeFrameRateLimit, normalizeThemeId, resolveCodeFont, resolveProseFont, type AppSettings, type SystemFont } from '../types/settings';
import { applyMotionSettings } from '../utils/motion';
import { builtinThemes, type ThemeMeta } from '../types/theme';

interface SettingsState {
  settings: AppSettings;
  themes: ThemeMeta[];
  systemFonts: SystemFont[] | null;
  fontError: string | null;
  error: string | null;
  loadSystemFonts: () => Promise<void>;
  load: () => Promise<void>;
  update: (patch: Partial<AppSettings>) => Promise<void>;
  reset: () => Promise<void>;
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
let renderRevision = 0;
let writeQueue: Promise<void> = Promise.resolve();
let settingsLoadFailed = false;
let fontLoad: Promise<void> | null = null;

function styleElement(id: string, css: string): void {
  let style = document.querySelector<HTMLStyleElement>(`#${id}`);
  if (!style) {
    style = document.createElement('style');
    style.id = id;
    document.head.append(style);
  }
  style.textContent = css;
}

export async function applySettings(settings: AppSettings): Promise<void> {
  const revision = ++renderRevision;
  const root = document.documentElement;
  const theme = normalizeThemeId(settings.theme);
  if (root.dataset.theme !== theme) root.dataset.theme = theme;
  try { localStorage.setItem('inkloom.startup.theme', theme); } catch { /* startup hint is optional */ }
  applyMotionSettings(normalizeFrameRateLimit(settings.frameRateLimit));
  root.style.setProperty('--ink-font-family', resolveProseFont(settings.fontFamily));
  root.style.setProperty('--ink-code-font', resolveCodeFont(settings.codeFontFamily));
  root.dataset.codeStyle = settings.codeBlockStyle;
  root.dataset.codeLines = String(settings.codeBlockLineNumbers);
  root.style.setProperty('--ink-font-size', `${settings.fontSize}px`);
  root.style.setProperty('--ink-line-height', String(settings.lineHeight));
  root.style.setProperty('--ink-content-max-width', `${settings.contentMaxWidth}px`);
  root.style.setProperty('--ink-sidebar-width', `${settings.sidebarWidth}px`);
  root.style.setProperty('--ink-tab-size', String(settings.tabSize));
  styleElement('inkloom-theme-css', '');
  styleElement('inkloom-custom-css', settings.customCss);
  try {
    if (settings.theme.startsWith('custom:')) {
      const css = await desktop.getThemeCss(settings.theme);
      if (revision === renderRevision) styleElement('inkloom-theme-css', css);
    }
  } catch (error) {
    if (revision === renderRevision) throw error;
  } finally {
    if (revision === renderRevision && isDesktop) {
      const preset = useSettingsStore.getState().themes.find((preset) => preset.id === theme && preset.builtin);
      // Custom CSS may declare its own scheme; its discovery metadata has no reliable mode.
      const scheme = preset?.mode ?? (getComputedStyle(root).colorScheme.split(/\s+/)[0] === 'dark' ? 'dark' : 'light');
      void windowActions.setTheme(scheme).catch(() => {});
    }
  }
}

function persist(task: () => Promise<void>): Promise<void> {
  const pending = writeQueue.then(task);
  writeQueue = pending.catch(() => {});
  return pending;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: { ...defaultSettings },
  themes: builtinThemes,
  systemFonts: null,
  fontError: null,
  error: null,
  async loadSystemFonts() {
    if (get().systemFonts !== null) return;
    if (!fontLoad) {
      set({ fontError: null });
      fontLoad = desktop.getSystemFonts()
        .then((systemFonts) => set({ systemFonts }))
        .catch((error: unknown) => set({ fontError: errorMessage(error) }))
        .finally(() => { fontLoad = null; });
    }
    await fontLoad;
  },
  async load() {
    const results = await Promise.allSettled([desktop.getSettings(), desktop.getThemes()]);
    const [settings, themes] = results;
    settingsLoadFailed = settings.status === 'rejected';
    if (settings.status === 'fulfilled') {
      const loaded = settings.value;
      const folder = loaded.assetsFolderName.trim();
      set({ settings: { ...loaded, theme: normalizeThemeId(loaded.theme), frameRateLimit: normalizeFrameRateLimit(loaded.frameRateLimit),
        assetsFolderName: isValidAssetsFolderName(folder) ? folder : 'assets',
        fontFamily: normalizeFontChoice(loaded.fontFamily, false), codeFontFamily: normalizeFontChoice(loaded.codeFontFamily, true) } });
    }
    if (themes.status === 'fulfilled') set({ themes: themes.value });
    const errors = results.flatMap((result) => result.status === 'rejected' ? [errorMessage(result.reason)] : []);
    await applySettings(get().settings).catch((error) => errors.push(errorMessage(error)));
    set({ error: errors.join('；') || null });
  },
  async update(patch) {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    const render = applySettings(settings);
    try {
      if (settingsLoadFailed) {
        await render;
        set({ error: '设置文件无法读入。修改仅在本次会话生效，恢复默认可重新启用保存。' });
        return;
      }
      await Promise.all([render, persist(() => desktop.putSettings(settings))]);
      if (get().settings === settings) set({ error: null });
    } catch (error) {
      if (get().settings === settings) set({ error: errorMessage(error) });
    }
  },
  async reset() {
    try {
      await persist(async () => {
        const settings = await desktop.resetSettings();
        settingsLoadFailed = false;
        set({ settings, error: null });
        await applySettings(settings);
      });
    } catch (error) {
      set({ error: errorMessage(error) });
    }
  },
}));
