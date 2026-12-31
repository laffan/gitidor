// Marking what a search found. The search itself is `files::search` in Rust,
// which reads the posts; this finds the same words in what the Files column
// and the editor show, by the same rule: the characters as typed, in any
// capitals.

import { h } from "./dom";

/** A pattern for the characters of `query`, or null when there are none. */
export function matcher(query: string): RegExp | null {
  const q = query.trim();
  return q ? new RegExp(q.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "iu") : null;
}

/** Whether `text` contains `query`. */
export const matches = (text: string, query: string): boolean => matcher(query)?.test(text) ?? false;

/** `text` with each occurrence of `query` in a `<mark>`. */
export function highlight(text: string, query: string): (string | HTMLElement)[] {
  const find = matcher(query);
  if (!find) return [text];
  const out: (string | HTMLElement)[] = [];
  let at = 0;
  for (const m of text.matchAll(new RegExp(find.source, "giu"))) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(h("mark", null, m[0]));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** A file's path inside the folder it is listed under. The folder's own name
 *  is on every file in it, so finding it there would find them all. */
export const within = (folder: string, path: string): string => path.slice(folder.length + 1);
