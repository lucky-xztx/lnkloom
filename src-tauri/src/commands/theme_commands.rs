use super::config_dir;
use crate::{
    models::{error::AppError, theme::ThemeMeta},
    services::theme_service,
};

#[tauri::command]
pub fn get_themes(app: tauri::AppHandle) -> Result<Vec<ThemeMeta>, AppError> {
    theme_service::list_themes(&config_dir(&app)?)
}

#[tauri::command]
pub fn get_theme_css(app: tauri::AppHandle, id: String) -> Result<String, AppError> {
    theme_service::read_custom_theme_css(&config_dir(&app)?, &id)
}
