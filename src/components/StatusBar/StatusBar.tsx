import { Circle, Settings2, X } from 'lucide-react';
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { countWords } from '../../utils/markdown';
import { computeDocumentStats, estimateReadingMinutes, type DocumentStats } from '../../utils/docMetrics';
import { SearchableSelect, type SelectOption } from '../ui/SearchableSelect';
import { useRetained, useSurfaceMotion } from '../ui/useSurfaceMotion';

export function StatusBar({ onSettings }: { onSettings: (button: HTMLButtonElement) => void }) {
  const { path, dirty, mode, setMode } = useEditorStore(useShallow(({ path, dirty, mode, setMode }) => ({ path, dirty, mode, setMode })));
  const { theme, themes, update } = useSettingsStore(useShallow(({ settings, themes, update }) => ({ theme: settings.theme, themes, update })));
  const richWords = useEditorStore((state) => state.mode === 'rich' ? state.richMetrics?.wordCount : undefined);
  const content = useDeferredValue(useEditorStore((state) => state.mode === 'rich' && state.richMetrics ? '' : state.content));
  const words = useMemo(() => richWords ?? countWords(content), [richWords, content]);
  const minutes = estimateReadingMinutes(words);
  const [currentStats, setStats] = useState<DocumentStats | null>(null);
  const [stats, release] = useRetained(currentStats);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLElement>(null);
  const opened = Boolean(currentStats);
  function close(restore: boolean) {
    setStats(null);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!opened) return;
    const panel = popover.current;
    const anchor = trigger.current;
    if (!panel || !anchor) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - panel.offsetWidth - 8))}px`;
      panel.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
    };
    position();
    panel.querySelector('button')?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !anchor.contains(event.target)) close(false);
    };
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', dismiss, true);
    return () => {
      window.removeEventListener('resize', position);
      document.removeEventListener('pointerdown', dismiss, true);
    };
  }, [opened]);
  useSurfaceMotion(popover, trigger, opened, release);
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
      <button type="button" ref={trigger} className="subtle-button status-word-count" aria-haspopup="dialog" aria-expanded={opened} title="查看文档统计"
        onClick={() => opened ? close(false) : setStats(computeDocumentStats(useEditorStore.getState().flushRichContent()))}>
        <span>{words} 字词</span>{minutes > 0 && <span className="status-reading-time"> · 约 {minutes} 分钟</span>}
      </button>
      <button className="subtle-button" onClick={() => setMode(mode === 'rich' ? 'source' : 'rich')}>{mode === 'rich' ? '所见即所得' : '源码'}</button>
      <SearchableSelect compact placement="top" className="status-theme" ariaLabel="快速切换主题" value={theme}
        options={themeOptions} searchPlaceholder="搜索主题…" onChange={(theme) => void update({ theme })} />
      <button className="icon-button" title="设置" aria-label="打开设置" onClick={event => onSettings(event.currentTarget)}><Settings2 size={15} /></button>
    </div>
    {stats && createPortal(<section inert={!opened} className="stats-popover" ref={popover} role="dialog" aria-label="文档统计"
      onKeyDown={(event) => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(true); } }}>
      <header><strong>文档统计</strong><button type="button" className="icon-button" aria-label="关闭文档统计" onClick={() => close(true)}><X size={14} /></button></header>
      <dl>{[
        ['字词', stats.words], ['字符', stats.chars], ['字符（不含空白）', stats.charsNoSpaces], ['行数', stats.lines],
        ['段落', stats.paragraphs], ['标题', stats.headings], ['代码块', stats.codeBlocks], ['预计阅读', stats.readingMinutes ? `约 ${stats.readingMinutes} 分钟` : '—'],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </section>, document.body)}
  </footer>;
}
