use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use super::{
    blocking,
    file_commands::{clean_default_filename, selected_path},
};
use crate::{
    models::error::AppError,
    services::{
        asset_service::AssetSessionState,
        export_service::{self, ExportDocument, ExportFormat},
    },
};

fn pick_export_path(
    app: &AppHandle,
    window: &WebviewWindow,
    format: ExportFormat,
    requested_name: Option<&str>,
) -> Result<Option<PathBuf>, AppError> {
    let requested = clean_default_filename(requested_name.unwrap_or_default(), format.fallback());
    let default_name = if format.matches_extension(Path::new(requested)) {
        requested.to_owned()
    } else {
        // Accept either a title or a complete name as a suggestion, never a path.
        format!("{requested}.{}", format.extension())
    };
    let dialog = app
        .dialog()
        .file()
        .add_filter(format.label(), &[format.extension()])
        .set_file_name(default_name)
        .set_parent(window);
    selected_path(dialog.blocking_save_file())
}

async fn export_utf8_file(
    app: AppHandle,
    window: WebviewWindow,
    format: ExportFormat,
    payload: String,
    default_name: Option<String>,
) -> Result<Option<String>, AppError> {
    blocking(move || {
        let Some(path) = pick_export_path(&app, &window, format, default_name.as_deref())? else {
            return Ok(None);
        };
        export_service::write_export(&path, format, payload.as_bytes()).map(Some)
    })
    .await
}

#[tauri::command]
pub async fn export_html_file(
    app: AppHandle,
    window: WebviewWindow,
    html: String,
    default_name: Option<String>,
) -> Result<Option<String>, AppError> {
    export_utf8_file(app, window, ExportFormat::Html, html, default_name).await
}

#[tauri::command]
pub async fn export_text_file(
    app: AppHandle,
    window: WebviewWindow,
    text: String,
    default_name: Option<String>,
) -> Result<Option<String>, AppError> {
    export_utf8_file(app, window, ExportFormat::Text, text, default_name).await
}

#[tauri::command]
pub async fn export_docx_file(
    app: AppHandle,
    window: WebviewWindow,
    doc: ExportDocument,
    document_path: Option<String>,
    default_name: Option<String>,
) -> Result<Option<String>, AppError> {
    blocking(move || {
        let format = ExportFormat::Word;
        let Some(path) = pick_export_path(&app, &window, format, default_name.as_deref())? else {
            return Ok(None);
        };
        let bytes = export_service::make_docx(&doc, |src| {
            crate::services::asset_service::read_authorized_image_bytes(
                &app.state::<AssetSessionState>(),
                document_path.as_deref().map(Path::new),
                src,
            )
            .ok()
        })?;
        export_service::write_export(&path, format, &bytes).map(Some)
    })
    .await
}
