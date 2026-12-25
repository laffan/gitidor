// The Rename and Move sheets, from a post's menu in the Files column. Rename
// changes the file's name and leaves it where it is; Move puts it in another
// of the repository's folders under the same name. Neither writes over a
// file that is already there: the backend refuses, and the sheet stays open
// with the reason.

import { h, icon } from "../lib/dom";
import { api } from "../lib/ipc";
import * as actions from "../lib/actions";
import { isUnder, movedPath, renamedPath } from "../lib/rename";
import type { DirInfo, FileEntry, RepoRecord } from "../lib/types";
import { openModal, type Modal } from "./modal";
import { toast } from "./toast";

/** Do the sheet's work and close it, or say in the sheet why it could not be done. */
async function finish(m: Modal, error: HTMLElement, work: () => Promise<void>) {
  m.setBusy(true);
  try {
    await work();
    m.close();
  } catch (e) {
    m.setBusy(false);
    show(error, (e as Error).message);
  }
}

function show(error: HTMLElement, message: string) {
  error.textContent = message;
  error.hidden = !message;
}

export function openRename(repo: RepoRecord, f: FileEntry) {
  const m = openModal({ title: "Rename", width: 440 });
  const error = h("div", { class: "notice error", hidden: true });
  const input = h("input", { class: "input", value: f.name, "aria-label": "File name", autocapitalize: "off", autocorrect: "off", spellcheck: "false" });
  let busy = false;
  const submit = async () => {
    if (busy) return;
    const to = renamedPath(f.path, input.value);
    if (!to) return show(error, "Type a file name, without a slash and not starting with a dot.");
    if (to === f.path) return m.close();
    busy = true;
    await finish(m, error, () => actions.renameFile(repo.id, f.path, to));
    busy = false;
  };
  input.addEventListener("input", () => show(error, ""));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void submit();
  });
  m.body.append(
    h(
      "div",
      { class: "field" },
      h("label", null, "File name"),
      input,
      h("div", { class: "hint" }, `This changes the file's name, not the title written in the post.${f.url ? " Its address on the site may change with the name." : ""}`),
    ),
    error,
  );
  m.foot.append(h("button", { class: "btn quiet", type: "button", onclick: () => m.close() }, "Cancel"), h("button", { class: "btn primary", type: "button", onclick: () => void submit() }, "Rename"));
  requestAnimationFrame(() => {
    input.focus();
    // The name without its extension, which is the part to change.
    const dot = f.name.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : f.name.length);
  });
}

export async function openMove(repo: RepoRecord, f: FileEntry) {
  const here = f.path.slice(0, -f.name.length - 1);
  const m = openModal({ title: `Move ${f.name}`, width: 520 });
  const error = h("div", { class: "notice error", style: "margin-top:10px", hidden: true });
  const filter = h("input", { class: "input search", placeholder: "Filter folders", "aria-label": "Filter folders", style: "margin-bottom:8px" });
  const list = h("div", { class: "dir-tree", role: "radiogroup", "aria-label": "Folder to move to" }, h("div", { class: "empty" }, h("span", { class: "spinner" })));
  const hint = h("div", { class: "hint" });
  const moveBtn = h("button", { class: "btn primary", type: "button", disabled: true }, "Move");
  m.body.append(h("div", { class: "field", style: "margin-bottom:0" }, filter, list, hint), error);
  m.foot.append(h("button", { class: "btn quiet", type: "button", onclick: () => m.close() }, "Cancel"), moveBtn);

  let dirs: DirInfo[] = [];
  let chosen = "";
  const listed = (dir: string) => isUnder(repo.folders, dir);

  const sync = () => {
    moveBtn.disabled = !chosen;
    hint.textContent = [
      chosen && !listed(chosen) ? `${chosen} is not in the Files column, so the post will not be listed there until you add that folder.` : "",
      f.url ? "Its address on the site may change with the folder." : "",
      "Images and links the post writes relative to its own folder will not follow it.",
    ]
      .filter(Boolean)
      .join(" ");
  };

  const draw = () => {
    const q = filter.value.trim().toLowerCase();
    // The folders in the Files column first: usually where a post is going.
    const rows = dirs
      .filter((d) => !q || d.path.toLowerCase().includes(q))
      .sort((a, b) => Number(listed(b.path)) - Number(listed(a.path)) || a.path.localeCompare(b.path))
      .slice(0, 400);
    list.replaceChildren(
      ...rows.map((d) => {
        const current = d.path === here;
        const radio = h("input", { type: "radio", name: "move-to", checked: d.path === chosen, disabled: current });
        radio.addEventListener("change", () => {
          chosen = d.path;
          show(error, "");
          sync();
        });
        return h(
          "label",
          { class: `dir-row ${current ? "added" : ""}`, title: d.path },
          radio,
          icon("folder", 15),
          h("span", { class: "name" }, d.path),
          h("span", { class: "n" }, current ? "it is here now" : listed(d.path) ? "in Files" : ""),
        );
      }),
    );
    if (!rows.length) list.append(h("div", { class: "empty" }, q ? "No matches." : "This repository has no folders."));
  };

  filter.addEventListener("input", draw);
  moveBtn.addEventListener("click", () => {
    const to = chosen;
    void finish(m, error, async () => {
      await actions.renameFile(repo.id, f.path, movedPath(f.path, to));
      toast(`Moved ${f.name} to ${to}.`);
    });
  });
  sync();

  try {
    dirs = await api.listDirs(repo.id);
  } catch (e) {
    list.replaceChildren(h("div", { class: "notice error" }, (e as Error).message));
    return;
  }
  draw();
}
