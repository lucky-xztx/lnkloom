use regex::{Captures, NoExpand, Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    collections::VecDeque,
    fs::{self, Metadata, OpenOptions},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::{Duration, Instant},
};

use super::{
    asset_service::{normalize_doc_path, AssetSessionState},
    data_dir_service::check_dir,
    file_service::{is_link, write_markdown_file_atomic},
};
use crate::models::error::AppError;

type Result<T> = std::result::Result<T, AppError>;
const MAX_QUERY_BYTES: usize = 4 * 1024;
const MAX_REPLACEMENT_BYTES: usize = 64 * 1024;
const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;
const MAX_WORKSPACE_BYTES: usize = 128 * 1024 * 1024;
const MAX_TREE_DEPTH: usize = 16;
const MAX_TREE_ENTRIES: usize = 10_000;
const MAX_ROWS: usize = 2_000;
const MAX_COUNTED_MATCHES: usize = 100_000;
const SEARCH_TIME_BUDGET: Duration = Duration::from_secs(5);
const MAX_PLANS: usize = 8;
const MAX_SIMULTANEOUS_SEARCHES: usize = 2;
const REPLACING: usize = usize::MAX;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    pub query: String,
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub use_regex: bool,
}

impl SearchOptions {
    fn compile(&self) -> Result<Regex> {
        if self.query.is_empty() || self.query.len() > MAX_QUERY_BYTES {
            return Err(AppError::InvalidInput("搜索内容不能为空或超过 4 KiB"));
        }
        let query = normalize_newlines(&self.query);
        let pattern = if self.use_regex {
            query.into_owned()
        } else {
            regex::escape(&query)
        };
        // Test only the exterior word characters, so punctuation in the query still works.
        // Leave Unicode mode on: ASCII-only boundaries break non-Latin text.
        let pattern = if self.whole_word {
            format!(r"\b{{start-half}}(?:{pattern})\b{{end-half}}")
        } else {
            pattern
        };
        RegexBuilder::new(&pattern)
            .case_insensitive(!self.case_sensitive)
            .multi_line(true)
            .size_limit(1024 * 1024)
            .dfa_size_limit(1024 * 1024)
            .build()
            .map_err(|_| AppError::InvalidInput("正则表达式无效或过于复杂"))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMatch {
    pub start: usize,
    pub end: usize,
    pub line: usize,
    pub column: usize,
    pub preview: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMatchGroup {
    pub path: String,
    pub relative_path: String,
    pub matches: Vec<WorkspaceMatch>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchResult {
    pub groups: Vec<WorkspaceMatchGroup>,
    pub total_matches: usize,
    pub matched_files: usize,
    pub scanned_files: usize,
    pub skipped_files: usize,
    pub truncated: bool,
    pub plan_token: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplacementError {
    pub path: String,
    pub message: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceReplaceResult {
    pub files_changed: usize,
    pub replacements: usize,
    pub updated_paths: Vec<String>,
    pub skipped_conflicts: Vec<String>,
    pub errors: Vec<ReplacementError>,
}

struct PlannedFile {
    path: PathBuf,
    digest: [u8; 32],
}

struct ReplacePlan {
    token: String,
    root: PathBuf,
    options: SearchOptions,
    files: Vec<PlannedFile>,
}

#[derive(Default)]
pub struct WorkspaceSearchState {
    plans: Mutex<VecDeque<ReplacePlan>>,
    active: Arc<AtomicUsize>,
}

// Take a permit before dispatching to the blocking pool, so rapid searches do not queue
// an unbounded number of scans. Replacements run exclusively against other search commands.
pub struct SearchPermit {
    active: Arc<AtomicUsize>,
    replacing: bool,
}

impl Drop for SearchPermit {
    fn drop(&mut self) {
        if self.replacing {
            self.active.store(0, Ordering::Release);
        } else {
            self.active.fetch_sub(1, Ordering::Release);
        }
    }
}

impl WorkspaceSearchState {
    pub fn try_begin(&self, replacing: bool) -> Result<SearchPermit> {
        self.active
            .try_update(Ordering::AcqRel, Ordering::Acquire, |active| {
                if replacing {
                    (active == 0).then_some(REPLACING)
                } else if active < MAX_SIMULTANEOUS_SEARCHES {
                    Some(active + 1)
                } else {
                    None
                }
            })
            .map_err(|_| AppError::InvalidInput("工作区搜索或替换正在运行，请稍后重试"))?;
        Ok(SearchPermit {
            active: self.active.clone(),
            replacing,
        })
    }

    fn store(
        &self,
        root: PathBuf,
        options: SearchOptions,
        files: Vec<PlannedFile>,
    ) -> Result<String> {
        let mut entropy = [0u8; 16];
        getrandom::fill(&mut entropy)
            .map_err(|_| AppError::InvalidInput("无法生成工作区替换预览，请重试"))?;
        let token: String = entropy.iter().map(|byte| format!("{byte:02x}")).collect();
        let mut plans = self.plans.lock().unwrap();
        if plans.len() >= MAX_PLANS {
            plans.pop_front();
        }
        plans.push_back(ReplacePlan {
            token: token.clone(),
            root,
            options,
            files,
        });
        Ok(token)
    }

    fn take(&self, root: &Path, token: &str) -> Result<ReplacePlan> {
        let mut plans = self.plans.lock().unwrap();
        let index = plans
            .iter()
            .position(|plan| plan.token == token && plan.root == root)
            .ok_or(AppError::InvalidInput("替换预览已失效，请重新搜索"))?;
        Ok(plans.remove(index).unwrap())
    }
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

fn hidden(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x2 != 0
    }
    #[cfg(not(windows))]
    {
        let _ = metadata;
        false
    }
}

#[derive(Default)]
struct Scope {
    visited: usize,
    skipped: usize,
    files: Vec<PathBuf>,
}

impl Scope {
    // Same eligibility and limits as the workspace tree. Unlike the file explorer, an
    // inaccessible subtree does not hide results from readable paths; it disables the plan.
    fn scan(&mut self, root: &Path, dir: &Path, depth: usize) -> Result<()> {
        if depth > MAX_TREE_DEPTH {
            return Err(AppError::InvalidInput("工作区目录太深，请选择更小的子目录"));
        }
        let entries = (|| {
            check_dir(dir, false)?;
            if !fs::canonicalize(dir)?.starts_with(root) {
                return Err(AppError::InvalidInput("目录不在当前工作区内"));
            }
            Ok(fs::read_dir(dir)?)
        })();
        let entries = match entries {
            Ok(entries) => entries,
            Err(err) if depth == 0 => return Err(err),
            Err(_) => {
                self.skipped += 1;
                return Ok(());
            }
        };
        for entry in entries {
            self.visited += 1;
            if self.visited > MAX_TREE_ENTRIES {
                return Err(AppError::InvalidInput("工作区文件太多，请选择更小的子目录"));
            }
            let Ok(entry) = entry else {
                self.skipped += 1;
                continue;
            };
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.')
                || name.eq_ignore_ascii_case("node_modules")
                || name.eq_ignore_ascii_case("target")
            {
                continue;
            }
            let path = entry.path();
            let Ok(metadata) = fs::symlink_metadata(&path) else {
                self.skipped += 1;
                continue;
            };
            if is_link(&metadata) || hidden(&metadata) {
                continue;
            }
            if metadata.is_dir() {
                self.scan(root, &path, depth + 1)?;
            } else if metadata.is_file() && is_markdown(&path) {
                self.files.push(path);
            }
        }
        Ok(())
    }
}

fn checked_file(root: &Path, path: &Path) -> Result<(PathBuf, Metadata)> {
    let normalized = normalize_doc_path(path)?;
    let canonical = fs::canonicalize(&normalized)?;
    if !normalized.starts_with(root) || !canonical.starts_with(root) || canonical != normalized {
        return Err(AppError::InvalidInput("文档不在当前工作区内"));
    }
    let metadata = fs::symlink_metadata(&canonical)?;
    regular_file(&metadata)?;
    Ok((canonical, metadata))
}

fn regular_file(metadata: &Metadata) -> Result<()> {
    if !metadata.is_file() || is_link(metadata) || hidden(metadata) {
        return Err(AppError::InvalidInput("文档不再是可搜索的普通文件"));
    }
    if metadata.len() > MAX_FILE_BYTES as u64 {
        return Err(AppError::InvalidInput("文档超过 10 MiB 的搜索限制"));
    }
    Ok(())
}

fn read_file(root: &Path, path: &Path, read_bytes: &mut usize) -> Result<(PathBuf, String)> {
    let (path, _) = checked_file(root, path)?;
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Inspect a swapped final reparse point rather than opening its target.
        options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let file = options.open(&path)?;
    let opened = file.metadata()?;
    regular_file(&opened)?;
    let (_, current) = checked_file(root, &path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if opened.dev() != current.dev() || opened.ino() != current.ino() {
            return Err(AppError::InvalidInput("文档在读取前已更改"));
        }
    }
    let _ = current;
    let mut bytes = Vec::new();
    let read = file.take(MAX_FILE_BYTES as u64 + 1).read_to_end(&mut bytes);
    *read_bytes += bytes.len();
    read?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(AppError::InvalidInput("文档超过 10 MiB 的搜索限制"));
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| AppError::InvalidInput("文档不是有效的 UTF-8 文本"))?;
    Ok((path, content))
}

fn digest(content: &str) -> [u8; 32] {
    let mut bytes = [0u8; 32];
    bytes.copy_from_slice(&Sha256::digest(content.as_bytes()));
    bytes
}

fn normalize_newlines(text: &str) -> Cow<'_, str> {
    if !text.contains('\r') {
        Cow::Borrowed(text)
    } else {
        let mut output = String::with_capacity(text.len());
        let mut remaining = text;
        while let Some(cr) = remaining.find('\r') {
            output.push_str(&remaining[..cr]);
            output.push('\n');
            remaining = &remaining[cr + 1..];
            remaining = remaining.strip_prefix('\n').unwrap_or(remaining);
        }
        output.push_str(remaining);
        Cow::Owned(output)
    }
}

fn display_paths(workspace: &Path, root: &Path, file: &Path) -> (String, String) {
    let relative = file
        .strip_prefix(root)
        .expect("file is below workspace root");
    (
        workspace.join(relative).to_string_lossy().into_owned(),
        relative.to_string_lossy().into_owned(),
    )
}

struct EditorCursor {
    byte: usize,
    offset: usize,
    line: usize,
    line_start: usize,
    line_offset: usize,
}

impl EditorCursor {
    fn new(has_bom: bool) -> Self {
        Self {
            byte: 0,
            offset: usize::from(has_bom),
            line: 1,
            line_start: 0,
            line_offset: 0,
        }
    }

    fn advance(&mut self, text: &str, byte: usize) {
        for (index, ch) in text[self.byte..byte].char_indices() {
            self.offset += ch.len_utf16();
            if ch == '\n' {
                self.line += 1;
                self.line_start = self.byte + index + 1;
                self.line_offset = self.offset;
            }
        }
        self.byte = byte;
    }

    fn row(&mut self, text: &str, hit: regex::Match<'_>) -> WorkspaceMatch {
        self.advance(text, hit.start());
        let mut before = text[self.line_start..hit.start()].chars().rev();
        let mut left = before.by_ref().take(72).collect::<Vec<_>>();
        if before.next().is_some() {
            left.push('…');
        }
        let mut after = text[hit.start()..].chars().take_while(|ch| *ch != '\n');
        let mut preview = left.into_iter().rev().collect::<String>();
        preview.extend(after.by_ref().take(168));
        if after.next().is_some() {
            preview.push('…');
        }
        let start = self.offset;
        let line = self.line;
        let column = 1 + self.offset - self.line_offset;
        self.advance(text, hit.end());
        WorkspaceMatch {
            start,
            end: self.offset,
            line,
            column,
            preview,
        }
    }
}

pub fn search_workspace(
    auth: &AssetSessionState,
    state: &WorkspaceSearchState,
    workspace: &Path,
    options: SearchOptions,
) -> Result<WorkspaceSearchResult> {
    let root = auth.authorized_workspace(workspace)?;
    let regex = options.compile()?;
    let mut scope = Scope::default();
    scope.scan(&root, &root, 0)?;
    scope.files.sort_unstable();
    let mut result = WorkspaceSearchResult {
        skipped_files: scope.skipped,
        ..Default::default()
    };
    let mut planned = Vec::new();
    let mut seen_bytes = 0;
    let started = Instant::now();
    for file in scope.files {
        if seen_bytes >= MAX_WORKSPACE_BYTES || started.elapsed() >= SEARCH_TIME_BUDGET {
            result.truncated = true;
            break;
        }
        let loaded = read_file(&root, &file, &mut seen_bytes);
        if seen_bytes > MAX_WORKSPACE_BYTES {
            result.truncated = true;
            break;
        }
        let (path, raw) = match loaded {
            Ok(loaded) => loaded,
            Err(_) => {
                result.skipped_files += 1;
                continue;
            }
        };
        let body = raw.strip_prefix('\u{feff}');
        let text = normalize_newlines(body.unwrap_or(&raw));
        let mut cursor = EditorCursor::new(body.is_some());
        let mut matches = Vec::new();
        let initial_count = result.total_matches;
        let mut scan_limit_reached = false;
        result.scanned_files += 1;
        for hit in regex.find_iter(&text) {
            if result.total_matches == MAX_COUNTED_MATCHES
                || started.elapsed() >= SEARCH_TIME_BUDGET
            {
                result.truncated = true;
                scan_limit_reached = true;
                break;
            }
            result.total_matches += 1;
            if result.total_matches <= MAX_ROWS {
                matches.push(cursor.row(&text, hit));
            } else {
                result.truncated = true;
            }
        }
        if result.total_matches > initial_count || scan_limit_reached {
            result.matched_files += 1;
            if !matches.is_empty() {
                let (display, relative_path) = display_paths(workspace, &root, &path);
                result.groups.push(WorkspaceMatchGroup {
                    path: display,
                    relative_path,
                    matches,
                });
            }
            if !result.truncated {
                planned.push(PlannedFile {
                    path,
                    digest: digest(&raw),
                });
            }
        }
        if scan_limit_reached {
            break;
        }
    }
    if !result.truncated && result.skipped_files == 0 && !planned.is_empty() {
        result.plan_token = Some(state.store(root, options, planned)?);
    }
    Ok(result)
}

// Preserve original line terminators in unchanged spans and regex captures. A CRLF has one
// extra byte in the raw document; store its normalized byte offset to translate captures.
struct ReplacementText<'a> {
    raw: &'a str,
    normalized: Cow<'a, str>,
    crlf: Vec<u32>,
    eol: &'static str,
    bom: bool,
}

impl<'a> ReplacementText<'a> {
    fn new(raw: &'a str) -> Self {
        let body = raw.strip_prefix('\u{feff}');
        let raw = body.unwrap_or(raw);
        let mut crlf = Vec::new();
        if raw.contains('\r') {
            for (index, _) in raw.match_indices("\r\n") {
                crlf.push((index - crlf.len()) as u32);
            }
        }
        let eol = match raw.find(['\r', '\n']) {
            Some(pos) if raw[pos..].starts_with("\r\n") => "\r\n",
            Some(pos) if raw[pos..].starts_with('\r') => "\r",
            _ => "\n",
        };
        Self {
            raw,
            normalized: normalize_newlines(raw),
            crlf,
            eol,
            bom: body.is_some(),
        }
    }

    fn raw_index(&self, normalized: usize) -> usize {
        normalized
            + self
                .crlf
                .partition_point(|offset| (*offset as usize) < normalized)
    }

    fn original_match(&self, hit: regex::Match<'_>) -> &str {
        &self.raw[self.raw_index(hit.start())..self.raw_index(hit.end())]
    }
}

// Use the same replacement syntax as the current-document editor. Parsing references
// once allows bounded expansion even if a template repeats a large capture many times.
static REPLACEMENT_REFERENCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\$(\$|&|[0-9]{1,2}|<[A-Za-z0-9_]+>)").unwrap());

enum ReplacementPiece<'a> {
    Literal(NoExpand<'a>),
    Text(&'a str),
    Match,
    Number(&'a str, &'a str),
    Name(&'a str, &'a str),
}

fn replacement_pieces(replacement: &str, use_regex: bool) -> Vec<ReplacementPiece<'_>> {
    if !use_regex {
        return vec![ReplacementPiece::Literal(NoExpand(replacement))];
    }
    let mut start = 0;
    let mut pieces = Vec::new();
    for captures in REPLACEMENT_REFERENCE.captures_iter(replacement) {
        let full = captures.get(0).unwrap();
        let reference = captures.get(1).unwrap().as_str();
        pieces.push(ReplacementPiece::Text(&replacement[start..full.start()]));
        pieces.push(match reference {
            "$" => ReplacementPiece::Text("$"),
            "&" => ReplacementPiece::Match,
            name if name.starts_with('<') => {
                ReplacementPiece::Name(&name[1..name.len() - 1], full.as_str())
            }
            number => ReplacementPiece::Number(number, full.as_str()),
        });
        start = full.end();
    }
    pieces.push(ReplacementPiece::Text(&replacement[start..]));
    pieces
}

fn append_bounded(output: &mut String, part: &str) -> Result<()> {
    if part.len() > MAX_FILE_BYTES.saturating_sub(output.len()) {
        return Err(AppError::InvalidInput("替换后的文档将超过 10 MiB"));
    }
    output.push_str(part);
    Ok(())
}

fn append_replacement(
    output: &mut String,
    pieces: &[ReplacementPiece<'_>],
    captures: &Captures<'_>,
    text: &ReplacementText<'_>,
    named_groups: bool,
) -> Result<()> {
    for piece in pieces {
        match piece {
            ReplacementPiece::Text(value) | ReplacementPiece::Literal(NoExpand(value)) => {
                // Caller already normalized replacement newlines (capture bytes are left alone).
                let mut lines = value.split('\n');
                append_bounded(output, lines.next().unwrap_or_default())?;
                for line in lines {
                    append_bounded(output, text.eol)?;
                    append_bounded(output, line)?;
                }
            }
            ReplacementPiece::Match => {
                append_bounded(output, text.original_match(captures.get(0).unwrap()))?;
            }
            ReplacementPiece::Name(name, full) => {
                if named_groups {
                    if let Some(hit) = captures.name(name) {
                        append_bounded(output, text.original_match(hit))?;
                    }
                } else {
                    append_bounded(output, full)?;
                }
            }
            ReplacementPiece::Number(digits, full) => {
                let index = digits.parse::<usize>().unwrap();
                let first = usize::from(digits.as_bytes()[0] - b'0');
                let (index, suffix) = if (1..captures.len()).contains(&index) {
                    (index, "")
                } else if digits.len() == 2 && (1..captures.len()).contains(&first) {
                    (first, &digits[1..])
                } else {
                    append_bounded(output, full)?;
                    continue;
                };
                if let Some(hit) = captures.get(index) {
                    append_bounded(output, text.original_match(hit))?;
                }
                append_bounded(output, suffix)?;
            }
        }
    }
    Ok(())
}

fn replace_text(
    raw: &str,
    regex: &Regex,
    pieces: &[ReplacementPiece<'_>],
) -> Result<(String, usize)> {
    let text = ReplacementText::new(raw);
    let mut output = String::with_capacity(raw.len());
    if text.bom {
        output.push('\u{feff}');
    }
    let mut previous = 0;
    let mut count = 0;
    let named_groups = regex.capture_names().any(|name| name.is_some());
    for captures in regex.captures_iter(&text.normalized) {
        let hit = captures.get(0).unwrap();
        let start = text.raw_index(hit.start());
        append_bounded(&mut output, &text.raw[previous..start])?;
        append_replacement(&mut output, pieces, &captures, &text, named_groups)?;
        previous = text.raw_index(hit.end());
        count += 1;
    }
    append_bounded(&mut output, &text.raw[previous..])?;
    Ok((output, count))
}

fn is_conflict(error: &AppError) -> bool {
    matches!(error, AppError::InvalidInput(_) | AppError::NotFound(_))
        || matches!(error, AppError::Io(error) if error.kind() == ErrorKind::NotFound)
}

pub fn replace_in_workspace(
    auth: &AssetSessionState,
    state: &WorkspaceSearchState,
    workspace: &Path,
    token: &str,
    replacement: &str,
) -> Result<WorkspaceReplaceResult> {
    let root = auth.authorized_workspace(workspace)?;
    if replacement.len() > MAX_REPLACEMENT_BYTES {
        return Err(AppError::InvalidInput("替换内容不能超过 64 KiB"));
    }
    let plan = state.take(&root, token)?;
    let regex = plan.options.compile()?;
    let replacement = normalize_newlines(replacement);
    let pieces = replacement_pieces(&replacement, plan.options.use_regex);
    let mut result = WorkspaceReplaceResult::default();
    for file in plan.files {
        let (display, _) = display_paths(workspace, &root, &file.path);
        let applied = (|| -> Result<Option<usize>> {
            let (path, raw) = match read_file(&root, &file.path, &mut 0) {
                Err(error) if is_conflict(&error) => return Ok(None),
                loaded => loaded?,
            };
            if path != file.path || digest(&raw) != file.digest {
                return Ok(None);
            }
            let (updated, count) = replace_text(&raw, &regex, &pieces)?;
            if updated == raw {
                return Ok(Some(0));
            }
            // Prepare bounded replacement before this final compare, minimizing the interval
            // between validation and the per-file atomic write. Never discover new targets here.
            match read_file(&root, &file.path, &mut 0) {
                Err(error) if is_conflict(&error) => return Ok(None),
                loaded => {
                    let (current, contents) = loaded?;
                    if current != path || digest(&contents) != file.digest {
                        return Ok(None);
                    }
                }
            }
            write_markdown_file_atomic(&path, &updated)?;
            Ok(Some(count))
        })();
        match applied {
            Ok(Some(0)) => {}
            Ok(Some(count)) => {
                result.files_changed += 1;
                result.replacements += count;
                result.updated_paths.push(display);
            }
            Ok(None) => result.skipped_conflicts.push(display),
            Err(error) => result.errors.push(ReplacementError {
                path: display,
                message: error.to_string(),
            }),
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn literal(query: &str) -> SearchOptions {
        SearchOptions {
            query: query.into(),
            case_sensitive: true,
            whole_word: false,
            use_regex: false,
        }
    }

    #[test]
    fn requires_the_exact_authorized_workspace_and_binds_plans_to_it() {
        let temp = tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let child = root.join("child");
        fs::create_dir(&child).unwrap();
        fs::write(child.join("notes.md"), "needle").unwrap();
        let auth = AssetSessionState::default();
        let state = WorkspaceSearchState::default();
        assert!(search_workspace(&auth, &state, &root, literal("needle")).is_err());
        auth.authorize_workspace(&root).unwrap();
        assert!(search_workspace(&auth, &state, &child, literal("needle")).is_err());
        let preview = search_workspace(&auth, &state, &root, literal("needle")).unwrap();
        let token = preview.plan_token.unwrap();
        assert!(replace_in_workspace(&auth, &state, &child, &token, "new").is_err());
        auth.authorize_workspace(&child).unwrap();
        assert!(replace_in_workspace(&auth, &state, &child, &token, "new").is_err());
        assert_eq!(
            replace_in_workspace(&auth, &state, &root, &token, "new")
                .unwrap()
                .files_changed,
            1
        );
    }

    #[test]
    fn verifies_hashes_skips_new_paths_and_consumes_token_once() {
        let temp = tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let changed = root.join("changed.md");
        let stable = root.join("stable.markdown");
        let new = root.join("new.md");
        fs::write(&changed, "needle A").unwrap();
        fs::write(&stable, "needle needle B").unwrap();
        let auth = AssetSessionState::default();
        auth.authorize_workspace(&root).unwrap();
        let state = WorkspaceSearchState::default();
        let preview = search_workspace(&auth, &state, &root, literal("needle")).unwrap();
        assert_eq!((preview.matched_files, preview.total_matches), (2, 3));
        let token = preview.plan_token.unwrap();
        // A same-length edit that leaves the match itself intact must still fail the hash check.
        fs::write(&changed, "needle Z").unwrap();
        fs::write(&new, "needle").unwrap();
        let output = replace_in_workspace(&auth, &state, &root, &token, "done").unwrap();
        assert_eq!((output.files_changed, output.replacements), (1, 2));
        assert_eq!(
            output.skipped_conflicts,
            [changed.to_string_lossy().into_owned()]
        );
        assert_eq!(
            output.updated_paths,
            [stable.to_string_lossy().into_owned()]
        );
        assert!(output.errors.is_empty());
        assert_eq!(fs::read_to_string(&changed).unwrap(), "needle Z");
        assert_eq!(fs::read_to_string(&stable).unwrap(), "done done B");
        assert_eq!(fs::read_to_string(&new).unwrap(), "needle");
        assert!(replace_in_workspace(&auth, &state, &root, &token, "again").is_err());
    }

    #[test]
    fn literal_multiline_uses_utf16_offsets_and_preserves_crlf_bom_and_dollars() {
        let temp = tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let file = root.join("中文.MD");
        fs::write(&file, "\u{feff}head\r\n😀 $5\r\nfoot\r").unwrap();
        let auth = AssetSessionState::default();
        auth.authorize_workspace(&root).unwrap();
        let state = WorkspaceSearchState::default();
        let preview = search_workspace(&auth, &state, &root, literal("😀 $5\nfoot")).unwrap();
        let hit = &preview.groups[0].matches[0];
        assert_eq!((hit.start, hit.end, hit.line, hit.column), (6, 16, 2, 1));
        assert_eq!(hit.preview, "😀 $5");
        let result =
            replace_in_workspace(&auth, &state, &root, &preview.plan_token.unwrap(), "$0\n끝")
                .unwrap();
        assert_eq!(result.replacements, 1);
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "\u{feff}head\r\n$0\r\n끝\r"
        );
    }

    #[test]
    fn whole_word_is_unicode_and_case_options_apply() {
        let options = SearchOptions {
            case_sensitive: false,
            whole_word: true,
            ..literal("élan")
        };
        let regex = options.compile().unwrap();
        let hits: Vec<_> = regex
            .find_iter("ÉLAN, ÉlanT, Xélan, élan, 中文élan")
            .map(|m| m.as_str())
            .collect();
        assert_eq!(hits, ["ÉLAN", "élan"]);
        let punctuation = SearchOptions {
            whole_word: true,
            ..literal(".foo")
        }
        .compile()
        .unwrap();
        let hit = punctuation.find("x.foo .foo").unwrap();
        assert_eq!(hit.start(), 6);
    }

    #[test]
    fn multiline_captures_preserve_raw_terminators_and_dollar_syntax() {
        let options = SearchOptions {
            use_regex: true,
            ..literal(r"(?P<label>head)\n(?P<word>foot)")
        };
        let regex = options.compile().unwrap();
        let pieces = replacement_pieces("$<label>:$2\n$&\n$$", true);
        let result = replace_text("head\r\nfoot\rrest", &regex, &pieces).unwrap();
        assert_eq!(result, ("head:foot\r\nhead\r\nfoot\r\n$\rrest".into(), 1));
        let ordinary = "head\nfoot";
        for (replacement, expected) in [
            ("$$1", "$1"),
            ("$<label>$<word>", "headfoot"),
            ("$01a$2", "headafoot"),
            ("$12", "head2"),
            ("$<missing>$9", "$9"),
            ("$0 ${1}", "$0 ${1}"),
            ("$", "$"),
        ] {
            let pieces = replacement_pieces(replacement, true);
            assert_eq!(replace_text(ordinary, &regex, &pieces).unwrap().0, expected);
        }
        let without_names = Regex::new("(head)").unwrap();
        let pieces = replacement_pieces("$<missing>:$1", true);
        assert_eq!(
            replace_text("head", &without_names, &pieces).unwrap().0,
            "$<missing>:head"
        );
    }

    #[test]
    fn bounds_capture_expansion() {
        let regex = Regex::new("x+").unwrap();
        let input = "x".repeat(MAX_FILE_BYTES / 2 + 1);
        let pieces = replacement_pieces("$&$&", true);
        assert!(replace_text(&input, &regex, &pieces).is_err());
    }

    #[test]
    fn skipped_files_or_truncated_rows_do_not_issue_replace_plans() {
        let temp = tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let file = root.join("notes.md");
        let invalid = root.join("invalid.md");
        let huge = root.join("huge.md");
        fs::write(&file, "x").unwrap();
        fs::write(&invalid, [0xff, 0xfe]).unwrap();
        fs::File::create(&huge)
            .unwrap()
            .set_len(MAX_FILE_BYTES as u64 + 1)
            .unwrap();
        fs::create_dir(root.join("node_modules")).unwrap();
        fs::write(root.join("node_modules/skipped.md"), "x").unwrap();
        fs::write(root.join(".hidden.md"), "x").unwrap();
        fs::write(root.join("other.txt"), "x").unwrap();
        let auth = AssetSessionState::default();
        auth.authorize_workspace(&root).unwrap();
        let state = WorkspaceSearchState::default();
        let preview = search_workspace(&auth, &state, &root, literal("x")).unwrap();
        assert_eq!(
            (
                preview.scanned_files,
                preview.skipped_files,
                preview.total_matches
            ),
            (1, 2, 1)
        );
        assert!(preview.plan_token.is_none());
        fs::remove_file(invalid).unwrap();
        fs::remove_file(huge).unwrap();
        fs::write(&file, "x ".repeat(MAX_ROWS + 1)).unwrap();
        let preview = search_workspace(&auth, &state, &root, literal("x")).unwrap();
        assert!(preview.truncated);
        assert_eq!(preview.total_matches, MAX_ROWS + 1);
        assert_eq!(preview.groups[0].matches.len(), MAX_ROWS);
        assert!(preview.plan_token.is_none());
    }

    #[test]
    fn retains_eight_recent_plans_and_bounds_command_admission() {
        let state = WorkspaceSearchState::default();
        let root = Path::new("workspace");
        let tokens: Vec<_> = (0..=MAX_PLANS)
            .map(|_| {
                state
                    .store(root.to_path_buf(), literal("x"), Vec::new())
                    .unwrap()
            })
            .collect();
        assert!(state.take(root, &tokens[0]).is_err());
        assert!(state.take(root, tokens.last().unwrap()).is_ok());
        let first = state.try_begin(false).unwrap();
        let second = state.try_begin(false).unwrap();
        assert!(state.try_begin(false).is_err());
        assert!(state.try_begin(true).is_err());
        drop((first, second));
        let replace = state.try_begin(true).unwrap();
        assert!(state.try_begin(false).is_err());
        drop(replace);
        assert!(state.try_begin(false).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn excludes_links_and_rejects_files_swapped_to_a_link_after_preview() {
        use std::os::unix::fs::symlink;
        let temp = tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&outside).unwrap();
        let target = outside.join("target.md");
        let file = root.join("regular.md");
        fs::write(&target, "needle").unwrap();
        fs::write(&file, "needle").unwrap();
        symlink(&outside, root.join("directory-link")).unwrap();
        symlink(&target, root.join("file-link.md")).unwrap();
        let auth = AssetSessionState::default();
        auth.authorize_workspace(&root).unwrap();
        let state = WorkspaceSearchState::default();
        let preview = search_workspace(&auth, &state, &root, literal("needle")).unwrap();
        assert_eq!((preview.scanned_files, preview.total_matches), (1, 1));
        fs::remove_file(&file).unwrap();
        symlink(&target, &file).unwrap();
        let output = replace_in_workspace(
            &auth,
            &state,
            &root,
            &preview.plan_token.unwrap(),
            "changed",
        )
        .unwrap();
        assert_eq!(output.files_changed, 0);
        assert_eq!(
            output.skipped_conflicts,
            [file.to_string_lossy().into_owned()]
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "needle");
    }
}
