import { Lexer, Marked, Renderer, Tokenizer, type Token, type TokenizerAndRendererExtension, type Tokens } from 'marked';
import TurndownService from 'turndown';
import {
  draftImageSrc, hasUnsafeActiveHtml, isDangerousUrl, isRasterDataUrl, normalizeRelativeImageSrc,
  readEmbedSource, remoteImageSrc, safeFenceLanguage, safeImageWidth, safeLink, safeTextColor,
} from './pasteSanitizer';

function template(html: string): HTMLTemplateElement {
  const result = document.createElement('template');
  result.innerHTML = html;
  return result;
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]!));
const attr = (name: string, value: string): string => ` ${name}="${escapeHtml(value)}"`;
const textEntities = (value: string): string => value.replace(/&(?:#(?:x[\da-f]+|\d+)|[a-z][a-z\d]*);/gi,
  (entity) => template(entity).content.textContent ?? entity);
const block = (type: string, attrs: string, content = ''): string => `<div data-type="${type}"${attrs}>${content}</div>\n`;
const inline = (type: string, attrs: string): string => `<span data-type="${type}"${attrs}></span>`;
const safeInlineTag = /^(?:<\/?(?:sup|sub|mark|u|kbd|strong|em|b|i|s|del)>|<br ?\/?>)$/i;
const safeAlign = /^(left|center|right|justify)$/;
const footnoteId = /^[^\s\[\]\\^:]+$/u;
const calloutKind = /^(note|tip|important|warning|caution)$/;

function safeUrl(value: string, image: boolean): boolean {
  const trimmed = value.trim();
  if (image && (isRasterDataUrl(trimmed) || draftImageSrc.test(trimmed))) return true;
  if (isDangerousUrl(trimmed)) return false;
  if (!image || remoteImageSrc.test(trimmed)) return safeLink(trimmed);
  return normalizeRelativeImageSrc(trimmed) !== null;
}

const networkPath = /^[/\\]{2}/;

/** A local spelling that can be preserved but must never be sent to the loader. */
export function isOutOfScopeLocalImageSrc(value: string): boolean {
  if (/[\p{Cc}<>]/u.test(value)) return false;
  const path = value.trim();
  if (!path || networkPath.test(path) || isDangerousUrl(path)) return false;
  // Older editors store absolute paths as file URLs. Preserve the spelling,
  // but never turn a file URL (or a network share) into an image request.
  if (/^file:\/\/\/(?![\\/])[^\\]+$/i.test(path)) return true;
  const drive = /^[a-z]:/i.test(path);
  const rest = drive ? path.slice(2) : path;
  return !!rest && !rest.includes(':') && (drive || /^[/\\]/.test(path) || path.split(/[/\\]/).includes('..'));
}

type ImageLocation = { src: string; localSrc: string };
type ImageAttributes = ImageLocation & { alt: string; title: string | null; width: string | null };

function imageLocation(value: string, original = value): ImageLocation | null {
  if (networkPath.test(original.trim())) return null;
  if (isOutOfScopeLocalImageSrc(original)) return { src: '', localSrc: original };
  if (isOutOfScopeLocalImageSrc(value)) return { src: '', localSrc: value };
  const candidate = normalizeRelativeImageSrc(value) ?? value;
  if (!safeUrl(candidate, true)) return null;
  try {
    const src = encodeURI(candidate).replace(/%25/g, '%');
    return safeUrl(src, true) ? { src, localSrc: '' } : null;
  } catch { return null; }
}

function inlineDestination(raw: string): string | null {
  const match = Lexer.rules.inline.gfm.link.exec(raw);
  if (!raw.startsWith('![') || match?.[0] !== raw || !match[2]) return null;
  return match[2].startsWith('<') ? match[2].slice(1, -1) : match[2];
}

function markdownImageLocation(token: Tokens.Image): ImageLocation | null {
  const href = textEntities(token.href);
  return imageLocation(href, textEntities(inlineDestination(token.raw) ?? token.href));
}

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

const mathInline = /^\$(?![\s$])((?:\\[^\n]|[^\\$`\n])+?)\$(?![$\d])/u;
function findInlineMath(src: string): RegExpExecArray | undefined {
  const match = mathInline.exec(src);
  if (!match || /\s$/u.test(match[1])) return;
  // A currency amount followed by prose isn't a formula even if another
  // dollar sign appears at its end. Numeric expressions and $42$ still work.
  if (/^\d/u.test(match[1]) && /\s+\p{L}/u.test(match[1]) && !/[=+\-*/^_{}\\]/u.test(match[1])) return;
  return match;
}

const mathBlock = /^ {0,3}\$\$[ \t]*\n([\s\S]*?)(?<=\n) {0,3}\$\$[ \t]*(?=\n|$)/;
const mathSingleLine = /^ {0,3}\$\$([^$\n]+)\$\$[ \t]*(?=\n|$)/;
function findMathBlock(src: string): RegExpExecArray | undefined {
  const match = mathBlock.exec(src) ?? mathSingleLine.exec(src);
  return match?.index === 0 && match[1].trim() ? match : undefined;
}

function lexBlocks(lexer: Lexer, source: string): Token[] {
  const top = lexer.state.top;
  lexer.state.top = true;
  const tokens = lexer.blockTokens(source);
  lexer.state.top = top;
  return tokens;
}

// Only these explicit source forms become editor layout attributes. In particular,
// none of the editor's data-* attributes are accepted from raw Markdown HTML.
function inspectTag(raw: string): Element | null {
  const fragment = template(raw).content;
  return fragment.childElementCount === 1 ? fragment.firstElementChild : null;
}

function readImageTag(raw: string): ImageAttributes | null {
  const image = inspectTag(raw);
  if (image?.localName !== 'img' || !onlyAttributes(image, ['src', 'alt', 'title', 'width', 'style'])) return null;
  const location = imageLocation(image.getAttribute('src') ?? '');
  if (!location) return null;
  const widthAttr = layoutValue(image, 'width', 'width');
  const width = widthAttr ? safeImageWidth(widthAttr) : null;
  if ((image.hasAttribute('width') || image.hasAttribute('style')) && !width) return null;
  return { ...location, alt: image.getAttribute('alt') ?? '', title: image.getAttribute('title'), width };
}

function onlyAttributes(el: Element, allowed: string[]): boolean {
  return [...el.attributes].every(({ name }) => allowed.includes(name));
}

function layoutValue(el: Element, property: string, alternate?: string): string | null {
  const style = el.getAttribute('style');
  const other = alternate ? el.getAttribute(alternate) : null;
  if (style === null) return other?.trim() ?? null;
  if (other !== null) return null;
  const match = /^\s*([a-z-]+)\s*:\s*([^;]+?)\s*;?\s*$/i.exec(style);
  return match?.[1].toLowerCase() === property ? match[2] : null;
}

const imageTag = /^<img(?=\s|\/?>)(?:"[^"]*"|'[^']*'|[^'">])*\/?>/i;
function imageHtml({ src, localSrc, alt, title, width }: ImageAttributes): string {
  const location = localSrc ? attr('data-local-src', localSrc) : attr('src', src);
  return `<img${location}${attr('alt', alt)}${title !== null ? attr('title', title) : ''}${width ? attr('data-width', width) : ''}>`;
}

const detailsOpen = /^ {0,3}<details(?:[ \t]+(open)(?:[ \t]*=[ \t]*(?:"(?:open)?"|'(?:open)?'|open))?)?[ \t]*>/i;
const detailsTagLine = /^ {0,3}<\/details\s*>[ \t]*$/i;
const detailsClose = /<\/details[ \t]*>[ \t]*(?=\n|$)/ig;
const fenceOpening = /^ {0,3}(`{3,}(?!`)(?=[^`]*$)|~{3,})(.*)$/;

function findDetails(src: string): { raw: string; open: boolean; summary: string; body: string } | null {
  const open = detailsOpen.exec(src);
  if (!open) return null;
  const rest = src.slice(open[0].length);
  const summary = /^[ \t\n]*<summary[ \t]*>([^\n]*?)<\/summary[ \t]*>/i.exec(rest);
  if (!summary) return null;
  const afterSummary = rest.slice(summary[0].length);
  let offset = 0;
  let depth = 1;
  let fence = '';
  for (const [index, line] of afterSummary.split('\n').entries()) {
    if (fence) {
      const closeFence = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (closeFence?.[0] === fence[0] && closeFence.length >= fence.length) fence = '';
    } else {
      const code = (index !== 0 || afterSummary.startsWith('\n')) ? fenceOpening.exec(line) : null;
      if (code) fence = code[1];
      else if (detailsOpen.test(line)) depth++;
      // Multiline details close on their own line; the one-line form is also common.
      if (!code && (index === 0 || detailsTagLine.test(line))) {
        detailsClose.lastIndex = 0;
        const closing = detailsClose.exec(line);
        if (closing && --depth === 0) {
          return {
            raw: src.slice(0, open[0].length + summary[0].length + offset + closing.index + closing[0].length),
            open: Boolean(open[1]), summary: summary[1], body: afterSummary.slice(0, offset + closing.index).replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, ''),
          };
        }
      }
    }
    offset += line.length + 1;
  }
  return null;
}

const richExtensions: TokenizerAndRendererExtension[] = [
  {
    name: 'inkloom-definition', level: 'block',
    tokenizer(src, tokens) {
      // Let Marked handle paragraph continuations and footnotes normally.
      if (!/^ {0,3}\[/.test(src) || ['paragraph', 'text'].includes(tokens.at(-1)?.type ?? '')) return;
      const def = this.lexer.options.tokenizer?.def(src);
      if (!def) return;
      const links = this.lexer.tokens.links;
      const duplicate = Object.hasOwn(links, def.tag);
      if (!duplicate) links[def.tag] = { href: def.href, title: def.title };
      return { type: 'inkloom-definition', raw: def.raw, tag: def.tag, duplicate, used: references(this.lexer) };
    },
    renderer(token) {
      // The first definition of an actual link is already serialized inline.
      if (!token.duplicate && token.used.has(token.tag)) return '';
      return block('source-fragment', attr('data-raw', token.raw.replace(/\n+$/, '')));
    },
  },
  inlineFormat('mark', /(?<!=)==(?!=)/u, /^==([^=\s](?:[^=\n]*?[^=\s])?)==(?!=)/u),
  inlineFormat('sup', /(?<!\^)\^(?!\^)/u, /^\^([^\^\s](?:[^\^\n]*?[^\^\s])?)\^(?!\^)/u),
  inlineFormat('sub', /(?<!~)~(?!~)/u, /^~([^~\s](?:[^~\n]*?[^~\s])?)~(?!~)/u),
  {
    name: 'inkloom-math-inline', level: 'inline',
    start(src) { return src.search(/(?<!\$)\$(?![\s$])/u); },
    tokenizer(src, tokens) {
      if (tokens.at(-1)?.type === 'text' && tokens.at(-1)?.raw.endsWith('$')) return;
      const match = findInlineMath(src);
      if (match) return { type: 'inkloom-math-inline', raw: match[0], tex: match[1] };
    },
    renderer(token) { return inline('math-inline', attr('data-tex', token.tex)); },
  },
  {
    name: 'inkloom-math-block', level: 'block',
    start(src) { return src.search(/(?<=\n) {0,3}\$\$(?=[^$])/u); },
    tokenizer(src) {
      if (!/^ {0,3}\$\$/.test(src)) return;
      const match = findMathBlock(src);
      if (match) return { type: 'inkloom-math-block', raw: match[0], tex: match[1].replace(/\n$/, '') };
    },
    renderer(token) { return block('math-block', attr('data-tex', token.tex)); },
  },
  {
    name: 'inkloom-footnote-ref', level: 'inline',
    start(src) { return src.indexOf('[^'); },
    tokenizer(src) {
      const match = /^\[\^([^\s\[\]\\^:]+)\](?!\()/u.exec(src);
      if (match) return { type: 'inkloom-footnote-ref', raw: match[0], id: match[1] };
    },
    renderer(token) { return `<sup data-type="footnote-ref"${attr('data-id', token.id)}></sup>`; },
  },
  {
    name: 'inkloom-footnote-def', level: 'block', childTokens: ['tokens'],
    start(src) { return src.search(/(?<=\n) {0,3}\[\^[^\s\[\]\\^:]+\]:/u); },
    tokenizer(src) {
      const first = /^ {0,3}\[\^([^\s\[\]\\^:]+)\]:[ \t]*([^\n]*)/u.exec(src);
      if (!first) return;
      let raw = first[0];
      const body = [first[2]];
      const continuation = /^(\n(?:[ \t]*\n)*)(?: {4}|\t)([^\n]*)/;
      let match: RegExpExecArray | null;
      while ((match = continuation.exec(src.slice(raw.length)))) {
        raw += match[0];
        body.push(...match[1].split('\n').slice(1, -1), match[2]);
      }
      return { type: 'inkloom-footnote-def', raw, id: first[1], tokens: lexBlocks(this.lexer, body.join('\n')) };
    },
    renderer(token) { return block('footnote-def', attr('data-id', token.id), this.parser.parse(token.tokens ?? []) || '<p></p>'); },
  },
  {
    name: 'inkloom-callout', level: 'block', childTokens: ['tokens'],
    tokenizer(src) {
      const first = /^ {0,3}>[ \t]?\[!([a-z]+)\](?:[ \t]+([^\n]*))?(?=\n|$)/i.exec(src);
      if (!first || !calloutKind.test(first[1].toLowerCase())) return;
      let raw = first[0];
      const body: string[] = [];
      let line: RegExpExecArray | null;
      while ((line = /^\n {0,3}>[ \t]?([^\n]*)/.exec(src.slice(raw.length)))) {
        raw += line[0];
        body.push(line[1]);
      }
      return {
        type: 'inkloom-callout', raw, kind: first[1].toLowerCase(), title: first[2]?.trim() ?? '',
        tokens: lexBlocks(this.lexer, body.join('\n')),
      };
    },
    renderer(token) {
      return block('callout', attr('data-callout', token.kind) + attr('data-title', token.title), this.parser.parse(token.tokens ?? []) || '<p></p>');
    },
  },
  {
    name: 'inkloom-details', level: 'block', childTokens: ['summary', 'tokens'],
    tokenizer(src) {
      const detail = findDetails(src);
      if (detail) return {
        type: 'inkloom-details', raw: detail.raw, open: detail.open, summary: this.lexer.inline(detail.summary), tokens: lexBlocks(this.lexer, detail.body),
      };
    },
    renderer(token) {
      const summary = this.parser.parseInline(token.summary);
      return `<details data-type="details"${attr('data-open', String(token.open))}><summary data-type="details-summary">${summary}</summary>${this.parser.parse(token.tokens ?? []) || '<p></p>'}</details>\n`;
    },
  },
  {
    name: 'inkloom-media-html', level: 'block',
    tokenizer(src) {
      // CommonMark's generic HTML block rule doesn't always recognize a
      // complete <audio>/<video> element written on one line.
      if (!/^ {0,3}<(?:iframe|video|audio)(?=\s|>)/i.test(src)) return;
      const match = /^ {0,3}<(iframe|video|audio)(?:"[^"]*"|'[^']*'|[^'">])*?>[\s\S]*?<\/\1\s*>[ \t]*(?=\n|$)/i.exec(src);
      if (match) return { type: 'html', raw: match[0], text: match[0], block: true, pre: false };
    },
  },
  {
    name: 'inkloom-html-comment-block', level: 'block',
    tokenizer(src) {
      const match = /^ {0,3}<!--[\s\S]*?-->(?=[ \t]*(?:\n|$))/.exec(src);
      if (match) return { type: 'inkloom-html-comment-block', raw: match[0] };
    },
    renderer(token) { return block('html-comment', attr('data-raw', token.raw.replace(/\n$/, ''))); },
  },
  {
    name: 'inkloom-html-comment-inline', level: 'inline',
    start(src) { return src.indexOf('<!--'); },
    tokenizer(src) {
      const match = /^<!--[\s\S]*?-->/.exec(src);
      if (match) return { type: 'inkloom-html-comment-inline', raw: match[0] };
    },
    renderer(token) { return inline('html-comment', attr('data-raw', token.raw)); },
  },
  {
    name: 'inkloom-inline-color', level: 'inline', childTokens: ['tokens'],
    start(src) { return src.search(/<(?:span|font|strong|b)\s/i); },
    tokenizer(src) {
      const match = /^(<(span|font|strong|b)(?=\s)(?:"[^"]*"|'[^']*'|[^'">])+>)([^\n]*?)<\/\2\s*>/i.exec(src);
      if (!match || /<(?:span|font|strong|b)(?=\s|>)/i.test(match[3])) return;
      const el = inspectTag(`${match[1]}</${match[2]}>`);
      if (!el) return;
      const legacy = el.localName === 'font';
      if (!onlyAttributes(el, legacy ? ['color'] : ['style'])) return;
      const color = safeTextColor((legacy ? el.getAttribute('color') : layoutValue(el, 'color')) ?? '');
      if (color) return { type: 'inkloom-inline-color', raw: match[0], color, bold: /^(strong|b)$/.test(el.localName), tokens: this.lexer.inlineTokens(match[3]) };
    },
    renderer(token) {
      const span = `<span${attr('data-color', token.color)}>${this.parser.parseInline(token.tokens ?? [])}</span>`;
      return token.bold ? `<strong>${span}</strong>` : span;
    },
  },
  {
    name: 'inkloom-aligned-text', level: 'block', childTokens: ['tokens'],
    tokenizer(src) {
      const match = /^ {0,3}(<(p|h[1-6]|center)(?=\s|>)(?:"[^"]*"|'[^']*'|[^'">])*>)([^\n]*?)<\/\2\s*>[ \t]*(?=\n|$)/i.exec(src);
      if (!match) return;
      const tag = match[2].toLowerCase();
      // Do not reinterpret nested/foreign blocks as an aligned text paragraph.
      if (/<\/?(?:p|h[1-6]|center|div|ul|ol|li|blockquote|pre|table|details)(?=\s|>)/i.test(match[3])) return;
      const el = inspectTag(`${match[1]}</${tag}>`);
      const legacy = tag === 'center';
      if (!el || !onlyAttributes(el, legacy ? [] : ['align', 'style'])) return;
      const align = legacy ? 'center' : layoutValue(el, 'text-align', 'align')?.toLowerCase() ?? '';
      if (safeAlign.test(align)) return { type: 'inkloom-aligned-text', raw: match[0], tag: legacy ? 'p' : tag, align, tokens: this.lexer.inline(match[3]) };
    },
    renderer(token) { return `<${token.tag}${attr('data-align', token.align)}>${this.parser.parseInline(token.tokens ?? [])}</${token.tag}>\n`; },
  },
];

