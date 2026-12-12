use serde::{Deserialize, Serialize};

pub(crate) const LEGACY_PROSE_FONT: &str = "\"SF Pro Text\", \"Segoe UI Variable Text\", \"PingFang SC\", \"Microsoft YaHei UI\", system-ui, sans-serif";
pub(crate) const LEGACY_CODE_FONT: &str =
    "\"JetBrains Mono\", \"Cascadia Code\", \"SF Mono\", ui-monospace, monospace";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EditorMode {
    Rich,
    Source,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LineEnding {
    Preserve,
    Lf,
    Crlf,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    pub custom_css: String,
    pub show_sidebar: bool,
    pub sidebar_width: u16,
    pub show_status_bar: bool,
    pub show_desk_pet: bool,
    pub show_daily_quote: bool,
    pub font_family: String,
    pub code_font_family: String,
    pub code_block_style: String,
    pub code_block_line_numbers: bool,
    pub font_size: u8,
    pub line_height: f32,
    pub content_max_width: u16,
    pub default_mode: EditorMode,
    pub auto_save: bool,
    pub auto_save_delay_ms: u32,
    pub spell_check: bool,
    pub typewriter_mode: bool,
    pub focus_mode: bool,
    pub tab_size: u8,
    pub line_ending: LineEnding,
    pub image_insert_strategy: String,
    pub assets_folder_name: String,
    pub frame_rate_limit: String,
    pub motion_style: String,
    pub typing_effect: String,
    pub temp_data_dir: String,
    pub ai_provider: String,
    pub ai_base_url: String,
    pub ai_model: String,
    pub ai_default_preset: String,
    pub ai_custom_prompt: String,
    pub pomodoro_focus_minutes: i32,
    pub pomodoro_short_break_minutes: i32,
    pub pomodoro_long_break_minutes: i32,
    pub pomodoro_long_break_interval: i32,
    pub pomodoro_auto_start_break: bool,
    pub pomodoro_auto_start_focus: bool,
    pub pomodoro_sound: String,
    pub pomodoro_volume: i32,
    pub pomodoro_notify: bool,
    pub pomodoro_custom_message: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "apple-glass".into(),
            custom_css: String::new(),
            show_sidebar: true,
            sidebar_width: 252,
            show_status_bar: true,
            show_desk_pet: true,
            show_daily_quote: true,
            font_family: "system".into(),
            code_font_family: "system".into(),
            code_block_style: "macos".into(),
            code_block_line_numbers: true,
            font_size: 17,
            line_height: 1.75,
            content_max_width: 780,
            default_mode: EditorMode::Rich,
            auto_save: false,
            auto_save_delay_ms: 800,
            spell_check: false,
            typewriter_mode: false,
            focus_mode: false,
            tab_size: 2,
            line_ending: LineEnding::Preserve,
            image_insert_strategy: "relative".into(),
            assets_folder_name: "assets".into(),
            frame_rate_limit: "auto".into(),
            motion_style: "standard".into(),
            typing_effect: "off".into(),
            temp_data_dir: String::new(),
            ai_provider: "openai".into(),
            ai_base_url: String::new(),
            ai_model: String::new(),
            ai_default_preset: "auto".into(),
            ai_custom_prompt: String::new(),
            pomodoro_focus_minutes: 25,
            pomodoro_short_break_minutes: 5,
            pomodoro_long_break_minutes: 15,
            pomodoro_long_break_interval: 4,
            pomodoro_auto_start_break: false,
            pomodoro_auto_start_focus: false,
            pomodoro_sound: "chime".into(),
            pomodoro_volume: 70,
            pomodoro_notify: true,
            pomodoro_custom_message: String::new(),
        }
    }
}

pub fn is_valid_assets_folder_name(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let device = matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|suffix| {
            matches!(
                suffix,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    !name.is_empty()
        && name.chars().count() <= 64
        && !name.ends_with(['.', ' '])
        && !device
        && !name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
}

impl AppSettings {
    pub fn normalized(mut self) -> Self {
        match self.theme.as_str() {
            "miuix-liquid" => self.theme = "liquid-glass".into(),
            "miuix-liquid-dark" => self.theme = "liquid-glass-dark".into(),
            _ => {}
        }
        if !matches!(self.frame_rate_limit.as_str(), "auto" | "60" | "30" | "off") {
            self.frame_rate_limit = "auto".into();
        }
        if !matches!(self.motion_style.as_str(), "subtle" | "standard" | "fluid") {
            self.motion_style = "standard".into();
        }
        if !matches!(self.typing_effect.as_str(), "off" | "glow" | "ripple") {
            self.typing_effect = "off".into();
        }
        self.temp_data_dir = self.temp_data_dir.trim().into();
        if !matches!(self.ai_provider.as_str(), "openai" | "claude") {
            self.ai_provider = "openai".into();
        }
        if !matches!(
            self.ai_default_preset.as_str(),
            "auto" | "tech-note" | "article" | "study-summary" | "meeting-brief" | "clean-only"
        ) {
            self.ai_default_preset = "auto".into();
        }
        self.ai_base_url = self.ai_base_url.trim().chars().take(2048).collect();
        self.ai_model = self.ai_model.trim().chars().take(200).collect();
        self.ai_custom_prompt = self.ai_custom_prompt.trim().chars().take(1000).collect();
        self.pomodoro_focus_minutes = self.pomodoro_focus_minutes.clamp(1, 180);
        self.pomodoro_short_break_minutes = self.pomodoro_short_break_minutes.clamp(1, 60);
        self.pomodoro_long_break_minutes = self.pomodoro_long_break_minutes.clamp(1, 90);
        self.pomodoro_long_break_interval = self.pomodoro_long_break_interval.clamp(2, 10);
        if !matches!(
            self.pomodoro_sound.as_str(),
            "chime" | "bell" | "wood" | "digital" | "none"
        ) {
            self.pomodoro_sound = "chime".into();
        }
        self.pomodoro_volume = self.pomodoro_volume.clamp(0, 100);
        self.pomodoro_custom_message = self
            .pomodoro_custom_message
            .trim()
            .chars()
            .take(120)
            .collect();
        let name = self.assets_folder_name.trim();
        self.assets_folder_name = if is_valid_assets_folder_name(name) {
            name
        } else {
            "assets"
        }
        .into();
        if matches!(
            self.font_family.trim(),
            "" | LEGACY_PROSE_FONT | "system-ui, sans-serif"
        ) {
            self.font_family = "system".into();
        }
        if matches!(
            self.code_font_family.trim(),
            "" | LEGACY_CODE_FONT | "ui-monospace, monospace"
        ) {
            self.code_font_family = "system".into();
        }
        self.sidebar_width = self.sidebar_width.clamp(180, 360);
        self.font_size = self.font_size.clamp(12, 28);
        self.line_height = self.line_height.clamp(1.2, 2.6);
        self.content_max_width = self.content_max_width.clamp(460, 1100);
        self.auto_save_delay_ms = self.auto_save_delay_ms.clamp(300, 5000);
        self.tab_size = self.tab_size.clamp(2, 8);
        if !matches!(
            self.code_block_style.as_str(),
            "macos" | "minimal" | "github" | "terminal"
        ) {
            self.code_block_style = "macos".into();
        }
        self
    }
}
