import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useSurfaceMotion, type Origin } from '../ui/useSurfaceMotion';
import { ScanText, Sparkles, X } from 'lucide-react';
import { ai, isDesktop, type AiKeyStatus, type AiLayoutResult } from '../../bridge/tauri';
import { layoutStaleNotice, useEditorStore, type LayoutSnapshot } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { aiDefaults, aiPresets, type AiLayoutPreset } from '../../types/settings';
import { diagnoseLocalLayout, diffLocalLayout, formatLocalLayout } from '../../utils/localLayout';
import { markdownToHtml } from '../../utils/markdownCodec';
import { shortcut } from '../../utils/shortcut';
import '../../styles/ai-layout.css';

const tabs = { visual: '效果预览', diff: '改动对比', source: 'Markdown 源码' } as const;
type Tab = keyof typeof tabs;
const reasons = {
  'tech-note': '内容包含代码或技术术语，适合突出操作步骤与示例。',
  article: '适合用清晰的段落和标题层级组织正文。',
  'study-summary': '内容类似学习笔记，适合按主题组织要点。',
  'meeting-brief': '内容类似会议记录，适合突出结论和待办。',
};

export function layoutPreviewHtml(markdown: string): string {
  const template = document.createElement('template');
  // The codec projects raw HTML/embeds as inert nodes; strip resource URLs before mount.
  template.innerHTML = markdownToHtml(markdown);
  for (const node of template.content.querySelectorAll('img')) {
    const label = document.createElement('span');
    label.className = 'ai-preview-placeholder';
    label.textContent = `图片 · ${node.getAttribute('alt') || '预览中不加载'}`;
    node.replaceWith(label);
  }
  for (const node of template.content.querySelectorAll('a')) node.removeAttribute('href');
  for (const node of template.content.querySelectorAll('[data-type][data-raw], [data-type][data-tex]')) {
    if (node.hasChildNodes()) continue;
    const kind = node.getAttribute('data-type');
    node.classList.add('ai-preview-placeholder');
    node.textContent = node.getAttribute('data-tex') || (kind === 'embed-block' ? '嵌入内容 · 预览中不加载' : '扩展 Markdown · 请查看源码');
  }
  return template.innerHTML;
}

