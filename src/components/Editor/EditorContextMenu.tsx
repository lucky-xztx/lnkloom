import { DOMSerializer } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/react';
import { Check, ChevronRight } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSurfaceMotion } from '../ui/useSurfaceMotion';
import { createPortal } from 'react-dom';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { hasDocumentFrontmatter, htmlToMarkdown } from '../../utils/markdownCodec';
import { readEmbedSource } from '../../utils/pasteSanitizer';
import { extractHeadings } from '../../utils/markdown';
import { altKey, shortcut } from '../../utils/shortcut';

export type MenuTarget = { editor: Editor } | { textarea: HTMLTextAreaElement };
export type MenuPoint = { x: number; y: number };

type Action = { label: string; run: () => void | Promise<void>; shortcut?: string; active?: boolean; disabled?: boolean };
type Group = { label: string; items: Action[] };
type Entry = Action | Group | null;
const edge = 8;
const heads = [1, 2, 3, 4, 5, 6] as const;

function replaceSource(textarea: HTMLTextAreaElement, text: string, start: number, end: number, select = false) {
  textarea.setRangeText(text, start, end, select ? 'select' : 'end');
  useEditorStore.getState().setContent(textarea.value);
}

function sourceWrap(textarea: HTMLTextAreaElement, prefix: string, suffix: string) {
  const { value, selectionStart, selectionEnd } = textarea;
  const text = value.slice(selectionStart, selectionEnd);
  replaceSource(textarea, `${prefix}${text}${suffix}`, selectionStart, selectionEnd);
  textarea.setSelectionRange(selectionStart + prefix.length, selectionEnd + prefix.length);
}

function sourceBlock(textarea: HTMLTextAreaElement, transform: (text: string) => string) {
  const { value, selectionStart, selectionEnd } = textarea;
  const from = selectionStart > 0 ? value.lastIndexOf('\n', selectionStart - 1) + 1 : 0;
  const to = value.indexOf('\n', Math.max(selectionStart, selectionEnd - 1));
  const end = to < 0 ? value.length : to;
  replaceSource(textarea, transform(value.slice(from, end)), from, end, true);
}

function chooseLinkForSource(textarea: HTMLTextAreaElement) {
  const raw = window.prompt('链接地址', 'https://')?.trim();
  if (!raw || raw === 'https://') return;
  if (!/^(https?:\/\/|mailto:|tel:|(?:\.\.?\/|#))/i.test(raw) || /[\s<>\\]/u.test(raw)) {
    useEditorStore.getState().showNotice('不支持的链接地址。');
    return;
  }
  sourceWrap(textarea, '[', `](<${raw}>)`);
}

async function clipboard(target: MenuTarget, kind: 'copy' | 'cut' | 'markdown' | 'paste') {
  const { clipboard } = navigator;
  if (!clipboard) throw new Error('当前环境不支持菜单访问剪贴板，请使用系统快捷键。');
  if ('editor' in target) {
    const editor = target.editor;
    const { doc, selection } = editor.state;
    if (kind === 'paste') {
      const text = await clipboard.readText();
      if (text && !editor.isDestroyed && editor.state.doc === doc && editor.state.selection.eq(selection)) editor.view.pasteText(text);
      return;
    }
    const part = document.createElement('div');
    part.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(selection.content().content));
    if (kind === 'markdown') {
      await clipboard.writeText(selection.empty ? useEditorStore.getState().flushRichContent() : htmlToMarkdown(part.innerHTML));
      return;
    }
    if (selection.empty) return;
    const text = doc.textBetween(selection.from, selection.to, '\n');
    if (typeof ClipboardItem !== 'undefined' && typeof clipboard.write === 'function') {
      await clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([part.innerHTML], { type: 'text/html' }) })]);
    } else {
      await clipboard.writeText(text);
    }
    if (kind === 'cut' && !editor.isDestroyed && editor.state.doc === doc && editor.state.selection.eq(selection)) editor.commands.deleteSelection();
    return;
  }
  const { textarea } = target;
  const { value, selectionStart: from, selectionEnd: to } = textarea;
  const unchanged = () => textarea.isConnected && textarea.value === value && textarea.selectionStart === from && textarea.selectionEnd === to;
  if (kind === 'paste') {
    const text = await clipboard.readText();
    if (text && unchanged()) replaceSource(textarea, text, from, to);
    return;
  }
  await clipboard.writeText(kind === 'markdown' && from === to ? value : value.slice(from, to));
  if (kind === 'cut' && unchanged()) replaceSource(textarea, '', from, to);
}

export function formatLocalDate(date = new Date()): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function buildTableOfContents(markdown: string): string {
  const parents: number[] = [];
  return extractHeadings(markdown.replace(/^\uFEFF/u, '')).map(({ level, text }) => {
    while (parents.length && parents[parents.length - 1] >= level) parents.pop();
    const line = `${'  '.repeat(parents.length)}- ${text.replace(/\r?\n/g, ' ').trim()}`;
    parents.push(level);
    return line;
  }).join('\n');
}

