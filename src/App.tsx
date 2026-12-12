import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BookOpen, CodeXml, FilePlus2, FolderOpen, PanelLeft, Save, Search, Settings2, Sparkles, X } from 'lucide-react';
import { isDesktop } from './bridge/tauri';
import { MarkdownEditor } from './components/Editor/MarkdownEditor';
import type { FindRequest } from './components/Editor/FindReplaceBar';
import type { WorkspaceSearchRequest } from './components/Sidebar/WorkspaceSearch';
import { FileExportMenu } from './components/Window/FileExportMenu';
import { Sidebar } from './components/Sidebar/Sidebar';
import { StatusBar } from './components/StatusBar/StatusBar';
import { useWindowMaximized, WindowControls } from './components/Window/WindowControls';
import type { SettingsCategory } from './components/Settings/SettingsModal';
import type { Origin } from './components/ui/useSurfaceMotion';
import { useEditorStore, type LayoutSnapshot } from './stores/useEditorStore';
import { useSettingsStore, watchTransparencyPreference } from './stores/useSettingsStore';
import { shortcut } from './utils/shortcut';

const AiLayoutModal = lazy(() => import('./components/Editor/AiLayoutModal'));
const SettingsModal = lazy(() => import('./components/Settings/SettingsModal'));

function useAutoSave() {
  // Subscribe here without rerendering App on every source character or idle rich-text sync.
  useEffect(() => {
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      const { autoSave, autoSaveDelayMs } = useSettingsStore.getState().settings;
      const { path, dirty, busy, notice, mode } = useEditorStore.getState();
      if (mode === 'source' && autoSave && path && dirty && !busy && !notice) {
        timer = window.setTimeout(() => void useEditorStore.getState().save(true), autoSaveDelayMs);
      }
    }
    const stopEditor = useEditorStore.subscribe(schedule);
    const stopSettings = useSettingsStore.subscribe(schedule);
    schedule();
    return () => { window.clearTimeout(timer); stopEditor(); stopSettings(); };
  }, []);
}

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPresented, setSettingsPresented] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>('appearance');
  const [layout, setLayout] = useState<LayoutSnapshot | null>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const layoutButton = useRef<HTMLButtonElement>(null);
  const settingsOrigin = useRef<Origin>(null);
  const layoutOrigin = useRef<Origin>(null);
  const openSettings = (origin: Origin, category: SettingsCategory = 'appearance') => {
    settingsOrigin.current = origin;
    setSettingsCategory(category);
    setSettingsOpen(true);
  };
  const openAiLayout = useCallback((from?: DOMRect) => {
    const { documentId, mode, path, busy, editingLocked, flushRichContent } = useEditorStore.getState();
    if (busy || editingLocked || settingsOpen || settingsPresented) return;
    layoutOrigin.current = from ?? layoutButton.current;
    setLayout({ documentId, mode, path, content: flushRichContent() });
  }, [settingsOpen, settingsPresented]);
  const [find, setFind] = useState<FindRequest | null>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const [workspaceSearch, setWorkspaceSearch] = useState<WorkspaceSearchRequest | null>(null);
  const closeFind = useCallback(() => setFind(null), []);
  const openFind = useCallback((replace: boolean) => setFind((previous) => ({ replace, revision: (previous?.revision ?? 0) + 1, origin: findButton })), []);
  useEffect(() => { if (settingsOpen) setSettingsPresented(true); }, [settingsOpen]);
  const editor = useEditorStore(useShallow(({ path, dirty, busy, editingLocked, mode, notice, feedback, newDocument, openDocument, save, setMode, clearNotice }) =>
    ({ path, dirty, busy, editingLocked, mode, notice, feedback, newDocument, openDocument, save, setMode, clearNotice })));
  const { showSidebar, showStatusBar, error, update } = useSettingsStore(useShallow(({ settings, error, update }) =>
    ({ showSidebar: settings.showSidebar, showStatusBar: settings.showStatusBar, error, update })));
  useAutoSave();
  const maximized = useWindowMaximized();
  const macTitleBar = isDesktop && /^Mac/i.test(navigator.platform);
  const notice = editor.notice ?? editor.feedback;
  const filename = editor.path?.split(/[/\\]/).at(-1) ?? '未命名文档';

  useEffect(() => {
    void useEditorStore.getState().initialize(useSettingsStore.getState().load());
    const stopTransparency = watchTransparencyPreference();
    function beforeUnload(event: BeforeUnloadEvent) {
      useEditorStore.getState().flushRichContent();
      if (!useEditorStore.getState().dirty) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', beforeUnload);
    const closeListener = isDesktop ? getCurrentWindow().onCloseRequested((event) => {
      useEditorStore.getState().flushRichContent();
      if (useEditorStore.getState().dirty && !window.confirm('当前文档尚未保存，确定退出吗？')) event.preventDefault();
    }).catch(() => undefined) : null;
    return () => {
      stopTransparency();
      window.removeEventListener('beforeunload', beforeUnload);
      void closeListener?.then((unlisten) => unlisten?.());
    };
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      const e = useEditorStore.getState();
      const s = useSettingsStore.getState();
      const key = event.key.toLowerCase();
      if (layout) return;
      if (key === ',' && !event.shiftKey) {
        event.preventDefault();
        if (event.repeat) return;
        if (!settingsOpen && !settingsPresented) openSettings(settingsButton.current);
        else setSettingsOpen(open => !open);
        return;
      }
      if (settingsOpen || settingsPresented) return;
      if (isDesktop && !event.shiftKey && (key === 'n' || key === 'o')) {
        event.preventDefault();
        if (!event.repeat) {
          if (key === 'n') e.newDocument();
          else void e.openDocument();
        }
        return;
      }
      if (key === 'l' && event.shiftKey) { event.preventDefault(); openAiLayout(); return; }
      if (key === 's') { event.preventDefault(); void (event.shiftKey ? e.saveAs() : e.save()); }
      if (key === 'p' && !event.shiftKey) { event.preventDefault(); void e.exportDocument('pdf'); }
      if (key === 'f' || key === 'h') {
        event.preventDefault();
        if (event.shiftKey) {
          if (!s.settings.showSidebar) void s.update({ showSidebar: true });
          e.setSidebarTab('search');
          setWorkspaceSearch((previous) => ({ replace: key === 'h', revision: (previous?.revision ?? 0) + 1 }));
        } else openFind(key === 'h');
      }
      if (key === '/') { event.preventDefault(); e.setMode(e.mode === 'rich' ? 'source' : 'rich'); }
      if (key === '\\') { event.preventDefault(); void s.update({ showSidebar: !s.settings.showSidebar }); }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [settingsOpen, settingsPresented, layout, openFind, openAiLayout]);

  return <div className="app-shell" data-desktop={isDesktop} data-maximized={maximized}>
    <header className="app-header" data-tauri-drag-region="deep">
      <div className="brand">
        {macTitleBar && <WindowControls platform="macos" maximized={maximized} />}
        <button className="icon-button" aria-label="切换侧边栏" aria-pressed={showSidebar} title={`切换侧边栏 · ${shortcut('\\')}`} onClick={() => void update({ showSidebar: !showSidebar })}><PanelLeft size={17} /></button>
        <span className="brand-mark"><BookOpen size={17} /></span><span>Inkloom</span>{!isDesktop && <small>预览</small>}
      </div>
      <div className="document-title" title={editor.path ?? undefined}>{editor.dirty && <i aria-label="未保存" />}{filename}</div>
      <div className="header-end">
        <div className="header-actions" aria-label="文档工具" role="group">
          <button className="icon-button" aria-label="新建文档" disabled={editor.busy} title={isDesktop ? `新建文档 · ${shortcut('N')}` : '新建文档'} onClick={editor.newDocument}><FilePlus2 size={17} /></button>
          <button className="icon-button" aria-label="打开文档" disabled={editor.busy} title={isDesktop ? `打开文档 · ${shortcut('O')}` : '打开文档'} onClick={() => void editor.openDocument()}><FolderOpen size={17} /></button>
          <button className="icon-button" aria-label="保存文档" disabled={editor.busy} title={`保存 · ${shortcut('S')}`} onClick={() => void editor.save()}><Save size={17} /></button>
          <FileExportMenu disabled={editor.busy} />
          <span className="tool-divider" aria-hidden="true" />
          <button ref={layoutButton} className="icon-button" aria-label="AI 排版" title={`AI 排版 · ${shortcut('Shift', 'L')}`} disabled={editor.busy || editor.editingLocked} onClick={() => openAiLayout()}><Sparkles size={17} /></button>
          <button ref={findButton} className="icon-button" aria-label="查找与替换" aria-pressed={Boolean(find)} title={`查找 · ${shortcut('F')}\n替换 · ${shortcut('H')}`} onClick={() => find ? closeFind() : openFind(false)}><Search size={17} /></button>
          <button className="icon-button" aria-label="源码模式" aria-pressed={editor.mode === 'source'} title={`切换源码 · ${shortcut('/')}`} onClick={() => editor.setMode(editor.mode === 'rich' ? 'source' : 'rich')}><CodeXml size={17} /></button>
          <button ref={settingsButton} className="icon-button" aria-label="写作设置" title={`设置 · ${shortcut(',')}`} onClick={event => openSettings(event.currentTarget)}><Settings2 size={17} /></button>
        </div>
        {!macTitleBar && <WindowControls platform="windows" maximized={maximized} />}
      </div>
    </header>
    <main className="app-main">
      <Sidebar open={showSidebar} searchRequest={workspaceSearch} />
      <div className="editor-pane">
        {(notice || error) && <div role="status" className="notice"><span>{notice ?? error}</span>
          {notice ? <button className="icon-button" aria-label="关闭提示" onClick={editor.clearNotice}><X size={15} /></button>
            : <button className="subtle-button" onClick={event => openSettings(event.currentTarget)}>打开设置</button>}</div>}
        <MarkdownEditor find={find} closeFind={closeFind} openAiLayout={openAiLayout} />
      </div>
    </main>
    {showStatusBar && <StatusBar onSettings={openSettings} />}
    {layout && <Suspense fallback={null}>
      <AiLayoutModal snapshot={layout} origin={layoutOrigin} onClose={() => setLayout(null)} onOpenAiSettings={() => { setLayout(null); openSettings(settingsButton.current, 'ai'); }} />
    </Suspense>}
    {(settingsOpen || settingsPresented) && <Suspense fallback={null}>
      <SettingsModal open={settingsOpen} origin={settingsOrigin} initialCategory={settingsCategory} onClose={() => setSettingsOpen(false)}
        onReopen={() => setSettingsOpen(true)} onExited={() => setSettingsPresented(false)} />
    </Suspense>}
  </div>;
}
