import { Marked, Renderer, type TokenizerAndRendererExtension } from 'marked';
import TurndownService from 'turndown';
import { draftImageSrc, isRasterDataUrl, remoteImageSrc, safeFenceLanguage, safeLink } from './pasteSanitizer';

const allowedElements = new Set('p br h1 h2 h3 h4 h5 h6 strong em s del a ul ol li blockquote pre code hr img input sup sub mark u table thead tbody tr th td'.split(' '));
const safeInlineTag = /^<\/?(?:sup|sub|mark|u)>$/i;

function inlineFormat(tag: 'sup' | 'sub' | 'mark', opener: RegExp, expression: RegExp): TokenizerAndRendererExtension {
  return {
    name: `inkloom-${tag}`,
    level: 'inline',
    start(src) { return src.search(opener); },
    tokenizer(src) {
      const match = expression.exec(src);
      if (!match) return;
      return { type: `inkloom-${tag}`, raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
    },
    renderer(token) { return `<${tag}>${this.parser.parseInline(token.tokens ?? [])}</${tag}>`; },
  };
}

// Inline tokenizers run only on Markdown prose; Marked owns code spans, fences, and escapes.
const markdownParser = new Marked({ extensions: [
  inlineFormat('mark', /(?<!=)==(?!=)/u, /^==([^=\s](?:[^=\n]*?[^=\s])?)==(?!=)/u),
  inlineFormat('sup', /(?<!\^)\^(?!\^)/u, /^\^([^\^\s](?:[^\^\n]*?[^\^\s])?)\^(?!\^)/u),
  inlineFormat('sub', /(?<!~)~(?!~)/u, /^~([^~\s](?:[^~\n]*?[^~\s])?)~(?!~)/u),
] });
const markdownRules = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' });
markdownRules.addRule('strikethrough', {
  filter: ['del', 's'],
  replacement: (content) => `~~${content}~~`,
});
for (const [tag, [open, close]] of Object.entries({ mark: ['==', '=='], sup: ['^', '^'], sub: ['~', '~'], u: ['<u>', '</u>'] })) {
  markdownRules.addRule(`inkloom-${tag}`, {
    filter: (node) => node.localName === tag,
    replacement: (content) => `${open}${content}${close}`,
  });
}
markdownRules.addRule('taskMarker', {
  filter: (node) => node.nodeName === 'INPUT' && node.getAttribute('type') === 'checkbox',
  replacement: (_, node) => node.hasAttribute('checked') ? '[x] ' : '[ ] ',
});

markdownRules.addRule('images', {
  filter: 'img',
  replacement: (_, node) => {
    const src = node.getAttribute('src') ?? '';
    const alt = (node.getAttribute('alt') ?? '').replace(/[\r\n]/g, ' ').replace(/[\\[\]]/g, '\\$&');
    const title = node.getAttribute('title')?.replace(/[\r\n]/g, ' ').replace(/[\\"]/g, '\\$&');
    const dest = /[\s()<>]/.test(src) ? `<${src.replaceAll('<', '%3C').replaceAll('>', '%3E')}>` : src;
    return src ? `![${alt}](${dest}${title ? ` "${title}"` : ''})` : alt;
  },
});
const alignment = (cell: Element): string => cell.getAttribute('align') || (cell as HTMLElement).style.textAlign;
markdownRules.addRule('gfm-table', {
  filter: 'table',
  replacement: (_, node) => {
    const table = node as unknown as HTMLTableElement;
    const rows = Array.from(table.rows);
    const columns = Math.max(0, ...rows.map((row) => row.cells.length));
    if (!columns) return '';
    const asRow = (cells: string[]) => `| ${cells.join(' | ')} |`;
    const cells = rows.map((row) => Array.from({ length: columns }, (_, i) => {
      const cell = row.cells[i]?.cloneNode(true) as HTMLElement | undefined;
      if (!cell) return '';
      for (const br of cell.querySelectorAll('br')) br.replaceWith(' ');
      return markdownRules.turndown(cell.innerHTML).replace(/[ \t]*[\r\n]+[ \t]*/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
    }));
    const separators = Array.from({ length: columns }, (_, index) => {
      const align = rows[0].cells[index] ? alignment(rows[0].cells[index]) : '';
      return align === 'left' ? ':---' : align === 'right' ? '---:' : align === 'center' ? ':---:' : '---';
    });
    return `\n\n${[asRow(cells[0]), asRow(separators), ...cells.slice(1).map(asRow)].join('\n')}\n\n`;
  },
});

function template(html: string): HTMLTemplateElement {
  const result = document.createElement('template');
  result.innerHTML = html;
  return result;
}

function safeUrl(value: string, image: boolean): boolean {
  const trimmed = value.trim();
  if (!image) return safeLink(trimmed);
  if (isRasterDataUrl(trimmed) || draftImageSrc.test(trimmed)) return true;
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed) || trimmed.startsWith('/')) return false;
  return remoteImageSrc.test(trimmed) ? safeLink(trimmed) : !trimmed.includes(':');
}

export function richTextSupported(markdown: string): boolean {
  const tokens = markdownParser.lexer(markdown.replace(/^\uFEFF/, ''));
  let supported = !Object.keys(tokens.links).length;
  markdownParser.walkTokens(tokens, (token) => {
    if (token.type === 'image' && !safeUrl(token.href, true)) supported = false;
    if (token.type === 'html' && (token.block || !safeInlineTag.test(token.raw))) supported = false;
    if (token.type === 'list') {
      const tasks = token.items.filter((item: { task?: boolean }) => item.task).length;
      if (tasks > 0 && (token.ordered || tasks !== token.items.length)) supported = false;
    }
    if (token.type === 'link' && !safeUrl(token.href, false)) supported = false;
    // The rich editor stores one label, not renderer-specific attributes in the info string.
    if (token.type === 'code' && token.lang && !safeFenceLanguage.test(token.lang.trim())) supported = false;
  });
  return supported;
}

export function markdownToHtml(markdown: string, editorContent = false): string {
  // Usual HTML rendering appends one newline. The editor needs the token body exactly as written.
  const renderer = editorContent ? new Renderer() : undefined;
  if (renderer) {
    renderer.code = ({ lang, text }) => {
      const label = lang?.trim().split(/\s+/)[0] ?? '';
      const language = safeFenceLanguage.test(label) ? ` class="language-${label}"` : '';
      const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return `<pre><code${language}>${escaped}</code></pre>\n`;
    };
  }
  const root = template(markdownParser.parse(markdown.replace(/^\uFEFF/, ''), { gfm: true, async: false, ...(renderer ? { renderer } : {}) }));
  for (const node of root.content.querySelectorAll('*')) {
    const tag = node.localName;
    if (!allowedElements.has(tag)) {
      node.remove();
      continue;
    }
    for (const attribute of [...node.attributes]) {
      const { name, value } = attribute;
      const keep = (tag === 'a' && name === 'href' && safeUrl(value, false)) ||
        (tag === 'img' && name === 'src' && safeUrl(value, true)) ||
        (tag === 'img' && name === 'alt') ||
        ((tag === 'a' || tag === 'img') && name === 'title') ||
        ((tag === 'th' || tag === 'td') && name === 'align' && /^(left|center|right)$/.test(value)) ||
        (tag === 'ol' && name === 'start' && /^\d+$/.test(value)) ||
        (tag === 'code' && name === 'class' && value.startsWith('language-') && safeFenceLanguage.test(value.slice('language-'.length))) ||
        (tag === 'input' && (name === 'checked' || (name === 'type' && value === 'checkbox')));
      if (!keep) node.removeAttribute(name);
    }
  }
  for (const input of root.content.querySelectorAll('input')) {
    const item = input.closest('li');
    if (input.type === 'checkbox' && item?.parentElement?.localName === 'ul') {
      item.parentElement.dataset.type = 'taskList';
      item.dataset.type = 'taskItem';
      item.dataset.checked = String(input.hasAttribute('checked'));
    }
    input.remove();
  }
  return root.innerHTML;
}

export function extractDraftImageTokens(markdown: string): string[] {
  const tokens = new Set<string>();
  markdownParser.walkTokens(markdownParser.lexer(markdown.replace(/^\uFEFF/, '')), (token) => {
    if (token.type !== 'image') return;
    const match = draftImageSrc.exec(token.href);
    if (match) tokens.add(match[1]);
  });
  return [...tokens];
}

export function replaceImageDestinations(markdown: string, mapping: Record<string, string>): string {
  return markdown.replace(/(\]\(<?)(inkloom-draft:\/\/[a-z\d._-]+)(?=[)>\s])/gi,
    (_match, before: string, src: string) => before + (mapping[src] ?? src));
}

export function htmlToMarkdown(html: string, editorContent = false): string {
  const root = template(html);
  if (editorContent) {
    // Restore the separator expected by Turndown without trimming a real blank line.
    for (const code of root.content.querySelectorAll('pre > code')) code.append('\n');
  }
  for (const task of root.content.querySelectorAll('li[data-type="taskItem"]')) {
    task.querySelector(':scope > label')?.remove();
    const marker = document.createElement('input');
    marker.type = 'checkbox';
    if (task.getAttribute('data-checked') === 'true') marker.setAttribute('checked', '');
    (task.querySelector(':scope > div > p, :scope > p') ?? task).prepend(marker);
  }
  return markdownRules.turndown(root.innerHTML);
}
