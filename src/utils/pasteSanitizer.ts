import { isValidAssetsFolderName } from '../types/settings';

const blocked = new Set('script style iframe object embed form button textarea select svg math noscript template link meta head title base audio video source'.split(' '));
const allowed = new Set('p br h1 h2 h3 h4 h5 h6 strong em u del mark sup sub kbd a ul ol li blockquote pre code hr img table thead tbody tr th td'.split(' '));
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

export function safeTextColor(value: string): string | null {
  const color = value.trim();
  if (color.length > 80) return null;
  return /^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|[a-z]{3,24}|rgba?\([\d.,% /]+\))$/i.test(color) ? color : null;
}

export function safeImageWidth(value: string): string | null {
  const match = /^(\d{1,4}(?:\.\d{1,2})?)(px|%)?$/i.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase() ?? 'px';
  return amount > 0 && amount <= (unit === '%' ? 100 : 8192) ? `${amount}${unit}` : null;
}

const schemeEntities: Record<string, string> = { colon: ':', tab: '\t', newline: '\n', amp: '&', sol: '/' };
function decodeScheme(value: string): string {
  return value.slice(0, 256).replace(/&#(?:x([a-f0-9]{1,6})|(\d{1,7}));?|&(colon|tab|newline|amp|sol);/gi, (whole, hex, digits, named) => {
    if (named) return schemeEntities[named.toLowerCase()] ?? whole;
    const point = hex ? Number.parseInt(hex, 16) : Number(digits);
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  }).replace(/[\u0000-\u0020\u007f]/gu, '');
}

