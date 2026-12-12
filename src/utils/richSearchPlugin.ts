import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Editor } from '@tiptap/react';
import { findTextMatches, formatReplacement, type MatchRange } from './searchMatch';
import { smoothScrollElementTo } from './motion';

type Highlight = { matches: readonly MatchRange[]; active: number };
const findKey = new PluginKey<DecorationSet>('inkloom-find');
export function createRichSearchPlugin(): Plugin<DecorationSet> {
  // Moving the selection adds just one decoration to the immutable base set.
  let base: { matches: Highlight['matches']; doc: PMNode; set: DecorationSet } | undefined;
  return new Plugin({
    key: findKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, previous) {
        const find = tr.getMeta(findKey) as Highlight | undefined;
        if (!find) return previous !== DecorationSet.empty && tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous;
        if (!find.matches.length) { base = undefined; return DecorationSet.empty; }
        const valid = (hit: MatchRange) => hit.end > hit.start && hit.end <= tr.doc.content.size;
        if (base?.matches !== find.matches || base.doc !== tr.doc) {
          const marks = find.matches.filter(valid).map(hit => Decoration.inline(hit.start, hit.end, { class: 'search-match' }));
          base = { matches: find.matches, doc: tr.doc, set: DecorationSet.create(tr.doc, marks) };
        }
        const hit = find.matches[find.active];
        return hit && valid(hit) ? base.set.add(tr.doc, [Decoration.inline(hit.start, hit.end, { class: 'search-match-active' })]) : base.set;
      },
    },
    props: { decorations: (state) => findKey.getState(state) },
  });
}

// The find bar owns the compiled expression. Keep only its latest complete
// snapshot; an edit produces a different ProseMirror document immediately.
const snapshots = new WeakMap<RegExp, { doc: PMNode; limit: number; matches: MatchRange[] }>();
export function richTextMatches(doc: PMNode, regex: RegExp, maxMatches = 5000): { matches: MatchRange[]; truncated: boolean } {
  const prior = snapshots.get(regex);
  if (prior?.doc === doc && prior.limit === maxMatches) return { matches: prior.matches, truncated: false };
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
  if (!truncated) snapshots.set(regex, { doc, limit: maxMatches, matches });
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