const starterYaml = 'title: ""\ntags: []';

function insertFrontmatter(target: MenuTarget) {
  const state = useEditorStore.getState();
  if (state.editingLocked) return;
  if ('editor' in target) {
    const { editor } = target;
    if (!editor.isEditable || editor.view.composing) return;
    if (editor.state.doc.firstChild?.type.name === 'frontmatter') { state.showFeedback('文档开头已经有属性块。'); return; }
    editor.chain().focus().insertContentAt(0, { type: 'frontmatter', attrs: { raw: starterYaml } }).run();
    return;
  }
  const { textarea } = target;
  if (textarea.readOnly || textarea.dataset.composing === 'true') return;
  if (hasDocumentFrontmatter(textarea.value)) { state.showFeedback('文档开头已经有属性块。'); return; }
  const at = Number(textarea.value.startsWith('\uFEFF'));
  const text = `---\n${starterYaml}\n---\n\n`;
  textarea.setSelectionRange(at, at);
  if (document.execCommand?.('insertText', false, text)) state.setContent(textarea.value);
  else replaceSource(textarea, text, at, at);
}

function insertMediaEmbed() {
  const input = window.prompt('粘贴 HTTPS 地址，或 iframe / video / audio 嵌入代码。网页只显示引用卡片。', 'https://')?.trim();
  if (!input || input === 'https://') return;
  let markdown = input;
  if (!input.startsWith('<')) {
    try {
      const url = new URL(input);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('unsupported');
      const source = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const kind = /\.(?:mp4|webm|ogv)$/i.test(url.pathname) ? 'video' : /\.(?:mp3|ogg|wav|m4a|opus|aac|flac)$/i.test(url.pathname) ? 'audio' : 'iframe';
      markdown = `<${kind} src="${source}"${kind === 'iframe' ? '' : ' controls'}></${kind}>`;
    } catch { useEditorStore.getState().showFeedback('请输入有效的 HTTPS 地址。'); return; }
  }
  const state = useEditorStore.getState();
  if (!readEmbedSource(markdown)) { state.showFeedback('这段嵌入代码没有可用的安全地址。'); return; }
  state.insertMarkdown(markdown);
}

