import { EditorContent, Extension, markInputRule, mergeAttributes, ReactNodeViewRenderer, useEditor, type Editor } from '@tiptap/react';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { common, createLowlight } from 'lowlight';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import { CodeBlockView } from './CodeBlockView';
import { ImageView } from './ImageView';
import { desktop, isDesktop } from '../../bridge/tauri';
import { setCachedImagePreview } from '../../utils/imageCache';
import { draftImageSrc, hasRichClipboardContent, maxImageBytes, rasterMime, safeFenceLanguage, safeImageWidth, sanitizePastedHtml } from '../../utils/pasteSanitizer';
import { closeHistory } from '@tiptap/pm/history';
import { DOMParser as RichDomParser } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Typography from '@tiptap/extension-typography';
import Highlight from '@tiptap/extension-highlight';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Underline from '@tiptap/extension-underline';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { EditorContextMenu, type MenuPoint } from './EditorContextMenu';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { TypingFeedback } from '../ui/TypingFeedback';
import { useRetained } from '../ui/useSurfaceMotion';
import { htmlToMarkdown, isOutOfScopeLocalImageSrc, markdownToHtml, richTextIssue } from '../../utils/markdownCodec';
import { smoothScrollElementTo } from '../../utils/motion';
import { createIncrementalHighlightPlugin } from '../../utils/incrementalHighlight';
import { computeRichMetrics } from '../../utils/docMetrics';
import { createRichSearchPlugin } from '../../utils/richSearchPlugin';
import { FindReplaceBar, type FindRequest } from './FindReplaceBar';
import { richFormatExtensions } from './extensions/RichExtensions';

interface FindProps { find?: FindRequest | null; closeFind?: () => void; openAiLayout?: (from?: DOMRect) => void }
const searchDecorations = Extension.create({
  name: 'inkloomFind',
  addProseMirrorPlugins() { return [createRichSearchPlugin()]; },
});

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
  addAttributes() {
    return { ...this.parent?.(), meta: { default: '', rendered: false,
      parseHTML: (element: HTMLElement) => element.querySelector(':scope > code')?.getAttribute('data-meta') ?? element.getAttribute('data-meta') ?? '',
    } };
  },
  renderHTML({ node, HTMLAttributes }) {
    const { language, meta } = node.attrs;
    const attrs: Record<string, string> = {};
    if (typeof language === 'string' && safeFenceLanguage.test(language)) attrs.class = `${this.options.languageClassPrefix}${language}`;
    if (typeof meta === 'string' && meta) attrs['data-meta'] = meta;
    return ['pre', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), ['code', attrs, 0]];
  },
  addNodeView() { return ReactNodeViewRenderer(CodeBlockView); },
  addProseMirrorPlugins() {
    // Keep CodeBlock's VS Code paste handler, but not the full-document highlight plugin.
    const inherited = this.parent?.() ?? [];
    return [...inherited.filter((plugin) => !(plugin as typeof plugin & { key: string }).key.startsWith('lowlight$')),
      createIncrementalHighlightPlugin({ name: this.name, lowlight, defaultLanguage: null })];
  },
}).configure({
  // Preserve unlabeled fences; only the view falls back to plain text.
  defaultLanguage: null,
  lowlight,
});

const inkloomImage = Image.extend({
  addAttributes() {
    const inherited = this.parent?.();
    return { ...inherited, src: {
      default: null,
      parseHTML: (element: HTMLElement) => {
        const local = element.dataset.localSrc;
        return local && isOutOfScopeLocalImageSrc(local) ? local : element.getAttribute('src');
      },
      renderHTML: ({ src }: { src: string | null }) => src ? isOutOfScopeLocalImageSrc(src) ? { 'data-local-src': src } : { src } : {},
    }, width: { default: null,
      parseHTML: (element: HTMLElement) => safeImageWidth(element.dataset.width ?? element.getAttribute('width') ?? ''),
      renderHTML: ({ width }: { width?: string }) => { const safe = safeImageWidth(width ?? ''); return safe ? { 'data-width': safe } : {}; },
    } };
  },
  parseHTML() {
    return [...(this.parent?.() ?? []), { tag: 'img[data-local-src]:not([src])',
      getAttrs: (element) => isOutOfScopeLocalImageSrc(element.getAttribute('data-local-src') ?? '') ? null : false,
    }];
  },
  addNodeView() { return ReactNodeViewRenderer(ImageView); },
  addInputRules() { return []; }, // All display and clipboard paths go through the allowed image types.
}).configure({ inline: true, allowBase64: true });

function blobToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('无法读取剪贴板图片。'));
    reader.onerror = () => reject(new Error('无法读取剪贴板图片。'));
    reader.readAsDataURL(file);
  });
}

async function insertImageFiles(editor: Editor, files: readonly Blob[], dropAt?: number) {
  const { documentId, path, movingDocument, editingLocked } = useEditorStore.getState();
  if (movingDocument || editingLocked) { useEditorStore.getState().showNotice('正在另存或替换，请稍后重新粘贴图片。'); return; }
  const before = editor.state.doc;
  const live = () => {
    const current = useEditorStore.getState();
    return !editor.isDestroyed && current.documentId === documentId && !current.movingDocument && !current.editingLocked;
  };
  const folder = useSettingsStore.getState().settings.assetsFolderName;
  const nodes: { type: string; attrs: { src: string; alt: string } }[] = [];
  let notice: string | null = null;
  for (const file of files) {
    if (!live()) return;
    if (file.size > maxImageBytes || !rasterMime.test(file.type)) {
      notice = '仅可粘贴 20 MiB 以内的 PNG、JPEG、GIF、WebP 或 BMP 图片。';
      continue;
    }
    try {
      const data = await blobToDataUrl(file);
      if (!live()) return;
      const result = isDesktop ? await desktop.savePastedImage(useEditorStore.getState().path, data.slice(data.indexOf(',') + 1), folder)
        : { markdownSrc: data, previewUrl: data };
      if (!live()) return;
      const scope = draftImageSrc.test(result.markdownSrc) ? null : useEditorStore.getState().path ?? path;
      if (result.markdownSrc !== result.previewUrl) setCachedImagePreview(scope, result.markdownSrc, result.previewUrl);
      nodes.push({ type: 'image', attrs: { src: result.markdownSrc, alt: file instanceof File ? file.name : '剪贴板图片' } });
    } catch (error) { notice = error instanceof Error ? error.message : String(error); }
  }
  if (!live()) return;
  if (nodes.length && !editor.view.composing) {
    if (dropAt !== undefined && before === editor.state.doc) editor.commands.insertContentAt(Math.max(0, Math.min(dropAt, before.content.size)), nodes);
    else editor.commands.insertContent(nodes);
  } else if (nodes.length) notice = '请结束输入法组字后再粘贴图片。';
  if (notice) useEditorStore.getState().showNotice(notice);
}

async function pasteRichClipboard(editor: Editor): Promise<void> {
  const clipboard = navigator.clipboard;
  const { doc, selection } = editor.state;
  const unchanged = () => !editor.isDestroyed && editor.state.doc === doc && editor.state.selection.eq(selection);
  if (!clipboard) throw new Error('请使用系统粘贴快捷键。');
  if (typeof clipboard.read !== 'function') {
    const text = await clipboard.readText();
    if (text && unchanged()) editor.view.pasteText(text);
    return;
  }
  const items = await clipboard.read();
  const htmlItem = items.find((item) => item.types.includes('text/html'));
  const html = htmlItem ? await (await htmlItem.getType('text/html')).text() : '';
  if (!unchanged()) return;
  if (hasRichClipboardContent(html)) { editor.view.pasteHTML(html); return; }
  const images: Blob[] = [];
  for (const item of items) {
    const type = item.types.find((mime) => rasterMime.test(mime));
    if (type) images.push(await item.getType(type));
  }
  if (!unchanged()) return;
  if (images.length) { await insertImageFiles(editor, images); return; }
  if (html && sanitizePastedHtml(html).trim()) { editor.view.pasteHTML(html); return; }
  const textItem = items.find((item) => item.types.includes('text/plain'));
  const text = textItem ? await (await textItem.getType('text/plain')).text() : '';
  if (text && unchanged()) editor.view.pasteText(text);
}

const extensions = [
  // Do not append an empty paragraph when merely focusing a code-block toolbar.
  StarterKit.configure({ codeBlock: false, underline: false, trailingNode: false, link: { openOnClick: false, autolink: false, linkOnPaste: false } }),
  Placeholder.configure({ placeholder: '写下第一句话…' }),
  TaskList, TaskItem.configure({ nested: true }), Typography, Underline, writingShortcuts, codeBlock, inkloomImage,
  Table.configure({ resizable: false, renderWrapper: true }), TableRow, TableHeader, TableCell, searchDecorations, ...richFormatExtensions,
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
    const viewport = dom.closest<HTMLElement>('.editor-scroll');
    const target = block.getBoundingClientRect();
    if (viewport) {
      const frame = viewport.getBoundingClientRect();
      const offset = (target.top + target.bottom - frame.top - frame.bottom) / 2;
      if (Math.abs(offset) > 56) smoothScrollElementTo(viewport, viewport.scrollTop + offset);
    }
  }
}