// Keep Marked's own CommonMark reference parsing. Record which definitions would
// disappear: a consumed first definition may normalize to an inline link, but an
// unused or duplicate definition still belongs to the source document.
const baseTokenizer = new Tokenizer();
const referenceUsage = new WeakMap<Lexer['tokens'], Set<string>>();
function references(lexer: Lexer) {
  let state = referenceUsage.get(lexer.tokens);
  if (!state) {
    state = new Set<string>();
    referenceUsage.set(lexer.tokens, state);
  }
  return state;
}

const markdownParser = new Marked({
  gfm: true,
  extensions: richExtensions,
  tokenizer: {
    tag(src) {
      const token = baseTokenizer.tag.call(this, src);
      // Marked normally trusts the text inside inline pre/script tags. Their
      // raw markup is not rendered by this codec, so the text must stay escaped.
      this.lexer.state.inRawBlock = false;
      return token;
    },
    def(src) {
      const token = baseTokenizer.def.call(this, src);
      if (token) {
        const source = this.rules.block.def.exec(src)?.[2]?.replace(/^<([^>]*)>$/, '$1');
        // Marked unescapes punctuation in destinations. A doubled leading
        // backslash in a definition must not become a single local root.
        if (source && (networkPath.test(source) || isOutOfScopeLocalImageSrc(source))) token.href = source;
      }
      return token;
    },
    reflink(src, links) {
      const token = baseTokenizer.reflink.call(this, src, links);
      if (token?.type === 'link' || token?.type === 'image') {
        const match = this.rules.inline.reflink.exec(src) ?? this.rules.inline.nolink.exec(src);
        if (match) references(this.lexer).add((match[2] || match[1]).toLowerCase().replace(/[ \t\n]+/g, ' '));
      }
      return token;
    },
  },
});

