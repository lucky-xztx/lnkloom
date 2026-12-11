# Inkloom

**把文字织成作品。** Inkloom 是面向 Windows 和 macOS 的本地 Markdown 桌面编辑器。用所见即所得写作，随时切到源码，文档始终是普通的 `.md` 文件。

[快速开始](#快速开始) · [主题与设置](docs/THEMES_AND_SETTINGS.md) · [开发文档](docs/README.md) · [更新日志](CHANGELOG.md)

## 写作、代码、外观

| 写作 | 代码 | 外观 |
| --- | --- | --- |
| 在富文本和源码之间切换，直接粘贴截图和网页常见格式 | 在代码块顶部选语言、复制纯文本；支持语法高亮与可选行号 | 10 套界面主题，含液态玻璃、暗夜液态玻璃与独立磨砂主题 |
| 文件保存在本地，不需要账号 | macOS 窗口、极简现代、GitHub 文档、深色终端 4 种样式 | 设置按任务分组，有主题和代码块预览 |

## 快速开始

当前为 **v0.7.0 开发版**。准备 Rust stable、Node.js 22.15+、pnpm 10 以及系统编译工具后，在项目目录运行：

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

Windows 需要 WebView2 和 MSVC，macOS 需要 Xcode Command Line Tools。详见[贡献指南](docs/CONTRIBUTING.md)。`pnpm dev` 只启动浏览器演示，不能验证桌面本地文件、窗口控件或原生透明合成。两套液态玻璃的桌面版会请求系统玻璃材质；浏览器仅展示中性背景。

### Windows 安装包

在 Windows 项目目录运行 `pnpm tauri build --bundles nsis`，安装程序输出到 `src-tauri/target/release/bundle/nsis/`。向导支持当前用户或所有用户安装，并可选择安装位置。受保护目录不可写时，临时数据自动回退到用户应用数据目录；也可在「写作设置 → 编辑器行为」更改位置。

### 常用操作

| 操作 | 快捷键或位置 |
| --- | --- |
| 保存 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>S</kbd> |
| 另存为 Markdown | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> |
| 导出 HTML、Word、纯文本 | 顶栏 → 另存与导出 |
| 打印 / 另存为 PDF | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>P</kbd> |
| 当前文档查找 / 替换 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>F</kbd> / <kbd>H</kbd> |
| 工作区查找 / 替换 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> / <kbd>H</kbd> |
| 切换所见即所得 / 源码 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>/</kbd> |
| 打开设置 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>,</kbd> |
| 上标、下标、高亮等格式 | 选中文字 → 右键 → 格式 |
| 选择高亮语言 | 代码块顶部 → 语言 |
| 更换代码块样式 | 写作设置 → 代码块 |
| 粘贴截图或网页格式 | 所见即所得中按 <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>V</kbd>，也可右键粘贴 |
| 插入表格、公式、图表、提示框或媒体引用 | 右键 → 插入 |
| 查看文档统计 | 点击状态栏的字数或预计阅读时间 |
| 调整侧栏宽度 | 拖动侧栏右边缘；双击恢复默认宽度 |

网页粘贴保留标题、段落、列表、引用、加粗、链接、代码和普通 GFM 表格等可用 Markdown 表达的内容。网页 CSS 排版、合并单元格等不能原样保留。截图等粘贴为图片文件时，保存后使用文档相对路径；移动文档时请一并移动图片目录。HTTPS 引用图片在显示时会访问原站，不会自动下载到文档目录。

### 富文本格式与嵌入

| 格式 | 所见即所得中的表现 |
| --- | --- |
| 行内 `$…$`、块级 `$$` 公式 | 按需渲染，可就地编辑 TeX |
| Mermaid 围栏 | 在预览、源码、分栏之间切换；导出时保留图表源码 |
| 文档开头的 YAML、脚注、提示框、折叠详情 | 保留各自结构；支持 GitHub 风格的 `NOTE`、`TIP`、`IMPORTANT`、`WARNING`、`CAUTION` |
| 常见旧版 HTML 格式 | 键帽、文字颜色、对齐、图片宽度及代码围栏参数可往返；合并单元格 HTML 表格以静态预览保留 |
| 网页、视频、音频 | 网页只显示引用卡片，不加载 iframe；支持的 HTTPS 音视频可主动点击加载，本地或非 HTTPS 地址仅保留引用 |

使用「右键 → 插入」可加入对应的 Markdown 块或填写嵌入地址。目录外的本机图片显示占位并保留原路径，不读取目录外文件。这不是任意 HTML、Word 或 PDF 的直接编辑器。遇到活动 HTML、不安全地址、未使用或重复的引用定义等无法无损转换的写法，仍保留源码编辑；已使用的安全引用式链接会规范化为等价内联链接。

### 另存、导出与查找

- **另存**成功后切换到新 Markdown 文件，原稿保持不变。另存到其他目录时，只复制支持的本地单行 Markdown 内联图片。HTML 图片、引用式图片、反斜杠写法及普通链接不会自动重定位。
- **导出**支持独立 HTML、Word `.docx` 和纯文本 `.txt`，不改变当前文件路径或保存状态。PDF 通过系统打印对话框里的「另存为 PDF」或 PDF 打印机生成。导出不会下载远程图片；无法嵌入的图片以替代文字显示，源 Markdown 不变。
- **查找和替换**支持富文本、源码及所选工作区中的 Markdown 文件。支持区分大小写、全词匹配和正则（文档内为简易正则）。工作区替换须先预览再确认，跳过预览后变动的文件，不会覆盖当前未保存的修改。跨文件写入不能在编辑器里一次撤销。
- 浏览器预览可导出 Markdown 副本、HTML 和 TXT；Word 导出、原生选择框和真实工作区操作需要桌面版。

### 侧栏写作陪伴

侧栏底部的小猫「墨灵」有轻量互动和 25 分钟专注计时。「每日一句」来自离线名言库，可以换一句，也可以作为引用插入文档。两项都能在「写作设置 → 主题与外观 → 界面布局」独立关闭，不会影响文件浏览、大纲和搜索。文章目录是按当前标题生成的静态列表，修改标题后可重新插入。

## 开发

Tauri v2 + Rust 负责文件、配置和桌面集成。React、TypeScript 与 Tiptap 负责写作界面；代码高亮在本地运行。分层边界与迭代计划见[架构设计](docs/ARCHITECTURE.md)和[路线图](docs/ROADMAP.md)。

提交前运行四项检查：

```sh
cargo test --manifest-path src-tauri/Cargo.toml
pnpm typecheck
pnpm test
pnpm build
```

## 灵感与许可

- [Typora](https://typora.io/)：在正文中直接编辑 Markdown 的写作方式，以及就地使用的格式菜单。
- [Ray-lea/Argus](https://github.com/Ray-lea/Argus)：清晰的桌面控件、就地操作提示与按任务组织的开源文档。

Inkloom 使用 [MIT 许可证](LICENSE)，与上述项目无隶属关系。这些项目作为设计参考，没有复制其源代码、标志或截图；其代码及素材遵循各自的许可。