function menuKey(event: KeyboardEvent) {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

function RichEditor({ find, closeFind, openAiLayout }: FindProps) {
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const [point, releaseMenu] = useRetained(menu);
  const [request, releaseFind] = useRetained(find ?? null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [initial] = useState(() => markdownToHtml(useEditorStore.getState().content, true));
  const editingLocked = useEditorStore((state) => state.editingLocked);
  const spellCheck = useSettingsStore((state) => state.settings.spellCheck);
  const metricTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const liveEditor = useRef<Editor | null>(null);
  const scheduleSave = useCallback(() => {
    clearTimeout(saveTimer.current);
    const { autoSave, autoSaveDelayMs } = useSettingsStore.getState().settings;
    const { path, dirty, notice } = useEditorStore.getState();
    if (!autoSave || !path || !dirty || notice) return;
    function saveWhenIdle() {
      const editor = liveEditor.current;
      const state = useEditorStore.getState();
      if (!editor || editor.isDestroyed || state.mode !== 'rich' || !state.path || !state.dirty || state.notice || !useSettingsStore.getState().settings.autoSave) return;
      if (state.busy || editor.view.composing) { saveTimer.current = setTimeout(saveWhenIdle, 150); return; }
      state.flushRichContent();
      if (useEditorStore.getState().dirty) void state.save(true);
    }
    saveTimer.current = setTimeout(saveWhenIdle, autoSaveDelayMs);
  }, []);
  const editor = useEditor({
    extensions,
    content: initial,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { 'aria-label': 'Markdown 所见即所得编辑区', role: 'textbox', 'aria-multiline': 'true', spellcheck: String(spellCheck) },
      transformPastedHTML: sanitizePastedHtml,
      handlePaste(view, event) {
        const clipboard = event.clipboardData;
        const files = Array.from(clipboard?.files ?? []);
        if (!liveEditor.current || view.composing || !files.length || hasRichClipboardContent(clipboard?.getData('text/html') ?? '')) return false;
        event.preventDefault();
        void insertImageFiles(liveEditor.current, files);
        return true;
      },
      handleDrop(view, event, _slice, moved) {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (!liveEditor.current || view.composing || moved || !files.length) return false;
        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void insertImageFiles(liveEditor.current, files, coords?.pos);
        return true;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      clearTimeout(metricTimer.current);
      function measureWhenIdle() {
        if (editor.isDestroyed) return;
        if (editor.view.composing) { metricTimer.current = setTimeout(measureWhenIdle, 120); return; }
        useEditorStore.getState().setRichMetrics(computeRichMetrics(editor.state.doc));
      }
      metricTimer.current = setTimeout(measureWhenIdle, 120);
      if (!transaction.getMeta('inkloomInternalPromote')) {
        useEditorStore.getState().markDirty();
        scheduleSave();
      }
    },
    onSelectionUpdate: ({ editor }) => positionFocus(editor),
  });
  useLayoutEffect(() => {
    if (!editor) return;
    liveEditor.current = editor;
    useEditorStore.getState().registerRichSerializer(() => htmlToMarkdown(editor.getHTML(), true), (mapping) => {
      if (editor.isDestroyed) return;
      const tr = editor.state.tr;
      editor.state.doc.descendants((node, pos) => {
        const src = node.type.name === 'image' ? mapping[node.attrs.src] : undefined;
        if (src) tr.setNodeMarkup(pos, undefined, { ...node.attrs, src });
      });
      if (tr.docChanged) editor.view.dispatch(tr.setMeta('inkloomInternalPromote', true).setMeta('addToHistory', false));
    }, (markdown) => {
      if (editor.isDestroyed || !editor.isEditable || editor.view.composing) return false;
      const issue = richTextIssue(markdown);
      if (issue) {
        useEditorStore.getState().showFeedback(`${issue}。请修改后再插入。`);
        return false;
      }
      return editor.chain().focus().insertContent(markdownToHtml(markdown, true)).run();
    }, (markdown) => {
      if (editor.isDestroyed || !editor.isEditable || editor.view.composing) return false;
      const template = document.createElement('template');
      template.innerHTML = markdownToHtml(markdown, true);
      const next = RichDomParser.fromSchema(editor.schema).parse(template.content);
      if (next.eq(editor.state.doc)) return true;
      const transaction = closeHistory(editor.state.tr.replaceWith(0, editor.state.doc.content.size, next.content));
      editor.view.dispatch(transaction.setSelection(Selection.atStart(transaction.doc)));
      editor.view.dispatch(closeHistory(editor.state.tr));
      editor.view.focus();
      return true;
    });
    const stopSettings = useSettingsStore.subscribe(({ settings }, previous) => {
      if (settings.autoSave !== previous.settings.autoSave || settings.autoSaveDelayMs !== previous.settings.autoSaveDelayMs) scheduleSave();
    });
    const stopEditor = useEditorStore.subscribe(({ path, notice }, previous) => {
      if (path !== previous.path || notice !== previous.notice) scheduleSave();
    });
    return () => {
      liveEditor.current = null;
      stopSettings();
      stopEditor();
      clearTimeout(metricTimer.current);
      clearTimeout(saveTimer.current);
      useEditorStore.getState().registerRichSerializer(null);
    };
  }, [editor, scheduleSave]);
  useLayoutEffect(() => { if (editor && editor.isEditable === editingLocked) editor.setEditable(!editingLocked, false); }, [editor, editingLocked]);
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
    {request && closeFind && editor && <FindReplaceBar request={request} open={!!find} onExited={releaseFind} onClose={closeFind} editor={editor} />}
    <EditorScroll><EditorContent editor={editor} className="rich-editor ink-panel-in" onContextMenu={openMenu} onKeyDown={openKeyboardMenu} /></EditorScroll>
    {editor && point && !editingLocked && <EditorContextMenu point={point} open={!!menu} onExited={releaseMenu} target={{ editor }} onClose={closeMenu} onEditLink={editLink} onAiLayout={openAiLayout} onPasteRich={pasteRichClipboard} />}
  </>;
}

function SourceEditor({ find, closeFind, openAiLayout }: FindProps) {
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const [point, releaseMenu] = useRetained(menu);
  const [request, releaseFind] = useRetained(find ?? null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [textarea, setTextarea] = useState<HTMLTextAreaElement | null>(null);
  const editingLocked = useEditorStore((state) => state.editingLocked);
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
    if (editingLocked || !(event.ctrlKey || event.metaKey) || event.key !== ']' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const input = event.currentTarget;
    input.setRangeText(' '.repeat(tabSize), input.selectionStart, input.selectionEnd, 'end');
    setContent(input.value);
  }

  return <>
    {request && closeFind && textarea && <FindReplaceBar request={request} open={!!find} onExited={releaseFind} onClose={closeFind} textarea={textarea} />}
    <EditorScroll><textarea ref={setTextarea} id="inkloom-source" className="source-editor ink-panel-in" value={content} readOnly={editingLocked} aria-label="Markdown 源码编辑区"
      placeholder="写下第一句话…" spellCheck={spellCheck}
      onCompositionStart={(event) => { event.currentTarget.dataset.composing = 'true'; }}
      onCompositionEnd={(event) => { delete event.currentTarget.dataset.composing; }} onChange={(event) => setContent(event.currentTarget.value)} onKeyDown={sourceKey}
      onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }} /></EditorScroll>
    {textarea && point && !editingLocked && <EditorContextMenu point={point} open={!!menu} onExited={releaseMenu} target={{ textarea }} onClose={closeMenu} onEditLink={editLink} onAiLayout={openAiLayout} />}
  </>;
}

function EditorScroll({ children }: { children: ReactNode }) {
  const focusMode = useSettingsStore((state) => state.settings.focusMode);
  const typewriterMode = useSettingsStore((state) => state.settings.typewriterMode);
  return <section className={`editor-scroll${focusMode ? ' focus-mode' : ''}${typewriterMode ? ' typewriter-mode' : ''}`} aria-label="文档">
    {children}
    <TypingFeedback />
  </section>;
}

export function MarkdownEditor(props: FindProps) {
  const mode = useEditorStore((state) => state.mode);
  const documentId = useEditorStore((state) => state.documentId);
  return mode === 'source' ? <SourceEditor key={documentId} {...props} /> : <RichEditor key={documentId} {...props} />;
}