function buildEntries(target: MenuTarget, editLink: (editor: Editor) => void, pasteRich?: (editor: Editor) => Promise<void>, openAi?: () => void): Entry[] {
  const editor = 'editor' in target ? target.editor : null;
  const source = 'textarea' in target ? target.textarea : null;
  const command = (rich: (editor: Editor) => void, plain: (source: HTMLTextAreaElement) => void): (() => void) =>
    () => { if (editor) rich(editor); else if (source) plain(source); };
  const mark = (label: string, name: string, syntax: [string, string], shortcut?: string): Action => ({
    label, shortcut, active: editor?.isActive(name),
    run: command((e) => { e.chain().focus().toggleMark(name).run(); }, (field) => sourceWrap(field, ...syntax)),
  });
  const block = (label: string, name: string, rich: (editor: Editor) => void, transform: (text: string) => string): Action => ({
    label, active: editor?.isActive(name), run: command(rich, (field) => sourceBlock(field, transform)),
  });
  const sourceList = (prefix: (index: number) => string) => (text: string) => text.split('\n').map((line, index) => `${prefix(index)}${line}`).join('\n');
  const quote = block('引用块', 'blockquote', (e) => e.chain().focus().toggleBlockquote().run(), sourceList(() => '> '));
  const codeBlock = block('代码块', 'codeBlock', (e) => e.chain().focus().toggleCodeBlock().run(), (text) => `\`\`\`\n${text}\n\`\`\``);
  const taskList = block('任务列表', 'taskList', (e) => e.chain().focus().toggleTaskList().run(), sourceList(() => '- [ ] '));
  const { mode, setMode } = useEditorStore.getState();
  const { settings, update } = useSettingsStore.getState();
  const hasSelection = editor ? !editor.state.selection.empty : !!source && source.selectionStart !== source.selectionEnd;

  return [
    { label: '剪切', shortcut: shortcut('X'), disabled: !hasSelection, run: () => clipboard(target, 'cut') },
    { label: '复制', shortcut: shortcut('C'), disabled: !hasSelection, run: () => clipboard(target, 'copy') },
    { label: '复制为 Markdown', run: () => clipboard(target, 'markdown') },
    { label: '粘贴', shortcut: shortcut('V'), run: () => editor && pasteRich ? pasteRich(editor) : clipboard(target, 'paste') },
    ...(editor ? [{ label: '粘贴为纯文本', shortcut: shortcut('Shift', 'V'), run: () => clipboard(target, 'paste') }] : []),
    { label: '全选', shortcut: shortcut('A'), run: command((e) => { e.chain().focus().selectAll().run(); }, (field) => field.select()) },
    null,
    { label: '格式', items: [
      mark('加粗', 'bold', ['**', '**'], shortcut('B')),
      mark('斜体', 'italic', ['*', '*'], shortcut('I')),
      mark('下划线', 'underline', ['<u>', '</u>'], shortcut('U')),
      mark('删除线', 'strike', ['~~', '~~'], `${altKey} + Shift + 5`),
      mark('高亮', 'highlight', ['==', '=='], shortcut('Shift', 'H')),
      mark('上标', 'superscript', ['^', '^'], shortcut('Shift', '.')),
      mark('下标', 'subscript', ['~', '~'], shortcut('Shift', ',')),
      mark('行内代码', 'code', ['`', '`']),
      { label: '插入或编辑链接…', shortcut: shortcut('K'), run: command(editLink, chooseLinkForSource) },
      { label: '清除格式', disabled: !editor, run: () => { editor?.chain().focus().unsetAllMarks().clearNodes().run(); } },
    ]},
    { label: '段落', items: [
      { label: '正文', active: editor?.isActive('paragraph'), shortcut: shortcut('0'), run: command((e) => { e.chain().focus().setParagraph().run(); }, (field) => sourceBlock(field, (text) => text.replace(/^#{1,6}\s+/, ''))) },
      ...heads.map((level): Action => ({ label: `标题 ${level}`, active: editor?.isActive('heading', { level }), shortcut: shortcut(level),
        run: command((e) => { e.chain().focus().setHeading({ level }).run(); }, (field) => sourceBlock(field, (text) => `${'#'.repeat(level)} ${text.replace(/^#{1,6}\s+/, '')}`)) })),
      quote, codeBlock,
      block('无序列表', 'bulletList', (e) => e.chain().focus().toggleBulletList().run(), sourceList(() => '- ')),
      block('有序列表', 'orderedList', (e) => e.chain().focus().toggleOrderedList().run(), sourceList((index) => `${index + 1}. `)),
      taskList,
    ]},
    { label: '插入', items: [
      { label: '水平分割线', run: command((e) => { e.chain().focus().setHorizontalRule().run(); }, (field) => sourceWrap(field, '\n\n---\n\n', '')) },
      { label: '表格（3×3）', run: command(
        (e) => { e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); },
        (field) => sourceWrap(field, '\n\n| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n\n', ''),
      ) },
      codeBlock, quote, taskList,
      { label: '数学公式块 ($$)', run: () => { useEditorStore.getState().insertMarkdown('$$\nE = mc^2\n$$'); } },
      { label: 'Mermaid 图表', run: () => { useEditorStore.getState().insertMarkdown('```mermaid\nflowchart LR\n  A[开始] --> B[完成]\n```'); } },
      { label: '提示框 (Callout)', run: () => { useEditorStore.getState().insertMarkdown('> [!NOTE]\n> 在这里写备注。'); } },
      { label: '折叠详情', run: () => { useEditorStore.getState().insertMarkdown('<details open>\n<summary>详情</summary>\n\n在这里写内容。\n\n</details>'); } },
      { label: '文档属性 (Frontmatter)', run: () => insertFrontmatter(target) },
      { label: '网页 / 媒体嵌入', run: insertMediaEmbed },
      { label: '当前日期', run: command(
        (e) => { if (e.isEditable && !e.view.composing) e.chain().focus().insertContent(formatLocalDate()).run(); },
        (field) => {
          if (field.readOnly || field.dataset.composing === 'true') return;
          const text = formatLocalDate();
          const start = Math.max(Number(field.value.startsWith('\uFEFF')), field.selectionStart);
          const end = Math.max(start, field.selectionEnd);
          field.setSelectionRange(start, end);
          if (document.execCommand?.('insertText', false, text)) useEditorStore.getState().setContent(field.value);
          else replaceSource(field, text, start, end);
        },
      ) },
      { label: '文章目录 (TOC)', run: () => {
        const state = useEditorStore.getState();
        const toc = buildTableOfContents(state.flushRichContent());
        if (toc) state.insertMarkdown(toc);
        else state.showFeedback('当前文档还没有标题。');
      } },
    ]},
    null,
    ...(openAi ? [{ label: 'AI 排版…', shortcut: shortcut('Shift', 'L'), run: openAi }] : []),
    { label: mode === 'rich' ? '切换到源码' : '切换到所见即所得', shortcut: shortcut('/'), run: () => setMode(mode === 'rich' ? 'source' : 'rich') },
    { label: '专注模式', active: settings.focusMode, run: () => update({ focusMode: !settings.focusMode }) },
    { label: '打字机模式', active: settings.typewriterMode, run: () => update({ typewriterMode: !settings.typewriterMode }) },
  ];
}

function focusTarget(target: MenuTarget) {
  if ('editor' in target) { if (!target.editor.isDestroyed) target.editor.view.focus(); }
  else if (target.textarea.isConnected) target.textarea.focus({ preventScroll: true });
}

export function EditorContextMenu({ target, point, open, onExited, onClose, onEditLink, onPasteRich, onAiLayout }: {
  open: boolean; onExited: () => void;
  target: MenuTarget; point: MenuPoint; onClose: () => void; onEditLink: (editor: Editor) => void; onPasteRich?: (editor: Editor) => Promise<void>; onAiLayout?: (from?: DOMRect) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const origin = useMemo(() => new DOMRect(point.x, point.y), [point]);
  const entries = buildEntries(target, onEditLink, onPasteRich, onAiLayout);

  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu) return;
    menu.style.left = `${Math.max(edge, Math.min(point.x, window.innerWidth - menu.offsetWidth - edge))}px`;
    menu.style.top = `${Math.max(edge, Math.min(point.y, window.innerHeight - menu.offsetHeight - edge))}px`;
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [point]);
  useSurfaceMotion(root, origin, open, onExited);

  useLayoutEffect(() => {
    const menu = submenu.current;
    if (!menu || !anchor.current || !root.current) return;
    const rect = anchor.current.getBoundingClientRect();
    const main = root.current.getBoundingClientRect();
    const right = main.right - 2;
    const x = right + menu.offsetWidth + edge <= window.innerWidth ? right : main.left - menu.offsetWidth + 2;
    menu.style.left = `${Math.max(edge, x)}px`;
    menu.style.top = `${Math.max(edge, Math.min(rect.top, window.innerHeight - menu.offsetHeight - edge))}px`;
  }, [group]);

  useLayoutEffect(() => {
    function dismiss(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      if (!root.current?.contains(event.target) && !submenu.current?.contains(event.target)) onClose();
    }
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('resize', onClose);
    return () => { window.removeEventListener('pointerdown', dismiss); window.removeEventListener('resize', onClose); };
  }, [onClose]);

  function run(action: Action, button: HTMLButtonElement) {
    focusTarget(target);
    onClose();
    if (onAiLayout && action.run === onAiLayout) return onAiLayout(button.getBoundingClientRect());
    try {
      Promise.resolve(action.run()).catch(() => useEditorStore.getState().showNotice('操作未完成。如果剪贴板访问被限制，请使用系统快捷键。'));
    } catch {
      useEditorStore.getState().showNotice('操作未完成，请重试。');
    }
  }

  function keys(event: KeyboardEvent<HTMLDivElement>, child: boolean) {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); focusTarget(target); }
    if (event.key === 'Tab') { onClose(); focusTarget(target); }
    if (event.key === 'ArrowRight' && !child && document.activeElement instanceof HTMLButtonElement && document.activeElement.getAttribute('aria-haspopup')) {
      event.preventDefault();
      document.activeElement.click();
    }
    if (event.key === 'ArrowLeft' && child) { event.preventDefault(); setGroup(null); anchor.current?.focus({ preventScroll: true }); }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && buttons.length) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus({ preventScroll: true });
    }
  }

  const actionButton = (item: Action) => <button key={item.label} role={item.active === undefined ? 'menuitem' : 'menuitemcheckbox'}
    aria-checked={item.active} type="button" disabled={item.disabled} onClick={event => run(item, event.currentTarget)}>
    <span className="context-check">{item.active && <Check size={13} />}</span><span>{item.label}</span>
    <kbd>{item.shortcut}</kbd>
  </button>;

  return createPortal(<>
    <div inert={!open} className="editor-context-menu" ref={root} role="menu" aria-label="编辑器快捷菜单" onKeyDown={(event) => keys(event, false)}>
      {entries.map((entry, index) => !entry ? <div className="context-divider" key={index} role="separator" />
        : 'items' in entry ? <button type="button" key={entry.label} role="menuitem" aria-haspopup="menu" aria-expanded={group?.label === entry.label}
          onPointerEnter={(event) => { anchor.current = event.currentTarget; setGroup(entry); }}
          onClick={(event) => { anchor.current = event.currentTarget; setGroup(entry); requestAnimationFrame(() => submenu.current?.querySelector('button')?.focus()); }}>
          <span className="context-check" /><span>{entry.label}</span><ChevronRight size={13} />
        </button> : <div className="context-row" key={entry.label} onPointerEnter={() => setGroup(null)}>{actionButton(entry)}</div>)}
    </div>
    {open && group && <div ref={submenu} className="editor-context-menu context-submenu" role="menu" aria-label={group.label} onKeyDown={(event) => keys(event, true)}>
      {group.items.map(actionButton)}
    </div>}
  </>, document.body);
}
