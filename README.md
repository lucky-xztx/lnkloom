# Inkloom

**把文字织成作品。** Inkloom 是面向 Windows 和 macOS 的本地 Markdown 桌面编辑器。用所见即所得写作，随时切到源码，文档始终是普通的 `.md` 文件。

[快速开始](#快速开始) · [主题与设置](docs/THEMES_AND_SETTINGS.md) · [开发文档](docs/README.md) · [更新日志](CHANGELOG.md)

## 写作、代码、外观

| 写作 | 代码 | 外观 |
| --- | --- | --- |
| 在富文本和源码之间切换，使用文件树、大纲和右键格式菜单 | 在代码块顶部选语言、复制纯文本；支持语法高亮与可选行号 | 10 套界面主题，含 MIUIX 风格的浅、深液态玻璃；支持系统字体、本地 CSS 和可调正文排版 |
| 文件保存在本地，不需要账号 | macOS 窗口、极简现代、GitHub 文档、深色终端 4 种样式 | 设置按任务分组，有主题和代码块预览 |

## 快速开始

当前为 **v0.3.3 开发版**。准备 Rust stable、Node.js 22.15+、pnpm 10 以及系统编译工具后，在项目目录运行：

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

Windows 需要 WebView2 和 MSVC，macOS 需要 Xcode Command Line Tools。详见[贡献指南](docs/CONTRIBUTING.md)。`pnpm dev` 只启动浏览器演示，不能访问本地文件或验证桌面窗口控件。尚未发布正式安装包，macOS 桌面实测仍待完成。

### 常用操作

| 操作 | 快捷键或位置 |
| --- | --- |
| 保存 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>S</kbd> |
| 切换所见即所得 / 源码 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>/</kbd> |
| 打开设置 | <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>,</kbd> |
| 上标、下标、高亮等格式 | 选中文字 → 右键 → 格式 |
| 选择高亮语言 | 代码块顶部 → 语言 |
| 更换代码块样式 | 写作设置 → 代码块 |

源码中可直接写 ` ```python `、` ```rust ` 等围栏语言。富文本转换可能规范化空格或列表等写法；复杂围栏参数、表格和不支持的 HTML 请在源码模式编辑。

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
- [compose-miuix-ui/miuix](https://github.com/compose-miuix-ui/miuix)：HyperOS 风格的圆润几何与通透材质。Inkloom 用独立的 CSS 实现近似观感，不移植其渲染器。

Inkloom 使用 [MIT 许可证](LICENSE)，与上述项目无隶属关系。这些项目作为设计参考，没有复制其源代码、标志或截图；其代码及素材遵循各自的许可。
