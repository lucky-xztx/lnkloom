import { common, createLowlight } from 'lowlight';
import { Lexer, marked, Tokenizer, type Token } from 'marked';
import { isValidAssetsFolderName } from '../types/settings';
import { markdownToHtml } from './markdownCodec';
import { draftImageSrc, isRasterDataUrl, readEmbedSource, safeImageWidth, safeTextColor, sanitizeStaticHtmlPreview } from './pasteSanitizer';

export type ResolveExportImage = (src: string) => Promise<string | null | undefined>;

export interface ExportRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  sup?: boolean;
  sub?: boolean;
  highlight?: boolean;
  link?: string;
  src?: string;
}

export type ExportBlock =
  | { type: 'heading'; level: number; runs: ExportRun[] }
  | { type: 'paragraph' | 'quote'; runs: ExportRun[] }
  | { type: 'codeBlock'; language?: string; text: string }
  | { type: 'listItem'; ordered: boolean; level: number; number?: number; checked?: boolean; runs: ExportRun[] }
  | { type: 'table'; rows: ExportRun[][][] }
  | { type: 'horizontalRule' }
  | { type: 'image'; alt: string; src: string };

export interface ExportDocument { title: string; blocks: ExportBlock[] }

function fragment(markdown: string): HTMLTemplateElement {
  const root = document.createElement('template');
  // Use the editor's allowlist and inline syntax; keep URLs inert in template content.
  root.innerHTML = markdownToHtml(markdown, true);
  root.content.querySelectorAll('[data-type="frontmatter"], [data-type="html-comment"]').forEach((node) => node.remove());
  const callouts: Record<string, string> = { note: '备注', tip: '提示', important: '重要', warning: '警告', caution: '注意' };
  for (const node of root.content.querySelectorAll<HTMLElement>('[data-type]')) {
    const { type, raw, tex, id } = node.dataset;
    switch (type) {
      case 'callout': {
        const quote = document.createElement('blockquote');
        quote.className = 'export-callout';
        const title = document.createElement('strong');
        const kind = node.dataset.callout ?? '';
        quote.dataset.callout = Object.hasOwn(callouts, kind) ? kind : 'note';
        title.textContent = [callouts[quote.dataset.callout], node.dataset.title].filter(Boolean).join(' · ');
        const head = document.createElement('p');
        head.append(title);
        quote.append(head, ...node.childNodes);
        node.replaceWith(quote);
        break;
      }
      case 'details': node.setAttribute('open', ''); node.removeAttribute('data-open'); break;
      case 'math-block': case 'math-inline': {
        node.className = type === 'math-block' ? 'export-math export-math-block' : 'export-math';
        node.dataset.exportTex = tex ?? '';
        node.textContent = tex ?? '';
        break;
      }
      case 'footnote-ref': node.textContent = `[^${id ?? ''}]`; break;
      case 'footnote-def': {
        node.className = 'export-footnote';
        const label = document.createElement('strong');
        label.textContent = `脚注 ${id ?? ''}`;
        const head = document.createElement('p');
        head.append(label);
        node.prepend(head);
        break;
      }
      case 'source-fragment':
        if (node.localName === 'span') node.replaceWith(document.createTextNode(raw ?? ''));
        else node.remove();
        break;
      case 'raw-html': node.innerHTML = sanitizeStaticHtmlPreview(raw ?? ''); node.removeAttribute('data-raw'); break;
      case 'embed-block': {
        const embed = readEmbedSource(raw ?? '');
        const paragraph = document.createElement('p');
        paragraph.className = 'export-embed';
        if (!embed) paragraph.textContent = '媒体引用（地址不可预览）';
        else {
          paragraph.append(`${embed.title || (embed.kind === 'iframe' ? '网页引用' : embed.kind === 'video' ? '视频引用' : '音频引用')}：`);
          if (/^https?:\/\//i.test(embed.src)) {
            const link = document.createElement('a');
            link.setAttribute('href', embed.src);
            link.textContent = embed.src;
            paragraph.append(link);
          } else paragraph.append(embed.src);
        }
        node.replaceWith(paragraph);
        break;
      }
    }
  }
  for (const node of root.content.querySelectorAll<HTMLElement>('[data-align]')) {
    const align = node.dataset.align ?? '';
    if (/^(left|center|right|justify)$/.test(align)) node.style.textAlign = align;
  }
  for (const node of root.content.querySelectorAll<HTMLElement>('span[data-color]')) {
    const color = safeTextColor(node.dataset.color ?? '');
    if (color) node.style.color = color;
  }
  for (const image of root.content.querySelectorAll<HTMLImageElement>('img[data-width]')) {
    const width = safeImageWidth(image.dataset.width ?? '');
    if (width) image.style.width = width;
  }
  return root;
}

