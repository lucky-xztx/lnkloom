import { create } from 'zustand';
import { desktop, isDesktop, welcome, type WorkspaceReplaceResult } from '../bridge/tauri';
import type { FileNode } from '../types/document';
import type { EditorMode } from '../types/settings';
import { formatForSave } from '../utils/markdown';
import type { RichMetrics } from '../utils/docMetrics';
import { inspectDraftImages, replaceImageDestinations, richTextIssue } from '../utils/markdownCodec';
import { promoteCachedImagePreviews } from '../utils/imageCache';
import { useSettingsStore } from './useSettingsStore';

const sourceNotice = (issue: string) => `${issue}。已保留源码，修改后可切回富文本。`;

type SidebarTab = 'files' | 'outline' | 'search';
export type ExportFormat = 'html' | 'docx' | 'txt' | 'pdf';
export interface LayoutSnapshot { documentId: number; mode: EditorMode; path: string | null; content: string }
export const layoutStaleNotice = '文档或编辑模式已改变，请重新打开排版预览。';
interface EditorState {
  path: string | null;
  content: string;
  savedContent: string;
  dirty: boolean;
  mode: EditorMode;
  documentId: number;
  workspace: string | null;
  tree: FileNode[];
  refreshingWorkspace: boolean;
  workspaceError: string | null;
  sidebarTab: SidebarTab;
  richMetrics: RichMetrics | null;
  busy: boolean;
  editingLocked: boolean;
  movingDocument: boolean;
  notice: string | null;
  feedback: string | null;
  initialize: (settingsReady?: Promise<void>) => Promise<void>;
  setContent: (content: string) => void;
  registerRichSerializer: (serialize: (() => string) | null, replaceSources?: (mapping: Record<string, string>) => void, insert?: (markdown: string) => boolean, replace?: (markdown: string) => boolean) => void;
  canApplyLayout: (snapshot: LayoutSnapshot) => boolean;
  replaceDocumentContent: (snapshot: LayoutSnapshot, markdown: string) => void;
  insertMarkdown: (markdown: string) => boolean;
  flushRichContent: () => string;
  markDirty: () => void;
  setRichMetrics: (metrics: RichMetrics) => void;
  showNotice: (notice: string) => void;
  showFeedback: (feedback: string) => void;
  setMode: (mode: EditorMode) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  clearNotice: () => void;
  newDocument: () => void;
  openDocument: (path?: string) => Promise<void>;
  openWorkspace: (tab?: SidebarTab) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  save: (auto?: boolean, as?: boolean) => Promise<void>;
  saveAs: () => Promise<void>;
  exportDocument: (format: ExportFormat) => Promise<void>;
  applyWorkspaceReplace: (workspace: string, planToken: string, replacement: string) => Promise<WorkspaceReplaceResult | null>;
}

function replacement(path: string | null, content: string, documentId: number, preferred = useSettingsStore.getState().settings.defaultMode) {
  const issue = preferred === 'rich' ? richTextIssue(content) : null;
  return { path, content, savedContent: content, dirty: false, mode: issue ? 'source' as const : preferred,
    documentId: documentId + 1, richMetrics: null, feedback: null, notice: issue ? sourceNotice(issue) : null };
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const canReplace = (dirty: boolean) => !dirty || window.confirm('当前文档还有未保存的更改，确定放弃吗？');

function pathKey(path: string): string {
  const unix = path.replaceAll('\\', '/').replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '').replace(/\/$/, '');
  return /^Win/i.test(navigator.platform) ? unix.toLowerCase() : unix;
}
export const sameDocumentPath = (a: string | null, b: string) => a !== null && pathKey(a) === pathKey(b);
export const isWithinWorkspace = (path: string | null, workspace: string) => path !== null && pathKey(path).startsWith(`${pathKey(workspace)}/`);
const fileName = (path: string | null) => path?.split(/[/\\]/).at(-1) || '未命名.md';
const titleFor = (path: string | null) => fileName(path).replace(/\.(?:md|markdown)$/i, '') || '未命名';

async function printDocument(html: string, title: string) {
  document.querySelector('.print-sheet')?.remove();
  const sheet = document.createElement('section');
  sheet.className = 'print-sheet';
  sheet.setAttribute('aria-label', title);
  sheet.innerHTML = html; // Only the sanitized export renderer supplies the markup.
  document.body.append(sheet);
  function cleanup() { sheet.remove(); window.removeEventListener('afterprint', cleanup); }
  window.addEventListener('afterprint', cleanup, { once: true });
  try {
    // Mount the sheet before handing over to the browser/WebView print dialog.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    window.print();
  } catch (error) { cleanup(); throw error; }
}

