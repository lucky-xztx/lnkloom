import { Marked, type TokenizerAndRendererExtension } from 'marked';
import TurndownService from 'turndown';

const allowedElements = new Set('p br h1 h2 h3 h4 h5 h6 strong em s del a ul ol li blockquote pre code hr img input sup sub mark u'.split(' '));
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

function template(html: string): HTMLTemplateElement {
  const result = document.createElement('template');
  result.innerHTML = html;
  return result;
}

function safeUrl(value: string, image: boolean): boolean {
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u0020\u007f\\]/.test(trimmed) || trimmed.startsWith('//')) return false;
  if (!/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return true;
  return image ? /^https?:/i.test(trimmed) : /^(https?|mailto|tel):/i.test(trimmed);
}

export function richTextSupported(markdown: string): boolean {
  const tokens = markdownParser.lexer(markdown.replace(/^\uFEFF/, ''));
  let supported = !Object.keys(tokens.links).length;
  markdownParser.walkTokens(tokens, (token) => {
    if (['table', 'image'].includes(token.type)) supported = false;
    if (token.type === 'html' && (token.block || !safeInlineTag.test(token.raw))) supported = false;
    if (token.type === 'list') {
      const tasks = token.items.filter((item: { task?: boolean }) => item.task).length;
      if (tasks > 0 && (token.ordered || tasks !== token.items.length)) supported = false;
    }
    if (token.type === 'link' && !safeUrl(token.href, false)) supported = false;
  });
  return supported;
}

export function markdownToHtml(markdown: string): string {
  const root = template(markdownParser.parse(markdown.replace(/^\uFEFF/, ''), { gfm: true, async: false }));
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
        (tag === 'ol' && name === 'start' && /^\d+$/.test(value)) ||
        (tag === 'code' && name === 'class' && /^language-[\w+.#-]+$/.test(value)) ||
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

export function htmlToMarkdown(html: string): string {
  const root = template(html);
  for (const task of root.content.querySelectorAll('li[data-type="taskItem"]')) {
    task.querySelector(':scope > label')?.remove();
    const marker = document.createElement('input');
    marker.type = 'checkbox';
    if (task.getAttribute('data-checked') === 'true') marker.setAttribute('checked', '');
    (task.querySelector(':scope > div > p, :scope > p') ?? task).prepend(marker);
  }
  return markdownRules.turndown(root.innerHTML);
}
