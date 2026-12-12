import { memo, useMemo, useRef, type PointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ChevronRight, FilePlus2, FileText, Folder, FolderOpen, Keyboard, ListTree, RefreshCw, Search } from 'lucide-react';
import { isDesktop } from '../../bridge/tauri';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { defaultSettings } from '../../types/settings';
import type { FileNode } from '../../types/document';
import { extractHeadings } from '../../utils/markdown';
import { smoothScrollElementTo } from '../../utils/motion';
import { shortcut } from '../../utils/shortcut';
import { WorkspaceSearch, type WorkspaceSearchRequest } from './WorkspaceSearch';
import { SidebarCompanion } from './SidebarCompanion';
import { useSpringTrack } from '../ui/useSurfaceMotion';

const FileTree = memo(function FileTreeView({ nodes, path }: { nodes: FileNode[]; path: string | null }) {
  return <ul className="file-tree">{nodes.map((node) => <li key={node.path}>
    {node.isDir
      ? <details><summary title={node.path}><ChevronRight size={13} /><Folder size={15} /><span>{node.name}</span></summary><FileTree nodes={node.children} path={path} /></details>
      : <button className="file-entry" aria-current={path === node.path ? 'page' : undefined} title={node.path}
          onClick={() => void useEditorStore.getState().openDocument(node.path)}><FileText size={15} /> <span>{node.name}</span></button>}
  </li>)}</ul>;
});

function ShortcutHints() {
  return <div className="sidebar-hints" aria-label="操作提示">
    <strong><Keyboard size={15} />常用快捷键</strong>
    <p><span>切换源码</span><kbd>{shortcut('/')}</kbd></p>
    <p><span>文档查找</span><kbd>{shortcut('F')}</kbd></p>
    <p><span>另存为</span><kbd>{shortcut('Shift', 'S')}</kbd></p>
    <p><span>打开设置</span><kbd>{shortcut(',')}</kbd></p>
  </div>;
}

function jumpToHeading(line: number, index: number) {
  const source = document.querySelector<HTMLTextAreaElement>('#inkloom-source');
  if (source) {
    const offset = source.value.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    source.focus();
    source.setSelectionRange(offset, offset);
    smoothScrollElementTo(source, Math.max(0, line - 2) * (parseFloat(getComputedStyle(source).lineHeight) || 24));
    return;
  }
  const viewport = document.querySelector<HTMLElement>('.editor-scroll');
  const heading = viewport?.querySelectorAll('.tiptap > :is(h1,h2,h3,h4,h5,h6)')[index];
  if (viewport && heading) {
    const rect = heading.getBoundingClientRect();
    const frame = viewport.getBoundingClientRect();
    smoothScrollElementTo(viewport, viewport.scrollTop + rect.top - frame.top - (viewport.clientHeight - rect.height) / 2);
  }
}

const clampSidebarWidth = (width: number) => Math.round(Math.min(360, Math.max(180, width)));

function SidebarResizer() {
  const current = useSettingsStore((state) => state.settings.sidebarWidth);
  const drag = useRef<{ pointer: number; x: number; initial: number; width: number } | null>(null);
  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return;
    const handle = event.currentTarget;
    const initial = Math.round(handle.previousElementSibling?.getBoundingClientRect().width ?? current);
    drag.current = { pointer: event.pointerId, x: event.clientX, initial, width: initial };
    handle.parentElement?.setAttribute('data-resizing', 'true');
    handle.setPointerCapture(event.pointerId);
    handle.focus({ preventScroll: true });
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    state.width = clampSidebarWidth(state.initial + event.clientX - state.x);
    document.documentElement.style.setProperty('--ink-sidebar-width', `${state.width}px`);
    event.currentTarget.setAttribute('aria-valuenow', String(state.width));
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.parentElement?.removeAttribute('data-resizing');
    if (state.width !== state.initial) void useSettingsStore.getState().update({ sidebarWidth: state.width });
    else document.documentElement.style.setProperty('--ink-sidebar-width', `${current}px`);
  }
  return <div className="sidebar-resizer" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="调整侧边栏宽度"
    aria-valuemin={180} aria-valuemax={360} aria-valuenow={current} title="拖动调整宽度 · 双击恢复"
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onDoubleClick={() => void useSettingsStore.getState().update({ sidebarWidth: defaultSettings.sidebarWidth })}
    onKeyDown={(event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 180 : event.key === 'End' ? 360 : current + (event.key === 'ArrowLeft' ? -10 : 10);
      void useSettingsStore.getState().update({ sidebarWidth: clampSidebarWidth(next) });
    }} />;
}

