import { create } from 'zustand';
import { desktop, isDesktop, windowActions, type BackdropMode } from '../bridge/tauri';
import { defaultSettings, isValidAssetsFolderName, normalizeFeatureSettings, normalizeFontChoice, normalizeFrameRateLimit, normalizeThemeId, resolveCodeFont, resolveProseFont, type AppSettings, type SystemFont } from '../types/settings';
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
let appliedTheme: string | undefined;
let appliedCss: string | undefined;
let themeLoad: Promise<void> | null = null;
interface WriteJob {
  run: () => Promise<void>;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
  merge: boolean;
}
const pendingWrites: WriteJob[] = [];
let writing = false;
let settingsLoadFailed = false;
let fontLoad: Promise<void> | null = null;
let backdropRevision = 0;
const reduceTransparency = '(prefers-reduced-transparency: reduce)';

function syncNativeBackdrop(theme: string, reduced = window.matchMedia?.(reduceTransparency).matches ?? false) {
  if (!isDesktop) return;
  const root = document.documentElement;
  const mode: BackdropMode = reduced ? 'none' : theme === 'liquid-glass' ? 'liquid-light'
    : theme === 'liquid-glass-dark' ? 'liquid-dark' : 'none';
  const revision = ++backdropRevision;
  delete root.dataset.backdropUnavailable;
  void windowActions.setBackdrop(mode).catch(() => {
    if (revision === backdropRevision && mode !== 'none') root.dataset.backdropUnavailable = 'true';
  });
}

export function watchTransparencyPreference(): () => void {
  if (!isDesktop) return () => {};
  const preference = window.matchMedia?.(reduceTransparency);
  const change = (event: MediaQueryListEvent) => syncNativeBackdrop(normalizeThemeId(useSettingsStore.getState().settings.theme), event.matches);
  preference?.addEventListener('change', change);
  return () => preference?.removeEventListener('change', change);
}

function styleElement(id: string, css: string): void {
  let style = document.querySelector<HTMLStyleElement>(`#${id}`);
  if (!style) {
    style = document.createElement('style');
    style.id = id;
    document.head.append(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

export async function applySettings(settings: AppSettings): Promise<void> {
  const root = document.documentElement;
  const theme = normalizeThemeId(settings.theme);
  const themeChanged = appliedTheme !== theme;
  const cssChanged = appliedCss !== settings.customCss;
  if (themeChanged) {
    appliedTheme = theme;
    root.dataset.theme = theme;
    try { localStorage.setItem('inkloom.startup.theme', theme); } catch { /* startup hint is optional */ }
    styleElement('inkloom-theme-css', '');
  }
  if (cssChanged) {
    appliedCss = settings.customCss;
    styleElement('inkloom-custom-css', settings.customCss);
  }
  const motion = normalizeFrameRateLimit(settings.frameRateLimit);
  if (root.dataset.motion !== motion) applyMotionSettings(motion);
  if (root.dataset.motionStyle !== settings.motionStyle) root.dataset.motionStyle = settings.motionStyle;
  const variables = {
    '--ink-font-family': resolveProseFont(settings.fontFamily), '--ink-code-font': resolveCodeFont(settings.codeFontFamily),
    '--ink-font-size': `${settings.fontSize}px`, '--ink-line-height': String(settings.lineHeight),
    '--ink-content-max-width': `${settings.contentMaxWidth}px`, '--ink-sidebar-width': `${settings.sidebarWidth}px`,
    '--ink-tab-size': String(settings.tabSize),
  };
  for (const [name, value] of Object.entries(variables)) if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  if (root.dataset.codeStyle !== settings.codeBlockStyle) root.dataset.codeStyle = settings.codeBlockStyle;
  const lines = String(settings.codeBlockLineNumbers);
  if (root.dataset.codeLines !== lines) root.dataset.codeLines = lines;

  function syncNativeTheme() {
    if (!isDesktop) return;
    const preset = useSettingsStore.getState().themes.find((item) => item.id === theme && item.builtin);
    // The effective scheme of user CSS comes from the final cascade, not its metadata.
    const scheme = preset?.mode ?? (getComputedStyle(root).colorScheme?.split(/\s+/)[0] === 'dark' ? 'dark' : 'light');
    void windowActions.setTheme(scheme).catch(() => {});
    syncNativeBackdrop(theme);
  }
  if (themeChanged) {
    const revision = ++renderRevision;
    themeLoad = null;
    if (theme.startsWith('custom:')) {
      themeLoad = desktop.getThemeCss(theme).then((css) => {
        if (revision === renderRevision) styleElement('inkloom-theme-css', css);
      }).catch((error: unknown) => {
        if (revision === renderRevision) { appliedTheme = undefined; throw error; }
      }).finally(() => {
        if (revision === renderRevision) { themeLoad = null; syncNativeTheme(); }
      });
    } else syncNativeTheme();
  } else if (cssChanged && !themeLoad) syncNativeTheme();
  if (themeLoad) await themeLoad;
}

// Coalesce only adjacent updates; a reset is an ordering barrier.
function persist(run: () => Promise<void>, merge = false): Promise<void> {
  const tail = pendingWrites.at(-1);
  if (merge && tail?.merge) { tail.run = run; return tail.promise; }
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, failed) => { resolve = done; reject = failed; });
  pendingWrites.push({ run, promise, resolve, reject, merge });
  if (!writing) void drainWrites();
  return promise;
}

async function drainWrites() {
  writing = true;
  while (pendingWrites.length) {
    const job = pendingWrites.shift()!;
    try { await job.run(); job.resolve(); }
    catch (error) { job.reject(error); }
  }
  writing = false;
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
      set({ settings: normalizeFeatureSettings({ ...defaultSettings, ...loaded, theme: normalizeThemeId(loaded.theme), frameRateLimit: normalizeFrameRateLimit(loaded.frameRateLimit),
        assetsFolderName: isValidAssetsFolderName(folder) ? folder : 'assets',
        fontFamily: normalizeFontChoice(loaded.fontFamily, false), codeFontFamily: normalizeFontChoice(loaded.codeFontFamily, true) }) });
    }
    if (themes.status === 'fulfilled') set({ themes: themes.value });
    const errors = results.flatMap((result) => result.status === 'rejected' ? [errorMessage(result.reason)] : []);
    await applySettings(get().settings).catch((error) => errors.push(errorMessage(error)));
    set({ error: errors.join('；') || null });
  },
  async update(patch) {
    const settings = normalizeFeatureSettings({ ...get().settings, ...patch });
    set({ settings });
    const render = applySettings(settings);
    try {
      if (settingsLoadFailed) {
        await render;
        set({ error: '设置文件无法读入。修改仅在本次会话生效，恢复默认可重新启用保存。' });
        return;
      }
      await Promise.all([render, persist(() => desktop.putSettings(settings), true)]);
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
