import { useEffect, useRef } from 'react';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { effectiveFrameRateLimit } from '../../utils/motion';

// Textareas have no DOM selection range. Keep preceding lines in their own
// block so the browser only needs to lay out the current paragraph as we type.
function textareaCaret(input: HTMLTextAreaElement, mirror: HTMLDivElement) {
  const { value, selectionEnd: end } = input;
  const start = value.lastIndexOf('\n', end - 1) + 1;
  const next = value.indexOf('\n', end);
  const style = getComputedStyle(input);
  for (const key of ['font', 'lineHeight', 'letterSpacing', 'tabSize', 'whiteSpace', 'overflowWrap', 'wordBreak', 'direction'] as const) {
    mirror.style[key] = style[key];
  }
  const left = parseFloat(style.paddingLeft);
  mirror.style.width = `${input.clientWidth - left - parseFloat(style.paddingRight)}px`;
  const prefix = mirror.firstElementChild!;
  const before = value.slice(0, start);
  if (prefix.textContent !== before) prefix.textContent = before;
  const line = mirror.lastElementChild!;
  line.textContent = value.slice(start, next < 0 ? undefined : next);
  if (!line.firstChild) return;
  const range = document.createRange();
  range.setStart(line.firstChild, end - start);
  range.collapse(true);
  const rect = range.getBoundingClientRect();
  const origin = mirror.getBoundingClientRect();
  const box = input.getBoundingClientRect();
  return {
    x: box.left + input.clientLeft + left + rect.left - origin.left - input.scrollLeft,
    y: box.top + input.clientTop + parseFloat(style.paddingTop) + rect.top - origin.top + rect.height / 2 - input.scrollTop,
  };
}

function richCaret(input: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.rangeCount || !input.contains(selection.anchorNode)) return;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  if (rect.height) return { x: rect.left, y: rect.top + rect.height / 2 };
}

// A sibling of the editor, never part of ProseMirror's document or undo stack.
export function TypingFeedback() {
  const effect = useSettingsStore(s => s.settings.typingEffect);
  const limit = useSettingsStore(s => s.settings.frameRateLimit);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const layer = ref.current;
    const host = layer?.parentElement;
    if (!layer || !host || effect === 'off' || limit === 'off') return;
    let frame = 0;
    let mirror: HTMLDivElement | undefined;
    const schedule = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLElement) || !input.matches('.tiptap, .source-editor, .typing-preview')) return;
      if (event instanceof InputEvent && (event.isComposing || !['insertText', 'insertFromComposition'].includes(event.inputType))) return;
      if (!(event instanceof InputEvent || event instanceof CompositionEvent) || !event.data?.trim()) return;
      if (effectiveFrameRateLimit(limit) === 'off') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== input || effectiveFrameRateLimit(limit) === 'off') return;
        let point;
        if (input instanceof HTMLTextAreaElement) {
          if (!mirror) {
            mirror = document.createElement('div');
            mirror.className = 'typing-mirror';
            mirror.setAttribute('aria-hidden', 'true');
            mirror.append(document.createElement('div'), document.createElement('div'));
            document.body.append(mirror);
          }
          point = textareaCaret(input, mirror);
        } else point = richCaret(input);
        if (!point) return;
        const box = host.getBoundingClientRect();
        const x = point.x - box.left - host.clientLeft;
        const y = point.y - box.top - host.clientTop;
        if (x < 0 || y < 0 || x > host.clientWidth || y > host.clientHeight) return;
        const mark = document.createElement('i');
        mark.style.left = `${x + host.scrollLeft}px`;
        mark.style.top = `${y + host.scrollTop}px`;
        if (layer.childElementCount >= 5) layer.firstElementChild?.remove();
        layer.append(mark);
      });
    };
    function clear() {
      cancelAnimationFrame(frame);
      layer?.replaceChildren();
    }
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    preference?.addEventListener('change', clear);
    host.addEventListener('input', schedule, true);
    host.addEventListener('compositionend', schedule, true);
    host.addEventListener('focusout', clear);
    return () => {
      clear();
      mirror?.remove();
      preference?.removeEventListener('change', clear);
      host.removeEventListener('input', schedule, true);
      host.removeEventListener('compositionend', schedule, true);
      host.removeEventListener('focusout', clear);
    };
  }, [effect, limit]);
  return effect === 'off' || limit === 'off' ? null :
    <div ref={ref} className="typing-feedback" data-effect={effect} aria-hidden="true"
      onAnimationEnd={event => (event.target as HTMLElement).remove()} />;
}
