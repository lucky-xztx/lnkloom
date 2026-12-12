import { Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { desktop, isDesktop, type WorkspaceMatch, type WorkspaceSearchResult } from '../../bridge/tauri';
import { isWithinWorkspace, sameDocumentPath, useEditorStore } from '../../stores/useEditorStore';
import { defaultSearch, type SearchOptions } from '../../utils/searchMatch';

export interface WorkspaceSearchRequest { replace: boolean; revision: number }

function Group({ group, openMatch }: { group: WorkspaceSearchResult['groups'][number]; openMatch: (path: string, hit: WorkspaceMatch) => void }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="workspace-group" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary title={group.relativePath}><span>{group.relativePath}</span><small>{group.matches.length}</small></summary>
    {expanded && <ul>{group.matches.map((hit, index) => <li key={`${hit.start}-${index}`}>
      <button type="button" title={`${group.relativePath} · ${hit.line}:${hit.column} · ${hit.preview}`} onClick={() => openMatch(group.path, hit)}>
        <small>{hit.line}:{hit.column}</small><span>{hit.preview || '（空行）'}</span>
      </button>
    </li>)}</ul>}
  </details>;
}

export function WorkspaceSearch({ request }: { request?: WorkspaceSearchRequest | null }) {
  const workspace = useEditorStore((state) => state.workspace);
  const busy = useEditorStore((state) => state.busy);
  const input = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState(defaultSearch);
  const [replaceVisible, setReplaceVisible] = useState(request?.replace ?? false);
  const [replacement, setReplacement] = useState('');
  const [submitted, setSubmitted] = useState(0);
  const [result, setResult] = useState<{ workspace: string; options: SearchOptions; data: WorkspaceSearchResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [visibleGroups, setVisibleGroups] = useState(80);
  const ready = result?.workspace === workspace && result?.options === options ? result.data : null;
  const immediate = useRef(false);
  function refresh() { immediate.current = true; setSubmitted((value) => value + 1); }
  useLayoutEffect(() => {
    if (request) setReplaceVisible(request.replace);
    input.current?.focus();
    input.current?.select();
  }, [request, workspace]);
  useEffect(() => {
    let stopped = false;
    setError(null);
    if (!isDesktop || !workspace || !options.query) { setSearching(false); setResult(null); return; }
    setSearching(true);
    setResult(null);
    setVisibleGroups(80);
    const timer = window.setTimeout(() => {
      void desktop.searchWorkspace(workspace, options).then((data) => {
        if (!stopped) setResult({ workspace, options, data });
      }).catch((reason) => { if (!stopped) setError(String(reason)); })
        .finally(() => { if (!stopped) setSearching(false); });
    }, immediate.current ? 0 : 180);
    immediate.current = false;
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [workspace, options, submitted]);

  async function openMatch(path: string, hit: WorkspaceMatch) {
    const state = useEditorStore.getState();
    if (state.busy) return;
    if (!sameDocumentPath(state.path, path)) await state.openDocument(path);
    const opened = useEditorStore.getState();
    if (!sameDocumentPath(opened.path, path)) return;
    if (opened.dirty) { opened.showNotice('当前文档有未保存修改。请保存后重新搜索，再按磁盘结果定位。'); return; }
    opened.setMode('source');
    const id = opened.documentId;
    requestAnimationFrame(() => {
      if (useEditorStore.getState().documentId !== id) return;
      const textarea = document.querySelector<HTMLTextAreaElement>('#inkloom-source');
      if (!textarea) return;
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(hit.start, hit.end);
      const height = parseFloat(getComputedStyle(textarea).lineHeight) || 24;
      textarea.scrollTop = Math.max(0, height * (hit.line - 1) - textarea.clientHeight / 3);
    });
  }
  async function apply() {
    if (!ready?.planToken || !workspace) return;
    const editor = useEditorStore.getState();
    editor.flushRichContent();
    if (useEditorStore.getState().dirty && isWithinWorkspace(editor.path, workspace)) {
      editor.showNotice('当前文档有未保存的修改，请先保存，再重新搜索。'); return;
    }
    if (!window.confirm(`将替换已预览的 ${ready.matchedFiles} 个 Markdown 文件中的 ${ready.totalMatches} 处。变更将直接写入文件，无法在编辑器中一次撤销。继续吗？`)) return;
    const result = await editor.applyWorkspaceReplace(workspace, ready.planToken, replacement);
    if (result) refresh();
  }
  function toggle(key: 'caseSensitive' | 'wholeWord' | 'useRegex') { setOptions((previous) => ({ ...previous, [key]: !previous[key] })); }

  if (!workspace || !isDesktop) return <div className="sidebar-body ink-panel-in">
    <div className="sidebar-empty">
      <Search size={22} /><strong>工作区搜索</strong>
      <p>{isDesktop ? '打开文件夹后，可查找或替换其中的 Markdown 文档内容。' : '跨文件搜索需要桌面版。预览时可用顶栏查找当前文档。'}</p>
      {isDesktop && <button type="button" className="accent-button" disabled={busy} onClick={() => void useEditorStore.getState().openWorkspace('search')}>打开文件夹</button>}
    </div>
  </div>;
  return <div className="workspace-search">
    <input ref={input} aria-label="工作区查找内容" placeholder="搜索 Markdown 文件…" value={options.query} spellCheck={false}
      onChange={(event) => setOptions({ ...options, query: event.currentTarget.value })}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); refresh(); } }} />
    <div className="find-row workspace-search-options">
      <button type="button" aria-label="工作区区分大小写" aria-pressed={options.caseSensitive} onClick={() => toggle('caseSensitive')}>Aa</button>
      <button type="button" aria-label="工作区全词匹配" aria-pressed={options.wholeWord} onClick={() => toggle('wholeWord')}>词</button>
      <button type="button" aria-label="工作区正则表达式" aria-pressed={options.useRegex} onClick={() => toggle('useRegex')}>.*</button>
      <button type="button" aria-expanded={replaceVisible} onClick={() => setReplaceVisible(!replaceVisible)}>替换</button>
    </div>
    {replaceVisible && <div className="workspace-replacement">
      <input aria-label="工作区替换为" placeholder="替换为…" value={replacement} onChange={(event) => setReplacement(event.currentTarget.value)} />
      <button className="subtle-button" type="button" disabled={busy || searching || !ready?.planToken} onClick={() => void apply()}>全部替换…</button>
    </div>}
    {error ? <p role="alert">{error}</p> : searching ? <p role="status">正在搜索…</p> : ready && <p role="status">
      {ready.matchedFiles} 个文件 · {ready.totalMatches} 处{ready.truncated ? '（仅列出部分）' : ''}{ready.skippedFiles > 0 ? ` · 跳过 ${ready.skippedFiles} 个` : ''}
      {!ready.planToken && ready.totalMatches > 0 ? '，请缩小范围后再替换' : ''}</p>}
    {ready && <div className="sidebar-scroll workspace-results">
      {ready.groups.slice(0, visibleGroups).map((group) => <Group key={group.path} group={group} openMatch={(path, hit) => void openMatch(path, hit)} />)}
      {ready.groups.length > visibleGroups && <button type="button" className="subtle-button" onClick={() => setVisibleGroups((n) => n + 80)}>显示更多文件</button>}
    </div>}
  </div>;
}
