//! The files inside a clone: what the folder picker offers, what a folder
//! lists, and reading and writing one file.
//!
//! Every path arrives from the webview and goes through `safe_relative` before
//! it is joined to the clone. Writes go beside the target and are renamed over
//! it, so an editor autosave interrupted by the app being killed — which iOS
//! does without asking — leaves the previous version rather than half a file.

use crate::frontmatter;
use crate::site::{self, SiteProfile};
use crate::store::{rel_string, safe_relative};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirInfo {
    pub path: String,
    pub depth: usize,
    /// Markdown files directly inside.
    pub markdown: usize,
    /// Markdown files anywhere below.
    pub markdown_total: usize,
    /// Files of any kind directly inside (not hidden ones), for upload folders.
    pub files: usize,
    /// Files of any kind anywhere below.
    pub files_total: usize,
}

/// One file in an upload folder.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadEntry {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified: i64,
    /// `modified`, `added`, … from git, else empty.
    pub change: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub title: String,
    /// `YYYY-MM-DD`, from frontmatter or the filename, else empty.
    pub date: String,
    pub draft: bool,
    /// The published URL path, when the site profile can say.
    pub url: Option<String>,
    /// `modified`, `added`, `deleted`, … from git, else empty.
    pub change: String,
    pub modified: i64,
}

/// One post the search found, by what is inside it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    /// The first few matching lines, cut to the words around the match.
    pub snippets: Vec<Snippet>,
    /// How many lines match, those in `snippets` included.
    pub lines: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snippet {
    pub text: String,
    /// The line is in the frontmatter.
    pub front: bool,
}

const SKIP: &[&str] = &["node_modules", "_site", "dist", ".git", ".github", "vendor", "target"];
const MAX_DIRS: usize = 3000;

/// Every directory in the clone (not the ignored ones), for the folder picker.
pub fn list_dirs(root: &Path) -> Vec<DirInfo> {
    let mut out = Vec::new();
    collect_dirs(root, root, 0, &mut out);
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

/// Markdown files and files of any kind below `dir`, for its parent's totals.
fn collect_dirs(root: &Path, dir: &Path, depth: usize, out: &mut Vec<DirInfo>) -> (usize, usize) {
    if out.len() >= MAX_DIRS || depth > 6 {
        return (0, 0);
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return (0, 0) };
    let mut direct = 0;
    let mut direct_files = 0;
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            if !SKIP.contains(&name.as_str()) {
                subdirs.push(path);
            }
        } else {
            direct_files += 1;
            if site::is_markdown(&name) {
                direct += 1;
            }
        }
    }
    let index = out.len();
    if dir != root {
        out.push(DirInfo { path: rel_string(root, dir), depth, markdown: direct, markdown_total: 0, files: direct_files, files_total: 0 });
    }
    let (mut total, mut total_files) = (direct, direct_files);
    for sub in subdirs {
        let (md, all) = collect_dirs(root, &sub, depth + 1, out);
        total += md;
        total_files += all;
    }
    if dir != root {
        out[index].markdown_total = total;
        out[index].files_total = total_files;
    }
    (total, total_files)
}

/// The folders in `folders` that exist in the clone, each once, in the
/// repository-relative form the rest of the app uses.
pub fn existing_folders(root: &Path, folders: &[String]) -> Result<Vec<String>, String> {
    let mut clean = Vec::new();
    for f in folders {
        let rel = safe_relative(f)?;
        let s = rel_string(root, &root.join(&rel));
        if !s.is_empty() && root.join(&rel).is_dir() && !clean.contains(&s) {
            clean.push(s);
        }
    }
    Ok(clean)
}

const MAX_UPLOADS: usize = 5000;

/// Every file under an upload folder (not hidden ones, not dependency
/// folders), newest first, then by name.
pub fn list_uploads(root: &Path, folder: &str, changes: &HashMap<String, String>) -> Result<Vec<UploadEntry>, String> {
    let base = root.join(safe_relative(folder)?);
    if !base.is_dir() {
        return Err(format!("{folder} is not in this repository any more"));
    }
    let mut paths = Vec::new();
    collect_files(&base, 0, &mut paths);
    let mut out: Vec<UploadEntry> = paths
        .into_iter()
        .map(|(path, meta)| {
            let rel = rel_string(root, &path);
            UploadEntry {
                name: path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                size: meta.len(),
                modified: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0),
                change: changes.get(&rel).cloned().unwrap_or_default(),
                path: rel,
            }
        })
        .collect();
    out.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.path.cmp(&b.path)));
    Ok(out)
}

