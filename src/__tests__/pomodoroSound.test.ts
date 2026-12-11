// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { playPomodoroSound, preparePomodoroSound } from '../utils/pomodoroSound';

afterEach(() => vi.unstubAllGlobals());

it('静音或零音量不初始化音频；预备与试听复用同一上下文并按音量播放', async () => {
  const initialized = vi.fn();
  const resumed = vi.fn();
  const ramp = vi.fn();
  const oscillatorStarted = vi.fn();
  class AudioContextMock {
    state: AudioContextState = 'suspended';
    currentTime = 0;
    destination = {};
    constructor() { initialized(); }
    async resume() { this.state = 'running'; resumed(); }
    createOscillator() { return { frequency: { value: 0 }, connect: (node: unknown) => node, start: oscillatorStarted, stop: vi.fn() }; }
    createGain() { return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: ramp }, connect: vi.fn() }; }
  }
  vi.stubGlobal('AudioContext', AudioContextMock);
  preparePomodoroSound('none', 100);
  expect(await playPomodoroSound('bell', 0)).toBe(false);
  expect(initialized).not.toHaveBeenCalled();
  preparePomodoroSound('chime', 50);
  expect(await playPomodoroSound('chime', 50)).toBe(true);
  expect(initialized).toHaveBeenCalledOnce();
  expect(resumed).toHaveBeenCalledOnce();
  expect(oscillatorStarted).toHaveBeenCalledTimes(4);
  expect(ramp.mock.calls[0][0]).toBeCloseTo(.10);
  expect(await playPomodoroSound('wood', 25)).toBe(true);
  expect(oscillatorStarted).toHaveBeenCalledTimes(7);
  expect(ramp.mock.calls[8][0]).toBeCloseTo(.08);
});
