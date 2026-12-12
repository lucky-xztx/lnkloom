import { normalizeFrameRateLimit, type FrameRateLimit } from '../types/settings';

export const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
export const effectiveFrameRateLimit = (limit: FrameRateLimit) => prefersReducedMotion() ? 'off' : limit;
export function applyMotionSettings(limit: FrameRateLimit) {
  document.documentElement.dataset.motion = limit;
  if (limit === 'off') document.dispatchEvent(new Event('inkloom:motion-off'));
  try { localStorage.setItem('inkloom.startup.motion', limit); } catch { /* startup hint only */ }
}

function currentLimit() { return normalizeFrameRateLimit(document.documentElement.dataset.motion); }

export function animateWithFrameCap({ durationMs, onFrame, onComplete, limit = currentLimit() }: {
  durationMs: number; onFrame: (easedProgress: number) => void; onComplete?: () => void; limit?: FrameRateLimit;
}): () => void {
  if (effectiveFrameRateLimit(limit) === 'off' || durationMs <= 0) {
    onFrame(1); onComplete?.(); return () => {};
  }
  const interval = limit === '60' ? 1000 / 60 : limit === '30' ? 1000 / 30 : 0;
  let start: number | undefined;
  let last = -Infinity;
  let frame: number;
  function tick(now: number) {
    start ??= now;
    const elapsed = now - start;
    if (prefersReducedMotion() || currentLimit() === 'off' || elapsed >= durationMs) {
      onFrame(1); onComplete?.(); return;
    }
    // Sub-millisecond timestamp rounding should not halve a matching display cadence.
    if (now - last + .35 >= interval) {
      onFrame(1 - (1 - elapsed / durationMs) ** 3);
      last = now;
    }
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

// Scroll doesn't bubble. Track the actual scroller so nested panes fade independently.
export function watchScrollbars() {
  const active = new Map<HTMLElement, { timer: number; stop?: () => void }>();
  function hide(element: HTMLElement) {
    element.removeAttribute('data-scrolling');
    element.style.removeProperty('--ink-scroll-opacity');
    active.delete(element);
  }
  function scroll(event: Event) {
    const element = event.target === document ? document.scrollingElement : event.target;
    if (!(element instanceof HTMLElement)) return;
    const state = active.get(element) ?? { timer: 0 };
    window.clearTimeout(state.timer);
    if (state.stop) {
      state.stop();
      state.stop = undefined;
      element.style.removeProperty('--ink-scroll-opacity');
    }
    if (!active.has(element)) {
      active.set(element, state);
      element.setAttribute('data-scrolling', '');
    }
    state.timer = window.setTimeout(() => {
      if (!element.isConnected || document.documentElement.dataset.motionStyle === 'subtle') return hide(element);
      state.stop = animateWithFrameCap({
        durationMs: 240,
        onFrame: p => element.style.setProperty('--ink-scroll-opacity', String(1 - p)),
        onComplete: () => hide(element),
      });
    }, 520);
  }
  document.addEventListener('scroll', scroll, { capture: true, passive: true });
  return () => {
    document.removeEventListener('scroll', scroll, true);
    for (const [element, state] of active) {
      window.clearTimeout(state.timer);
      state.stop?.();
      hide(element);
    }
  };
}

const pendingScrolls = new WeakMap<HTMLElement, () => void>();
export function smoothScrollElementTo(container: HTMLElement, targetTop: number, durationMs = 220): () => void {
  pendingScrolls.get(container)?.();
  const start = container.scrollTop;
  const end = Math.max(0, Math.min(targetTop, container.scrollHeight - container.clientHeight));
  if (start === end) return () => {};
  const limit = effectiveFrameRateLimit(currentLimit());
  if (limit === 'off') { container.scrollTop = end; return () => {}; }
  const stop = animateWithFrameCap({ durationMs, limit, onFrame: (p) => { container.scrollTop = start + (end - start) * p; }, onComplete: cleanup });
  function cleanup() {
    pendingScrolls.delete(container);
    container.removeEventListener('wheel', cancel);
    container.removeEventListener('touchstart', cancel);
  }
  function cancel() { stop(); cleanup(); }
  pendingScrolls.set(container, cancel);
  container.addEventListener('wheel', cancel, { passive: true });
  container.addEventListener('touchstart', cancel, { passive: true });
  return cancel;
}

export function measureDisplayRefreshRate(signal?: AbortSignal): Promise<number | null> {
  return new Promise((resolve) => {
    const samples: number[] = [];
    let previous: number | undefined;
    let frame = 0;
    let timer = 0;
    function finish(result: number | null) {
      cancelAnimationFrame(frame); window.clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve(result);
    }
    function abort() { finish(null); }
    function tick(now: number) {
      if (previous !== undefined && now - previous >= 2 && now - previous < 80) samples.push(now - previous);
      previous = now;
      if (samples.length < 45) { frame = requestAnimationFrame(tick); return; }
      samples.sort((a, b) => a - b);
      finish(Math.round(1000 / samples[Math.floor(samples.length / 2)]));
    }
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    timer = window.setTimeout(abort, 2400);
    frame = requestAnimationFrame(tick);
  });
}
