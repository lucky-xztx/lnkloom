use std::path::Path;
use tauri::Manager;

use super::{blocking, config_dir};
use crate::{
    models::{error::AppError, settings::AppSettings},
    services::{asset_service::AssetSessionState, settings_service},
};

#[tauri::command]
pub fn get_settings(app: tauri::AppHandle) -> Result<AppSettings, AppError> {
    settings_service::load_settings(&config_dir(&app)?)
}

#[tauri::command]
pub async fn put_settings(app: tauri::AppHandle, settings: AppSettings) -> Result<(), AppError> {
    blocking(move || {
        let config = config_dir(&app)?;
        let temp_dir = settings.temp_data_dir.trim();
        if !temp_dir.is_empty()
            && !app
                .state::<AssetSessionState>()
                .is_temp_dir_authorized(Path::new(temp_dir))
            && settings_service::load_settings(&config)?.temp_data_dir != temp_dir
        {
            return Err(AppError::InvalidInput("请通过系统对话框选择临时数据目录"));
        }
        settings_service::save_settings(&config, settings)
    })
    .await
}

#[tauri::command]
pub fn reset_settings(app: tauri::AppHandle) -> Result<AppSettings, AppError> {
    settings_service::reset_settings(&config_dir(&app)?)
}