let richContentGetter: (() => string) | null = null;
let pendingRichContent = false;
let replaceRichSources: ((mapping: Record<string, string>) => void) | undefined;
let insertRichMarkdown: ((markdown: string) => boolean) | undefined;
let replaceRichMarkdown: ((markdown: string) => boolean) | undefined;
let workspaceRevision = 0;

export const useEditorStore = create<EditorState>((set, get) => ({
  path: null, content: welcome, savedContent: welcome, dirty: false, mode: 'rich', documentId: 0,
  workspace: null, tree: [], refreshingWorkspace: false, workspaceError: null, sidebarTab: 'files',
  richMetrics: null, busy: false, editingLocked: false, movingDocument: false, notice: null, feedback: null,
  async initialize(settingsReady) {
    const id = get().documentId;
    try {
      const [draft] = await Promise.all([desktop.initialDocument(), settingsReady]);
      const current = get();
      if (current.documentId !== id || current.dirty || current.busy) return;
      const next = replacement(draft?.path ?? null, draft?.content ?? welcome, id);
      if (current.path === next.path && current.content === next.content && current.mode === next.mode) return;
      set(next);
    } catch (error) {
      set({ notice: message(error) });
    }
  },
  setContent(content) { set({ content, dirty: content !== get().savedContent }); },
  registerRichSerializer(serialize, replaceSources, insert, replace) {
    richContentGetter = serialize;
    replaceRichMarkdown = replace;
    replaceRichSources = replaceSources;
    insertRichMarkdown = insert;
    if (!serialize) pendingRichContent = false;
  },
  insertMarkdown(markdown) {
    const { editingLocked, mode, content } = get();
    if (editingLocked || !markdown.trim()) return false;
    if (mode === 'rich') return insertRichMarkdown?.(markdown) ?? false;
    const field = document.querySelector<HTMLTextAreaElement>('#inkloom-source');
    if (field?.readOnly || field?.dataset.composing === 'true') return false;
    const value = field?.value ?? content.replace(/\r\n?/g, '\n');
    // Keep the document BOM outside the insertion range, even after Select All.
    const floor = Number(value.startsWith('\uFEFF'));
    const from = Math.max(floor, field?.selectionStart ?? value.length);
    const to = Math.max(from, field?.selectionEnd ?? value.length);
    const preceding = value.slice(floor, from);
    const following = value.slice(to);
    const before = preceding ? '\n'.repeat(preceding.endsWith('\n\n') ? 0 : preceding.endsWith('\n') ? 1 : 2) : '';
    const after = following ? '\n'.repeat(following.startsWith('\n\n') ? 0 : following.startsWith('\n') ? 1 : 2) : '';
    const text = before + markdown.trim() + after;
    if (field) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(from, to);
      if (!document.execCommand?.('insertText', false, text)) field.setRangeText(text, from, to, 'end');
      get().setContent(field.value);
    } else get().setContent(value.slice(0, from) + text + following);
    return true;
  },
  canApplyLayout(snapshot) {
    const current = get();
    return current.documentId === snapshot.documentId && current.mode === snapshot.mode &&
      current.path === snapshot.path && !current.busy && !current.editingLocked &&
      current.flushRichContent() === snapshot.content;
  },
  replaceDocumentContent(snapshot, markdown) {
    if (!get().canApplyLayout(snapshot)) throw new Error(layoutStaleNotice);
    if (!markdown.trim() || markdown === snapshot.content) return;
    if (snapshot.mode === 'rich') {
      const issue = richTextIssue(markdown);
      if (issue) throw new Error(`排版方案${issue}。请调整方案或在源码模式重新排版。`);
      if (!replaceRichMarkdown?.(markdown)) throw new Error('编辑器暂时不能应用排版，请重试。');
      get().flushRichContent();
      return;
    }
    const field = document.querySelector<HTMLTextAreaElement>('#inkloom-source');
    if (!field || field.readOnly || field.dataset.composing === 'true') throw new Error('源码编辑器暂时不能应用排版。');
    const bom = Number(snapshot.content.startsWith('\uFEFF'));
    const next = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (field.value.slice(bom) === next) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(bom, field.value.length);
    // Do not fall back to a programmatic assignment that would discard undo.
    const expected = field.value.slice(0, bom) + next;
    document.execCommand?.('insertText', false, next);
    if (field.value !== expected) throw new Error('当前 WebView 未能保留源码撤销记录，未应用排版。');
    get().setContent(field.value);
  },
  markDirty() {
    pendingRichContent = true;
    if (!get().dirty) set({ dirty: true });
  },
  setRichMetrics(metrics) {
    const prior = get().richMetrics;
    const sameHeadings = prior && prior.headings.length === metrics.headings.length &&
      metrics.headings.every((heading, i) => heading === prior.headings[i]);
    if (!sameHeadings || prior.wordCount !== metrics.wordCount) {
      set({ richMetrics: sameHeadings ? { wordCount: metrics.wordCount, headings: prior.headings } : metrics });
    }
  },
  flushRichContent() {
    if (get().mode !== 'rich' || !pendingRichContent || !richContentGetter) return get().content;
    const content = richContentGetter();
    pendingRichContent = false;
    if (content !== get().content || get().dirty !== (content !== get().savedContent)) get().setContent(content);
    return content;
  },
  showNotice(notice) { set({ notice }); },
  showFeedback(feedback) { set({ notice: null, feedback }); },
  setMode(mode) {
    if (mode === get().mode || get().editingLocked) return;
    if (mode === 'source') get().flushRichContent();
    const issue = mode === 'rich' ? richTextIssue(get().content) : null;
    if (issue) {
      set({ notice: sourceNotice(issue) });
      return;
    }
    set({ mode, richMetrics: null, notice: null });
  },
  setSidebarTab(sidebarTab) { set({ sidebarTab }); },
  clearNotice() { set({ notice: null, feedback: null }); },
  newDocument() {
    if (get().busy) return;
    get().flushRichContent();
    const { dirty, documentId } = get();
    if (canReplace(dirty)) set(replacement(null, '', documentId));
  },
  async openDocument(path) {
    if (get().busy) return;
    set({ busy: true });
    try {
      const selected = path ?? await desktop.pickDocument();
      if (!selected) return;
      const content = get().flushRichContent();
      if (!canReplace(get().dirty)) return;
      const payload = await desktop.readDocument(selected);
      if (get().flushRichContent() !== content && !canReplace(get().dirty)) return;
      set(replacement(payload.path, payload.content, get().documentId));
    } catch (error) {
      set({ notice: message(error) });
    } finally {
      set({ busy: false });
    }
  },
  async openWorkspace(tab = 'files') {
    if (get().busy) return;
    set({ busy: true });
    try {
      const workspace = await desktop.pickWorkspace();
      if (workspace) {
        const tree = await desktop.workspaceTree(workspace);
        // Invalidate any in-flight scan, even if the same folder was reopened.
        workspaceRevision++;
        set({ workspace, tree, sidebarTab: tab, refreshingWorkspace: false, workspaceError: null });
      }
    } catch (error) {
      set({ notice: message(error) });
    } finally {
      set({ busy: false });
    }
  },
  async refreshWorkspace() {
    const { workspace } = get();
    if (!workspace) return;
    const revision = ++workspaceRevision;
    set({ refreshingWorkspace: true, workspaceError: null });
    try {
      const tree = await desktop.workspaceTree(workspace);
      if (revision === workspaceRevision && get().workspace === workspace) set({ tree });
    } catch (error) {
      if (revision === workspaceRevision && get().workspace === workspace) {
        set({ workspaceError: `刷新文件列表失败：${message(error)}` });
      }
    } finally {
      if (revision === workspaceRevision) set({ refreshingWorkspace: false });
    }
  },
  saveAs() { return get().save(false, true); },
  async save(auto = false, as = false) {
    const prior = get();
    // Auto-save waits for the debounced sync; manual save always flushes the current buffer.
    if (prior.busy || (auto && (!prior.path || !prior.dirty || pendingRichContent))) return;
    set({ busy: true, movingDocument: as });
    try {
      if (as && !isDesktop) {
        const { downloadTextFile } = await import('../utils/documentExport');
        downloadTextFile(fileName(prior.path), get().flushRichContent(), 'text/markdown;charset=utf-8');
        set({ notice: null, feedback: '已请求下载 Markdown 副本。' });
        return;
      }
      const path = as ? await desktop.pickSavePath(fileName(prior.path)) : prior.path ?? await desktop.pickSavePath();
      if (!path) return;
      const snapshot = get().flushRichContent();
      const { lineEnding, assetsFolderName } = useSettingsStore.getState().settings;
      const formatted = formatForSave(snapshot, prior.savedContent, lineEnding);
      const { tokens: draftTokens, nonInline } = isDesktop && /inkloom-draft:\/\//i.test(formatted)
        ? inspectDraftImages(formatted) : { tokens: [], nonInline: false };
      if (nonInline) {
        set({ notice: '检测到 HTML 或引用式写法的草稿图片，请改为普通 Markdown 图片语法后再保存。' });
        return;
      }
      let savedContent = formatted;
      let promotedMap: Record<string, string> | null = null;
      const imageTools = as && formatted.includes('![') ? await import('../utils/documentExport') : null;
      if (as || draftTokens.length) {
        const spans = imageTools?.extractInlineImageSpans(formatted) ?? [];
        const result = as
          ? await desktop.saveDocumentWithAssets(path, prior.path, formatted, draftTokens,
            imageTools?.localImageSources(spans) ?? [], assetsFolderName, spans.map(({ start, end }) => ({ start, end })))
          : await desktop.saveDocumentWithDrafts(path, formatted, draftTokens, assetsFolderName);
        savedContent = result.savedContent;
        if (Object.keys(result.promotedMap).length) promotedMap = result.promotedMap;
      } else {
        await desktop.saveDocument(path, savedContent);
      }
      const current = get();
      const hasEdits = pendingRichContent || current.content !== snapshot;
      if (promotedMap) {
        promoteCachedImagePreviews(path, promotedMap, prior.path);
        if (current.mode === 'rich') replaceRichSources?.(promotedMap);
      }
      const rewrite = imageTools?.rewriteImageDestinations ?? replaceImageDestinations;
      const content = !hasEdits ? savedContent : promotedMap ? rewrite(current.content, promotedMap) : current.content;
      set({ path, savedContent, content, dirty: hasEdits && (pendingRichContent || content !== savedContent), notice: null, feedback: as ? '已另存为 Markdown 文档。' : null });
      if ((as || !prior.path) && current.workspace && isWithinWorkspace(path, current.workspace)) {
        void get().refreshWorkspace();
      }
    } catch (error) {
      // Never clear the dirty flag or change paths on failure.
      set({ notice: message(error) });
    } finally {
      set({ busy: false, movingDocument: false });
    }
  },
  async exportDocument(format) {
    const before = get();
    if (before.busy) return;
    const snapshot = before.flushRichContent();
    const title = titleFor(before.path);
    set({ busy: true });
    try {
      const tools = await import('../utils/documentExport');
      const resolveImage = (src: string) => desktop.readLocalImage(before.path, src).catch(() => null);
      if (format === 'pdf') {
        await printDocument(await tools.buildPrintBody(snapshot, resolveImage), title);
        set({ notice: null, feedback: '已请求打印。可在系统对话框中选择另存为 PDF。' });
        return;
      }
      const filename = `${title}.${format}`;
      let output: string | null = null;
      if (format === 'docx') {
        output = await desktop.exportDocx(tools.markdownToExportDocument(snapshot, title), before.path, filename);
      } else {
        const content = format === 'html' ? await tools.markdownToStandaloneHtml(snapshot, title, resolveImage) : tools.markdownToPlainText(snapshot);
        if (isDesktop) output = format === 'html' ? await desktop.exportHtml(content, filename) : await desktop.exportText(content, filename);
        else { tools.downloadTextFile(filename, content, format === 'html' ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8'); output = filename; }
      }
      if (output) set({ notice: null, feedback: `已导出 · ${fileName(output)}` });
    } catch (error) { set({ notice: message(error) }); }
    finally { set({ busy: false }); }
  },
  async applyWorkspaceReplace(workspace, planToken, replaceWith) {
    if (get().busy || get().workspace !== workspace) return null;
    get().flushRichContent();
    const before = get();
    if (before.dirty && isWithinWorkspace(before.path, workspace)) {
      set({ notice: '当前文档有未保存的修改，请先保存，再重新预览工作区替换。' });
      return null;
    }
    set({ busy: true, editingLocked: true });
    try {
      const result = await desktop.replaceInWorkspace(workspace, planToken, replaceWith);
      const summary = `工作区：已替换 ${result.filesChanged} 个文件中的 ${result.replacements} 处，跳过冲突 ${result.skippedConflicts.length} 个，失败 ${result.errors.length} 个。`;
      let reloadNotice = '';
      if (before.path && result.updatedPaths.some((path) => sameDocumentPath(before.path, path))) {
        try {
          const payload = await desktop.readDocument(before.path);
          if (get().documentId === before.documentId && !get().dirty) {
            set(replacement(payload.path, payload.content, before.documentId, before.mode));
          } else reloadNotice = ' 当前文档仍有编辑，未覆盖缓冲。';
        } catch { reloadNotice = ' 当前文档重新读取失败，请手动重开。'; }
      }
      set({ notice: null, feedback: summary + reloadNotice });
      return result;
    } catch (error) { set({ notice: message(error) }); return null; }
    finally { set({ busy: false, editingLocked: false }); }
  },
}));