function readDocumentFrontmatter(markdown: string): RegExpExecArray | null {
  // Read frontmatter before lexing anything. An HR later in the document, or a
  // fence containing these lines, must never become document metadata.
  if (!markdown.startsWith('---')) return null;
  return /^---[ \t]*\r?\n([\s\S]*?)(?<=\n)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(markdown);
}

export function hasDocumentFrontmatter(markdown: string): boolean {
  return readDocumentFrontmatter(markdown.replace(/^\uFEFF/, '')) !== null;
}

function lexMarkdown(input: string) {
  const markdown = input.replace(/^\uFEFF/, '');
  const frontmatter = readDocumentFrontmatter(markdown);
  const tokens = markdownParser.lexer(frontmatter ? markdown.slice(frontmatter[0].length) : markdown);
  return { tokens, yaml: frontmatter ? frontmatter[1].replace(/\r?\n$/, '') : null };
}

function classifyHtml(token: Tokens.HTML | Tokens.Tag) {
  const raw = token.raw.replace(/\n+$/, '');
  if (!token.block && safeInlineTag.test(raw)) return { kind: 'inline' as const, raw };
  const match = imageTag.exec(raw.trim());
  if (match?.[0] === raw.trim()) {
    const image = readImageTag(match[0]);
    if (image) return { kind: 'image' as const, image };
    const original = inspectTag(match[0])?.getAttribute('src');
    if (original && !imageLocation(original)) return { kind: 'unsupported' as const, raw };
  }
  if (token.block) {
    const embed = readEmbedSource(raw);
    if (embed) return { kind: 'embed' as const, raw, embed };
    if (!hasUnsafeActiveHtml(raw)) return { kind: 'raw' as const, raw };
  } else if (!hasUnsafeActiveHtml(raw) && !/\sstyle\s*=/i.test(raw)) {
    // Technical prose often discusses XML, Vue components or HTML controls.
    // Display the literal spelling without handing the tag to the browser.
    return { kind: 'literal' as const, raw };
  }
  return { kind: 'unsupported' as const, raw };
}

