import { useCallback, useEffect, useRef, useState } from 'react';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { AppSettings } from '../../types/settings';
import { playPomodoroSound, preparePomodoroSound, sendPomodoroNotification } from '../../utils/pomodoroSound';

export const pomodoroPhases = [
  { id: 'focus', label: '专注', duration: 'pomodoroFocusMinutes' },
  { id: 'short', label: '短休息', duration: 'pomodoroShortBreakMinutes' },
  { id: 'long', label: '长休息', duration: 'pomodoroLongBreakMinutes' },
] as const;
export type Phase = typeof pomodoroPhases[number]['id'];
type Session = { phase: Phase } & (
  { status: 'idle' } | { status: 'paused'; remaining: number } | { status: 'running'; deadline: number }
);

const minutes = (settings: AppSettings, phase: Phase) => settings[pomodoroPhases.find(({ id }) => id === phase)!.duration];
const dateKey = (now: number): string => {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const countKey = (day: string) => `inkloom.pomodoro.completed.${day}`;
const settingsNow = () => useSettingsStore.getState().settings;
const toSeconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));

export function usePomodoro(visible: boolean) {
  const [session, setSession] = useState<Session>({ phase: 'focus', status: 'idle' });
  const current = useRef(session);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [completions, setCompletions] = useState(0);
  const [daily, setDaily] = useState({ day: '', count: 0 });
  const staged = useRef(new Map<string, number>());
  const cycle = useRef(0);
  const duration = useSettingsStore((state) => minutes(state.settings, session.phase));
  const running = session.status === 'running';

  const changeSession = useCallback((next: Session) => {
    current.current = next;
    setSession(next);
  }, []);

  const countFor = useCallback((day: string) => {
    let stored = 0;
    try {
      const value = Number(window.localStorage.getItem(countKey(day)));
      if (Number.isSafeInteger(value) && value >= 0) stored = value;
    } catch { /* Fall back to this window's count. */ }
    return Math.max(staged.current.get(day) ?? 0, stored);
  }, []);

  const refreshDaily = useCallback((now = Date.now()) => {
    const day = dateKey(now);
    const count = countFor(day);
    setDaily((previous) => previous.day === day && previous.count === count ? previous : { day, count });
  }, [countFor]);

  const complete = useCallback((finished: Extract<Session, { status: 'running' }>, now: number) => {
    if (current.current !== finished) return;
    const settings = settingsNow();
    const focus = finished.phase === 'focus';
    let nextPhase: Phase = 'focus';
    if (focus) {
      const day = dateKey(finished.deadline);
      const count = countFor(day) + 1;
      try { window.localStorage.setItem(countKey(day), String(count)); }
      catch { staged.current.set(day, count); }
      if (++cycle.current >= settings.pomodoroLongBreakInterval) {
        cycle.current = 0;
        nextPhase = 'long';
      } else nextPhase = 'short';
    }
    refreshDaily(now);
    const nextDuration = minutes(settings, nextPhase);
    if (focus ? settings.pomodoroAutoStartBreak : settings.pomodoroAutoStartFocus) {
      setSecondsLeft(nextDuration * 60);
      changeSession({ phase: nextPhase, status: 'running', deadline: now + nextDuration * 60_000 });
    } else changeSession({ phase: nextPhase, status: 'idle' });

    const message = settings.pomodoroCustomMessage.trim() || (focus
      ? `专注完成，${nextPhase === 'long' ? '休息久一点吧。' : '休息一下吧。'}`
      : '休息结束，准备下一段专注吧。');
    // Preserve document notices (they can be guarding autosave).
    useEditorStore.setState({ feedback: message });
    setCompletions((value) => value + 1);
    void playPomodoroSound(settings.pomodoroSound, settings.pomodoroVolume);
    if (settings.pomodoroNotify) sendPomodoroNotification(message);
  }, [changeSession, countFor, refreshDaily]);

  const tick = useCallback(() => {
    const active = current.current;
    if (active.status !== 'running') return;
    const now = Date.now();
    if (active.deadline <= now) complete(active, now);
    else setSecondsLeft(toSeconds(active.deadline - now));
  }, [complete]);

  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(tick, 250);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [running, tick]);

  useEffect(() => {
    if (!visible) return;
    const refresh = () => refreshDaily();
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refreshDaily, visible]);

  useEffect(() => {
    if (!visible || !daily.count) return;
    let timeout: number;
    const rollOver = () => {
      const date = new Date();
      refreshDaily(date.getTime());
      date.setHours(24, 0, 0, 0);
      timeout = window.setTimeout(rollOver, Math.max(1, date.getTime() - Date.now()));
    };
    rollOver();
    return () => window.clearTimeout(timeout);
  }, [daily.count, daily.day, refreshDaily, visible]);

  function toggle() {
    const state = current.current;
    const now = Date.now();
    refreshDaily(now);
    if (state.status === 'running') {
      if (state.deadline <= now) complete(state, now);
      else changeSession({ phase: state.phase, status: 'paused', remaining: state.deadline - now });
      return;
    }
    const settings = settingsNow();
    const remaining = state.status === 'paused' ? state.remaining : minutes(settings, state.phase) * 60_000;
    preparePomodoroSound(settings.pomodoroSound, settings.pomodoroVolume);
    setSecondsLeft(toSeconds(remaining));
    changeSession({ phase: state.phase, status: 'running', deadline: now + remaining });
  }

  function reset() {
    const state = current.current;
    if (state.status === 'running' && state.deadline <= Date.now()) complete(state, Date.now());
    else changeSession({ phase: state.phase, status: 'idle' });
  }

  function selectPhase(phase: Phase) {
    if (current.current.status === 'idle') changeSession({ phase, status: 'idle' });
  }

  function applyPreset(value: number) {
    if (current.current.status !== 'idle') return;
    void useSettingsStore.getState().update({ pomodoroFocusMinutes: value });
    selectPhase('focus');
  }

  const seconds = session.status === 'idle' ? duration * 60 : session.status === 'paused' ? toSeconds(session.remaining) : secondsLeft;
  return { phase: session.phase, status: session.status, seconds, completions, count: daily.count, toggle, reset, selectPhase, applyPreset };
}
