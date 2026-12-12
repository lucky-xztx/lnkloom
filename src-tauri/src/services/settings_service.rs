use std::{fs, io::ErrorKind, path::Path};

use super::file_service::write_atomic;
use crate::models::{error::AppError, settings::AppSettings};

type Result<T> = std::result::Result<T, AppError>;
const SETTINGS_FILENAME: &str = "settings.json";

pub fn load_settings(dir: &Path) -> Result<AppSettings> {
    match fs::read_to_string(dir.join(SETTINGS_FILENAME)) {
        Ok(content) => Ok(serde_json::from_str::<AppSettings>(
            content.trim_start_matches('\u{feff}'),
        )?
        .normalized()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(AppSettings::default()),
        Err(error) => Err(error.into()),
    }
}

pub fn save_settings(dir: &Path, settings: AppSettings) -> Result<()> {
    fs::create_dir_all(dir.join("themes"))?;
    let buffer = serde_json::to_vec_pretty(&settings.normalized())?;
    write_atomic(&dir.join(SETTINGS_FILENAME), &buffer)
}

pub fn reset_settings(dir: &Path) -> Result<AppSettings> {
    let settings = AppSettings::default();
    save_settings(dir, settings.clone())?;
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn missing_configuration_uses_defaults() {
        let dir = tempdir().unwrap();
        let settings = load_settings(dir.path()).unwrap();
        assert_eq!(settings, AppSettings::default());
        assert_eq!(settings.theme, "apple-glass");
        assert_eq!(settings.font_family, "system");
        assert_eq!(settings.code_font_family, "system");
    }

    #[test]
    fn round_trip_and_reset_configuration() {
        let dir = tempdir().unwrap();
        let settings = AppSettings {
            theme: "vellum-paper".into(),
            font_size: 19,
            code_block_style: "terminal".into(),
            code_block_line_numbers: false,
            show_desk_pet: false,
            show_daily_quote: false,
            ai_provider: "claude".into(),
            ai_model: "custom-model".into(),
            pomodoro_focus_minutes: 45,
            pomodoro_sound: "wood".into(),
            ..AppSettings::default()
        };
        save_settings(dir.path(), settings.clone()).unwrap();
        assert_eq!(load_settings(dir.path()).unwrap(), settings);
        assert_eq!(reset_settings(dir.path()).unwrap(), AppSettings::default());
        assert_eq!(load_settings(dir.path()).unwrap(), AppSettings::default());
    }

    #[test]
    fn old_settings_get_defaults_and_range_checks() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join(SETTINGS_FILENAME),
            r#"{"showSidebar":false,"fontSize":2,"futureOption":true}"#,
        )
        .unwrap();
        let settings = load_settings(dir.path()).unwrap();
        assert!(!settings.show_sidebar);
        assert_eq!(settings.font_size, 12);
        assert_eq!(settings.line_height, AppSettings::default().line_height);
        assert_eq!(settings.code_block_style, "macos");
        assert!(settings.code_block_line_numbers);
        assert!(settings.show_desk_pet);
        assert!(settings.show_daily_quote);
        assert_eq!(settings.ai_provider, "openai");
        assert_eq!(settings.ai_default_preset, "auto");
        assert_eq!(settings.pomodoro_focus_minutes, 25);
        assert_eq!(settings.pomodoro_volume, 70);
        assert!(settings.pomodoro_notify);
    }

    #[test]
    fn normalizes_layout_and_pomodoro_ranges() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILENAME), r#"{"aiProvider":"other","aiDefaultPreset":"other","aiModel":"  test  ","pomodoroFocusMinutes":-1,"pomodoroShortBreakMinutes":90,"pomodoroLongBreakMinutes":99,"pomodoroLongBreakInterval":20,"pomodoroSound":"other","pomodoroVolume":-3,"pomodoroCustomMessage":"  结束  "}"#).unwrap();
        let settings = load_settings(dir.path()).unwrap();
        assert_eq!(settings.ai_provider, "openai");
        assert_eq!(settings.ai_default_preset, "auto");
        assert_eq!(settings.ai_model, "test");
        assert_eq!(settings.pomodoro_focus_minutes, 1);
        assert_eq!(settings.pomodoro_short_break_minutes, 60);
        assert_eq!(settings.pomodoro_long_break_minutes, 90);
        assert_eq!(settings.pomodoro_long_break_interval, 10);
        assert_eq!(settings.pomodoro_sound, "chime");
        assert_eq!(settings.pomodoro_volume, 0);
        assert_eq!(settings.pomodoro_custom_message, "结束");
    }

    #[test]
    fn invalid_code_block_style_uses_default() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join(SETTINGS_FILENAME),
            r#"{"codeBlockStyle":"legacy","codeBlockLineNumbers":false}"#,
        )
        .unwrap();
        let settings = load_settings(dir.path()).unwrap();
        assert_eq!(settings.code_block_style, "macos");
        assert!(!settings.code_block_line_numbers);
    }

    #[test]
    fn migrates_only_exact_legacy_default_font_stacks() {
        use crate::models::settings::{LEGACY_CODE_FONT, LEGACY_PROSE_FONT};
        let dir = tempdir().unwrap();
        let path = dir.path().join(SETTINGS_FILENAME);
        fs::write(&path, serde_json::json!({"fontFamily": LEGACY_PROSE_FONT, "codeFontFamily": LEGACY_CODE_FONT}).to_string()).unwrap();
        let settings = load_settings(dir.path()).unwrap();
        assert_eq!(settings.font_family, "system");
        assert_eq!(settings.code_font_family, "system");
        fs::write(
            &path,
            serde_json::json!({"fontFamily": "雪松明朝", "codeFontFamily": "Consolas, monospace"})
                .to_string(),
        )
        .unwrap();
        let settings = load_settings(dir.path()).unwrap();
        assert_eq!(settings.font_family, "雪松明朝");
        assert_eq!(settings.code_font_family, "Consolas, monospace");
    }

    #[test]
    fn migrates_glass_ids_and_normalizes_motion_and_storage_settings() {
        let dir = tempdir().unwrap();
        let path = dir.path().join(SETTINGS_FILENAME);
        for (old, new) in [
            ("miuix-liquid", "liquid-glass"),
            ("miuix-liquid-dark", "liquid-glass-dark"),
        ] {
            fs::write(
                &path,
                serde_json::json!({
                    "theme": old, "frameRateLimit": "bad", "assetsFolderName": "CON.png",
                    "motionStyle": "bad", "typingEffect": "bad"
                })
                .to_string(),
            )
            .unwrap();
            let state = load_settings(dir.path()).unwrap();
            assert_eq!(state.theme, new);
            assert_eq!(state.frame_rate_limit, "auto");
            assert_eq!(state.motion_style, "standard");
            assert_eq!(state.typing_effect, "off");
            assert_eq!(state.assets_folder_name, "assets");
            assert!(state.temp_data_dir.is_empty());
        }
        fs::write(&path, serde_json::json!({
            "frameRateLimit": "30", "assetsFolderName": "  图片 材料  ", "tempDataDir": "  ./example  ",
            "motionStyle": "fluid", "typingEffect": "glow"
        }).to_string()).unwrap();
        let state = load_settings(dir.path()).unwrap();
        assert_eq!(state.frame_rate_limit, "30");
        assert_eq!(state.motion_style, "fluid");
        assert_eq!(state.typing_effect, "glow");
        assert_eq!(state.assets_folder_name, "图片 材料");
        assert_eq!(state.temp_data_dir, "./example");
    }

    #[test]
    fn corrupt_settings_are_reported_without_overwriting() {
        let dir = tempdir().unwrap();
        let path = dir.path().join(SETTINGS_FILENAME);
        fs::write(&path, "{").unwrap();
        assert!(matches!(load_settings(dir.path()), Err(AppError::Serde(_))));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{");
    }
}
