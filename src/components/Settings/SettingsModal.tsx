import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { effectiveFrameRateLimit, measureDisplayRefreshRate, prefersReducedMotion } from '../../utils/motion';
import { Check, CodeXml, Palette, PenLine, SlidersHorizontal, Sparkles, Type, X } from 'lucide-react';
import { desktop, isDesktop, type DataDirInfo } from '../../bridge/tauri';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { isValidAssetsFolderName, resolveCodeFont, resolveProseFont, type CodeBlockStyle, type EditorMode, type FrameRateLimit, type LineEnding, type SystemFont } from '../../types/settings';
import { SearchableSelect, type SelectOption } from '../ui/SearchableSelect';
import { RangeSlider, SegmentedControl, ToggleSwitch } from '../ui/Controls';
import { AiSettings } from './AiSettings';
import { PomodoroSettings } from './PomodoroSettings';

const categories = [
  { id: 'appearance', label: '主题与外观', intro: '选择主题，调整工作区里显示的界面元素。', icon: Palette },
  { id: 'layout', label: '字体与排版', intro: '调整正文的字体、间距和阅读宽度。', icon: Type },
  { id: 'code', label: '代码块', intro: '选择代码的外观和阅读辅助。语言可在每个代码块顶部单独选择。', icon: CodeXml },
  { id: 'writing', label: '编辑器行为', intro: '配置打开、保存和写作辅助。', icon: PenLine },
  { id: 'ai', label: 'AI 排版', intro: '连接自己的模型。只在主动生成在线方案时发送文档。', icon: Sparkles },
  { id: 'css', label: '自定义 CSS', intro: '为当前主题叠加一层自己的样式。', icon: SlidersHorizontal },
] as const;
export type SettingsCategory = (typeof categories)[number]['id'];
function fontChoices(fonts: SystemFont[] | null, current: string, monospace: boolean): SelectOption[] {
  const families = monospace ? [...(fonts ?? [])].sort((a, b) => Number(b.monospace) - Number(a.monospace)) : fonts ?? [];
  const options: SelectOption[] = [{ value: 'system', label: monospace ? '跟随系统等宽' : '跟随系统', keywords: ['默认', '系统', 'system'] }];
  for (const font of families) {
    if (font.name === 'system') continue;
    options.push({ value: font.name, label: font.name, hint: monospace && font.monospace ? '等宽' : undefined,
      fontPreview: (monospace ? resolveCodeFont : resolveProseFont)(font.name) });
  }
  if (!options.some((option) => option.value === current)) {
    options.splice(1, 0, { value: current, label: current.includes(',') ? '保留已有自定义字体' : current, hint: '当前设置', keywords: [current] });
  }
  return options;
}
const modes: { value: EditorMode; label: string }[] = [{ value: 'rich', label: '所见即所得' }, { value: 'source', label: '源码' }];
const endings: { value: LineEnding; label: string }[] = [{ value: 'preserve', label: '跟随原文' }, { value: 'lf', label: 'LF' }, { value: 'crlf', label: 'CRLF' }];
const codeStyles: { id: CodeBlockStyle; name: string; note: string }[] = [
  { id: 'macos', name: 'macOS 窗口', note: '三色圆点与独立工具条' },
  { id: 'minimal', name: '极简现代', note: '淡底与紧凑工具条' },
  { id: 'github', name: 'GitHub 文档', note: '平直底色与分隔线' },
  { id: 'terminal', name: '深色终端', note: '始终使用深色高亮' },
];

function Card({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <section className="settings-group">
    <div className="settings-group-header"><h4>{title}</h4>{description && <p>{description}</p>}</div>
    <div className="settings-card">{children}</div>
  </section>;
}

const rates: { value: FrameRateLimit; label: string }[] = [
  { value: 'auto', label: '自动' }, { value: '60', label: '60 FPS' }, { value: '30', label: '30 FPS' }, { value: 'off', label: '关闭' },
];

function MotionSettings() {
  const frameRateLimit = useSettingsStore((state) => state.settings.frameRateLimit);
  const update = useSettingsStore((state) => state.update);
  const [hz, setHz] = useState<number | null>(null);
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const stop = new AbortController();
    void measureDisplayRefreshRate(stop.signal).then((value) => { if (!stop.signal.aborted) setHz(value); });
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(prefersReducedMotion());
    query?.addEventListener('change', change);
    return () => { stop.abort(); query?.removeEventListener('change', change); };
  }, []);
  return <Card title="动效与帧率" description="自动：跟随 WebView 的刷新节奏，不设应用上限。60/30 档仅限制界面过渡与应用平滑滚动。">
    <SegmentedControl title="界面动效" description={reduced ? '系统已开启减少动态效果。' : hz ? `当前窗口实测约 ${hz} Hz，仅供参考。` : '窗口刷新率取决于系统、显示器和 WebView。'}
      items={rates} value={frameRateLimit} onChange={(value) => void update({ frameRateLimit: value })} />
  </Card>;
}

