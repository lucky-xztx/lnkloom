# 贡献指南

## 环境准备

- 通用：Rust stable、Node.js 22.15+、pnpm 10；提交两个锁文件，首次拉取依赖使用 `pnpm install --frozen-lockfile`。
- Windows：按 [Tauri 前置条件](https://v2.tauri.app/start/prerequisites/) 安装 MSVC C++ Build Tools、Windows SDK 和 WebView2 Runtime。可用 `winget install -e --id Rustlang.Rustup` 安装 Rust，安装后重开终端。
- macOS：运行 `xcode-select --install` 安装 Xcode Command Line Tools，使用 [rustup](https://rustup.rs/) 安装 Rust；签名、公证和安装包验证需要相应的 macOS 环境。

## 开发与验证

按已有分层就近改动；新增或修改服务逻辑，给正常路径和主要失败路径补单测。修复 Bug 时先补能覆盖问题的回归用例，再修复并重跑全部检查。涉及输入法、文件对话框或窗口行为时补充真实桌面回归，不能拿 Web 预览代替。

每次提交前运行以下四项，全部通过后再提交（当前为贡献规范，不是自动 Git 钩子）：

```sh
cargo test --manifest-path src-tauri/Cargo.toml
pnpm typecheck
pnpm test
pnpm build
```

## 中文提交日志

标题用一句中文说清改动；正文按 `1.`、`2.`、`3.` 编号列出改动、修复和验证。版本变化还要同步维护 [CHANGELOG.md](../CHANGELOG.md)。没有修复项不虚构；没执行的系统验证要注明。

```text
fix: 防止无权写入时误标记文档为已保存

1. 保留原文件和编辑区内容，并展示写入失败提示。
2. 补充保存失败的回归测试。
3. Rust 测试、前端类型检查、单元测试与构建全部通过。
```
