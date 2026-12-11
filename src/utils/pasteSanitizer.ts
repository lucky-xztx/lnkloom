const blocked = new Set('script style iframe object embed form button textarea select svg math noscript template link meta head title base audio video source'.split(' '));
const allowed = new Set('p br h1 h2 h3 h4 h5 h6 strong em u del mark sup sub a ul ol li blockquote pre code hr img table thead tbody tr th td'.split(' '));
const blocks = new Set('p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre hr table thead tbody tr th td'.split(' '));
const wrappers = new Set('div section article main header footer aside figcaption figure address'.split(' '));
const aliases: Record<string, string> = { b: 'strong', i: 'em', s: 'del', strike: 'del', tfoot: 'tbody' };
export const safeFenceLanguage = /^[\w+.#:/-]+$/;
export const draftImageSrc = /^inkloom-draft:\/\/([a-z\d._-]+)$/i;
export const maxImageBytes = 20 * 1024 * 1024;
export const rasterMime = /^image\/(?:png|jpeg|gif|webp|bmp)$/i;
export const remoteImageSrc = /^https?:\/\//i;

export function isRasterDataUrl(src: string): boolean {
  return src.length <= Math.ceil(maxImageBytes / 3) * 4 + 32
    && /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[a-z\d+/]+={0,2}$/i.test(src);
}

export function safeLink(value: string): boolean {
  if (!value || /[\u0000-\u0020\u007f\\]/.test(value) || value.startsWith('//')) return false;
  return !/^[a-z][a-z\d+.-]*:/i.test(value) || /^(https?|mailto|tel):/i.test(value);
}

function copyAttribute(from: Element, to: HTMLElement, attr: string) {
  const val = from.getAttribute(attr);
  if (val !== null) to.setAttribute(attr, val);
}

function marksFor(el: HTMLElement): string[] {
  const { fontWeight, fontStyle, textDecoration, textDecorationLine, verticalAlign } = el.style ?? {};
  const decoration = `${textDecoration ?? ''} ${textDecorationLine ?? ''}`;
  return [fontWeight === 'bold' || Number(fontWeight) >= 600 ? 'strong' : '', fontStyle === 'italic' ? 'em' : '',
    decoration.includes('underline') ? 'u' : '', decoration.includes('line-through') ? 'del' : '',
    verticalAlign === 'super' ? 'sup' : verticalAlign === 'sub' ? 'sub' : ''].filter(Boolean);
}

export function sanitizePastedHtml(html: string): string {
  // Never mount clipboard data or allow a parser to fetch its resource URLs.
  const input = document.createElement('template');
  const clean = document.createElement('template');
  input.innerHTML = html;
  function visit(node: Node, parent: ParentNode, depth: number) {
    if (node.nodeType === Node.TEXT_NODE) { parent.append(node.textContent ?? ''); return; }
    if (depth > 80 || node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const original = el.localName;
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || blocked.has(original) || ['col', 'colgroup', 'caption'].includes(original)) return;
    const tag = Object.hasOwn(aliases, original) ? aliases[original] : original;
    if (tag === 'table' && el.parentElement?.closest('table')) { parent.append(el.textContent?.trim().replace(/\s+/g, ' ') ?? ''); return; }
    if (tag === 'img' && !remoteImageSrc.test(el.getAttribute('src') ?? '') && !isRasterDataUrl(el.getAttribute('src') ?? '')) {
      if (el.getAttribute('alt')) parent.append(el.getAttribute('alt')!);
      return;
    }
    const children = document.createDocumentFragment();
    for (const child of el.childNodes) visit(child, children, depth + 1);
    const markChildren = (target: ParentNode) => {
      let inner = target;
      if (tag !== 'pre' && tag !== 'code' && ![...children.children].some((child) => blocks.has(child.localName))) {
        for (const mark of marksFor(el)) {
          if (mark === tag) continue;
          const styleMark = document.createElement(mark);
          inner.append(styleMark);
          inner = styleMark;
        }
      }
      inner.append(children);
    };
    const replacement = allowed.has(tag) ? tag : wrappers.has(tag) && ![...children.children].some((child) => blocks.has(child.localName)) ? 'p' : null;
    if (!replacement) { markChildren(parent); return; }
    const safe = document.createElement(replacement);
    if (tag === 'a') {
      const href = el.getAttribute('href')?.trim() ?? '';
      if (!safeLink(href)) { markChildren(parent); return; }
      safe.setAttribute('href', href); copyAttribute(el, safe, 'title');
    }
    if (tag === 'img') for (const attr of ['src', 'alt', 'title']) copyAttribute(el, safe, attr);
    if (tag === 'ol' && /^\d{1,9}$/.test(el.getAttribute('start') ?? '')) copyAttribute(el, safe, 'start');
    if (tag === 'code') {
      const lang = (el.getAttribute('class') ?? '').split(/\s+/).find((value) => value.startsWith('language-') && safeFenceLanguage.test(value.slice(9)));
      if (lang) safe.setAttribute('class', lang);
    }
    if (tag === 'td' || tag === 'th') {
      const align = el.getAttribute('align') ?? el.style.textAlign;
      if (/^(left|center|right)$/.test(align)) safe.setAttribute('align', align);
    }
    if (!['img', 'hr', 'br'].includes(tag)) markChildren(safe);
    parent.append(safe);
  }
  for (const node of input.content.childNodes) visit(node, clean.content, 0);
  for (const table of clean.content.querySelectorAll('table')) {
    const rows = Array.from(table.rows);
    const width = Math.max(0, ...rows.map((row) => row.cells.length));
    if (!width) { table.remove(); continue; }
    rows.forEach((row, index) => {
      while (row.cells.length < width) row.insertCell();
      if (index !== 0) return;
      for (const cell of [...row.cells]) if (cell.localName === 'td') {
        const header = document.createElement('th');
        copyAttribute(cell, header, 'align');
        header.append(...cell.childNodes);
        cell.replaceWith(header);
      }
    });
  }
  return clean.innerHTML;
}

export function hasRichClipboardContent(html: string): boolean {
  if (!html) return false;
  const root = document.createElement('template');
  root.innerHTML = sanitizePastedHtml(html);
  return !!root.content.textContent?.trim() || !!root.content.querySelector('table,hr,ul,ol,pre,h1,h2,h3,h4,h5,h6');
}
