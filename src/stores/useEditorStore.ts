import { create } from 'zustand';
import { desktop, isDesktop, welcome } from '../bridge/tauri';
import type { FileNode } from '../types/document';
import type { EditorMode } from '../types/settings';
import { formatForSave } from '../utils/markdown';
import type { RichMetrics } from '../utils/docMetrics';
import { extractDraftImageTokens, replaceImageDestinations, richTextSupported } from '../utils/markdownCodec';
import { promoteCachedImagePreviews } from '../utils/imageCache';
import { useSettingsStore } from './useSettingsStore';

export const unsupportedNotice = '此文档含暂不支持的富文本语法，请在源码模式编辑。';

type SidebarTab = 'files' | 'outline';
interface EditorState {
  path: string | null;
  content: string;
  savedContent: string;
  dirty: boolean;
  mode: EditorMode;
  documentId: number;
  workspace: string | null;
  tree: FileNode[];
  sidebarTab: SidebarTab;
  richMetrics: RichMetrics | null;
  busy: boolean;
  notice: string | null;
  initialize: (settingsReady?: Promise<void>) => Promise<void>;
  setContent: (content: string) => void;
  registerRichSerializer: (serialize: (() => string) | null, replaceSources?: (mapping: Record<string, string>) => void) => void;
  flushRichContent: () => string;
  markDirty: () => void;
  setRichMetrics: (metrics: RichMetrics) => void;
  showNotice: (notice: string) => void;
  setMode: (mode: EditorMode) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  clearNotice: () => void;
  newDocument: () => void;
  openDocument: (path?: string) => Promise<void>;
  openWorkspace: () => Promise<void>;
  save: (auto?: boolean) => Promise<void>;
}

function replacement(path: string | null, content: string, documentId: number) {
  const preferred = useSettingsStore.getState().settings.defaultMode;
  const fallback = preferred === 'rich' && !richTextSupported(content);
  return { path, content, savedContent: content, dirty: false, mode: fallback ? 'source' as const : preferred,
    documentId: documentId + 1, richMetrics: null, notice: fallback ? unsupportedNotice : null };
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const canReplace = (dirty: boolean) => !dirty || window.confirm('当前文档还有未保存的更改，确定放弃吗？');

let richContentGetter: (() => string) | null = null;
let pendingRichContent = false;
let replaceRichSources: ((mapping: Record<string, string>) => void) | undefined;

export const useEditorStore = create<EditorState>((set, get) => ({
  path: null, content: welcome, savedContent: welcome, dirty: false, mode: 'rich', documentId: 0,
  workspace: null, tree: [], sidebarTab: 'files', richMetrics: null, busy: false, notice: null,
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
  registerRichSerializer(serialize, replaceSources) {
    richContentGetter = serialize;
    replaceRichSources = replaceSources;
    if (!serialize) pendingRichContent = false;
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
  setMode(mode) {
    if (mode === get().mode) return;
    if (mode === 'source') get().flushRichContent();
    if (mode === 'rich' && !richTextSupported(get().content)) {
      set({ notice: unsupportedNotice });
      return;
    }
    set({ mode, richMetrics: null, notice: null });
  },
  setSidebarTab(sidebarTab) { set({ sidebarTab }); },
  clearNotice() { set({ notice: null }); },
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
  async openWorkspace() {
    if (get().busy) return;
    set({ busy: true });
    try {
      const workspace = await desktop.pickWorkspace();
      if (workspace) set({ workspace, tree: await desktop.workspaceTree(workspace), sidebarTab: 'files' });
    } catch (error) {
      set({ notice: message(error) });
    } finally {
      set({ busy: false });
    }
  },
  async save(auto = false) {
    const prior = get();
    // Auto-save waits for the debounced sync; manual save always flushes the current buffer.
    if (prior.busy || (auto && (!prior.path || !prior.dirty || pendingRichContent))) return;
    set({ busy: true });
    try {
      const path = prior.path ?? await desktop.pickSavePath();
      if (!path) return;
      const snapshot = get().flushRichContent();
      const { lineEnding, assetsFolderName } = useSettingsStore.getState().settings;
      const formatted = formatForSave(snapshot, prior.savedContent, lineEnding);
      const draftTokens = isDesktop && snapshot.includes('inkloom-draft://') ? extractDraftImageTokens(snapshot) : [];
      let savedContent = formatted;
      let promotedMap: Record<string, string> | null = null;
      if (draftTokens.length) {
        const result = await desktop.saveDocumentWithDrafts(path, formatted, draftTokens, assetsFolderName);
        savedContent = result.savedContent;
        promotedMap = result.promotedMap;
      } else {
        await desktop.saveDocument(path, savedContent);
      }
      const current = get();
      const hasEdits = pendingRichContent || current.content !== snapshot;
      if (promotedMap) {
        promoteCachedImagePreviews(path, promotedMap);
        if (current.mode === 'rich') replaceRichSources?.(promotedMap);
      }
      const content = !hasEdits ? savedContent : promotedMap ? replaceImageDestinations(current.content, promotedMap) : current.content;
      set({ path, savedContent, content, dirty: hasEdits && (pendingRichContent || content !== savedContent), notice: null });
    } catch (error) {
      // Never clear the dirty flag or change paths on failure.
      set({ notice: message(error) });
    } finally {
      set({ busy: false });
    }
  },
}));
