import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { animateWithFrameCap, measureDisplayRefreshRate, watchScrollbars } from '../utils/motion';
import { advanceSpring, animateSpring } from '../utils/spring';

let scheduled = new Map<number, FrameRequestCallback>();
let id = 0;
let reduced = false;
function advance(ms: number) {
  const ready = [...scheduled.values()];
  scheduled.clear();
  for (const run of ready) run(ms);
}
beforeEach(() => {
  scheduled = new Map(); id = 0; reduced = false;
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { scheduled.set(++id, run); return id; });
  vi.stubGlobal('cancelAnimationFrame', (cancel: number) => scheduled.delete(cancel));
});
afterEach(() => vi.unstubAllGlobals());

describe('可打断的弹簧过渡', () => {
  it('不同刷新率在同一时刻位置、速度一致，细腻档有轻微回弹', () => {
    const sample = (hz: number) => {
      const state = { position: 0, velocity: 0 };
      for (let i = 0; i < hz / 4; i++) advanceSpring(state, 1, 1 / hz, 19, .72);
      return state;
    };
    const slow = sample(60);
    const fast = sample(144);
    expect(slow.position).toBeGreaterThan(1);
    expect(slow.position).toBeLessThan(1.05);
    expect(slow.position).toBeCloseTo(fast.position, 8);
    expect(slow.velocity).toBeCloseTo(fast.velocity, 8);
  });

  it('中途折返继承速度，旧回调不会卸载重新打开的面板', () => {
    const state = { position: 0, velocity: 0 };
    const exit = vi.fn();
    const element = document.createElement('div');
    const layers = [{ element, frame: (opacity: number) => ({ opacity }) }];
    const plays: { currentTime: number; cancel: () => void; onfinish: (() => void) | null; frames: Keyframe[] }[] = [];
    element.animate = vi.fn((frames: Keyframe[]) => {
      const play = { currentTime: 0, cancel: vi.fn(), onfinish: null, frames };
      plays.push(play);
      return play;
    }) as unknown as HTMLElement['animate'];
    const first = animateSpring(state, 1, layers, { style: 'fluid' });
    plays[0].currentTime = 72;
    first?.();
    const mid = { ...state };
    expect(mid.position).toBeGreaterThan(0);
    expect(mid.position).toBeLessThan(1);
    const close = animateSpring(state, 0, layers, { style: 'fluid', closing: true, done: exit });
    expect(plays[1].frames[0].opacity).toBe(mid.position);
    expect(plays[1].frames[1].opacity).toBeGreaterThan(mid.position);
    const staleFinish = plays[1].onfinish;
    plays[1].currentTime = 96;
    close?.();
    expect(state.position).toBeLessThan(mid.position);
    expect(plays[1].cancel).toHaveBeenCalledOnce();
    animateSpring(state, 1, layers, { style: 'fluid' });
    staleFinish?.();
    document.dispatchEvent(new Event('inkloom:motion-off'));
    expect(plays[2].cancel).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    expect(state).toEqual({ position: 1, velocity: 0 });
    expect(scheduled.size).toBe(0);
  });
});

describe('应用动效帧步进', () => {
  it('嵌套区域只显示自身的滚动条，重新滚动会打断淡出，卸载时清理', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const container = document.createElement('div');
    const child = document.createElement('textarea');
    container.append(child);
    document.body.append(container);
    const stop = watchScrollbars();
    try {
      child.dispatchEvent(new Event('scroll'));
      expect(child.hasAttribute('data-scrolling')).toBe(true);
      expect(container.hasAttribute('data-scrolling')).toBe(false);
      vi.advanceTimersByTime(550);
      advance(0); advance(100);
      container.dispatchEvent(new Event('scroll'));
      child.dispatchEvent(new Event('scroll'));
      advance(350);
      expect(child.hasAttribute('data-scrolling')).toBe(true);
      vi.advanceTimersByTime(550);
      advance(600); advance(900);
      expect(document.querySelector('[data-scrolling]')).toBeNull();
      child.dispatchEvent(new Event('scroll'));
    } finally {
      stop();
      container.remove();
      vi.useRealTimers();
    }
    expect(child.hasAttribute('data-scrolling')).toBe(false);
    expect(scheduled.size).toBe(0);
  });

  it.each([['auto', 12], ['60', 6], ['30', 3]] as const)('档位 %s 在 120 Hz 帧输入下限步进', (limit, expected) => {
    const onFrame = vi.fn(); const onComplete = vi.fn();
    animateWithFrameCap({ durationMs: 100, limit, onFrame, onComplete });
    for (let i = 0; i < 12; i++) advance(i * 1000 / 120);
    expect(onFrame).toHaveBeenCalledTimes(expected);
    advance(100);
    expect(onFrame).toHaveBeenLastCalledWith(1);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('关闭或系统减少动态效果时立即应用最终状态', () => {
    const onFrame = vi.fn();
    animateWithFrameCap({ durationMs: 180, limit: 'off', onFrame });
    reduced = true;
    animateWithFrameCap({ durationMs: 180, limit: 'auto', onFrame });
    expect(onFrame.mock.calls).toEqual([[1], [1]]);
    expect(scheduled.size).toBe(0);
  });

  it('估算观察到的帧回调速率，并支持停止采样', async () => {
    const result = measureDisplayRefreshRate();
    for (let i = 0; i <= 45; i++) advance(i * 1000 / 120);
    await expect(result).resolves.toBe(120);
    const controller = new AbortController();
    const measuring = measureDisplayRefreshRate(controller.signal);
    controller.abort();
    await expect(measuring).resolves.toBeNull();
    expect(scheduled.size).toBe(0);
  });
});
