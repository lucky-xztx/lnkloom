import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Editor } from '@tiptap/react';
import { findTextMatches, formatReplacement, type MatchRange } from './searchMatch';
import { smoothScrollElementTo } from './motion';

const findKey = new PluginKey<DecorationSet>('inkloom-find');
type Highlight = { matches: readonly MatchRange[]; active: number };
export function createRichSearchPlugin(): Plugin<DecorationSet> {
  return new Plugin({
    key: findKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, previous) {
        const find = tr.getMeta(findKey) as Highlight | undefined;
        if (!find) return previous !== DecorationSet.empty && tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous;
        if (!find.matches.length) return DecorationSet.empty;
        return DecorationSet.create(tr.doc, find.matches.flatMap((hit, i) => hit.end > hit.start && hit.end <= tr.doc.content.size
          ? [Decoration.inline(hit.start, hit.end, { class: i === find.active ? 'search-match search-match-active' : 'search-match' })] : []));
      },
    },
    props: { decorations: (state) => findKey.getState(state) },
  });
}

export function richTextMatches(doc: PMNode, regex: RegExp, maxMatches = 5000): { matches: MatchRange[]; truncated: boolean } {
  const deadline = performance.now() + 25;
  const matches: MatchRange[] = [];
  let truncated = false;
  doc.descendants((node, pos) => {
    if (truncated || performance.now() >= deadline) { truncated = true; return false; }
    if (!node.isTextblock) return true;
    let runStart = 0;
    let text = '';
    function flush() {
      if (!text || truncated) return;
      const found = findTextMatches(text, regex, maxMatches - matches.length, deadline);
      for (const hit of found.matches) matches.push({ ...hit, start: runStart + hit.start, end: runStart + hit.end });
      truncated = found.truncated;
      text = '';
    }
    node.forEach((child, offset) => {
      // Inline marks don't interrupt a match; images and explicit hard breaks do.
      if (!child.isText) { flush(); return; }
      if (!text) runStart = pos + 1 + offset;
      text += child.text ?? '';
    });
    flush();
    return false;
  });
  return { matches, truncated };
}

export function showRichMatches(editor: Editor, matches: readonly MatchRange[], active: number) {
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(findKey, { matches, active }).setMeta('addToHistory', false));
}

export function revealRichMatch(editor: Editor, match: MatchRange) {
  if (editor.isDestroyed || match.end > editor.state.doc.content.size) return;
  const viewport = editor.view.dom.closest<HTMLElement>('.editor-scroll');
  if (!viewport) return;
  const box = editor.view.coordsAtPos(match.start);
  const panel = viewport.getBoundingClientRect();
  if (box.top < panel.top + 38 || box.bottom > panel.bottom - 32) {
    smoothScrollElementTo(viewport, viewport.scrollTop + (box.top + box.bottom - panel.top - panel.bottom) / 2);
  }
}

export function replaceRichMatches(editor: Editor, matches: readonly MatchRange[], replacement: string, useRegex: boolean): void {
  if (editor.isDestroyed || !editor.isEditable || editor.view.composing || !matches.length) return;
  const tr = closeHistory(editor.state.tr);
  for (let i = matches.length - 1; i >= 0; i--) {
    const hit = matches[i];
    if (hit.end > tr.doc.content.size) return;
    const text = formatReplacement(hit, replacement, useRegex);
    if (text !== hit.text) tr.insertText(text, hit.start, hit.end);
  }
  if (tr.docChanged) {
    editor.view.dispatch(tr);
    editor.view.dispatch(closeHistory(editor.state.tr).setMeta('addToHistory', false));
  }
}
