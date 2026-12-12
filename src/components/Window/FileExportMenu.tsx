import { ChevronDown, FileOutput } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { isDesktop } from '../../bridge/tauri';
import { useEditorStore, type ExportFormat } from '../../stores/useEditorStore';
import { shortcut } from '../../utils/shortcut';
import { useRetained, useSurfaceMotion } from '../ui/useSurfaceMotion';

export function FileExportMenu({ disabled }: { disabled: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [present, release] = useRetained(open || null);
  const exportFormat = (format: ExportFormat) => void useEditorStore.getState().exportDocument(format);
  const items = [
    { title: '另存为 Markdown…', shortcut: shortcut('Shift', 'S'), run: () => void useEditorStore.getState().saveAs() },
    { title: '导出 HTML…', run: () => exportFormat('html') },
    { title: '导出 Word (.docx)…', run: () => exportFormat('docx'), disabled: !isDesktop },
    { title: '导出纯文本 (.txt)…', run: () => exportFormat('txt') },
    { title: '打印 / 另存为 PDF…', shortcut: shortcut('P'), run: () => exportFormat('pdf') },
  ];
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = button.current?.getBoundingClientRect();
    const menu = panel.current;
    if (!anchor || !menu) return;
    menu.style.left = `${Math.max(8, Math.min(anchor.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(anchor.bottom + 5, window.innerHeight - menu.offsetHeight - 8))}px`;
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !menu?.contains(event.target) && !button.current?.contains(event.target)) setOpen(false);
    }
    const resize = () => setOpen(false);
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', resize);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', resize); };
  }, [open]);
  useSurfaceMotion(panel, button, open, release);
  function close(restore: boolean) {
    setOpen(false);
    if (restore) button.current?.focus({ preventScroll: true });
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    if (event.key === 'Tab') { close(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const here = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (here + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
  return <>
    <button ref={button} className="icon-button file-export-button" aria-label="另存与导出" aria-haspopup="menu" aria-expanded={open} type="button"
      title="另存与导出" disabled={disabled} onClick={() => setOpen((value) => !value)}
      onKeyDown={(event) => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); } }}><FileOutput size={16} /><ChevronDown size={9} /></button>
    {present && createPortal(<div inert={!open} role="menu" aria-label="另存与导出选项" className="editor-context-menu file-export-menu" ref={panel} onKeyDown={keys}>
      {items.map((item) => <button key={item.title} type="button" role="menuitem" disabled={disabled || item.disabled}
        title={item.disabled ? 'Word 导出需要桌面版' : undefined} onClick={() => { close(true); item.run(); }}>
        <span>{item.title}</span><kbd>{item.shortcut}</kbd>
      </button>)}
    </div>, document.body)}
  </>;
}
