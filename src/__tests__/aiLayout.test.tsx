import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ai, type AiLayoutResult } from '../bridge/tauri';
import AiLayoutModal from '../components/Editor/AiLayoutModal';
import { MarkdownEditor } from '../components/Editor/MarkdownEditor';
import { useEditorStore, type LayoutSnapshot } from '../stores/useEditorStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { defaultSettings } from '../types/settings';

const environment = vi.hoisted(() => ({ desktop: false }));
vi.mock('../bridge/tauri', async (load) => {
  const actual = await load<typeof import('../bridge/tauri')>();
  return { ...actual, get isDesktop() { return environment.desktop; } };
});

const original = '#排版测试\n\n原有的正文。';
const formatted = '# 排版测试\n\n原有的正文。';
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function Harness({ editor = true }: { editor?: boolean }) {
  const [snapshot, setSnapshot] = useState<LayoutSnapshot | null>(() => {
    const { documentId, mode, path, content } = useEditorStore.getState();
    return { documentId, mode, path, content };
  });
  const close = () => setSnapshot(null);
  return <>{editor && <MarkdownEditor />}{snapshot && <AiLayoutModal snapshot={snapshot} onClose={close} onOpenAiSettings={close} />}</>;
}

beforeEach(() => {
  useEditorStore.getState().registerRichSerializer(null);
  useEditorStore.setState({ ...useEditorStore.getInitialState(), content: original, savedContent: original });
  useSettingsStore.setState({ settings: { ...defaultSettings } });
  environment.desktop = false;
  vi.stubGlobal('TextEncoder', TextEncoder);
  const dialog = HTMLDialogElement.prototype;
  if (!dialog.showModal) dialog.showModal = function () { this.setAttribute('open', ''); };
  if (!dialog.close) dialog.close = function () { this.removeAttribute('open'); };
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => ({ left: 0, top: 0, right: 0, bottom: 0 }) });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('AI 排版预览', () => {
  it('离线提供三种预览且不加载资源；取消后不改稿、不发送', () => {
    const source = `${original}\n\n![远程图](https://images.example/figure.png)\n\n[外链](https://example.com)`;
    useEditorStore.setState({ mode: 'source', content: source, savedContent: source });
    const remote = vi.spyOn(ai, 'format');
    render(<Harness editor={false} />);
    expect(screen.getByRole('dialog', { name: 'AI 排版' })).toBeTruthy();
    expect(remote).not.toHaveBeenCalled();
    expect(useEditorStore.getState().content).toBe(source);
    click('本地离线排版');
    const visual = screen.getByLabelText('排版效果');
    expect(visual.querySelector('h1')?.textContent).toBe('排版测试');
    expect(visual.querySelector('img, iframe, a[href]')).toBeNull();
    expect(visual.textContent).toContain('图片 · 远程图');
    click('改动对比');
    expect(screen.getByLabelText('改动详情').textContent).toContain('+1 / −1');
    click('Markdown 源码');
    expect(screen.getByLabelText('候选源码').textContent).toContain('# 排版测试');
    click('取消');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useEditorStore.getState()).toMatchObject({ content: source, dirty: false });
    expect(remote).not.toHaveBeenCalled();
  });

  it('富文本确认后更新缓冲区，一次撤销恢复原稿', () => {
    render(<Harness />);
    click('本地离线排版');
    click('确认覆盖原文');
    expect(screen.queryByRole('dialog')).toBeNull();
    const field = screen.getByRole('textbox', { name: 'Markdown 所见即所得编辑区' });
    expect(field.querySelector('h1')?.textContent).toBe('排版测试');
    expect(useEditorStore.getState().content.trim()).toBe(formatted);
    fireEvent.keyDown(field, { key: 'z', code: 'KeyZ', ctrlKey: true });
    let restored = '';
    act(() => { restored = useEditorStore.getState().flushRichContent(); });
    expect(field.querySelector('h1')).toBeNull();
    expect(restored).toContain('排版测试');
    expect(restored).not.toContain('# 排版测试');
  });

  it('源码覆盖在模态解除后执行单次原生编辑，并保留 BOM', () => {
    useEditorStore.setState({ mode: 'source', content: `\uFEFF${original}`, savedContent: `\uFEFF${original}` });
    const exec = vi.fn((_command: string, _ui: boolean, text: string) => {
      expect(document.querySelector('dialog[open]')).toBeNull();
      const field = document.activeElement as HTMLTextAreaElement;
      expect(field.id).toBe('inkloom-source');
      expect(field.selectionStart).toBe(1);
      field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
      return true;
    });
    const previous = Object.getOwnPropertyDescriptor(document, 'execCommand');
    Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
    try {
      render(<Harness />);
      click('本地离线排版');
      click('确认覆盖原文');
      expect(exec).toHaveBeenCalledExactlyOnceWith('insertText', false, formatted);
      expect(useEditorStore.getState().content).toBe(`\uFEFF${formatted}`);
    } finally {
      if (previous) Object.defineProperty(document, 'execCommand', previous); else Reflect.deleteProperty(document, 'execCommand');
    }
  });

  it('确认时拒绝过期结果，不覆盖后来编辑的内容', () => {
    useEditorStore.setState({ mode: 'source' });
    render(<Harness />);
    click('本地离线排版');
    act(() => useEditorStore.getState().setContent('另一段新内容'));
    click('确认覆盖原文');
    expect(screen.getByRole('alert').textContent).toContain('文档或编辑模式已改变');
    expect(useEditorStore.getState().content).toBe('另一段新内容');
  });

  it('只在显式生成时发送快照，取消后不使用迟到的 AI 结果', async () => {
    environment.desktop = true;
    useEditorStore.setState({ mode: 'source' });
    useSettingsStore.setState({ settings: { ...defaultSettings, aiProvider: 'claude', aiBaseUrl: 'https://api.example/v1', aiModel: 'layout', aiDefaultPreset: 'article', aiCustomPrompt: '保留文字' } });
    vi.spyOn(ai, 'keyStatus').mockResolvedValue({ configured: true, masked: '••••' });
    let finish!: (result: AiLayoutResult) => void;
    const remote = vi.spyOn(ai, 'format').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<Harness editor={false} />);
    expect(screen.getByText('https://api.example/v1')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'AI 智能排版' }) as HTMLButtonElement).disabled).toBe(false));
    expect(remote).not.toHaveBeenCalled();
    click('AI 智能排版');
    expect(remote).toHaveBeenCalledExactlyOnceWith({ provider: 'claude', baseUrl: 'https://api.example/v1', model: 'layout', preset: 'article', instruction: '保留文字', markdown: original });
    click('取消');
    await act(async () => { finish({ markdown: formatted, summary: ['变化'] }); });
    expect(screen.queryByText('变化')).toBeNull();
    expect(useEditorStore.getState().content).toBe(original);
  });
});
