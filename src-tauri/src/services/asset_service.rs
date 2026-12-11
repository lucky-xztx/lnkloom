use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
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

pub(crate) fn read_authorized_image_bytes(
    state: &AssetSessionState,
    doc: Option<&Path>,
    src: &str,
) -> Result<(Vec<u8>, &'static str, &'static str)> {
    if let Some(token) = src.strip_prefix(DRAFT_PREFIX) {
        return read_raster(&state.draft_path(token)?, None);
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
    read_raster(&path, Some(root))
}

pub fn read_local_image(
    state: &AssetSessionState,
    doc: Option<&Path>,
    src: &str,
) -> Result<String> {
    let (bytes, mime, _) = read_authorized_image_bytes(state, doc, src)?;
    Ok(preview(mime, &bytes))
}

fn escaped_at(bytes: &[u8], pos: usize) -> bool {
    bytes[..pos]
        .iter()
        .rev()
        .take_while(|&&b| b == b'\\')
        .count()
        % 2
        != 0
}

/// Return only the destination span of a properly closed inline image on this line.
fn image_destination(line: &[u8], start: usize) -> Option<(std::ops::Range<usize>, usize)> {
    let mut level = 1usize;
    let mut i = start + 2;
    while level != 0 {
        match *line.get(i)? {
            b'\\' if line.get(i + 1).is_some_and(|b| b.is_ascii_punctuation()) => i += 1,
            b'[' => level += 1,
            b']' => level -= 1,
            _ => {}
        }
        i += 1;
    }
    if line.get(i) != Some(&b'(') {
        return None;
    }
    i += 1;
    while line.get(i).is_some_and(u8::is_ascii_whitespace) {
        i += 1;
    }
    let angle = line.get(i) == Some(&b'<');
    i += usize::from(angle);
    let from = i;
    let mut parentheses = 0usize;
    loop {
        match *line.get(i)? {
            b'\\' if line.get(i + 1).is_some_and(|b| b.is_ascii_punctuation()) => i += 1,
            b'>' if angle => break,
            b'<' if angle => return None,
            b'(' if !angle => parentheses += 1,
            b')' if !angle && parentheses > 0 => parentheses -= 1,
            b')' if !angle => break,
            b' ' | b'\t' | b'\r' if !angle => break,
            _ => {}
        }
        i += 1;
    }
    if i == from || parentheses != 0 {
        return None;
    }
    let span = from..i;
    i += usize::from(angle);
    let suffix = i;
    while line.get(i).is_some_and(u8::is_ascii_whitespace) {
        i += 1;
    }
    if i > suffix && matches!(line.get(i), Some(b'\'' | b'"' | b'(')) {
        let close = if line[i] == b'(' { b')' } else { line[i] };
        i += 1;
        while *line.get(i)? != close || escaped_at(line, i) {
            i += 1;
        }
        i += 1;
        while line.get(i).is_some_and(u8::is_ascii_whitespace) {
            i += 1;
        }
    }
    (line.get(i) == Some(&b')')).then_some((span, i + 1))
}

fn markdown_image_destinations(markdown: &str) -> Vec<std::ops::Range<usize>> {
    let mut ranges = Vec::new();
    let mut base = 0;
    let mut fence: Option<(u8, usize)> = None;
    let mut inline_backticks = None;
    for raw in markdown.split_inclusive('\n') {
        let raw_bytes = raw.as_bytes();
        let offset = base;
        base += raw_bytes.len();
        let mut block = if offset == 0 {
            raw.strip_prefix('\u{feff}').unwrap_or(raw)
        } else {
            raw
        };
        // Permit fenced code inside blockquotes as well as at document level.
        loop {
            let trimmed = block.trim_start_matches(' ');
            if block.len() - trimmed.len() > 3 {
                break;
            }
            let Some(quote) = trimmed.strip_prefix('>') else {
                block = trimmed;
                break;
            };
            block = quote.strip_prefix(' ').unwrap_or(quote);
        }
        let head = block.as_bytes().first().copied().unwrap_or(0);
        let run = block.as_bytes().iter().take_while(|&&b| b == head).count();
        if let Some((marker, width)) = fence {
            if marker == head && run >= width && block[run..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        if block.trim().is_empty() {
            inline_backticks = None;
            continue;
        }
        if matches!(head, b'`' | b'~') && run >= 3 && inline_backticks != Some(run) {
            inline_backticks = None;
            fence = Some((head, run));
            continue;
        }
        if inline_backticks.is_none() && block.starts_with([' ', '\t']) {
            continue;
        }
        let mut i = 0;
        while i < raw_bytes.len() {
            if raw_bytes[i] == b'`' && (inline_backticks.is_some() || !escaped_at(raw_bytes, i)) {
                let width = raw_bytes[i..].iter().take_while(|&&b| b == b'`').count();
                i += width;
                if inline_backticks == Some(width) {
                    inline_backticks = None;
                } else if inline_backticks.is_none() {
                    // An unmatched delimiter is literal; never suppress later images just because
                    // a paragraph contains a stray backtick.
                    let remainder = &markdown[offset + i..];
                    let closed = remainder
                        .split_inclusive('\n')
                        .enumerate()
                        .take_while(|(line, text)| {
                            *line == 0
                                || !text.trim_matches(['>', ' ', '\t', '\r', '\n']).is_empty()
                        })
                        .any(|(_, text)| {
                            text.as_bytes()
                                .split(|b| *b != b'`')
                                .any(|ticks| ticks.len() == width)
                        });
                    if closed {
                        inline_backticks = Some(width);
                    }
                }
            } else if inline_backticks.is_none()
                && raw_bytes[i..].starts_with(b"![")
                && !escaped_at(raw_bytes, i)
            {
                if let Some((span, end)) = image_destination(raw_bytes, i) {
                    ranges.push(offset + span.start..offset + span.end);
                    i = end;
                } else {
                    i += 1;
                }
            } else {
                i += 1;
            }
        }
    }
    ranges
}

#[derive(Debug, Deserialize)]
pub struct ImageSpan {
    start: usize,
    end: usize,
}

fn validate_image_spans(
    markdown: &str,
    spans: Vec<ImageSpan>,
) -> Result<Vec<std::ops::Range<usize>>> {
    let invalid = || AppError::InvalidInput("图片引用位置不符合待保存文档，请重新另存");
    let mut cursor = markdown.char_indices().peekable();
    let mut units = 0;
    let mut line_start = 0;
    let mut ranges = Vec::new();
    let mut previous_end = 0;
    for ImageSpan { start, end } in spans {
        if start < previous_end || start >= end {
            return Err(invalid());
        }
        let mut byte_positions = [0; 2];
        for (index, target) in [start, end].into_iter().enumerate() {
            while units < target {
                let (byte, ch) = cursor.next().ok_or_else(invalid)?;
                units += ch.len_utf16();
                if matches!(ch, '\n' | '\r') {
                    line_start = byte + 1;
                }
            }
            if units != target {
                return Err(invalid());
            }
            byte_positions[index] = cursor.peek().map_or(markdown.len(), |(byte, _)| *byte);
        }
        let [from, to] = byte_positions;
        if from < line_start {
            return Err(invalid());
        }
        let line_end = markdown[to..]
            .find(['\r', '\n'])
            .map_or(markdown.len(), |offset| to + offset);
        let line = &markdown[line_start..line_end];
        let expected = (from - line_start)..(to - line_start);
        let valid = line[..expected.start].rmatch_indices("![").any(|(pos, _)| {
            !escaped_at(line.as_bytes(), pos)
                && image_destination(line.as_bytes(), pos)
                    .is_some_and(|(actual, _)| actual == expected)
        });
        if !valid {
            return Err(invalid());
        }
        ranges.push(from..to);
        previous_end = end;
    }
    Ok(ranges)
}

fn rewrite_markdown_image_destinations(
    markdown: &str,
    mapping: &HashMap<String, String>,
    spans: Vec<std::ops::Range<usize>>,
) -> String {
    if mapping.is_empty() {
        return markdown.to_owned();
    }
    let mut rewritten = String::with_capacity(markdown.len());
    let mut last = 0;
    for span in spans {
        if let Some(to) = mapping.get(&markdown[span.clone()]) {
            rewritten.push_str(&markdown[last..span.start]);
            rewritten.push_str(to);
            last = span.end;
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
    save_with_assets(state, path, None, content, tokens, Vec::new(), folder, None)
}

pub fn save_with_assets(
    state: &AssetSessionState,
    path: &Path,
    source_doc: Option<&Path>,
    content: String,
    tokens: Vec<String>,
    relative_images: Vec<String>,
    folder: &str,
    image_spans: Option<Vec<ImageSpan>>,
) -> Result<SaveDocumentResult> {
    let path = state.is_doc_authorized(path)?;
    let source_doc = source_doc.map(|p| state.is_doc_authorized(p)).transpose()?;
    let copy_relative = source_doc
        .as_ref()
        .is_some_and(|src| src.parent() != path.parent());
    let draft_names: HashSet<String> = tokens
        .into_iter()
        .map(|token| format!("{DRAFT_PREFIX}{token}"))
        .collect();
    let requested: HashSet<String> = if copy_relative {
        relative_images.into_iter().collect()
    } else {
        HashSet::new()
    };
    let spans = match image_spans {
        Some(spans) => validate_image_spans(&content, spans)?,
        None if !draft_names.is_empty() || !requested.is_empty() => {
            markdown_image_destinations(&content)
        }
        None => Vec::new(),
    };
    let mut created = Vec::new();
    let result = (|| {
        let mut promoted_map = HashMap::new();
        let mut directory = None;
        let mut total = 0usize;
        if !draft_names.is_empty() || !requested.is_empty() {
            for span in &spans {
                let src = &content[span.clone()];
                if promoted_map.contains_key(src)
                    || !(draft_names.contains(src) || requested.contains(src))
                {
                    continue;
                }
                let (bytes, _, ext) =
                    read_authorized_image_bytes(state, source_doc.as_deref(), src)?;
                total += bytes.len();
                if total > 256 * 1024 * 1024 || created.len() >= 1000 {
                    return Err(AppError::InvalidInput("一次另存的图片过多或超过 256 MiB"));
                }
                if directory.is_none() {
                    directory = Some(ensure_child_dir(path.parent().unwrap(), folder)?);
                }
                let (file, name) = write_image(directory.as_deref().unwrap(), &bytes, ext)?;
                created.push(file);
                promoted_map.insert(src.to_owned(), relative_src(folder, &name));
            }
        }
        if draft_names
            .iter()
            .any(|src| content.contains(src) && !promoted_map.contains_key(src))
        {
            return Err(AppError::InvalidInput(
                "草稿图片引用无法安全保存，请重新插入该图片",
            ));
        }
        let saved_content = rewrite_markdown_image_destinations(&content, &promoted_map, spans);
        write_markdown_file_atomic(&path, &saved_content)?;
        Ok(SaveDocumentResult {
            saved_content,
            promoted_map,
        })
    })();
    if result.is_err() {
        for file in created {
            let _ = fs::remove_file(file);
        }
    }
    result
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
            rewrite_markdown_image_destinations(
                &input,
                &HashMap::from([(token.to_owned(), relative.to_owned())]),
                markdown_image_destinations(&input)
            ),
            expected
        );
    }

    #[test]
    fn copies_only_inline_images_and_does_not_modify_source_document() {
        let root = tempdir().unwrap();
        let old = root.path().join("old");
        let new = root.path().join("new");
        fs::create_dir_all(old.join("assets")).unwrap();
        fs::create_dir(&new).unwrap();
        fs::write(old.join("assets/a b.png"), PNG).unwrap();
        let src = old.join("note.md");
        let dest = new.join("copy.md");
        let state = AssetSessionState::default();
        state.authorize_document(&src).unwrap();
        state.authorize_document(&dest).unwrap();
        let relative = "./assets/a%20b.png";
        let example = format!("![example]({relative})");
        let fixed = format!("🧪 [link]({relative})\r\n\r\n`示例\r\n{example}` \\{example}\r\n\r\n~~~md\r\n{example}\r\n~~~\r\n\r\n- first\r\n  - second\r\n    - ");
        let input = format!("{fixed}![中文](<{relative}> \"提示\")\r\n");
        let byte = input.rfind(relative).unwrap();
        let start = input[..byte].encode_utf16().count();
        let end = start + relative.len();
        fs::write(&src, &input).unwrap();
        let out = save_with_assets(
            &state,
            &dest,
            Some(&src),
            input.clone(),
            vec![],
            vec![relative.into()],
            "assets",
            Some(vec![ImageSpan { start, end }]),
        )
        .unwrap();
        assert!(out.saved_content.starts_with(&fixed));
        let moved = &out.promoted_map[relative];
        assert!(out
            .saved_content
            .contains(&format!("![中文](<{moved}> \"提示\")")));
        assert_eq!(fs::read_to_string(&src).unwrap(), input);
        assert_eq!(
            read_authorized_image_bytes(&state, Some(&dest), moved)
                .unwrap()
                .0,
            PNG
        );
    }

    #[test]
    fn failed_copy_removes_new_images_but_keeps_source_and_existing_target() {
        let root = tempdir().unwrap();
        let from = root.path().join("from");
        let to = root.path().join("to");
        fs::create_dir(&from).unwrap();
        fs::create_dir(&to).unwrap();
        fs::write(from.join("ok.png"), PNG).unwrap();
        let src = from.join("note.md");
        let dest = to.join("note.md");
        let state = AssetSessionState::default();
        let markdown = "![good](ok.png) ![missing](missing.png)";
        fs::write(&src, markdown).unwrap();
        fs::write(&dest, "保留").unwrap();
        state.authorize_document(&src).unwrap();
        state.authorize_document(&dest).unwrap();
        assert!(save_with_assets(
            &state,
            &dest,
            Some(&src),
            markdown.into(),
            vec![],
            vec!["ok.png".into(), "missing.png".into()],
            "assets",
            None,
        )
        .is_err());
        assert_eq!(fs::read_dir(to.join("assets")).unwrap().count(), 0);
        assert_eq!(fs::read_to_string(src).unwrap(), markdown);
        assert_eq!(fs::read_to_string(dest).unwrap(), "保留");
    }

    #[test]
    fn malformed_save_as_image_spans_leave_destination_unchanged() {
        let root = tempdir().unwrap();
        let from = root.path().join("from");
        let to = root.path().join("to");
        fs::create_dir(&from).unwrap();
        fs::create_dir(&to).unwrap();
        let src = from.join("note.md");
        let dest = to.join("copy.md");
        fs::write(from.join("a.png"), PNG).unwrap();
        fs::write(&dest, "保留").unwrap();
        let state = AssetSessionState::default();
        state.authorize_document(&src).unwrap();
        state.authorize_document(&dest).unwrap();
        let markdown = "😀 ![valid](a.png)\n[link](a.png)";
        let valid_start = "😀 ![valid](".encode_utf16().count();
        let valid_end = valid_start + 5;
        let link = markdown[..markdown.rfind("a.png").unwrap()]
            .encode_utf16()
            .count();
        for (start, end) in [
            (valid_end, valid_end + 1),
            (valid_start, valid_end),
            (link, link + 5),
            (valid_end + 1, 999),
        ] {
            assert!(save_with_assets(
                &state,
                &dest,
                Some(&src),
                markdown.to_owned(),
                vec![],
                vec!["a.png".into()],
                "assets",
                Some(vec![
                    ImageSpan {
                        start: valid_start,
                        end: valid_end
                    },
                    ImageSpan { start, end }
                ]),
            )
            .is_err());
            assert_eq!(fs::read_to_string(&dest).unwrap(), "保留");
            assert!(!to.join("assets").exists());
        }
        assert!(validate_image_spans(markdown, vec![ImageSpan { start: 1, end: 2 }]).is_err());
    }

    #[test]
    fn fallback_draft_scanner_does_not_rewrite_multiline_code() {
        let src = "inkloom-draft://paste-test.png";
        let before = format!("`example\n![demo]({src})`\n\n");
        let document = format!("{before}![real]({src})");
        assert_eq!(
            rewrite_markdown_image_destinations(
                &document,
                &HashMap::from([(src.into(), "./assets/a.png".into())]),
                markdown_image_destinations(&document)
            ),
            format!("{before}![real](./assets/a.png)")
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
