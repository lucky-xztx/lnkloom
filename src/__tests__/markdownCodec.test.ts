import { describe, expect, it } from 'vitest';
import { extractDraftImageTokens, htmlToMarkdown, markdownToHtml, richTextSupported } from '../utils/markdownCodec';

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
    expect(richTextSupported('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(true);
    expect(richTextSupported('<!-- 注释 -->')).toBe(false);
    expect(richTextSupported('[引用][a]\n\n[a]: https://example.com')).toBe(false);
    expect(richTextSupported('![本地图像](./assets/img.png)')).toBe(true);
    expect(richTextSupported('![不安全](data:image/svg+xml;base64,AAAA)')).toBe(false);
  });

  it('往返 GFM 表格、对齐、文字中的管道符与空表格', () => {
    const md = '| 列一 | 列二 |\n| :--- | ---: |\n| a\\|b | **粗体** |';
    const back = htmlToMarkdown(markdownToHtml(md));
    expect(back).toBe(md);
    expect(htmlToMarkdown('<table><tr><th></th><th></th></tr><tr><td></td><td></td></tr></table>')).toContain('| --- | --- |');
  });

  it('往返图片引用并仅识别真实的草稿图片 token', () => {
    const token = 'inkloom-draft://paste-123-0.png';
    expect(extractDraftImageTokens(`![图](${token})\n\n\`![示例](inkloom-draft://not-inline.png)\`\n\n${token}`)).toEqual(['paste-123-0.png']);
    const html = markdownToHtml('![替代文字](<./my assets/(图).png> "说明")');
    expect(html).toContain('title="说明"');
    const serialized = htmlToMarkdown(html);
    // Marked emits URI-encoded destinations. The decoded path and image attributes must survive.
    expect(serialized).toBe('![替代文字](<./my%20assets/(%E5%9B%BE).png> "说明")');
    expect(markdownToHtml(serialized)).toBe(html);
  });

  it('往返上标、下标、高亮与安全下划线，不改写删除线', () => {
    const markdown = 'x^2^、H~2~O、==高亮==、<u>下划线</u>、~~删除线~~';
    const html = markdownToHtml(markdown);
    expect(html).toContain('x<sup>2</sup>、H<sub>2</sub>O、<mark>高亮</mark>、<u>下划线</u>、<del>删除线</del>');
    expect(htmlToMarkdown(html)).toBe(markdown);
    expect(richTextSupported(markdown)).toBe(true);
    expect(richTextSupported('a<sup>2</sup> b<sub>3</sub> c<mark>d</mark>')).toBe(true);
    expect(richTextSupported('<u onclick="alert(0)">坏属性</u>')).toBe(false);
  });

  it('不改写围栏、缩进代码、行内代码或转义的格式符号', () => {
    const symbols = '^2^ ~2~ ==标记== ~~删除线~~';
    const html = markdownToHtml(`\`${symbols}\`\n\n~~~text\n${symbols}\n~~~\n\n    ${symbols}\n\n转义：\\^2\\^`);
    expect(html).toContain(`<code>${symbols}</code>`);
    expect(html).toContain(`<pre><code class="language-text">${symbols}\n</code></pre>`);
    expect(html).toContain(`<pre><code>${symbols}\n</code></pre>`);
    expect(html).toContain('转义：^2^');
    expect(html).not.toMatch(/<(sup|sub|mark|del)>/);
  });

  it.each(['python', 'rust', 'inkloom/custom'])('保留围栏语言 %s 和正文字符', (language) => {
    const markdown = `\`\`\`${language}\nvalue = "==a== ^2^ ~1~"\n\`\`\``;
    const html = markdownToHtml(markdown);
    expect(html).toContain(`class="language-${language}"`);
    expect(htmlToMarkdown(html)).toBe(markdown);
    expect(richTextSupported(markdown)).toBe(true);
  });

  it('保留代码真实末尾空行，不为编辑器生成额外空行', () => {
    const markdown = '```python\nprint(1)\n\n```';
    const html = markdownToHtml(markdown, true);
    expect(html).toContain('print(1)\n</code>');
    expect(htmlToMarkdown(html, true)).toBe(markdown);
  });

  it('不在富文本模式丢弃围栏的额外参数', () => {
    expect(richTextSupported('```python {line=2}\nx = 1\n```')).toBe(false);
  });

  it('不将不可信原始 HTML 或非文档 URL 带进编辑器', () => {
    const html = markdownToHtml('<script>不进入编辑区</script>\n\n<a href="javascript:alert(0)" onclick="alert(0)">文字</a>\n\n[可用](https://example.com)');
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toMatch(/script|onclick|不进入编辑区/);
  });
});
