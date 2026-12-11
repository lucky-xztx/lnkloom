import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { RangeSlider, SegmentedControl, ToggleSwitch } from '../components/ui/Controls';

afterEach(cleanup);

describe('设置控件', () => {
  it('开关具有可查找的标题、说明和选中状态', () => {
    function Setting() {
      const [checked, setChecked] = useState(false);
      return <ToggleSwitch title="显示行号" description="只改变显示。" checked={checked} onChange={setChecked} />;
    }
    render(<Setting />);
    const control = screen.getByRole('switch', { name: '显示行号', description: '只改变显示。' });
    expect(control.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(control);
    expect(control.getAttribute('aria-checked')).toBe('true');
  });

  it('滑块更新数值、可读单位与进度条', () => {
    function Setting() {
      const [value, setValue] = useState(16);
      return <RangeSlider title="字号" value={value} min={12} max={28} unit=" px" onChange={setValue} />;
    }
    render(<Setting />);
    const slider = screen.getByRole<HTMLInputElement>('slider', { name: '字号' });
    fireEvent.change(slider, { target: { value: '20' } });
    expect(slider.getAttribute('aria-valuetext')).toBe('20 px');
    expect(slider.style.getPropertyValue('--range-pct')).toBe('50%');
  });

  it('分段选项保持原生单选交互与可访问标题', () => {
    function Setting() {
      const [value, setValue] = useState<'rich' | 'source'>('rich');
      return <SegmentedControl title="编辑模式" value={value} items={[{ value: 'rich', label: '富文本' }, { value: 'source', label: '源码' }]} onChange={setValue} />;
    }
    render(<Setting />);
    expect(screen.getByRole('radiogroup', { name: '编辑模式' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '源码' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: '源码' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: '富文本' }).checked).toBe(false);
  });
});
