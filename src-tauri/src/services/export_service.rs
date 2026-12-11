use std::{
    collections::HashMap,
    fmt::Write as _,
    fs,
    io::{ErrorKind, Write as _},
    path::{Component, Path},
};

use flate2::{write::DeflateEncoder, Compression};
use serde::Deserialize;
use tauri::Url;

use super::{data_dir_service::check_dir, file_service};
use crate::models::error::AppError;

type Result<T> = std::result::Result<T, AppError>;
type ImageBytes = (Vec<u8>, &'static str, &'static str);

const MIB: usize = 1024 * 1024;
const MAX_FILE_BYTES: usize = 104 * MIB;
const MAX_INPUT_TEXT: usize = 8 * MIB;
const MAX_XML: usize = 28 * MIB;
const MAX_BLOCKS: usize = 20_000;
const MAX_RUNS: usize = 100_000;
const MAX_TABLE_CELLS: usize = 50_000;
const MAX_TABLE_COLUMNS: usize = 64;
const MAX_LINKS: usize = 4_096;
const MAX_IMAGE_ATTEMPTS: usize = 256;
const MAX_MEDIA: usize = 128;
const MAX_MEDIA_BYTES: usize = 64 * MIB;
const MAX_ZIP_ENTRIES: usize = MAX_MEDIA + 7;
const TOO_LARGE: AppError = AppError::InvalidInput("导出内容过大，请缩小文档后重试");

#[derive(Clone, Copy)]
pub(crate) enum ExportFormat {
    Html,
    Text,
    Word,
}

impl ExportFormat {
    pub(crate) fn extension(self) -> &'static str {
        match self {
            Self::Html => "html",
            Self::Text => "txt",
            Self::Word => "docx",
        }
    }

    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Html => "HTML",
            Self::Text => "纯文本",
            Self::Word => "Word 文档",
        }
    }

    pub(crate) fn fallback(self) -> &'static str {
        match self {
            Self::Html => "未命名.html",
            Self::Text => "未命名.txt",
            Self::Word => "未命名.docx",
        }
    }

    pub(crate) fn matches_extension(self, path: &Path) -> bool {
        path.extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case(self.extension()))
    }
}

pub(crate) fn write_export(path: &Path, format: ExportFormat, bytes: &[u8]) -> Result<String> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err(TOO_LARGE);
    }
    if !format.matches_extension(path) {
        return Err(AppError::InvalidInput(match format {
            ExportFormat::Html => "请选择 .html 导出文件",
            ExportFormat::Text => "请选择 .txt 导出文件",
            ExportFormat::Word => "请选择 .docx 导出文件",
        }));
    }
    let invalid_path = || AppError::InvalidInput("请选择有效的本地导出文件路径");
    // Inspect the original picker result before extracting or canonicalizing components.
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return Err(invalid_path());
    }
    let name = path
        .file_name()
        .filter(|name| name.to_str().is_some_and(valid_destination_name))
        .ok_or_else(invalid_path)?;
    let parent = path.parent().ok_or_else(invalid_path)?;
    #[cfg(windows)]
    for component in parent.components() {
        use std::path::Prefix;
        match component {
            Component::Normal(part) if !part.to_str().is_some_and(valid_destination_name) => {
                return Err(invalid_path());
            }
            Component::Prefix(prefix)
                if !matches!(
                    prefix.kind(),
                    Prefix::Disk(_)
                        | Prefix::VerbatimDisk(_)
                        | Prefix::UNC(_, _)
                        | Prefix::VerbatimUNC(_, _)
                ) =>
            {
                return Err(invalid_path());
            }
            _ => {}
        }
    }
    // Reject unsafe ancestors before canonicalization so link/junction paths
    // cannot be made acceptable by first resolving them to their destination.
    check_dir(parent, false)?;
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !file_service::is_link(&meta) => {}
        Ok(_) => return Err(AppError::InvalidInput("不能覆盖非普通文件或链接")),
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    let canonical_parent = fs::canonicalize(parent)?;
    check_dir(parent, false)?;
    check_dir(&canonical_parent, false)?;
    if fs::canonicalize(parent)? != canonical_parent {
        return Err(invalid_path());
    }
    file_service::write_atomic(&canonical_parent.join(name), bytes)?;
    // Keep the user-selected representation, without the Windows extended prefix.
    Ok(path.to_string_lossy().into_owned())
}