function StorageSettings() {
  const { tempDataDir, assetsFolderName } = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const [info, setInfo] = useState<DataDirInfo | null>(null);
  const [folder, setFolder] = useState(assetsFolderName);
  const [dirError, setDirError] = useState('');
  const [folderError, setFolderError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setFolder(assetsFolderName); setFolderError(''); }, [assetsFolderName]);
  useEffect(() => {
    let active = true;
    if (!busy) void desktop.getDataDirInfo().then((value) => { if (active) setInfo(value); })
      .catch((error: unknown) => { if (active) { setInfo(null); setDirError(String(error)); } });
    return () => { active = false; };
  }, [busy, tempDataDir]);
  async function choose(reset: boolean) {
    setBusy(true);
    setDirError('');
    try {
      const selected = reset ? '' : await desktop.pickDirectory();
      if (selected !== null) await update({ tempDataDir: selected });
    } catch (error) { setDirError(String(error)); }
    finally { setBusy(false); }
  }
  function commitFolder() {
    const name = folder.trim();
    if (!isValidAssetsFolderName(name)) { setFolderError('请输入一个有效的子目录名，不要填写路径或设备名。'); return; }
    setFolderError('');
    setFolder(name);
    if (assetsFolderName !== name) void update({ assetsFolderName: name });
  }
  const origin = info?.isCustom ? '自定义目录' : info?.activePath === info?.installDataPath ? '安装目录' : '用户应用数据目录';
  return <Card title="临时数据与图片存储" description="未命名草稿图片暂存在这里；保存文档后，图片存到 Markdown 旁边。">
    <div className="setting-row storage-row">
      <span className="control-caption"><span>临时数据目录{info?.activePath ? ` · ${origin}` : ''}</span>
        {info?.activePath && <small className="storage-path" title={info.activePath}>{info.activePath}</small>}
        {(dirError || info?.fallbackReason) && <small role={dirError ? 'alert' : undefined}>{dirError || info?.fallbackReason}</small>}</span>
      <span className="storage-actions"><button className="subtle-button" disabled={!isDesktop || busy} onClick={() => void choose(false)}>选择目录…</button>
        <button className="subtle-button" disabled={!isDesktop || busy || !tempDataDir} onClick={() => void choose(true)}>恢复默认</button></span>
    </div>
    <label className="setting-row storage-row"><span className="control-caption"><span>文档图片子目录名</span>
      <small>{folderError || '只影响以后写入的图片，不移动已有文件。'}</small></span>
      <input className="assets-folder-input" aria-label="文档图片子目录名" aria-invalid={!!folderError} maxLength={128} value={folder}
        onChange={(event) => { setFolder(event.currentTarget.value); setFolderError(''); }} onBlur={commitFolder}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />
    </label>
  </Card>;
}

function FontSetting({ title, description, value, options, onChange }: {
  title: string; description: string; value: string; options: SelectOption[]; onChange: (value: string) => void;
}) {
  return <div className="setting-row font-setting">
    <span className="control-caption"><span>{title}</span><small>{description}</small></span>
    <SearchableSelect className="font-select" ariaLabel={title} value={value} options={options}
      onChange={onChange} searchPlaceholder="搜索字体名称…" />
  </div>;
}

