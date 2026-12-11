pub mod ai_commands;
pub mod asset_commands;
pub mod export_commands;
pub mod file_commands;
pub mod font_commands;
pub mod search_commands;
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

pub(super) async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, crate::models::error::AppError> + Send + 'static,
) -> Result<T, crate::models::error::AppError> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| crate::models::error::AppError::InvalidInput("后台文件操作未完成，请重试"))?
}
