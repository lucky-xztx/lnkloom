type DiagramPreview = { svg: string; error: string | null };
let modulePromise: Promise<typeof import('mermaid')['default']> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;

async function render(code: string, dark: boolean): Promise<DiagramPreview> {
  try {
    const mermaid = await (modulePromise ??= import('mermaid').then(({ default: api }) => api)
      .catch((error: unknown) => { modulePromise = undefined; throw error; }));
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default',
      suppressErrorRendering: true, maxTextSize: 18_000, maxEdges: 350, htmlLabels: false });
    const { svg } = await mermaid.render(`inkloom-mermaid-${++seq}`, code);
    // Display as an SVG image. Never bind Mermaid callbacks or insert the SVG into the editor DOM.
    return { svg, error: null };
  } catch {
    return { svg: '', error: '无法预览图表，请检查 Mermaid 语法。原始源码仍保留。' };
  }
}

export function renderMermaidSvg(code: string, dark: boolean): Promise<DiagramPreview> {
  if (!code.trim() || code.length > 18_000) return Promise.resolve({ svg: '', error: '图表为空或超出预览长度。' });
  // A note may not override the renderer's policy via per-diagram configuration.
  if (/^\s*---[ \t]*(?:\r?\n|$)|%%\s*\{/u.test(code)) return Promise.resolve({ svg: '', error: '预览不执行图表内的配置指令，源码仍保留。' });
  const pending = queue.then(() => render(code, dark));
  queue = pending.catch(() => {});
  return pending;
}
