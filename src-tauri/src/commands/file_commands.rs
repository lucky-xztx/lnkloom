use std::path::Path;

use crate::{
    models::{
        document::{DocumentPayload, FileNode},
        error::AppError,
    },
    services::file_service,
};

#[tauri::command]
pub fn read_document(path: String) -> Result<DocumentPayload, AppError> {
    file_service::read_markdown_file(Path::new(&path))
}

#[tauri::command]
pub fn save_document(path: String, content: String) -> Result<(), AppError> {
    file_service::write_markdown_file_atomic(Path::new(&path), &content)
}

#[tauri::command]
pub fn workspace_tree(path: String) -> Result<Vec<FileNode>, AppError> {
    file_service::list_workspace_tree(Path::new(&path))
}
