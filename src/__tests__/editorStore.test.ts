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
  useEditorStore.setState(useEditorStore.getInitialState());
  useEditorStore.setState({ mode: 'rich', content: '# 原文', savedContent: '# 原文', dirty: false, busy: false, path: '预览草稿.md', notice: null });
});

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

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

  it('Markdown 与带宽度的 HTML 混用草稿地址时，阻止写入失效引用', async () => {
    flags.desktop = true;
    const content = `${draft}\n\n<img src="${reference}" alt="宽图" width="50%">`;
    useEditorStore.setState({ path: 'existing.md', mode: 'source', content, savedContent: '# 原文', dirty: true });
    const write = vi.spyOn(desktop, 'saveDocumentWithDrafts');
    const plain = vi.spyOn(desktop, 'saveDocument');
    await editor().save();
    expect(write).not.toHaveBeenCalled();
    expect(plain).not.toHaveBeenCalled();
    expect(editor()).toMatchObject({ path: 'existing.md', content, savedContent: '# 原文', dirty: true, busy: false,
      notice: expect.stringContaining('请改为普通 Markdown 图片语法') });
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


describe('另存和导出', () => {
  const original = '/notes/old.md';
  const target = '/notes/archive/new.md';
  const before = '![图](./pic.png)';
  const after = '![图](./assets/copied.png)';

  it('取消或失败保留原路径和修改，不刷新文件树', async () => {
    flags.desktop = true;
    useEditorStore.setState({ path: original, workspace: '/notes', mode: 'source', content: before, dirty: true });
    const picker = vi.spyOn(desktop, 'pickSavePath').mockResolvedValueOnce(null).mockResolvedValueOnce(target);
    const write = vi.spyOn(desktop, 'saveDocumentWithAssets').mockRejectedValueOnce(new Error('写入失败'));
    const tree = vi.spyOn(desktop, 'workspaceTree');
    await editor().saveAs();
    expect(write).not.toHaveBeenCalled();
    expect(editor()).toMatchObject({ path: original, dirty: true, busy: false, movingDocument: false });
    await editor().saveAs();
    expect(picker).toHaveBeenCalledWith('old.md');
    expect(editor()).toMatchObject({ path: original, content: before, dirty: true, notice: '写入失败' });
    expect(tree).not.toHaveBeenCalled();
  });

  it('另存成功后切换路径和刷新树，保留并发编辑并更新图片', async () => {
    flags.desktop = true;
    useEditorStore.setState({ path: original, workspace: '/notes', mode: 'source', content: before, dirty: true });
    vi.spyOn(desktop, 'pickSavePath').mockResolvedValue(target);
    const write = vi.spyOn(desktop, 'saveDocumentWithAssets').mockImplementation(async () => {
      editor().setContent(`并发写作\n\n${before}`);
      expect(editor().path).toBe(original);
      return { savedContent: after, promotedMap: { './pic.png': './assets/copied.png' } };
    });
    const tree = vi.spyOn(desktop, 'workspaceTree').mockResolvedValue([{ name: 'new.md', path: target, isDir: false, children: [] }]);
    await editor().saveAs();
    expect(write).toHaveBeenCalledWith(target, original, before, [], ['./pic.png'], 'assets', [{ start: 5, end: 14 }]);
    expect(tree).toHaveBeenCalledWith('/notes');
    expect(editor()).toMatchObject({ path: target, content: `并发写作\n\n${after}`, savedContent: after, dirty: true, notice: null,
      feedback: '已另存为 Markdown 文档。', tree: [{ path: target }] });
  });

  it('浏览器另存触发下载但不改变草稿路径或保存状态', async () => {
    vi.useFakeTimers();
    const tools = await import('../utils/documentExport');
    const download = vi.spyOn(tools, 'downloadTextFile').mockImplementation(() => {});
    useEditorStore.setState({ path: original, content: before, dirty: true, notice: '旧错误' });
    await editor().saveAs();
    expect(download).toHaveBeenCalledWith('old.md', before, 'text/markdown;charset=utf-8');
    expect(editor()).toMatchObject({ path: original, content: before, savedContent: '# 原文', dirty: true, notice: null, feedback: '已请求下载 Markdown 副本。' });
  });

  it('导出当前稿件，但不改变文档路径或已保存快照', async () => {
    flags.desktop = true;
    useEditorStore.setState({ path: original, content: '**文档**', dirty: true, notice: '旧错误' });
    const write = vi.spyOn(desktop, 'exportText').mockResolvedValue('/exports/old.txt');
    await editor().exportDocument('txt');
    expect(write).toHaveBeenCalledWith('文档', 'old.txt');
    expect(editor()).toMatchObject({ path: original, dirty: true, savedContent: '# 原文', notice: null, feedback: '已导出 · old.txt' });
  });
});

describe('工作区文件列表', () => {
  const workspace = '/notes';
  const file = { path: '/notes/new.md', name: 'new.md', isDir: false, children: [] };

  it('仅在首次保存到工作区时更新文件列表，晚到的旧扫描不能移除新文件', async () => {
    flags.desktop = true;
    useEditorStore.setState({ workspace, path: null, content: '新文档', dirty: true });
    let finish!: () => void;
    const tree = vi.spyOn(desktop, 'workspaceTree')
      .mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve([]); }))
      .mockResolvedValue([file]);
    vi.spyOn(desktop, 'pickSavePath').mockResolvedValue(file.path);
    vi.spyOn(desktop, 'saveDocument').mockResolvedValue();
    const pending = editor().refreshWorkspace();
    expect(editor()).toMatchObject({ refreshingWorkspace: true, busy: false });
    await editor().save();
    finish();
    await pending;
    expect(editor()).toMatchObject({ path: file.path, tree: [file], dirty: false, refreshingWorkspace: false });
    editor().setContent('后续修改');
    await editor().save(true);
    expect(tree).toHaveBeenCalledTimes(2);
  });

  it('刷新失败保留文件树，重试时即使磁盘文件已删除也不影响未保存的文稿', async () => {
    useEditorStore.setState({ workspace, tree: [file], path: file.path, dirty: true, feedback: '文档提示' });
    const tree = vi.spyOn(desktop, 'workspaceTree').mockRejectedValueOnce(new Error('目录不可读')).mockResolvedValueOnce([]);
    await editor().refreshWorkspace();
    expect(tree).toHaveBeenCalledWith(workspace);
    expect(editor()).toMatchObject({ tree: [file], refreshingWorkspace: false, workspaceError: expect.stringContaining('目录不可读'), notice: null });
    await editor().refreshWorkspace();
    expect(editor()).toMatchObject({ tree: [], workspaceError: null, path: file.path, content: '# 原文', dirty: true, feedback: '文档提示' });
  });

  it('切换工作区后忽略旧文件夹迟到的错误', async () => {
    useEditorStore.setState({ workspace, tree: [file] });
    let fail!: () => void;
    vi.spyOn(desktop, 'pickWorkspace').mockResolvedValue('/other');
    vi.spyOn(desktop, 'workspaceTree')
      .mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error('旧文件夹失效')); }))
      .mockResolvedValueOnce([]);
    const pending = editor().refreshWorkspace();
    await editor().openWorkspace();
    fail();
    await pending;
    expect(editor()).toMatchObject({ workspace: '/other', tree: [], refreshingWorkspace: false, workspaceError: null, notice: null });
  });
});