function fenceInfo(value?: string) {
  const [, language = '', meta = ''] = /^\s*(\S+)(?:[ \t]+(.*))?$/.exec(value?.trim() ?? '') ?? [];
  return { language, meta };
}

export function richTextIssue(markdown: string): string | null {
  const { tokens } = lexMarkdown(markdown);
  let issue: string | null = null;
  const altText = new WeakSet<Token>();
  markdownParser.walkTokens(tokens, (token) => {
    if (issue || altText.has(token)) return;
    if (token.type === 'image') {
      markdownParser.walkTokens(token.tokens ?? [], (child) => { altText.add(child); });
      if (!markdownImageLocation(token as Tokens.Image)) issue = '图片地址无效或不允许加载';
    }
    if (token.type === 'link' && !safeUrl(token.href, false)) issue = '链接地址无效或协议不受支持';
    if (token.type === 'html' && classifyHtml(token as Tokens.HTML).kind === 'unsupported') {
      issue = hasUnsafeActiveHtml(token.raw) ? 'HTML 含脚本、事件属性或不安全地址' : 'HTML 标签含无法保留的属性或样式';
    }
    if (issue) {
      const source = markdown.replace(/\r\n?/g, '\n');
      const offset = source.indexOf(token.raw);
      if (offset >= 0 && offset === source.lastIndexOf(token.raw)) issue = `第 ${source.slice(0, offset).split('\n').length} 行：${issue}`;
    }
  });
  return issue;
}

