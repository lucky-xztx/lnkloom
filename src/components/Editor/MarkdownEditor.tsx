import { EditorContent, Extension, markInputRule, ReactNodeViewRenderer, useEditor, type Editor } from '@tiptap/react';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import { CodeBlockView } from './CodeBlockView';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Typography from '@tiptap/extension-typography';
import Highlight from '@tiptap/extension-highlight';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Underline from '@tiptap/extension-underline';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { EditorContextMenu, type MenuPoint } from './EditorContextMenu';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { htmlToMarkdown, markdownToHtml } from '../../utils/markdownCodec';

export function editLink(editor: Editor) {
  const current = editor.getAttributes('link').href as string | undefined;
  const response = window.prompt('链接地址（留空可移除链接）', current ?? '');
  if (response === null) return;
  const href = response.trim();
  const chain = editor.chain().focus().extendMarkRange('link');
  if (!href) { chain.unsetLink().run(); return; }
  if (!editor.can().setLink({ href })) {
    useEditorStore.getState().showNotice('不支持的链接地址。');
    return;
  }
  if (editor.state.selection.empty && !current) {
    chain.setLink({ href }).insertContent({ type: 'text', text: href }).unsetLink().run();
  } else {
    chain.setLink({ href }).run();
  }
}

const headings = [1, 2, 3, 4, 5, 6] as const;
const writingShortcuts = Extension.create({
  name: 'inkloomWritingShortcuts',
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => { editLink(this.editor); return true; },
      'Mod-0': () => this.editor.commands.setParagraph(),
      'Alt-Shift-5': () => this.editor.commands.toggleStrike(),
      ...Object.fromEntries(headings.map((level) => [`Mod-${level}`, () => this.editor.commands.setHeading({ level })])),
    };
  },
});

const lowlight = createLowlight(common);
lowlight.register('dockerfile', dockerfile);
// Unknown fence labels round-trip unchanged, without trying every grammar on each edit.
const codeBlock = CodeBlockLowlight.extend({
  addNodeView() { return ReactNodeViewRenderer(CodeBlockView); },
}).configure({
  // Preserve unlabeled fences; only the view falls back to plain text.
  defaultLanguage: null,
  lowlight: { ...lowlight, highlightAuto: (code: string) => lowlight.highlight('plaintext', code) },
});

const extensions = [
  // Do not append an empty paragraph when merely focusing a code-block toolbar.
  StarterKit.configure({ codeBlock: false, underline: false, trailingNode: false, link: { openOnClick: false, autolink: false, linkOnPaste: false } }),
  Placeholder.configure({ placeholder: '写下第一句话…' }),
  TaskList, TaskItem.configure({ nested: true }), Typography, Underline, writingShortcuts, codeBlock,
  Highlight.extend({
    addInputRules() { return [markInputRule({ find: /(?<![=\\])(==([^=\n]+)==)$/u, type: this.type })]; },
  }).configure({ multicolor: false }),
  Superscript.extend({
    excludes: 'subscript',
    addInputRules() { return [markInputRule({ find: /(?<![\^\\])(\^([^\^\n]+)\^)$/u, type: this.type })]; },
    addKeyboardShortcuts() { return { 'Mod-Shift-.': () => this.editor.commands.toggleSuperscript() }; },
  }),
  Subscript.extend({
    excludes: 'superscript',
    addInputRules() { return [markInputRule({ find: /(?<![~\\])(~([^~\n]+)~)$/u, type: this.type })]; },
    addKeyboardShortcuts() { return { 'Mod-Shift-,': () => this.editor.commands.toggleSubscript() }; },
  }),
];

function positionFocus(editor: Editor) {
  const { focusMode, typewriterMode } = useSettingsStore.getState().settings;
  if ((!focusMode && !typewriterMode) || !editor.isFocused || !editor.state.selection.empty || editor.view.composing) return;
  const dom = editor.view.dom;
  const { node } = editor.view.domAtPos(editor.state.selection.head);
  let block = node instanceof HTMLElement ? node : node.parentElement;
  while (block && block.parentElement !== dom) block = block.parentElement;
  if (!block) return;
  if (focusMode && !block.classList.contains('active-paragraph')) {
    dom.querySelector('.active-paragraph')?.classList.remove('active-paragraph');
    block.classList.add('active-paragraph');
  }
  if (typewriterMode) {
    const viewport = dom.closest('.editor-scroll')?.getBoundingClientRect();
    const target = block.getBoundingClientRect();
    if (viewport && Math.abs((target.top + target.bottom - viewport.top - viewport.bottom) / 2) > 56) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      block.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
    }
  }
}

