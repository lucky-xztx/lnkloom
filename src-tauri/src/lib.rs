mod commands;
mod models;
mod services;

use commands::{
    ai_commands, asset_commands, export_commands, file_commands, font_commands, search_commands,
    settings_commands, theme_commands,
};
use services::{
    asset_service::AssetSessionState, search_service::WorkspaceSearchState, settings_service,
};
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AssetSessionState::default())
        .manage(WorkspaceSearchState::default())
        .setup(|app| {
            let settings = app
                .path()
                .app_config_dir()
                .ok()
                .and_then(|dir| settings_service::load_settings(&dir).ok())
                .unwrap_or_default();
            let backdrop = match settings.theme.as_str() {
                "liquid-glass" => "liquid-light",
                "liquid-glass-dark" => "liquid-dark",
                _ => return Ok(()),
            };
            if let Some(window) = app.get_webview_window("main") {
                let _ = theme_commands::apply_window_backdrop(&window, backdrop);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            file_commands::pick_open_document,
            file_commands::pick_save_document,
            file_commands::pick_workspace,
            file_commands::read_document,
            file_commands::save_document,
            file_commands::workspace_tree,
            asset_commands::get_data_dir_info,
            asset_commands::pick_temp_data_dir,
            asset_commands::save_pasted_image,
            asset_commands::read_local_image,
            asset_commands::save_document_with_drafts,
            asset_commands::save_document_with_assets,
            export_commands::export_html_file,
            export_commands::export_text_file,
            export_commands::export_docx_file,
            search_commands::search_workspace,
            search_commands::replace_in_workspace,
            font_commands::get_system_fonts,
            settings_commands::get_settings,
            settings_commands::put_settings,
            settings_commands::reset_settings,
            ai_commands::get_ai_key_status,
            ai_commands::save_ai_api_key,
            ai_commands::test_ai_connection,
            ai_commands::format_markdown_with_ai,
            theme_commands::get_themes,
            theme_commands::get_theme_css,
            theme_commands::set_window_backdrop,
        ])
        .run(tauri::generate_context!())
        .expect("Inkloom could not start");
}
