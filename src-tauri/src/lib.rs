mod commands;
mod models;
mod services;

use commands::{file_commands, font_commands, settings_commands, theme_commands};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            file_commands::read_document,
            file_commands::save_document,
            file_commands::workspace_tree,
            font_commands::get_system_fonts,
            settings_commands::get_settings,
            settings_commands::put_settings,
            settings_commands::reset_settings,
            theme_commands::get_themes,
            theme_commands::get_theme_css,
        ])
        .run(tauri::generate_context!())
        .expect("Inkloom could not start");
}