export function richTextSupported(markdown: string): boolean {
  return richTextIssue(markdown) === null;
}

function imageAltText(tokens: Token[]): string {
  return tokens.map((token) => {
    if (token.type === 'br') return '\n';
    if ('tokens' in token && token.tokens?.length) return imageAltText(token.tokens);
    if (token.type === 'html' || token.type === 'codespan' || token.type === 'escape' || token.type.startsWith('inkloom-')) {
      return token.type === 'codespan' || token.type === 'escape' ? token.text : token.raw;
    }
    return textEntities('text' in token ? token.text : token.raw);
  }).join('');
}

export function markdownToHtml(markdown: string, editorContent = false): string {
  const { tokens, yaml } = lexMarkdown(markdown);
  const renderer = new Renderer();
  const tagPairs = new Map<string, boolean[]>();
  renderer.code = ({ lang, text }) => {
    const { language, meta } = fenceInfo(lang);
    const label = safeFenceLanguage.test(language) ? attr('class', `language-${language}`) : '';
    const source = editorContent ? text : `${text.replace(/\n$/, '')}\n`;
    const info = label ? meta : lang?.trim();
    return `<pre><code${label}${info ? attr('data-meta', info) : ''}>${escapeHtml(source)}</code></pre>\n`;
  };
  renderer.html = (token) => {
    const html = classifyHtml(token);
    // A decorated opener such as <strong class="example"> is source text.
    // Keep its closing tag as text too, including around nested bold marks.
    if (html.kind === 'inline' || html.kind === 'literal') {
      const tag = /^<(\/?)([a-z]+)(?=\s|>)/i.exec(html.raw);
      if (tag && safeInlineTag.test(`</${tag[2]}>`) && !/\/>$/.test(html.raw)) {
        const name = tag[2].toLowerCase();
        const stack = tagPairs.get(name) ?? [];
        if (!tag[1]) {
          stack.push(html.kind === 'literal');
          tagPairs.set(name, stack);
        } else if (stack.pop()) return editorContent ? inline('source-fragment', attr('data-raw', html.raw)) : escapeHtml(html.raw);
      }
    }
    switch (html.kind) {
      case 'inline': return html.raw;
      case 'literal': return editorContent ? inline('source-fragment', attr('data-raw', html.raw)) : escapeHtml(html.raw);
      case 'image': return token.block ? `<p>${imageHtml(html.image)}</p>\n` : imageHtml(html.image);
      case 'raw': return block('raw-html', attr('data-raw', html.raw));
      case 'embed': return block('embed-block', attr('data-raw', html.raw) + attr('data-kind', html.embed.kind) + attr('data-src', html.embed.src) + attr('data-title', html.embed.title));
      case 'unsupported': return !token.block && !hasUnsafeActiveHtml(html.raw) ? escapeHtml(html.raw) : '';
    }
  };
  renderer.link = function (token) {
    return safeUrl(token.href, false) ? Renderer.prototype.link.call(this, token) : this.parser.parseInline(token.tokens);
  };
  renderer.image = (token) => {
    // A Marked extension token can render HTML even in a TextRenderer. Do not
    // interpolate that output into an attribute; collect labels as text only.
    const alt = imageAltText(token.tokens ?? []) || textEntities(token.text);
    const location = markdownImageLocation(token);
    return location ? imageHtml({ ...location, alt, title: token.title ? textEntities(token.title) : null, width: null }) : escapeHtml(alt);
  };
  renderer.listitem = function (item) {
    if (!item.task) return Renderer.prototype.listitem.call(this, item);
    // Ordered tasks share the same <ol> with ordinary items. An inline
    // checkbox keeps the list's start value, numbering and nesting intact.
    const checked = attr('data-checked', String(Boolean(item.checked)));
    const marker = inline('ordered-task', checked);
    const body = this.parser.parse(item.tokens, Boolean(item.loose));
    return `<li${checked}>${body.startsWith('<p>') ? `<p>${marker}${body.slice(3)}` : marker + body}</li>\n`;
  };
  renderer.list = function (list) {
    if (list.ordered || !list.items.some((item) => item.task)) return Renderer.prototype.list.call(this, list);
    // TaskList and BulletList are distinct editor schemas. Keep consecutive
    // runs of each type, instead of coercing ordinary bullets into tasks.
    const groups: Tokens.ListItem[][] = [];
    for (const item of list.items) {
      const last = groups.at(-1);
      if (last && Boolean(last[0].task) === Boolean(item.task)) last.push(item);
      else groups.push([item]);
    }
    return groups.map((items) => {
      if (!items[0].task) return Renderer.prototype.list.call(this, { ...list, items });
      const body = items.map((item) => `<li data-type="taskItem"${attr('data-checked', String(Boolean(item.checked)))}>${this.parser.parse(item.tokens, Boolean(item.loose)) || '<p></p>'}</li>\n`).join('');
      return `<ul data-type="taskList">\n${body}</ul>\n`;
    }).join('');
  };

  const prefix = yaml === null ? '' : block('frontmatter', attr('data-raw', yaml));
  const root = template(prefix + markdownParser.parser(tokens, { ...markdownParser.defaults, renderer }));
  // Defense in depth for href/src after HTML entity decoding. All other output
  // above is generated by Marked, fixed markup, or escaped inert attributes.
  for (const node of root.content.querySelectorAll('a[href], img[src]')) {
    const key = node.localName === 'img' ? 'src' : 'href';
    if (!safeUrl(node.getAttribute(key) ?? '', key === 'src')) node.removeAttribute(key);
  }
  // Previews must never contain live form controls.
  for (const checkbox of root.content.querySelectorAll('input')) checkbox.remove();
  return root.innerHTML;
}

