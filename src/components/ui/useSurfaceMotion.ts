import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { animateSpring, type SpringLayer } from '../../utils/spring';
import { useSettingsStore } from '../../stores/useSettingsStore';

export type Origin = HTMLElement | DOMRect | null;
type Anchor = RefObject<Origin> | DOMRect | null;

// Closing immediately disables input; keep just the last visible content for the return trip.
export function useRetained<T>(value: T | null) {
  const [last, setLast] = useState(value);
  useLayoutEffect(() => { if (value !== null) setLast(value); }, [value]);
  return [value ?? last, () => setLast(null)] as const;
}

// Positions are in track units, so resizing doesn't change the destination.
export function useSpringTrack<T extends HTMLElement>(target: number, kind: 'tabs' | 'nav' | 'switch') {
  const ref = useRef<T>(null);
  const state = useRef({ position: target, velocity: 0 });
  useLayoutEffect(() => {
    const track = ref.current;
    if (!track) return;
    const style = useSettingsStore.getState().settings.motionStyle;
    track.style.setProperty('--ink-position', String(target));
    if (kind !== 'switch' && (style === 'subtle' || !track.matches('.sidebar-tabs, .motion-settings .segmented-control, .settings-body nav'))) {
      state.current = { position: target, velocity: 0 };
      return;
    }
    return animateSpring(state.current, target, [{
      element: track,
      pseudoElement: kind === 'switch' ? undefined : '::before',
      frame: p => ({
        transform: kind === 'switch' ? `translateX(${18 * p}px)` : kind === 'nav'
          ? `translateY(calc(${100 * p}% + ${4 * p}px))` : `translateX(calc(${100 * p}% + ${3 * p}px))`,
      }),
    }], { style, speed: kind === 'switch' ? 1.5 : 1.25 });
  }, [target, kind]);
  return ref;
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

export function useSidebarMotion(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const state = useRef({ position: Number(open), velocity: 0 });
  useLayoutEffect(() => {
    const shell = ref.current;
    const target = Number(open);
    if (!shell || (state.current.position === target && !state.current.velocity)) return;
    const layers: SpringLayer[] = [{
      element: shell,
      frame: p => ({ transform: `translateX(${(p - 1) * 100}%)`, opacity: clamp(p * 2) }),
    }];
    // Flex has already laid out the final widths. Move the pane's left edge
    // with the sidebar and counter-scale the text around its center.
    const pane = shell.nextElementSibling;
    if (pane instanceof HTMLElement && pane.offsetWidth) {
      const distance = shell.offsetWidth;
      const width = pane.offsetWidth;
      const offset = (p: number) => (p - target) * distance;
      const ratio = (p: number) => Math.max(.01, 1 - offset(p) / width);
      layers.push({ element: pane, frame: p => ({ transform: `translateX(${offset(p)}px) scaleX(${ratio(p)})` }) });
      const scroll = pane.querySelector<HTMLElement>('.editor-scroll');
      if (scroll) layers.push({ element: scroll, frame: p => ({ transform: `scaleX(${1 / ratio(p)})` }) });
    }
    const style = useSettingsStore.getState().settings.motionStyle;
    return animateSpring(state.current, target, layers, { style, speed: 1.1, closing: !open });
  }, [open]);
  return ref;
}

// Measure only at the ends of a transition. The same live element stays
// mounted until it reaches its origin, so a second click can reverse it.
export function useSurfaceMotion(
  surface: RefObject<HTMLElement | null>, origin: Anchor, open: boolean, onExited: () => void, ready = true,
) {
  const spring = useRef({ position: 0, velocity: 0 });
  const lastOrigin = useRef<DOMRect | null>(null);
  const exit = useRef(onExited);
  useLayoutEffect(() => { exit.current = onExited; });
  useLayoutEffect(() => {
    const el = surface.current;
    if (!el || !ready) return;
    const modal = el instanceof HTMLDialogElement;
    const from = origin && 'current' in origin ? origin.current : origin;
    // The user can hide the status bar while its settings dialog is open.
    if (from instanceof HTMLElement) {
      if (from.isConnected) lastOrigin.current = from.getBoundingClientRect();
    } else lastOrigin.current = from;
    const anchor = lastOrigin.current;
    const box = el.getBoundingClientRect();
    const style = useSettingsStore.getState().settings.motionStyle;
    const travel = style !== 'subtle' && anchor !== null;
    const dx = travel ? anchor.left + anchor.width / 2 - box.left - box.width / 2 : 0;
    const dy = travel ? anchor.top + anchor.height / 2 - box.top - box.height / 2 : 0;
    const scale = travel ? Math.min(.68, Math.max(.06, anchor.width / Math.max(1, box.width), anchor.height / Math.max(1, box.height))) : 1;
    if (!box.width || !box.height) {
      spring.current = { position: Number(open), velocity: 0 };
      if (!open) exit.current();
      return;
    }
    const layers: SpringLayer[] = [{
      element: el,
      frame: p => ({
        ...(travel && { transform: `translate3d(${dx * (1 - p)}px, ${dy * (1 - p)}px, 0) scale(${scale + (1 - scale) * p})` }),
        opacity: clamp(p * (travel ? 2 : 1)),
      }),
    }];
    if (modal) layers.push({ element: el, pseudoElement: '::backdrop', frame: p => ({ opacity: clamp(p) }) });
    return animateSpring(spring.current, Number(open), layers, {
      style, closing: !open, speed: modal ? 1 : 1.42,
      done: () => { if (!open) exit.current(); },
    });
  }, [surface, origin, open, ready]);
}