export function SettingsModal({ open, onClose, onExited, initialCategory = 'appearance' }: { open: boolean; onClose: () => void; onExited: () => void; initialCategory?: SettingsCategory }) {
  const { settings, themes, systemFonts, fontError, loadSystemFonts, update, reset, error } = useSettingsStore();
  const [category, setCategory] = useState<SettingsCategory>(initialCategory);
  useLayoutEffect(() => { if (open) setCategory(initialCategory); }, [open, initialCategory]);
  const ref = useRef<HTMLDialogElement>(null);
  const pane = useRef<HTMLElement>(null);
  const active = categories.find(({ id }) => id === category) ?? categories[0];
  const proseFonts = useMemo(() => fontChoices(systemFonts, settings.fontFamily, false), [systemFonts, settings.fontFamily]);
  const codeFonts = useMemo(() => fontChoices(systemFonts, settings.codeFontFamily, true), [systemFonts, settings.codeFontFamily]);
  const fontStatus = fontError ? '暂时无法读取本机字体，仍可跟随系统。'
    : systemFonts === null ? '正在读取字体…' : !isDesktop ? '浏览器预览仅提供示例字体。'
      : systemFonts.length === 0 ? '没有读取到本机字体，仍可跟随系统。' : null;
  const exitRef = useRef(onExited);
  useLayoutEffect(() => { exitRef.current = onExited; }, [onExited]);
  useLayoutEffect(() => {
    const dialog = ref.current;
    return () => dialog?.close();
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (open) {
      if (dialog && !dialog.open) {
        dialog.showModal();
        dialog.focus({ preventScroll: true });
      }
      return;
    }
    const finish = () => { dialog?.close(); exitRef.current(); };
    if (!dialog?.open || effectiveFrameRateLimit(settings.frameRateLimit) === 'off') { finish(); return; }
    const timer = window.setTimeout(finish, 190);
    return () => window.clearTimeout(timer);
  }, [open, settings.frameRateLimit]);
  useEffect(() => { if (category === 'layout' || category === 'code') void loadSystemFonts(); }, [category, loadSystemFonts]);

  return <dialog ref={ref} className="settings-modal" data-closing={!open} aria-labelledby="settings-heading" tabIndex={-1}
    onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="settings-shell" inert={!open}>
      <header className="settings-header">
        <div className="settings-brand"><SlidersHorizontal size={18} aria-hidden="true" /><h2 id="settings-heading">写作设置</h2></div>
        <button className="icon-button" aria-label="关闭设置" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="settings-body">
        <nav aria-label="设置类别">
          {categories.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={category === id}
            onClick={() => { if (pane.current) pane.current.scrollTop = 0; setCategory(id); }}><Icon size={16} aria-hidden="true" /><span>{label}</span></button>)}
        </nav>
        <section key={category} className="settings-content ink-panel-in" ref={pane} aria-label={active.label}>
          <div className="settings-section-title"><h3>{active.label}</h3><p>{active.intro}</p></div>
          {category === 'appearance' && <>
            <Card title="主题" description={isDesktop ? '本地 CSS 可放入应用配置目录的 themes 文件夹；重启后会出现在这里。' : '这里可预览内置主题。自定义主题目录只在桌面版可用。'}>
              <div className="theme-grid" aria-label="可用主题">{themes.map((theme) => {
                const glass = theme.id.startsWith('apple-glass');
                const liquid = theme.id.startsWith('liquid-glass');
                const material = liquid ? '液态' : glass ? '磨砂' : !theme.builtin ? '本地' : theme.mode === 'dark' ? '深色' : '浅色';
                const preview = { '--preview-bg': theme.previewBg, '--preview-accent': theme.previewAccent, color: theme.previewFg } as CSSProperties;
                return <button key={theme.id} type="button" className="theme-card" data-glass={glass} data-liquid={liquid} title={theme.description} aria-pressed={settings.theme === theme.id} onClick={() => void update({ theme: theme.id })}>
                  <span className="theme-preview" data-glass={glass} data-liquid={liquid} data-mode={theme.mode} style={preview} aria-hidden="true">
                    <span className="preview-sidebar"><i /><i /><i /></span><span className="preview-paper"><strong>Aa</strong><i /><i /></span>
                    <span className="preview-badge">{material}</span>
                  </span>
                  <span className="theme-label">{theme.name} {settings.theme === theme.id && <Check size={15} aria-hidden="true" />}</span>
                </button>;
              })}</div>
            </Card>
            <Card title="界面布局">
              <ToggleSwitch title="显示侧边栏" description="在正文旁显示文件、大纲与搜索。" checked={settings.showSidebar} onChange={(showSidebar) => void update({ showSidebar })} />
              <RangeSlider title="侧边栏宽度" description="侧边栏展开时的默认宽度。" min={180} max={360} unit=" px" value={settings.sidebarWidth} onChange={(sidebarWidth) => void update({ sidebarWidth })} />
              <ToggleSwitch title="侧栏写作桌宠" description="在侧栏底部显示墨灵小猫与专注计时。" checked={settings.showDeskPet} onChange={(showDeskPet) => void update({ showDeskPet })} />
              <ToggleSwitch title="每日写作名言" description="在侧栏底部展示离线名言，可换一句或插入引用。" checked={settings.showDailyQuote} onChange={(showDailyQuote) => void update({ showDailyQuote })} />
              <ToggleSwitch title="显示状态栏" description="在窗口底部显示字数和主题切换。" checked={settings.showStatusBar} onChange={(showStatusBar) => void update({ showStatusBar })} />
            </Card>
            <MotionSettings />
          </>}
          {category === 'layout' && <Card title="正文排版">
            <FontSetting title="正文字体" description={fontStatus ?? '跟随系统，或从本机字体中选择。'} value={settings.fontFamily} options={proseFonts}
              onChange={(fontFamily) => void update({ fontFamily })} />
            <RangeSlider title="字号" description="仅改变正文显示大小。" min={12} max={28} unit=" px" value={settings.fontSize} onChange={(fontSize) => void update({ fontSize })} />
            <RangeSlider title="行高" description="按正文的字号等比计算。" min={1.2} max={2.6} step={0.05} value={settings.lineHeight} onChange={(lineHeight) => void update({ lineHeight })} />
            <RangeSlider title="正文最大宽度" description="减少宽窗口下过长的文本行。" min={460} max={1100} step={10} unit=" px" value={settings.contentMaxWidth} onChange={(contentMaxWidth) => void update({ contentMaxWidth })} />
          </Card>}
          {category === 'code' && <>
            <Card title="代码块视觉风格" description="只改变显示，不修改 Markdown 源文。">
              <div className="theme-grid code-style-grid">{codeStyles.map(({ id, name, note }) => <button type="button" key={id} className="theme-card code-style-card"
                aria-pressed={settings.codeBlockStyle === id} onClick={() => void update({ codeBlockStyle: id })}>
                <span className="code-block code-style-preview" data-preview-style={id} aria-hidden="true">
                  <span className="code-block-tools"><span className="code-block-dots"><i /><i /><i /></span><span>TypeScript</span></span>
                  <code><span className="hljs-keyword">const</span> title = <span className="hljs-string">'Inkloom'</span>;</code>
                </span>
                <span className="theme-label">{name}{settings.codeBlockStyle === id && <Check size={15} aria-hidden="true" />}</span><small>{note}</small>
              </button>)}</div>
            </Card>
            <Card title="代码显示">
              <ToggleSwitch title="显示行号" description="行号不会写进文件或复制内容。" checked={settings.codeBlockLineNumbers} onChange={(codeBlockLineNumbers) => void update({ codeBlockLineNumbers })} />
              <FontSetting title="代码字体" description={fontStatus ?? '等宽字体优先；同时应用于代码块、行内代码和源码。'} value={settings.codeFontFamily} options={codeFonts}
                onChange={(codeFontFamily) => void update({ codeFontFamily })} />
            </Card>
          </>}
          {category === 'writing' && <>
            <Card title="默认与保存">
              <SegmentedControl title="打开文档时使用" description="决定打开或创建文档时的编辑模式。" items={modes} value={settings.defaultMode} onChange={(defaultMode) => void update({ defaultMode })} />
              <ToggleSwitch title="自动保存" description="停下编辑后保存已命名的文件。" checked={settings.autoSave} onChange={(autoSave) => void update({ autoSave })} />
              {settings.autoSave && <RangeSlider title="自动保存延迟" description="停止输入后等待多久再保存。" min={300} max={5000} step={100} unit=" ms" value={settings.autoSaveDelayMs} onChange={(autoSaveDelayMs) => void update({ autoSaveDelayMs })} />}
              <SegmentedControl title="保存时的换行符" description="跟随原文，或统一成 LF / CRLF。" items={endings} value={settings.lineEnding} onChange={(lineEnding) => void update({ lineEnding })} />
            </Card>
            <Card title="写作辅助">
              <ToggleSwitch title="拼写检查" description="使用系统 WebView 提供的拼写提示。" checked={settings.spellCheck} onChange={(spellCheck) => void update({ spellCheck })} />
              <ToggleSwitch title="专注模式" description="淡化非当前段落。" checked={settings.focusMode} onChange={(focusMode) => void update({ focusMode })} />
              <ToggleSwitch title="打字机模式" description="编辑长文时让输入位置靠近视口中央。" checked={settings.typewriterMode} onChange={(typewriterMode) => void update({ typewriterMode })} />
              <RangeSlider title="源码缩进宽度" description="影响源码模式的缩进和 Tab 显示。" min={2} max={8} unit=" 空格" value={settings.tabSize} onChange={(tabSize) => void update({ tabSize })} />
            </Card>
            <PomodoroSettings />
            <StorageSettings />
          </>}
          {category === 'ai' && <Card title="连接与偏好"><AiSettings /></Card>}
          {category === 'css' && <Card title="覆盖主题样式" description="修改会即时应用。不要粘贴来源不明的样式。">
            <textarea aria-label="自定义 CSS" spellCheck={false} className="css-input" placeholder=":root { --ink-accent: #3b5bdb; }" value={settings.customCss}
              onChange={(event) => void update({ customCss: event.currentTarget.value })} />
          </Card>}
        </section>
      </div>
      <footer className="settings-footer">
        {error ? <span role="alert">{error}</span> : <small>更改即时生效</small>}
        <button className="subtle-button" onClick={() => { if (window.confirm('恢复全部设置到默认值？')) void reset(); }}>恢复默认设置</button>
        <button className="accent-button" onClick={onClose}>完成</button>
      </footer>
    </div>
  </dialog>;
}

export default SettingsModal;
