import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { createLowlight } from 'lowlight';

type Lowlight = Pick<ReturnType<typeof createLowlight>, 'highlight' | 'listLanguages' | 'registered'>;
type HighlightSpan = { offset: number; length: number; className: string };
type SyntaxNode = { type: string; children?: readonly SyntaxNode[]; value?: string; properties?: { className?: unknown } };

function changedRanges(tr: Transaction): [number, number][] {
  const ranges: [number, number][] = [];
  tr.mapping.maps.forEach((map, index) => {
    const rest = tr.mapping.slice(index + 1);
    let mapped = false;
    function add(from: number, to: number) {
      // Include the seam after deletion, including joins across empty blocks.
      const start = rest.map(from, -1);
      const end = rest.map(to, 1);
      ranges.push([Math.max(0, start - 1), Math.min(tr.doc.content.size, end + 1)]);
    }
    map.forEach((_oldStart, _oldEnd, from, to) => { mapped = true; add(from, to); });
    if (!mapped) {
      const step = tr.steps[index] as { pos?: number; from?: number; to?: number };
      // AttrStep maps no positions. Marks also use empty maps, but can carry a range.
      if (typeof step.pos === 'number') add(step.pos, step.pos + 1);
      else if (typeof step.from === 'number' && typeof step.to === 'number') add(step.from, step.to);
    }
  });
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && last[1] >= range[0]) last[1] = Math.max(last[1], range[1]);
    else if (range[0] < range[1]) merged.push(range);
  }
  return merged;
}

export function createIncrementalHighlightPlugin({ name, lowlight, defaultLanguage }: {
  name: string; lowlight: Lowlight; defaultLanguage: string | null;
}): Plugin<DecorationSet> {
  const languages = new Set(lowlight.listLanguages());
  const cache = new WeakMap<PMNode, readonly HighlightSpan[]>();
  const key = new PluginKey<DecorationSet>('inkloomHighlight');

  function spansFor(node: PMNode): readonly HighlightSpan[] {
    const cached = cache.get(node);
    if (cached) return cached;
    const spans: HighlightSpan[] = [];
    const language = node.attrs.language || defaultLanguage;
    if (node.content.size && typeof language === 'string' && (languages.has(language) || lowlight.registered(language))) {
      let offset = 0;
      function collect(syntax: SyntaxNode, inherited: string) {
        const own = syntax.properties?.className;
        const className = Array.isArray(own) && own.length ? (inherited ? `${inherited} ${own.join(' ')}` : own.join(' ')) : inherited;
        if (syntax.children) for (const child of syntax.children) collect(child, className);
        else if (syntax.value !== undefined) {
          const length = syntax.value.length;
          if (className && length) spans.push({ offset, length, className });
          offset += length;
        }
      }
      collect(lowlight.highlight(language, node.textContent), '');
    }
    // Unknown fence labels stay in Markdown and render as plain text.
    cache.set(node, spans);
    return spans;
  }

  function decorate(node: PMNode, pos: number, result: Decoration[]) {
    const base = pos + 1;
    for (const span of spansFor(node)) {
      result.push(Decoration.inline(base + span.offset, base + span.offset + span.length, { class: span.className }));
    }
  }

  return new Plugin({
    key,
    state: {
      init(_, state) {
        const initial: Decoration[] = [];
        state.doc.descendants((node, pos) => {
          if (node.type.name !== name) return;
          decorate(node, pos, initial);
          return false;
        });
        return DecorationSet.create(state.doc, initial);
      },
      apply(tr, oldSet) {
        if (!tr.docChanged) return oldSet;
        const mapped = oldSet.map(tr.mapping, tr.doc);
        const remove = new Set<Decoration>();
        const add: Decoration[] = [];
        const visited = new Set<number>();
        for (const [from, to] of changedRanges(tr)) {
          tr.doc.nodesBetween(from, to, (node, pos) => {
            if (!node.isTextblock && node.type.name !== name) return;
            // For a former code block, remove all mapped spans inside the new prose block.
            // A node-type change may only touch its opening and closing tokens.
            if (!visited.has(pos)) {
              visited.add(pos);
              const first = pos + 1, last = pos + node.nodeSize - 1;
              for (const mark of mapped.find(first, last)) if (mark.from >= first && mark.to <= last) remove.add(mark);
              if (node.type.name === name) decorate(node, pos, add);
            }
            return false;
          });
        }
        return remove.size || add.length ? mapped.remove([...remove]).add(tr.doc, add) : mapped;
      },
    },
    props: { decorations: (state) => key.getState(state) },
  });
}
