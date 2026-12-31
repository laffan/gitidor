// Searching the Files column, and a commit whose push fails. Runs against the
// in-memory mock backend; the search itself is tested in `files.rs`.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./ipc";
import { store } from "./store";
import * as actions from "./actions";
import { highlight, matches, within } from "./search";
import { parseFrontmatter } from "./frontmatter";
import { frontCard, readable } from "../ui/file-peek";

const html = (nodes: (Node | string)[]) => {
  const box = document.createElement("div");
  box.append(...nodes);
  return box.innerHTML;
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("highlight", () => {
  it("marks every occurrence, in any capitals, and keeps the text", () => {
    expect(html(highlight("The ferry, a FERRY", "ferry"))).toBe("The <mark>ferry</mark>, a <mark>FERRY</mark>");
    expect(html(highlight("Été, ÉTÉ", "été"))).toBe("<mark>Été</mark>, <mark>ÉTÉ</mark>");
    expect(html(highlight("nothing here", "ferry"))).toBe("nothing here");
    expect(html(highlight("a", " "))).toBe("a");
  });

  it("takes the query as characters, not a pattern", () => {
    expect(html(highlight("1.5 (a+b) [x] 125", "1.5"))).toBe("<mark>1.5</mark> (a+b) [x] 125");
    for (const q of ["(a+b)", "[x]", "\\", "/", "-", "{", "^$|?*"]) expect(matches(`x ${q} y`, q)).toBe(true);
  });

  it("marks text, never markup", () => {
    expect(html(highlight("<b>ferry</b>", "b"))).toBe("&lt;<mark>b</mark>&gt;ferry&lt;/<mark>b</mark>&gt;");
  });
});

describe("actions.search", () => {
  const id = "blog01";
  const found = () => [...store.hits.keys()];

  beforeEach(async () => {
    store.repos = await api.listRepos();
    store.activeRepoId = id;
    await actions.loadFolders(id);
  });
  afterEach(async () => {
    actions.search("");
    await pause(40);
  });

  it("finds posts by frontmatter and by text, and clears", async () => {
    actions.search("  TRAPANI ");
    expect(store.filter).toBe(""); // Not until the results are in.
    await vi.waitFor(() => expect(store.filter).toBe("TRAPANI"));
    expect(found()).toEqual(["posts/2026-11-02--marettimo.md"]);
    expect(store.hits.get(found()[0])!.snippets[0]).toMatchObject({ front: false });
    actions.search("end of the ferry");
    await vi.waitFor(() => expect(store.filter).toBe("end of the ferry"));
    expect(store.hits.get("posts/2026-11-02--marettimo.md")!.snippets[0]).toMatchObject({ front: true });
    actions.search("");
    await vi.waitFor(() => expect(store.filter).toBe(""));
    expect(found()).toEqual([]);
  });

  it("drops results that come back after a later search began", async () => {
    const real = api.searchPosts;
    const slow = vi.spyOn(api, "searchPosts").mockImplementation(async (repo, folders, q) => {
      if (q === "ferry") await pause(300);
      return real(repo, folders, q);
    });
    actions.search("ferry");
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(1));
    actions.search("lisbon");
    await vi.waitFor(() => expect(store.filter).toBe("lisbon"));
    await pause(320);
    expect(store.filter).toBe("lisbon");
    slow.mockRestore();
  });

  it("looks again when a folder is listed again", async () => {
    actions.search("zanzibar");
    await vi.waitFor(() => expect(store.filter).toBe("zanzibar"));
    expect(found()).toEqual([]);
    const path = await api.createFile(id, "posts", "far.md", "To Zanzibar.");
    await actions.loadFolder(id, "posts");
    await vi.waitFor(() => expect(found()).toEqual([path]));
    await api.deleteFile(id, path);
  });

  it("matches a path from inside its folder", () => {
    expect(within("posts", "posts/2020/a.md")).toBe("2020/a.md");
  });
});

