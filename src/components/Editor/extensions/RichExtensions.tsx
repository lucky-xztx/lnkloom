import { Extension, Mark, Node, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, nodeInputRule, type NodeViewProps } from '@tiptap/react';
import { Braces, ChevronDown, ChevronRight, Code2, ExternalLink, FileCode2, Info, Link2, MessageSquare, Sigma } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useEditorStore } from '../../../stores/useEditorStore';
import { renderMathToHtml } from '../../../utils/mathRenderer';
import { hasUnsafeActiveHtml, readEmbedSource, safeTextColor, sanitizeStaticHtmlPreview } from '../../../utils/pasteSanitizer';

const kinds = ['note', 'tip', 'important', 'warning', 'caution'] as const;
type CalloutKind = typeof kinds[number];
const calloutLabels: Record<CalloutKind, string> = { note: '备注', tip: '提示', important: '重要', warning: '警告', caution: '注意' };
const normalizeKind = (value: string): CalloutKind => kinds.find((kind) => kind === value) ?? 'note';
const idValid = (value: string) => /^[^\s\[\]\\^:]+$/u.test(value);
const alignValid = (value: string) => /^(left|center|right|justify)$/.test(value);

function useEditable(editor: NodeViewProps['editor']): boolean {
  const locked = useEditorStore((state) => state.editingLocked);
  return !locked && editor.isEditable;
}
const mayEdit = (editor: NodeViewProps['editor']) => !editor.isDestroyed && editor.isEditable && !useEditorStore.getState().editingLocked;

function SourceFragment({ node, editor, updateAttributes }: NodeViewProps) {
  const raw = String(node.attrs.raw);
  const editable = useEditable(editor);
  const [draft, setDraft] = useState<string | null>(null);
  const label = node.isInline ? '标签原文' : '引用定义';
  function apply() {
    if (draft?.trim() && mayEdit(editor)) {
      updateAttributes({ raw: draft });
      setDraft(null);
    }
  }
  return <NodeViewWrapper as={node.isInline ? 'span' : 'div'} contentEditable={false} className="source-fragment">
    {draft === null ? <button type="button" className="fragment-text" title={`编辑${label}`} disabled={!editable} onClick={() => setDraft(raw)}>{raw}</button>
      : <span className="rich-node-edit" onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.stopPropagation(); setDraft(null); }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); apply(); }
      }}>
        <textarea autoFocus aria-label={label} rows={node.isInline ? 2 : 3} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} spellCheck={false} />
        <button type="button" className="rich-node-button" disabled={!editable || !draft.trim()} onClick={apply}>应用</button>
        <button type="button" className="rich-node-button" onClick={() => setDraft(null)}>取消</button>
      </span>}
  </NodeViewWrapper>;
}