fn collect_files(dir: &Path, depth: usize, out: &mut Vec<(PathBuf, std::fs::Metadata)>) {
    if depth > 6 || out.len() >= MAX_UPLOADS {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            if !SKIP.contains(&name.as_str()) {
                collect_files(&path, depth + 1, out);
            }
        } else if out.len() < MAX_UPLOADS {
            out.push((path, meta));
        }
    }
}

/// The markdown files under a folder, newest first.
pub fn list_folder(root: &Path, folder: &str, profile: Option<&SiteProfile>, changes: &HashMap<String, String>) -> Result<Vec<FileEntry>, String> {
    let base = root.join(safe_relative(folder)?);
    if !base.is_dir() {
        return Err(format!("{folder} is not in this repository any more"));
    }
    let mut paths = Vec::new();
    collect_markdown(&base, 0, &mut paths);
    let mut out: Vec<FileEntry> = paths
        .into_iter()
        .map(|path| {
            let rel = rel_string(root, &path);
            let text = read_head(&path);
            let front = frontmatter::parse(&text);
            let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let stem = name.rsplit_once('.').map(|(s, _)| s).unwrap_or(&name).to_string();
            let date = front
                .date()
                .or_else(|| frontmatter::ymd_prefix(&stem))
                .map(|(y, m, d)| format!("{y}-{m}-{d}"))
                .unwrap_or_default();
            let title = front
                .get("title")
                .map(str::to_string)
                .or_else(|| first_heading(&text))
                .unwrap_or_else(|| site::strip_date(&stem).trim_matches('-').replace(['-', '_'], " "));
            let modified = std::fs::metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            FileEntry {
                url: profile.and_then(|p| site::url_for(p, &rel, &front)),
                change: changes.get(&rel).cloned().unwrap_or_default(),
                draft: front.is_draft(),
                path: rel,
                name,
                title,
                date,
                modified,
            }
        })
        .collect();
    out.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| b.name.cmp(&a.name)));
    Ok(out)
}

fn collect_markdown(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 6 || out.len() > 20_000 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if path.is_dir() {
            if !name.starts_with('.') && !SKIP.contains(&name.as_str()) {
                collect_markdown(&path, depth + 1, out);
            }
        } else if site::is_markdown(&name) {
            out.push(path);
        }
    }
}

/// The first few kilobytes — enough for any frontmatter worth listing by.
fn read_head(path: &Path) -> String {
    use std::io::Read;
    let mut buf = vec![0u8; 8192];
    let n = std::fs::File::open(path).and_then(|mut f| f.read(&mut buf)).unwrap_or(0);
    buf.truncate(n);
    String::from_utf8_lossy(&buf).to_string()
}

/// The posts in `folders` whose frontmatter or text contains `query`: the
/// words as typed, in any capitals. File names are not looked at here; the
/// interface has them already.
pub fn search(root: &Path, folders: &[String], query: &str) -> Result<Vec<SearchHit>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let find = regex::RegexBuilder::new(&regex::escape(query)).case_insensitive(true).build().map_err(|e| e.to_string())?;
    let mut paths = Vec::new();
    for folder in folders {
        collect_markdown(&root.join(safe_relative(folder)?), 0, &mut paths);
    }
    // One chosen folder can be inside another.
    paths.sort();
    paths.dedup();
    Ok(paths
        .into_iter()
        .filter_map(|path| {
            let bytes = std::fs::read(&path).ok()?;
            let (snippets, lines) = search_text(&find, &String::from_utf8_lossy(&bytes))?;
            Some(SearchHit { path: rel_string(root, &path), snippets, lines })
        })
        .collect())
}

const MAX_SNIPPETS: usize = 2;

