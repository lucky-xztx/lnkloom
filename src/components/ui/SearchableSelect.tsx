import { Check, ChevronDown, Search } from 'lucide-react';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { scoreMatch } from '../../utils/fuzzySearch';

export type SelectOption = {
  value: string;
  label: string;
  hint?: string;
  keywords?: readonly string[];
  swatch?: string;
  fontPreview?: string;
};

type Props = {
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  allowCustom?: boolean;
  canUseCustom?: (value: string) => boolean;
  customLabel?: (value: string) => string;
  placement?: 'bottom' | 'top';
  compact?: boolean;
  className?: string;
};

type Position = { left: number; top: number; width: number; maxHeight: number; above: boolean };
const edge = 8;
const gap = 5;
const labelForCustom = (text: string) => `使用自定义：${text}`;

export function SearchableSelect({ value, options, onChange, ariaLabel, searchable = true, searchPlaceholder = '输入名称或缩写…',
  allowCustom = false, canUseCustom, customLabel = labelForCustom, placement = 'bottom', compact, className }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const returnFocusOnClose = useRef(false);
  const pendingEnter = useRef<SelectOption | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<Position | null>(null);
  const current = options.find((option) => option.value === value);
  const dialog = open ? trigger.current?.closest('dialog') : null;
  const term = query.trim();

  const results = useMemo(() => {
    const filtered = term ? options.map((option) => ({
      option, score: scoreMatch(term, option.label, [option.value, ...(option.keywords ?? [])]),
    })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).map(({ option }) => option) : [...options];
    if (allowCustom && term && (!canUseCustom || canUseCustom(term)) && !options.some((option) =>
      scoreMatch(term, option.label, option.keywords) === 1000 || scoreMatch(term, option.value) === 1000 ||
      option.keywords?.some((keyword) => scoreMatch(term, keyword) === 1000))) {
      filtered.push({ value: term, label: customLabel(term) });
    }
    return filtered;
  }, [allowCustom, canUseCustom, customLabel, options, term]);
  const focused = Math.max(0, Math.min(active, results.length - 1));
  const activeId = open && results.length ? `${listId}-${focused}` : undefined;

  const close = useCallback((returnFocus: boolean) => {
    returnFocusOnClose.current = returnFocus;
    pendingEnter.current = null;
    setOpen(false);
    setPosition(null);
  }, []);

  useLayoutEffect(() => {
    if (!open && returnFocusOnClose.current) {
      returnFocusOnClose.current = false;
      // Let the activating key event finish before focusing a native button.
      const frame = requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
  }, [open]);

  function show() {
    setQuery('');
    setActive(Math.max(0, options.findIndex((option) => option.value === value)));
    setOpen(true);
  }

  function choose(option: SelectOption) {
    close(true);
    if (option.value !== value) onChange(option.value);
  }

  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    function update() {
      const button = trigger.current;
      if (!button) return;
      const anchor = button.getBoundingClientRect();
      const bounds = dialog?.getBoundingClientRect();
      const leftEdge = Math.max(0, bounds?.left ?? 0) + edge;
      const rightEdge = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth) - edge;
      const topEdge = Math.max(0, bounds?.top ?? 0) + edge;
      const bottomEdge = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight) - edge;
      const roomAbove = anchor.top - topEdge - gap;
      const roomBelow = bottomEdge - anchor.bottom - gap;
      const above = placement === 'top' ? roomAbove >= 150 || roomAbove >= roomBelow : roomBelow < 150 && roomAbove > roomBelow;
      const width = Math.min(Math.max(anchor.width, 214), Math.max(0, rightEdge - leftEdge));
      const x = Math.max(leftEdge, Math.min(anchor.left, rightEdge - width));
      const y = above ? anchor.top - gap : anchor.bottom + gap;
      setPosition({
        left: x - (bounds && dialog ? bounds.left + dialog.clientLeft - dialog.scrollLeft : 0),
        top: y - (bounds && dialog ? bounds.top + dialog.clientTop - dialog.scrollTop : 0),
        width,
        maxHeight: Math.min(310, Math.max(0, above ? roomAbove : roomBelow)),
        above,
      });
    }
    function schedule(event: Event) {
      if (event.target instanceof Node && popup.current?.contains(event.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }
    function dismiss(event: PointerEvent) {
      if (!(event.target instanceof Node) || trigger.current?.contains(event.target) || popup.current?.contains(event.target)) return;
      close(false);
    }
    update();
    (searchable ? input.current : list.current)?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [close, dialog, open, placement, searchable]);

  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const option = list.current.children[focused] as HTMLElement | undefined;
    if (!option) return;
    const parent = list.current;
    const height = parent.clientHeight;
    if (option.offsetTop < parent.scrollTop) parent.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > parent.scrollTop + height) {
      parent.scrollTop = option.offsetTop + option.offsetHeight - height;
    }
  }, [focused, open, position?.maxHeight, results]);

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab') { close(true); return; }
    if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length) setActive((focused + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) pendingEnter.current = results[focused] ?? null;
    }
  }

  function handleKeyUp(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Enter') return;
    event.stopPropagation();
    event.preventDefault();
    const chosen = pendingEnter.current;
    pendingEnter.current = null;
    if (chosen && !event.nativeEvent.isComposing) choose(chosen);
  }

  return <>
    <button ref={trigger} type="button" className={`searchable-trigger${compact ? ' searchable-compact' : ''}${className ? ` ${className}` : ''}`}
      aria-label={ariaLabel} title={current?.label ?? value} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      onClick={(event) => { event.stopPropagation(); if (open) close(true); else show(); }}
      onKeyDown={(event) => {
        if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); event.stopPropagation(); show(); }
      }}>
      {current?.swatch && <span className="searchable-swatch" style={{ backgroundColor: current.swatch }} aria-hidden="true" />}
      <span className="searchable-value">{current?.label ?? value}</span><ChevronDown size={12} aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={popup} className="searchable-popover" data-dialog={Boolean(dialog)} data-above={position?.above}
      style={position ? { left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight } : { opacity: 0 }}
      onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onKeyDown={handleKey} onKeyUp={handleKeyUp}>
      {searchable && <div className="searchable-search"><Search size={14} aria-hidden="true" />
        <input ref={input} value={query} onChange={(event) => { setQuery(event.currentTarget.value); setActive(0); }}
          placeholder={searchPlaceholder} role="combobox" aria-label={`搜索${ariaLabel}`} aria-autocomplete="list"
          aria-expanded="true" aria-controls={listId} aria-activedescendant={activeId} spellCheck={false} autoComplete="off" />
      </div>}
      <div id={listId} ref={list} role="listbox" className="searchable-list" aria-label={ariaLabel}
        tabIndex={searchable ? undefined : -1} aria-activedescendant={searchable ? undefined : activeId}>
        {results.map((option, i) => <div key={option.value} id={`${listId}-${i}`} className="searchable-option" data-active={i === focused}
          role="option" title={option.label} aria-selected={option.value === value} onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => setActive(i)} onClick={() => choose(option)}>
          {option.swatch && <span className="searchable-swatch" style={{ backgroundColor: option.swatch }} aria-hidden="true" />}
          <span className="searchable-value" style={option.fontPreview ? { fontFamily: option.fontPreview } : undefined}>{option.label}</span>
          {option.hint && <span className="searchable-hint">{option.hint}</span>}
          {option.value === value && <Check size={13} className="searchable-check" aria-hidden="true" />}
        </div>)}
      </div>
      {!results.length && <p className="searchable-empty" role="status">没有匹配项</p>}
    </div>, dialog ?? document.body)}
  </>;
}
