use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        RwLock,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use super::{
    data_dir_service::check_dir,
    file_service::{is_link, write_markdown_file_atomic},
};
use crate::models::{error::AppError, settings::is_valid_assets_folder_name};

type Result<T> = std::result::Result<T, AppError>;
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const DRAFT_PREFIX: &str = "inkloom-draft://";
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub struct AssetSessionState {
    authorized_docs: RwLock<HashSet<PathBuf>>,
    authorized_workspaces: RwLock<HashSet<PathBuf>>,
    authorized_temp_dirs: RwLock<HashSet<PathBuf>>,
    draft_tokens: RwLock<HashMap<String, PathBuf>>,
}

pub fn normalize_doc_path(path: &Path) -> Result<PathBuf> {
    if !path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
    {
        return Err(AppError::InvalidInput("请选择 .md 或 .markdown 文件"));
    }
    let name = path
        .file_name()
        .filter(|name| name.to_str().is_some_and(|name| !name.contains(':')))
        .ok_or(AppError::InvalidInput("无效的 Markdown 文件名"))?;
    let parent = path
        .parent()
        .ok_or(AppError::InvalidInput("缺少文档目录"))?;
    check_dir(parent, false)?;
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !is_link(&meta) => {}
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
        _ => return Err(AppError::InvalidInput("文档必须为普通文件，不能是链接")),
    }
    Ok(fs::canonicalize(parent)?.join(name))
}

impl AssetSessionState {
    pub fn authorize_document(&self, path: &Path) -> Result<()> {
        self.authorized_docs
            .write()
            .unwrap()
            .insert(normalize_doc_path(path)?);
        Ok(())
    }

    pub fn authorize_workspace(&self, path: &Path) -> Result<()> {
        check_dir(path, false)?;
        self.authorized_workspaces
            .write()
            .unwrap()
            .insert(fs::canonicalize(path)?);
        Ok(())
    }

    pub fn authorized_workspace(&self, path: &Path) -> Result<PathBuf> {
        check_dir(path, false)?;
        let norm = fs::canonicalize(path)?;
        self.authorized_workspaces
            .read()
            .unwrap()
            .contains(&norm)
            .then_some(norm)
            .ok_or(AppError::InvalidInput("请先通过对话框选择工作区"))
    }

    pub fn authorize_temp_dir(&self, canon: PathBuf) {
        self.authorized_temp_dirs.write().unwrap().insert(canon);
    }

    pub fn is_temp_dir_authorized(&self, path: &Path) -> bool {
        // Only the exact canonical string issued by the native picker is accepted.
        self.authorized_temp_dirs.read().unwrap().contains(path)
    }

    pub fn is_doc_authorized(&self, path: &Path) -> Result<PathBuf> {
        let norm = normalize_doc_path(path)?;
        if self.authorized_docs.read().unwrap().contains(&norm) {
            return Ok(norm);
        }
        // normalize_doc_path checks every existing ancestor, including reparse points.
        if norm.is_file()
            && self
                .authorized_workspaces
                .read()
                .unwrap()
                .iter()
                .any(|root| norm.starts_with(root))
        {
            self.authorized_docs.write().unwrap().insert(norm.clone());
            return Ok(norm);
        }
        Err(AppError::InvalidInput(
            "未获授权的文档路径，请通过文件菜单打开或保存",
        ))
    }

