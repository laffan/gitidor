// Frontmatter in either of the two forms static sites use: YAML between `---`
// fences (Jekyll, Eleventy, Astro, most Hugo sites) or TOML between `+++`
// (Hugo's other convention). Parsed for display and for new-post templates;
// the editor never rewrites a file's frontmatter on its own.

import { Document, isMap as isYamlMap, isScalar, isSeq, parse as parseYaml, parseDocument, Scalar, type YAMLMap } from "yaml";
import { parse as parseToml, stringify as stringifyToml, TomlDate } from "smol-toml";

export type FrontFormat = "yaml" | "toml";

export interface Frontmatter {
  format: FrontFormat;
  /** The text between the fences. */
  raw: string;
  /** Offset of the first character after the closing fence's line. */
  end: number;
  data: Record<string, unknown>;
  error: string | null;
}

/** Where the frontmatter block is, if the text opens with one. */
export function findFrontmatter(text: string): { format: FrontFormat; rawStart: number; rawEnd: number; end: number } | null {
  const bom = text.startsWith("﻿") ? 1 : 0;
  const first = text.slice(bom, bom + 4);
  const format: FrontFormat | null = /^---\r?\n/.test(text.slice(bom, bom + 5)) || first === "---\n" ? "yaml" : /^\+\+\+\r?\n/.test(text.slice(bom, bom + 5)) ? "toml" : null;
  if (!format) return null;
  const fence = format === "yaml" ? "---" : "+++";
  const rawStart = text.indexOf("\n", bom) + 1;
  let pos = rawStart;
  while (pos <= text.length) {
    const next = text.indexOf("\n", pos);
    const lineEnd = next < 0 ? text.length : next;
    const line = text.slice(pos, lineEnd).replace(/\r$/, "");
    if (line === fence || (format === "yaml" && line === "...")) {
      return { format, rawStart, rawEnd: pos, end: next < 0 ? text.length : next + 1 };
    }
    if (next < 0) break;
    pos = next + 1;
  }
  return null;
}

