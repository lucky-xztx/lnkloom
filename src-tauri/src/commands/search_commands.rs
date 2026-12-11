use std::path::Path;
use tauri::{AppHandle, Manager};

use super::blocking;
use crate::{
    models::error::AppError,
    services::{
        asset_service::AssetSessionState,
        search_service::{
            self, SearchOptions, WorkspaceReplaceResult, WorkspaceSearchResult,
            WorkspaceSearchState,
        },
    },
};

#[tauri::command]
pub async fn search_workspace(
    app: AppHandle,
    workspace: String,
    options: SearchOptions,
) -> Result<WorkspaceSearchResult, AppError> {
    let permit = app.state::<WorkspaceSearchState>().try_begin(false)?;
    blocking(move || {
        let _permit = permit;
        search_service::search_workspace(
            &app.state::<AssetSessionState>(),
            &app.state::<WorkspaceSearchState>(),
            Path::new(&workspace),
            options,
        )
    })
    .await
}

#[tauri::command]
pub async fn replace_in_workspace(
    app: AppHandle,
    workspace: String,
    plan_token: String,
    replacement: String,
) -> Result<WorkspaceReplaceResult, AppError> {
    let permit = app.state::<WorkspaceSearchState>().try_begin(true)?;
    blocking(move || {
        let _permit = permit;
        search_service::replace_in_workspace(
            &app.state::<AssetSessionState>(),
            &app.state::<WorkspaceSearchState>(),
            Path::new(&workspace),
            &plan_token,
            &replacement,
        )
    })
    .await
}
