use crate::{models::font::SystemFont, services::font_service::list_system_fonts};

#[tauri::command]
pub async fn get_system_fonts() -> Result<Vec<SystemFont>, String> {
    tauri::async_runtime::spawn_blocking(list_system_fonts)
        .await
        .map_err(|_| "无法读取本机字体".to_owned())
}
