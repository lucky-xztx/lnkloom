import { ChevronDown, ChevronRight, ChevronUp, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useSurfaceMotion } from '../ui/useSurfaceMotion';
import type { Editor } from '@tiptap/react';
import { useEditorStore } from '../../stores/useEditorStore';
import { compileSearchPattern, defaultSearch, findTextMatches, formatReplacement, type MatchRange } from '../../utils/searchMatch';
import { replaceRichMatches, revealRichMatch, richTextMatches, showRichMatches } from '../../utils/richSearchPlugin';

export interface FindRequest { replace: boolean; revision: number; origin?: RefObject<HTMLButtonElement | null> }
interface Props { request: FindRequest; open?: boolean; onExited?: () => void; onClose: () => void; editor?: Editor; textarea?: HTMLTextAreaElement }
const empty: { matches: MatchRange[]; truncated: boolean } = { matches: [], truncated: false };

function selectedText(editor?: Editor, textarea?: HTMLTextAreaElement) {
  let start: number;
  let query: string;
  if (textarea && !textarea.dataset.composing) {
    start = textarea.selectionStart;
    if (textarea.selectionEnd - start > 2048) return;
    query = textarea.value.slice(start, textarea.selectionEnd);
  } else if (editor && !editor.isDestroyed && !editor.view.composing) {
    const { doc, selection } = editor.state;
    if (selection.empty || selection.to - selection.from > 2048 ||
        !selection.$from.parent.isTextblock || !selection.$from.sameParent(selection.$to)) return;
    start = selection.from;
    // Search spans marks, but not inline images, hard breaks or multiple blocks.
    query = doc.textBetween(start, selection.to, '\n', '\n');
  } else return;
  if (query.trim() && !/[\r\n\u2028\u2029]/.test(query)) return { start, query };
}

export function FindReplaceBar({ request, open = true, onExited, onClose, editor, textarea }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  useSurfaceMotion(bar, request.origin ?? null, open, () => onExited?.());
  const input = useRef<HTMLInputElement>(null);
  const lastRequest = useRef<FindRequest | null>(null);
  const [options, setOptions] = useState(defaultSearch);
  const [seek, setSeek] = useState<'first' | number | null>(null);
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
    if (lastRequest.current === request) return;
    // Switching between find and replace while typing must not reuse a revealed source match.
    const fromEditor = !lastRequest.current || document.activeElement === textarea || editor?.isFocused;
    lastRequest.current = request;
    setReplaceVisible(request.replace);
    const selection = fromEditor && selectedText(editor, textarea);
    if (selection) {
      setSeek(selection.start);
      setOptions((previous) => ({ ...previous, query: selection.query, useRegex: false }));
      return;
    }
    input.current?.focus();
    input.current?.select();
  }, [request, editor, textarea]);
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
  useLayoutEffect(() => {
    // Consume the request once: edits and undo refresh results without moving the caret.
    if (seek === null) return;
    const { matches } = results;
    // A selection can overlap a previous match, fail whole-word matching or be beyond the cap.
    // Keep it unselected in the results until the user explicitly picks a different occurrence.
    const index = seek === 'first' ? 0 : matches.findIndex((hit) => hit.start === seek);
    if (seek !== 'first') {
      input.current?.focus();
      input.current?.select();
    }
    setSeek(null);
    setActive(index);
    if (matches[index]) reveal(matches[index]);
  }, [results, reveal, seek]);

  function step(direction: number) {
    const fresh = compute();
    if (!fresh.matches.length) return;
    const from = Math.min(selected, fresh.matches.length - 1);
    const next = from < 0 ? (direction > 0 ? 0 : fresh.matches.length - 1)
      : (from + direction + fresh.matches.length) % fresh.matches.length;
    setActive(next);
    setRevision((v) => v + 1);
    reveal(fresh.matches[next]);
  }
  function changeMatch(all: boolean) {
    if (selected < 0) return;
    const fresh = compute();
    if (!fresh.matches.length || (all && fresh.truncated)) return;
    const current = fresh.matches[selected];
    const shown = results.matches[selected];
    if (!all && (!current || current.start !== shown?.start || current.end !== shown.end || current.text !== shown.text)) {
      setActive(-1);
      setRevision((v) => v + 1);
      return;
    }
    const matches = all ? fresh.matches : [current];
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
  const canReplace = !busy && count > 0 && selected >= 0;
  const toggle = (key: 'caseSensitive' | 'wholeWord' | 'useRegex') => {
    setSeek(key === 'wholeWord' ? results.matches[selected]?.start ?? 'first' : 'first');
    setOptions((previous) => ({ ...previous, [key]: !previous[key] }));
  };
  return <div ref={bar} inert={!open} className="find-replace-bar" role="search" aria-label="当前文档查找与替换" onKeyDown={(event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <div className="find-row">
      <button type="button" className="find-toggle" aria-expanded={replaceVisible} aria-label={replaceVisible ? '收起替换' : '展开替换'}
        title={replaceVisible ? '收起替换' : '展开替换'} onClick={() => setReplaceVisible(!replaceVisible)}>
        {replaceVisible ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      </button>
      <input ref={input} aria-label="查找内容" value={options.query} placeholder="在文档中查找…" autoComplete="off" spellCheck={false}
        onChange={(event) => { setSeek('first'); setOptions({ ...options, query: event.currentTarget.value }); }}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); step(event.shiftKey ? -1 : 1); } }} />
      <button type="button" aria-label="区分大小写" title="区分大小写" aria-pressed={options.caseSensitive} onClick={() => toggle('caseSensitive')}>Aa</button>
      <button type="button" aria-label="全词匹配" title="全词匹配" aria-pressed={options.wholeWord} onClick={() => toggle('wholeWord')}>词</button>
      <button type="button" aria-label="正则表达式" title="正则表达式" aria-pressed={options.useRegex} onClick={() => toggle('useRegex')}>.*</button>
      <span className="find-count" role="status">{count ? `${selected + 1} / ${count}${results.truncated ? '+' : ''}` : '0'}</span>
      <button type="button" aria-label="上一个匹配" title="上一个 · Shift+Enter" disabled={!count} onClick={() => step(-1)}><ChevronUp size={15} /></button>
      <button type="button" aria-label="下一个匹配" title="下一个 · Enter" disabled={!count} onClick={() => step(1)}><ChevronDown size={15} /></button>
      <button type="button" aria-label="关闭查找" onClick={close}><X size={15} /></button>
    </div>
    {replaceVisible && <div className="find-row find-replacement">
      <input aria-label="替换为" placeholder="替换为…" value={replacement} spellCheck={false} onChange={(event) => setReplacement(event.currentTarget.value)} />
      <button type="button" disabled={!canReplace} onClick={() => changeMatch(false)}>替换</button>
      <button type="button" disabled={!canReplace || results.truncated} onClick={() => changeMatch(true)}>全部替换</button>
    </div>}
    {compiled.error ? <p role="alert">{compiled.error}</p> : selected < 0 ? <p>当前位置未匹配，请用上一个或下一个选择匹配项。</p>
      : results.truncated ? <p>仅显示部分匹配，请缩小查询范围后再全部替换。</p> : null}
  </div>;
}
