import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { desktop } from '../bridge/tauri';
import { useEditorStore } from '../stores/useEditorStore';

const flags = vi.hoisted(() => ({ desktop: false }));
vi.mock('../bridge/tauri', async (original) => ({
  ...(await original<typeof import('../bridge/tauri')>()),
  get isDesktop() { return flags.desktop; },
}));
const editor = useEditorStore.getState;

beforeEach(() => {
  flags.desktop = false;
  localStorage.clear();
  editor().registerRichSerializer(null);
  useEditorStore.setState({ mode: 'rich', content: '# 原文', savedContent: '# 原文', dirty: false, busy: false, path: '预览草稿.md', notice: null });
});

afterEach(() => vi.restoreAllMocks());

describe('富文本的延迟同步', () => {
  it('连续的输入只标记脏状态，不序列化或通知其他订阅者', () => {
    const serialize = vi.fn(() => '# 新内容');
    const listener = vi.fn();
    const unsubscribe = useEditorStore.subscribe(listener);
    try {
      editor().registerRichSerializer(serialize);
      editor().markDirty();
      editor().markDirty();
      expect(editor().dirty).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(serialize).not.toHaveBeenCalled();
      expect(editor().flushRichContent()).toBe('# 新内容');
      expect(editor().flushRichContent()).toBe('# 新内容');
      expect(serialize).toHaveBeenCalledTimes(1);
    } finally { unsubscribe(); }
  });

  it('停顿前切换到源码也显示最新文字', () => {
    editor().registerRichSerializer(() => '刚写的 H~2~O');
    editor().markDirty();
    editor().setMode('source');
    expect(editor()).toMatchObject({ mode: 'source', content: '刚写的 H~2~O', dirty: true });
  });

  it('手动保存先同步；自动保存不会抢占还在等待的输入', async () => {
    editor().registerRichSerializer(() => '保存时最新的文字');
    editor().markDirty();
    await editor().save(true);
    expect(localStorage.getItem('inkloom.preview.draft')).toBeNull();
    await editor().save();
    expect(localStorage.getItem('inkloom.preview.draft')).toBe('保存时最新的文字');
    expect(editor().dirty).toBe(false);
  });

  it('写入期间的后续输入保持未保存', async () => {
    let complete!: () => void;
    vi.spyOn(desktop, 'saveDocument').mockImplementation(() => new Promise<void>((resolve) => { complete = resolve; }));
    let rich = '第一次输入';
    editor().registerRichSerializer(() => rich);
    editor().markDirty();
    const saving = editor().save();
    rich = '保存期间又输入';
    editor().markDirty();
    complete();
    await saving;
    expect(editor().dirty).toBe(true);
    expect(editor().savedContent).toBe('第一次输入');
    expect(editor().flushRichContent()).toBe('保存期间又输入');
  });
});

describe('首次保存的草稿图片', () => {
  const reference = 'inkloom-draft://paste-123-0.png';
  const draft = `![图](${reference})`;
  const saved = '![图](./assets/copy.png)';
  const promoted = { savedContent: saved, promotedMap: { [reference]: './assets/copy.png' } };

  it('迁移失败不变更路径或草稿，再次保存成功后才更新引用', async () => {
    flags.desktop = true;
    useEditorStore.setState({ path: null, content: draft, savedContent: '', dirty: true });
    const replace = vi.fn();
    editor().registerRichSerializer(() => draft, replace);
    vi.spyOn(desktop, 'pickSavePath').mockResolvedValue('note.md');
    const onSave = vi.spyOn(desktop, 'saveDocumentWithDrafts').mockRejectedValueOnce(new Error('目录无法写入')).mockResolvedValueOnce(promoted);
    await editor().save();
    expect(editor()).toMatchObject({ path: null, content: draft, dirty: true, notice: '目录无法写入' });
    expect(replace).not.toHaveBeenCalled();
    await editor().save();
    expect(onSave).toHaveBeenLastCalledWith('note.md', draft, ['paste-123-0.png'], 'assets');
    expect(replace).toHaveBeenCalledOnce();
    expect(editor()).toMatchObject({ path: 'note.md', content: saved, savedContent: saved, dirty: false });
  });

  it('迁移期间改写的源码仍然保留且引用同步', async () => {
    flags.desktop = true;
    useEditorStore.setState({ path: 'note.md', mode: 'source', content: draft, savedContent: '', dirty: true });
    let complete!: (value: typeof promoted) => void;
    vi.spyOn(desktop, 'saveDocumentWithDrafts').mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const save = editor().save();
    editor().setContent(`新内容\n\n${draft}`);
    complete(promoted);
    await save;
    expect(editor()).toMatchObject({ content: `新内容\n\n${saved}`, savedContent: saved, dirty: true });
  });
});
