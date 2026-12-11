use std::path::Path;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use super::{blocking, config_dir, file_commands::selected_path};
use crate::{
    models::error::AppError,
    services::{
        asset_service::{self, AssetSessionState, ImageSpan, SaveDocumentResult, SavedImageResult},
        data_dir_service::{self, DataDirInfo},
        settings_service,
    },
};

#[tauri::command]
pub async fn get_data_dir_info(app: AppHandle) -> Result<DataDirInfo, AppError> {
    blocking(move || {
        let settings = settings_service::load_settings(&config_dir(&app)?)?;
        data_dir_service::resolve_runtime_data_dir(&app, &settings.temp_data_dir)
    })
    .await
}

#[tauri::command]
pub async fn pick_temp_data_dir(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<String>, AppError> {
    blocking(move || {
        let dialog = app
            .dialog()
            .file()
            .set_title("选择 Inkloom 临时数据目录")
            .set_parent(&window);
        let Some(dir) = selected_path(dialog.blocking_pick_folder())? else {
            return Ok(None);
        };
        let canon = data_dir_service::probe_writable_dir(&dir)?;
        let path = canon
            .to_str()
            .ok_or(AppError::InvalidInput("目录路径不是有效的 UTF-8"))?
            .to_owned();
        app.state::<AssetSessionState>().authorize_temp_dir(canon);
        Ok(Some(path))
    })
    .await
}

#[tauri::command]
pub async fn save_pasted_image(
    app: AppHandle,
    document_path: Option<String>,
    base64_data: String,
    assets_folder_name: String,
) -> Result<SavedImageResult, AppError> {
    blocking(move || {
        let bytes = asset_service::decode_image(&base64_data)?;
        let temp = if document_path.is_none() {
            let settings = settings_service::load_settings(&config_dir(&app)?)?;
            Some(
                data_dir_service::resolve_runtime_data_dir(&app, &settings.temp_data_dir)?
                    .active_path,
            )
        } else {
            None
        };
        asset_service::save_pasted_image(
            &app.state::<AssetSessionState>(),
            document_path.as_deref().map(Path::new),
            temp.as_deref().map(Path::new),
            &assets_folder_name,
            &bytes,
        )
    })
    .await
}

#[tauri::command]
pub async fn read_local_image(
    app: AppHandle,
    document_path: Option<String>,
    src: String,
) -> Result<String, AppError> {
    blocking(move || {
        asset_service::read_local_image(
            &app.state::<AssetSessionState>(),
            document_path.as_deref().map(Path::new),
            &src,
        )
    })
    .await
}

#[tauri::command]
pub async fn save_document_with_drafts(
    app: AppHandle,
    path: String,
    content: String,
    draft_tokens: Vec<String>,
    assets_folder_name: String,
) -> Result<SaveDocumentResult, AppError> {
    blocking(move || {
        asset_service::save_with_drafts(
            &app.state::<AssetSessionState>(),
            Path::new(&path),
            content,
            draft_tokens,
            &assets_folder_name,
        )
    })
    .await
}

#[tauri::command]
pub async fn save_document_with_assets(
    app: AppHandle,
    path: String,
    source_document_path: Option<String>,
    content: String,
    draft_tokens: Vec<String>,
    relative_images: Vec<String>,
    assets_folder_name: String,
    image_spans: Option<Vec<ImageSpan>>,
) -> Result<SaveDocumentResult, AppError> {
    blocking(move || {
        asset_service::save_with_assets(
            &app.state::<AssetSessionState>(),
            Path::new(&path),
            source_document_path.as_deref().map(Path::new),
            content,
            draft_tokens,
            relative_images,
            &assets_folder_name,
            image_spans,
        )
    })
    .await
}
