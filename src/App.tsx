import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BookOpen, CodeXml, FilePlus2, FolderOpen, PanelLeft, Save, Settings2, X } from 'lucide-react';
import { isDesktop } from './bridge/tauri';
import { MarkdownEditor } from './components/Editor/MarkdownEditor';
import { SettingsModal } from './components/Settings/SettingsModal';
import { Sidebar } from './components/Sidebar/Sidebar';
import { StatusBar } from './components/StatusBar/StatusBar';
import { useEditorStore } from './stores/useEditorStore';
import { useSettingsStore } from './stores/useSettingsStore';

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const editor = useEditorStore();
  const { settings, error, update } = useSettingsStore();
  const filename = editor.path?.split(/[/\\]/).at(-1) ?? '未命名文档';

  useEffect(() => {
    void useSettingsStore.getState().load().then(() => useEditorStore.getState().initialize());
    function beforeUnload(event: BeforeUnloadEvent) {
      if (!useEditorStore.getState().dirty) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', beforeUnload);
    const closeListener = isDesktop ? getCurrentWindow().onCloseRequested((event) => {
      if (useEditorStore.getState().dirty && !window.confirm('当前文档尚未保存，确定退出吗？')) event.preventDefault();
    }).catch(() => undefined) : null;
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      void closeListener?.then((unlisten) => unlisten?.());
    };
  }, []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const e = useEditorStore.getState();
      const s = useSettingsStore.getState();
      const key = event.key.toLowerCase();
      if (key === ',') { event.preventDefault(); setSettingsOpen((open) => !open); return; }
      if (settingsOpen) return;
      if (key === 's') { event.preventDefault(); void e.save(); }
      if (key === '/') { event.preventDefault(); e.setMode(e.mode === 'rich' ? 'source' : 'rich'); }
      if (key === '\\') { event.preventDefault(); void s.update({ showSidebar: !s.settings.showSidebar }); }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [settingsOpen]);

  useEffect(() => {
    if (!settings.autoSave || !editor.path || !editor.dirty || editor.busy || editor.notice) return;
    const id = window.setTimeout(() => void useEditorStore.getState().save(true), settings.autoSaveDelayMs);
    return () => window.clearTimeout(id);
  }, [settings.autoSave, settings.autoSaveDelayMs, editor.path, editor.content, editor.dirty, editor.busy, editor.notice]);

  return <div className="app-shell">
    <header className="app-header">
      <div className="brand"><span className="brand-mark"><BookOpen size={17} /></span><span>Inkloom</span>{!isDesktop && <small>预览</small>}</div>
      <div className="document-title" title={editor.path ?? undefined}>{editor.dirty && <i aria-label="未保存" />}{filename}</div>
      <div className="header-actions">
        <button className="icon-button" aria-label="切换侧边栏" aria-pressed={settings.showSidebar} title="侧边栏 (Ctrl / ⌘ + \\)" onClick={() => void update({ showSidebar: !settings.showSidebar })}><PanelLeft size={17} /></button>
        <button className="icon-button" aria-label="新建文档" disabled={editor.busy} title="新建文档" onClick={editor.newDocument}><FilePlus2 size={17} /></button>
        <button className="icon-button" aria-label="打开文档" disabled={editor.busy} title="打开文档" onClick={() => void editor.openDocument()}><FolderOpen size={17} /></button>
        <button className="icon-button" aria-label="保存文档" disabled={editor.busy} title="保存 (Ctrl / ⌘ + S)" onClick={() => void editor.save()}><Save size={17} /></button>
        <button className="icon-button" aria-label="源码模式" aria-pressed={editor.mode === 'source'} title="切换源码 (Ctrl / ⌘ + /)" onClick={() => editor.setMode(editor.mode === 'rich' ? 'source' : 'rich')}><CodeXml size={18} /></button>
        <button className="icon-button" aria-label="写作设置" title="设置 (Ctrl / ⌘ + ,)" onClick={() => setSettingsOpen(true)}><Settings2 size={17} /></button>
      </div>
    </header>
    <main className="app-main">
      {settings.showSidebar && <Sidebar />}
      <div className="editor-pane">
        {(editor.notice || error) && <div role="status" className="notice"><span>{editor.notice ?? error}</span>
          {editor.notice ? <button className="icon-button" aria-label="关闭提示" onClick={editor.clearNotice}><X size={15} /></button>
            : <button className="subtle-button" onClick={() => setSettingsOpen(true)}>打开设置</button>}</div>}
        <MarkdownEditor />
      </div>
    </main>
    {settings.showStatusBar && <StatusBar onSettings={() => setSettingsOpen(true)} />}
    {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
  </div>;
}
