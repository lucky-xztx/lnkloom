import { DOMSerializer, Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { marked } from 'marked';
import { countWords, extractHeadings, visitContent, type Heading } from './markdown';
import { hasDocumentFrontmatter, htmlToMarkdown } from './markdownCodec';
import { sanitizeStaticHtmlPreview } from './pasteSanitizer';

export interface RichMetrics { wordCount: number; headings: Heading[] }
interface BlockMetrics { words: number; heading: Heading | null }
const blocks = new WeakMap<PMNode, BlockMetrics>();
const serializers = new WeakMap<Schema, DOMSerializer>();

function readBlock(node: PMNode): BlockMetrics {
  const cached = blocks.get(node);
  if (cached) return cached;
  const quick = simpleBlock(node);
  if (quick) { blocks.set(node, quick); return quick; }
  let serializer = serializers.get(node.type.schema);
  if (!serializer) {
    serializer = DOMSerializer.fromSchema(node.type.schema);
    serializers.set(node.type.schema, serializer);
  }
  const container = document.createElement('div');
  serializer.serializeFragment(Fragment.from(node), { document }, container);
  // Count the same Markdown as the former full serialization, including links and list numbers.
  const markdown = htmlToMarkdown(container.innerHTML, true);
  const result = { words: countWords(markdown), heading: node.type.name === 'heading' ? extractHeadings(markdown)[0] ?? null : null };
  blocks.set(node, result);
  return result;
}

function simpleBlock(node: PMNode): BlockMetrics | undefined {
  const type = node.type.name;
  if (type === 'frontmatter' || type === 'htmlComment' || type === 'htmlCommentInline') return { words: 0, heading: null };
  if (type === 'mathBlock' || type === 'mathInline') return { words: countWords(String(node.attrs.tex ?? '')), heading: null };
  if (type === 'embedBlock') return { words: countWords(String(node.attrs.title || node.attrs.src || '')), heading: null };
  if (type === 'rawHtml') {
    const root = document.createElement('template');
    root.innerHTML = sanitizeStaticHtmlPreview(String(node.attrs.raw ?? ''));
    return { words: countWords(root.content.textContent ?? ''), heading: null };
  }
  if (type === 'callout' || type === 'details' || type === 'footnoteDef') {
    let words = type === 'callout' ? countWords(String(node.attrs.title ?? '')) : 0;
    node.forEach((child) => { words += readBlock(child).words; });
    return { words, heading: null };
  }
  if (type === 'detailsSummary') return { words: countWords(node.textContent), heading: null };
  if (type === 'codeBlock') {
    const language: unknown = node.attrs.language;
    if (language !== null && language !== undefined && typeof language !== 'string') return;
    const info = typeof language === 'string' ? language.trim().split(/\s+/, 1)[0] : '';
    return { words: countWords(info) + countWords(node.textContent), heading: null };
  }
  if (type !== 'paragraph' && type !== 'heading') return;
  let plain = true;
  node.forEach((child) => { if (!child.isText || child.marks.length) plain = false; });
  if (!plain) return;
  const text = node.textContent;
  if (type === 'paragraph') return { words: countWords(text), heading: null };
  const label = text.trim();
  // Preserve escaped punctuation and whitespace-normalized labels through the codec.
  if (!label || /[\\`*_\[\]#~<>!&]|\s{2,}|[\t\r\n]/.test(label)) return;
  return { words: countWords(text), heading: { level: Number(node.attrs.level), text: label, line: 1 } };
}

export function computeRichMetrics(doc: PMNode): RichMetrics {
  const headings: Heading[] = [];
  let wordCount = 0;
  doc.forEach((child) => {
    const block = readBlock(child);
    wordCount += block.words;
    if (block.heading) headings.push(block.heading);
  });
  return { wordCount, headings };
}

export interface DocumentStats {
  words: number;
  chars: number;
  charsNoSpaces: number;
  lines: number;
  paragraphs: number;
  headings: number;
  codeBlocks: number;
  readingMinutes: number;
}

export function estimateReadingMinutes(words: number): number {
  return words > 0 ? Math.ceil(words / 300) : 0;
}

/** Calculate a snapshot only when the user asks; the status bar remains incremental. */
export function computeDocumentStats(markdown: string): DocumentStats {
  const text = markdown.replace(/^\uFEFF/u, '').replace(/\r\n?/g, '\n');
  let chars = 0, charsNoSpaces = 0, lines = text ? 1 : 0;
  for (const point of text) {
    chars++;
    if (point === '\n') lines++;
    if (!/\s/u.test(point)) charsNoSpaces++;
  }
  let paragraphs = 0, headings = 0, codeBlocks = 0;
  // Count source characters/lines including the metadata, but do not consider YAML a prose block.
  const body = hasDocumentFrontmatter(text) ? text.replace(/^---[^\n]*\n[\s\S]*?^(?:---|\.\.\.)[ \t]*(?:\n|$)/m, '') : text;
  visitContent(marked.lexer(body), (token) => {
    if (token.type === 'paragraph') paragraphs++;
    else if (token.type === 'heading') headings++;
    else if (token.type === 'code') codeBlocks++;
  });
  const words = countWords(text);
  return { words, chars, charsNoSpaces, lines, paragraphs, headings, codeBlocks, readingMinutes: estimateReadingMinutes(words) };
}
