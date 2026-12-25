// What a typed name makes of a post's path. Renaming keeps a post in its
// folder and keeps it markdown, so it cannot drop out of the Files column by
// a slip of the keyboard; moving to another folder is its own thing.

const MARKDOWN = /\.(md|markdown|mdx)$/i;

/**
 * The path `typed` gives the post at `path`, in the folder it is in now. A
 * name without a markdown extension gets the one the post has. Null when it
 * is not a file name: empty, hidden, or with a slash in it.
 */
export function renamedPath(path: string, typed: string): string | null {
  const name = typed.trim();
  if (!name || name.startsWith(".") || /[/\\]/.test(name)) return null;
  const ext = MARKDOWN.exec(path)?.[0] ?? "";
  return path.slice(0, path.lastIndexOf("/") + 1) + (MARKDOWN.test(name) ? name : name + ext);
}

/** The path the post at `path` has in `folder`. */
export function movedPath(path: string, folder: string): string {
  return `${folder}/${path.slice(path.lastIndexOf("/") + 1)}`;
}

/** Whether something in `dir` is listed under one of `folders`. */
export function isUnder(folders: string[], dir: string): boolean {
  return folders.some((f) => dir === f || dir.startsWith(`${f}/`));
}
