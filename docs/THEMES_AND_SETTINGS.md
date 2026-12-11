# 主题与设置

## 内置主题

| ID | 名称 | 外观 |
| --- | --- | --- |
| `minimal-light` | 极简白 | 清爽中性，紫色强调 |
| `vellum-paper` | 羊皮暖纸 | 暖色纸张，棕红强调 |
| `obsidian-night` | 暗夜墨黑 | 低亮度背景，淡紫强调 |
| `slate-nord` | 冷灰极光 | 冷调深灰，青色强调 |

主题仅改变外观，不修改文档。CSS 变量以 `--ink-` 开头：`bg`、`surface`、`sidebar-bg`、`fg`、`muted`、`border`、`accent`、`code-bg` 控制配色；`font-family`、`code-font`、`font-size`、`line-height`、`content-max-width` 控制排版。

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

## `settings.json`

| 分类 | 字段与默认值 |
| --- | --- |
| 外观 | `theme: "minimal-light"`、`customCss: ""`、`showSidebar: true`、`sidebarWidth: 252`、`showStatusBar: true` |
| 排版 | `fontFamily: "system-ui, sans-serif"`、`codeFontFamily: "ui-monospace, monospace"`、`fontSize: 17`、`lineHeight: 1.75`、`contentMaxWidth: 780` |
| 写作 | `defaultMode: "rich"`（或 `source`）、`autoSave: false`、`autoSaveDelayMs: 800`、`spellCheck: false`、`typewriterMode: false`、`focusMode: false`、`tabSize: 2`、`lineEnding: "preserve"`（或 `lf`/`crlf`） |
| 图片（预留，M4 接入） | `imageInsertStrategy: "relative"`、`assetsFolderName: "assets"` |

配置首次使用默认值；读取旧配置时对缺失字段补默认值，不要求用户手动添加新字段。无效 JSON 不会自动覆盖，可以在设置中主动恢复默认值。当前仅保证已知字段，下游版本新增属性不会由旧版本保留。自动保存默认关闭；启用后只保存已有路径的文档，首次保存仍由用户选择位置。
