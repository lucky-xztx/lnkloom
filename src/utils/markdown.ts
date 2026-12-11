import { marked } from 'marked';
import type { LineEnding } from '../types/settings';

export interface Heading { level: number; text: string; line: number }

export function extractHeadings(markdown: string): Heading[] {
  const headings: Heading[] = [];
  let line = 1;
  for (const token of marked.lexer(markdown)) {
    if (token.type === 'heading') headings.push({ level: token.depth, text: token.text, line });
    line += token.raw.match(/\n/g)?.length ?? 0;
  }
  return headings;
}

export function countWords(markdown: string): number {
  const han = markdown.match(/\p{Script=Han}/gu)?.length ?? 0;
  const other = markdown.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return han + other;
}

export function formatForSave(content: string, previous: string, lineEnding: LineEnding): string {
  if (lineEnding === 'preserve' && content === previous) return content;
  const newline = lineEnding === 'crlf' || (lineEnding === 'preserve' && (previous.match(/\r\n|\r|\n/)?.[0] === '\r\n')) ? '\r\n' : '\n';
  const result = content.replace(/\r\n|\r|\n/g, newline);
  return previous.startsWith('\uFEFF') && !result.startsWith('\uFEFF') ? `\uFEFF${result}` : result;
}
