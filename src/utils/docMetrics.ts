import { DOMSerializer, Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { countWords, extractHeadings, type Heading } from './markdown';
import { htmlToMarkdown } from './markdownCodec';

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