function isRelativeImage(src: string): boolean {
  if (!src || /^[/\\]/.test(src) || /[:\\?#\u0000-\u001f\u007f]/.test(src)) return false;
  try {
    // The desktop resolver applies this same Windows-safe rule to every component.
    return src.replace(/^\.\//, '').split('/').every((part) => isValidAssetsFolderName(decodeURIComponent(part)));
  } catch { return false; }
}

function isResolvableImage(src: string): boolean {
  return draftImageSrc.test(src) || isRelativeImage(src);
}

const lowlight = createLowlight(common);
const classPrefix = 'language-';
const imageFallback = '[图片]';

function highlightCode(root: DocumentFragment) {
  type HighlightNode = ReturnType<typeof lowlight.highlight>['children'][number];
  function addNode(node: HighlightNode, parent: HTMLElement) {
    if (node.type === 'text') parent.append(node.value);
    if (node.type === 'element') {
      const span = document.createElement('span');
      const classes = node.properties.className;
      if (Array.isArray(classes)) {
        span.classList.add(...classes.filter((part): part is string => typeof part === 'string' && /^[\w-]+$/.test(part)));
      }
      for (const child of node.children) addNode(child, span);
      parent.append(span);
    }
  }
  for (const code of root.querySelectorAll<HTMLElement>('pre > code')) {
    const language = code.getAttribute('class')?.slice(classPrefix.length) ?? '';
    const text = code.textContent ?? '';
    if (!lowlight.registered(language) || text.length > 100_000) continue;
    try {
      const { children } = lowlight.highlight(language, text);
      code.replaceChildren();
      code.classList.add('hljs');
      for (const child of children) addNode(child, code);
    } catch { code.textContent = text; }
  }
}

export const exportDocumentCss = `
.export-document{box-sizing:border-box;max-width:52rem;margin:2.5rem auto;padding:0 1.25rem;color:#20242c;background:#fff;font:16px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}
.export-document h1,.export-document h2,.export-document h3,.export-document h4,.export-document h5,.export-document h6{line-height:1.25;margin:1.4em 0 .45em;break-after:avoid}
.export-document p,.export-document ul,.export-document ol{margin:.65em 0}
.export-document a{color:#175397;text-decoration:underline}
.export-document blockquote{margin:1em 0;padding:.1em 1em;border-left:.22em solid #b9c2ce;color:#485260}
.export-document pre,.export-document :not(pre)>code{background:#f2f4f7;border-radius:.25rem}
.export-document pre{padding:.8em 1em;white-space:pre-wrap}
.export-document :not(pre)>code{padding:.1em .3em}
.export-document code{font: .9em/1.5 ui-monospace,Consolas,monospace}
.export-document table{width:100%;border-collapse:collapse;margin:1em 0}
.export-document th,.export-document td{border:1px solid #b9c2ce;padding:.35em .65em;vertical-align:top}
.export-document th{background:#edf1f5}
.export-document hr{border:0;border-top:1px solid #bbc3cc;margin:1.4em 0}
.export-document img{max-width:100%;height:auto;break-inside:avoid;vertical-align:middle}
.export-document .export-image-alt{color:#536174;font-style:italic}
.export-document .export-callout,.export-document .export-footnote,.export-document details,.export-document .export-embed{padding:.4em .75em;border:1px solid #d7dde5;border-radius:.4em;break-inside:avoid}
.export-document .export-callout{border-left:.22em solid #496b9e}
.export-document .export-callout[data-callout=tip]{border-left-color:#278048}
.export-document .export-callout[data-callout=important]{border-left-color:#704caf}
.export-document .export-callout[data-callout=warning]{border-left-color:#8a5a13}
.export-document .export-callout[data-callout=caution]{border-left-color:#b63e41}
.export-document summary{font-weight:650}
.export-document .export-math-block{margin:.65em 0;text-align:center}
.export-document kbd{padding:.1em .3em;border:1px solid #bcc7d4;border-radius:.2em;font: .9em ui-monospace,monospace}
.export-document [data-type=taskItem]{list-style:none}
.export-document .export-task-mark{margin-inline:.1em .55em}
.export-document .hljs-keyword,.export-document .hljs-selector-tag,.export-document .hljs-literal{color:#8d2369}
.export-document .hljs-string,.export-document .hljs-regexp,.export-document .hljs-symbol{color:#246640}
.export-document .hljs-title,.export-document .hljs-type,.export-document .hljs-attr,.export-document .hljs-built_in{color:#1b548e}
.export-document .hljs-number,.export-document .hljs-variable,.export-document .hljs-meta{color:#904213}
.export-document .hljs-comment,.export-document .hljs-quote{color:#556477;font-style:italic}
@page{margin:16mm}
@media print{.export-document{max-width:none;margin:0;padding:0;font-size:11pt;print-color-adjust:exact;-webkit-print-color-adjust:exact}.export-document thead{display:table-header-group}.export-document p{orphans:3;widows:3}}
`;

/** Inert, sanitized markup to use in either the standalone file or the print surface. */
export async function buildPrintBody(markdown: string, resolveImage?: ResolveExportImage, standalone = false): Promise<string> {
  const root = fragment(markdown);
  highlightCode(root.content);
  const formulas = root.content.querySelectorAll<HTMLElement>('[data-export-tex]');
  if (formulas.length) {
    const { renderMathToHtml } = await import('./mathRenderer');
    for (const [index, node] of [...formulas].entries()) {
      const tex = node.dataset.exportTex ?? '';
      node.removeAttribute('data-export-tex');
      node.removeAttribute('data-tex');
      if (index >= 256) continue;
      const result = await renderMathToHtml(tex, node.classList.contains('export-math-block'), standalone ? 'mathml' : 'html');
      if (result.html && !result.error) node.innerHTML = result.html;
    }
  }
  const resolved = new Map<string, string | undefined>();
  let remainingChars = 80 * 1024 * 1024;
  for (const image of root.content.querySelectorAll('img')) {
    const src = image.getAttribute('src') ?? '';
    image.removeAttribute('src');
    let data = isRasterDataUrl(src) ? src : undefined;
    if (resolveImage && remainingChars > 0 && isResolvableImage(src)) {
      if (!resolved.has(src) && resolved.size < 256) {
        try {
          const candidate = await resolveImage(src);
          resolved.set(src, candidate && isRasterDataUrl(candidate) && candidate.length <= remainingChars ? candidate : undefined);
        } catch { resolved.set(src, undefined); }
      }
      data = resolved.get(src);
    }
    if (data && data.length <= remainingChars) {
      remainingChars -= data.length;
      image.setAttribute('src', data);
    } else {
      const alt = document.createElement('span');
      alt.className = 'export-image-alt';
      alt.textContent = image.getAttribute('alt') || imageFallback;
      image.replaceWith(alt);
    }
  }
  for (const link of root.content.querySelectorAll('a[href]')) link.setAttribute('rel', 'noopener noreferrer');
  for (const item of root.content.querySelectorAll('li[data-checked]')) {
    const marker = document.createElement('span');
    marker.className = 'export-task-mark';
    marker.textContent = item.getAttribute('data-checked') === 'true' ? '☑ ' : '☐ ';
    (item.querySelector(':scope > p') ?? item).prepend(marker);
  }
  return `<article class="export-document">${root.innerHTML}</article>`;
}

export async function markdownToStandaloneHtml(markdown: string, title: string, resolveImage?: ResolveExportImage): Promise<string> {
  const safeTitle = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const body = await buildPrintBody(markdown, resolveImage, true);
  return `<!doctype html>\n<html><head><meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">\n<title>${safeTitle}</title>\n<style>${exportDocumentCss}</style>\n</head><body>${body}</body></html>`;
}

function imageSource(element: Element): string | undefined {
  const src = element.getAttribute('src') ?? '';
  return (isRasterDataUrl(src) || isResolvableImage(src)) ? src : undefined;
}

const inlineMarks: ReadonlyMap<string, keyof Omit<ExportRun, 'text' | 'link' | 'src'>> = new Map([
  ['strong', 'bold'], ['em', 'italic'], ['u', 'underline'], ['s', 'strike'], ['del', 'strike'],
  ['code', 'code'], ['kbd', 'code'], ['sup', 'sup'], ['sub', 'sub'], ['mark', 'highlight'],
]);

function inlineRuns(nodes: Iterable<Node>): ExportRun[] {
  const runs: ExportRun[] = [];
  function visit(node: Node, marks: Omit<ExportRun, 'text' | 'src'>) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent) runs.push({ ...marks, text: node.textContent });
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.localName === 'br') { runs.push({ ...marks, text: '\n' }); return; }
      if (el.localName === 'img') {
        const src = imageSource(el);
        runs.push({ ...marks, text: el.getAttribute('alt') || (src ? '' : imageFallback), ...(src ? { src } : {}) });
        return;
      }
      const mark = inlineMarks.get(el.localName);
      const link = el.localName === 'a' ? el.getAttribute('href') : null;
      const next = mark ? { ...marks, [mark]: true } : link ? { ...marks, link } : marks;
      for (const child of el.childNodes) visit(child, next);
    }
  }
  for (const node of nodes) visit(node, {});
  let start = 0;
  let end = runs.length;
  while (start < end && !runs[start].src && !(runs[start].text = runs[start].text.trimStart())) start++;
  while (end > start && !runs[end - 1].src && !(runs[end - 1].text = runs[end - 1].text.trimEnd())) end--;
  return runs.slice(start, end);
}