export default function AiLayoutModal({ snapshot, origin, onClose, onOpenAiSettings }: {
  snapshot: LayoutSnapshot; origin?: RefObject<Origin>; onClose: () => void; onOpenAiSettings: () => void;
}) {
  const settings = useSettingsStore((state) => state.settings);
  const { aiProvider: provider, aiBaseUrl: baseUrl, aiModel: model } = settings;
  const defaults = aiDefaults[provider];
  const [preset, setPreset] = useState<AiLayoutPreset>(settings.aiDefaultPreset);
  const [instruction, setInstruction] = useState(settings.aiCustomPrompt);
  const [key, setKey] = useState<AiKeyStatus>();
  const [waiting, setWaiting] = useState(false);
  const [candidate, setCandidate] = useState<AiLayoutResult>();
  const [tab, setTab] = useState<Tab>('visual');
  const [error, setError] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  const [exit, setExit] = useState<'settings' | 'editor' | null>(null);
  const output = useRef<HTMLElement>(null);
  const revision = useRef(0);
  const id = useId();
  const diagnosis = useMemo(() => diagnoseLocalLayout(snapshot.content), [snapshot.content]);
  const diff = useMemo(() => candidate && tab === 'diff' ? diffLocalLayout(snapshot.content, candidate.markdown) : null, [candidate, snapshot.content, tab]);
  const html = useMemo(() => candidate && tab === 'visual' ? layoutPreviewHtml(candidate.markdown) : '', [candidate, tab]);
  const valid = !!snapshot.content.trim();
  const withinLimit = useMemo(() => new TextEncoder().encode(snapshot.content).length <= 120 * 1024, [snapshot.content]);
  const stale = () => !useEditorStore.getState().canApplyLayout(snapshot);

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { revision.current += 1; dialog?.close(); };
  }, []);
  useSurfaceMotion(ref, origin ?? null, !exit, exit === 'settings' ? onOpenAiSettings : onClose);
  useLayoutEffect(() => {
    if (candidate) output.current?.scrollIntoView?.({ block: 'nearest' });
  }, [candidate]);
  useEffect(() => {
    if (!isDesktop) return;
    let live = true;
    void ai.keyStatus({ provider, baseUrl }).then((status) => { if (live) setKey(status); })
      .catch(() => { if (live) setKey({ configured: false }); });
    return () => { live = false; };
  }, [provider, baseUrl]);

  function close(settings = false) {
    ++revision.current;
    setExit(settings ? 'settings' : 'editor');
  }

  async function generate(remote: boolean) {
    if (!valid || (remote && (!isDesktop || !key?.configured || !withinLimit))) return;
    if (stale()) { setError(layoutStaleNotice); return; }
    const requestId = ++revision.current;
    setWaiting(remote);
    setError('');
    setCandidate(undefined);
    setTab('visual');
    try {
      if (!remote) {
        const markdown = formatLocalLayout(snapshot.content, preset === 'auto' ? diagnosis : preset);
        setCandidate({ markdown, summary: [markdown !== snapshot.content ? '整理了可安全调整的标题或空白，未改写正文。' : '没有发现需要离线调整的格式。'] });
      } else {
        const result = await ai.format({ provider, baseUrl, model, preset, instruction: instruction.trim(), markdown: snapshot.content });
        if (revision.current !== requestId) return;
        if (stale()) { setError(layoutStaleNotice); return; }
        setCandidate(result);
      }
    } catch (failure) {
      if (revision.current === requestId) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (revision.current === requestId) setWaiting(false);
    }
  }

  function apply() {
    if (!candidate || candidate.markdown === snapshot.content) return;
    const dialog = ref.current;
    dialog?.close();
    try {
      useEditorStore.getState().replaceDocumentContent(snapshot, candidate.markdown);
    } catch (failure) {
      dialog?.showModal();
      setError(failure instanceof Error ? failure.message : String(failure));
      return;
    }
    useEditorStore.setState({ feedback: `已应用排版方案，按 ${shortcut('Z')} 可一键撤销。` });
    onClose();
  }

  return <dialog ref={ref} className="ai-layout-modal" aria-labelledby={`${id}-title`}
    onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="ai-layout-shell" inert={!!exit}>
      <header className="ai-layout-header">
        <span className="ai-layout-icon"><Sparkles size={20} aria-hidden="true" /></span>
        <div><h2 id={`${id}-title`}>AI 排版</h2><p>先看方案，再决定是否替换当前文档。</p></div>
        <button type="button" className="icon-button" aria-label="关闭排版" onClick={() => close()}><X size={18} /></button>
      </header>
      <div className="ai-layout-body">
        <div className="ai-recommendation"><ScanText size={17} aria-hidden="true" /><div><strong>本地推荐 · {aiPresets[diagnosis]}</strong><p>{reasons[diagnosis]}</p></div></div>
        <div className="ai-chips" role="group" aria-label="排版方案">
          {Object.entries(aiPresets).map(([value, name]) => <button type="button" key={value} className="subtle-button" aria-pressed={preset === value}
            disabled={waiting} onClick={() => { setPreset(value as AiLayoutPreset); setCandidate(undefined); setError(''); }}>{name}</button>)}
        </div>
        <label className="ai-field"><span>额外排版要求 <small>可选 · 仅在线 AI 使用</small></span>
          <textarea value={instruction} rows={2} maxLength={1000} disabled={waiting} placeholder="例如：不改动代码，把每节内容分清层次。"
            onChange={(event) => setInstruction(event.currentTarget.value)} /></label>
        <div className="ai-destination">
          <div><strong>{defaults.name} · {model || defaults.model}</strong><p className="ai-url">{baseUrl || defaults.baseUrl}</p>
            <small>{isDesktop ? `仅点在线生成才会发送当前文档。${key?.configured ? ' 当前接口已配置密钥。' : ' 当前接口尚无可用密钥。'}` : '浏览器预览只支持离线整理；不上传文档。'}</small></div>
          <button type="button" className="subtle-button" onClick={() => close(true)}>接口设置</button>
        </div>
        <div className="ai-actions">
          <button type="button" className="subtle-button" disabled={!valid} onClick={() => void generate(false)}>本地离线排版</button>
          <button type="button" className="accent-button" disabled={!isDesktop || !key?.configured || !valid || !withinLimit || waiting} onClick={() => void generate(true)}>AI 智能排版</button>
        </div>
        {!valid && <p className="ai-message">写一点内容后即可尝试排版。</p>}
        {!withinLimit && <p className="ai-message">在线排版限 120 KiB；仍可使用离线排版。</p>}
        {waiting && <p className="ai-message" role="status">正在生成方案…取消会丢弃结果，不能撤回已发送的请求。</p>}
        {candidate && <section ref={output} className="ai-output" aria-label="排版结果">
          <ul className="ai-summary">{candidate.summary.map((line, i) => <li key={i}>{line}</li>)}</ul>
          <div className="ai-tabs" role="group" aria-label="预览视图">
            {(Object.keys(tabs) as Tab[]).map((value) => <button className="subtle-button" type="button" key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{tabs[value]}</button>)}
          </div>
          {tab === 'visual' && <div className="ai-visual" aria-label="排版效果" dangerouslySetInnerHTML={{ __html: html }} />}
          {tab === 'source' && <pre className="ai-source" aria-label="候选源码"><code>{candidate.markdown}</code></pre>}
          {diff && <div className="ai-diff" aria-label="改动详情"><p>+{diff.added} / −{diff.removed}{diff.truncated && ' · 内容较长，部分对比已省略；可查看完整源码。'}</p>
            <pre>{diff.lines.map((line, i) => <code key={i} data-change={line.type}>{line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' '} {line.text}{'\n'}</code>)}</pre></div>}
        </section>}
        {error && <p className="ai-message" role="alert">{error}</p>}
      </div>
      <footer className="ai-layout-footer">
        <small>请核对事实、链接及嵌入内容。确认后只修改编辑区。</small>
        <button type="button" className="subtle-button" onClick={() => close()}>取消</button>
        <button type="button" className="accent-button" disabled={!candidate || !candidate.markdown.trim() || candidate.markdown === snapshot.content} onClick={apply}>确认覆盖原文</button>
      </footer>
    </div>
  </dialog>;
}