function RawView({ node, editor, updateAttributes }: NodeViewProps) {
  const type = node.type.name;
  const inline = node.isInline;
  const raw = String(node.attrs.raw ?? '');
  const editable = useEditable(editor);
  const frontmatter = type === 'frontmatter';
  const comment = type === 'htmlComment' || type === 'htmlCommentInline';
  const embed = type === 'embedBlock';
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const media = useMemo(() => embed ? readEmbedSource(raw) : null, [embed, raw]);
  const html = useMemo(() => type === 'rawHtml' ? sanitizeStaticHtmlPreview(raw) : '', [type, raw]);
  const chips = useMemo(() => frontmatter ? raw.split('\n').map((line) => /^([\w\u3400-\u9fff-]{1,32}):[ \t]+(.{1,70})$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null).slice(0, 4) : [], [frontmatter, raw]);
  const icon = frontmatter ? Braces : comment ? MessageSquare : embed ? Link2 : FileCode2;
  const Icon = icon;
  const name = frontmatter ? '文档属性' : comment ? '注释' : embed ? (media?.kind === 'iframe' ? '网页嵌入' : media?.kind === 'audio' ? '音频嵌入' : media?.kind === 'video' ? '视频嵌入' : '媒体嵌入') : 'HTML 内容';
  const remote = media && /^https:\/\//i.test(media.src) ? media.src : null;
  const provider = useMemo(() => {
    if (!remote) return '';
    const domain = new URL(remote).hostname.toLowerCase();
    const services: Record<string, string> = { 'bilibili.com': '哔哩哔哩', 'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'codepen.io': 'CodePen', 'figma.com': 'Figma', 'github.com': 'GitHub' };
    const known = Object.keys(services).find((host) => domain === host || domain.endsWith(`.${host}`));
    return known ? services[known] : domain;
  }, [remote]);
  function apply() {
    if (draft === null || !mayEdit(editor)) return;
    if (frontmatter && /^---[ \t]*$/m.test(draft)) { setError('属性内容不能含独立的 --- 分隔行。'); return; }
    const next = comment ? `<!--${draft}-->` : draft;
    if (comment && (draft.includes('-->') || (inline && /[\r\n]/u.test(draft)))) { setError('注释不能包含结束标记，行内注释不能换行。'); return; }
    if (embed) {
      const value = readEmbedSource(next);
      if (!value) { setError('请使用安全的 iframe、video 或 audio 标签及有效地址。'); return; }
      updateAttributes({ raw: next, ...value });
    } else {
      if (type === 'rawHtml' && (!/^\s*</u.test(next) || hasUnsafeActiveHtml(next))) { setError('只接受无活动脚本的静态 HTML。'); return; }
      updateAttributes({ raw: next });
    }
    setDraft(null);
  }
  const commentText = comment ? raw.replace(/^<!--|-->$/gu, '') : '';
  return <NodeViewWrapper as={inline ? 'span' : 'div'} contentEditable={false} className={frontmatter ? 'frontmatter-node' : comment ? 'html-comment' : embed ? 'embed-card' : 'raw-html-node'}>
    <span className="rich-node-bar">
      <span className="rich-node-label"><Icon size={14} aria-hidden="true" />{name}</span>
      {comment && <span className="comment-text" title={commentText}>{commentText.trim() || '空注释'}</span>}
      {editable && <button type="button" className="rich-node-button" onClick={() => { setError(''); setDraft(draft === null ? (comment ? commentText : raw) : null); }}><Code2 size={13} aria-hidden="true" />{draft === null ? '编辑' : '取消'}</button>}
    </span>
    {draft === null && frontmatter && chips.length > 0 && <span className="frontmatter-chips">{chips.map((match, i) => <span key={i}><strong>{match[1]}</strong> {match[2]}</span>)}</span>}
    {draft === null && html && <div className="raw-html-preview" onClick={(event) => event.preventDefault()} dangerouslySetInnerHTML={{ __html: html }} />}
    {embed && draft === null && <div className="embed-card-content">
      <strong>{media?.title || provider || '媒体引用'}</strong>
      {media && <code title={media.src}>{media.src}</code>}
      <span className="embed-actions">
        {media && <button type="button" className="rich-node-button" onClick={() => {
          void navigator.clipboard?.writeText(media.src).then(() => setCopied(true)).catch(() => setCopied(false));
        }}>{copied ? '已复制' : '复制地址'}</button>}
        {remote && media?.kind !== 'iframe' && playing !== remote && <button type="button" className="rich-node-button" onClick={() => setPlaying(remote)}>加载媒体</button>}
        {media?.kind === 'iframe' && <small><ExternalLink size={12} aria-hidden="true" />仅引用，不加载网页</small>}
      </span>
      {remote && playing === remote && media?.kind === 'video' && <video controls preload="metadata" src={remote} />}
      {remote && playing === remote && media?.kind === 'audio' && <audio controls preload="metadata" src={remote} />}
      {!remote && media && <small>本地或非 HTTPS 地址仅保留引用</small>}
      {!media && <small>地址不可预览，原始标签已保留</small>}
    </div>}
    {draft !== null && <span className="rich-node-edit">
      {inline ? <input aria-label={`${name}源码`} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} spellCheck={false} />
        : <textarea aria-label={`${name}源码`} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} spellCheck={false} rows={4} />}
      <button type="button" className="rich-node-button" disabled={!editable} onClick={apply}>应用</button>
      {error && <span role="alert">{error}</span>}
    </span>}
  </NodeViewWrapper>;
}

