import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { normalizeQuery, prepareSearchItems, scorePreparedMatch } from '../../utils/fuzzySearch';
import { useRetained, useSurfaceMotion } from './useSurfaceMotion';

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
const rowHeight = 29;
const overscan = 6;
const labelForCustom = (text: string) => `使用自定义：${text}`;

export function SearchableSelect({ value, options, onChange, ariaLabel, searchable = true, searchPlaceholder = '输入名称或缩写…',
  allowCustom = false, canUseCustom, customLabel = labelForCustom, placement = 'bottom', compact, className }: Props) {
  const listId = `${useId()}-list`;
  const trigger = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [present, release] = useRetained(open || null);
  const [inputText, setInputText] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<Position | null>(null);
  const [scrollRow, setScrollRow] = useState(0);
  const current = options.find((option) => option.value === value);
  const currentLabel = current?.label ?? value;
  const dialog = present ? trigger.current?.closest('dialog') : null;
  const term = filtering ? inputText.trim() : '';

  // Don't index the closed language picker on every code block in the document.
  const index = useMemo(() => present ? prepareSearchItems(options) : [], [present, options]);
  const results = useMemo(() => {
    if (!present) return [];
    const query = normalizeQuery(term);
    const filtered = query ? index.map((item) => ({ option: item.option, score: scorePreparedMatch(query, item) }))
      .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).map(({ option }) => option) : [...options];
    if (allowCustom && term && (!canUseCustom || canUseCustom(term)) && !index.some((item) => item.label === query || item.aliases.includes(query))) {
      filtered.push({ value: term, label: customLabel(term) });
    }
    return filtered;
  }, [allowCustom, canUseCustom, customLabel, index, present, options, term]);
  const focused = Math.max(0, Math.min(active, results.length - 1));
  const activeId = open && results.length ? `${listId}-${focused}` : undefined;
  const virtual = results.length > 60;
  const visibleRows = Math.ceil((position?.maxHeight ?? 310) / rowHeight);
  const first = virtual ? Math.max(0, Math.min(scrollRow, results.length - 1) - overscan) : 0;
  const last = virtual ? Math.min(results.length, scrollRow + visibleRows + overscan + 1) : results.length;
  const rows = Array.from({ length: last - first }, (_, i) => first + i);
  // Keep the active descendant mounted even when the user wheels away from it.
  if (virtual && focused < first) rows.unshift(focused);
  else if (virtual && focused >= last) rows.push(focused);

  const close = useCallback(() => setOpen(false), []);
  useSurfaceMotion(popup, trigger, open, () => {
    release();
    setFiltering(false);
    setPosition(null);
    setScrollRow(0);
  }, !!position || !open);

  function show() {
    setInputText(currentLabel);
    setFiltering(false);
    setActive(Math.max(0, options.findIndex((option) => option.value === value)));
    setOpen(true);
    input.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!open || filtering || !searchable) return;
    // The pointer click can still place the caret before the next paint.
    input.current?.select();
    const frame = requestAnimationFrame(() => input.current?.select());
    return () => cancelAnimationFrame(frame);
  }, [filtering, open, searchable]);

  function choose(option: SelectOption) {
    close();
    if (option.value !== value) onChange(option.value);
  }

  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    function update() {
      const field = trigger.current;
      if (!field) return;
      const anchor = field.getBoundingClientRect();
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
      close();
    }
    update();
    document.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [close, dialog, open, placement]);

  useLayoutEffect(() => {
    const parent = list.current;
    if (!open || !parent || !results.length) return;
    const option = virtual ? null : parent.children[focused] as HTMLElement | undefined;
    const top = virtual ? focused * rowHeight : option?.offsetTop ?? 0;
    const bottom = top + (virtual ? rowHeight : option?.offsetHeight ?? 0);
    const height = parent.clientHeight || Math.max(rowHeight, (position?.maxHeight ?? 310) - 10);
    if (top < parent.scrollTop) parent.scrollTop = top;
    else if (bottom > parent.scrollTop + height) parent.scrollTop = bottom - height;
    if (virtual) setScrollRow(Math.floor(parent.scrollTop / rowHeight));
  }, [focused, open, position?.maxHeight, results, virtual]);

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && !open) return;
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab') { if (open) close(); return; }
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) show();
      else if (results.length) setActive((focused + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (open && !event.repeat && results[focused]) choose(results[focused]);
    }
  }

  const renderRow = (i: number) => {
    const option = results[i];
    return <div key={option.value} id={`${listId}-${i}`} className="searchable-option" data-active={i === focused}
      role="option" title={option.label} aria-selected={option.value === value}
      aria-setsize={virtual ? results.length : undefined} aria-posinset={virtual ? i + 1 : undefined}
      style={virtual ? { position: 'absolute', top: i * rowHeight, insetInline: 0, height: rowHeight } : undefined}
      onMouseDown={(event) => event.preventDefault()} onMouseMove={() => setActive(i)} onClick={() => choose(option)}>
      {option.swatch && <span className="searchable-swatch" style={{ backgroundColor: option.swatch }} aria-hidden="true" />}
      <span className="searchable-value" style={option.fontPreview ? { fontFamily: option.fontPreview } : undefined}>{option.label}</span>
      {option.hint && <span className="searchable-hint">{option.hint}</span>}
      {option.value === value && <Check size={13} className="searchable-check" aria-hidden="true" />}
    </div>;
  };

  return <>
    <div ref={trigger} className={`searchable-trigger${compact ? ' searchable-compact' : ''}${className ? ` ${className}` : ''}`}
      data-expanded={open} onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); if (!open) show(); }}>
      {current?.swatch && <span className="searchable-swatch" style={{ backgroundColor: current.swatch }} aria-hidden="true" />}
      <span className="searchable-input-wrap">
        <span aria-hidden="true" className="searchable-sizer">{currentLabel}</span>
        <input ref={input} className="searchable-input" role="combobox" aria-label={ariaLabel} title={currentLabel}
          value={open ? inputText : currentLabel} readOnly={!searchable} aria-autocomplete={searchable ? 'list' : 'none'}
          aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={activeId}
          size={1} autoComplete="off" spellCheck={false} placeholder={searchPlaceholder}
          onChange={(event) => {
            setInputText(event.currentTarget.value);
            setFiltering(true);
            setActive(0);
            setOpen(true);
          }}
          onFocus={(event) => { if (!open && searchable) event.currentTarget.select(); }}
          onKeyDown={handleKey}
          onBlur={(event) => { if (open && !popup.current?.contains(event.relatedTarget)) close(); }} />
      </span>
      <span className="searchable-chevron" aria-hidden="true" onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => { event.stopPropagation(); if (open) close(); else show(); }}><ChevronDown size={12} /></span>
    </div>
    {present && createPortal(<div inert={!open} ref={popup} className="searchable-popover" data-dialog={Boolean(dialog)} data-above={position?.above} data-positioned={Boolean(position)}
      style={position ? { left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight } : { opacity: 0 }}
      onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <div id={listId} ref={list} role="listbox" className="searchable-list" aria-label={ariaLabel}
        onScroll={virtual ? (event) => setScrollRow(Math.floor(event.currentTarget.scrollTop / rowHeight)) : undefined}>
        {virtual ? <div role="presentation" style={{ height: results.length * rowHeight, position: 'relative' }}>{rows.map(renderRow)}</div> : rows.map(renderRow)}
      </div>
      {!results.length && <p className="searchable-empty" role="status">没有匹配项</p>}
    </div>, dialog ?? document.body)}
  </>;
}
