import { normalizeFrameRateLimit, type MotionStyle } from '../types/settings';
import { effectiveFrameRateLimit } from './motion';

export type SpringState = { position: number; velocity: number };

// Exact damped oscillator solution. Retargeting changes the equilibrium, not
// the current position or velocity, even on an uneven display cadence.
export function advanceSpring(state: SpringState, target: number, seconds: number, frequency: number, damping: number) {
  const offset = state.position - target;
  const decay = frequency * damping;
  const speed = frequency * Math.sqrt(1 - damping * damping);
  const envelope = Math.exp(-decay * seconds);
  const cos = Math.cos(speed * seconds);
  const sin = Math.sin(speed * seconds) / speed;
  state.position = target + envelope * (offset * cos + (state.velocity + decay * offset) * sin);
  state.velocity = envelope * (state.velocity * cos - (decay * state.velocity + frequency * frequency * offset) * sin);
}

export interface SpringLayer {
  element: HTMLElement;
  pseudoElement?: '::before' | '::backdrop';
  frame: (position: number) => Keyframe;
}

// Sample the solution once. Transform and opacity can then run on the
// compositor, even when the editor's main thread is busy.
export function animateSpring(
  state: SpringState, target: number, layers: SpringLayer[],
  { style, speed = 1, closing = false, done }: { style: MotionStyle; speed?: number; closing?: boolean; done?: () => void },
) {
  function settle() {
    state.position = target;
    state.velocity = 0;
    done?.();
  }
  if (!layers[0]?.element.animate || (state.position === target && !state.velocity)) return settle();
  const rate = effectiveFrameRateLimit(normalizeFrameRateLimit(document.documentElement.dataset.motion));
  if (rate === 'off') return settle();
  const fluid = style === 'fluid';
  const frequency = speed * (style === 'subtle' ? 50 : closing ? 23 : fluid ? 19 : 24);
  const damping = style === 'subtle' ? .995 : closing ? .82 : fluid ? .72 : .86;
  const step = 1 / (rate === 'auto' ? 120 : Number(rate));
  const sample = { ...state };
  const positions = [sample.position];
  while (positions.length * step < 1) {
    advanceSpring(sample, target, step, frequency, damping);
    if ((closing && sample.position <= 0) ||
        (Math.abs(sample.position - target) < .001 && Math.abs(sample.velocity) < .025)) break;
    positions.push(sample.position);
  }
  positions.push(target);
  const duration = (positions.length - 1) * step * 1000;
  const animations = layers.map(({ element, pseudoElement, frame }) => {
    const frames = positions.map(position => {
      const value = frame(position);
      if (rate !== 'auto') value.easing = 'steps(1, end)';
      return value;
    });
    return element.animate(frames, { duration, fill: 'both', pseudoElement });
  });
  const primary = animations[0];
  const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let active = true;
  function detach() {
    active = false;
    primary.onfinish = null;
    preference?.removeEventListener?.('change', finish);
    document.removeEventListener('inkloom:motion-off', finish);
  }
  function cancel() {
    for (const animation of animations) animation.cancel();
  }
  function finish() {
    if (!active) return;
    detach();
    // Keep an exiting surface invisible until React commits the unmount.
    if (closing && done) {
      for (const animation of animations) animation.finish();
    } else cancel();
    settle();
  }
  primary.onfinish = finish;
  preference?.addEventListener?.('change', finish);
  document.addEventListener('inkloom:motion-off', finish);
  return () => {
    if (!active) return cancel();
    // Sample the playback clock, not the wall clock: the first composite
    // may have been delayed. Keep the velocity when reversing direction.
    const elapsed = Number(primary.currentTime ?? 0) / 1000;
    if (elapsed >= duration / 1000) {
      state.position = target;
      state.velocity = 0;
    } else {
      advanceSpring(state, target, rate === 'auto' ? elapsed : Math.floor(elapsed / step) * step, frequency, damping);
    }
    detach();
    cancel();
  };
}