/// The matching lines of one post, or `None`. The fences are not content. A
/// match in the `title` field finds the post but is not a snippet: the Files
/// column shows the title already.
fn search_text(find: &regex::Regex, text: &str) -> Option<(Vec<Snippet>, usize)> {
    let front = frontmatter::line_count(text);
    let mut snippets = Vec::new();
    let mut lines = 0;
    let mut titled = false;
    for (i, line) in text.lines().enumerate() {
        if front > 0 && (i == 0 || i + 1 == front) {
            continue;
        }
        let Some(m) = find.find(line) else { continue };
        if i < front && line.split([':', '=']).next().is_some_and(|key| key.trim_end().eq_ignore_ascii_case("title")) {
            titled = true;
            continue;
        }
        lines += 1;
        if snippets.len() < MAX_SNIPPETS {
            // A frontmatter line is little without the name of its field.
            let before = if i < front { 60 } else { 28 };
            snippets.push(Snippet { text: around(line, m.start(), m.end(), before), front: i < front });
        }
    }
    (titled || lines > 0).then_some((snippets, lines))
}

/// A line cut to about `before` characters ahead of a match and a line or two
/// after it. Paragraphs are single lines in markdown, so a whole one can be a
/// page.
fn around(line: &str, start: usize, end: usize, before: usize) -> String {
    const AFTER: usize = 110;
    let head = &line[..start];
    let tail = &line[end..];
    let from = head.char_indices().rev().nth(before).map(|(i, _)| i);
    let to = tail.char_indices().nth(AFTER).map(|(i, _)| i);
    // Cut between words, unless there is only one.
    let head = match from {
        Some(i) => format!("…{}", head[i..].split_once(' ').map_or(&head[i..], |(_, rest)| rest)),
        None => head.trim_start().to_string(),
    };
    let tail = match to {
        Some(i) => format!("{}…", tail[..i].rsplit_once(' ').map_or(&tail[..i], |(rest, _)| rest)),
        None => tail.trim_end().to_string(),
    };
    format!("{head}{}{tail}", &line[start..end])
}

fn first_heading(text: &str) -> Option<String> {
    text.lines().find_map(|l| l.strip_prefix("# ").map(|h| h.trim().to_string())).filter(|h| !h.is_empty())
}

pub fn read(root: &Path, rel: &str) -> Result<String, String> {
    let path = root.join(safe_relative(rel)?);
    let bytes = std::fs::read(&path).map_err(|e| format!("Cannot open {rel}: {e}"))?;
    String::from_utf8(bytes).map_err(|_| format!("{rel} is not UTF-8 text"))
}

