use serde::Serialize;
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::Manager;

use super::file_service::is_link;
use crate::models::error::AppError;

type Result<T> = std::result::Result<T, AppError>;
static PROBE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirInfo {
    // Keep the original prefix for UI display; use canonical paths for authorization.
    pub active_path: String,
    pub install_data_path: Option<String>,
    pub default_fallback_path: String,
    pub is_custom: bool,
    pub fallback_reason: Option<String>,
}

pub(super) fn check_dir(path: &Path, allow_missing: bool) -> Result<()> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(AppError::InvalidInput(
            "请选择绝对目录，且路径不能含有上级目录跳转",
        ));
    }
    for dir in path.ancestors().filter(|p| p.has_root()) {
        match fs::symlink_metadata(dir) {
            Ok(meta) if meta.is_dir() && !is_link(&meta) => {}
            Err(err) if err.kind() == ErrorKind::NotFound && allow_missing => {}
            Err(err) => return Err(err.into()),
            _ => {
                return Err(AppError::InvalidInput(
                    "目录不能包含符号链接、目录联接或普通文件",
                ))
            }
        }
    }
    Ok(())
}

pub fn probe_writable_dir(dir: &Path) -> Result<PathBuf> {
    check_dir(dir, true)?;
    fs::create_dir_all(dir)?;
    check_dir(dir, false)?;
    let canon = fs::canonicalize(dir)?;
    for _ in 0..64 {
        let seq = PROBE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let probe = canon.join(format!(".inkloom-probe-{}-{seq}", std::process::id()));
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&probe) {
            Ok(file) => file,
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.into()),
        };
        let wrote = file.write_all(b"1");
        drop(file);
        let removed = fs::remove_file(probe);
        wrote?;
        removed?;
        return Ok(canon);
    }
    Err(AppError::InvalidInput("无法创建目录写入探针"))
}

pub fn resolve_data_dir(
    custom: &str,
    exe_dir: Option<&Path>,
    app_local: &Path,
) -> Result<DataDirInfo> {
    let install = exe_dir.map(|path| path.join("data"));
    let fallback = app_local.join("data");
    let mut info = DataDirInfo {
        active_path: String::new(),
        install_data_path: install
            .as_ref()
            .map(|dir| dir.to_string_lossy().into_owned()),
        default_fallback_path: fallback.to_string_lossy().into_owned(),
        is_custom: false,
        fallback_reason: None,
    };
    let mut reasons = Vec::new();
    if !custom.trim().is_empty() {
        let dir = Path::new(custom.trim());
        match probe_writable_dir(dir) {
            Ok(_) => {
                info.active_path = dir.to_string_lossy().into_owned();
                info.is_custom = true;
                return Ok(info);
            }
            Err(err) => reasons.push(format!("自定义目录不可用，已改用默认目录：{err}")),
        }
    }
    if let Some(dir) = install {
        match probe_writable_dir(&dir) {
            Ok(_) => {
                info.active_path = dir.to_string_lossy().into_owned();
                info.fallback_reason = (!reasons.is_empty()).then(|| reasons.join("；"));
                return Ok(info);
            }
            Err(err) => reasons.push(format!("安装目录不可写或不可用，已改用用户数据目录：{err}")),
        }
    }
    probe_writable_dir(&fallback)?;
    info.active_path = info.default_fallback_path.clone();
    info.fallback_reason = (!reasons.is_empty()).then(|| reasons.join("；"));
    Ok(info)
}

pub fn resolve_runtime_data_dir(app: &tauri::AppHandle, custom: &str) -> Result<DataDirInfo> {
    let app_local = app
        .path()
        .app_local_data_dir()
        .map_err(|_| AppError::InvalidInput("无法定位用户应用数据目录"))?;
    #[cfg(all(windows, not(debug_assertions)))]
    let exe = std::env::current_exe().ok();
    #[cfg(not(all(windows, not(debug_assertions))))]
    let exe: Option<PathBuf> = None;
    resolve_data_dir(custom, exe.as_deref().and_then(Path::parent), &app_local)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn prefers_install_data_and_obeys_custom_directory() {
        let root = tempdir().unwrap();
        let install = root.path().join("install");
        let local = root.path().join("local");
        let info = resolve_data_dir("", Some(&install), &local).unwrap();
        assert_eq!(Path::new(&info.active_path), install.join("data"));
        assert!(info.fallback_reason.is_none());
        let custom = root.path().join("自选路径");
        let info = resolve_data_dir(custom.to_str().unwrap(), Some(&install), &local).unwrap();
        assert!(info.is_custom);
        assert_eq!(Path::new(&info.active_path), custom);
        assert_eq!(fs::read_dir(custom).unwrap().count(), 0);
    }

    #[test]
    fn unavailable_install_path_falls_back_without_touching_existing_file() {
        let root = tempdir().unwrap();
        let install = root.path().join("install");
        fs::create_dir(&install).unwrap();
        fs::write(install.join("data"), b"original").unwrap();
        let local = root.path().join("local");
        let info = resolve_data_dir("relative", Some(&install), &local).unwrap();
        assert_eq!(Path::new(&info.active_path), local.join("data"));
        let reason = info.fallback_reason.unwrap();
        assert!(reason.contains("自定义目录") && reason.contains("安装目录"));
        assert_eq!(fs::read(install.join("data")).unwrap(), b"original");
    }

    #[test]
    fn rejects_relative_and_parent_dir() {
        let root = tempdir().unwrap();
        assert!(probe_writable_dir(Path::new("relative")).is_err());
        assert!(probe_writable_dir(&root.path().join("../outside")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_ancestor() {
        let root = tempdir().unwrap();
        let link = root.path().join("link");
        std::os::unix::fs::symlink(root.path(), &link).unwrap();
        assert!(probe_writable_dir(&link.join("nested")).is_err());
    }
}
