use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeMeta {
    pub id: String,
    pub name: String,
    pub description: String,
    pub mode: &'static str,
    pub builtin: bool,
    pub preview_bg: &'static str,
    pub preview_fg: &'static str,
    pub preview_accent: &'static str,
}
