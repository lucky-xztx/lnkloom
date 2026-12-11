import { describe, expect, it } from 'vitest';
import { htmlToMarkdown, markdownToHtml, richTextSupported } from '../utils/markdownCodec';

describe('Markdown 转换', () => {
  it('保留常用可视元素与对应 Markdown 语义', () => {
    const markdown = '# 标题\n\n**粗体** 和 *斜体*\n\n- 一项\n\n> 引用\n\n```js\nlet n = 1\n```';
    const html = markdownToHtml(markdown);
    for (const tag of ['h1', 'strong', 'em', 'ul', 'li', 'blockquote', 'pre', 'code']) expect(html).toContain(`<${tag}`);
    const roundTrip = htmlToMarkdown(html);
    for (const text of ['# 标题', '**粗体**', '*斜体*', '> 引用', '```js', 'let n = 1']) expect(roundTrip).toContain(text);
    // List indentation can be normalized; the result must still parse as a list.
    expect(markdownToHtml(roundTrip)).toContain('<li>一项</li>');
  });

  it('在编辑器标记中保留任务列表的选中状态', () => {
    const html = markdownToHtml('- [x] 已完成\n- [ ] 待处理');
    expect(html).toContain('data-type="taskList"');
    expect(html).toContain('data-checked="true"');
    expect(htmlToMarkdown('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked></label><div><p>完成</p></div></li></ul>')).toContain('[x] 完成');
  });

  it('为不完整支持的语法保留源码模式', () => {
    expect(richTextSupported('# 普通标题\n\n- [x] 完成')).toBe(true);
    expect(richTextSupported('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(false);
    expect(richTextSupported('<!-- 注释 -->')).toBe(false);
    expect(richTextSupported('[引用][a]\n\n[a]: https://example.com')).toBe(false);
    expect(richTextSupported('![本地图像](./assets/img.png)')).toBe(false);
  });

  it('不将不可信原始 HTML 或非文档 URL 带进编辑器', () => {
    const html = markdownToHtml('<script>不进入编辑区</script>\n\n<a href="javascript:alert(0)" onclick="alert(0)">文字</a>\n\n[可用](https://example.com)');
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toMatch(/script|onclick|不进入编辑区/);
  });
});