/** Convert sanitized document elements to the Rust DOCX writer's tagged data model. */
export function markdownToExportDocument(markdown: string, title: string): ExportDocument {
  const blocks: ExportBlock[] = [];
  const paragraph = (runs: ExportRun[], quoted: boolean) => {
    if (runs.length === 0) return;
    const [first] = runs;
    if (!quoted && runs.length === 1 && first.src && !first.link) blocks.push({ type: 'image', src: first.src, alt: first.text });
    else blocks.push({ type: quoted ? 'quote' : 'paragraph', runs });
  };
  function list(element: Element, level: number, quoted: boolean) {
    if (level > 80) return;
    const ordered = element.localName === 'ol';
    let number = Math.min(Number(element.getAttribute('start') ?? 1), 0xffffffff);
    for (const item of element.children) {
      if (item.localName !== 'li') continue;
      let emitted = false;
      let inline: Node[] = [];
      function flush() {
        const runs = inlineRuns(inline);
        inline = [];
        if (emitted) { paragraph(runs, quoted); return; }
        const task = item.getAttribute('data-checked');
        blocks.push({ type: 'listItem', ordered, level, ...(ordered ? { number: Math.min(number++, 0xffffffff) } : {}),
          ...(task === null ? {} : { checked: task === 'true' }), runs });
        emitted = true;
      }
      for (const node of item.childNodes) {
        const tag = (node as Element).localName;
        if (tag === 'ul' || tag === 'ol') { flush(); list(node as Element, level + 1, quoted); }
        else if (['blockquote', 'pre', 'table', 'hr'].includes(tag)) { flush(); walk([node], quoted); }
        else if (tag === 'p') {
          if (inline.length) inline.push(document.createElement('br'));
          inline.push(...node.childNodes);
        } else inline.push(node);
      }
      flush();
    }
  }
  function walk(nodes: Iterable<Node>, quoted = false) {
    let inline: Node[] = [];
    const flush = () => { paragraph(inlineRuns(inline), quoted); inline = []; };
    for (const node of nodes) {
      const element = node as Element;
      const tag = element.localName;
      if (/^h[1-6]$/.test(tag)) {
        flush();
        const runs = inlineRuns(node.childNodes);
        blocks.push(quoted ? { type: 'quote', runs } : { type: 'heading', level: Number(tag[1]), runs });
      } else switch (tag) {
        case 'p': case 'summary': flush(); paragraph(inlineRuns(node.childNodes), quoted); break;
        case 'details': case 'div': case 'section':
          flush(); walk(node.childNodes, quoted); break;
        case 'blockquote': flush(); walk(node.childNodes, true); break;
        case 'ul': case 'ol': flush(); list(element, 0, quoted); break;
        case 'pre': {
          flush();
          const language = element.querySelector('code')?.getAttribute('class')?.slice(classPrefix.length);
          blocks.push({ type: 'codeBlock', ...(language ? { language } : {}), text: node.textContent ?? '' });
          break;
        }
        case 'table': {
          flush();
          const rows = Array.from((element as HTMLTableElement).rows, (row) => Array.from(row.cells, (cell) => inlineRuns(cell.childNodes)));
          if (rows.length) blocks.push({ type: 'table', rows });
          break;
        }
        case 'hr': flush(); blocks.push({ type: 'horizontalRule' }); break;
        default: inline.push(node);
      }
    }
    flush();
  }
  walk(fragment(markdown).content.childNodes);
  return { title, blocks };
}

