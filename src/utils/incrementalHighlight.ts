import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { createLowlight } from 'lowlight';

type Lowlight = Pick<ReturnType<typeof createLowlight>, 'highlight' | 'registered'>;
type HighlightSpan = { offset: number; length: number; className: string };
type SyntaxNode = { type: string; children?: readonly SyntaxNode[]; value?: string; properties?: { className?: unknown } };

export function createIncrementalHighlightPlugin({ name, lowlight, defaultLanguage }: {
  name: string; lowlight: Lowlight; defaultLanguage: string | null;
}): Plugin<DecorationSet> {
  const cache = new WeakMap<PMNode, readonly HighlightSpan[]>();
  const key = new PluginKey<DecorationSet>('inkloomHighlight');

  function spansFor(node: PMNode): readonly HighlightSpan[] {
    const cached = cache.get(node);
    if (cached) return cached;
    const language = node.attrs.language || defaultLanguage;
    if (!node.content.size || typeof language !== 'string' || !lowlight.registered(language)) return [];
    const spans: HighlightSpan[] = [];
    let offset = 0;
    function collect({ children, value, properties }: SyntaxNode, className = '') {
      const own = properties?.className;
      if (Array.isArray(own)) className = [className, ...own].join(' ').trim();
      if (value && className) spans.push({ offset, length: value.length, className });
      offset += value?.length ?? 0;
      children?.forEach(child => collect(child, className));
    }
    collect(lowlight.highlight(language, node.textContent));
    cache.set(node, spans);
    return spans;
  }

  function decorations(doc: PMNode, from = 0, to = doc.content.size) {
    const result: Decoration[] = [];
    doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return;
      if (node.type.name !== name) return false;
      for (const { offset, length, className } of spansFor(node)) {
        const start = pos + 1 + offset;
        result.push(Decoration.inline(start, start + length, { class: className }));
      }
      return false;
    });
    return result;
  }

  return new Plugin({
    key,
    state: {
      init: (_, { doc }) => DecorationSet.create(doc, decorations(doc)),
      apply(tr, oldSet) {
        if (!tr.docChanged) return oldSet;
        const { doc, steps: [step] } = tr;
        // Typing changes a single text block. For bulk or structural edits,
        // place cached spans once instead of mapping every step through every later step.
        if (tr.steps.length === 1 && step instanceof ReplaceStep) {
          const start = tr.before.resolve(step.from);
          if (start.parent.isTextblock && step.to <= start.end() && !step.slice.openStart && !step.slice.openEnd) {
            const mapped = oldSet.map(tr.mapping, doc);
            if (start.parent.type.name !== name) return mapped;
            const from = start.start(), to = start.end() + step.slice.size - (step.to - step.from);
            return mapped.remove(mapped.find(from, to)).add(doc, decorations(doc, from, to));
          }
        }
        return DecorationSet.create(doc, decorations(doc));
      },
    },
    props: { decorations: (state) => key.getState(state) },
  });
}