pub fn write(root: &Path, rel: &str, content: &str) -> Result<(), String> {
    let rel_path = safe_relative(rel)?;
    if rel_path.as_os_str().is_empty() {
        return Err("No file named".into());
    }
    let path = root.join(&rel_path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_file_name(format!(".{}.gitidor-tmp", path.file_name().unwrap_or_default().to_string_lossy()));
    std::fs::write(&tmp, content).map_err(|e| format!("Cannot save {rel}: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Cannot save {rel}: {e}"))
}

/// A new file in `folder`, refusing to overwrite one that is there.
pub fn create(root: &Path, folder: &str, name: &str, content: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.starts_with('.') {
        return Err(format!("{name} is not a file name"));
    }
    let name = if site::is_markdown(name) { name.to_string() } else { format!("{name}.md") };
    let rel = if folder.trim_matches('/').is_empty() { name } else { format!("{}/{name}", folder.trim_matches('/')) };
    let path = root.join(safe_relative(&rel)?);
    if path.exists() {
        return Err(format!("{rel} already exists"));
    }
    write(root, &rel, content)?;
    Ok(rel)
}

pub fn rename(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let src = root.join(safe_relative(from)?);
    let dst = root.join(safe_relative(to)?);
    if dst.exists() {
        return Err(format!("{to} already exists"));
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("Cannot rename {from}: {e}"))
}

pub fn delete(root: &Path, rel: &str) -> Result<(), String> {
    let rel_path = safe_relative(rel)?;
    let path = root.join(&rel_path);
    if !path.is_file() {
        return Err(format!("{rel} is not a file"));
    }
    std::fs::remove_file(&path).map_err(|e| format!("Cannot delete {rel}: {e}"))
}

/// Save a file's bytes (an image pasted or dropped into the editor, or a file
/// uploaded to an upload folder) into the repository. Answers the repository
/// path it was saved at, with a number added to the name if something is
/// already there: an upload never overwrites a file.
pub fn import_asset(root: &Path, dir: &str, name: &str, bytes: &[u8]) -> Result<String, String> {
    let clean: String = name
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' })
        .collect();
    let clean = clean.trim_matches(['-', '.']).to_string();
    if clean.is_empty() {
        return Err(format!("“{name}” has no usable file name"));
    }
    let dir_rel = safe_relative(dir)?;
    let (stem, ext) = clean.rsplit_once('.').map(|(s, e)| (s.to_string(), format!(".{e}"))).unwrap_or((clean.clone(), String::new()));
    let mut candidate = clean.clone();
    let mut n = 2;
    while root.join(&dir_rel).join(&candidate).exists() {
        candidate = format!("{stem}-{n}{ext}");
        n += 1;
    }
    let rel = rel_string(root, &root.join(&dir_rel).join(&candidate));
    let path = root.join(safe_relative(&rel)?);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("Cannot save {candidate}: {e}"))?;
    Ok(rel)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn repo() -> PathBuf {
        let root = std::env::temp_dir().join(format!("gitidor-files-{}-{}", std::process::id(), crate::store::new_id()));
        fs::create_dir_all(root.join("posts/2020")).unwrap();
        fs::create_dir_all(root.join("node_modules/x")).unwrap();
        fs::write(root.join("posts/2010-03-14--crickets.md"), "---\ntitle: Crickets\ndate: 2010-03-14\n---\nx").unwrap();
        fs::write(root.join("posts/2020/2020-05-01-spring.md"), "# Spring\n").unwrap();
        fs::write(root.join("posts/untitled-note.md"), "no title").unwrap();
        fs::write(root.join("node_modules/x/readme.md"), "x").unwrap();
        root
    }

    #[test]
    fn a_folder_lists_its_posts_newest_first_with_titles() {
        let root = repo();
        let mut changes = HashMap::new();
        changes.insert("posts/2010-03-14--crickets.md".to_string(), "modified".to_string());
        let list = list_folder(&root, "posts", None, &changes).unwrap();
        let titles: Vec<&str> = list.iter().map(|f| f.title.as_str()).collect();
        assert_eq!(titles, vec!["Spring", "Crickets", "untitled note"]);
        assert_eq!(list[0].date, "2020-05-01");
        assert_eq!(list[1].change, "modified");
    }

    #[test]
    fn a_search_reads_frontmatter_and_text_in_any_capitals() {
        let root = repo();
        fs::write(
            root.join("posts/ferry.md"),
            "---\ntitle: Ferry (slow)\nsummary: The FERRY line\n---\nNo boat today.\n\nThe ferry left. A ferry came.\n\nferry three\n\nferry four\n",
        )
        .unwrap();
        let folders = vec!["posts".to_string(), "posts/2020".to_string()];
        let hits = search(&root, &folders, " ferry ").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!((hits[0].path.as_str(), hits[0].lines), ("posts/ferry.md", 4));
        // The title is not repeated as a snippet; the summary says where it is.
        let shown: Vec<(&str, bool)> = hits[0].snippets.iter().map(|s| (s.text.as_str(), s.front)).collect();
        assert_eq!(shown, vec![("summary: The FERRY line", true), ("The ferry left. A ferry came.", false)]);

        // Only the title matches: found, with nothing more to show. The
        // query is the characters typed, not a pattern.
        let slow = search(&root, &folders, "(SLOW)").unwrap();
        assert_eq!((slow.len(), slow[0].snippets.len(), slow[0].lines), (1, 0, 0));
        assert!(search(&root, &folders, "f.rry").unwrap().is_empty());

        // A post in both chosen folders is found once; fences are not text.
        assert_eq!(search(&root, &folders, "spring").unwrap().len(), 1);
        assert!(search(&root, &folders, "---").unwrap().is_empty());
        assert!(search(&root, &folders, "  ").unwrap().is_empty());
        assert!(search(&root, &["../outside".into()], "x").is_err());
    }

    #[test]
    fn a_snippet_is_cut_between_words_around_the_match() {
        let long = format!("{}the harbour at dusk {}", "été ".repeat(40), "öde ".repeat(60));
        let at = long.find("harbour").unwrap();
        let cut = around(&long, at, at + 7, 28);
        assert!(cut.starts_with("…été ") && cut.contains("the harbour at dusk öde") && cut.ends_with("öde…"), "{cut}");
        assert!(cut.chars().count() < 160);
        assert_eq!(around("  a harbour  ", 4, 11, 28), "a harbour");
    }

    #[test]
    fn the_picker_counts_markdown_and_skips_dependencies() {
        let root = repo();
        let dirs = list_dirs(&root);
        let posts = dirs.iter().find(|d| d.path == "posts").unwrap();
        assert_eq!((posts.markdown, posts.markdown_total), (2, 3));
        assert_eq!((posts.files, posts.files_total), (2, 3));
        assert!(!dirs.iter().any(|d| d.path.starts_with("node_modules")));
    }

    #[test]
    fn an_upload_folder_lists_every_file_newest_first() {
        let root = repo();
        fs::create_dir_all(root.join("public/img/2024")).unwrap();
        fs::write(root.join("public/img/b.jpg"), b"bb").unwrap();
        fs::write(root.join("public/img/a.png"), b"a").unwrap();
        fs::write(root.join("public/img/2024/c.pdf"), b"ccc").unwrap();
        fs::write(root.join("public/img/.DS_Store"), b"x").unwrap();
        let mut changes = HashMap::new();
        changes.insert("public/img/b.jpg".to_string(), "added".to_string());
        let list = list_uploads(&root, "public/img", &changes).unwrap();
        let mut paths: Vec<&str> = list.iter().map(|f| f.path.as_str()).collect();
        paths.sort();
        assert_eq!(paths, vec!["public/img/2024/c.pdf", "public/img/a.png", "public/img/b.jpg"]);
        let b = list.iter().find(|f| f.name == "b.jpg").unwrap();
        assert_eq!((b.size, b.change.as_str()), (2, "added"));
        assert!(list.windows(2).all(|w| w[0].modified >= w[1].modified));
        assert!(list_uploads(&root, "../outside", &changes).is_err());

        let dirs = list_dirs(&root);
        let img = dirs.iter().find(|d| d.path == "public/img").unwrap();
        assert_eq!((img.files, img.files_total, img.markdown_total), (2, 3, 0));
    }

    #[test]
    fn folders_are_kept_only_if_they_exist_once() {
        let root = repo();
        let kept = existing_folders(&root, &["posts".into(), "/posts/".into(), "missing".into(), "posts/2020".into()]).unwrap();
        assert_eq!(kept, vec!["posts".to_string(), "posts/2020".to_string()]);
        assert!(existing_folders(&root, &["../x".into()]).is_err());
    }

    #[test]
    fn a_rename_moves_the_file_and_never_replaces_one() {
        let root = repo();
        rename(&root, "posts/untitled-note.md", "posts/2020/note.md").unwrap();
        assert_eq!(read(&root, "posts/2020/note.md").unwrap(), "no title");
        assert!(!root.join("posts/untitled-note.md").exists());
        let taken = rename(&root, "posts/2020/note.md", "posts/2010-03-14--crickets.md").unwrap_err();
        assert_eq!(taken, "posts/2010-03-14--crickets.md already exists");
        assert_eq!(read(&root, "posts/2020/note.md").unwrap(), "no title");
        assert!(rename(&root, "posts/2020/note.md", "../note.md").is_err());
        assert!(rename(&root, "posts/gone.md", "posts/here.md").is_err());
    }

    #[test]
    fn files_are_written_created_and_kept_inside() {
        let root = repo();
        write(&root, "posts/new/one.md", "hello").unwrap();
        assert_eq!(read(&root, "posts/new/one.md").unwrap(), "hello");
        assert!(write(&root, "../escape.md", "x").is_err());
        let rel = create(&root, "posts", "second", "x").unwrap();
        assert_eq!(rel, "posts/second.md");
        assert!(create(&root, "posts", "second.md", "x").is_err());
        let img = import_asset(&root, "public/img", "My Photo.JPG", b"x").unwrap();
        assert_eq!(img, "public/img/My-Photo.JPG");
        let again = import_asset(&root, "public/img", "My Photo.JPG", b"y").unwrap();
        assert_eq!(again, "public/img/My-Photo-2.JPG");
    }
}