export function markdownToPlainText(markdown: string): string {
  const { blocks } = markdownToExportDocument(markdown, '');
  const text = (runs: ExportRun[]) => runs.map((run) => run.text || (run.src ? imageFallback : '')).join('');
  const result: string[] = [];
  let previous: ExportBlock['type'] | undefined;
  for (const block of blocks) {
    if (previous) result.push(previous === 'listItem' && block.type === 'listItem' ? '\n' : '\n\n');
    switch (block.type) {
      case 'heading': case 'paragraph': result.push(text(block.runs)); break;
      case 'quote': result.push(text(block.runs).split('\n').map((line) => `> ${line}`).join('\n')); break;
      case 'codeBlock': result.push(block.text); break;
      case 'listItem': {
        const indent = '  '.repeat(block.level);
        const marker = (block.ordered ? `${block.number ?? 1}. ` : '- ') + (block.checked !== undefined ? `[${block.checked ? 'x' : ' '}] ` : '');
        const [first, ...rest] = text(block.runs).split('\n');
        result.push(`${indent}${marker}${first}`, ...rest.map((line) => `\n${indent}${' '.repeat(marker.length)}${line}`));
        break;
      }
      case 'table': result.push(block.rows.map((row) => row.map((cell) => text(cell).replace(/\s*\n\s*/g, ' ')).join('\t')).join('\n')); break;
      case 'horizontalRule': result.push('---'); break;
      case 'image': result.push(block.alt || imageFallback); break;
    }
    previous = block.type;
  }
  return result.join('');
}

