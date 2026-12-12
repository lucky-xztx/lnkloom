import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { driveSpring } from '../../utils/spring';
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
export function useSpringTrack<T extends HTMLElement>(target: number, speed = 1.25) {
  const ref = useRef<T>(null);
  const state = useRef({ position: target, velocity: 0 });
  useLayoutEffect(() => {
    const track = ref.current;
    if (!track) return;
    const style = useSettingsStore.getState().settings.motionStyle;
    return driveSpring(state.current, target, position => {
      track.style.setProperty('--ink-position', String(position));
    }, { style, speed });
  }, [target, speed]);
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
    const reset = () => {
      el.style.removeProperty('transform');
      el.style.removeProperty('opacity');
      el.style.removeProperty('will-change');
      el.style.removeProperty('--ink-dim');
    };
    if (!box.width || !box.height) {
      spring.current = { position: Number(open), velocity: 0 };
      if (!open) exit.current();
      return;
    }
    el.style.willChange = 'transform, opacity';
    const stop = driveSpring(spring.current, Number(open), p => {
      const rest = 1 - p;
      if (travel) el.style.transform = `translate3d(${dx * rest}px, ${dy * rest}px, 0) scale(${1 - (1 - scale) * rest})`;
      el.style.opacity = String(Math.min(1, Math.max(0, p * (travel ? 2 : 1))));
      if (modal) el.style.setProperty('--ink-dim', String(Math.min(1, Math.max(0, p))));
    }, {
      style, closing: !open, speed: modal ? 1 : 1.42,
      done: () => { reset(); if (!open) exit.current(); },
    });
    return () => { stop?.(); reset(); };
  }, [surface, origin, open, ready]);
}