describe("commit and push", () => {
  it("says so when the commit worked and the push did not", async () => {
    store.repos = await api.listRepos();
    await api.writeFile("blog01", "posts/pushed.md", "x");
    const push = vi.spyOn(api, "push").mockRejectedValueOnce(new Error("main has new commits on GitHub."));
    expect(await actions.commit("blog01", ["posts/pushed.md"], "Add", true)).toBe(true);
    expect(document.querySelector(".toast.error:last-child")?.textContent).toBe("Committed here, but not pushed. main has new commits on GitHub.");
    expect(store.status.blog01!.ahead).toBe(1);
    expect(await actions.push("blog01")).toBe(true);
    push.mockRestore();
  });
});

describe("readable", () => {
  const image = (src: string) => (src.startsWith("/") ? `ok:${src}` : null);

  it("keeps a post's shape and finds its pictures", () => {
    expect(html(readable("<h2 id='a'>A</h2><p>one <a href='/x'><em>two</em></a></p><div><img src='/a.jpg' alt='b'></div>", image))).toBe(
      '<h2>A</h2><p>one <em>two</em></p><img src="ok:/a.jpg" alt="">',
    );
    expect(html(readable("<p>a ferry</p>", image, "ferry"))).toBe("<p>a <mark>ferry</mark></p>");
  });

  it("carries over nothing that could run", () => {
    const hostile = `<p onclick="x()">a<script>x()</script><img src="x" onerror="x()"><img src="/a.jpg" onerror="x()"></p><iframe srcdoc="<script>x()</script>"></iframe><svg onload="x()"><text>s</text></svg><style>p{}</style><a href="javascript:x()">b</a>`;
    expect(html(readable(hostile, image))).toBe('<p>a<img src="ok:/a.jpg" alt=""></p>b');
  });
});

describe("a preview's frontmatter", () => {
  const card = (text: string, heading: string, query = "") => frontCard(parseFrontmatter(text), heading, query);
  const rows = (text: string, heading: string) => {
    const [keys, values] = ["dt", "dd"].map((tag) => [...(card(text, heading)?.querySelectorAll(tag) ?? [])].map((el) => el.textContent));
    return keys.map((key, i) => `${key} = ${values[i]}`);
  };

  it("lists the fields in their order, without the title above them", () => {
    const yaml = "---\ntitle: Lisboa\ndate: 2026-09-14\ntags:\n  - travel\n  - trams\nsummary: >\n  Two\n  lines\nessay: true\nimage:\n---\nx";
    expect(rows(yaml, "Lisboa")).toEqual(["date = 2026-09-14", "tags = travel, trams", "summary = Two lines", "essay = true", "image = —"]);
    expect(rows(yaml, "lisboa.md")[0]).toBe("title = Lisboa");
    expect(rows("+++\ntitle = 'Compost'\ndate = 2026-10-01\nat = 2024-02-29T10:00:00Z\n[params]\nx = 1\ny = ['a', 'b']\n+++\n", "Compost")).toEqual([
      "date = 2026-10-01",
      "at = 2024-02-29T10:00:00.000Z",
      "params = x: 1, y: a, b",
    ]);
    expect(rows("---\nauthors:\n  - name: A\n    url: /a\n  - name: B\n---\n", "")).toEqual(["authors = name: A, url: /a; name: B"]);
  });

  it("shows nothing when there is nothing to add, and what is written when it does not parse", () => {
    expect(card("No fields.", "x")).toBeNull();
    expect(card("---\n---\nx", "x")).toBeNull();
    expect(card("---\ntitle: x\n---\n", "x")).toBeNull();
    expect(card('---\ntitle: "open\ntags: [a\n---\n', "x")?.querySelector("pre")?.textContent).toBe('title: "open\ntags: [a');
  });

  it("marks what a search found, and takes markup in a value as text", () => {
    expect(card("---\ntags: [Travel]\n---\n", "x", "travel")?.querySelector("dd")?.innerHTML).toBe("<mark>Travel</mark>");
    expect(card("---\nnote: <img src=x onerror=y()>\n---\n", "x")?.querySelector("img")).toBeNull();
  });
});
