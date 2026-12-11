import { describe, expect, it } from 'vitest';
import { countWords, extractHeadings, formatForSave } from '../utils/markdown';

describe('Markdown 文档工具', () => {
  it('提取多级标题并忽略围栏内容', () => {
    expect(extractHeadings('# 开始\n\n```md\n# 代码里的井号\n```\n\n### 小节\n末尾\n----\n')).toEqual([
      { level: 1, text: '开始', line: 1 },
      { level: 3, text: '小节', line: 7 },
      { level: 2, text: '末尾', line: 8 },
    ]);
  });

  it('统计中英混排，忽略空文本和标点', () => {
    expect(countWords('你好，Inkloom！Open-source 写作')).toBe(6);
    expect(countWords('  \n *   ')).toBe(0);
  });

  it('保留 BOM 和 Windows 换行符，也允许显式转换', () => {
    expect(formatForSave('新文档\n新的一行', '\uFEFF原文\r\n', 'preserve')).toBe('\uFEFF新文档\r\n新的一行');
    expect(formatForSave('a\r\nb', '', 'lf')).toBe('a\nb');
    expect(formatForSave('a\r\nb\nc', 'a\r\nb\nc', 'preserve')).toBe('a\r\nb\nc');
  });
});
