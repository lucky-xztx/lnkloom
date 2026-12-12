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

export function driveSpring(
  state: SpringState, target: number, paint: (position: number) => void,
  { style, speed = 1, closing = false, done }: { style: MotionStyle; speed?: number; closing?: boolean; done?: () => void },
) {
  const limit = () => effectiveFrameRateLimit(normalizeFrameRateLimit(document.documentElement.dataset.motion));
  const finish = () => {
    state.position = target;
    state.velocity = 0;
    paint(target);
    done?.();
  };
  if (limit() === 'off' || (state.position === target && !state.velocity)) {
    finish();
    return;
  }
  const fluid = style === 'fluid';
  const frequency = speed * (style === 'subtle' ? 50 : closing ? 23 : fluid ? 19 : 24);
  const damping = style === 'subtle' ? .995 : closing ? .82 : fluid ? .72 : .86;
  let previous = performance.now();
  let frame: number;
  function tick(now: number) {
    const rate = limit();
    if (rate === 'off') return finish();
    const interval = rate === 'auto' ? 0 : 1000 / Number(rate);
    if (now > previous && now - previous + .35 >= interval) {
      // A slow first paint must not consume the entire opening motion.
      const elapsed = now - previous;
      const step = elapsed > 500 ? elapsed : Math.min(elapsed, Math.max(interval, 32));
      advanceSpring(state, target, step / 1000, frequency, damping);
      previous = now;
      if ((closing && state.position <= 0) ||
          (Math.abs(state.position - target) < .001 && Math.abs(state.velocity) < .025)) return finish();
      paint(state.position);
    }
    frame = requestAnimationFrame(tick);
  }
  paint(state.position);
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}