// The desktop save service rewrites single-line inline image paths. References
// still render in HTML/DOCX but are not eligible for copying on Save As.
function destination(raw: string) {
  if (/[\r\n]/.test(raw)) return undefined;
  const match = Lexer.rules.inline.gfm.link.exec(raw);
  if (!raw.startsWith('![') || match?.[0] !== raw || !match[2]) return undefined;
  const body = raw.slice(4 + match[1].length);
  const angled = match[2].startsWith('<');
  const start = raw.length - body.trimStart().length + Number(angled);
  const src = angled ? match[2].slice(1, -1) : match[2];
  return { start, end: start + src.length, src };
}

function eachImage(markdown: string, visit: (raw: string, href: string) => void) {
  const altTokens = new WeakSet<Token>();
  marked.walkTokens(marked.lexer(markdown.replace(/^\uFEFF/, ''), { gfm: true }), (token) => {
    if (token.type !== 'image' || altTokens.has(token)) return;
    visit(token.raw, token.href);
    // An image nested inside another image's label only contributes alt text.
    marked.walkTokens(token.tokens ?? [], (child) => { altTokens.add(child); });
  });
}

export function extractLocalImageSources(markdown: string): string[] {
  const sources = new Set<string>();
  eachImage(markdown, (raw, href) => {
    const span = destination(raw);
    if (span && span.src === href && isRelativeImage(href)) sources.add(href);
  });
  return [...sources];
}

