import { describe, expect, it } from 'vitest';
import { hasRichClipboardContent, sanitizePastedHtml } from '../utils/pasteSanitizer';
import { htmlToMarkdown } from '../utils/markdownCodec';

describe('网页剪贴板清洗', () => {
  it('剥离不可信标签、属性、图片来源和本地草稿伪造', () => {
    const html = sanitizePastedHtml('<script>discard</script><iframe src="https://example.test"></iframe><svg></svg>'
      + '<a href="javascript:void(0)" onclick="ignored">文字</a><img src="file:///secret.png">'
      + '<img src="inkloom-draft://fake.png"><img src="data:image/svg+xml;base64,AAAA">'
      + '<img src="https://example.test/img.png" data-md-src="forged" srcset="https://example.test/else.png" alt="安全">');
    expect(html).not.toMatch(/script|discard|iframe|svg|file:|draft:|onclick|data-md-src|srcset/);
    expect(html).toContain('文字');
    expect(html).toContain('<img src="https://example.test/img.png" alt="安全">');
  });

  it('把内联样式转为 Markdown 语义并保留段落边界', () => {
    const html = sanitizePastedHtml('<div style="color: red"><span style="font-weight:700;font-style:italic">标题</span></div>'
      + '<div>H<span style="vertical-align:sub">2</span>O <span style="text-decoration:underline">下划线</span></div>');
    expect(html).toBe('<p><span data-color="red"><strong><em>标题</em></strong></span></p><p>H<sub>2</sub>O <u>下划线</u></p>');
    expect(htmlToMarkdown(html)).toContain('H~2~O');
  });

  it('把合并单元格和页脚降级成标准网格，不丢可见文字', () => {
    const html = sanitizePastedHtml('<table><tbody><tr><td colspan="2">表头</td></tr><tr><td>B</td><td>C</td></tr></tbody><tfoot><tr><td>D</td></tr></tfoot></table>');
    expect(html).not.toMatch(/colspan|rowspan|tfoot/);
    expect(htmlToMarkdown(html)).toBe('| 表头 |  |\n| --- | --- |\n| B | C |\n| D |  |');
  });

  it('优先保留有效的图文或表格，而不是 Office 附加的位图快照', () => {
    expect(hasRichClipboardContent('<div><img src="https://example.test/one.png"></div>')).toBe(false);
    expect(hasRichClipboardContent('<p>正文</p><img src="https://example.test/one.png">')).toBe(true);
    expect(hasRichClipboardContent('<table><tr><td></td></tr></table>')).toBe(true);
  });
});