function MathView({ node, editor, updateAttributes }: NodeViewProps) {
  const inline = node.isInline;
  const tex = String(node.attrs.tex ?? '');
  const canEdit = useEditable(editor);
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<{ tex: string; html: string; error: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => { void renderMathToHtml(tex, !inline).then((data) => { if (live) setResult({ tex, ...data }); }); }, editing ? 160 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [tex, inline, editing]);
  const update = (value: string) => { if (mayEdit(editor)) updateAttributes({ tex: value }); };
  return <NodeViewWrapper as={inline ? 'span' : 'div'} className={inline ? 'math-inline' : 'math-block'} contentEditable={false}>
    {!inline && <span className="rich-node-bar"><span className="rich-node-label"><Sigma size={14} aria-hidden="true" />公式</span>
      {canEdit && <button type="button" className="rich-node-button" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? '完成' : '编辑 TeX'}</button>}</span>}
    {editing && canEdit && (inline
      ? <input className="math-source" aria-label="编辑行内公式" spellCheck={false} value={tex} maxLength={8192} onChange={(event) => update(event.currentTarget.value)} onKeyDown={(event) => {
        if (!event.nativeEvent.isComposing && ['Enter', 'Escape'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); setEditing(false); }
      }} />
      : <textarea className="math-source" aria-label="编辑公式源码" spellCheck={false} value={tex} maxLength={8192} onChange={(event) => update(event.currentTarget.value)} rows={3} />)}
    {inline ? <button type="button" className="math-preview" title={tex} aria-label={`公式 ${tex}`} disabled={!canEdit} aria-expanded={editing} onClick={() => setEditing(!editing)}>
      {result?.tex === tex && result.html ? <span dangerouslySetInnerHTML={{ __html: result.html }} /> : <code>{tex || 'TeX'}</code>}
    </button> : <div className="math-preview" aria-label="公式预览">
      {result?.tex === tex && result.html ? <span dangerouslySetInnerHTML={{ __html: result.html }} /> : <code>{tex || '输入公式'}</code>}
    </div>}
    {result?.tex === tex && result.error && !inline && <small className="rich-node-error">{result.error}</small>}
  </NodeViewWrapper>;
}

function CalloutView({ node, editor, updateAttributes }: NodeViewProps) {
  const kind = normalizeKind(node.attrs.calloutType);
  const editable = useEditable(editor);
  return <NodeViewWrapper className="callout-node" data-callout={kind}>
    <div className="rich-node-bar" contentEditable={false}>
      <button type="button" className="callout-kind rich-node-button" title="切换提示框类型" disabled={!editable} onClick={() => {
        if (mayEdit(editor)) updateAttributes({ calloutType: kinds[(kinds.indexOf(kind) + 1) % kinds.length] });
      }}><Info size={14} aria-hidden="true" />{calloutLabels[kind]}</button>
      <input type="text" aria-label="提示框标题" placeholder="可选标题" readOnly={!editable} value={node.attrs.title} onChange={(event) => {
        if (mayEdit(editor)) updateAttributes({ title: event.currentTarget.value });
      }} />
    </div>
    <NodeViewContent className="callout-content" />
  </NodeViewWrapper>;
}

function DetailsView({ node }: NodeViewProps) {
  const [open, setOpen] = useState(Boolean(node.attrs.open));
  return <NodeViewWrapper className="details-node" data-open={open}>
    <div className="rich-node-bar" contentEditable={false}>
      <button type="button" className="rich-node-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}<span>{open ? '收起详情' : '展开详情'}</span>
      </button>
    </div>
    <NodeViewContent className="details-body" />
  </NodeViewWrapper>;
}

