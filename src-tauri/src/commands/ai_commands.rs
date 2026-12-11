use super::{blocking, config_dir};
use crate::{
    models::error::AppError,
    services::ai_service::{self, AiEndpoint, FormatResult, KeyStatus},
};

#[tauri::command]
pub async fn get_ai_key_status(
    app: tauri::AppHandle,
    provider: String,
    base_url: String,
) -> Result<KeyStatus, AppError> {
    blocking(move || ai_service::key_status(&config_dir(&app)?, &provider, &base_url)).await
}

#[tauri::command]
pub async fn save_ai_api_key(
    app: tauri::AppHandle,
    provider: String,
    base_url: String,
    api_key: String,
) -> Result<KeyStatus, AppError> {
    blocking(move || ai_service::save_api_key(&config_dir(&app)?, &provider, &base_url, &api_key))
        .await
}

async fn saved_key(app: tauri::AppHandle, endpoint: &AiEndpoint) -> Result<String, AppError> {
    let endpoint = endpoint.clone();
    blocking(move || ai_service::load_required_key(&config_dir(&app)?, &endpoint)).await
}

#[tauri::command]
pub async fn test_ai_connection(
    app: tauri::AppHandle,
    provider: String,
    base_url: String,
    model: String,
    api_key: Option<String>,
) -> Result<(), AppError> {
    let endpoint = AiEndpoint::new(&provider, &base_url)?;
    let key = match api_key {
        Some(key) if !key.trim().is_empty() => key,
        _ => saved_key(app, &endpoint).await?,
    };
    ai_service::test_connection(&endpoint, &model, &key).await
}

#[tauri::command]
pub async fn format_markdown_with_ai(
    app: tauri::AppHandle,
    provider: String,
    base_url: String,
    model: String,
    preset: String,
    instruction: String,
    markdown: String,
) -> Result<FormatResult, AppError> {
    let endpoint = AiEndpoint::new(&provider, &base_url)?;
    let key = saved_key(app, &endpoint).await?;
    ai_service::format_markdown(&endpoint, &model, &key, &preset, &instruction, &markdown).await
}
