// Holding ⌘ (Ctrl on other keyboards) over a file in the Files column shows
// the file beside it: a post's frontmatter and the start of it as a reader
// would see it, or an upload's picture. Moving to the next file moves the preview along, so a
// folder can be skimmed without opening anything.

import MarkdownIt from "markdown-it";
import { h, isMac, peekKey } from "../lib/dom";
import { api } from "../lib/ipc";
import { fieldText, parseFrontmatter, type Frontmatter } from "../lib/frontmatter";
import { highlight } from "../lib/search";
import { activeRepo, folderKey, knownFile, store } from "../lib/store";
import type { RepoRecord } from "../lib/types";
import { assetUrl } from "./asset-url";
import { closeChangeTip, placeBeside } from "./diff-view";
import { modalIsOpen } from "./modal";
import { uploadCard } from "./upload-peek";

const md = new MarkdownIt({ html: true, typographer: true });

/** More of a post than fits in the preview, however short its paragraphs. */
const EXCERPT = 4000;

/** What a preview is made of. Anything else gives its text, or nothing. */
const KEEP = new Set("p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code em i strong b s del mark sup sub hr br table thead tbody tr th td figure figcaption".split(" "));
const DROP = new Set("script style template noscript iframe object embed svg math video audio canvas form head title".split(" "));

/**
 * A post's HTML rebuilt from the tags above, with no attributes but an
 * image's address. Unlike the preview pane this is drawn in the app's own
 * page, not a sandboxed frame, so nothing a post contains may run.
 */
export function readable(html: string, image: (src: string) => string | null, query = ""): (Node | string)[] {
  const copy = (node: Node): (Node | string)[] => {
    if (node.nodeType === Node.TEXT_NODE) return highlight(node.textContent ?? "", query);
    if (node.nodeType !== Node.ELEMENT_NODE) return [];
    const el = node as Element;
    const tag = el.localName;
    if (DROP.has(tag)) return [];
    if (tag === "img") {
      const url = image(el.getAttribute("src") ?? "");
      return url ? [h("img", { src: url, alt: "", draggable: false })] : [];
    }
    const inside = [...el.childNodes].flatMap(copy);
    return KEEP.has(tag) ? [h(tag as keyof HTMLElementTagNameMap, null, inside)] : inside;
  };
  return [...new DOMParser().parseFromString(html, "text/html").body.childNodes].flatMap(copy);
}

/** A post's fields in their own order, but for the title when `heading` is
 *  already it. Frontmatter that does not parse is shown as it is written. */
export function frontCard(front: Frontmatter | null, heading: string, query = ""): HTMLElement | null {
  if (!front) return null;
  const fields = Object.entries(front.data)
    .map(([key, value]) => [key, fieldText(value)])
    .filter(([key, value]) => !(key === "title" && value === heading));
  if (fields.length) {
    const rows = fields.map(([key, value]) => [h("dt", null, highlight(key, query)), h("dd", null, value ? highlight(value, query) : "—")]);
    return h("div", { class: "peek-front" }, h("dl", null, rows));
  }
  return front.error && front.raw.trim() ? h("div", { class: "peek-front" }, h("pre", null, highlight(front.raw.trim(), query))) : null;
}