function FootnoteView({ node, editor, updateAttributes }: NodeViewProps) {
  const editable = useEditable(editor);
  return <NodeViewWrapper className="footnote-def">
    <div className="rich-node-bar" contentEditable={false}>
      <label className="rich-node-label">脚注 <input key={node.attrs.id} aria-label="脚注编号" defaultValue={node.attrs.id} maxLength={96} readOnly={!editable}
        onBlur={(event) => {
          const id = event.currentTarget.value;
          if (mayEdit(editor) && idValid(id)) updateAttributes({ id });
          else event.currentTarget.value = node.attrs.id;
        }} /></label>
    </div>
    <NodeViewContent />
  </NodeViewWrapper>;
}

const rawAtom = (name: string, kind: string, inline = false) => Node.create({
  name, inline, group: inline ? 'inline' : 'block', atom: true, selectable: true,
  addAttributes() {
    const attribute = (name: string) => ({ default: '', parseHTML: (element: HTMLElement) => element.getAttribute(`data-${name}`) ?? '',
      renderHTML: (attrs: Record<string, string>) => ({ [`data-${name}`]: attrs[name] }) });
    return { raw: attribute('raw'), ...(kind === 'embed-block' ? { kind: attribute('kind'), src: attribute('src'), title: attribute('title') } : {}) };
  },
  parseHTML() { return [{ tag: `${inline ? 'span' : 'div'}[data-type="${kind}"]` }]; },
  renderHTML({ node, HTMLAttributes }) { return [inline ? 'span' : 'div', { ...HTMLAttributes, 'data-type': kind }, node.attrs.raw]; },
  addNodeView() { return ReactNodeViewRenderer(kind === 'source-fragment' ? SourceFragment : RawView); },
});

function OrderedTaskView({ node, editor, updateAttributes }: NodeViewProps) {
  const editable = useEditable(editor);
  return <NodeViewWrapper as="span" className="ordered-task" contentEditable={false}>
    <input type="checkbox" aria-label="有序任务完成状态" disabled={!editable} checked={node.attrs.checked}
      onChange={(event) => { if (mayEdit(editor)) updateAttributes({ checked: event.currentTarget.checked }); }} />
  </NodeViewWrapper>;
}
const OrderedTask = Node.create({
  name: 'orderedTask', inline: true, group: 'inline', atom: true,
  addAttributes() { return { checked: { default: false, parseHTML: (el: HTMLElement) => el.dataset.checked === 'true' } }; },
  parseHTML() { return [{ tag: 'span[data-type="ordered-task"]' }]; },
  renderHTML({ node }) { return ['span', { 'data-type': 'ordered-task', 'data-checked': String(node.attrs.checked) }]; },
  addNodeView() { return ReactNodeViewRenderer(OrderedTaskView); },
});

const mathNode = (inline: boolean) => Node.create({
  name: inline ? 'mathInline' : 'mathBlock', inline, group: inline ? 'inline' : 'block', atom: true, selectable: true,
  addAttributes() { return { tex: { default: '', parseHTML: (el: HTMLElement) => el.getAttribute('data-tex') ?? '', renderHTML: ({ tex }: { tex: string }) => ({ 'data-tex': tex }) } }; },
  parseHTML() { return [{ tag: inline ? 'span[data-type="math-inline"]' : 'div[data-type="math-block"]' }]; },
  renderHTML({ node, HTMLAttributes }) { return [inline ? 'span' : 'div', { ...HTMLAttributes, 'data-type': inline ? 'math-inline' : 'math-block' }, node.attrs.tex]; },
  addInputRules() {
    return [nodeInputRule({ type: this.type,
      find: inline ? /(?<![\\$\d])\$(?!\s|\$)([^$\n]{0,511}[^\s$\\])\$(?!\d)$/u : /^\$\$ $/u,
      getAttributes: (match) => ({ tex: inline ? match[1] : '' }),
    })];
  },
  addNodeView() { return ReactNodeViewRenderer(MathView); },
});

