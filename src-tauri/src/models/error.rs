use serde::{Serialize, Serializer};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("文件系统错误：{0}")]
    Io(#[from] std::io::Error),
    #[error("设置格式错误：{0}")]
    Serde(#[from] serde_json::Error),
    #[error("{0}")]
    InvalidInput(&'static str),
    #[error("找不到：{0}")]
    NotFound(String),
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}