export function isDangerousUrl(value: string): boolean {
  const scheme = decodeScheme(value).replace(/%([a-f0-9]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/[\u0000-\u0020\u007f]/gu, '');
  return /^(?:javascript|vbscript):|^data:(?:text\/html|image\/svg\+xml|application\/xhtml\+xml)/i.test(scheme);
}

export function normalizeRelativeImageSrc(value: string): string | null {
  const portable = value.trim().replaceAll('\\', '/');
  return isRelativeImage(portable) ? portable : null;
}

export function isRelativeImage(src: string): boolean {
  if (!src || src.startsWith('/') || /[:\\?#\u0000-\u001f\u007f]/u.test(src)) return false;
  try {
    return src.replace(/^\.\//, '').split('/').every((part) => isValidAssetsFolderName(decodeURIComponent(part)));
  } catch { return false; }
}

function containsUnsafeHtml(root: ParentNode, depth: number): boolean {
  if (depth > 64) return true;
  for (const element of root instanceof Element ? [root, ...root.querySelectorAll('*')] : root.querySelectorAll('*')) {
    if (['script', 'base', 'object', 'embed'].includes(element.localName)) return true;
    if (element.localName === 'template' && containsUnsafeHtml((element as HTMLTemplateElement).content, depth + 1)) return true;
    for (const { name, value } of element.attributes) {
      if (/^on[a-z]/i.test(name) || ['srcdoc', 'formaction'].includes(name)) return true;
      if (/^(?:href|src|xlink:href|action|poster|data)$/i.test(name) && isDangerousUrl(value)) return true;
    }
  }
  return false;
}

export function hasUnsafeActiveHtml(raw: string): boolean {
  const fragment = document.createElement('template');
  fragment.innerHTML = raw;
  // Marked can return just an opening tag, with no matching end tag in this token.
  return containsUnsafeHtml(fragment.content, 0);
}

export type EmbedSource = { kind: 'iframe' | 'video' | 'audio'; src: string; title: string };

export function readEmbedSource(raw: string): EmbedSource | null {
  const input = document.createElement('template');
  input.innerHTML = raw;
  const element = input.content.firstElementChild;
  if (!element || input.content.childElementCount !== 1 || !/^(iframe|video|audio)$/.test(element.localName)) return null;
  if ([...input.content.childNodes].some((node) => node !== element && node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) return null;
  if (containsUnsafeHtml(input.content, 0)) return null;
  const kind = element.localName as EmbedSource['kind'];
  const src = (element.getAttribute('src') ?? (kind !== 'iframe' ? element.querySelector(':scope > source[src]')?.getAttribute('src') : null) ?? '').trim();
  if (!src || src.length > 2048 || isDangerousUrl(src)) return null;
  if (/^https?:\/\//i.test(src)) {
    try { const url = new URL(src); if (url.username || url.password) return null; } catch { return null; }
    if (!safeLink(src)) return null;
  } else if (!normalizeRelativeImageSrc(src)) return null;
  return { kind, src, title: (element.getAttribute('title') ?? '').trim().slice(0, 240) };
}

const previewTags = new Set('div section p br h1 h2 h3 h4 h5 h6 strong em b i s del u sub sup mark kbd span a ul ol li dl dt dd blockquote pre code hr figure figcaption table caption thead tbody tfoot tr th td'.split(' '));

/** An inert preview of local HTML: no arbitrary CSS, event handlers, or auto-loaded URLs. */
export function sanitizeStaticHtmlPreview(raw: string): string {
  const input = document.createElement('template');
  const output = document.createElement('template');
  input.innerHTML = raw.slice(0, 256 * 1024);
  function visit(node: Node, to: ParentNode, depth: number) {
    if (node.nodeType === Node.TEXT_NODE) { to.append(node.textContent ?? ''); return; }
    if (depth > 64 || node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.localName;
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || blocked.has(tag)) return;
    if (tag === 'img') { to.append(el.getAttribute('alt') || '[图片]'); return; }
    let inner = to;
    if (previewTags.has(tag)) {
      const safe = document.createElement(tag);
      const color = safeTextColor(el.style.color);
      const align = el.getAttribute('align') || el.style.textAlign;
      if (color) safe.style.color = color;
      if (/^(left|center|right)$/.test(align)) safe.style.textAlign = align;
      if (tag === 'td' || tag === 'th') for (const key of ['colspan', 'rowspan'] as const) {
        const value = el.getAttribute(key);
        if (value && /^[1-9]\d?$/.test(value)) safe.setAttribute(key, value);
      }
      for (const key of ['width', 'height'] as const) {
        const size = safeImageWidth(el.getAttribute(key) ?? '');
        if (size) safe.style[key] = size;
      }
      const href = el.getAttribute('href')?.trim();
      if (tag === 'a' && href && safeLink(href) && !isDangerousUrl(href)) {
        safe.setAttribute('href', href);
        safe.setAttribute('rel', 'noopener noreferrer');
      }
      to.append(safe);
      inner = safe;
    }
    for (const child of el.childNodes) visit(child, inner, depth + 1);
  }
  for (const node of input.content.childNodes) visit(node, output.content, 0);
  return output.innerHTML;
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
      const color = safeTextColor(el.style.color || (tag === 'font' ? el.getAttribute('color') ?? '' : ''));
      if (color && ![...children.children].some((child) => blocks.has(child.localName))) {
        const colored = document.createElement('span');
        colored.setAttribute('data-color', color);
        inner.append(colored);
        inner = colored;
      }
      inner.append(children);
    };
    const replacement = allowed.has(tag) ? tag : wrappers.has(tag) && ![...children.children].some((child) => blocks.has(child.localName)) ? 'p' : null;
    if (!replacement) { markChildren(parent); return; }
    const safe = document.createElement(replacement);
    if (tag === 'a') {
      const href = el.getAttribute('href')?.trim() ?? '';
      if (!safeLink(href) || isDangerousUrl(href)) { markChildren(parent); return; }
      safe.setAttribute('href', href); copyAttribute(el, safe, 'title');
    }
    if (tag === 'img') {
      for (const attr of ['src', 'alt', 'title']) copyAttribute(el, safe, attr);
      const width = safeImageWidth(el.getAttribute('width') || el.style.width || el.style.getPropertyValue('zoom'));
      if (width) safe.setAttribute('data-width', width);
    }
    if (/^(p|h[1-6])$/.test(replacement)) {
      const align = el.getAttribute('align') || el.style.textAlign;
      if (/^(left|center|right)$/.test(align)) safe.setAttribute('data-align', align);
    }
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