type ImageSpan = { src: string; start: number; end: number };

function findInlineImageSpans(markdown: string, predicate: (href: string) => boolean): ImageSpan[] {
  const candidates = new Map<string, ImageSpan>();
  eachImage(markdown, (raw, href) => {
    if (!predicate(href)) return;
    const span = destination(raw);
    if (span?.src === href) candidates.set(raw, span);
  });
  if (!candidates.size) return [];

  // A raw image spelling can recur in code or an escaped example. Mark candidate
  // ranges in an inert copy, then use the Markdown lexer to prove each position.
  let prefix = 'inkloom-export-position-';
  while (markdown.includes(prefix)) prefix += 'z';
  const positions = new Map<string, ImageSpan>();
  const probe: string[] = [];
  const tokenizer = new Tokenizer();
  new Lexer({ ...marked.getDefaults(), gfm: true, tokenizer });
  let last = 0;
  for (const { index } of markdown.matchAll(/!\[/g)) {
    const token = tokenizer.link(markdown.slice(index));
    const candidate = token ? candidates.get(token.raw) : undefined;
    if (!candidate || !token) continue;
    const start = index + candidate.start;
    const end = index + candidate.end;
    if (start < last) continue;
    const marker = `${prefix}${positions.size}-end`;
    positions.set(marker + token.href, { start, end, src: candidate.src });
    // Preserve the original punctuation so the probe does not alter code delimiters or bracket nesting.
    probe.push(markdown.slice(last, start), marker, markdown.slice(start, end));
    last = end;
  }
  if (!positions.size) return [];
  probe.push(markdown.slice(last));
  const actual = new Set<string>();
  eachImage(probe.join(''), (_raw, href) => { if (positions.has(href)) actual.add(href); });
  return [...positions].filter(([marker]) => actual.has(marker)).map(([, span]) => span);
}

export function extractInlineImageSpans(markdown: string): ImageSpan[] {
  return findInlineImageSpans(markdown, isResolvableImage);
}

/** Rewrite Markdown destinations, not code examples, escaped markup, ordinary links or references. */
export function rewriteImageDestinations(markdown: string, mapping: Readonly<Record<string, string>> | ReadonlyMap<string, string>): string {
  const lookup = (src: string): string | undefined => mapping instanceof Map ? mapping.get(src)
    : Object.hasOwn(mapping, src) ? (mapping as Readonly<Record<string, string>>)[src] : undefined;
  const spans = findInlineImageSpans(markdown, (href) => {
    const next = lookup(href);
    return isResolvableImage(href) && !!next && next !== href && isRelativeImage(next);
  });
  if (!spans.length) return markdown;
  let last = 0;
  const result: string[] = [];
  for (const { src, start, end } of spans) {
    const replacement = lookup(src)!.replace(/[ ()[\]&|`]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    result.push(markdown.slice(last, start), replacement);
    last = end;
  }
  result.push(markdown.slice(last));
  return result.join('');
}

export function downloadTextFile(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    // The browser needs time to take ownership of the download URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
