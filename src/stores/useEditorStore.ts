import { create } from 'zustand';
import { desktop, welcome } from '../bridge/tauri';
import type { FileNode } from '../types/document';
import type { EditorMode } from '../types/settings';
import { formatForSave } from '../utils/markdown';
import { richTextSupported } from '../utils/markdownCodec';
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
  busy: boolean;
  notice: string | null;
  initialize: () => Promise<void>;
  setContent: (content: string) => void;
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
    documentId: documentId + 1, notice: fallback ? unsupportedNotice : null };
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const canReplace = (dirty: boolean) => !dirty || window.confirm('当前文档还有未保存的更改，确定放弃吗？');

export const useEditorStore = create<EditorState>((set, get) => ({
  path: null, content: welcome, savedContent: welcome, dirty: false, mode: 'rich', documentId: 0,
  workspace: null, tree: [], sidebarTab: 'files', busy: false, notice: null,
  async initialize() {
    const id = get().documentId;
    try {
      const draft = await desktop.initialDocument();
      if (get().documentId !== id || get().dirty) return;
      set(replacement(draft?.path ?? null, draft?.content ?? welcome, id));
    } catch (error) {
      set({ notice: message(error) });
    }
  },
  setContent(content) { set({ content, dirty: content !== get().savedContent }); },
  setMode(mode) {
    if (mode === 'rich' && !richTextSupported(get().content)) {
      set({ notice: unsupportedNotice });
      return;
    }
    set({ mode, notice: null });
  },
  setSidebarTab(sidebarTab) { set({ sidebarTab }); },
  clearNotice() { set({ notice: null }); },
  newDocument() {
    const { dirty, busy, documentId } = get();
    if (!busy && canReplace(dirty)) set(replacement(null, '', documentId));
  },
  async openDocument(path) {
    if (get().busy) return;
    set({ busy: true });
    try {
      const selected = path ?? await desktop.pickDocument();
      if (!selected || !canReplace(get().dirty)) return;
      const content = get().content;
      const payload = await desktop.readDocument(selected);
      if (get().content !== content && !canReplace(get().dirty)) return;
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
    if (prior.busy || (auto && (!prior.path || !prior.dirty))) return;
    set({ busy: true });
    try {
      const path = prior.path ?? await desktop.pickSavePath();
      if (!path) return;
      const snapshot = get().content;
      const savedContent = formatForSave(snapshot, prior.savedContent, useSettingsStore.getState().settings.lineEnding);
      await desktop.saveDocument(path, savedContent);
      if (get().content === snapshot) set({ path, savedContent, content: savedContent, dirty: false, notice: null });
      else set({ path, savedContent, dirty: get().content !== savedContent, notice: null });
    } catch (error) {
      // Never clear the dirty flag or change paths on failure.
      set({ notice: message(error) });
    } finally {
      set({ busy: false });
    }
  },
}));
