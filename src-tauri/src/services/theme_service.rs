use std::{
    fs,
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
};

use super::file_service::is_link;
use crate::models::{error::AppError, theme::ThemeMeta};

const MAX_CSS_BYTES: u64 = 256 * 1024;

type Result<T> = std::result::Result<T, AppError>;

fn builtins() -> Vec<ThemeMeta> {
    [
        (
            "miuix-liquid",
            "MIUIX 液态玻璃",
            "HyperOS 灵感，晶莹高光与圆润玻璃",
            "light",
            ["#e9f3ff", "#122036", "#3482ff"],
        ),
        (
            "miuix-liquid-dark",
            "MIUIX 暗夜液态",
            "深海晶透玻璃与冰蓝亮边",
            "dark",
            ["#0b1322", "#edf4ff", "#5ca4ff"],
        ),
        (
            "apple-glass",
            "苹果毛玻璃",
            "浅色磨砂玻璃与克制蓝",
            "light",
            ["#f4f7fc", "#172033", "#0071e3"],
        ),
        (
            "apple-glass-dark",
            "暗夜毛玻璃",
            "深空磨砂玻璃与柔光描边",
            "dark",
            ["#141920", "#edf3fe", "#5e9eff"],
        ),
        (
            "minimal-light",
            "极简纯白",
            "干净的中性色与靛蓝",
            "light",
            ["#fafbfe", "#252b3a", "#3b5bdb"],
        ),
        (
            "vellum-paper",
            "羊皮暖纸",
            "柔和暖纸与复古墨色",
            "light",
            ["#faf3e6", "#372a23", "#a54f43"],
        ),
        (
            "matcha-mist",
            "清茶微雾",
            "淡青雾色与竹墨绿",
            "light",
            ["#f2f7f2", "#253b30", "#2f7d57"],
        ),
        (
            "obsidian-night",
            "暗夜墨黑",
            "低亮度背景与紫色强调",
            "dark",
            ["#18171c", "#ece8f4", "#a78bfa"],
        ),
        (
            "slate-nord",
            "极光冷灰",
            "北欧冷灰蓝与冰青",
            "dark",
            ["#252d3a", "#e7edf5", "#88cbd3"],
        ),
        (
            "rose-pine",
            "暮色玫瑰",
            "低饱和暮蓝与玫瑰金",
            "dark",
            ["#211e2b", "#f3ebf4", "#ebbcba"],
        ),
    ]
    .into_iter()
    .map(
        |(id, name, description, mode, [bg, fg, accent])| ThemeMeta {
            id: id.into(),
            name: name.into(),
            description: description.into(),
            mode,
            builtin: true,
            preview_bg: bg,
            preview_fg: fg,
            preview_accent: accent,
        },
    )
    .collect()
}

fn valid_stem(stem: &str) -> bool {
    !stem.is_empty()
        && stem.len() <= 64
        && stem.as_bytes()[0].is_ascii_alphanumeric()
        && stem
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn theme_dir(config_dir: &Path) -> Result<PathBuf> {
    let dir = config_dir.join("themes");
    match fs::symlink_metadata(&dir) {
        Ok(meta) if !meta.is_dir() || is_link(&meta) => {
            Err(AppError::InvalidInput("主题目录必须是普通目录"))
        }
        Ok(_) => Ok(dir),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(dir),
        Err(err) => Err(err.into()),
    }
}

pub fn list_themes(config_dir: &Path) -> Result<Vec<ThemeMeta>> {
    let mut themes = builtins();
    let entries = match fs::read_dir(theme_dir(config_dir)?) {
        Ok(entries) => entries,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(themes),
        Err(err) => return Err(err.into()),
    };
    let mut custom = Vec::new();
    for entry in entries {
        let path = entry?.path();
        let Some(stem) = path.file_stem().and_then(|part| part.to_str()) else {
            continue;
        };
        if path.extension().and_then(|part| part.to_str()) != Some("css") || !valid_stem(stem) {
            continue;
        }
        let meta = fs::symlink_metadata(&path)?;
        if !meta.is_file() || is_link(&meta) || meta.len() > MAX_CSS_BYTES {
            continue;
        }
        custom.push(ThemeMeta {
            id: format!("custom:{stem}"),
            name: stem.into(),
            description: "本地 CSS 主题".into(),
            mode: "light",
            builtin: false,
            preview_bg: "#fcfbf9",
            preview_fg: "#252336",
            preview_accent: "#6947bc",
        });
    }
    custom.sort_by(|a, b| a.id.cmp(&b.id));
    themes.extend(custom);
    Ok(themes)
}

pub fn read_custom_theme_css(config_dir: &Path, id: &str) -> Result<String> {
    let stem = id
        .strip_prefix("custom:")
        .filter(|stem| valid_stem(stem))
        .ok_or(AppError::InvalidInput("无效的主题 ID"))?;
    let path = theme_dir(config_dir)?.join(format!("{stem}.css"));
    let meta = fs::symlink_metadata(&path)?;
    if !meta.is_file() || is_link(&meta) || meta.len() > MAX_CSS_BYTES {
        return Err(AppError::InvalidInput(
            "主题必须是大小不超过 256 KiB 的普通 CSS 文件",
        ));
    }
    let mut css = String::new();
    fs::File::open(path)?
        .take(MAX_CSS_BYTES + 1)
        .read_to_string(&mut css)?;
    if css.len() as u64 > MAX_CSS_BYTES {
        return Err(AppError::InvalidInput("主题文件超过 256 KiB"));
    }
    Ok(css)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn returns_ten_builtin_themes_with_no_custom_directory() {
        let dir = tempdir().unwrap();
        let themes = list_themes(dir.path()).unwrap();
        assert_eq!(
            themes
                .iter()
                .map(|theme| theme.id.as_str())
                .collect::<Vec<_>>(),
            [
                "miuix-liquid",
                "miuix-liquid-dark",
                "apple-glass",
                "apple-glass-dark",
                "minimal-light",
                "vellum-paper",
                "matcha-mist",
                "obsidian-night",
                "slate-nord",
                "rose-pine"
            ]
        );
        assert!(themes.iter().all(|theme| theme.builtin));
    }

    #[test]
    fn discovers_css_without_colliding_with_builtin_id() {
        let dir = tempdir().unwrap();
        let themes = dir.path().join("themes");
        fs::create_dir(&themes).unwrap();
        fs::write(
            themes.join("minimal-light.css"),
            ":root { --ink-bg: pink; }",
        )
        .unwrap();
        fs::write(themes.join("ignore.txt"), "not a theme").unwrap();
        assert_eq!(
            list_themes(dir.path()).unwrap().last().unwrap().id,
            "custom:minimal-light"
        );
        assert_eq!(
            read_custom_theme_css(dir.path(), "custom:minimal-light").unwrap(),
            ":root { --ink-bg: pink; }"
        );
    }

    #[test]
    fn rejects_traversal_and_malformed_ids() {
        let dir = tempdir().unwrap();
        for id in [
            "custom:../outside",
            "custom:..\\outside",
            "custom:C:\\outside",
            "custom:",
            "minimal-light",
        ] {
            assert!(matches!(
                read_custom_theme_css(dir.path(), id),
                Err(AppError::InvalidInput(_))
            ));
        }
    }
}
