# Inkloom

Inkloom（*ink*，墨水 + *loom*，织机）是一款受 Typora 启发的开源 Markdown 桌面编辑器，面向 Windows 和 macOS。它以本地 `.md` 文件为中心，想做的是让写作者少看工具栏、多看正文，也能把界面调成自己习惯的样子。

## v0.1.0 开发基线

- 在同一编辑区切换所见即所得与 Markdown 源码。富文本暂只覆盖常用结构，不保证保存时保留原有 Markdown 排版；对检测到的未支持语法，请使用源码模式。
- 四套内置主题、字体字号、行高和正文宽度设置；可加载本地主题或添加自定义 CSS。
- 打开、新建和保存本地 Markdown 文件；打开文件夹可浏览文档树，另有标题大纲。
- 这是开发基线，不是正式安装包。macOS 支持仍需实机验证。

## 本地开发

代码采用 Tauri v2 + Rust、React 19 + TypeScript、Tailwind CSS v4 与 Tiptap。Rust 负责文件、设置及系统集成；前端负责写作界面和 Markdown 编辑。准备 Rust stable、Node.js 22（建议 22.15+）、pnpm 10 及对应系统依赖，见[贡献指南](docs/CONTRIBUTING.md)。

```sh
pnpm install
pnpm tauri dev
```

`pnpm dev` 可在浏览器中使用示例文档体验界面；浏览器预览不访问本地文件，预览草稿与设置保存在浏览器中。

提交前运行：

```sh
cargo test --manifest-path src-tauri/Cargo.toml
pnpm typecheck
pnpm test
pnpm build
```

## 文档

- [文档中心](docs/README.md)
- [架构设计](docs/ARCHITECTURE.md)
- [开发路线图](docs/ROADMAP.md)
- [主题与设置](docs/THEMES_AND_SETTINGS.md)
- [贡献指南](docs/CONTRIBUTING.md)
- [中文更新日志](CHANGELOG.md)

源代码按 [MIT](LICENSE) 协议开源。Inkloom 与 Typora 无隶属关系。
