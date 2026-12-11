import type { AppSettings } from '../types/settings';

export type PomodoroSound = AppSettings['pomodoroSound'];
export const pomodoroSoundOptions = [
  { value: 'chime', label: '风铃' }, { value: 'bell', label: '钟声' },
  { value: 'wood', label: '木鱼' }, { value: 'digital', label: '数字音' }, { value: 'none', label: '静音' },
] as const satisfies readonly { value: PomodoroSound; label: string }[];

type Note = readonly [frequency: number, at: number, duration: number, gain: number, shape: OscillatorType];
const tones: Record<Exclude<PomodoroSound, 'none'>, readonly Note[]> = {
  chime: [[784, 0, .46, .20, 'sine'], [1046.5, .11, .52, .15, 'sine'], [1318.5, .24, .68, .12, 'sine'], [2637, .24, .24, .04, 'sine']],
  bell: [[523.25, 0, .85, .26, 'sine'], [1046.5, 0, .56, .15, 'sine'], [1569.75, 0, .38, .06, 'sine']],
  wood: [[320, 0, .11, .32, 'triangle'], [671, 0, .045, .08, 'sine'], [286, .15, .14, .28, 'triangle']],
  digital: [[587.33, 0, .13, .13, 'square'], [880, .18, .19, .11, 'square']],
};

let context: AudioContext | undefined;
let active = new Set<OscillatorNode>();

async function getAudioContext(): Promise<AudioContext | undefined> {
  try {
    const Constructor = window.AudioContext;
    if (!Constructor) return;
    if (!context || context.state === 'closed') context = new Constructor();
    // Some WebViews leave resume pending without user activation. Never block the timer on it.
    if (context.state !== 'running') await context.resume();
    return context.state === 'running' ? context : undefined;
  } catch { return; }
}

/** Start from a gesture so the same context can play a later completion sound. */
export function preparePomodoroSound(sound: PomodoroSound, volume: number): void {
  if (sound !== 'none' && volume > 0) void getAudioContext();
}

export async function playPomodoroSound(sound: PomodoroSound, volume: number): Promise<boolean> {
  const gain = Math.max(0, Math.min(100, volume)) / 100;
  if (sound === 'none' || !gain || !tones[sound]) return false;
  try {
    const audio = await getAudioContext();
    if (!audio) return false;
    for (const oscillator of active) { try { oscillator.stop(); } catch { /* already stopped */ } }
    active = new Set();
    const start = audio.currentTime + .015;
    for (const [frequency, delay, duration, amplitude, shape] of tones[sound]) {
      const oscillator = audio.createOscillator();
      const envelope = audio.createGain();
      const time = start + delay;
      oscillator.type = shape;
      oscillator.frequency.value = frequency;
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(Math.max(.0001, amplitude * gain), time + .008);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
      oscillator.connect(envelope).connect(audio.destination);
      active.add(oscillator);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); active.delete(oscillator); };
      oscillator.start(time);
      oscillator.stop(time + duration + .01);
    }
    return true;
  } catch { return false; }
}

export type PomodoroNotificationPermission = NotificationPermission | 'unavailable';

export function getPomodoroNotificationPermission(): PomodoroNotificationPermission {
  try { return window.Notification?.permission ?? 'unavailable'; }
  catch { return 'unavailable'; }
}

/** Call only from the dedicated permission button, not when starting/completing a timer. */
export async function requestPomodoroNotificationPermission(): Promise<PomodoroNotificationPermission> {
  if (getPomodoroNotificationPermission() !== 'default') return getPomodoroNotificationPermission();
  try { return await window.Notification.requestPermission(); }
  catch { return getPomodoroNotificationPermission(); }
}

export function sendPomodoroNotification(message: string): void {
  if (getPomodoroNotificationPermission() !== 'granted') return;
  try { new window.Notification('Inkloom · 番茄钟', { body: message, tag: 'inkloom-pomodoro' }); }
  catch { /* In-app feedback remains available. */ }
}