export function parseFrontmatter(text: string): Frontmatter | null {
  const found = findFrontmatter(text);
  if (!found) return null;
  const raw = text.slice(found.rawStart, found.rawEnd);
  let data: Record<string, unknown> = {};
  let error: string | null = null;
  try {
    const parsed = found.format === "yaml" ? parseYaml(raw) : parseToml(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch (e) {
    error = (e as Error).message;
  }
  return { format: found.format, raw, end: found.end, data, error };
}

/** A field's value on one line, for reading: a list with commas, a table as
 *  its own `key: value` pairs, nothing for a field left blank. */
export function fieldText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString(); // smol-toml's, which gives it as written.
  if (Array.isArray(value)) return value.map(fieldText).join(value.some((v) => v && typeof v === "object") ? "; " : ", ");
  if (typeof value === "object") return Object.entries(value).map(([key, v]) => `${key}: ${fieldText(v)}`).join(", ");
  return String(value).trim();
}

export interface FrontmatterIssue {
  /** 1-based line number in the whole file. */
  line: number;
  message: string;
}

/** Plain-language versions of the YAML parser's error codes. */
const YAML_MESSAGES: Record<string, string> = {
  MULTILINE_IMPLICIT_KEY: "Expected “key: value” — is a colon missing?",
  DUPLICATE_KEY: "This key is already used above.",
  TAB_AS_INDENT: "Tabs can't indent YAML; use spaces.",
  MISSING_CHAR: "A quote or bracket is opened here and not closed.",
  BAD_INDENT: "The indentation doesn't fit here.",
  BAD_DQ_ESCAPE: "Invalid escape inside double quotes.",
  UNEXPECTED_TOKEN: "Unexpected character.",
};

/**
 * Lines worth suspecting, for placing an error the parser reports across a
 * range. These never mark anything by themselves — YAML allows more than a
 * line-by-line look can judge — they only say which line in a reported
 * range is most likely the one to fix.
 */
function suspiciousLines(lines: string[]): Set<number> {
  const out = new Set<number>();
  let opener = false; // the previous content line opened a block (`key:` or `- `)
  let prevIndent = 0;
  lines.forEach((line, i) => {
    if (!line.trim() || line.trimStart().startsWith("#")) return;
    const indent = line.length - line.trimStart().length;
    const body = line.trim();
    if (/^\t/.test(line)) out.add(i);
    else if (indent > prevIndent && !opener) out.add(i);
    else if (indent === 0 && !/^-(\s|$)/.test(body) && !/^[^:#]+:(\s|$)/.test(body) && !/^["'][^"']*["']\s*:(\s|$)/.test(body)) out.add(i);
    const unbalanced = (q: string) => (body.split(q).length - 1 - (body.match(new RegExp(`\\\\${q}`, "g"))?.length ?? 0)) % 2 === 1;
    if (unbalanced('"') || (/:\s+'/.test(body) && unbalanced("'"))) out.add(i);
    if ((body.match(/\[/g)?.length ?? 0) > (body.match(/\]/g)?.length ?? 0)) out.add(i);
    if (/^[^:"']+:\s+[^"'\s][^#]*:\s/.test(body)) out.add(i);
    opener = /:\s*([|>][-+]?)?$/.test(body) || /^-(\s|$)/.test(body);
    prevIndent = indent;
  });
  return out;
}

/**
 * Where a file's frontmatter does not parse, line by line. YAML reports every
 * error it finds; TOML (smol-toml) stops at the first.
 */
export function frontmatterIssues(text: string): FrontmatterIssue[] {
  const found = findFrontmatter(text);
  if (!found) return [];
  const raw = text.slice(found.rawStart, found.rawEnd);
  const firstLine = text.slice(0, found.rawStart).split("\n").length; // 1-based line of raw's first line
  const lines = raw.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const lastContent = Math.max(0, lines.length - 1);
  const lineOf = (offset: number) => Math.min(raw.slice(0, Math.max(0, offset)).split("\n").length - 1, lastContent);
  const issues = new Map<number, string>();

  if (found.format === "toml") {
    try {
      parseToml(raw);
    } catch (e) {
      const err = e as { line?: number; message?: string };
      const line = Math.min(Math.max(1, err.line ?? 1), lines.length || 1) - 1;
      issues.set(line, (err.message ?? "Invalid TOML").split("\n")[0].replace(/^Invalid TOML document:\s*/, ""));
    }
  } else {
    const doc = parseDocument(raw, { prettyErrors: false, uniqueKeys: true });
    const suspects = suspiciousLines(lines);
    for (const err of doc.errors) {
      const from = lineOf(err.pos[0]);
      const to = lineOf(Math.max(err.pos[0], err.pos[1] - 1));
      let line = from;
      const inRange = [...suspects].filter((l) => l >= from && l <= to).sort((a, b) => a - b);
      if (inRange.length) line = inRange[0];
      // Reported on a line that looks fine, just before one that doesn't:
      // how an over-indented line shows up (the error lands on its parent).
      else if (suspects.has(from + 1)) line = from + 1;
      else if (err.code === "MISSING_CHAR" || err.code === "BAD_INDENT") {
        const before = [...suspects].filter((l) => l <= from).sort((a, b) => b - a);
        if (before.length) line = before[0];
      }
      const plain =
        err.code === "BLOCK_AS_IMPLICIT_KEY"
          ? /^[^:]+:\s+[^"'].*:\s/.test(lines[line]?.trim() ?? "")
            ? "A value containing “: ” has to be in quotes."
            : "The indentation doesn't match the line above."
          : (YAML_MESSAGES[err.code] ?? err.message);
      if (!issues.has(line)) issues.set(line, plain);
    }
  }
  return [...issues.entries()].sort((a, b) => a[0] - b[0]).map(([line, message]) => ({ line: firstLine + line, message }));
}

/** The text after the frontmatter. */
export function body(text: string): string {
  const found = findFrontmatter(text);
  return found ? text.slice(found.end) : text;
}

export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

// ── new posts ───────────────────────────────────────────────────────────────

type Fields = Record<string, unknown>;

/** How many of a folder's newest posts a new one is modelled on. */
const TEMPLATE_POSTS = 30;

/** Fields that say when a post was published, so a new one gets today. */
const DATE_KEY = /^(date|pub_?date|publish_?date|date_?published|published(_?(at|on|date))?|(date_?)?created(_?(at|on))?)$/i;

/**
 * The posts to model a new one on, given a folder's listing (newest first):
 * those directly in it, or, where every post has a folder of its own, those.
 * A section's index page or a README beside the posts is not a post.
 */
export function templatePosts<T extends { path: string; name: string }>(files: T[], folder: string): T[] {
  const isDirect = (f: T) => f.path === `${folder}/${f.name}`;
  const posts = files.filter((f) => !(isDirect(f) && /^(_?index|readme)\.[^.]+$/i.test(f.name)));
  const direct = posts.filter(isDirect);
  return (direct.length ? direct : posts).slice(0, TEMPLATE_POSTS);
}

const isFields = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date);

/** The value that comes up most, and how often; the newest of equals. */
function mostCommon<T>(values: T[]): { value: T; count: number } | null {
  const seen = new Map<string, { value: T; count: number }>();
  for (const value of values) {
    const key = JSON.stringify(value) ?? "";
    const entry = seen.get(key);
    if (entry) entry.count++;
    else seen.set(key, { value, count: 1 });
  }
  let best: { value: T; count: number } | null = null;
  for (const entry of seen.values()) if (!best || entry.count > best.count) best = entry;
  return best;
}

/**
 * The fields worth giving a new post, blank, in the order the posts have
 * them: those at least a quarter of the posts have.
 */
function blankFields(posts: Fields[], typed: boolean): Fields {
  const common = new Set(posts.flatMap((p) => Object.keys(p)).filter((key) => key && posts.filter((p) => key in p).length * 4 >= posts.length));
  // The fullest post sets the order; a field it lacks goes after whatever it
  // follows in a post that has it.
  const order: string[] = [];
  const rows = posts.map((p) => Object.keys(p).filter((k) => common.has(k))).sort((a, b) => b.length - a.length);
  for (const row of rows) {
    row.forEach((key, i) => {
      if (!order.includes(key)) order.splice(i ? order.indexOf(row[i - 1]) + 1 : 0, 0, key);
    });
  }
  const out: Fields = {};
  for (const key of order) {
    const value = blankValue(key, posts.filter((p) => key in p).map((p) => p[key]), posts.length, typed);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * What a field starts as in a new post: the value nearly every post gives it
 * (`layout: post`, `author: …`), else an empty one of the same kind. Null is
 * a field with nothing after it; undefined leaves the field out.
 */
function blankValue(key: string, values: unknown[], posts: number, typed: boolean): unknown {
  const usual = mostCommon(values)!;
  const nearlyAll = (n: number) => posts > 1 && n >= posts * 0.9;
  // An empty layout breaks the page, so that one is never left blank.
  if (nearlyAll(usual.count) || key === "layout") return usual.value;
  const like = values.find((v) => v !== null && v !== undefined);
  // A flag only some posts have means something by being there; one they all
  // have is part of the format, and starts as it usually is.
  if (typeof like === "boolean") return nearlyAll(values.length) ? usual.value : undefined;
  // Not `[]` if it can be helped: templates that ask `{% if tag %}` take an
  // empty list for a tag, and can fail to build the site over it.
  if (Array.isArray(like)) return typed ? [] : null;
  if (isFields(like)) {
    const inner = blankFields(values.filter(isFields), typed);
    return Object.keys(inner).length ? inner : undefined;
  }
  // An empty string is no date, to a site that checks.
  if (typeof like === "string" && !(typed && /^\d{4}-\d{2}-\d{2}([Tt ]|$)/.test(like))) return "";
  return null;
}

/**
 * Now, written the way an existing post writes its date: the day alone, or
 * with the time, in the same zone. A time of midnight is a day written long,
 * and stays midnight.
 */
function stampLike(like: string | Date | undefined, now: Date): string | Date {
  const text = like instanceof Date ? like.toISOString() : (like ?? "").trim();
  const m = /^\d{4}-\d{2}-\d{2}([Tt]| +)(\d{2}:\d{2})(:\d{2})?(\.\d+)?( *)([Zz]|[+-]\d{2}:?\d{2})?$/.exec(text);
  let stamp = todayIso(now);
  if (m) {
    const [, gap, time, seconds, fraction, zoneGap, zone] = m;
    if (time === "00:00" && !/[1-9]/.test(`${seconds ?? ""}${fraction ?? ""}`)) stamp += text.slice(10);
    else {
      const minutes = !zone
        ? -now.getTimezoneOffset()
        : /z/i.test(zone)
          ? 0
          : (zone[0] === "-" ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
      const clock = new Date(now.getTime() + minutes * 60000).toISOString();
      stamp = `${clock.slice(0, 10)}${gap}${clock.slice(11, 16)}${seconds ? clock.slice(16, 19) : ""}${fraction ? fraction.replace(/\d/g, "0") : ""}${zoneGap}${zone ?? ""}`;
    }
  }
  return like instanceof Date ? new TomlDate(stamp) : stamp;
}

/**
 * A new post's text, with frontmatter in the format of the folder's existing
 * posts (`samples`, newest first): YAML or TOML, the fields they commonly
 * have in the order they have them, quoted as they do it. A title and a date
 * are filled in if the posts have them, a value nearly all of them share is
 * kept, and the rest are blank. One post is not enough to go by when there
 * are more: the newest may lack fields the others have, or have some they do
 * not, and each new post made from it would be the same.
 *
 * `typed` is for a site that checks each field's type (Astro's collections),
 * where a field with nothing after it is an error. TOML cannot write one.
 */
export function newPostText(samples: string[], title: string, now = new Date(), typed = false): string {
  const all = samples.map((text) => ({ text, fm: parseFrontmatter(text) })).flatMap(({ text, fm }) => (fm ? [{ ...fm, text }] : []));
  const format = mostCommon(all.map((f) => f.format))?.value ?? "yaml";
  const posts = all.filter((f) => f.format === format && !f.error && Object.keys(f.data).length);
  const valued = typed || format === "toml";
  let fields = blankFields(posts.map((p) => p.data), valued);
  if (!Object.keys(fields).length) fields = { title, date: null };

  let opening = "";
  const titleKey = Object.keys(fields).find((k) => k.toLowerCase() === "title");
  if (titleKey) fields[titleKey] = title;
  // Posts without a title field may have it as a heading; otherwise the file
  // name is all the title they have.
  else if (posts.filter((p) => /^\s*# /.test(p.text.slice(p.end))).length * 2 > posts.length) opening = `# ${title}\n\n`;
  for (const key of Object.keys(fields)) {
    // `published: true` is a flag, not a date.
    if (!DATE_KEY.test(key) || typeof fields[key] === "boolean") continue;
    fields[key] = stampLike(posts.map((p) => p.data[key]).find((v) => typeof v === "string" || v instanceof Date) as string | Date | undefined, now);
  }
  if (valued) fields = withoutNulls(fields);
  return format === "toml" ? `+++\n${tomlLike(fields, posts)}\n+++\n\n${opening}` : `---\n${yamlLike(fields, posts, typed)}\n---\n\n${opening}`;
}

function withoutNulls(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null).map(([k, v]) => [k, isFields(v) ? withoutNulls(v) : v]));
}

/**
 * Fields as YAML, each in the style of the newest post that has a value for
 * it: quoted or not, a list on one line or one item a line. Where values are
 * not quoted a blank one is nothing at all, ready to be typed after the colon.
 */
function yamlLike(fields: Fields, posts: Frontmatter[], typed: boolean): string {
  // Written as they are: the library quotes a string that looks like a date,
  // and an empty one, where people do not.
  const verbatim: string[] = [];
  const asIs = (text: string) => new Scalar(`__verbatim${verbatim.push(text) - 1}__`);
  const style = (map: YAMLMap, likes: YAMLMap[]) => {
    for (const pair of map.items) {
      const found = likes.map((m) => m.get((pair.key as Scalar).value, true) as unknown);
      const says = (n: unknown) => (isSeq(n) || isYamlMap(n) ? n.items.length > 0 : isScalar(n) && n.value !== null && n.value !== "");
      const like = found.find(says) ?? found.find((n) => isSeq(n) || isYamlMap(n) || (isScalar(n) && n.value !== null));
      const value = pair.value;
      if (isYamlMap(value)) style(value, found.filter((n) => isYamlMap(n)));
      else if (isSeq(value)) value.flow = !isSeq(like) || !!like.flow;
      else if (isScalar(value) && value.value === null && !isSeq(like)) pair.value = asIs("");
      else if (isScalar(value) && typeof value.value === "string") {
        if (isScalar(like) && (like.type === "QUOTE_DOUBLE" || like.type === "QUOTE_SINGLE")) value.type = like.type;
        else if (value.value === "" ? !typed : /^\d{4}-\d{2}-\d{2}/.test(value.value)) pair.value = asIs(value.value);
      }
    }
  };
  const doc = new Document(fields);
  style(doc.contents as unknown as YAMLMap, posts.map((p) => parseDocument(p.raw).contents).filter((c) => isYamlMap(c)));
  return doc
    .toString({ lineWidth: 0, nullStr: "", flowCollectionPadding: false })
    .replace(/: +$/gm, ":")
    .replace(/\n+$/, "")
    .replace(/__verbatim(\d+)__/g, (_, n) => verbatim[Number(n)]);
}

/** Fields as TOML, with single quotes where the posts use them. */
function tomlLike(fields: Fields, posts: Frontmatter[]): string {
  const singleQuoted = (key: string) => posts.map((p) => new RegExp(`^${key}\\s*=\\s*(.)`, "m").exec(p.raw)?.[1]).find(Boolean) === "'";
  return stringifyToml(fields)
    .trim()
    .replace(/^([\w-]+) = "([^"\\']*)"$/gm, (line, key: string, value: string) => (singleQuoted(key) ? `${key} = '${value}'` : line))
    .replace(/^([\w-]+ = \d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})\.000/gm, "$1");
}

/**
 * A file name in the folder's own convention: if most names start with a
 * date (`2010-03-14--crickets.md`, `2024-02-29-leap.md`), so does this one,
 * with the same separator; the extension is whichever the folder uses most.
 */
export function newPostName(existing: string[], title: string, date: string): string {
  const slug = slugify(title) || "untitled";
  const exts = new Map<string, number>();
  const seps = new Map<string, number>();
  let dated = 0;
  for (const name of existing) {
    const ext = /\.(md|markdown|mdx)$/i.exec(name)?.[1]?.toLowerCase();
    if (ext) exts.set(ext, (exts.get(ext) ?? 0) + 1);
    const m = /^\d{4}-\d{2}-\d{2}(-+)/.exec(name);
    if (m) {
      dated++;
      seps.set(m[1], (seps.get(m[1]) ?? 0) + 1);
    }
  }
  const top = (m: Map<string, number>, fallback: string) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
  const ext = top(exts, "md");
  const useDate = existing.length > 0 ? dated / existing.length > 0.5 : false;
  return useDate ? `${date}${top(seps, "-")}${slug}.${ext}` : `${slug}.${ext}`;
}
