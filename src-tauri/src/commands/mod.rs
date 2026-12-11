pub mod file_commands;
pub mod font_commands;
pub mod settings_commands;
pub mod theme_commands;

fn config_dir(
    app: &tauri::AppHandle,
) -> Result<std::path::PathBuf, crate::models::error::AppError> {
    use tauri::Manager;
    app.path()
        .app_config_dir()
        .map_err(|_| crate::models::error::AppError::InvalidInput("无法定位应用配置目录"))
}