export function Sidebar({ open, searchRequest }: { open: boolean; searchRequest?: WorkspaceSearchRequest | null }) {
  const { sidebarTab, setSidebarTab, workspace, tree, path, openWorkspace, newDocument, busy, refreshWorkspace, refreshingWorkspace, workspaceError } = useEditorStore(useShallow(
    ({ sidebarTab, setSidebarTab, workspace, tree, path, openWorkspace, newDocument, busy, refreshWorkspace, refreshingWorkspace, workspaceError }) =>
      ({ sidebarTab, setSidebarTab, workspace, tree, path, openWorkspace, newDocument, busy, refreshWorkspace, refreshingWorkspace, workspaceError }),
  ));
  const richHeadings = useEditorStore((state) => open && state.sidebarTab === 'outline' && state.mode === 'rich' ? state.richMetrics?.headings : undefined);
  const content = useEditorStore((state) => open && state.sidebarTab === 'outline' && (state.mode === 'source' || !state.richMetrics) ? state.content : '');
  const headings = useMemo(() => richHeadings ?? (open && sidebarTab === 'outline' ? extractHeadings(content) : []), [richHeadings, open, content, sidebarTab]);
  const workspaceName = workspace?.split(/[/\\]/).filter(Boolean).at(-1) ?? workspace;
  const reveal = useSpringTrack<HTMLDivElement>(Number(open), 1.1);
  const tabs = useSpringTrack<HTMLDivElement>(['files', 'outline', 'search'].indexOf(sidebarTab));
  return <div ref={reveal} className="sidebar-shell" data-open={open} inert={!open} aria-hidden={!open}>
  <aside className="sidebar" aria-label="文档导航">
    <div ref={tabs} className="sidebar-tabs" aria-label="导航类型">
      <button aria-pressed={sidebarTab === 'files'} onClick={() => setSidebarTab('files')}><Folder size={15} /> 文件</button>
      <button aria-pressed={sidebarTab === 'outline'} onClick={() => setSidebarTab('outline')}><ListTree size={15} /> 大纲</button>
      <button aria-pressed={sidebarTab === 'search'} onClick={() => setSidebarTab('search')}><Search size={15} /> 搜索</button>
    </div>
    {sidebarTab === 'files' ? <div key="files" className="sidebar-body ink-panel-in">
      {workspace ? <>
        <div className="sidebar-caption"><span title={workspace}>{workspaceName}</span>
          <button className="icon-button" title="打开文件夹" aria-label="打开文件夹" disabled={busy} onClick={() => void openWorkspace()}><FolderOpen size={15} /></button>
          <button className="icon-button" title="新建文档" aria-label="新建文档" disabled={busy} onClick={newDocument}><FilePlus2 size={15} /></button>
          <button className="icon-button" title="刷新文件列表" aria-label="刷新文件列表" disabled={busy || refreshingWorkspace}
            aria-busy={refreshingWorkspace} onClick={() => void refreshWorkspace()}><RefreshCw size={14} /></button>
        </div>
        {workspaceError && <p className="workspace-error" role="alert">{workspaceError}</p>}
        {tree.length > 0 ? <nav className="sidebar-scroll" aria-label="工作区文件"><FileTree nodes={tree} path={path} /></nav>
          : !workspaceError && <div className="sidebar-empty"><FileText size={22} /><p>这个文件夹里还没有 Markdown 文档。</p></div>}
      </> : <>
        <div className="sidebar-empty">
          <FolderOpen size={24} />
          <strong>{isDesktop ? '未打开文件夹' : '浏览器预览'}</strong>
          <p>{isDesktop ? '打开文件夹，在这里浏览和搜索 Markdown 文档。' : <>在此编辑草稿。<br />本地文件夹请用桌面版。</>}</p>
          {isDesktop
            ? <button className="accent-button" disabled={busy} onClick={() => void openWorkspace()}>打开文件夹</button>
            : <button className="accent-button" disabled={busy} onClick={newDocument}><FilePlus2 size={15} />新建文档</button>}
        </div>
        <ShortcutHints />
      </>}
    </div> : sidebarTab === 'search' ? <WorkspaceSearch request={open ? searchRequest : null} /> : <nav key="outline" className="sidebar-scroll ink-panel-in" aria-label="标题大纲">
      {headings.length === 0 ? <div className="sidebar-empty"><ListTree size={22} /><strong>暂无标题</strong><p>添加标题后，大纲会显示在这里。</p></div>
        : <ul className="outline">{headings.map((heading, index) => <li key={`${heading.line}-${index}`}>
          <button data-heading-level={heading.level} style={{ paddingInlineStart: `${10 + (heading.level - 1) * 9}px` }} title={heading.text}
            onClick={() => jumpToHeading(heading.line, index)}><span>{heading.text}</span><small aria-hidden="true">H{heading.level}</small></button>
        </li>)}</ul>}
    </nav>}
    <SidebarCompanion visible={open} />
  </aside>
  <SidebarResizer />
  </div>;
}
