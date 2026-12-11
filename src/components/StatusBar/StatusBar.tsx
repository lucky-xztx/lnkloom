import { Circle, Palette, Settings2 } from 'lucide-react';
import { useDeferredValue, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { countWords } from '../../utils/markdown';

export function StatusBar({ onSettings }: { onSettings: () => void }) {
  const { path, dirty, mode, setMode } = useEditorStore(useShallow(({ path, dirty, mode, setMode }) => ({ path, dirty, mode, setMode })));
  const { theme, themes, update } = useSettingsStore(useShallow(({ settings, themes, update }) => ({ theme: settings.theme, themes, update })));
  const content = useDeferredValue(useEditorStore((state) => state.content));
  const words = useMemo(() => countWords(content), [content]);
  return <footer className="status-bar">
    <span className="status-file" title={path ?? '未命名文档'}>
      <Circle size={8} fill={dirty ? 'currentColor' : 'none'} className={dirty ? 'dirty-dot' : ''} />
      <span>{path ?? '未命名文档'}</span>
      {dirty && <span className="sr-only">未保存</span>}
    </span>
    <div className="status-actions">
      <span className="status-word-count">{words} 字词</span>
      <button className="subtle-button" onClick={() => setMode(mode === 'rich' ? 'source' : 'rich')}>{mode === 'rich' ? '所见即所得' : '源码'}</button>
      <label className="status-theme"><Palette size={12} aria-hidden="true" />
        <select aria-label="快速切换主题" value={theme} onChange={(event) => void update({ theme: event.target.value })}>
          {!themes.some((preset) => preset.id === theme) && <option value={theme}>主题不可用</option>}
          {themes.map((theme) => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
        </select>
      </label>
      <button className="icon-button" title="设置" aria-label="打开设置" onClick={onSettings}><Settings2 size={15} /></button>
    </div>
  </footer>;
}
