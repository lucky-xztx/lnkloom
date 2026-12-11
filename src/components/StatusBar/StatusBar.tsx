import { Circle, Settings2 } from 'lucide-react';
import { useDeferredValue, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { countWords } from '../../utils/markdown';
import { SearchableSelect, type SelectOption } from '../ui/SearchableSelect';

export function StatusBar({ onSettings }: { onSettings: () => void }) {
  const { path, dirty, mode, setMode } = useEditorStore(useShallow(({ path, dirty, mode, setMode }) => ({ path, dirty, mode, setMode })));
  const { theme, themes, update } = useSettingsStore(useShallow(({ settings, themes, update }) => ({ theme: settings.theme, themes, update })));
  const richWords = useEditorStore((state) => state.mode === 'rich' ? state.richMetrics?.wordCount : undefined);
  const content = useDeferredValue(useEditorStore((state) => state.mode === 'rich' && state.richMetrics ? '' : state.content));
  const words = useMemo(() => richWords ?? countWords(content), [richWords, content]);
  const themeOptions = useMemo(() => {
    const options: SelectOption[] = themes.map((item) => ({ value: item.id, label: item.name, swatch: item.previewAccent }));
    if (!options.some((option) => option.value === theme)) options.unshift({ value: theme, label: '主题不可用' });
    return options;
  }, [theme, themes]);
  return <footer className="status-bar">
    <span className="status-file" title={path ?? '未命名文档'}>
      <Circle size={8} fill={dirty ? 'currentColor' : 'none'} className={dirty ? 'dirty-dot' : ''} />
      <span>{path ?? '未命名文档'}</span>
      {dirty && <span className="sr-only">未保存</span>}
    </span>
    <div className="status-actions">
      <span className="status-word-count">{words} 字词</span>
      <button className="subtle-button" onClick={() => setMode(mode === 'rich' ? 'source' : 'rich')}>{mode === 'rich' ? '所见即所得' : '源码'}</button>
      <SearchableSelect compact placement="top" className="status-theme" ariaLabel="快速切换主题" value={theme}
        options={themeOptions} searchPlaceholder="搜索主题…" onChange={(theme) => void update({ theme })} />
      <button className="icon-button" title="设置" aria-label="打开设置" onClick={onSettings}><Settings2 size={15} /></button>
    </div>
  </footer>;
}