function imageTokenSource(token: Token): string | null {
  if (token.type === 'image') return textEntities(token.href);
  if (token.type === 'html' && /^\s*<img(?=\s|\/?>)/i.test(token.raw)) {
    const html = classifyHtml(token as Tokens.HTML | Tokens.Tag);
    if (html.kind === 'image') return html.image.src;
  }
  return null;
}

function eachDocumentImage(markdown: string, visitor: (token: Token, source: string) => void) {
  const alternativeText = new WeakSet<Token>();
  markdownParser.walkTokens(lexMarkdown(markdown).tokens, (token) => {
    if (alternativeText.has(token)) return;
    if (token.type === 'image') {
      markdownParser.walkTokens(token.tokens ?? [], (child) => { alternativeText.add(child); });
    }
    const source = imageTokenSource(token);
    if (source) visitor(token, source);
  });
}

export function extractDraftImageTokens(markdown: string): string[] {
  const tokens = new Set<string>();
  eachDocumentImage(markdown, (_, src) => {
    const match = draftImageSrc.exec(src);
    if (match) tokens.add(match[1]);
  });
  return [...tokens];
}

/** Whether a used draft cannot be rewritten by the native inline span scanner. */
export function hasNonInlineDraftImage(markdown: string): boolean {
  let nonInline = false;
  eachDocumentImage(markdown, (token, src) => {
    if (draftImageSrc.test(src) && (token.type !== 'image' || /[\r\n]/.test(token.raw) || inlineDestination(token.raw) !== src)) nonInline = true;
  });
  return nonInline;
}

