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
2. 源码模式直接更新 Markdown。富文本编辑时由 Tiptap 维护即时状态，输入回调标记待同步，不为每个按键序列化全文。停顿约 300 ms 且不处在输入法组词时，才批量转换 Markdown 供大纲和字数使用。手动保存、切换源码、打开和新建会在需要时显式同步当前内容；保存途中又产生的编辑保留为未保存。格式转换可能规范化空格、标题和列表写法，单纯打开或切换模式不会改写源文件。
3. 检测到尚不支持的结构（如表格、任意 HTML 或引用式链接）则留在源码模式。上标 `^文字^`、下标 `~文字~`、高亮 `==文字==` 和下划线 `<u>文字</u>` 可往返；解析器只在行内正文识别这些扩展，代码中的字符保持原样。它们并非基础 Markdown 标准，其他阅读器的渲染结果可能不同。
4. 保存使用目标目录内的独立临时文件，先写完和同步，再重命名替换原文件。替换失败时保留原文件并返回错误；这不等同于备份，也不能替代外部修改冲突检测。
5. 应用不加载远端界面。Markdown 转换对用于编辑器的 HTML 过滤元素和属性；用户导入的主题是本地信任内容，文档样式与界面样式不共享 HTML 执行权限。

## 代码块与基础控件

围栏语言存储在 Tiptap 代码块节点属性，Markdown 编解码保留单一语言标签。`CodeBlockView` 提供语言选择、行号与纯文本复制；`lowlight` 生成高亮装饰，不改写节点文本，也不在未知标签上尝试全语法识别。代码块样式和行号经设置层应用到根节点 CSS 属性，切换都不需要重建编辑器。

设置按任务分组，`Controls.tsx` 只集中开关、滑块和分段选择的显示与键盘语义；设置组件仍直接调用现有持久化入口，不引入新的状态层。

## 本机字体与可搜索选择器

`font_service` 通过 `fontdb` 枚举本机字体族，按名称去重，只向前端返回族名和是否等宽，不返回文件或字体内容。设置页按需调用 Rust 命令，`spawn_blocking` 隔离文件读取，`OnceLock` 缓存到本次进程结束。系统新增字体后可重启刷新列表；旧自定义字体设置继续生效。

代码语言、主题与字体共用 `SearchableSelect`，本地按名称和别名排序匹配，不使用网络，也不引入新的状态层。普通弹层挂在 `document.body` 以避开编辑区裁剪；设置里的弹层挂载在当前 `<dialog>` 内，保持在同一顶层和焦点区域。

## 右键菜单与启动

`EditorContextMenu` 紧邻编辑器，负责菜单数据、定位和键盘导航；富文本格式通过 Tiptap 命令执行，源码格式直接写入 Markdown。处理剪贴板时遵循系统权限，访问失败时提示使用系统快捷键。格式分组参考 [Typora Markdown 参考](https://support.typora.io/Markdown-Reference/) 和 [快捷键说明](https://support.typora.io/Shortcut-Keys/)。

前端依赖按 React、编辑器、Markdown 和图标分包，设置窗口按需加载。开发预览和生产包不共享启动耗时，这些结构性优化不代表已测得实机冷启动时间。

## 自绘标题栏

桌面主窗口启动时关闭原生窗口装饰，以 Inkloom 顶栏直接承载窗口按钮和文档工具。标题栏使用当前主题的 `--ink-*` 色值和材质，浏览器预览不会渲染桌面窗口按钮。Windows 按钮在右侧，macOS 为左侧三色按钮。自绘按钮不等同于原生非客户区，Windows 11 最大化按钮的悬浮贴靠面板不在本次保证范围内。

`data-tauri-drag-region="deep"` 由 Tauri 处理拖动和双击最大化或还原，交互控件不进入拖动区域。窗口操作权限绑定 `main`；关闭按钮走 `close()` 发起关闭请求，不直接销毁窗口。Tauri 的 `onCloseRequested` 回调通过后内部调用 `destroy()`，因此需要声明对应权限；用户取消未保存提示时不执行销毁。窗口明暗模式在系统支持时同步到系统窗口环境，标题栏主题仍由 CSS 独立控制。

## 平台差异

- Windows 使用 WebView2、MSVC 和 Windows SDK。需要回归 CRLF、中文文件名、覆盖保存、微软拼音组合输入以及高 DPI。
- macOS 使用 WKWebView。需要回归 Command 快捷键、中文输入、原生菜单及不同系统版本上的字体与 CSS 表现。
- 文档文件及配置目录在 Rust 中使用 `Path`/`PathBuf`，前端不自行拼接平台文件路径。换行默认跟随原文件，可显式选择 LF 或 CRLF。

## 参考与取舍

- [Vividmark](https://github.com/scottli139/vividmark)：参考编辑模式如何呈现；Inkloom 首版只保留两种模式，不默认展示并排预览。
- [Toril](https://github.com/kovirlabs/toril)：参考本地文件夹、普通 Markdown 文件和原子保存的产品取舍。
- [Marko](https://github.com/SeanPedersen/Marko)：参考工作区把目录和正文分开；首版不引入 Git、看板或插件系统。

以上作为设计参考，不复制代码。复用第三方代码前先检查许可证与署名要求。
