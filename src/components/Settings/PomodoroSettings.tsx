import { Volume2 } from 'lucide-react';
import { useId, useState } from 'react';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { getPomodoroNotificationPermission, playPomodoroSound, pomodoroSoundOptions, requestPomodoroNotificationPermission, type PomodoroSound } from '../../utils/pomodoroSound';
import { RangeSlider, ToggleSwitch } from '../ui/Controls';
import '../../styles/pomodoro.css';

const durationOptions = [
  { key: 'pomodoroFocusMinutes', title: '专注时长', min: 1, max: 180, unit: '分钟' },
  { key: 'pomodoroShortBreakMinutes', title: '短休息时长', min: 1, max: 60, unit: '分钟' },
  { key: 'pomodoroLongBreakMinutes', title: '长休息时长', min: 1, max: 90, unit: '分钟' },
  { key: 'pomodoroLongBreakInterval', title: '长休息间隔', min: 2, max: 10, unit: '次专注' },
] as const;

function NumberSetting({ title, min, max, unit, value, onChange }: {
  title: string; min: number; max: number; unit: string; value: number; onChange: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  return <label className="setting-row">
    <span className="control-caption"><span id={id}>{title}</span><small id={`${id}-help`}>{min}–{max} {unit}</small></span>
    <input className="pomodoro-number" aria-labelledby={id} aria-describedby={`${id}-help`} type="number" min={min} max={max} step={1} value={draft ?? value}
      onChange={(event) => {
        const { value: text, valueAsNumber: number } = event.currentTarget;
        if (Number.isInteger(number) && number >= min && number <= max) { setDraft(null); onChange(number); }
        else setDraft(text);
      }}
      onBlur={(event) => {
        const number = event.currentTarget.valueAsNumber;
        setDraft(null);
        if (Number.isFinite(number)) {
          const clamped = Math.min(max, Math.max(min, Math.round(number)));
          if (clamped !== value) onChange(clamped);
        }
      }}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />
  </label>;
}

export function PomodoroSettings() {
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const [permission, setPermission] = useState(getPomodoroNotificationPermission);
  const [requesting, setRequesting] = useState(false);
  const [previewMessage, setPreviewMessage] = useState('');
  const [messageDraft, setMessageDraft] = useState<string | null>(null);
  const title = useId();
  const sound = useId();
  const message = useId();
  const permissionMessage = permission === 'granted' ? '已授权系统通知。' : permission === 'denied' ? '系统通知未获授权，请检查浏览器或系统权限。'
    : permission === 'unavailable' ? '当前环境不支持系统通知，仍会在应用内提醒。' : '需手动授权，才会发送系统通知。';

  async function preview() {
    setPreviewMessage('');
    if (!await playPomodoroSound(settings.pomodoroSound, settings.pomodoroVolume)) setPreviewMessage('当前环境无法播放提示音。');
  }

  async function requestPermission() {
    setRequesting(true);
    setPermission(await requestPomodoroNotificationPermission());
    setRequesting(false);
  }

  return <section className="settings-group pomodoro-settings" aria-labelledby={title}>
    <div className="settings-group-header"><h4 id={title}>番茄钟</h4><p>在侧栏墨灵卡片上开始专注。修改时长不会影响正在计时或暂停的阶段。</p></div>
    <div className="settings-card">
      {durationOptions.map(({ key, ...option }) => <NumberSetting key={key} {...option} value={settings[key]} onChange={(value) => void update({ [key]: value })} />)}
      <ToggleSwitch title="自动开始休息" checked={settings.pomodoroAutoStartBreak} onChange={(value) => void update({ pomodoroAutoStartBreak: value })} />
      <ToggleSwitch title="自动开始专注" checked={settings.pomodoroAutoStartFocus} onChange={(value) => void update({ pomodoroAutoStartFocus: value })} />
      <div className="setting-row pomodoro-sound-row">
        <span className="control-caption"><label htmlFor={sound}>完成提示音</label>{previewMessage && <small role="status">{previewMessage}</small>}</span>
        <div className="pomodoro-sound-actions">
          <select id={sound} className="pomodoro-sound-select" value={settings.pomodoroSound} onChange={(event) => { setPreviewMessage(''); void update({ pomodoroSound: event.currentTarget.value as PomodoroSound }); }}>
            {pomodoroSoundOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
          <button type="button" className="subtle-button pomodoro-preview" disabled={settings.pomodoroSound === 'none' || settings.pomodoroVolume === 0} onClick={() => void preview()}><Volume2 aria-hidden="true" size={14} /> 试听</button>
        </div>
      </div>
      <RangeSlider title="提示音音量" value={settings.pomodoroVolume} min={0} max={100} unit="%" onChange={(value) => { setPreviewMessage(''); void update({ pomodoroVolume: value }); }} />
      <ToggleSwitch title="系统通知" description="不影响应用内提醒和完成提示音。" checked={settings.pomodoroNotify} onChange={(value) => void update({ pomodoroNotify: value })} />
      <div className="setting-row pomodoro-permission-row">
        <small role="status">{permissionMessage}</small>
        {permission === 'default' && <button type="button" className="subtle-button" disabled={requesting} onClick={() => void requestPermission()}>授权系统通知</button>}
      </div>
      <label className="setting-row pomodoro-message-row">
        <span className="control-caption"><span id={message}>自定义完成提示</span><small id={`${message}-help`}>最多 120 字；留空时按阶段使用默认提示。</small></span>
        <textarea className="pomodoro-message" aria-labelledby={message} aria-describedby={`${message}-help`} rows={2} value={messageDraft ?? settings.pomodoroCustomMessage}
          onChange={(event) => {
            const next = [...event.currentTarget.value].slice(0, 120).join('');
            setMessageDraft(next);
            if (next.trim() !== settings.pomodoroCustomMessage) void update({ pomodoroCustomMessage: next });
          }} onBlur={() => setMessageDraft(null)} />
      </label>
    </div>
  </section>;
}
