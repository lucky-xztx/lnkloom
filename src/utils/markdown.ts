import { marked, type Token, type Tokens } from 'marked';
import type { LineEnding } from '../types/settings';

export interface Heading { level: number; text: string; line: number }

// These callers only need side effects, not walkTokens' concatenated return
// arrays. An image label is plain alt text, not another rendered subtree.
export function visitContent(tokens: Token[], visit: (token: Token) => void) {
  for (const token of tokens) {
    visit(token);
    if (token.type === 'image') continue;
    if (token.type === 'table') {
      const { header, rows } = token as Tokens.Table;
      for (const row of [header, ...rows]) for (const cell of row) visitContent(cell.tokens, visit);
    } else if (token.type === 'list') visitContent(token.items, visit);
    else {
      if (token.type === 'inkloom-details') visitContent(token.summary, visit);
      if ('tokens' in token && token.tokens) visitContent(token.tokens, visit);
    }
  }
}

export function extractHeadings(markdown: string): Heading[] {
  const headings: Heading[] = [];
  let line = 1;
  for (const token of marked.lexer(markdown)) {
    if (token.type === 'heading') headings.push({ level: token.depth, text: token.text, line });
    line += token.raw.match(/\n/g)?.length ?? 0;
  }
  return headings;
}

const hanChar = /\p{Script=Han}/u;
const wordChar = /[\p{L}\p{N}]/u;

export function countWords(markdown: string): number {
  let words = 0;
  let inWord = false;
  let connector = false;
  for (let i = 0; i < markdown.length; i++) {
    const code = markdown.charCodeAt(i);
    let letterOrNumber = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    if (code >= 0x4e00 && code <= 0x9fff) {
      words++; inWord = false; connector = false;
      continue;
    }
    if (code > 127 && code !== 0x2019) {
      const point = markdown.codePointAt(i)!;
      const character = point > 0xffff ? markdown.slice(i, ++i + 1) : markdown[i];
      if (hanChar.test(character)) { words++; inWord = false; connector = false; continue; }
      letterOrNumber = wordChar.test(character);
    }
    if (letterOrNumber) {
      if (!inWord) words++;
      inWord = true; connector = false;
    } else if (inWord && !connector && (code === 39 || code === 45 || code === 0x2019)) {
      connector = true;
    } else { inWord = false; connector = false; }
  }
  return words;
}

export function formatForSave(content: string, previous: string, lineEnding: LineEnding): string {
  if (lineEnding === 'preserve' && content === previous) return content;
  const newline = lineEnding === 'crlf' || (lineEnding === 'preserve' && (previous.match(/\r\n|\r|\n/)?.[0] === '\r\n')) ? '\r\n' : '\n';
  const result = content.replace(/\r\n|\r|\n/g, newline);
  return previous.startsWith('\uFEFF') && !result.startsWith('\uFEFF') ? `\uFEFF${result}` : result;
}
