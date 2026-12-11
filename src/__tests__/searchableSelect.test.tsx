import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchableSelect, type SelectOption } from '../components/ui/SearchableSelect';
import { scoreMatch } from '../utils/fuzzySearch';

const options: SelectOption[] = [
  { value: '', label: '纯文本' },
  { value: 'python', label: 'Python', keywords: ['py'] },
  { value: 'typescript', label: 'TypeScript', keywords: ['ts'] },
  { value: 'rust', label: 'Rust', keywords: ['rs'] },
  { value: 'dockerfile', label: 'Dockerfile', keywords: ['docker'] },
];

afterEach(cleanup);

function open() {
  const search = screen.getByRole<HTMLInputElement>('combobox', { name: '语言' });
  fireEvent.click(search);
  return search;
}

describe('选择器模糊搜索', () => {
  it('区分精确、前缀、别名、子序列和未命中，并兼容全角输入', () => {
    expect(scoreMatch('RUST', 'Rust')).toBeGreaterThan(scoreMatch('ru', 'Rust'));
    expect(scoreMatch('ｔｓ', 'TypeScript', ['ts'])).toBeGreaterThan(scoreMatch('ts', 'TypeScript'));
    expect(scoreMatch('dkf', 'Dockerfile')).toBeGreaterThan(0);
    expect(scoreMatch('微雅', '微软雅黑')).toBeGreaterThan(0);
    expect(scoreMatch('zzzz', 'Python')).toBe(0);
  });

  it.each([['py', 'Python'], ['ts', 'TypeScript'], ['rs', 'Rust'], ['dkf', 'Dockerfile']])('输入 %s 优先找到 %s', (query, label) => {
    render(<SearchableSelect value="" options={options} ariaLabel="语言" onChange={() => {}} />);
    const search = open();
    fireEvent.change(search, { target: { value: query } });
    const result = screen.getByRole('option', { name: label });
    expect(search.getAttribute('aria-activedescendant')).toBe(result.id);
  });

  it('单击就地全选，只展开列表，方向键加一次回车即确认', () => {
    const change = vi.fn();
    render(<SearchableSelect value="" options={options} ariaLabel="语言" onChange={change} />);
    const search = open();
    expect(document.activeElement).toBe(search);
    expect(search.selectionStart).toBe(0);
    expect(search.selectionEnd).toBe(search.value.length);
    expect(screen.getAllByRole('option')).toHaveLength(options.length);
    expect(screen.getAllByRole('combobox')).toEqual([search]);
    expect(within(screen.getByRole('listbox')).queryByRole('textbox')).toBeNull();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(change).toHaveBeenCalledWith('python');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it('Esc 或失焦后恢复原值，不提交搜索文字', () => {
    const change = vi.fn();
    render(<><SearchableSelect value="python" options={options} ariaLabel="语言" onChange={change} /><button>外部</button></>);
    const search = open();
    fireEvent.change(search, { target: { value: 'rs' } });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(search.value).toBe('Python');
    fireEvent.change(search, { target: { value: 'ts' } });
    expect(screen.getByRole('option', { name: 'TypeScript' })).toBeTruthy();
    act(() => { screen.getByRole('button', { name: '外部' }).focus(); });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(search.value).toBe('Python');
    expect(change).not.toHaveBeenCalled();
  });

  it('允许自定义的安全语言名，不在中文组词回车时误提交', () => {
    const change = vi.fn();
    render(<SearchableSelect value="" options={options} ariaLabel="语言" allowCustom canUseCustom={(text) => /^[-\w]+$/.test(text)} onChange={change} />);
    const search = open();
    fireEvent.change(search, { target: { value: '坏标签' } });
    expect(screen.queryByRole('option')).toBeNull();
    fireEvent.change(search, { target: { value: 'local-lang' } });
    expect(screen.getByRole('option', { name: '使用自定义：local-lang' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    expect(change).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(change).toHaveBeenCalledWith('local-lang');
  });

  it('把设置里的弹层挂在当前 dialog 内', () => {
    render(<dialog open aria-label="写作设置"><SearchableSelect value="" options={options} ariaLabel="语言" onChange={() => {}} /></dialog>);
    open();
    const dialog = screen.getByRole('dialog', { name: '写作设置' });
    expect(within(dialog).getByRole('listbox', { name: '语言' }).closest('dialog')).toBe(dialog);
  });
});
