import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check, Copy } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

// Keys match lowlight's common grammars, plus the registered Dockerfile grammar and useful aliases.
export const CODE_LANGUAGES = [
  ['bash', 'Bash'], ['shell', 'Shell（会话）'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'],
  ['css', 'CSS'], ['diff', 'Diff'], ['dockerfile', 'Dockerfile'], ['go', 'Go'], ['graphql', 'GraphQL'],
  ['html', 'HTML'], ['ini', 'INI'], ['java', 'Java'], ['javascript', 'JavaScript'], ['json', 'JSON'],
  ['kotlin', 'Kotlin'], ['less', 'Less'], ['lua', 'Lua'], ['makefile', 'Makefile'], ['markdown', 'Markdown'],
  ['objectivec', 'Objective-C'], ['perl', 'Perl'], ['php', 'PHP'], ['python', 'Python'], ['r', 'R'],
  ['ruby', 'Ruby'], ['rust', 'Rust'], ['scss', 'SCSS'], ['sql', 'SQL'], ['swift', 'Swift'],
  ['toml', 'TOML'], ['typescript', 'TypeScript'], ['vbnet', 'VB.NET'], ['wasm', 'WebAssembly'],
  ['xml', 'XML'], ['yaml', 'YAML'], ['arduino', 'Arduino'], ['python-repl', 'Python（会话）'],
] as const;

export function CodeBlockView({ node, updateAttributes }: NodeViewProps) {
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';
  const text = node.textContent;
  const lineNumbers = useMemo(() => text.split('\n').map((_, index) => index + 1).join('\n'), [text]);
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

  const plain = !language || language === 'plaintext';
  const known = CODE_LANGUAGES.some(([id]) => id === language);
  return <NodeViewWrapper className="code-block">
    <div className="code-block-tools" contentEditable={false} onContextMenu={(event) => event.stopPropagation()}>
      <div className="code-block-dots" aria-hidden="true"><i /><i /><i /></div>
      <label className="code-language">
        <span className="sr-only">代码块语言</span>
        <select value={language} onChange={(event) => updateAttributes({ language: event.currentTarget.value || null })}>
          <option value={language === 'plaintext' ? 'plaintext' : ''}>纯文本</option>
          {!plain && !known && <option value={language}>{language}（文件原值）</option>}
          {CODE_LANGUAGES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <button type="button" className="code-copy" onClick={() => void copy()} aria-label="复制代码">
        {copyState === 'done' ? <Check size={13} /> : <Copy size={13} />}
        <span role="status">{copyState === 'done' ? '已复制' : copyState === 'error' ? '复制失败' : '复制'}</span>
      </button>
    </div>
    <div className="code-block-body">
      <span className="code-block-lines" aria-hidden="true" contentEditable={false}>{lineNumbers}</span>
      <pre><NodeViewContent<'code'> as="code" className="code-block-content" /></pre>
    </div>
  </NodeViewWrapper>;
}
