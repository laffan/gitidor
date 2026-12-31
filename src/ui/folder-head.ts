// A folder's name in the Files column. Every name stays in view: the ones
// above what is showing stack at the top of the column, the ones below it
// stack at the bottom, and only the files scroll (app.css, `.folders`). So a
// name can be pressed while its files are out of view, and then it goes to
// them; otherwise it closes or opens its folder.

import { h, icon } from "../lib/dom";
import { emit, store } from "../lib/store";

/** Files showing by less than this are as good as out of view. */
const SLIVER = 20;

export function folderLabel(key: string, folder: string, title: string, count: string): HTMLElement {
  const label = h(
    "button",
    { class: "label", type: "button", title, onclick: () => press(label, key) },
    h("span", { class: "chev" }, icon("chevron", 13)),
    h("span", { style: "overflow:hidden;text-overflow:ellipsis" }, folder),
    h("span", { class: "count" }, count),
  );
  return label;
}

/** Tell each folder its place in the column, which sets where its name sticks. */
export function stackFolders(sections: HTMLElement[]): HTMLElement[] {
  sections.forEach((el, i) => el.style.setProperty("--i", String(i)));
  return sections;
}

/** The space the stacked names take above (or below) a folder's files. */
export const stackedHeight = (el: HTMLElement, edge: "Top" | "Bottom" = "Top") => parseFloat(getComputedStyle(el)[`scrollMargin${edge}`]) || 0;

function press(label: HTMLElement, key: string) {
  const body = label.closest<HTMLElement>(".column-body");
  // The column is redrawn when a folder opens or closes, so it is found by
  // its place each time.
  const index = [...(body?.querySelectorAll(".folder") ?? [])].indexOf(label.closest(".folder")!);
  const list = () => body?.querySelectorAll<HTMLElement>(".folder > .file-list")[index];
  const box = list();
  if (!body || !box) return;

  // A search opens every folder, so none is closed while one is on.
  if (store.collapsed.has(key) && !store.filter) {
    store.collapsed.delete(key);
    emit("files");
    const opened = list();
    if (opened && !inView(body, opened)) body.scrollTop = startOf(body, opened);
    return;
  }
  const start = startOf(body, box);
  if (!inView(body, box)) {
    // At once: a redraw (a save moves the change dots) would stop a smooth
    // scroll part-way.
    body.scrollTop = start;
    return;
  }
  if (store.filter) return;
  store.collapsed.add(key);
  emit("files");
  // Closed from part-way down its files: carry on from the next folder's
  // first file, not from however far down this one was.
  if (body.scrollTop > start) body.scrollTop = start;
}

/** The scroll position that puts a folder's first file under its name. */
const startOf = (body: HTMLElement, list: HTMLElement) => body.scrollTop + list.getBoundingClientRect().top - body.getBoundingClientRect().top - stackedHeight(list);

/** Whether any of a folder's files show between the stacks of names. */
function inView(body: HTMLElement, list: HTMLElement): boolean {
  const view = body.getBoundingClientRect();
  const files = list.getBoundingClientRect();
  const sliver = Math.min(SLIVER, files.height / 2);
  return files.bottom > view.top + stackedHeight(list) + sliver && files.top < view.bottom - stackedHeight(list, "Bottom") - sliver;
}