fn valid_destination_name(name: &str) -> bool {
    if name.is_empty() || name.ends_with(['.', ' ']) || name.chars().any(char::is_control) {
        return false;
    }
    // Reject Windows path aliases without imposing the short settings-name limit.
    let stem = name.split('.').next().unwrap_or_default();
    let device_alias = stem.trim_end().to_ascii_uppercase();
    let device_alias = matches!(
        device_alias.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|&prefix| {
        device_alias.strip_prefix(prefix).is_some_and(|suffix| {
            matches!(
                suffix,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    !device_alias && !name.chars().any(|ch| "/\\:*?\"<>|".contains(ch))
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub(crate) struct ExportDocument {
    title: String,
    blocks: Vec<ExportBlock>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ExportBlock {
    Heading {
        level: u8,
        runs: Vec<ExportRun>,
    },
    Paragraph {
        runs: Vec<ExportRun>,
    },
    Quote {
        runs: Vec<ExportRun>,
    },
    CodeBlock {
        #[serde(default, rename = "language")]
        _language: Option<String>,
        text: String,
    },
    ListItem {
        #[serde(default)]
        ordered: bool,
        #[serde(default)]
        level: u8,
        #[serde(default)]
        number: Option<u32>,
        #[serde(default)]
        checked: Option<bool>,
        runs: Vec<ExportRun>,
    },
    Table {
        rows: Vec<Vec<Vec<ExportRun>>>,
    },
    HorizontalRule,
    Image {
        #[serde(default)]
        alt: String,
        src: String,
    },
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct ExportRun {
    text: String,
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    code: bool,
    sup: bool,
    sub: bool,
    highlight: bool,
    link: Option<String>,
    // Inline pictures use the same local authorization as picture blocks;
    // their `text` carries alternate text, not a separate label.
    src: Option<String>,
}

#[derive(Default)]
struct Budget {
    text: usize,
    runs: usize,
    cells: usize,
}

impl Budget {
    fn text(&mut self, text: &str) -> Result<()> {
        self.text = self.text.saturating_add(text.len());
        if self.text > MAX_INPUT_TEXT {
            return Err(TOO_LARGE);
        }
        Ok(())
    }

    fn runs(&mut self, runs: &[ExportRun]) -> Result<()> {
        self.runs = self.runs.saturating_add(runs.len());
        if self.runs > MAX_RUNS {
            return Err(TOO_LARGE);
        }
        for run in runs {
            self.text(&run.text)?;
            self.text(run.link.as_deref().unwrap_or_default())?;
            self.text(run.src.as_deref().unwrap_or_default())?;
        }
        Ok(())
    }

    fn check(doc: &ExportDocument) -> Result<()> {
        if doc.blocks.len() > MAX_BLOCKS {
            return Err(TOO_LARGE);
        }
        let mut budget = Self::default();
        budget.text(&doc.title)?;
        for block in &doc.blocks {
            match block {
                ExportBlock::Heading { runs, .. }
                | ExportBlock::Paragraph { runs }
                | ExportBlock::Quote { runs }
                | ExportBlock::ListItem { runs, .. } => budget.runs(runs)?,
                ExportBlock::CodeBlock { text, _language } => {
                    budget.text(text)?;
                    budget.text(_language.as_deref().unwrap_or_default())?;
                }
                ExportBlock::Image { alt, src } => {
                    budget.text(alt)?;
                    budget.text(src)?;
                }
                ExportBlock::Table { rows } => {
                    let columns = rows.iter().map(Vec::len).max().unwrap_or(0).max(1);
                    budget.cells = budget
                        .cells
                        .saturating_add(rows.len().saturating_mul(columns));
                    if columns > MAX_TABLE_COLUMNS || budget.cells > MAX_TABLE_CELLS {
                        return Err(TOO_LARGE);
                    }
                    for cell in rows.iter().flatten() {
                        budget.runs(cell)?;
                    }
                }
                ExportBlock::HorizontalRule => {}
            }
        }
        Ok(())
    }
}

const XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const NS_W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PACKAGE_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const NS_REL_CORE: &str =
    "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";

fn escape_xml(out: &mut String, value: &str) {
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t' => out.push_str("&#9;"),
            '\n' => out.push_str("&#10;"),
            '\r' => out.push_str("&#13;"),
            '\u{20}'..='\u{D7FF}' | '\u{E000}'..='\u{FFFD}' | '\u{10000}'..='\u{10FFFF}' => {
                out.push(ch)
            }
            _ => out.push('\u{FFFD}'),
        }
    }
}

fn xml_within_limit(xml: &str) -> Result<()> {
    if xml.len() > MAX_XML {
        return Err(TOO_LARGE);
    }
    Ok(())
}

fn text_segment(xml: &mut String, segment: &str) -> Result<()> {
    if !segment.is_empty() {
        // Use bounded slices so escaping a very long run can stop before the XML
        // buffer grows far beyond its limit, without splitting UTF-8 code points.
        xml.push_str(r#"<w:t xml:space="preserve">"#);
        let mut start = 0;
        for (index, _) in segment.char_indices() {
            if index - start >= 4096 {
                escape_xml(xml, &segment[start..index]);
                xml_within_limit(xml)?;
                start = index;
            }
        }
        escape_xml(xml, &segment[start..]);
        xml.push_str("</w:t>");
    }
    xml_within_limit(xml)
}

fn run_text(xml: &mut String, value: &str) -> Result<()> {
    let mut start = 0;
    let mut chars = value.char_indices().peekable();
    while let Some((at, ch)) = chars.next() {
        if !matches!(ch, '\r' | '\n' | '\t') {
            continue;
        }
        text_segment(xml, &value[start..at])?;
        start = at + 1;
        match ch {
            '\t' => xml.push_str("<w:tab/>"),
            _ => {
                xml.push_str("<w:br/>");
                if ch == '\r' && chars.peek().is_some_and(|&(_, next)| next == '\n') {
                    chars.next();
                    start += 1;
                }
            }
        }
    }
    text_segment(xml, &value[start..])
}

fn safe_hyperlink(raw: &str) -> Option<String> {
    if raw.len() > 8192
        || raw
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace() || ch == '\\')
    {
        return None;
    }
    let (scheme, remainder) = raw.split_once(':')?;
    let url = Url::parse(raw).ok()?;
    if scheme.eq_ignore_ascii_case("mailto") {
        if remainder.is_empty() || remainder.starts_with(['/', '?', '#']) {
            return None;
        }
        let encoded = remainder.to_ascii_lowercase();
        if ["%00", "%0a", "%0d"]
            .iter()
            .any(|&control| encoded.contains(control))
        {
            return None;
        }
    } else if !matches!(url.scheme(), "http" | "https")
        || !remainder
            .strip_prefix("//")
            .is_some_and(|rest| !rest.starts_with('/'))
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    Some(url.to_string())
}

fn relationship(xml: &mut String, id: u32, kind: &str, target: &str, external: bool) {
    write!(xml, r#"<Relationship Id="rId{id}" Type="{kind}" Target=""#).unwrap();
    escape_xml(xml, target);
    if external {
        xml.push_str(r#"" TargetMode="External"/>"#);
    } else {
        xml.push_str(r#""/>"#);
    }
}

#[derive(Clone, Copy)]
struct Picture {
    rel_id: u32,
    width: u64,
    height: u64,
}

#[derive(Clone, Copy)]
struct ListSequence {
    id: u32,
    next: u32,
}

struct WordWriter<F> {
    xml: String,
    rel_xml: String,
    media: Vec<(String, Vec<u8>)>,
    pictures: HashMap<String, Option<Picture>>,
    media_bytes: usize,
    picture_id: u32,
    links: HashMap<String, u32>,
    next_rel: u32,
    ordered: [Option<ListSequence>; 9],
    ordered_lists: Vec<(usize, u32)>,
    load_image: F,
}

impl<F: FnMut(&str) -> Option<ImageBytes>> WordWriter<F> {
    fn new(load_image: F) -> Self {
        let mut rel_xml = format!(r#"{XML}<Relationships xmlns="{NS_PACKAGE_REL}">"#);
        relationship(
            &mut rel_xml,
            1,
            &format!("{NS_R}/styles"),
            "styles.xml",
            false,
        );
        relationship(
            &mut rel_xml,
            2,
            &format!("{NS_R}/numbering"),
            "numbering.xml",
            false,
        );
        Self {
            xml: format!(
                r#"{XML}<w:document xmlns:w="{NS_W}" xmlns:r="{NS_R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>"#
            ),
            rel_xml,
            media: Vec::new(),
            pictures: HashMap::new(),
            media_bytes: 0,
            picture_id: 0,
            links: HashMap::new(),
            next_rel: 3,
            ordered: [None; 9],
            ordered_lists: Vec::new(),
            load_image,
        }
    }

    fn next_relationship(&mut self, kind: &str, target: &str, external: bool) -> u32 {
        let id = self.next_rel;
        self.next_rel += 1;
        relationship(&mut self.rel_xml, id, kind, target, external);
        id
    }

    fn hyperlink(&mut self, raw: &str) -> Result<Option<u32>> {
        let Some(url) = safe_hyperlink(raw) else {
            return Ok(None);
        };
        if let Some(&id) = self.links.get(&url) {
            return Ok(Some(id));
        }
        if self.links.len() == MAX_LINKS {
            return Err(TOO_LARGE);
        }
        let id = self.next_relationship(&format!("{NS_R}/hyperlink"), &url, true);
        xml_within_limit(&self.rel_xml)?;
        self.links.insert(url, id);
        Ok(Some(id))
    }

    fn cached_picture(&mut self, src: &str) -> Option<Picture> {
        if let Some(&cached) = self.pictures.get(src) {
            return cached;
        }
        if self.pictures.len() >= MAX_IMAGE_ATTEMPTS || self.media.len() >= MAX_MEDIA {
            return None;
        }
        if src.is_empty()
            || src.len() > 8192
            || src.starts_with(['/', '\\'])
            || (src.contains(':') && !src.starts_with("inkloom-draft://"))
        {
            return None;
        }
        let picture = self.embed_picture(src);
        self.pictures.insert(src.to_owned(), picture);
        picture
    }

    fn embed_picture(&mut self, src: &str) -> Option<Picture> {
        let (bytes, mime, _) = (self.load_image)(src)?;
        let ext = match mime {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/gif" => "gif",
            "image/bmp" => "bmp",
            _ => return None,
        };
        if bytes.len() > 20 * MIB || self.media_bytes + bytes.len() > MAX_MEDIA_BYTES {
            return None;
        }
        let (width, height) = picture_size(&bytes, ext)?;
        let target = format!("media/image{}.{ext}", self.media.len() + 1);
        let rel_id = self.next_relationship(&format!("{NS_R}/image"), &target, false);
        self.media_bytes += bytes.len();
        self.media.push((format!("word/{target}"), bytes));
        Some(Picture {
            rel_id,
            width,
            height,
        })
    }

    fn picture(&mut self, alt: &str, src: &str) -> Result<()> {
        let Some(Picture {
            rel_id,
            width: cx,
            height: cy,
        }) = self.cached_picture(src)
        else {
            self.xml.push_str("<w:r>");
            if alt.trim().is_empty() {
                run_text(&mut self.xml, "[图片]")?;
            } else {
                run_text(&mut self.xml, "[图片：")?;
                run_text(&mut self.xml, alt)?;
                run_text(&mut self.xml, "]")?;
            }
            self.xml.push_str("</w:r>");
            return Ok(());
        };
        self.picture_id += 1;
        let id = self.picture_id;
        write!(self.xml, r#"<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{id}" name="Picture {id}" descr=""#).unwrap();
        let end = alt
            .char_indices()
            .nth(1024)
            .map_or(alt.len(), |(index, _)| index);
        escape_xml(&mut self.xml, &alt[..end]);
        write!(self.xml, r#""/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{id}" name="Picture {id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId{rel_id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"#).unwrap();
        xml_within_limit(&self.xml)
    }

    fn runs(&mut self, runs: &[ExportRun]) -> Result<()> {
        for run in runs {
            let rel = if let Some(link) = &run.link {
                self.hyperlink(link)?
            } else {
                None
            };
            if let Some(rel) = rel {
                write!(self.xml, r#"<w:hyperlink r:id="rId{rel}">"#).unwrap();
            }
            if let Some(src) = &run.src {
                self.picture(&run.text, src)?;
            } else {
                self.xml.push_str("<w:r><w:rPr>");
                if rel.is_some() {
                    self.xml.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
                }
                if run.code {
                    self.xml
                        .push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>"#);
                }
                for (active, prop) in [
                    (run.bold, "<w:b/>"),
                    (run.italic, "<w:i/>"),
                    (run.strike, "<w:strike/>"),
                    (run.highlight, r#"<w:highlight w:val="yellow"/>"#),
                    (run.underline, r#"<w:u w:val="single"/>"#),
                    (run.code, r#"<w:shd w:val="clear" w:fill="F1F3F5"/>"#),
                    (run.sup, r#"<w:vertAlign w:val="superscript"/>"#),
                    (run.sub && !run.sup, r#"<w:vertAlign w:val="subscript"/>"#),
                ] {
                    if active {
                        self.xml.push_str(prop);
                    }
                }
                self.xml.push_str("</w:rPr>");
                run_text(&mut self.xml, &run.text)?;
                self.xml.push_str("</w:r>");
            }
            if rel.is_some() {
                self.xml.push_str("</w:hyperlink>");
            }
        }
        Ok(())
    }

    fn list(
        &mut self,
        ordered: bool,
        level: u8,
        number: Option<u32>,
        checked: Option<bool>,
        runs: &[ExportRun],
    ) -> Result<()> {
        // Word supports nine physical list levels. Each ordered level gets its
        // own instance so nested/explicit starts don't reset ancestor counts.
        let level = usize::from(level.min(8));
        self.ordered[level + 1..].fill(None);
        let id = if ordered {
            let explicit = number.map(|n| n.min(999_999_999));
            let existing = self.ordered[level].filter(|seq| explicit.is_none_or(|n| n == seq.next));
            let id = if let Some(seq) = existing {
                seq.id
            } else {
                self.ordered_lists.push((level, explicit.unwrap_or(1)));
                self.ordered_lists.len() as u32 + 3
            };
            let current = explicit.or(existing.map(|seq| seq.next)).unwrap_or(1);
            self.ordered[level] = Some(ListSequence {
                id,
                next: current + 1,
            });
            id
        } else {
            self.ordered[level] = None;
            match checked {
                Some(true) => 2,
                Some(false) => 3,
                None => 1,
            }
        };
        write!(self.xml, r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="{id}"/></w:numPr></w:pPr>"#).unwrap();
        if let Some(checked) = checked.filter(|_| ordered) {
            self.xml.push_str(r#"<w:r><w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol"/></w:rPr>"#);
            run_text(&mut self.xml, if checked { "☒ " } else { "☐ " })?;
            self.xml.push_str("</w:r>");
        }
        self.runs(runs)?;
        self.xml.push_str("</w:p>");
        Ok(())
    }

    fn table(&mut self, rows: &[Vec<Vec<ExportRun>>]) -> Result<()> {
        let Some(columns) = rows.iter().map(Vec::len).max().filter(|&n| n > 0) else {
            return Ok(());
        };
        let width = 9360 / columns;
        self.xml.push_str(r#"<w:tbl><w:tblPr><w:tblStyle w:val="ExportTable"/><w:tblW w:w="9360" w:type="dxa"/></w:tblPr><w:tblGrid>"#);
        for _ in 0..columns {
            write!(self.xml, r#"<w:gridCol w:w="{width}"/>"#).unwrap();
        }
        self.xml.push_str("</w:tblGrid>");
        for (row_index, row) in rows.iter().enumerate() {
            self.xml.push_str("<w:tr>");
            if row_index == 0 {
                self.xml.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            for col in 0..columns {
                write!(
                    self.xml,
                    r#"<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>"#
                )
                .unwrap();
                if row_index == 0 {
                    self.xml
                        .push_str(r#"<w:shd w:val="clear" w:fill="E8EEF4"/>"#);
                }
                self.xml.push_str("</w:tcPr><w:p>");
                if let Some(runs) = row.get(col) {
                    self.runs(runs)?;
                }
                self.xml.push_str("</w:p></w:tc>");
            }
            self.xml.push_str("</w:tr>");
            xml_within_limit(&self.xml)?;
        }
        self.xml.push_str("</w:tbl>");
        Ok(())
    }

    fn block(&mut self, block: &ExportBlock) -> Result<()> {
        if !matches!(block, ExportBlock::ListItem { .. }) {
            self.ordered.fill(None);
        }
        match block {
            ExportBlock::Heading { level, runs } => {
                let level = (*level).clamp(1, 6);
                write!(self.xml, r#"<w:p><w:pPr><w:pStyle w:val="Heading{level}"/></w:pPr>"#).unwrap();
                self.runs(runs)?;
                self.xml.push_str("</w:p>");
            }
            ExportBlock::Paragraph { runs } | ExportBlock::Quote { runs } => {
                self.xml.push_str("<w:p>");
                if matches!(block, ExportBlock::Quote { .. }) {
                    self.xml.push_str(r#"<w:pPr><w:pStyle w:val="Quote"/></w:pPr>"#);
                }
                self.runs(runs)?;
                self.xml.push_str("</w:p>");
            }
            ExportBlock::CodeBlock { text, .. } => {
                self.xml.push_str(r#"<w:p><w:pPr><w:pStyle w:val="CodeBlock"/></w:pPr><w:r>"#);
                run_text(&mut self.xml, text)?;
                self.xml.push_str("</w:r></w:p>");
            }
            ExportBlock::ListItem { ordered, level, number, checked, runs } => {
                self.list(*ordered, *level, *number, *checked, runs)?;
            }
            ExportBlock::Table { rows } => self.table(rows)?,
            ExportBlock::HorizontalRule => self.xml.push_str(r#"<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="A3ADB6"/></w:pBdr></w:pPr></w:p>"#),
            ExportBlock::Image { alt, src } => {
                self.xml.push_str("<w:p>");
                self.picture(alt, src)?;
                self.xml.push_str("</w:p>");
            }
        }
        xml_within_limit(&self.xml)
    }
}

fn picture_size(bytes: &[u8], ext: &str) -> Option<(u64, u64)> {
    let le16 = |at: usize| Some(u16::from_le_bytes(bytes.get(at..at + 2)?.try_into().ok()?) as u32);
    let le32 = |at: usize| Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
    let be32 = |at: usize| Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
    let (width, height) = match ext {
        "png"
            if bytes.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR") && bytes.len() >= 33 =>
        {
            (be32(16)?, be32(20)?)
        }
        "jpg" if bytes.starts_with(b"\xff\xd8\xff") => jpeg_size(bytes)?,
        "gif"
            if bytes.len() >= 13
                && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) =>
        {
            (le16(6)?, le16(8)?)
        }
        "bmp" if bytes.starts_with(b"BM") => match le32(14)? {
            12 if bytes.len() >= 26 => (le16(18)?, le16(20)?),
            dib if dib >= 40 && (dib as usize) <= bytes.len().saturating_sub(14) => {
                let w = i32::try_from(le32(18)?).ok()?;
                let h = le32(22)? as i32;
                (w as u32, h.unsigned_abs())
            }
            _ => return None,
        },
        _ => return None,
    };
    if width == 0
        || height == 0
        || width > 65_535
        || height > 65_535
        || u64::from(width) * u64::from(height) > 100_000_000
    {
        return None;
    }
    // 96 dpi, then fit within six by eight inches without changing aspect ratio.
    let mut cx = u64::from(width) * 9525;
    let mut cy = u64::from(height) * 9525;
    let max_width = 6 * 914_400;
    let max_height = 8 * 914_400;
    if cx > max_width {
        cy = (cy * max_width / cx).max(1);
        cx = max_width;
    }
    if cy > max_height {
        cx = (cx * max_height / cy).max(1);
        cy = max_height;
    }
    Some((cx, cy))
}

fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2;
    while bytes.get(at) == Some(&0xff) {
        while bytes.get(at) == Some(&0xff) {
            at += 1;
        }
        let marker = *bytes.get(at)?;
        at += 1;
        match marker {
            0x00 | 0xd8 | 0xd9 | 0xda => return None,
            0x01 | 0xd0..=0xd7 => continue,
            _ => {}
        }
        let len = u16::from_be_bytes(bytes.get(at..at + 2)?.try_into().ok()?) as usize;
        if len < 2 {
            return None;
        }
        let segment = bytes.get(at..at + len)?;
        if matches!(marker, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf) {
            let height = u16::from_be_bytes(segment.get(3..5)?.try_into().ok()?);
            let width = u16::from_be_bytes(segment.get(5..7)?.try_into().ok()?);
            let components = *segment.get(7)? as usize;
            if components == 0 || len != 8 + 3 * components {
                return None;
            }
            return Some((u32::from(width), u32::from(height)));
        }
        at += len;
    }
    None
}

fn styles_xml() -> String {
    let mut xml = format!(
        r#"{XML}<w:styles xmlns:w="{NS_W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="DengXian"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>"#
    );
    for (i, size) in [36, 30, 26, 24, 22, 20].into_iter().enumerate() {
        let level = i + 1;
        write!(xml, r#"<w:style w:type="paragraph" w:styleId="Heading{level}"><w:name w:val="heading {level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="260" w:after="120"/><w:outlineLvl w:val="{i}"/></w:pPr><w:rPr><w:b/><w:color w:val="203040"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr></w:style>"#).unwrap();
    }
    xml.push_str(r#"<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="A3ADB6"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:color w:val="495968"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:fill="F1F3F5"/><w:spacing w:before="120" w:after="180" w:line="240" w:lineRule="auto"/><w:ind w:left="180" w:right="180"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1B60A5"/><w:u w:val="single"/></w:rPr></w:style><w:style w:type="table" w:styleId="ExportTable"><w:name w:val="Inkloom Table"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:tblPr><w:tblBorders>"#);
    for border in ["top", "left", "bottom", "right", "insideH", "insideV"] {
        write!(
            xml,
            r#"<w:{border} w:val="single" w:sz="4" w:color="BEC8D2"/>"#
        )
        .unwrap();
    }
    xml.push_str("</w:tblBorders><w:tblCellMar>");
    for edge in ["top", "left", "bottom", "right"] {
        write!(xml, r#"<w:{edge} w:w="100" w:type="dxa"/>"#).unwrap();
    }
    xml.push_str("</w:tblCellMar></w:tblPr></w:style></w:styles>");
    xml
}

fn numbering_xml(instances: &[(usize, u32)]) -> String {
    let mut xml = format!(r#"{XML}<w:numbering xmlns:w="{NS_W}">"#);
    for abstract_id in 0..4 {
        write!(xml, r#"<w:abstractNum w:abstractNumId="{abstract_id}"><w:multiLevelType w:val="multilevel"/>"#).unwrap();
        for level in 0..9 {
            let tabs = 720 + level * 360;
            let (kind, marker) = match abstract_id {
                0 => ("bullet", ["•", "◦", "▪"][level % 3].to_owned()),
                1 => ("decimal", format!("%{}.", level + 1)),
                2 => ("bullet", "☒".to_owned()),
                _ => ("bullet", "☐".to_owned()),
            };
            write!(xml, r#"<w:lvl w:ilvl="{level}"><w:start w:val="1"/><w:numFmt w:val="{kind}"/><w:lvlText w:val="{marker}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="{tabs}"/></w:tabs><w:ind w:left="{tabs}" w:hanging="360"/></w:pPr>"#).unwrap();
            if matches!(abstract_id, 2 | 3) {
                xml.push_str(r#"<w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol"/></w:rPr>"#);
            }
            xml.push_str("</w:lvl>");
        }
        xml.push_str("</w:abstractNum>");
    }
    for (id, abstract_id) in [(1, 0), (2, 2), (3, 3)] {
        write!(
            xml,
            r#"<w:num w:numId="{id}"><w:abstractNumId w:val="{abstract_id}"/></w:num>"#
        )
        .unwrap();
    }
    for (i, (level, start)) in instances.iter().enumerate() {
        let id = i + 4;
        write!(xml, r#"<w:num w:numId="{id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="{level}"><w:startOverride w:val="{start}"/></w:lvlOverride></w:num>"#).unwrap();
    }
    xml.push_str("</w:numbering>");
    xml
}

fn core_xml(title: &str) -> String {
    let mut xml = format!(
        r#"{XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>"#
    );
    let end = title
        .char_indices()
        .nth(255)
        .map_or(title.len(), |(at, _)| at);
    escape_xml(&mut xml, &title[..end]);
    xml.push_str("</dc:title><dc:creator>Inkloom</dc:creator></cp:coreProperties>");
    xml
}

fn content_types_xml() -> String {
    format!(
        r#"{XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="bmp" ContentType="image/bmp"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>"#
    )
}

pub(crate) fn make_docx(
    doc: &ExportDocument,
    load_image: impl FnMut(&str) -> Option<ImageBytes>,
) -> Result<Vec<u8>> {
    Budget::check(doc)?;
    let mut writer = WordWriter::new(load_image);
    for block in &doc.blocks {
        writer.block(block)?;
    }
    writer.xml.push_str(r#"<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>"#);
    writer.rel_xml.push_str("</Relationships>");
    let mut package_rels = format!(r#"{XML}<Relationships xmlns="{NS_PACKAGE_REL}">"#);
    relationship(
        &mut package_rels,
        1,
        &format!("{NS_R}/officeDocument"),
        "word/document.xml",
        false,
    );
    relationship(
        &mut package_rels,
        2,
        NS_REL_CORE,
        "docProps/core.xml",
        false,
    );
    package_rels.push_str("</Relationships>");
    let mut entries = vec![
        (
            "[Content_Types].xml".to_owned(),
            content_types_xml().into_bytes(),
        ),
        ("_rels/.rels".to_owned(), package_rels.into_bytes()),
        (
            "docProps/core.xml".to_owned(),
            core_xml(&doc.title).into_bytes(),
        ),
        ("word/document.xml".to_owned(), writer.xml.into_bytes()),
        (
            "word/_rels/document.xml.rels".to_owned(),
            writer.rel_xml.into_bytes(),
        ),
        ("word/styles.xml".to_owned(), styles_xml().into_bytes()),
        (
            "word/numbering.xml".to_owned(),
            numbering_xml(&writer.ordered_lists).into_bytes(),
        ),
    ];
    entries.extend(writer.media);
    make_zip(entries)
}

fn push16(buffer: &mut Vec<u8>, value: u16) {
    buffer.extend_from_slice(&value.to_le_bytes());
}

fn push32(buffer: &mut Vec<u8>, value: u32) {
    buffer.extend_from_slice(&value.to_le_bytes());
}

fn make_zip(entries: Vec<(String, Vec<u8>)>) -> Result<Vec<u8>> {
    // Deflate without a zlib wrapper; the size and CRC in the local header and
    // the central directory are identical. Fixed metadata keeps exports stable.
    const VERSION: u16 = 20;
    const UTF8: u16 = 1 << 11;
    const DEFLATE: u16 = 8;
    const DOS_DATE: u16 = 0x21;
    if entries.len() > MAX_ZIP_ENTRIES
        || entries.iter().map(|(_, bytes)| bytes.len()).sum::<usize>() > MAX_FILE_BYTES
    {
        return Err(TOO_LARGE);
    }
    let count = entries.len() as u16;
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, bytes) in entries {
        let offset = out.len() as u32;
        let name_len = u16::try_from(name.len()).map_err(|_| TOO_LARGE)?;
        let crc = crc32fast::hash(&bytes);
        let original_len = bytes.len() as u32;
        push32(&mut out, 0x04034b50);
        push16(&mut out, VERSION);
        push16(&mut out, UTF8);
        push16(&mut out, DEFLATE);
        push16(&mut out, 0);
        push16(&mut out, DOS_DATE);
        push32(&mut out, crc);
        let size_at = out.len();
        push32(&mut out, 0);
        push32(&mut out, original_len);
        push16(&mut out, name_len);
        push16(&mut out, 0);
        out.extend_from_slice(name.as_bytes());
        let content_at = out.len();
        let mut encoder = DeflateEncoder::new(&mut out, Compression::fast());
        encoder.write_all(&bytes)?;
        encoder.finish()?;
        let compressed_len = (out.len() - content_at) as u32;
        out[size_at..size_at + 4].copy_from_slice(&compressed_len.to_le_bytes());
        if out.len() > MAX_FILE_BYTES {
            return Err(TOO_LARGE);
        }

        push32(&mut central, 0x02014b50);
        push16(&mut central, VERSION);
        push16(&mut central, VERSION);
        push16(&mut central, UTF8);
        push16(&mut central, DEFLATE);
        push16(&mut central, 0);
        push16(&mut central, DOS_DATE);
        push32(&mut central, crc);
        push32(&mut central, compressed_len);
        push32(&mut central, original_len);
        push16(&mut central, name_len);
        push16(&mut central, 0); // extra length
        push16(&mut central, 0); // comment length
        push16(&mut central, 0); // disk number
        push16(&mut central, 0); // internal attributes
        push32(&mut central, 0); // external attributes
        push32(&mut central, offset);
        central.extend_from_slice(name.as_bytes());
    }
    if out.len() + central.len() + 22 > MAX_FILE_BYTES {
        return Err(TOO_LARGE);
    }
    let central_offset = out.len() as u32;
    let central_len = central.len() as u32;
    out.extend_from_slice(&central);
    push32(&mut out, 0x06054b50);
    push16(&mut out, 0);
    push16(&mut out, 0);
    push16(&mut out, count);
    push16(&mut out, count);
    push32(&mut out, central_len);
    push32(&mut out, central_offset);
    push16(&mut out, 0);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use base64::{engine::general_purpose::STANDARD, Engine};
    use flate2::read::DeflateDecoder;

    use super::*;

    fn zip_entries(zip: &[u8]) -> HashMap<String, Vec<u8>> {
        let u16_at = |at| u16::from_le_bytes(zip[at..at + 2].try_into().unwrap()) as usize;
        let u32_at = |at| u32::from_le_bytes(zip[at..at + 4].try_into().unwrap());
        let mut files = HashMap::new();
        let eocd = zip.len() - 22;
        assert_eq!(u32_at(eocd), 0x06054b50);
        let mut central = u32_at(eocd + 16) as usize;
        assert_eq!(central + u32_at(eocd + 12) as usize, eocd);
        for _ in 0..u16_at(eocd + 10) {
            assert_eq!(u32_at(central), 0x02014b50);
            let name_len = u16_at(central + 28);
            let local = u32_at(central + 42) as usize;
            assert_eq!(u32_at(local), 0x04034b50);
            assert_eq!(u16_at(local + 8), 8);
            assert_eq!(u16_at(local + 26), name_len);
            let name = &zip[local + 30..local + 30 + name_len];
            assert_eq!(name, &zip[central + 46..central + 46 + name_len]);
            let start = local + 30 + name_len + u16_at(local + 28);
            let end = start + u32_at(local + 18) as usize;
            assert_eq!(end - start, u32_at(central + 20) as usize);
            let mut content = Vec::new();
            DeflateDecoder::new(&zip[start..end])
                .read_to_end(&mut content)
                .unwrap();
            assert_eq!(content.len(), u32_at(central + 24) as usize);
            assert_eq!(crc32fast::hash(&content), u32_at(central + 16));
            assert_eq!(crc32fast::hash(&content), u32_at(local + 14));
            assert!(files
                .insert(String::from_utf8(name.to_vec()).unwrap(), content)
                .is_none());
            central += 46 + name_len + u16_at(central + 30) + u16_at(central + 32);
        }
        assert_eq!(central, eocd);
        files
    }

    #[test]
    fn builds_deflate_ooxml_with_gfm_formatting_links_and_embedded_picture() {
        let png = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEd0AAAAASUVORK5CYII=").unwrap();
        let model = serde_json::from_value(serde_json::json!({
            "title": "A & 引言",
            "blocks": [
                {"type":"heading","level":2,"runs":[{"text":"引言 & <esc>"}]},
                {"type":"paragraph","runs":[
                    {"text":"styled\u{0001}","bold":true,"italic":true,"underline":true,"strike":true,"code":true,"sup":true,"highlight":true},
                    {"text":"safe link","sub":true,"link":"https://example.org/a?x=1&y=2"},
                    {"text":"unsafe link","link":"file:///private/data"},
                    {"text":"inline image","src":"relative.png"},
                ]},
                {"type":"quote","runs":[{"text":"Quotation"}]},
                {"type":"codeBlock","language":"rust","text":"  first\r\n\tsecond"},
                {"type":"listItem","level":0,"ordered":true,"number":7,"runs":[{"text":"ordered"}]},
                {"type":"listItem","level":1,"checked":false,"runs":[{"text":"task"}]},
                {"type":"listItem","level":0,"ordered":true,"number":8,"runs":[{"text":"continued"}]},
                {"type":"table","rows":[[[{"text":"column A"}], [{"text":"column B"}]], [[{"text":"value"}]]]},
                {"type":"horizontalRule"},
                {"type":"image","alt":"picture & alt","src":"relative.png"},
                {"type":"image","alt":"Missing","src":"missing.gif"},
                {"type":"image","alt":"Remote","src":"https://example.org/remote.png"},
                {"type":"image","alt":"Unsupported","src":"one.webp"},
            ]
        })).unwrap();
        let mut requested = Vec::new();
        let result = make_docx(&model, |src| {
            requested.push(src.to_string());
            match src {
                "relative.png" => Some((png.clone(), "image/png", "png")),
                "one.webp" => Some((Vec::new(), "image/webp", "webp")),
                _ => None,
            }
        })
        .unwrap();
        assert_eq!(requested, ["relative.png", "missing.gif", "one.webp"]);
        let files = zip_entries(&result);
        assert_eq!(files.len(), 8);
        for name in [
            "[Content_Types].xml",
            "_rels/.rels",
            "docProps/core.xml",
            "word/document.xml",
            "word/styles.xml",
            "word/numbering.xml",
            "word/_rels/document.xml.rels",
        ] {
            assert!(files[name].starts_with(XML.as_bytes()), "{name}");
        }
        let doc = std::str::from_utf8(&files["word/document.xml"]).unwrap();
        for expected in [
            "Heading2",
            "引言 &amp; &lt;esc&gt;",
            "styled�",
            "<w:b/>",
            "<w:i/>",
            "<w:u ",
            "<w:strike/>",
            "Consolas",
            "superscript",
            "subscript",
            "yellow",
            "Quote",
            "CodeBlock",
            "  first",
            "<w:br/><w:tab/>",
            "ExportTable",
            "<w:tblHeader/>",
            "<w:bottom",
            "<w:numId w:val=\"3\"/>",
            "Missing",
            "Remote",
            "Unsupported",
            "picture &amp; alt",
            "cx=\"9525\"",
        ] {
            assert!(doc.contains(expected), "did not find: {expected}");
        }
        assert_eq!(doc.matches("<w:hyperlink ").count(), 1);
        assert_eq!(doc.matches("r:embed=\"rId4\"").count(), 2);
        assert_eq!(doc.matches("<w:numId w:val=\"4\"/>").count(), 2);
        assert_eq!(doc.matches("<w:tc>").count(), 4);
        assert_eq!(doc.matches("<w:br/>").count(), 1);
        assert!(doc.contains("</w:body></w:document>"));
        let rel = std::str::from_utf8(&files["word/_rels/document.xml.rels"]).unwrap();
        assert!(
            rel.contains("Target=\"https://example.org/a?x=1&amp;y=2\" TargetMode=\"External\"")
        );
        assert!(rel.contains("Target=\"media/image1.png\""));
        assert!(!rel.contains("file:"));
        assert!(!rel.contains("remote.png"));
        assert_eq!(files["word/media/image1.png"], png);
        let num = std::str::from_utf8(&files["word/numbering.xml"]).unwrap();
        assert!(num.contains("<w:startOverride w:val=\"7\""));
        assert!(!num.contains("<w:startOverride w:val=\"8\""));
        let title = std::str::from_utf8(&files["docProps/core.xml"]).unwrap();
        assert!(title.contains("A &amp; 引言"));
        let root_rels = std::str::from_utf8(&files["_rels/.rels"]).unwrap();
        assert!(root_rels.contains("Target=\"word/document.xml\""));
    }

    #[test]
    fn image_header_checks_are_bounded_and_preserve_aspect_ratio() {
        assert_eq!(
            picture_size(b"GIF89a\x02\x00\x03\x00\x00\x00\x00", "gif"),
            Some((19050, 28575))
        );
        assert_eq!(
            picture_size(b"GIF89a\x00\x00\x01\x00\x00\x00\x00", "gif"),
            None
        );
        assert_eq!(
            picture_size(b"GIF89a\xff\xff\xff\xff\x00\x00\x00", "gif"),
            None
        );
        let jpeg =
            b"\xff\xd8\xff\xe0\x00\x02\xff\xc0\x00\x0b\x08\x00\x02\x00\x03\x01\x01\x11\x00\xff\xd9";
        assert_eq!(picture_size(jpeg, "jpg"), Some((28575, 19050)));
        for end in 0..19 {
            assert_eq!(picture_size(&jpeg[..end], "jpg"), None);
        }
        let mut bmp = vec![0; 54];
        bmp[0..2].copy_from_slice(b"BM");
        bmp[14..18].copy_from_slice(&40u32.to_le_bytes());
        bmp[18..22].copy_from_slice(&1200u32.to_le_bytes());
        bmp[22..26].copy_from_slice(&(-600i32).to_le_bytes());
        assert_eq!(picture_size(&bmp, "bmp"), Some((6 * 914_400, 3 * 914_400)));
        assert_eq!(picture_size(&bmp, "webp"), None);
        assert_eq!(picture_size(b"\x89PNG\r\n\x1a\n", "png"), None);
    }

    #[test]
    fn approved_hyperlinks_only() {
        assert!(safe_hyperlink("mailto:hi@example.org?subject=Hello").is_some());
        assert!(safe_hyperlink("HTTPS://example.org/path").is_some());
        for raw in [
            "#local",
            "javascript:alert(1)",
            "https:example.org",
            "//example.org",
            "\\example.org",
            "https://user@host.test",
            "mailto:/local",
            "mailto:a@b?body=%0D%0A",
            "\nhttps://example.org",
            "file:///a",
        ] {
            assert!(safe_hyperlink(raw).is_none(), "{raw}");
        }
    }

    #[test]
    fn export_paths_preserve_type_and_do_not_follow_links() {
        let root = tempfile::tempdir().unwrap();
        let safe = fs::canonicalize(root.path()).unwrap();
        let text = safe.join("文档.TXT");
        write_export(&text, ExportFormat::Text, "正文\n".as_bytes()).unwrap();
        assert_eq!(fs::read_to_string(&text).unwrap(), "正文\n");
        write_export(&text, ExportFormat::Text, b"replacement").unwrap();
        assert_eq!(fs::read_to_string(&text).unwrap(), "replacement");
        assert!(write_export(&text, ExportFormat::Html, b"unchanged").is_err());
        assert_eq!(fs::read_to_string(&text).unwrap(), "replacement");
        assert!(write_export(&safe.join("bad.txt.exe"), ExportFormat::Text, b"bad").is_err());
        assert!(write_export(&safe.join("NUL.txt"), ExportFormat::Text, b"bad").is_err());
        let nested = safe.join("nested");
        fs::create_dir(&nested).unwrap();
        // PathBuf::join itself normalizes `..` when its base has a Windows
        // verbatim prefix. Build the raw picker-style path without join.
        let sep = std::path::MAIN_SEPARATOR;
        let mut raw_path = nested.into_os_string();
        raw_path.push(format!("{sep}..{sep}outside.txt"));
        let raw_path = std::path::PathBuf::from(raw_path);
        assert!(raw_path
            .components()
            .any(|part| part == Component::ParentDir));
        assert!(write_export(&raw_path, ExportFormat::Text, b"bad").is_err());
        assert!(!safe.join("outside.txt").exists());
        let directory = safe.join("not-a-file.txt");
        fs::create_dir(&directory).unwrap();
        assert!(write_export(&directory, ExportFormat::Text, b"bad").is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let linked_target = safe.join("linked.txt");
            symlink(&text, &linked_target).unwrap();
            assert!(write_export(&linked_target, ExportFormat::Text, b"bad").is_err());
            let linked_directory = safe.join("linked_directory");
            symlink(&directory, &linked_directory).unwrap();
            assert!(write_export(
                &linked_directory.join("created.txt"),
                ExportFormat::Text,
                b"bad"
            )
            .is_err());
            assert!(!directory.join("created.txt").exists());
        }
    }
}