export function replaceImageDestinations(markdown: string, mapping: Record<string, string>): string {
  const tokenPattern = /inkloom-draft:\/\/[a-z\d._-]+/gi;
  const lowercase = markdown.toLowerCase();
  let prefix = 'codec-destination-';
  while (lowercase.includes(`inkloom-draft://${prefix}`)) prefix = `x-${prefix}`;
  const candidates: { id: string; start: number; end: number; next: string }[] = [];
  // Give each occurrence a distinct valid draft URL and lex once. This keeps
  // source offsets intact and excludes examples in code, comments, and YAML.
  const marked = markdown.replace(tokenPattern, (src: string, start: number) => {
    if (!Object.hasOwn(mapping, src)) return src;
    const next = normalizeRelativeImageSrc(mapping[src]);
    if (!next) return src;
    let formatted: string;
    try {
      formatted = encodeURI(next).replace(/%25/g, '%').replace(/[ ()\[\]&|`']/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    } catch { return src; }
    const id = `${prefix}${candidates.length}`;
    candidates.push({ id, start, end: start + src.length, next: formatted });
    return `inkloom-draft://${id}`;
  });
  if (!candidates.length) return markdown;
  const used = new Set(extractDraftImageTokens(marked));
  let out = '';
  let cursor = 0;
  for (const { id, start, end, next } of candidates) {
    if (!used.has(id)) continue;
    out += markdown.slice(cursor, start) + next;
    cursor = end;
  }
  return out + markdown.slice(cursor);
}

const wrappedBlock = (content: string): string => `\n\n${content}\n\n`;
function serializeFence(code: Element): string {
  const label = code.getAttribute('class')?.match(/(?:^|\s)language-(\S+)/)?.[1] ?? '';
  const language = safeFenceLanguage.test(label) ? label : '';
  const meta = (code.getAttribute('data-meta') ?? '').replace(/[\r\n]/g, ' ').trim();
  const text = (code.textContent ?? '').replace(/\n$/, '');
  const delimiter = meta.includes('`') ? '~' : '`';
  let size = 3;
  for (const [match] of text.matchAll(new RegExp(`^ {0,3}${delimiter}{3,}`, 'gm'))) {
    size = Math.max(size, match.trimStart().length + 1);
  }
  const fence = delimiter.repeat(size);
  return wrappedBlock(`${fence}${[language, meta].filter(Boolean).join(' ')}\n${text}${text ? '\n' : ''}${fence}`);
}

const markdownRules = new TurndownService({
  headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*',
  blankReplacement: (_, node) => {
    if (node.localName === 'pre' && node.firstElementChild?.localName === 'code') return serializeFence(node.firstElementChild);
    if (node.localName === 'summary' && node.dataset.type === 'details-summary') return wrappedBlock('<summary></summary>');
    return '\n\n';
  },
});
const defaultEscape = markdownRules.escape.bind(markdownRules);
markdownRules.escape = (source) => {
  // An escaped dollar (or HTML entity) becomes plain editor text. Do not turn
  // that literal text into math on the next conversion.
  const pieces = defaultEscape(source).split(/(\$+)/u);
  for (let i = 1; i < pieces.length; i += 2) {
    if (pieces[i].length === 1 && findInlineMath(pieces.slice(i, i + 4).join(''))) pieces[i] = '\\$';
  }
  return pieces.join('');
};
markdownRules.addRule('strikethrough', {
  filter: ['del', 's'],
  replacement: (content) => `~~${content}~~`,
});
for (const [tag, [open, close]] of Object.entries({ mark: ['==', '=='], sup: ['^', '^'], sub: ['~', '~'], u: ['<u>', '</u>'], kbd: ['<kbd>', '</kbd>'] })) {
  markdownRules.addRule(`inkloom-${tag}`, {
    filter: (node) => node.localName === tag,
    replacement: (content) => `${open}${content}${close}`,
  });
}
markdownRules.addRule('taskMarker', {
  filter: (node) => node.nodeName === 'INPUT' && node.getAttribute('type') === 'checkbox',
  replacement: (_, node) => node.hasAttribute('checked') ? '[x] ' : '[ ] ',
});
markdownRules.addRule('fence-info', {
  filter: (node) => node.localName === 'pre' && node.firstElementChild?.localName === 'code',
  replacement: (_, node) => serializeFence(node.firstElementChild!),
});

const sourceAtoms = new Set(['frontmatter', 'raw-html', 'embed-block', 'html-comment', 'source-fragment', 'math-block', 'math-inline', 'footnote-ref']);
markdownRules.addRule('source-atoms', {
  filter: (node) => sourceAtoms.has(node.dataset.type ?? ''),
  replacement: (_, node) => {
    const raw = node.dataset.raw ?? '';
    const tex = node.dataset.tex ?? '';
    const id = node.dataset.id ?? '';
    switch (node.dataset.type) {
      case 'frontmatter': return wrappedBlock(`---\n${raw ? `${raw}\n` : ''}---`);
      case 'raw-html': case 'embed-block': return wrappedBlock(raw);
      case 'source-fragment': case 'html-comment': return node.localName === 'span' ? raw : wrappedBlock(raw);
      case 'math-block': return wrappedBlock(`$$\n${tex}\n$$`);
      case 'math-inline': return `$${tex}$`;
      case 'footnote-ref': return footnoteId.test(id) ? `[^${id}]` : '';
      default: return '';
    }
  },
});
markdownRules.addRule('footnote-def', {
  filter: (node) => node.dataset.type === 'footnote-def',
  replacement: (content, node) => {
    const id = node.dataset.id ?? '';
    const [first, ...rest] = content.trim().split('\n');
    const lines = first.startsWith('```') || first.startsWith('~~~') || first === '$$' ? ['', first, ...rest] : [first, ...rest];
    return footnoteId.test(id) ? wrappedBlock(`[^${id}]:${lines[0] ? ` ${lines[0]}` : ''}${lines.slice(1).map((line) => `\n${line ? `    ${line}` : ''}`).join('')}`) : content;
  },
});
markdownRules.addRule('callouts', {
  filter: (node) => node.dataset.type === 'callout',
  replacement: (content, node) => {
    const kind = node.dataset.callout ?? '';
    if (!calloutKind.test(kind)) return content;
    const title = node.dataset.title?.replace(/[\r\n]/g, ' ').trim();
    const body = content.trim();
    return wrappedBlock(`> [!${kind.toUpperCase()}]${title ? ` ${title}` : ''}${body ? `\n${body.split('\n').map((line) => line ? `> ${line}` : '>').join('\n')}` : ''}`);
  },
});
markdownRules.addRule('details-summary', {
  filter: (node) => node.localName === 'summary' && node.dataset.type === 'details-summary',
  replacement: (content) => wrappedBlock(`<summary>${content.replace(/\n/g, ' ')}</summary>`),
});
markdownRules.addRule('details', {
  filter: (node) => node.localName === 'details' && node.dataset.type === 'details',
  replacement: (content, node) => wrappedBlock(`<details${node.dataset.open === 'true' ? ' open' : ''}>\n${content.trim()}\n</details>`),
});
markdownRules.addRule('color', {
  filter: (node) => node.localName === 'span' && Boolean(safeTextColor(node.dataset.color ?? '')),
  replacement: (content, node) => `<span style="color: ${escapeHtml(safeTextColor(node.dataset.color ?? '')!)}">${content}</span>`,
});
markdownRules.addRule('alignment', {
  filter: (node) => /^(p|h[1-6])$/.test(node.localName) && safeAlign.test(node.dataset.align ?? ''),
  replacement: (content, node) => wrappedBlock(`<${node.localName} style="text-align: ${node.dataset.align}">${content.replace(/\n/g, ' ')}</${node.localName}>`),
});
markdownRules.addRule('images', {
  filter: 'img',
  replacement: (_, node) => {
    const local = node.dataset.localSrc ?? '';
    const src = isOutOfScopeLocalImageSrc(local) ? local : (node.getAttribute('src') ?? '');
    const originalAlt = node.getAttribute('alt') ?? '';
    const originalTitle = node.getAttribute('title');
    const width = safeImageWidth(node.dataset.width ?? '');
    if (width && src) return `<img${attr('src', src)}${attr('alt', originalAlt)}${originalTitle !== null ? attr('title', originalTitle) : ''}${attr('width', width)}>`;
    const alt = originalAlt.replace(/[\r\n]/g, ' ').replace(/[\\[\]]/g, '\\$&');
    const title = originalTitle?.replace(/[\r\n]/g, ' ').replace(/[\\"]/g, '\\$&');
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
    return wrappedBlock([asRow(cells[0]), asRow(separators), ...cells.slice(1).map(asRow)].join('\n'));
  },
});

export function htmlToMarkdown(html: string, editorContent = false): string {
  const root = template(html);
  for (const task of root.content.querySelectorAll('span[data-type="ordered-task"]')) {
    const marker = document.createElement('input');
    marker.type = 'checkbox';
    marker.defaultChecked = task.getAttribute('data-checked') === 'true';
    task.replaceWith(marker);
  }
  if (editorContent) {
    // The editor stores the exact body; the serialization rule removes one
    // presentation newline, so supply it without trimming a real blank line.
    for (const code of root.content.querySelectorAll('pre > code')) code.append('\n');
  }
  // Turndown detects whitespace-only elements before applying custom rules,
  // even when they're inside a paragraph. Mark this detached copy only.
  for (const node of root.content.querySelectorAll<HTMLElement>('[data-type]')) {
    const type = node.dataset.type ?? '';
    if (sourceAtoms.has(type) || ((type === 'callout' || type === 'footnote-def' || type === 'details') && !node.textContent?.trim())) {
      // A void element makes the node nonblank and has no Markdown output.
      node.append(document.createElement('input'));
    }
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
