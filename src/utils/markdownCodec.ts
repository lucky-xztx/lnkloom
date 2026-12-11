import { marked } from 'marked';
import TurndownService from 'turndown';

const allowedElements = new Set('p br h1 h2 h3 h4 h5 h6 strong em s del a ul ol li blockquote pre code hr img input'.split(' '));
const markdownRules = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' });
markdownRules.addRule('strikethrough', {
  filter: ['del', 's'],
  replacement: (content) => `~~${content}~~`,
});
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
  const tokens = marked.lexer(markdown);
  let supported = !Object.keys(tokens.links).length;
  marked.walkTokens(tokens, (token) => {
    if (['table', 'html', 'image'].includes(token.type)) supported = false;
    if (token.type === 'list') {
      const tasks = token.items.filter((item: { task?: boolean }) => item.task).length;
      if (tasks > 0 && (token.ordered || tasks !== token.items.length)) supported = false;
    }
    if (token.type === 'link' && !safeUrl(token.href, false)) supported = false;
  });
  return supported;
}

export function markdownToHtml(markdown: string): string {
  const root = template(marked.parse(markdown.replace(/^\uFEFF/, ''), { gfm: true, async: false }));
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
