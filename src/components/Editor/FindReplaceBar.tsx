import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { useEditorStore } from '../../stores/useEditorStore';
import { compileSearchPattern, defaultSearch, findTextMatches, formatReplacement, type MatchRange } from '../../utils/searchMatch';
import { replaceRichMatches, revealRichMatch, richTextMatches, showRichMatches } from '../../utils/richSearchPlugin';

export interface FindRequest { replace: boolean; revision: number }
interface Props { request: FindRequest; onClose: () => void; editor?: Editor; textarea?: HTMLTextAreaElement }
const empty: { matches: MatchRange[]; truncated: boolean } = { matches: [], truncated: false };

export function FindReplaceBar({ request, onClose, editor, textarea }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState(defaultSearch);
  const [replacement, setReplacement] = useState('');
  const [replaceVisible, setReplaceVisible] = useState(request.replace);
  const [active, setActive] = useState(0);
  const [revision, setRevision] = useState(0);
  const compiled = useMemo(() => compileSearchPattern(options), [options]);
  const compute = useCallback(() => {
    const regex = compiled.regex;
    if (!regex) return empty;
    if (editor && !editor.isDestroyed) return richTextMatches(editor.state.doc, regex);
    return textarea ? findTextMatches(textarea.value, regex) : empty;
  }, [compiled, editor, textarea]);
  const results = useMemo(() => compute(), [compute, revision]);
  const selected = results.matches.length ? Math.min(active, results.matches.length - 1) : 0;

  useLayoutEffect(() => {
    setReplaceVisible(request.replace);
    input.current?.focus();
    input.current?.select();
  }, [request]);
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setRevision((current) => current + 1), 70); };
    editor?.on('update', refresh);
    textarea?.addEventListener('input', refresh);
    return () => { window.clearTimeout(timer); editor?.off('update', refresh); textarea?.removeEventListener('input', refresh); };
  }, [editor, textarea]);
  useEffect(() => {
    if (editor) showRichMatches(editor, results.matches, selected);
  }, [editor, results, selected]);
  useEffect(() => () => { if (editor) showRichMatches(editor, [], 0); }, [editor]);

  const reveal = useCallback((match: MatchRange) => {
    if (editor) revealRichMatch(editor, match);
    if (textarea) {
      textarea.setSelectionRange(match.start, match.end);
      const line = textarea.value.slice(0, match.start).split('\n').length - 1;
      const height = parseFloat(getComputedStyle(textarea).lineHeight) || 24;
      textarea.scrollTop = Math.max(0, line * height - textarea.clientHeight / 3);
    }
  }, [editor, textarea]);
  useEffect(() => {
    const first = compute().matches[0];
    if (first) reveal(first);
  }, [compute, reveal]);

  function step(direction: number) {
    const fresh = compute();
    if (!fresh.matches.length) return;
    const from = Math.min(selected, fresh.matches.length - 1);
    const next = (from + direction + fresh.matches.length) % fresh.matches.length;
    setActive(next);
    setRevision((v) => v + 1);
    reveal(fresh.matches[next]);
  }
  function changeMatch(all: boolean) {
    const fresh = compute();
    if (!fresh.matches.length || (all && fresh.truncated)) return;
    const matches = all ? fresh.matches : [fresh.matches[Math.min(selected, fresh.matches.length - 1)]];
    if (editor) replaceRichMatches(editor, matches, replacement, options.useRegex);
    if (textarea && !textarea.readOnly) {
      const start = matches[0].start;
      const end = matches[matches.length - 1].end;
      const chunks: string[] = [];
      let pos = start;
      const before = textarea.value;
      for (const match of matches) {
        chunks.push(before.slice(pos, match.start), formatReplacement(match, replacement, options.useRegex));
        pos = match.end;
      }
      const text = chunks.join('').replace(/\r\n?/g, '\n');
      if (text === before.slice(start, end)) return;
      // One native textarea edit keeps both the replacement and earlier typing in undo history.
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(start, end);
      if (!document.execCommand?.(text ? 'insertText' : 'delete', false, text)) {
        textarea.setRangeText(text, start, end, 'end');
      }
      useEditorStore.getState().setContent(textarea.value);
    }
    setRevision((v) => v + 1);
  }
  function close() {
    onClose();
    if (editor && !editor.isDestroyed) editor.view.focus();
    else textarea?.focus({ preventScroll: true });
  }
  const busy = useEditorStore((state) => state.busy);
  const count = results.matches.length;
  const toggle = (key: 'caseSensitive' | 'wholeWord' | 'useRegex') => {
    setActive(0); setOptions((previous) => ({ ...previous, [key]: !previous[key] }));
  };
  return <div className="find-replace-bar" role="search" aria-label="当前文档查找与替换" onKeyDown={(event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <div className="find-row">
      <input ref={input} aria-label="查找内容" value={options.query} placeholder="在文档中查找…" autoComplete="off" spellCheck={false}
        onChange={(event) => { setActive(0); setOptions({ ...options, query: event.currentTarget.value }); }}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); step(event.shiftKey ? -1 : 1); } }} />
      <button type="button" aria-label="区分大小写" title="区分大小写" aria-pressed={options.caseSensitive} onClick={() => toggle('caseSensitive')}>Aa</button>
      <button type="button" aria-label="全词匹配" title="全词匹配" aria-pressed={options.wholeWord} onClick={() => toggle('wholeWord')}>词</button>
      <button type="button" aria-label="正则表达式" title="正则表达式" aria-pressed={options.useRegex} onClick={() => toggle('useRegex')}>.*</button>
      <span className="find-count" role="status">{count ? `${selected + 1} / ${count}${results.truncated ? '+' : ''}` : '0'}</span>
      <button type="button" aria-label="上一个匹配" title="上一个 · Shift+Enter" disabled={!count} onClick={() => step(-1)}><ChevronUp size={15} /></button>
      <button type="button" aria-label="下一个匹配" title="下一个 · Enter" disabled={!count} onClick={() => step(1)}><ChevronDown size={15} /></button>
      <button type="button" aria-label="关闭查找" onClick={close}><X size={15} /></button>
    </div>
    <div className="find-row find-replacement">
      {replaceVisible ? <>
        <input aria-label="替换为" placeholder="替换为…" value={replacement} spellCheck={false} onChange={(event) => setReplacement(event.currentTarget.value)} />
        <button type="button" disabled={busy || !count} onClick={() => changeMatch(false)}>替换</button>
        <button type="button" disabled={busy || !count || results.truncated} onClick={() => changeMatch(true)}>全部替换</button>
      </> : <button type="button" onClick={() => setReplaceVisible(true)}>展开替换</button>}
    </div>
    {compiled.error ? <p role="alert">{compiled.error}</p> : results.truncated ? <p>仅显示部分匹配，请缩小查询范围后再全部替换。</p> : null}
  </div>;
}
