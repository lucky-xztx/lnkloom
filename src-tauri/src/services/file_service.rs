use std::{
    fs::{self, Metadata, OpenOptions},
    io::{ErrorKind, Write},
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
};

use crate::models::{
    document::{DocumentPayload, FileNode},
    error::AppError,
};

const MAX_TREE_DEPTH: usize = 16;
const MAX_TREE_ENTRIES: usize = 10_000;
static TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

type Result<T> = std::result::Result<T, AppError>;

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

pub(super) fn is_link(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Include Windows directory junctions and other reparse points.
        if metadata.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    metadata.file_type().is_symlink()
}

pub fn read_markdown_file(path: &Path) -> Result<DocumentPayload> {
    if !is_markdown(path) {
        return Err(AppError::InvalidInput("请选择 .md 或 .markdown 文件"));
    }
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Err(AppError::NotFound(path.display().to_string()));
        }
        Err(err) => return Err(err.into()),
    };
    if !meta.is_file() {
        return Err(AppError::InvalidInput("请选择普通 Markdown 文件"));
    }
    Ok(DocumentPayload {
        path: path.to_string_lossy().into_owned(),
        content: fs::read_to_string(path)?,
    })
}

pub fn write_markdown_file_atomic(path: &Path, content: &str) -> Result<()> {
    if !is_markdown(path) {
        return Err(AppError::InvalidInput("请选择 .md 或 .markdown 文件"));
    }
    write_atomic(path, content.as_bytes())
}

pub(super) fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let prior = match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !is_link(&meta) => Some(meta),
        Ok(_) => return Err(AppError::InvalidInput("不能覆盖非普通文件或链接")),
        Err(err) if err.kind() == ErrorKind::NotFound => None,
        Err(err) => return Err(err.into()),
    };
    for _ in 0..64 {
        let sequence = TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let temp = parent.join(format!(".inkloom-{}-{sequence}.tmp", std::process::id()));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = match options.open(&temp) {
            Ok(file) => file,
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.into()),
        };
        let prepared = (|| -> std::io::Result<()> {
            file.write_all(bytes)?;
            if let Some(meta) = &prior {
                file.set_permissions(meta.permissions())?;
            }
            file.sync_all()
        })();
        drop(file);
        let result = prepared.and_then(|()| fs::rename(&temp, path));
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        return Ok(result?);
    }
    Err(AppError::InvalidInput("无法创建保存所需的临时文件"))
}

pub fn list_workspace_tree(root: &Path) -> Result<Vec<FileNode>> {
    scan(root, 0, &mut 0)
}

fn scan(root: &Path, depth: usize, visited: &mut usize) -> Result<Vec<FileNode>> {
    if depth > MAX_TREE_DEPTH {
        return Err(AppError::InvalidInput("工作区目录太深，请选择更小的子目录"));
    }
    let mut nodes = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        *visited += 1;
        if *visited > MAX_TREE_ENTRIES {
            return Err(AppError::InvalidInput("工作区文件太多，请选择更小的子目录"));
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.')
            || matches!(
                name.to_ascii_lowercase().as_str(),
                "node_modules" | "target"
            )
        {
            continue;
        }
        let path = entry.path();
        let meta = fs::symlink_metadata(&path)?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x2 != 0 {
                continue;
            }
        }
        if is_link(&meta) || (!meta.is_dir() && !(meta.is_file() && is_markdown(&path))) {
            continue;
        }
        let children = if meta.is_dir() {
            scan(&path, depth + 1, visited)?
        } else {
            Vec::new()
        };
        nodes.push(FileNode {
            name,
            path: path.to_string_lossy().into_owned(),
            is_dir: meta.is_dir(),
            children,
        });
    }
    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(nodes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn saves_new_file_then_replaces_it_without_residue() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("中文.MD");
        write_markdown_file_atomic(&path, "# 墨水\r\n").unwrap();
        assert_eq!(read_markdown_file(&path).unwrap().content, "# 墨水\r\n");
        write_markdown_file_atomic(&path, "新内容").unwrap();
        assert_eq!(read_markdown_file(&path).unwrap().content, "新内容");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn missing_and_unsupported_files_return_distinct_errors() {
        let dir = tempdir().unwrap();
        assert!(matches!(
            read_markdown_file(&dir.path().join("no.md")),
            Err(AppError::NotFound(_))
        ));
        assert!(matches!(
            write_markdown_file_atomic(&dir.path().join("other.txt"), ""),
            Err(AppError::InvalidInput(_))
        ));
    }

    #[test]
    fn directory_target_is_not_replaced() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("folder.md");
        fs::create_dir(&path).unwrap();
        assert!(write_markdown_file_atomic(&path, "new").is_err());
        assert!(path.is_dir());
    }

    #[test]
    fn tree_filters_and_sorts_directories_before_markdown_files() {
        let dir = tempdir().unwrap();
        for sub in ["notes", ".git", "node_modules", "target"] {
            fs::create_dir(dir.path().join(sub)).unwrap();
            fs::write(dir.path().join(sub).join("inside.md"), "").unwrap();
        }
        for file in ["z.md", "A.markdown", "todo.txt", ".hidden.md"] {
            fs::write(dir.path().join(file), "").unwrap();
        }
        let tree = list_workspace_tree(dir.path()).unwrap();
        assert_eq!(
            tree.iter()
                .map(|node| node.name.as_str())
                .collect::<Vec<_>>(),
            ["notes", "A.markdown", "z.md"]
        );
        assert_eq!(tree[0].children[0].name, "inside.md");
    }
}