const Callout = Node.create({
  name: 'callout', group: 'block', content: 'block+', defining: true,
  addAttributes() { return {
    calloutType: { default: 'note', parseHTML: (el: HTMLElement) => normalizeKind(el.dataset.callout ?? ''),
      renderHTML: ({ calloutType }: { calloutType: string }) => ({ 'data-callout': normalizeKind(calloutType) }) },
    title: { default: '', parseHTML: (el: HTMLElement) => el.dataset.title ?? '', renderHTML: ({ title }: { title: string }) => ({ 'data-title': title }) },
  }; },
  parseHTML() { return [{ tag: 'div[data-type="callout"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', { ...HTMLAttributes, 'data-type': 'callout' }, 0]; },
  addNodeView() { return ReactNodeViewRenderer(CalloutView); },
});

const Details = Node.create({
  name: 'details', group: 'block', content: 'detailsSummary block+', defining: true, isolating: true,
  addAttributes() { return { open: { default: false, parseHTML: (el: HTMLElement) => el.dataset.open === 'true',
    renderHTML: ({ open }: { open: boolean }) => ({ 'data-open': String(open) }) } }; },
  parseHTML() { return [{ tag: 'details[data-type="details"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['details', { ...HTMLAttributes, 'data-type': 'details' }, 0]; },
  addNodeView() { return ReactNodeViewRenderer(DetailsView); },
});
const DetailsSummary = Node.create({
  name: 'detailsSummary', content: 'inline*', defining: true,
  parseHTML() { return [{ tag: 'summary[data-type="details-summary"]' }]; },
  renderHTML() { return ['summary', { 'data-type': 'details-summary' }, 0]; },
});

const footnote = (inline: boolean) => Node.create({
  name: inline ? 'footnoteRef' : 'footnoteDef', inline, group: inline ? 'inline' : 'block', atom: inline, content: inline ? undefined : 'block+',
  addAttributes() { return { id: { default: '1', parseHTML: (el: HTMLElement) => idValid(el.dataset.id ?? '') ? el.dataset.id : '1',
    renderHTML: ({ id }: { id: string }) => ({ 'data-id': idValid(id) ? id : '1' }) } }; },
  parseHTML() { return [inline ? { tag: 'sup[data-type="footnote-ref"]', priority: 60 } : { tag: 'div[data-type="footnote-def"]' }]; },
  renderHTML({ node, HTMLAttributes }) { return [inline ? 'sup' : 'div', { ...HTMLAttributes, 'data-type': inline ? 'footnote-ref' : 'footnote-def' }, inline ? `[^${node.attrs.id}]` : 0]; },
  addNodeView() { return inline ? null : ReactNodeViewRenderer(FootnoteView); },
});

const Kbd = Mark.create({ name: 'kbd', parseHTML() { return [{ tag: 'kbd' }]; }, renderHTML() { return ['kbd', 0]; } });
const TextColor = Mark.create({
  name: 'textColor', parseHTML() { return [{ tag: 'span[data-color]', getAttrs: (el) => safeTextColor(el.getAttribute('data-color') ?? '') ? null : false }]; },
  addAttributes() { return { color: { default: null, parseHTML: (el: HTMLElement) => safeTextColor(el.dataset.color ?? ''),
    renderHTML: ({ color }: { color: string | null }) => { const safe = safeTextColor(color ?? ''); return safe ? { 'data-color': safe, style: `color: ${safe}` } : {}; } } }; },
  renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0]; },
});
const TextAlign = Extension.create({
  name: 'inkloomTextAlign', addGlobalAttributes() { return [{ types: ['heading', 'paragraph'], attributes: {
    align: { default: null, parseHTML: (el: HTMLElement) => alignValid(el.dataset.align ?? '') ? el.dataset.align : null,
      renderHTML: ({ align }) => typeof align === 'string' && alignValid(align) ? { 'data-align': align } : {} },
  } }]; },
});

export const richFormatExtensions = [rawAtom('frontmatter', 'frontmatter'), mathNode(false), mathNode(true), Callout, Details, DetailsSummary,
  rawAtom('literalTag', 'source-fragment', true), rawAtom('referenceDefinition', 'source-fragment'), OrderedTask,
  footnote(true), footnote(false), rawAtom('embedBlock', 'embed-block'), rawAtom('rawHtml', 'raw-html'), rawAtom('htmlComment', 'html-comment'),
  rawAtom('htmlCommentInline', 'html-comment', true), Kbd, TextColor, TextAlign];