describe('工作区替换', () => {
  const workspace = '/notes';
  const path = '/notes/active.md';
  const result = { filesChanged: 1, replacements: 2, updatedPaths: [path], skippedConflicts: ['/notes/stale.md'], errors: [{ path: '/notes/locked.md', message: '写入失败' }] };

  it('当前工作区文件有未保存修改时拒绝直接修改磁盘', async () => {
    flags.desktop = true;
    useEditorStore.setState({ workspace, path, mode: 'source', dirty: true });
    const replace = vi.spyOn(desktop, 'replaceInWorkspace');
    expect(await editor().applyWorkspaceReplace(workspace, 'token', '替换')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(editor()).toMatchObject({ path, dirty: true, editingLocked: false, notice: expect.stringContaining('未保存') });
  });

  it('重新载入改动的当前文档，同时显示结果中的冲突和失败', async () => {
    flags.desktop = true;
    useEditorStore.setState({ workspace, path, mode: 'source', dirty: false });
    const replace = vi.spyOn(desktop, 'replaceInWorkspace').mockImplementation(async () => {
      expect(editor().editingLocked).toBe(true);
      return result;
    });
    const read = vi.spyOn(desktop, 'readDocument').mockResolvedValue({ path, content: '替换后' });
    expect(await editor().applyWorkspaceReplace(workspace, 'token', '替换')).toEqual(result);
    expect(replace).toHaveBeenCalledWith(workspace, 'token', '替换');
    expect(read).toHaveBeenCalledWith(path);
    expect(editor()).toMatchObject({ path, mode: 'source', content: '替换后', savedContent: '替换后', dirty: false, editingLocked: false,
      notice: null, feedback: expect.stringContaining('跳过冲突 1 个，失败 1 个') });
  });
});
