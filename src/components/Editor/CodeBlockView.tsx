import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check, Copy } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SearchableSelect, type SelectOption } from '../ui/SearchableSelect';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { renderMermaidSvg } from '../../utils/mermaidRenderer';

// Keys match lowlight's common grammars, plus the registered Dockerfile grammar and useful aliases.
export const CODE_LANGUAGES = [
  ['bash', 'Bash'], ['shell', 'Shell（会话）'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'],
  ['css', 'CSS'], ['diff', 'Diff'], ['dockerfile', 'Dockerfile'], ['go', 'Go'], ['graphql', 'GraphQL'],
  ['html', 'HTML'], ['ini', 'INI'], ['java', 'Java'], ['javascript', 'JavaScript'], ['json', 'JSON'],
  ['kotlin', 'Kotlin'], ['less', 'Less'], ['lua', 'Lua'], ['makefile', 'Makefile'], ['markdown', 'Markdown'], ['mermaid', 'Mermaid'],
  ['objectivec', 'Objective-C'], ['perl', 'Perl'], ['php', 'PHP'], ['python', 'Python'], ['r', 'R'],
  ['ruby', 'Ruby'], ['rust', 'Rust'], ['scss', 'SCSS'], ['sql', 'SQL'], ['swift', 'Swift'],
  ['toml', 'TOML'], ['typescript', 'TypeScript'], ['vbnet', 'VB.NET'], ['wasm', 'WebAssembly'],
  ['xml', 'XML'], ['yaml', 'YAML'], ['arduino', 'Arduino'], ['python-repl', 'Python（会话）'],
] as const;

const aliases: Record<string, string[]> = {
  python: ['py', 'py3'], typescript: ['ts', 'tsx'], javascript: ['js', 'jsx', 'node'], rust: ['rs', 'cargo'],
  bash: ['sh', 'zsh', 'shell'], markdown: ['md'], yaml: ['yml'], cpp: ['c++', 'cc', 'cxx'],
  csharp: ['c#', 'cs', 'dotnet'], dockerfile: ['docker'], ruby: ['rb'], kotlin: ['kt'], objectivec: ['objc'],
  vbnet: ['vb', 'visual basic'], wasm: ['wat', 'webassembly'], plaintext: ['text', 'txt', 'plain'],
};
const languageOptions: SelectOption[] = [{ value: '', label: '纯文本', keywords: aliases.plaintext },
  ...CODE_LANGUAGES.map(([value, label]) => ({ value, label, keywords: aliases[value] }))];
const validFenceLabel = (value: string) => value.length <= 64 && /^[\w+.#:/-]+$/.test(value);

function countLines(text: string) {
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines++;
  return lines;
}

const lineLabels = new Map<number, string>();
function getLineNumbers(lines: number): string {
  const existing = lineLabels.get(lines);
  if (existing) return existing;
  let text = '1';
  for (let i = 2; i <= lines; i++) text += `\n${i}`;
  if (lines <= 4096) {
    if (lineLabels.size >= 64) lineLabels.delete(lineLabels.keys().next().value!);
    lineLabels.set(lines, text);
  }
  return text;
}

const diagramModes = [['preview', '预览'], ['source', '源码'], ['split', '分栏']] as const;
type DiagramMode = typeof diagramModes[number][0];

function DiagramPreview({ text }: { text: string }) {
  const theme = useSettingsStore((state) => state.settings.theme);
  const customCss = useSettingsStore((state) => state.settings.customCss);
  const [preview, setPreview] = useState<{ url: string; error: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    const timeout = window.setTimeout(() => {
      const dark = getComputedStyle(document.documentElement).colorScheme?.startsWith('dark') ?? false;
      void renderMermaidSvg(text, dark).then(({ svg, error }) => {
        if (cancelled) return;
        if (svg && typeof URL.createObjectURL === 'function') {
          const markup = svg.replace(/<svg\b([^>]*)>/, (tag, attributes: string) =>
            /\sxmlns\s*=/u.test(attributes) ? tag : `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>`);
          objectUrl = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
        }
        setPreview({ url: objectUrl, error: error ?? (objectUrl ? null : '图表预览不可用。') });
      }).catch(() => { if (!cancelled) setPreview({ url: '', error: '无法显示图表预览。' }); });
    }, 220);
    // Clear the previous image before revoking it on a subsequent render.
    setPreview(null);
    return () => { cancelled = true; window.clearTimeout(timeout); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [text, theme, customCss]);
  return <div className="mermaid-preview" contentEditable={false}>
    {preview?.url ? <img src={preview.url} alt="Mermaid 图表" /> : <p role="status">{preview?.error ?? '正在生成图表…'}</p>}
  </div>;
}

export function CodeBlockView({ node, updateAttributes }: NodeViewProps) {
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';
  const text = node.textContent;
  const meta = typeof node.attrs.meta === 'string' ? node.attrs.meta : '';
  const isDiagram = language.toLowerCase() === 'mermaid';
  const [diagramMode, setDiagramMode] = useState<DiagramMode>('preview');
  const lines = useMemo(() => countLines(text), [text]);
  const lineNumbers = useMemo(() => getLineNumbers(lines), [lines]);
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'error'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);

  async function copy() {
    let result: 'done' | 'error' = 'done';
    try { await navigator.clipboard.writeText(text); } catch { result = 'error'; }
    if (!mounted.current) return;
    setCopyState(result);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopyState('idle'), 1700);
  }

  const options = useMemo(() => languageOptions.some((option) => option.value === language) ? languageOptions
    : [...languageOptions, { value: language, label: language === 'plaintext' ? '纯文本（原文件标签）' : language, hint: '原文件标签' }], [language]);
  return <NodeViewWrapper className="code-block">
    <div className="code-block-tools" contentEditable={false} onContextMenu={(event) => event.stopPropagation()}>
      <div className="code-block-dots" aria-hidden="true"><i /><i /><i /></div>
      <SearchableSelect compact className="code-language" ariaLabel="代码块语言" value={language} options={options}
        searchPlaceholder="搜索语言，如 py、ts、rs…" allowCustom canUseCustom={validFenceLabel}
        onChange={(chosen) => updateAttributes({ language: chosen || null })} />
      {meta && <span className="code-meta" title={meta}>{meta}</span>}
      {isDiagram && <div className="diagram-modes" role="group" aria-label="Mermaid 显示模式">
        {diagramModes.map(([mode, label]) => <button type="button" key={mode} aria-pressed={diagramMode === mode} onClick={() => setDiagramMode(mode)}>{label}</button>)}
      </div>}
      <button type="button" className="code-copy" onClick={() => void copy()} aria-label="复制代码">
        {copyState === 'done' ? <Check size={13} /> : <Copy size={13} />}
        <span role="status">{copyState === 'done' ? '已复制' : copyState === 'error' ? '复制失败' : '复制'}</span>
      </button>
    </div>
    <div className={isDiagram ? 'mermaid-layout' : undefined} data-mode={isDiagram ? diagramMode : undefined}>
      <div className="code-block-body">
        <span className="code-block-lines" aria-hidden="true" contentEditable={false}>{lineNumbers}</span>
        <pre><NodeViewContent<'code'> as="code" className="code-block-content" /></pre>
      </div>
      {isDiagram && diagramMode !== 'source' && <DiagramPreview text={text} />}
    </div>
  </NodeViewWrapper>;
}
