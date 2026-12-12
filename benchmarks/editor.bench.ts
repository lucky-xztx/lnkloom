import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { common, createLowlight } from 'lowlight';
import { bench } from 'vitest';
import { computeDocumentStats } from '../src/utils/docMetrics';
import { extractInlineImageSpans, extractLocalImageSources } from '../src/utils/documentExport';
import { createIncrementalHighlightPlugin } from '../src/utils/incrementalHighlight';
import { markdownToHtml, richTextIssue } from '../src/utils/markdownCodec';
import { richTextMatches } from '../src/utils/richSearchPlugin';

const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: { group: 'inline' },
  paragraph: { group: 'block', content: 'inline*' },
  codeBlock: { group: 'block', content: 'text*', code: true },
} });
const paragraphs = Array.from({ length: 2000 }, (_, i) =>
  schema.node('paragraph', null, schema.text(`笔记 ${i} · Markdown 搜索与编辑，alpha beta gamma`)));
const doc = schema.node('doc', null, [...paragraphs, schema.node('codeBlock', null, schema.text('const n = 42;'))]);
const highlight = createIncrementalHighlightPlugin({ name: 'codeBlock', lowlight: createLowlight(common), defaultLanguage: 'js' });
const state = EditorState.create({ doc, plugins: [highlight] });
const query = /alpha/gu;
const hits = richTextMatches(doc, query).matches;
if (hits.length !== paragraphs.length) throw new Error('Incomplete benchmark input');
// Build once to isolate the cost of updating highlights from replacement itself.
const bulk = state.tr;
for (const hit of [...hits].reverse()) bulk.insertText('omega', hit.start, hit.end);
const edit = state.tr.insertText('字', 5);
const notes = paragraphs.map(p => `## 标题\n\n${p.textContent}\n\n- 记录 **要点**\n`).join('\n');
const options = { time: 500, iterations: 10, warmupIterations: 3 };

bench('打开：检查富文本兼容性', () => { richTextIssue(notes); }, options);
bench('打开：渲染 Markdown', () => { markdownToHtml(notes, true); }, options);
bench('统计：扫描整份笔记', () => { computeDocumentStats(notes); }, options);
bench('另存为：纯文字笔记的图片分析', () => {
  extractLocalImageSources(notes);
  extractInlineImageSpans(notes);
}, options);
bench('富文本：同一查询继续查找（仅匹配）', () => { richTextMatches(doc, query); }, options);
bench('代码高亮：正文单字编辑', () => { state.apply(edit); }, options);
bench('代码高亮：正文 2000 次替换后更新', () => { state.apply(bulk); }, options);
