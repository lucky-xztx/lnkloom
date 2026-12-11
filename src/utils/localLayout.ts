import type { AiLayoutPreset } from '../types/settings';

type DetectedPreset = Exclude<AiLayoutPreset, 'auto' | 'clean-only'>;
type SourceLine = { text: string; eol: string };
type LineKind = 'blank' | 'text' | 'heading' | 'compact' | 'fence' | 'math' | 'list' | 'protected';

function splitLines(source: string, limit = Infinity): SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  for (const match of source.matchAll(/\r\n|[\r\n]/g)) {
    lines.push({ text: source.slice(start, match.index), eol: match[0] });
    if (lines.length >= limit) return lines;
    start = match.index + match[0].length;
  }
  if (start < source.length) lines.push({ text: source.slice(start), eol: '' });
  return lines;
}

const blankLine = /^[ \t]*$/;
const indented = /^(?: {4}| {0,3}\t)/;
const listMarker = /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]+|$)/;
const quoteMarker = /^ {0,3}>[ \t]?/;
const heading = /^( {0,3}#{1,6})(?:[ \t]+(?=\S)|[ \t]*$)/;
const compactHeading = /^( {0,3}#{1,6})(?=\p{L})/u;
const setextUnderline = /^ {0,3}(?:=+|-+)[ \t]*$/;
const nonProse = /[\[\]<>`$|\\]|^ {0,3}(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,}|=+|\+{3,})[ \t]*$/;
const fenceStart = /^[ \t]*(`{3,}(?!`)[^`]*$|~{3,}.*$)/;
const fenceEnd = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const voidHtmlTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function stripContainers(text: string): { content: string; cursor: number; quotes: number } {
  let cursor = 0;
  let quotes = 0;
  // Quote and list prefixes can alternate around a nested fence. Bound this
  // lookahead; unusually deep structures are still opaque as containers.
  for (let depth = 0; depth < 16; depth++) {
    const prefix = /^[ \t]*(?:(>)[ \t]?|(?:[*+-]|\d{1,9}[.)])(?:[ \t]+|$))/.exec(text.slice(cursor));
    if (!prefix) break;
    if (prefix[1]) quotes++;
    cursor += prefix[0].length;
  }
  return { content: text.slice(cursor), cursor, quotes };
}

function closeInContainer(text: string, quotes: number, minIndent: number): string | undefined {
  let content = text;
  for (let i = 0; i < quotes; i++) {
    const prefix = /^[ \t]*>[ \t]?/.exec(content);
    if (!prefix) return;
    content = content.slice(prefix[0].length);
  }
  const width = /^ */.exec(content)![0].length;
  if (width >= minIndent && width <= minIndent + 3 && content[width] !== '\t') return content.slice(width);
}

/** Locate literal and container content without round-tripping Markdown. */
function classify(lines: SourceLine[]): LineKind[] {
  let literalEnd: ((line: string) => boolean) | undefined;
  let lazyContainer = false;
  const htmlTags: string[] = [];

  return lines.map(({ text }, index) => {
    if (literalEnd) {
      if (literalEnd(text)) literalEnd = undefined;
      return 'protected';
    }

    const frontmatter = index === 0 && /^(---|\+\+\+)[ \t]*$/.exec(text);
    if (frontmatter) {
      const yaml = frontmatter[1] === '---';
      const closing = yaml ? /^(?:---|\.\.\.)[ \t]*$/ : /^\+\+\+[ \t]*$/;
      // A lone --- can be a thematic break; an apparent but malformed header
      // with a frontmatter field is treated as opaque through end of file.
      if (!yaml || lines.some((line, i) => i > 0 && closing.test(line.text)) || /^[\w-]+[ \t]*:/.test(lines[1]?.text ?? '')) {
        // Frontmatter closes only on a top-level delimiter, not a list item.
        literalEnd = (line) => closing.test(line);
      }
      return 'protected';
    }

    const wasLazy = lazyContainer;
    if (blankLine.test(text)) lazyContainer = false;
    else if (listMarker.test(text) || quoteMarker.test(text) || (wasLazy && !heading.test(text))) lazyContainer = true;
    else lazyContainer = false;

    const { content: nested, cursor, quotes } = stripContainers(text);
    const isContainer = cursor > 0 || wasLazy;
    const canStartBlock = !indented.test(text) || isContainer;
    const quoteWidth = quotes ? /^(?:[ \t]*>[ \t]?)+/.exec(text)?.[0].length ?? 0 : 0;
    const minIndent = Math.max(0, cursor - quoteWidth);
    const closingContent = (line: string) => closeInContainer(line, quotes, minIndent);
    const fence = canStartBlock && fenceStart.exec(nested);
    if (!htmlTags.length && fence) {
      const opener = /^(`+|~+)/.exec(fence[1])![0];
      literalEnd = (line) => {
        const closer = fenceEnd.exec(closingContent(line) ?? '')?.[1];
        return !!closer && closer[0] === opener[0] && closer.length >= opener.length;
      };
      return 'fence';
    }
    if (!htmlTags.length && canStartBlock && /^(?:[ \t]*\$\$(?!\$)|[ \t]*\\\[)/.test(nested)) {
      const dollars = nested.trimStart().startsWith('$$');
      const closer = dollars ? '$$' : '\\]';
      if (!nested.trimStart().slice(2).includes(closer)) literalEnd = (line) => closingContent(line)?.trimEnd() === closer;
      return 'math';
    }
    const directive = !htmlTags.length && canStartBlock && /^[ \t]*(:{3,})(?!:)[ \t]*\S/.exec(nested);
    if (directive) {
      const length = directive[1].length;
      literalEnd = (line) => {
        const closer = closingContent(line)?.trimEnd() ?? '';
        return /^:{3,}$/.test(closer) && closer.length >= length;
      };
      return 'protected';
    }

    // Preserve multiline HTML, including raw embeds with blank lines in their
    // body, as well as comment/processing-instruction/CDATA delimiters.
    const markupParts: string[] = [];
    let htmlCursor = 0;
    const htmlLiteral = /<!--|<!\[CDATA\[|<\?|<![A-Z]/g;
    let marker: RegExpExecArray | null;
    while ((marker = htmlLiteral.exec(nested))) {
      const opener = marker[0];
      const closer = opener === '<!--' ? '-->' : opener === '<![CDATA[' ? ']]>' : opener === '<?' ? '?>' : '>';
      const end = nested.indexOf(closer, htmlLiteral.lastIndex);
      markupParts.push(nested.slice(htmlCursor, marker.index), ' ');
      if (end < 0) {
        htmlCursor = nested.length;
        literalEnd = (line) => line.includes(closer);
        break;
      }
      htmlCursor = htmlLiteral.lastIndex = end + closer.length;
    }
    const markup = markupParts.length ? markupParts.join('') + nested.slice(htmlCursor) : nested;
    if (htmlTags.length || markup.includes('<')) {
      const isInside = htmlTags.length > 0;
      for (const match of markup.matchAll(/<(\/?)([a-z][\w:-]*)(?=[ \t]|\/?>)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
        const tag = match[2].toLowerCase();
        if (match[1]) {
          const outer = htmlTags.lastIndexOf(tag);
          if (outer >= 0) htmlTags.length = outer;
        } else if (!match[0].endsWith('/>') && !voidHtmlTags.has(tag)) htmlTags.push(tag);
      }
      const partialTag = /^[ \t]*<([a-z][\w:-]*)(?:[ \t]+[^>]*|[ \t]*)$/i.exec(markup)?.[1]?.toLowerCase();
      if (partialTag) {
        literalEnd = (line) => line.trimEnd().endsWith('/>') || line.toLowerCase().includes(`</${partialTag}>`);
        return 'protected';
      }
      if (isInside || htmlTags.length) return 'protected';
    }
    if (markup !== nested) return 'protected';

    if (listMarker.test(text)) return 'list';
    if (blankLine.test(text)) return 'blank';
    if (isContainer || indented.test(text)) return 'protected';
    if (heading.test(text)) return 'heading';
    if (nonProse.test(text)) return 'protected';
    if (compactHeading.test(text)) return 'compact';
    return 'text';
  });
}

const isProse = (kind: LineKind | undefined) => kind === 'text' || kind === 'heading' || kind === 'compact';

/** Apply only local layout corrections; keep original delimiters and line endings. */
export function formatLocalLayout(source: string, preset: AiLayoutPreset = 'auto'): string {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const lines = splitLines(source.slice(bom.length));
  const kinds = classify(lines);
  const result = [bom];
  let followsHeading = false;
  for (let i = 0; i < lines.length; i++) {
    const { text, eol } = lines[i];
    const kind = kinds[i];
    if (kind === 'blank') {
      followsHeading = false;
      let end = i + 1;
      while (kinds[end] === 'blank') end++;
      if (isProse(kinds[i - 1]) && isProse(kinds[end]) && !setextUnderline.test(lines[end].text)) {
        // Keep all distinct line-ending styles in a mixed-encoding gap.
        if (lines.slice(i, end).every((line) => line.eol === eol)) {
          // Dropping the only characters between a bare CR and LF would
          // merge separate line breaks into one CRLF.
          result.push(lines[i - 1].eol === '\r' && eol === '\n' ? text : '', eol);
          i = end - 1;
          continue;
        }
      }
      for (; i < end; i++) result.push(lines[i].text, lines[i].eol);
      i--;
      continue;
    }
    let updated = text;
    if (kind === 'heading' && !nonProse.test(text)) {
      updated = text.replace(/^( {0,3}#{1,6})[ \t]+(?=\S)/, '$1 ');
    } else if (kind === 'compact' && preset !== 'clean-only' &&
      (i === 0 || kinds[i - 1] === 'blank' || followsHeading) &&
      !/ {2,}$/.test(text) && !setextUnderline.test(lines[i + 1]?.text ?? '')) {
      updated = text.replace(compactHeading, '$1 ');
    }
    followsHeading = kind === 'heading' || (kind === 'compact' && updated !== text);
    result.push(updated, eol);
  }
  return result.join('');
}

const meetingHeading = /\b(?:meeting(?: minutes| notes| brief)?|minutes|attendees|agenda|action items?|decisions?|next steps?)\b|会议|议程|参会|出席|待办事项|行动项|决议/u;
const studyHeading = /\b(?:study (?:notes|guide|summary)|lecture(?: notes)?|revision|flashcards?|key concepts?|learning objectives?|practice questions?)\b|学习笔记|学习总结|复习|错题|知识点|例题|重点概念|课堂|学习目标/u;
const techHeading = /\b(?:api|sdk|cli|debug(?:ging)?|installation|configuration|implementation|architecture|deployment|changelog|troubleshooting|code examples?|technical (?:notes?|reference))\b|安装|配置|接口|架构|部署|故障排查|技术笔记|代码示例/u;
const actionList = /^ {0,3}(?:[*+-]|\d{1,9}[.)])[ \t]+\[[ xX]\]/;

/** Suggest a preset from visible Markdown structure, without any network access. */
export function diagnoseLocalLayout(source: string): DetectedPreset {
  const lines = splitLines(source.startsWith('\uFEFF') ? source.slice(1) : source);
  const kinds = classify(lines);
  let meeting = 0;
  let study = 0;
  let tech = 0;
  let tasks = 0;
  for (let i = 0; i < lines.length; i++) {
    const kind = kinds[i];
    const { text } = lines[i];
    if (kind === 'fence' && !/^[ \t]*(?:`{3,}|~{3,})[ \t]*(?:mermaid|mindmap)\b/i.test(stripContainers(text).content)) tech += 3;
    if (kind === 'math') study += 2;
    if (kind === 'list' && actionList.test(text)) tasks++;
    if (kind !== 'heading' && kind !== 'compact') continue;
    const label = text.toLowerCase();
    const score = /^ {0,3}#(?!#)/.test(text) ? 6 : 4;
    if (meetingHeading.test(label)) meeting += score;
    if (studyHeading.test(label)) study += score;
    if (techHeading.test(label)) tech += score;
  }
  if (meeting) meeting += Math.min(tasks, 2);
  if (meeting >= 4 && meeting >= study && meeting >= tech) return 'meeting-brief';
  if (study >= 2 && study >= tech) return 'study-summary';
  if (tech >= 3) return 'tech-note';
  return 'article';
}

export type LocalLayoutDiffLine = { type: 'equal' | 'add' | 'remove'; text: string };
export type LocalLayoutDiff = { lines: LocalLayoutDiffLine[]; truncated: boolean; added: number; removed: number };

const MAX_DIFF_CELLS = 250_000;
const MAX_DIFF_LINES = 240;
const MAX_DIFF_LINE_LENGTH = 500;
const MAX_DIFF_SOURCE_LENGTH = 2_000_000;
const MAX_DIFF_SOURCE_LINES = 20_000;

/** Bounded line diff. Large rewrites fall back to a coarse changed span. */
export function diffLocalLayout(before: string, after: string): LocalLayoutDiff {
  if (before === after) return { lines: [], truncated: false, added: 0, removed: 0 };
  const result: LocalLayoutDiff = { lines: [], truncated: false, added: 0, removed: 0 };
  if (before.length > MAX_DIFF_SOURCE_LENGTH || after.length > MAX_DIFF_SOURCE_LENGTH) {
    // No line arrays (or sizeable substring copies) for exceptionally large documents.
    result.truncated = true;
    return result;
  }
  const left = splitLines(before, MAX_DIFF_SOURCE_LINES + 1);
  const right = splitLines(after, MAX_DIFF_SOURCE_LINES + 1);
  if (left.length > MAX_DIFF_SOURCE_LINES || right.length > MAX_DIFF_SOURCE_LINES) {
    result.truncated = true;
    return result;
  }
  const same = (i: number, j: number) => left[i].text === right[j].text && left[i].eol === right[j].eol;
  let start = 0;
  while (start < left.length && start < right.length && same(start, start)) start++;
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (leftEnd > start && rightEnd > start && same(leftEnd - 1, rightEnd - 1)) {
    leftEnd--;
    rightEnd--;
  }
  const emit = (type: LocalLayoutDiffLine['type'], text: string) => {
    if (result.lines.length >= MAX_DIFF_LINES || text.length > MAX_DIFF_LINE_LENGTH) result.truncated = true;
    if (result.lines.length < MAX_DIFF_LINES) result.lines.push({ type, text: text.length > MAX_DIFF_LINE_LENGTH ? `${text.slice(0, MAX_DIFF_LINE_LENGTH - 1)}…` : text });
  };
  for (let i = Math.max(0, start - 2); i < start; i++) emit('equal', left[i].text);
  const rows = leftEnd - start;
  const cols = rightEnd - start;
  if ((rows + 1) * (cols + 1) > MAX_DIFF_CELLS) {
    result.truncated = true;
    result.removed = rows;
    result.added = cols;
    const half = Math.floor((MAX_DIFF_LINES - result.lines.length - 2) / 2);
    for (let i = start; i < Math.min(leftEnd, start + half); i++) emit('remove', left[i].text);
    for (let i = start; i < Math.min(rightEnd, start + half); i++) emit('add', right[i].text);
  } else {
    const width = cols + 1;
    const common = new Uint16Array((rows + 1) * width);
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = cols - 1; j >= 0; j--) {
        const at = i * width + j;
        common[at] = same(start + i, start + j)
          ? common[at + width + 1] + 1
          : Math.max(common[at + width], common[at + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < rows || j < cols) {
      if (i < rows && j < cols && same(start + i, start + j)) {
        emit('equal', left[start + i].text);
        i++;
        j++;
      } else if (i < rows && (j === cols || common[(i + 1) * width + j] >= common[i * width + j + 1])) {
        emit('remove', left[start + i++].text);
        result.removed++;
      } else {
        emit('add', right[start + j++].text);
        result.added++;
      }
    }
  }
  for (let i = leftEnd; i < Math.min(left.length, leftEnd + 2); i++) emit('equal', left[i].text);
  return result;
}