async function postCard(repo: RepoRecord, path: string): Promise<HTMLElement> {
  const open = store.openFile;
  const text = open?.repoId === repo.id && open.path === path ? open.text : await api.readFile(repo.id, path);
  const entry = knownFile(repo.id, path);
  const front = parseFrontmatter(text);
  const body = (front ? text.slice(front.end) : text).trim();
  const start = body.length > EXCERPT ? body.slice(0, Math.max(body.lastIndexOf("\n", EXCERPT), EXCERPT / 2)) : body;
  const words = (body.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
  const title = entry?.title ?? path.split("/").pop() ?? path;
  const fields = frontCard(front, title, store.filter);
  // A date among the fields is not said twice; one from the file's name is.
  const date = front?.raw.includes(entry?.date ?? "") ? "" : entry?.date;
  const facts = [date, `${words.toLocaleString()} word${words === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
  const content = readable(md.render(start), (src) => assetUrl(repo, path, src), store.filter);
  return h(
    "div",
    { class: "peek-post" },
    h("div", { class: "peek-name" }, highlight(title, store.filter)),
    h("div", { class: "peek-sub" }, facts),
    fields,
    h("div", { class: "peek-body" }, content.length ? content : h("p", { class: "peek-sub" }, "Nothing written yet.")),
  );
}

/** The preview for a file listed in the Files column. */
async function cardFor(repo: RepoRecord, path: string): Promise<HTMLElement | null> {
  for (const folder of repo.uploadFolders ?? []) {
    const entry = store.uploads[folderKey(repo.id, folder)]?.find((f) => f.path === path);
    if (entry) return uploadCard(repo, folder, entry);
  }
  return postCard(repo, path).catch((e) => h("div", { class: "peek-sub" }, (e as Error).message));
}

export function filePeeks(column: HTMLElement) {
  let held = false;
  let [x, y] = [-1, -1];
  let box: HTMLElement | null = null;
  /** The file showing or about to, and a count that dates each request. */
  let current = "";
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The browser's own tooltip (the path) would come up over this one. */
  let untitled: { row: HTMLElement; title: string } | null = null;

  function retitle() {
    if (untitled) untitled.row.title = untitled.title;
    untitled = null;
  }

  function close() {
    retitle();
    box?.remove();
    box = null;
  }

  /** Show the file under the pointer while the key is down, or nothing. */
  function look() {
    const under = held && !modalIsOpen() ? document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-path]") : null;
    const row = under && column.contains(under) ? under : null;
    const path = row?.dataset.path ?? "";
    if (path === current) return;
    current = path;
    asked++;
    clearTimeout(timer);
    if (!row) return close();
    // A pause before the first, so that ⌘S with the pointer over a file does
    // not flash one; hardly any between files.
    timer = setTimeout(() => void show(row, path, asked), box ? 30 : 180);
  }

  async function show(row: HTMLElement, path: string, request: number) {
    const repo = activeRepo();
    const anchor = row.getBoundingClientRect();
    const card = repo && (await cardFor(repo, path));
    if (!card || request !== asked) return;
    closeChangeTip();
    retitle();
    untitled = { row, title: row.title };
    row.removeAttribute("title");
    if (!box) box = document.body.appendChild(h("div", { class: "file-peek", role: "tooltip" }));
    const mine = box;
    mine.replaceChildren(card);
    const place = () => {
      placeBeside(mine, anchor);
      for (const part of card.querySelectorAll(".peek-front > *, .peek-body")) part.classList.toggle("cut", part.scrollHeight > part.clientHeight + 1);
    };
    place();
    card.querySelectorAll("img").forEach((img) => {
      img.addEventListener("load", place);
      img.addEventListener("error", () => img.remove());
    });
  }

  function release() {
    held = false;
    look();
  }

  const isKey = (e: KeyboardEvent) => e.key === (isMac ? "Meta" : "Control");
  window.addEventListener(
    "keydown",
    (e) => {
      // Another key while it is down is a shortcut, not a look at a file.
      if (!isKey(e)) return held && release();
      held = true;
      look();
    },
    true,
  );
  window.addEventListener("keyup", (e) => isKey(e) && release(), true);
  window.addEventListener("blur", release);
  window.addEventListener("pointerdown", release, true);
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch") return;
      [x, y] = [e.clientX, e.clientY];
      // The pointer knows about the key even when another frame has focus.
      held = peekKey(e);
      if (held || current) look();
    },
    true,
  );
  column.addEventListener("pointerleave", () => {
    [x, y] = [-1, -1];
    if (current) look();
  });
  column.addEventListener("scroll", () => held && look(), true);
}