    fn draft_path(&self, token: &str) -> Result<PathBuf> {
        self.draft_tokens
            .read()
            .unwrap()
            .get(token)
            .cloned()
            .ok_or(AppError::InvalidInput(
                "草稿图片不在当前会话中，无法读取或保存",
            ))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedImageResult {
    pub markdown_src: String,
    pub preview_url: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentResult {
    pub saved_content: String,
    pub promoted_map: HashMap<String, String>,
}

fn raster(bytes: &[u8]) -> Result<(&'static str, &'static str)> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(AppError::InvalidInput("单张图片不能超过 20 MiB"));
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok(("image/png", "png"))
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Ok(("image/jpeg", "jpg"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Ok(("image/gif", "gif"))
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Ok(("image/webp", "webp"))
    } else if bytes.starts_with(b"BM") && bytes.len() >= 14 {
        Ok(("image/bmp", "bmp"))
    } else {
        Err(AppError::InvalidInput(
            "仅支持 PNG、JPEG、GIF、WebP、BMP 栅格图片",
        ))
    }
}

pub fn decode_image(encoded: &str) -> Result<Vec<u8>> {
    if encoded.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
        return Err(AppError::InvalidInput("单张图片不能超过 20 MiB"));
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| AppError::InvalidInput("图片数据无效"))?;
    raster(&bytes)?;
    Ok(bytes)
}

fn preview(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", STANDARD.encode(bytes))
}

fn read_raster(path: &Path, root: Option<&Path>) -> Result<(Vec<u8>, &'static str, &'static str)> {
    check_dir(
        path.parent()
            .ok_or(AppError::InvalidInput("图片路径无效"))?,
        false,
    )?;
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() || is_link(&meta) || meta.len() > MAX_IMAGE_BYTES as u64 {
        return Err(AppError::InvalidInput("图片必须是 20 MiB 以内的普通文件"));
    }
    let canon = fs::canonicalize(path)?;
    if root.is_some_and(|root| !canon.starts_with(root)) {
        return Err(AppError::InvalidInput("图片必须位于文档目录下"));
    }
    let mut bytes = Vec::new();
    File::open(canon)?
        .take((MAX_IMAGE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    let (mime, ext) = raster(&bytes)?;
    Ok((bytes, mime, ext))
}

fn ensure_child_dir(root: &Path, name: &str) -> Result<PathBuf> {
    if !is_valid_assets_folder_name(name) {
        return Err(AppError::InvalidInput("图片子目录必须是合法的单个目录名"));
    }
    check_dir(root, false)?;
    let dir = root.join(name);
    check_dir(&dir, true)?;
    match fs::create_dir(&dir) {
        Ok(()) => {}
        Err(err) if err.kind() == ErrorKind::AlreadyExists => {}
        Err(err) => return Err(err.into()),
    }
    check_dir(&dir, false)?;
    let canon = fs::canonicalize(&dir)?;
    if !canon.starts_with(fs::canonicalize(root)?) {
        return Err(AppError::InvalidInput("图片子目录超出授权目录"));
    }
    Ok(canon)
}

fn write_image(dir: &Path, bytes: &[u8], ext: &str) -> Result<(PathBuf, String)> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    for _ in 0..64 {
        let seq = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let name = format!("paste-{stamp}-{}-{seq}.{ext}", std::process::id());
        let path = dir.join(&name);
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.into()),
        };
        let result = file.write_all(bytes).and_then(|()| file.sync_all());
        drop(file);
        if let Err(err) = result {
            let _ = fs::remove_file(path);
            return Err(err.into());
        }
        return Ok((path, name));
    }
    Err(AppError::InvalidInput("无法生成不重名的图片文件"))
}

fn encode_component(name: &str) -> String {
    let mut encoded = String::new();
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn relative_src(folder: &str, name: &str) -> String {
    format!("./{}/{name}", encode_component(folder))
}

fn decode_component(part: &str) -> Option<String> {
    let hex = |byte| char::from(byte).to_digit(16).map(|n| n as u8);
    let mut bytes = part.bytes();
    let mut decoded = Vec::new();
    while let Some(byte) = bytes.next() {
        decoded.push(if byte == b'%' {
            hex(bytes.next()?)? * 16 + hex(bytes.next()?)?
        } else {
            byte
        });
    }
    let part = String::from_utf8(decoded).ok()?;
    // Reject path aliases (including Windows trailing dot/space and device names).
    is_valid_assets_folder_name(&part).then_some(part)
}

pub fn save_pasted_image(
    state: &AssetSessionState,
    doc: Option<&Path>,
    temp: Option<&Path>,
    folder: &str,
    bytes: &[u8],
) -> Result<SavedImageResult> {
    let (mime, ext) = raster(bytes)?;
    let markdown_src = if let Some(doc) = doc {
        let norm = state.is_doc_authorized(doc)?;
        let dir = ensure_child_dir(norm.parent().unwrap(), folder)?;
        let (_, name) = write_image(&dir, bytes, ext)?;
        relative_src(folder, &name)
    } else {
        let temp = temp.ok_or(AppError::InvalidInput("草稿图片需要可写的临时目录"))?;
        let dir = ensure_child_dir(temp, "draft-assets")?;
        let (path, token) = write_image(&dir, bytes, ext)?;
        let src = format!("{DRAFT_PREFIX}{token}");
        state.draft_tokens.write().unwrap().insert(token, path);
        src
    };
    Ok(SavedImageResult {
        markdown_src,
        preview_url: preview(mime, bytes),
    })
}

pub fn read_local_image(
    state: &AssetSessionState,
    doc: Option<&Path>,
    src: &str,
) -> Result<String> {
    if let Some(token) = src.strip_prefix(DRAFT_PREFIX) {
        let (bytes, mime, _) = read_raster(&state.draft_path(token)?, None)?;
        return Ok(preview(mime, &bytes));
    }
    let doc = doc.ok_or(AppError::InvalidInput("请先保存文档再加载相对路径图片"))?;
    let norm = state.is_doc_authorized(doc)?;
    let root = norm.parent().unwrap();
    let mut path = root.to_path_buf();
    for part in src.strip_prefix("./").unwrap_or(src).split('/') {
        path.push(
            decode_component(part)
                .ok_or(AppError::InvalidInput("只支持文档目录内的相对图片路径"))?,
        );
    }
    let (bytes, mime, _) = read_raster(&path, Some(root))?;
    Ok(preview(mime, &bytes))
}

fn replace_markdown_image_src(markdown: &str, from: &str, to: &str) -> String {
    let mut rewritten = String::with_capacity(markdown.len());
    let mut last = 0;
    for (pos, _) in markdown.match_indices(from) {
        let end = pos + from.len();
        let before = &markdown[..pos];
        if (before.ends_with("](") || before.ends_with("](<"))
            && markdown[end..]
                .chars()
                .next()
                .is_some_and(|c| matches!(c, ')' | '>') || c.is_whitespace())
        {
            rewritten.push_str(&markdown[last..pos]);
            rewritten.push_str(to);
            last = end;
        }
    }
    rewritten.push_str(&markdown[last..]);
    rewritten
}

pub fn save_with_drafts(
    state: &AssetSessionState,
    path: &Path,
    content: String,
    tokens: Vec<String>,
    folder: &str,
) -> Result<SaveDocumentResult> {
    let path = state.is_doc_authorized(path)?;
    let mut promoted_map = HashMap::new();
    let mut created = Vec::new();
    let mut saved_content = content;
    let result = (|| {
        if !tokens.is_empty() {
            let dir = ensure_child_dir(path.parent().unwrap(), folder)?;
            for token in tokens {
                let src = format!("{DRAFT_PREFIX}{token}");
                if promoted_map.contains_key(&src) || !saved_content.contains(&src) {
                    continue;
                }
                let (bytes, _, ext) = read_raster(&state.draft_path(&token)?, None)?;
                let (file, name) = write_image(&dir, &bytes, ext)?;
                created.push(file);
                let relative = relative_src(folder, &name);
                saved_content = replace_markdown_image_src(&saved_content, &src, &relative);
                promoted_map.insert(src, relative);
            }
        }
        write_markdown_file_atomic(&path, &saved_content)
    })();
    if result.is_err() {
        for file in created {
            let _ = fs::remove_file(file);
        }
    }
    result?;
    Ok(SaveDocumentResult {
        saved_content,
        promoted_map,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

    #[test]
    fn only_rewrites_destinations_not_literal_tokens() {
        let token = "inkloom-draft://paste-test.png";
        let relative = "./assets/saved.png";
        let input = format!("![截图](<{token}> \"title\")\r\n\r\n```text\r\n{token}\r\n```\r\n");
        let expected =
            format!("![截图](<{relative}> \"title\")\r\n\r\n```text\r\n{token}\r\n```\r\n");
        assert_eq!(
            replace_markdown_image_src(&input, token, relative),
            expected
        );
    }

    #[test]
    fn reads_only_authorized_raster_images_under_document_directory() {
        let root = tempdir().unwrap();
        let doc = root.path().join("文档.md");
        let sibling = root.path().join("其他.md");
        let state = AssetSessionState::default();
        fs::write(root.path().join("a b.png"), PNG).unwrap();
        assert!(read_local_image(&state, Some(&doc), "a%20b.png").is_err());
        state.authorize_document(&doc).unwrap();
        assert!(read_local_image(&state, Some(&sibling), "a%20b.png").is_err());
        assert_eq!(
            read_local_image(&state, Some(&doc), "./a%20b.png").unwrap(),
            preview("image/png", PNG)
        );
        for invalid in [
            "../a.png",
            "%2E%2E/a.png",
            "/a.png",
            "./%2Fa.png",
            "a%5Cb.png",
            "C:a.png",
            "bad%00.png",
            "bad%ZZ.png",
            "inkloom-draft://forged.png",
        ] {
            assert!(
                read_local_image(&state, Some(&doc), invalid).is_err(),
                "accepted {invalid}"
            );
        }
        fs::write(root.path().join("bad.png"), b"<svg/>").unwrap();
        assert!(read_local_image(&state, Some(&doc), "bad.png").is_err());
        File::options()
            .write(true)
            .open(root.path().join("bad.png"))
            .unwrap()
            .set_len(MAX_IMAGE_BYTES as u64 + 1)
            .unwrap();
        assert!(read_local_image(&state, Some(&doc), "bad.png").is_err());
    }

    #[test]
    fn promotes_drafts_with_original_retained_and_reopens_relative_images() {
        let root = tempdir().unwrap();
        let temp = root.path().join("temp");
        let doc_dir = root.path().join("docs");
        fs::create_dir(&temp).unwrap();
        fs::create_dir(&doc_dir).unwrap();
        let doc = doc_dir.join("note.md");
        let state = AssetSessionState::default();
        let image = save_pasted_image(&state, None, Some(&temp), "assets", PNG).unwrap();
        let token = image.markdown_src.strip_prefix(DRAFT_PREFIX).unwrap();
        let input = format!("![截图]({})\r\n", image.markdown_src);
        assert!(
            save_with_drafts(&state, &doc, input.clone(), vec![token.into()], "assets").is_err()
        );
        assert!(!doc_dir.join("assets").exists());
        state.authorize_document(&doc).unwrap();
        fs::write(doc_dir.join("assets"), b"occupied").unwrap();
        assert!(
            save_with_drafts(&state, &doc, input.clone(), vec![token.into()], "assets").is_err()
        );
        assert_eq!(
            read_local_image(&state, None, &image.markdown_src).unwrap(),
            image.preview_url
        );
        let result = save_with_drafts(
            &state,
            &doc,
            input,
            vec![token.into(), token.into()],
            "图片 材料",
        )
        .unwrap();
        let src = &result.promoted_map[&image.markdown_src];
        assert_eq!(
            fs::read_to_string(&doc).unwrap(),
            format!("![截图]({src})\r\n")
        );
        assert_eq!(
            read_local_image(&state, Some(&doc), src).unwrap(),
            image.preview_url
        );
        let next_state = AssetSessionState::default();
        next_state.authorize_document(&doc).unwrap();
        assert_eq!(
            read_local_image(&next_state, Some(&doc), src).unwrap(),
            image.preview_url
        );
        let direct = save_pasted_image(&state, Some(&doc), None, "图片 材料", PNG).unwrap();
        assert_ne!(&direct.markdown_src, src);
        assert_eq!(
            read_local_image(&state, Some(&doc), &direct.markdown_src).unwrap(),
            direct.preview_url
        );
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_in_workspace_or_image_path() {
        let root = tempdir().unwrap();
        let outside = tempdir().unwrap();
        fs::write(outside.path().join("escape.md"), "private").unwrap();
        fs::write(outside.path().join("escape.png"), PNG).unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("link")).unwrap();
        let state = AssetSessionState::default();
        state.authorize_workspace(root.path()).unwrap();
        assert!(state
            .is_doc_authorized(&root.path().join("link/escape.md"))
            .is_err());
        let doc = root.path().join("note.md");
        state.authorize_document(&doc).unwrap();
        assert!(read_local_image(&state, Some(&doc), "link/escape.png").is_err());
        assert!(save_pasted_image(&state, Some(&doc), None, "link", PNG).is_err());
    }
}
