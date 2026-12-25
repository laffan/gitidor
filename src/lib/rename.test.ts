// Renaming and moving posts: the path a typed name gives, and what happens
// to the open file and the listings. Runs against the in-memory mock backend.

import { beforeEach, describe, expect, it } from "vitest";
import { api } from "./ipc";
import { folderKey, store } from "./store";
import * as actions from "./actions";
import { isUnder, movedPath, renamedPath } from "./rename";

describe("renamedPath", () => {
  it("keeps the folder, and the extension when none is typed", () => {
    expect(renamedPath("posts/2020/a.md", "b.md")).toBe("posts/2020/b.md");
    expect(renamedPath("posts/a.markdown", " b ")).toBe("posts/b.markdown");
    expect(renamedPath("a.md", "b.mdx")).toBe("b.mdx");
  });

  it("never turns a post into something the Files column does not list", () => {
    expect(renamedPath("posts/a.md", "notes.txt")).toBe("posts/notes.txt.md");
    expect(renamedPath("posts/a.md", "v1.2")).toBe("posts/v1.2.md");
  });

  it("refuses what is not a file name", () => {
    for (const typed of ["", "  ", "sub/b.md", "..\\b.md", "../b.md", ".md", ".."]) expect(renamedPath("posts/a.md", typed)).toBeNull();
  });
});

describe("folders", () => {
  it("moves a file by its name only", () => {
    expect(movedPath("posts/2020/a.md", "drafts")).toBe("drafts/a.md");
    expect(movedPath("a.md", "posts/2021")).toBe("posts/2021/a.md");
  });

  it("knows what a chosen folder lists", () => {
    expect(isUnder(["posts"], "posts")).toBe(true);
    expect(isUnder(["posts"], "posts/2020")).toBe(true);
    expect(isUnder(["posts"], "posts-old")).toBe(false);
  });
});

describe("renameFile", () => {
  const id = "blog01";
  const paths = (folder: string) => (store.files[folderKey(id, folder)] ?? []).map((f) => f.path);
  let n = 0;
  let from = "";

  beforeEach(async () => {
    store.repos = await api.listRepos();
    store.activeRepoId = id;
    store.openFile = null;
    store.siteHit = null;
    from = await api.createFile(id, "posts", `post-${++n}.md`, "one");
    await actions.loadFolders(id);
  });

  it("lists the file under its new name, and git sees both halves", async () => {
    const to = `posts/renamed-${n}.md`;
    await actions.renameFile(id, "posts/2026-09-14--lisboa.md", to);
    expect(paths("posts")).toContain(to);
    expect(paths("posts")).not.toContain("posts/2026-09-14--lisboa.md");
    const kinds = Object.fromEntries(store.status[id]!.changes.map((c) => [c.path, c.kind]));
    expect(kinds[to]).toBe("added");
    expect(kinds["posts/2026-09-14--lisboa.md"]).toBe("deleted");
    await actions.renameFile(id, to, "posts/2026-09-14--lisboa.md");
  });

  it("keeps the open post open, saving first", async () => {
    const to = movedPath(from, "scripts");
    await actions.openFile(id, from);
    const open = store.openFile!;
    actions.editText("one two");
    await actions.renameFile(id, from, to);
    expect(store.openFile).toBe(open);
    expect(open.path).toBe(to);
    expect(await api.readFile(id, to)).toBe("one two");
    expect(JSON.parse(localStorage.getItem("gitidor.last")!).file.path).toBe(to);
  });

  it("saves what is typed during the rename at the new path, not the old", async () => {
    const to = `posts/late-${n}.md`;
    await actions.openFile(id, from);
    const done = actions.renameFile(id, from, to);
    await new Promise((r) => setTimeout(r, 5));
    actions.editText("one, typed meanwhile");
    await Promise.all([actions.flushSave(), done]);
    expect(await api.readFile(id, to)).toBe("one, typed meanwhile");
    await expect(api.readFile(id, from)).rejects.toThrow();
  });

  it("leaves everything as it was when the name is taken", async () => {
    await actions.openFile(id, from);
    await expect(actions.renameFile(id, from, "posts/2026-09-14--lisboa.md")).rejects.toThrow("already exists");
    expect(store.openFile?.path).toBe(from);
    actions.editText("still saves");
    await actions.flushSave();
    expect(await api.readFile(id, from)).toBe("still saves");
  });

  it("follows the post the site browser found", async () => {
    store.siteHit = { repoId: id, path: from };
    await actions.renameFile(id, from, `posts/hit-${n}.md`);
    expect(store.siteHit).toEqual({ repoId: id, path: `posts/hit-${n}.md` });
  });
});