function menuKey(event: KeyboardEvent) {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

function RichEditor() {
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [initial] = useState(() => markdownToHtml(useEditorStore.getState().content, true));
  const spellCheck = useSettingsStore((state) => state.settings.spellCheck);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editor = useEditor({
    extensions,
    content: initial,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: { 'aria-label': 'Markdown 所见即所得编辑区', role: 'textbox', 'aria-multiline': 'true', spellcheck: String(spellCheck) } },
    onUpdate: ({ editor }) => {
      useEditorStore.getState().markDirty();
      if (timer.current !== null) clearTimeout(timer.current);
      function synchronizeWhenIdle() {
        timer.current = null;
        if (editor.isDestroyed) return;
        if (editor.view.composing) { timer.current = setTimeout(synchronizeWhenIdle, 300); return; }
        useEditorStore.getState().flushRichContent();
      }
      timer.current = setTimeout(synchronizeWhenIdle, 300);
    },
    onSelectionUpdate: ({ editor }) => positionFocus(editor),
  });
  useLayoutEffect(() => {
    if (!editor) return;
    useEditorStore.getState().registerRichSerializer(() => htmlToMarkdown(editor.getHTML(), true));
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      useEditorStore.getState().registerRichSerializer(null);
    };
  }, [editor]);
  useEffect(() => { editor?.view.dom.setAttribute('spellcheck', String(spellCheck)); }, [editor, spellCheck]);
  function openMenu(event: MouseEvent<HTMLDivElement>) {
    if (!editor || editor.view.composing) return;
    event.preventDefault();
    if (editor.state.selection.empty) {
      const clicked = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (clicked) editor.commands.setTextSelection(clicked.pos);
    }
    setMenu({ x: event.clientX, y: event.clientY });
  }
  function openKeyboardMenu(event: KeyboardEvent<HTMLDivElement>) {
    if (!editor || editor.view.composing || !menuKey(event)) return;
    event.preventDefault();
    const rect = editor.view.coordsAtPos(editor.state.selection.head);
    setMenu({ x: rect.left, y: rect.bottom });
  }
  return <>
    <EditorContent editor={editor} className="rich-editor" onContextMenu={openMenu} onKeyDown={openKeyboardMenu} />
    {editor && menu && <EditorContextMenu point={menu} target={{ editor }} onClose={closeMenu} onEditLink={editLink} />}
  </>;
}

function SourceEditor() {
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const content = useEditorStore((state) => state.content);
  const setContent = useEditorStore((state) => state.setContent);
  const spellCheck = useSettingsStore((state) => state.settings.spellCheck);
  const tabSize = useSettingsStore((state) => state.settings.tabSize);

  function sourceKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (menuKey(event) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      setMenu({ x: bounds.left + 12, y: bounds.top + 26 });
      return;
    }
    // Let Tab move focus; Ctrl/Command+] indents without trapping keyboard users.
    if (!(event.ctrlKey || event.metaKey) || event.key !== ']' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const input = event.currentTarget;
    input.setRangeText(' '.repeat(tabSize), input.selectionStart, input.selectionEnd, 'end');
    setContent(input.value);
  }

  return <>
    <textarea ref={textarea} id="inkloom-source" className="source-editor" value={content} aria-label="Markdown 源码编辑区"
      placeholder="写下第一句话…" spellCheck={spellCheck} onChange={(event) => setContent(event.currentTarget.value)} onKeyDown={sourceKey}
      onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }} />
    {textarea.current && menu && <EditorContextMenu point={menu} target={{ textarea: textarea.current }} onClose={closeMenu} onEditLink={editLink} />}
  </>;
}

export function MarkdownEditor() {
  const mode = useEditorStore((state) => state.mode);
  const documentId = useEditorStore((state) => state.documentId);
  const focusMode = useSettingsStore((state) => state.settings.focusMode);
  const typewriterMode = useSettingsStore((state) => state.settings.typewriterMode);
  return <section className={`editor-scroll${focusMode ? ' focus-mode' : ''}${typewriterMode ? ' typewriter-mode' : ''}`} aria-label="文档">
    {mode === 'source' ? <SourceEditor key={documentId} /> : <RichEditor key={documentId} />}
  </section>;
}
