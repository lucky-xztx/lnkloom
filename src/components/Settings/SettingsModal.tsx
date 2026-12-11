import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, X } from 'lucide-react';
import { isDesktop } from '../../bridge/tauri';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { defaultSettings, type EditorMode, type LineEnding } from '../../types/settings';

type Category = 'appearance' | 'layout' | 'writing' | 'css';
const categories: [Category, string][] = [['appearance', '主题与外观'], ['layout', '字体与排版'], ['writing', '编辑器行为'], ['css', '自定义 CSS']];
const fontPresets = [
  ['现代无衬线', defaultSettings.fontFamily],
  ['书卷衬线', '"Songti SC", "SimSun", Georgia, serif'],
  ['极客等宽', defaultSettings.codeFontFamily],
] as const;

function Slider({ title, value, min, max, step = 1, end = '', change }: {
  title: string; value: number; min: number; max: number; step?: number; end?: string; change: (value: number) => void;
}) {
  return <label className="setting-field"><span>{title}<output>{value}{end}</output></span>
    <input type="range" className="accent-control" value={value} min={min} max={max} step={step} onChange={(event) => change(event.currentTarget.valueAsNumber)} />
  </label>;
}

function Toggle({ title, checked, change }: { title: string; checked: boolean; change: (checked: boolean) => void }) {
  return <label className="toggle-field"><span>{title}</span><input type="checkbox" checked={checked} onChange={(event) => change(event.currentTarget.checked)} /></label>;
}

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const { settings, themes, update, reset, error } = useSettingsStore();
  const [category, setCategory] = useState<Category>('appearance');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);

  return <dialog ref={ref} className="settings-modal" aria-labelledby="settings-heading"
    onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="settings-shell">
      <header className="settings-header"><div><h2 id="settings-heading">写作设置</h2><p>让编辑器适应你的写作习惯。</p></div>
        <button className="icon-button" aria-label="关闭设置" onClick={onClose}><X size={19} /></button></header>
      <div className="settings-body">
        <nav aria-label="设置类别">{categories.map(([id, label]) => <button key={id} aria-pressed={category === id} onClick={() => setCategory(id)}>{label}</button>)}</nav>
        <section className="settings-content">
          {category === 'appearance' && <>
            <h3>主题</h3>
            <div className="theme-grid">{themes.map((theme) => {
              const glass = theme.id.startsWith('apple-glass');
              const preview = { '--preview-bg': theme.previewBg, '--preview-accent': theme.previewAccent, color: theme.previewFg } as CSSProperties;
              return <button key={theme.id} className="theme-card" data-glass={glass} aria-pressed={settings.theme === theme.id} onClick={() => void update({ theme: theme.id })}>
                <span className="theme-preview" data-glass={glass} style={preview} aria-hidden="true">
                  <span className="preview-sidebar"><i /><i /><i /></span>
                  <span className="preview-paper"><strong>Aa</strong><i /><i /></span>
                  <span className="preview-badge">{!theme.builtin ? '本地' : theme.mode === 'dark' ? '深色' : '浅色'}</span>
                </span>
                <span className="theme-label">{theme.name} {settings.theme === theme.id && <Check size={15} />}</span>
                <small>{theme.description}</small>
              </button>;
            })}</div>
            <p className="settings-hint">{isDesktop ? '把 .css 文件放入应用配置目录的 themes 文件夹，重启后会出现在此处。' : '这是浏览器预览；加载本地主题请使用桌面版。'}</p>
            <Toggle title="显示侧边栏" checked={settings.showSidebar} change={(showSidebar) => void update({ showSidebar })} />
            <Slider title="侧边栏宽度" value={settings.sidebarWidth} min={180} max={360} end=" px" change={(sidebarWidth) => void update({ sidebarWidth })} />
            <Toggle title="显示状态栏" checked={settings.showStatusBar} change={(showStatusBar) => void update({ showStatusBar })} />
          </>}
          {category === 'layout' && <>
            <h3>排版</h3>
            <div className="font-presets" aria-label="正文字体预设">{fontPresets.map(([label, fontFamily]) =>
              <button key={label} aria-pressed={fontFamily === settings.fontFamily} onClick={() => void update({ fontFamily })}>{label}</button>)}</div>
            <label className="setting-field">正文 CSS 字体栈<input value={settings.fontFamily} onChange={(event) => void update({ fontFamily: event.target.value })} /></label>
            <label className="setting-field">代码 CSS 字体栈<input value={settings.codeFontFamily} onChange={(event) => void update({ codeFontFamily: event.target.value })} /></label>
            <Slider title="字号" value={settings.fontSize} min={12} max={28} end=" px" change={(fontSize) => void update({ fontSize })} />
            <Slider title="行高" value={settings.lineHeight} min={1.2} max={2.6} step={0.05} change={(lineHeight) => void update({ lineHeight })} />
            <Slider title="正文最大宽度" value={settings.contentMaxWidth} min={460} max={1100} step={10} end=" px" change={(contentMaxWidth) => void update({ contentMaxWidth })} />
          </>}
          {category === 'writing' && <>
            <h3>编辑器行为</h3>
            <label className="setting-field">打开文档时使用<select value={settings.defaultMode} onChange={(event) => void update({ defaultMode: event.target.value as EditorMode })}>
              <option value="rich">所见即所得</option><option value="source">源码</option></select></label>
            <Toggle title="自动保存已命名的文档" checked={settings.autoSave} change={(autoSave) => void update({ autoSave })} />
            <Slider title="自动保存延迟" value={settings.autoSaveDelayMs} min={300} max={5000} step={100} end=" ms" change={(autoSaveDelayMs) => void update({ autoSaveDelayMs })} />
            <Toggle title="拼写检查" checked={settings.spellCheck} change={(spellCheck) => void update({ spellCheck })} />
            <Toggle title="专注模式（淡化非当前段落）" checked={settings.focusMode} change={(focusMode) => void update({ focusMode })} />
            <Toggle title="打字机模式（输入位置居中）" checked={settings.typewriterMode} change={(typewriterMode) => void update({ typewriterMode })} />
            <Slider title="源码缩进宽度" value={settings.tabSize} min={2} max={8} change={(tabSize) => void update({ tabSize })} />
            <label className="setting-field">保存时的换行符<select value={settings.lineEnding} onChange={(event) => void update({ lineEnding: event.target.value as LineEnding })}>
              <option value="preserve">跟随原文档</option><option value="lf">LF</option><option value="crlf">CRLF</option></select></label>
          </>}
          {category === 'css' && <>
            <h3>自定义 CSS</h3><p className="settings-hint">即时应用在当前主题之后。不要粘贴不可信的样式。</p>
            <textarea aria-label="自定义 CSS" spellCheck={false} className="css-input" placeholder=":root { --ink-accent: #6947bc; }" value={settings.customCss}
              onChange={(event) => void update({ customCss: event.target.value })} />
          </>}
        </section>
      </div>
      <footer className="settings-footer">{error && <span role="alert">{error}</span>}
        <button className="subtle-button" onClick={() => { if (window.confirm('恢复全部设置到默认值？')) void reset(); }}>恢复默认设置</button>
        <button className="accent-button" onClick={onClose}>完成</button>
      </footer>
    </div>
  </dialog>;
}

export default SettingsModal;
