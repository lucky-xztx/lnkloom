import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Typography from '@tiptap/extension-typography';
import type { KeyboardEvent } from 'react';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { htmlToMarkdown, markdownToHtml } from '../../utils/markdownCodec';

const extensions = [
  StarterKit.configure({ link: { openOnClick: false, autolink: false, linkOnPaste: false } }),
  Placeholder.configure({ placeholder: '写下第一句话…' }),
  TaskList, TaskItem.configure({ nested: true }), Typography,
];

function positionFocus(editor: Editor) {
  if (!editor.isFocused || !editor.state.selection.empty) return;
  const dom = editor.view.dom;
  const { focusMode, typewriterMode } = useSettingsStore.getState().settings;
  dom.querySelector('.active-paragraph')?.classList.remove('active-paragraph');
  if (!focusMode && !typewriterMode) return;
  const { node } = editor.view.domAtPos(editor.state.selection.head);
  let block = node instanceof HTMLElement ? node : node.parentElement;
  while (block && block.parentElement !== dom) block = block.parentElement;
  if (!block) return;
  if (focusMode) block.classList.add('active-paragraph');
  if (typewriterMode) block.scrollIntoView({ block: 'center' });
}

function RichEditor() {
  const initial = useEditorStore.getState().content;
  const spellCheck = useSettingsStore((state) => state.settings.spellCheck);
  const editor = useEditor({
    extensions,
    content: markdownToHtml(initial),
    immediatelyRender: false,
    editorProps: { attributes: { 'aria-label': 'Markdown 所见即所得编辑区', spellcheck: String(spellCheck) } },
    onUpdate: ({ editor }) => { useEditorStore.getState().setContent(htmlToMarkdown(editor.getHTML())); },
    onSelectionUpdate: ({ editor }) => positionFocus(editor),
  });
  return <EditorContent editor={editor} className="rich-editor" spellCheck={spellCheck} />;
}

export function MarkdownEditor() {
  const { mode, content, documentId, setContent } = useEditorStore();
  const { spellCheck, focusMode, typewriterMode, tabSize } = useSettingsStore((state) => state.settings);

  function indent(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Let Tab move focus; Ctrl/Command+] indents without trapping keyboard users.
    if (!(event.ctrlKey || event.metaKey) || event.key !== ']' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const input = event.currentTarget;
    input.setRangeText(' '.repeat(tabSize), input.selectionStart, input.selectionEnd, 'end');
    setContent(input.value);
  }

  return <section className={`editor-scroll${focusMode ? ' focus-mode' : ''}${typewriterMode ? ' typewriter-mode' : ''}`} aria-label="文档">
    {mode === 'source'
      ? <textarea key={documentId} id="inkloom-source" className="source-editor" value={content} aria-label="Markdown 源码编辑区"
          placeholder="写下第一句话…" spellCheck={spellCheck} onChange={(event) => setContent(event.currentTarget.value)} onKeyDown={indent} />
      : <RichEditor key={`${documentId}-${spellCheck}`} />}
  </section>;
}
