use super::config_dir;
use crate::{
    models::{error::AppError, theme::ThemeMeta},
    services::theme_service,
};
#[cfg(target_os = "windows")]
use tauri::window::Color;
#[cfg(target_os = "macos")]
use tauri::window::EffectState;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use tauri::window::{Effect, EffectsBuilder};
use tauri::{Theme, WebviewWindow};

#[tauri::command]
pub fn get_themes(app: tauri::AppHandle) -> Result<Vec<ThemeMeta>, AppError> {
    theme_service::list_themes(&config_dir(&app)?)
}

#[tauri::command]
pub fn get_theme_css(app: tauri::AppHandle, id: String) -> Result<String, AppError> {
    theme_service::read_custom_theme_css(&config_dir(&app)?, &id)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BackdropMode {
    None,
    Light,
    Dark,
}

fn parse_backdrop_mode(mode: &str) -> Result<BackdropMode, AppError> {
    match mode {
        "none" => Ok(BackdropMode::None),
        "liquid-light" => Ok(BackdropMode::Light),
        "liquid-dark" => Ok(BackdropMode::Dark),
        _ => Err(AppError::InvalidInput("无效的窗口背景模式")),
    }
}

pub(crate) fn apply_window_backdrop(window: &WebviewWindow, mode: &str) -> Result<(), AppError> {
    let mode = parse_backdrop_mode(mode)?;
    let failed = |_| AppError::InvalidInput("无法切换窗口背景材质");
    if mode == BackdropMode::None {
        return window.set_effects(None).map_err(failed);
    }
    let dark = mode == BackdropMode::Dark;
    let _ = window.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));

    #[cfg(target_os = "windows")]
    let effects = Some(
        EffectsBuilder::new()
            .effect(Effect::Acrylic)
            .color(if dark {
                Color(14, 16, 22, 110)
            } else {
                Color(255, 255, 255, 22)
            })
            .build(),
    );
    #[cfg(target_os = "macos")]
    let effects = Some(
        EffectsBuilder::new()
            .effects([Effect::LiquidGlassClear, Effect::HudWindow])
            .state(EffectState::Active)
            .radius(14.0)
            .build(),
    );
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let effects = None;

    window.set_effects(effects).map_err(failed)
}

#[tauri::command]
pub fn set_window_backdrop(window: WebviewWindow, mode: String) -> Result<(), AppError> {
    if window.label() != "main" {
        return Err(AppError::InvalidInput("只允许切换主窗口的背景材质"));
    }
    apply_window_backdrop(&window, &mode)
}

#[cfg(test)]
mod tests {
    use super::{parse_backdrop_mode, BackdropMode};

    #[test]
    fn only_allows_supported_window_backdrop_modes() {
        assert_eq!(parse_backdrop_mode("none").unwrap(), BackdropMode::None);
        assert_eq!(
            parse_backdrop_mode("liquid-light").unwrap(),
            BackdropMode::Light
        );
        assert_eq!(
            parse_backdrop_mode("liquid-dark").unwrap(),
            BackdropMode::Dark
        );
        for mode in ["", "blur", "liquid-dark ", "custom:glass"] {
            assert!(parse_backdrop_mode(mode).is_err());
        }
    }
}
