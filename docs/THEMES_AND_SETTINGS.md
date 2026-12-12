# 主题与设置

## 内置主题

| ID | 名称 | 外观 |
| --- | --- | --- |
| `liquid-glass` | 液态玻璃 | 中性浅色，桌面背景交由系统玻璃合成 |
| `liquid-glass-dark` | 暗夜液态玻璃 | 中性暗色，桌面背景交由系统玻璃合成 |
| `apple-glass` | 苹果毛玻璃（默认） | 浅色磨砂，蓝色强调 |
| `apple-glass-dark` | 暗夜毛玻璃 | 深色磨砂，柔光描边 |
| `minimal-light` | 极简纯白 | 干净中性色，靛蓝强调 |
| `vellum-paper` | 羊皮暖纸 | 暖色纸张，棕红强调 |
| `matcha-mist` | 清茶微雾 | 淡青雾色，竹墨绿强调 |
| `obsidian-night` | 暗夜墨黑 | 低亮度背景，淡紫强调 |
| `slate-nord` | 极光冷灰 | 冷调深灰，冰青强调 |
| `rose-pine` | 暮色玫瑰 | 暮蓝与玫瑰金 |

主题仅改变外观，不修改文档。CSS 变量以 `--ink-` 开头：`bg`、`surface`、`sidebar-bg`、`fg`、`muted`、`border`、`accent`、`code-bg` 控制配色；`font-family`、`code-font`、`font-size`、`line-height`、`content-max-width` 控制排版；`mark-bg` 和 `mark-fg` 控制正文高亮。

浅色和暗夜液态玻璃不再绘制蓝紫渐变。桌面版本让窗口背景透明，Windows 请求系统 Acrylic；macOS 26 起请求 Liquid Glass Clear，较旧 macOS 回退到系统 HUD 模糊。壁纸或背后窗口是否可见、模糊强度和颜色由系统合成决定，可能受系统设置或窗口状态影响。正文保留一层较淡的中性衬底。其余八套主题保持原有不透明窗口观感，原有苹果毛玻璃不变。

`canvas-bg`、`glass-bg`、`glass-border`、`glass-highlight`、`blur`、`liquid-sheen` 和 `liquid-rim` 用于调整显示材质。浏览器预览没有桌面背景，只展示中性浅灰和石墨底。WebView 报告系统偏好「降低透明度」时关闭原生效果；窗口背景命令报错时也保留中性实色回退。旧 ID `miuix-liquid` 和 `miuix-liquid-dark` 自动迁移，默认的苹果毛玻璃不变。可在状态栏输入「液态」，或打开「写作设置 → 主题与外观」切换。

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

## 动效、帧率与刷新率

「写作设置 → 动效与输入」可选择轻量、标准（默认）或细腻。轻量减少位移，细腻增加标签滑动和弹性过渡。滚动条只在对应区域滚动时出现，停下后自动隐藏，悬停不会唤出滚动条。

标准和细腻档下，设置、排版和弹出菜单从入口展开，关闭时收回原处。连续按 Ctrl/⌘ + , 或反复切换侧栏时，动画从当前速度和位置折返。细腻档下，设置导航和侧栏标签的选中背景也会跟随移动。

动效帧率默认「自动」，跟随当前窗口的刷新节奏。显示的 Hz 来自短暂采样。60/30 档限制弹簧过渡、应用平滑滚动和滚动条淡出的更新频率。选择关闭或系统启用减少动态效果时，界面动效和落笔反馈都会暂停。

打字效果默认关闭。选择柔光或涟漪后，可在下方试打，试打内容不会保存。正文和源码都支持，输入法在确认选词后触发。只改变光标旁的显示，不改文档或撤销记录。「编辑器行为 → 打字机模式」仍独立控制输入位置是否靠近视口中央。

## 临时数据与图片

在「写作设置 → 编辑器行为」可查看生效目录、选择自定义位置或恢复默认。Windows 发布版优先使用可写的 `<安装目录>/data`，不可用就回退到 Tauri 的用户应用数据目录下的 `data`；开发版和 macOS 默认使用用户目录，不写入 `.app`。自定义路径不可用时会显示回退原因。写入探测不修改权限，也不请求提权。`settings.json` 和本地主题仍位于应用配置目录。

未命名文档的截图暂存在临时目录的 `draft-assets` 中，不会因为修改临时路径就丢失当前会话的草稿图片。保存后图片以相对地址引用 Markdown 同目录下的图片子目录（默认 `assets`）；移动文档时一并移动该子目录。更改子目录名只影响之后写入的图片。临时文件可能保留以便本次会话撤销，不等同于文档自动恢复。

## `settings.json`

| 分类 | 字段与默认值 |
| --- | --- |
| 外观 | `theme: "apple-glass"`、`customCss: ""`、`showSidebar: true`、`sidebarWidth: 252`、`showStatusBar: true` |
| 排版 | `fontSize: 17`、`lineHeight: 1.75`、`contentMaxWidth: 780` |
| 写作 | `defaultMode: "rich"`（或 `source`）、`autoSave: false`、`autoSaveDelayMs: 800`、`spellCheck: false`、`typewriterMode: false`、`focusMode: false`、`tabSize: 2`、`lineEnding: "preserve"`（或 `lf`/`crlf`） |
| 字体 | `fontFamily: "system"`、`codeFontFamily: "system"`，也可储存系统字体名称 |
| 代码块 | `codeBlockStyle: "macos"`、`codeBlockLineNumbers: true` |
| 动效 | `frameRateLimit: "auto"`（或 `60`、`30`、`off`） |
| 过渡风格 | `motionStyle: "standard"`（或 `subtle`、`fluid`） |
| 落笔反馈 | `typingEffect: "off"`（或 `glow`、`ripple`） |
| 数据与图片 | `tempDataDir: ""`（自动）、`imageInsertStrategy: "relative"`、`assetsFolderName: "assets"` |

旧版本的默认字体栈会迁移为 `system`，已有自定义设置保留。配置首次使用默认值；读取旧配置时对缺失字段补默认值，不要求用户手动添加新字段。无效 JSON 不会自动覆盖，可以在设置中主动恢复默认值。当前仅保证已知字段，下游版本新增属性不会由旧版本保留。自动保存默认关闭；启用后只保存已有路径的文档，首次保存仍由用户选择位置。
