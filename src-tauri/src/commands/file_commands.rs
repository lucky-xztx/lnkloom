use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath};

use super::blocking;
use crate::{
    models::{
        document::{DocumentPayload, FileNode},
        error::AppError,
    },
    services::{
        asset_service::{normalize_doc_path, AssetSessionState},
        file_service,
    },
};

pub(super) fn selected_path(picked: Option<FilePath>) -> Result<Option<PathBuf>, AppError> {
    picked
        .map(|path| {
            path.into_path()
                .map_err(|_| AppError::InvalidInput("请选择本地文件系统中的路径"))
        })
        .transpose()
}

#[tauri::command]
pub async fn pick_open_document(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<String>, AppError> {
    blocking(move || {
        let dialog = app
            .dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown"])
            .set_parent(&window);
        let Some(path) = selected_path(dialog.blocking_pick_file())? else {
            return Ok(None);
        };
        let path = normalize_doc_path(&path)?;
        if !path.is_file() {
            return Err(AppError::NotFound(path.display().to_string()));
        }
        app.state::<AssetSessionState>().authorize_document(&path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
}

pub(super) fn clean_default_filename<'a>(requested: &'a str, fallback: &'a str) -> &'a str {
    let name = requested.trim();
    if crate::models::settings::is_valid_assets_folder_name(name) {
        name
    } else {
        fallback
    }
}

#[tauri::command]
pub async fn pick_save_document(
    app: AppHandle,
    window: WebviewWindow,
    default_name: Option<String>,
) -> Result<Option<String>, AppError> {
    blocking(move || {
        let dialog = app
            .dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown"])
            .set_file_name(clean_default_filename(
                default_name.as_deref().unwrap_or_default(),
                "未命名.md",
            ))
            .set_parent(&window);
        let Some(path) = selected_path(dialog.blocking_save_file())? else {
            return Ok(None);
        };
        let norm = normalize_doc_path(&path)?;
        app.state::<AssetSessionState>().authorize_document(&norm)?;
        Ok(Some(norm.to_string_lossy().into_owned()))
    })
    .await
}

#[tauri::command]
pub async fn pick_workspace(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<String>, AppError> {
    blocking(move || {
        let Some(path) = selected_path(
            app.dialog()
                .file()
                .set_parent(&window)
                .blocking_pick_folder(),
        )?
        else {
            return Ok(None);
        };
        app.state::<AssetSessionState>()
            .authorize_workspace(&path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
}

#[tauri::command]
pub async fn read_document(app: AppHandle, path: String) -> Result<DocumentPayload, AppError> {
    blocking(move || {
        let norm = app
            .state::<AssetSessionState>()
            .is_doc_authorized(Path::new(&path))?;
        let mut doc = file_service::read_markdown_file(&norm)?;
        // Retain the UI path for matching workspace entries and displaying the title.
        doc.path = path;
        Ok(doc)
    })
    .await
}

#[tauri::command]
pub async fn save_document(app: AppHandle, path: String, content: String) -> Result<(), AppError> {
    blocking(move || {
        let norm = app
            .state::<AssetSessionState>()
            .is_doc_authorized(Path::new(&path))?;
        file_service::write_markdown_file_atomic(&norm, &content)
    })
    .await
}

#[tauri::command]
pub async fn workspace_tree(app: AppHandle, path: String) -> Result<Vec<FileNode>, AppError> {
    blocking(move || {
        app.state::<AssetSessionState>()
            .authorized_workspace(Path::new(&path))?;
        file_service::list_workspace_tree(Path::new(&path))
    })
    .await
}
