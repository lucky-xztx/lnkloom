# 架构设计

```mermaid
flowchart LR
    ui["React 组件与 Tiptap 编辑区"] --> state["Zustand 文档与设置状态"]
    state --> bridge["TypeScript IPC 封装"]
    bridge <-->|"Tauri v2 IPC"| commands["Rust commands：参数与路径适配"]
    commands --> services["Rust services：文件、设置、主题"]
    services --> models["Rust models：数据和错误"]
    services <--> disk["本地 Markdown 和应用配置目录"]
```

## 分到够用就好

- `src/components` 组织界面和交互；`src/stores` 管理跨组件状态。组件内部的临时交互状态仍用 React 本地状态。
- `src/bridge` 是前端唯一调用桌面命令的入口，`src/types` 定义共享数据形状，`src/utils` 提供 Markdown 解析和转换。浏览器演示使用本地预览状态，不冒充桌面文件系统。
- `src-tauri/src/commands` 处理 IPC 和系统路径，不写业务规则；`services` 使用标准库处理文件与配置，独立于 Tauri Runtime；`models` 只定义共享结构和错误。
- 有第二种真实实现时再引入 trait；有第二个实际消费者时再考虑独立 crate。当前不用 DI 容器、Repository 层或全局事件总线。

## 文档数据与保存

1. 磁盘上的 UTF-8 `.md` / `.markdown` 是持久化真源；未保存的编辑缓冲区只保存在内存中。
2. 源码模式直接更新 Markdown。富文本模式使用 `marked` 和 `turndown` 做 M0 双向转换，转换可能统一空格、标题和列表等写法。源文档只在用户实际编辑时更新，不因切换模式或重新打开而重写。
3. 检测到尚不支持的结构（如表格、内嵌 HTML 或引用式链接）则留在源码模式，以避免保存时丢失内容。M1 用真实文档样本完善往返保真。
4. 保存使用目标目录内的独立临时文件，先写完和同步，再重命名替换原文件。替换失败时保留原文件并返回错误；这不等同于备份，也不能替代外部修改冲突检测。
5. 应用不加载远端界面。Markdown 转换对用于编辑器的 HTML 过滤元素和属性；用户导入的主题是本地信任内容，文档样式与界面样式不共享 HTML 执行权限。

## 平台差异

- Windows 使用 WebView2、MSVC 和 Windows SDK。需要回归 CRLF、中文文件名、覆盖保存、微软拼音组合输入以及高 DPI。
- macOS 使用 WKWebView。需要回归 Command 快捷键、中文输入、原生菜单及不同系统版本上的字体与 CSS 表现。
- 文档文件及配置目录在 Rust 中使用 `Path`/`PathBuf`，前端不自行拼接平台文件路径。换行默认跟随原文件，可显式选择 LF 或 CRLF。

## 参考与取舍

- [Vividmark](https://github.com/scottli139/vividmark)：参考编辑模式如何呈现；Inkloom 首版只保留两种模式，不默认展示并排预览。
- [Toril](https://github.com/kovirlabs/toril)：参考本地文件夹、普通 Markdown 文件和原子保存的产品取舍。
- [Marko](https://github.com/SeanPedersen/Marko)：参考工作区把目录和正文分开；首版不引入 Git、看板或插件系统。

以上作为设计参考，不复制代码。复用第三方代码前先检查许可证与署名要求。
