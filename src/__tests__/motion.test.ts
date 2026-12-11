import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { animateWithFrameCap, measureDisplayRefreshRate } from '../utils/motion';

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

describe('应用动效帧步进', () => {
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
