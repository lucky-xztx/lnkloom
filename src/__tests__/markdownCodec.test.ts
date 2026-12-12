import { describe, expect, it } from 'vitest';
import { extractDraftImageTokens, hasNonInlineDraftImage, htmlToMarkdown, isOutOfScopeLocalImageSrc, markdownToHtml, replaceImageDestinations, richTextSupported } from '../utils/markdownCodec';
import { sanitizePastedHtml } from '../utils/pasteSanitizer';

function fragment(html: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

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

  it('允许技术文档中的标签和引用定义，但不加载不安全的图片', () => {
    expect(richTextSupported('# 普通标题\n\n- [x] 完成')).toBe(true);
    expect(richTextSupported('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(true);
    expect(richTextSupported('<!-- 注释 -->')).toBe(true);
    expect(richTextSupported('[引用][a]\n\n[a]: https://example.com')).toBe(true);
    for (const sample of ['[unused]: https://example.com "标题"', '外部 <custom-element>保留</custom-element>',
      '在<configuration></configuration>中间添加', '组件 <router-link to=""> 和 <input type="radio"/>、<school/>、<!Doctype html>',
      '示例 <strong class="example">内层**强调**</strong>',
      '```{.python #id}\nprint("hello")\n```']) {
      expect(richTextSupported(sample)).toBe(true);
      expect(htmlToMarkdown(markdownToHtml(sample, true), true)).toBe(sample);
    }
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
    const markdown = '```python {line=2, caption="示例"}\nx = 1\n```';
    const html = markdownToHtml(markdown, true);
    expect(richTextSupported(markdown)).toBe(true);
    expect(fragment(html).querySelector('code')?.dataset.meta).toBe('{line=2, caption="示例"}');
    expect(htmlToMarkdown(html, true)).toBe(markdown);
    expect(htmlToMarkdown(markdownToHtml('~~~python `a`\n```\n~~~', true), true)).toBe('~~~python `a`\n```\n~~~');
  });

  it('不将不可信原始 HTML 或非文档 URL 带进编辑器', () => {
    const html = markdownToHtml('<script>不进入编辑区</script>\n\n<a href="javascript:alert(0)" onclick="alert(0)">文字</a>\n\n[可用](https://example.com)');
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toMatch(/script|onclick|不进入编辑区/);
  });

  it('只在文档开头识别 YAML，保留 BOM 后元数据正文', () => {
    const yaml = 'title: "文本 <示例> & 信息"\nlist:\n  - one';
    const markdown = `---\n${yaml}\n---\n\n# 正文`;
    const html = markdownToHtml(`\uFEFF${markdown}`, true);
    const root = fragment(html);
    expect(root.firstElementChild?.getAttribute('data-type')).toBe('frontmatter');
    expect(root.firstElementChild?.getAttribute('data-raw')).toBe(yaml);
    expect(htmlToMarkdown(html, true)).toBe(markdown);
    for (const notHeader of [`\n${markdown}`, `先写正文\n\n${markdown}`, '---\n未结束', `~~~yaml\n${markdown}\n~~~`]) {
      expect(markdownToHtml(notHeader)).not.toContain('data-type="frontmatter"');
    }
    expect(htmlToMarkdown(markdownToHtml('---\n---'))).toBe('---\n---');
  });

  it('往返数学公式；不把货币、转义、代码或无效定界符当公式', () => {
    const md = '公式 $x_{1} + \\frac{1}{3}$。\n\n$$\n\\sum_{i=1}^{n} i\n$$';
    const html = markdownToHtml(md, true);
    const root = fragment(html);
    expect(root.querySelector('[data-type="math-inline"]')?.getAttribute('data-tex')).toBe('x_{1} + \\frac{1}{3}');
    expect(root.querySelector('[data-type="math-block"]')?.getAttribute('data-tex')).toBe('\\sum_{i=1}^{n} i');
    expect(htmlToMarkdown(html, true)).toBe(md);
    expect(markdownToHtml('$$x^2$$\n\n$$\ny^2\n$$').match(/data-type="math-block"/g)).toHaveLength(2);
    const literal = '价格 $5 and $10, $ 6$, $7 $, $unfinished, \`$code$\`, \\$escaped$, \\$both\\$.\n\n```tex\n$$\ninside\n$$\n```';
    expect(markdownToHtml(literal)).not.toMatch(/data-type="math/);
    expect(markdownToHtml(htmlToMarkdown(markdownToHtml('\\$escaped$')))).not.toContain('data-type="math-inline"');
    expect(markdownToHtml('$$\n坏公式')).not.toContain('data-type="math-block"');
  });

  it('往返脚注编号、续行及多段定义；不吞掉后续正文', () => {
    const md = '脚注[^甲]和[^other]。\n\n[^甲]: 第一段 **加粗**\n\n    第二段，有 $x$。\n\n[^other]: 另一个\n\n恢复正文';
    const html = markdownToHtml(md, true);
    const root = fragment(html);
    expect([...root.querySelectorAll('sup[data-type="footnote-ref"]')].map((node) => node.getAttribute('data-id'))).toEqual(['甲', 'other']);
    expect(root.querySelectorAll('[data-type="footnote-def"][data-id="甲"] > p')).toHaveLength(2);
    expect(root.querySelector('[data-type="footnote-def"] strong')?.textContent).toBe('加粗');
    expect(htmlToMarkdown(html, true)).toBe(md);
    expect(markdownToHtml('\\[^甲] 与 [^有 空格] 和 \`[^a]\`\n\n    [^a]: 代码')).not.toMatch(/data-type="footnote/);
  });

  it('编辑折叠块及常用提示框，保留内部的 Markdown 结构', () => {
    const md = '<details open>\n<summary>**折叠**标题</summary>\n\n段落。\n\n```text\n</details>\n```\n</details>\n\n> [!WARNING] 请注意\n> 第一段\n>\n> > 内嵌引用';
    const html = markdownToHtml(md, true);
    const root = fragment(html);
    expect(root.querySelector('details[data-open="true"] > summary[data-type="details-summary"] strong')?.textContent).toBe('折叠');
    expect(root.querySelector('details code')?.textContent).toBe('</details>');
    expect(root.querySelector('[data-callout="warning"][data-title="请注意"] blockquote')?.textContent).toContain('内嵌引用');
    expect(htmlToMarkdown(html, true)).toBe(md);
    expect(htmlToMarkdown(markdownToHtml('<details><summary>只有标题</summary></details>'))).toBe('<details>\n<summary>只有标题</summary>\n</details>');
    expect(htmlToMarkdown(markdownToHtml('> [!NOTE]'))).toBe('> [!NOTE]');
    const afterCode = '```mermaid\nflowchart LR\n  A[开始] --> B[结束]\n```\n\n> [!TIP] 先读这里\n> 提示框正文';
    expect(fragment(markdownToHtml(afterCode, true)).querySelector('div[data-type="callout"][data-callout="tip"]')?.textContent).toContain('提示框正文');
    expect(markdownToHtml('~~~text\n> [!NOTE]\n<details><summary>隐藏</summary></details>\n~~~')).not.toMatch(/data-(?:callout|open)/);
  });

  it('将原始 HTML、媒体和注释保存为不可执行的源文本', () => {
    const comment = '<!--  原样保留\n<script>不是页面元素</script>  -->';
    const raw = '<figure data-mode="示例">\n  <figcaption>保留 &amp; 文字</figcaption>\n</figure>';
    const iframe = '<iframe src="https://example.com/embed" title="示例"></iframe>';
    const audio = '<audio controls><source src="./assets/sound.mp3"></audio>';
    const video = '<video controls src="https://example.com/movie.mp4"></video>';
    const md = `句内 <!-- comment --> 注释。\n\n${comment}\n\n${raw}\n\n${iframe}\n\n${audio}\n\n${video}`;
    const root = fragment(markdownToHtml(md, true));
    expect(root.querySelector('span[data-type="html-comment"]')?.getAttribute('data-raw')).toBe('<!-- comment -->');
    expect(root.querySelector('div[data-type="html-comment"]')?.getAttribute('data-raw')).toBe(comment);
    expect(root.querySelector('[data-type="raw-html"]')?.getAttribute('data-raw')).toBe(raw);
    expect([...root.querySelectorAll('[data-type="embed-block"]')].map((el) => el.getAttribute('data-kind'))).toEqual(['iframe', 'audio', 'video']);
    expect(root.querySelector('[data-kind="iframe"]')?.getAttribute('data-src')).toBe('https://example.com/embed');
    expect(root.querySelector('figure, iframe, video, audio, source, script')).toBeNull();
    expect(richTextSupported(md)).toBe(true);
    expect(htmlToMarkdown(markdownToHtml(md, true), true)).toBe(md);
  });

  it('不信任源码或粘贴板伪造的编辑器属性及主动标签', () => {
    const fake = '<div data-type="math-block" data-tex="fake"><img src="https://example.com/a.png"></div>';
    const root = fragment(markdownToHtml(fake));
    expect(root.querySelector('[data-type="math-block"], img')).toBeNull();
    expect(root.querySelector('[data-type="raw-html"]')?.getAttribute('data-raw')).toBe(fake);
    expect(sanitizePastedHtml(fake)).not.toContain('data-type');
    for (const unsafe of [
      '<script>alert(0)</script>',
      '<div><img src="https://example.com/a.png" onerror="alert(0)"></div>',
      '<iframe src="https://example.com" srcdoc="text"></iframe>',
      '<a href="java&#x73;cript&colon;alert(0)">文本</a>',
    ]) {
      expect(richTextSupported(unsafe)).toBe(false);
      expect(fragment(markdownToHtml(unsafe)).querySelector('[data-type], script, iframe, a, img')).toBeNull();
    }
  });

  it('图像替代文本不生成属性、原始 HTML 元素或富文本节点', () => {
    const markdown = '![" data-type="math-inline" data-tex="spoof $x$ <span>](./assets/a.png)';
    const root = fragment(markdownToHtml(markdown));
    const image = root.querySelector('img');
    expect(image?.getAttribute('alt')).toBe('" data-type="math-inline" data-tex="spoof $x$ <span>');
    expect(root.querySelector('[data-type], span')).toBeNull();
  });

  it('仅改写真实草稿图像地址，而不改写代码、普通链接或原始注释', () => {
    const token = 'inkloom-draft://asset-test.png';
    const sample = `~~~md\n![example](${token})\n~~~\n\n[link](${token})\n\n<!-- <img src="${token}"> -->\n\n![image](${token})\n\n<img src='${token}' width="50%">\n\n![image][ref]\n\n[ref]: ${token}`;
    const mapping = { [token]: './assets/test photo.png' };
    const updated = replaceImageDestinations(sample, mapping);
    const expected = sample.slice(0, sample.indexOf('![image]')) + sample.slice(sample.indexOf('![image]')).replaceAll(token, './assets/test%20photo.png');
    expect(updated).toBe(expected);
    expect(replaceImageDestinations(sample, { [token]: '../outside.png' })).toBe(sample);
  });

  it('验证文字颜色、段落对齐和图像宽度，并能往返编辑器属性', () => {
    const md = '<h2 style="text-align: right">对齐 **标题**</h2>\n\n段落 <span style="color: #aabbcc">彩色</span> <img src="./assets/one.png" alt="图片" width="80">';
    const html = markdownToHtml(md, true);
    const root = fragment(html);
    expect(root.querySelector('h2[data-align="right"] strong')?.textContent).toBe('标题');
    expect(root.querySelector('[data-color="#aabbcc"]')?.textContent).toBe('彩色');
    expect(root.querySelector('img')?.getAttribute('data-width')).toBe('80px');
    expect(htmlToMarkdown(html, true)).toBe(md.replace('width="80"', 'width="80px"'));
    expect(richTextSupported('段落 <span style="color: red; background-image: url(https://example.com)">文字</span>')).toBe(false);
    expect(markdownToHtml('<img src="./assets/one.png" width="99999999">')).not.toContain('data-width');
    const legacy = '现代化 <font color="#007aff">彩色字</font>\n\n<center>居中正文</center>';
    expect(richTextSupported(legacy)).toBe(true);
    const rendered = fragment(markdownToHtml(legacy));
    expect(rendered.querySelector('span[data-color="#007aff"]')?.textContent).toBe('彩色字');
    expect(rendered.querySelector('p[data-align="center"]')?.textContent).toBe('居中正文');
    expect(rendered.querySelector('font, center')).toBeNull();
    expect(richTextSupported('非法 <font color="red" onclick="void(0)">不可执行</font>')).toBe(false);
  });

  it('混合任务项和普通列表项，不将普通项变成未完成任务', () => {
    const md = '- 普通\n- [x] 完成\n- [ ] 未完成\n- 普通二';
    const html = markdownToHtml(md, true);
    const root = fragment(html);
    expect([...root.children].map((el) => el.getAttribute('data-type'))).toEqual([null, 'taskList', null]);
    expect([...root.querySelectorAll('[data-checked]')].map((el) => el.getAttribute('data-checked'))).toEqual(['true', 'false']);
    const back = htmlToMarkdown(html, true);
    expect(back).toMatch(/普通\n\n- +\[x\] 完成\n- +\[ \] 未完成\n\n- +普通二/);
    expect(richTextSupported(md)).toBe(true);
    const ordered = '4. [x] 有序任务\n5. 普通项\n6. [ ] 继续';
    expect(richTextSupported(ordered)).toBe(true);
    expect(htmlToMarkdown(markdownToHtml(ordered, true), true).replace(/\. +/g, '. ')).toBe(ordered);
  });

  it('安全保留超出加载范围的本地路径，但绝不生成图像 URL', () => {
    const examples = [String.raw`C:\Users\demo\a.png`, String.raw`\images\a.png`, 'C:/photos/a.png', '/photos/a.png', '../a.png',
      'file:///D:/old%20notes/图片.png'];
    for (const path of examples) {
      const md = `![旧图](${path})`;
      expect(isOutOfScopeLocalImageSrc(path)).toBe(true);
      expect(richTextSupported(md)).toBe(true);
      const html = markdownToHtml(md, true);
      const element = fragment(html).querySelector('img');
      expect(element?.getAttribute('data-local-src')).toBe(path);
      expect(element?.hasAttribute('src')).toBe(false);
      expect(htmlToMarkdown(html, true)).toBe(md);
    }
    const withSpaces = String.raw`![旧图](<D:\My photos\a (test).png> "名称")`;
    expect(htmlToMarkdown(markdownToHtml(withSpaces, true), true)).toBe(withSpaces);
    const ref = String.raw`![旧图][legacy]

[legacy]: C:\Users\demo\a.png`;
    expect(htmlToMarkdown(markdownToHtml(ref))).toBe(String.raw`![旧图](C:\Users\demo\a.png)`);
    for (const blocked of ['//evil.example/a.png', String.raw`\\host\share\a.png`, 'javascript:bad()', '/control\t.png']) {
      expect(isOutOfScopeLocalImageSrc(blocked)).toBe(false);
      const md = `![旧图](<${blocked}>)`;
      expect(richTextSupported(md)).toBe(false);
      expect(fragment(markdownToHtml(md)).querySelector('img')).toBeNull();
    }
    const networkRef = String.raw`![旧图][network]

[network]: <\\host\share\a.png>`;
    expect(richTextSupported(networkRef)).toBe(false);
    expect(fragment(markdownToHtml('<img src="./assets/a.png" data-local-src="../fake.png">')).querySelector('img')).toBeNull();
  });

  it('检测真实使用但无法由原生行内图像扫描器改写的草稿图像', () => {
    const token = 'inkloom-draft://draft-one.png';
    for (const nonInline of [`<img src="${token}" width="50%">`, `![草稿][x]\n\n[x]: ${token}`, `![草稿](\n  <${token}>\n)`]) {
      expect(extractDraftImageTokens(nonInline)).toEqual(['draft-one.png']);
      expect(hasNonInlineDraftImage(nonInline)).toBe(true);
    }
    for (const inlineOrLiteral of [`![草稿](<${token}> "标题")`, `\`![示例](${token})\``, `<!-- <img src="${token}"> -->`, `[unused]: ${token}`, `---\nraw: <img src="${token}">\n---`, `[不是图像](${token})`]) {
      expect(hasNonInlineDraftImage(inlineOrLiteral)).toBe(false);
    }
  });

  it('只将安全且实际使用的引用定义归一化为行内语法', () => {
    const refs = '[链接][url] 和 ![图][IMG]\n\n[url]: https://example.com "标题"\n[img]: ./assets/one.png';
    expect(richTextSupported(refs)).toBe(true);
    expect(htmlToMarkdown(markdownToHtml(refs))).toBe('[链接](https://example.com "标题") 和 ![图](./assets/one.png)');
    for (const extra of ['[unused]: https://example.com', '[URL]: https://other.example.com']) {
      const sample = `${refs}\n${extra}`;
      expect(richTextSupported(sample)).toBe(true);
      const back = htmlToMarkdown(markdownToHtml(sample, true), true);
      expect(back).toContain('[链接](https://example.com "标题")');
      expect(back).toContain(extra);
    }
    expect(richTextSupported('![图][x]\n\n[x]: ../outside.png')).toBe(true);
    expect(richTextSupported('![图](./assets/%2e%2e/outside.png)')).toBe(false);
    expect(richTextSupported('[文本][x]\n\n[x]: javascript:alert(1)')).toBe(false);
    expect(richTextSupported('\`[x]: https://example.com\`\n\n```md\n[y]: https://example.com\n```')).toBe(true);
  });
});
