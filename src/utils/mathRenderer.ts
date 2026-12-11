let math: Promise<typeof import('katex')['default']> | undefined;
const maxFormulaLength = 8_192;

function loadMath(): Promise<typeof import('katex')['default']> {
  return math ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')])
    .then(([module]) => module.default)
    .catch((error: unknown) => { math = undefined; throw error; });
}

export async function renderMathToHtml(tex: string, displayMode: boolean, output: 'html' | 'mathml' = 'html'): Promise<{ html: string; error: string | null }> {
  if (!tex.trim()) return { html: '', error: '请输入公式。' };
  if (tex.length > maxFormulaLength) return { html: '', error: '公式过长，无法预览。' };
  try {
    const katex = await loadMath();
    // LaTeX from a document is not trusted to emit links, images or arbitrary attributes.
    const html = katex.renderToString(tex, { displayMode, throwOnError: false, strict: 'ignore', trust: false, output, maxExpand: 250, maxSize: 20 });
    return { html, error: html.includes('class="katex-error"') ? '公式语法未完成或不受支持。' : null };
  } catch {
    return { html: '', error: '无法加载公式预览，原始公式仍保留。' };
  }
}
