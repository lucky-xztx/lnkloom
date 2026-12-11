use super::config_dir;
use crate::{
    models::{error::AppError, settings::AppSettings},
    services::settings_service,
};

#[tauri::command]
pub fn get_settings(app: tauri::AppHandle) -> Result<AppSettings, AppError> {
    settings_service::load_settings(&config_dir(&app)?)
}

#[tauri::command]
pub fn put_settings(app: tauri::AppHandle, settings: AppSettings) -> Result<(), AppError> {
    settings_service::save_settings(&config_dir(&app)?, settings)
}

#[tauri::command]
pub fn reset_settings(app: tauri::AppHandle) -> Result<AppSettings, AppError> {
    settings_service::reset_settings(&config_dir(&app)?)
}
