# 主题与设置

## 内置主题

| ID | 名称 | 外观 |
| --- | --- | --- |
| `apple-glass` | 苹果毛玻璃（默认） | 清透浅色，蓝色强调 |
| `apple-glass-dark` | 暗夜毛玻璃 | 烟色深空，柔光描边 |
| `minimal-light` | 极简纯白 | 干净中性色，靛蓝强调 |
| `vellum-paper` | 羊皮暖纸 | 暖色纸张，棕红强调 |
| `matcha-mist` | 清茶微雾 | 淡青雾色，竹墨绿强调 |
| `obsidian-night` | 暗夜墨黑 | 低亮度背景，淡紫强调 |
| `slate-nord` | 极光冷灰 | 冷调深灰，冰青强调 |
| `rose-pine` | 暮色玫瑰 | 暮蓝与玫瑰金 |

主题仅改变外观，不修改文档。CSS 变量以 `--ink-` 开头：`bg`、`surface`、`sidebar-bg`、`fg`、`muted`、`border`、`accent`、`code-bg` 控制配色；`font-family`、`code-font`、`font-size`、`line-height`、`content-max-width` 控制排版；`mark-bg` 和 `mark-fg` 控制正文高亮。

毛玻璃主题仅在窗口内模拟玻璃质感，不启用系统原生窗体材质；正文保持稳定底色。`canvas-bg`、`glass-bg`、`glass-border`、`glass-highlight` 和 `blur` 用于调整材质效果。系统请求降低透明度或 WebView 不支持背景模糊时，界面使用实色表面。旧配置显式选择过的主题继续生效；可在状态栏快速切换，或进「写作设置 → 主题与外观」。

在「字体与排版」选择正文字体，在「代码块 → 代码显示」选择代码字体。默认分别跟随系统界面字体和系统等宽字体；桌面版可输入中文、英文或部分字母搜索本机字体。字体只在打开相关设置时读取，不联网、不下载字体。浏览器预览只提供示例，不代表本机已安装列表。字体和底栏主题也支持在当前值上直接输入，按回车确认。

## 自定义主题

把 CSS 保存到应用配置目录下的 `themes/`，如 `themes/my-paper.css`，重启应用后在主题列表中选用。应用配置目录从 Tauri `app_config_dir()` 获取，一般是 Windows `%APPDATA%\dev.inkloom.app` 或 macOS `~/Library/Application Support/dev.inkloom.app`。

```css
:root[data-theme="custom:my-paper"] {
  --ink-bg: #faf6ef;
  --ink-fg: #29241f;
  --ink-accent: #9b4c54;
}
```

文件名（不含 `.css`）用字母或数字开头，其余可用字母、数字、`-` 或 `_`，最长 64 个字符。应用仅扫描该目录的普通 CSS 文件，不沿符号链接读取，并限制单主题大小。自定义 CSS 可能改变或遮挡界面，只使用可信样式。应用级设置中的 CSS 在主题之后加载，覆盖主题同等优先级的规则；直接在设置里选择的排版参数用根节点变量明确生效。应用不提供在线主题下载。

## 代码块

在所见即所得模式中，单击代码块顶部的语言名称，原处文字会全选。直接输入 `py`、`ts`、`rs`、`dkf` 等缩写或部分字母，列表会即时过滤，再用方向键和回车选择；无需另点搜索框。`Esc` 或点击外部可取消，不改变原值。选定的语言会保存为 Markdown 围栏标签。一键复制只复制代码文本。普通单一标签即使未登记在语言列表中，也会保留并以纯文本显示；围栏带额外参数时建议在源码模式编辑。

在「写作设置 → 代码块」选择样式：`macos`（macOS 窗口，默认）、`minimal`（极简现代）、`github`（GitHub 文档）或 `terminal`（深色终端）。行号与代码字体可以单独设置。样式和行号只影响显示，不写进 Markdown。

## `settings.json`

| 分类 | 字段与默认值 |
| --- | --- |
| 外观 | `theme: "apple-glass"`、`customCss: ""`、`showSidebar: true`、`sidebarWidth: 252`、`showStatusBar: true` |
| 排版 | `fontSize: 17`、`lineHeight: 1.75`、`contentMaxWidth: 780` |
| 写作 | `defaultMode: "rich"`（或 `source`）、`autoSave: false`、`autoSaveDelayMs: 800`、`spellCheck: false`、`typewriterMode: false`、`focusMode: false`、`tabSize: 2`、`lineEnding: "preserve"`（或 `lf`/`crlf`） |
| 字体 | `fontFamily: "system"`、`codeFontFamily: "system"`，也可储存系统字体名称 |
| 代码块 | `codeBlockStyle: "macos"`、`codeBlockLineNumbers: true` |
| 图片（预留，M4 接入） | `imageInsertStrategy: "relative"`、`assetsFolderName: "assets"` |

旧版本的默认字体栈会迁移为 `system`，已有自定义设置保留。配置首次使用默认值；读取旧配置时对缺失字段补默认值，不要求用户手动添加新字段。无效 JSON 不会自动覆盖，可以在设置中主动恢复默认值。当前仅保证已知字段，下游版本新增属性不会由旧版本保留。自动保存默认关闭；启用后只保存已有路径的文档，首次保存仍由用户选择位置。
