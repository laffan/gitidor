import { describe, expect, it } from "vitest";
import { imageReference, liveUrl, localUrl, normalizePath, publicAddress, resolveAsset, splitPublicUrl } from "./site";
import { body, findFrontmatter, frontmatterIssues, newPostName, newPostText, parseFrontmatter, slugify, templatePosts } from "./frontmatter";
import type { SiteProfile } from "./types";

// The asset maps detected from the blog this app was written for.
const blog: SiteProfile = {
  generator: "eleventy",
  source: "heuristic",
  routes: [{ folder: "posts", pattern: "/blog/{fileSlug}/" }],
  assets: [
    { urlPrefix: "/public/", repoPath: "public/" },
    { urlPrefix: "/images/blog/", repoPath: "public/blog-images/" },
    { urlPrefix: "/images/essays/", repoPath: "public/essay-thumbnails/" },
    { urlPrefix: "/", repoPath: "" },
  ],
  stylesheets: [],
  suggestedFolders: ["posts"],
  publicUrlHint: "",
  notes: "",
};
const repo = { publicUrl: "https://blog.natelaffan.com/", site: blog };

describe("resolveAsset", () => {
  it("maps a site URL to the folder it is copied from", () => {
    expect(resolveAsset(repo, "posts/2010-03-14--crickets.md", "/images/blog/10.03.13.crickets1.jpg")).toEqual({
      kind: "local",
      path: "public/blog-images/10.03.13.crickets1.jpg",
    });
  });

  it("treats the site's own absolute URLs as root-relative", () => {
    expect(resolveAsset(repo, "posts/a.md", "https://blog.natelaffan.com/images/essays/x.png")).toEqual({
      kind: "local",
      path: "public/essay-thumbnails/x.png",
    });
    expect(resolveAsset(repo, "posts/a.md", "https://example.com/x.png")).toEqual({ kind: "remote", url: "https://example.com/x.png" });
  });

  it("resolves relative paths against the post, and refuses to climb out", () => {
    expect(resolveAsset(repo, "content/posts/trip/index.md", "photo one.jpg")).toEqual({ kind: "local", path: "content/posts/trip/photo one.jpg" });
    expect(resolveAsset(repo, "content/posts/trip/index.md", "../shared/a%20b.png")).toEqual({ kind: "local", path: "content/posts/shared/a b.png" });
    expect(resolveAsset(repo, "a.md", "../../etc/passwd")).toEqual({ kind: "none" });
  });

  it("strips a project site's base path", () => {
    const project = { publicUrl: "https://laffan.github.io/notes/", site: { ...blog, assets: [{ urlPrefix: "/", repoPath: "static/" }] } };
    expect(resolveAsset(project, "content/a.md", "/notes/img/a.png")).toEqual({ kind: "local", path: "static/img/a.png" });
  });
});

describe("URLs", () => {
  it("splits public URLs", () => {
    expect(splitPublicUrl("https://laffan.github.io/notes/")).toEqual({ origin: "https://laffan.github.io", base: "/notes" });
    expect(splitPublicUrl("nope")).toBeNull();
  });

  it("builds scheme addresses with the repository in the host", () => {
    expect(localUrl("abc123", "public/blog images/a.jpg")).toBe("gitidor://local.abc123/public/blog%20images/a.jpg");
    expect(liveUrl("abc123", "/blog/-crickets/")).toBe("gitidor://live.abc123/blog/-crickets/");
    expect(liveUrl("abc123", "/")).toBe("gitidor://live.abc123/");
    expect(publicAddress(repo, "/blog/-crickets/")).toBe("https://blog.natelaffan.com/blog/-crickets/");
  });

  it("normalises paths", () => {
    expect(normalizePath("a/./b/../c")).toBe("a/c");
    expect(normalizePath("../a")).toBeNull();
  });

  it("refers to a saved image the way the site serves it", () => {
    expect(imageReference(blog, "posts/a.md", "public/blog-images/new.jpg")).toBe("/images/blog/new.jpg");
    expect(imageReference(null, "content/posts/trip/index.md", "content/posts/trip/a.jpg")).toBe("a.jpg");
    expect(imageReference(null, "content/posts/a.md", "static/img/a.jpg")).toBe("../../static/img/a.jpg");
  });
});

describe("frontmatter", () => {
  const yaml = "---\ntitle: Crickets\ndate: 2010-03-14\nsummary: The Low Anthem\ntags: [music]\nimagePost: true\n---\nBody text\n";
  const toml = "+++\ntitle = 'Leap'\ndate = 2024-02-29\ndraft = true\n+++\n\nHello";

  it("finds and parses both formats", () => {
    const y = parseFrontmatter(yaml)!;
    expect(y.format).toBe("yaml");
    expect(y.data.title).toBe("Crickets");
    expect(body(yaml)).toBe("Body text\n");
    const t = parseFrontmatter(toml)!;
    expect(t.format).toBe("toml");
    expect(t.data.title).toBe("Leap");
    expect(t.data.draft).toBe(true);
    expect(body(toml)).toBe("\nHello");
  });

  it("ignores text that only looks like it", () => {
    expect(findFrontmatter("--- not a fence\n")).toBeNull();
    expect(findFrontmatter("---\ntitle: never closed\n")).toBeNull();
    expect(parseFrontmatter("# Heading")).toBeNull();
  });

  it("reports invalid YAML instead of throwing", () => {
    const bad = parseFrontmatter("---\ntitle: [unclosed\n---\n")!;
    expect(bad.error).toBeTruthy();
  });

  it("names a new post in the folder's convention", () => {
    expect(newPostName(["2010-03-14--crickets.md", "2011-01-25--linen.md"], "Ode to Obsession", "2026-11-22")).toBe("2026-11-22--ode-to-obsession.md");
    expect(newPostName(["2024-02-29-leap.markdown", "2024-03-01-x.markdown"], "New", "2026-11-22")).toBe("2026-11-22-new.markdown");
    expect(newPostName(["about.md", "now.md"], "Café Notes", "2026-11-22")).toBe("cafe-notes.md");
    expect(slugify("  Hello, World!  ")).toBe("hello-world");
  });
});

describe("a new post's frontmatter", () => {
  const now = new Date(2026, 10, 22, 14, 5, 9);
  const post = (fm: string) => `---\n${fm}\n---\nBody\n`;
  const made = (samples: string[], title = "Thrum") => newPostText(samples, title, now);

  it("has the fields the folder's posts have, not only the newest one's", () => {
    // As in blog.natelaffan.com: the newest post has no tag, and essays are rare.
    const plain = (n: number) => post(`title: Post ${n}\ndate: 2022-08-${10 + n}\nsummary: Words ${n}`);
    const tagged = (n: number) => post(`title: Post ${n}\ndate: 2019-02-${10 + n}\ntag:\n  - Travel Log\nsummary: Words ${n}`);
    const essay = post('title : "Essay"\ndate : 2019-10-19\ntag : ["Meta"]\nsummary: "Thinking"\nessay: true\nessayPosition: 1\nthumbnail: "a.jpg"');
    const samples = [plain(1), tagged(2), essay, plain(3), plain(4), tagged(5), plain(6), plain(7), tagged(8)];
    expect(made(samples)).toBe('---\ntitle: Thrum\ndate: 2026-11-22\ntag:\nsummary: \n---\n\n');
  });

  it("does not take after a bare post made before it", () => {
    const full = post("title: A\ndate: 2026-01-01\nsummary: One\ntags: [music]");
    expect(made([post("title: Bare\ndate: 2026-11-21"), full, full])).toBe('---\ntitle: Thrum\ndate: 2026-11-22\nsummary: \ntags:\n---\n\n');
  });

  it("adds no title or date to posts that have neither", () => {
    // As in dripdrip.natelaffan.com, where a photo's number is its file name.
    const photo = (n: number, hover = "") =>
      post(`filename: IMG_${n}.jpg\ncaptured: "2026-10-1${n}--12:28"\nhoverCaption: ${hover}\nlocation: Santa Cruz, CA ${n}\ntags:\n  - Bird\n  - No ${n}`);
    const photos = [photo(9), photo(8), photo(7), photo(6), photo(5, "Never not quite"), photo(4, "Sense until."), photo(3), photo(2)];
    const blank = '---\nfilename: \ncaptured: ""\nhoverCaption: \nlocation: \ntags:\n---\n\n';
    expect(made(photos, "0036")).toBe(blank);
    // Nor when posts made before this was so are the newest there.
    const wrong = post('title: "0036"\ndate: 2026-12-26\nfilename: ""\ncaptured: ""\nlocation: ""\ntags: []');
    expect(made([wrong, wrong, ...photos], "0037")).toBe(blank);
  });

  it("puts the title in a heading where the posts do", () => {
    const headed = "---\nmood: calm\n---\n\n# Crickets\n\nBody\n";
    expect(made([headed, headed.replace("calm", "loud")])).toBe("---\nmood: \n---\n\n# Thrum\n\n");
  });

  it("keeps what nearly every post says, and leaves out flags only some have", () => {
    const a = post("layout: post\ntitle: A\ndate: 2026-01-01\ntags: [posts]\ndraft: false\nweight: 1\nfeatured: true");
    const b = post("layout: post\ntitle: B\ndate: 2026-01-02\ntags: [posts]\ndraft: false\nweight: 2");
    expect(made([a, b, b])).toBe("---\nlayout: post\ntitle: Thrum\ndate: 2026-11-22\ntags: [posts]\ndraft: false\nweight: \n---\n\n");
    expect(made([post("title: A\ntags: []"), post("title: B\ntags: []")])).toBe("---\ntitle: Thrum\ntags: []\n---\n\n");
    // One post alone says nothing about what is shared, except the layout.
    expect(made([a])).toBe("---\nlayout: post\ntitle: Thrum\ndate: 2026-11-22\ntags:\nweight: \n---\n\n");
  });

  it("leaves no field without a value where the site checks types", () => {
    const a = post("title: A\ndate: 2026-01-01\ntags: [x]\norder: 1\nseo:\n  image: a.jpg\n  priority: 2");
    expect(newPostText([a], "Thrum", now, true)).toBe('---\ntitle: Thrum\ndate: 2026-11-22\ntags: []\nseo:\n  image: ""\n---\n\n');
  });

  it("quotes as the posts do, and when it has to", () => {
    const quoted = post("title: 'A'\ndate: \"2026-01-01\"\nsummary: 'x'");
    expect(made([quoted])).toBe("---\ntitle: 'Thrum'\ndate: \"2026-11-22\"\nsummary: ''\n---\n\n");
    const t = made([post("title: A\ndate: 2026-01-01")], "Fragments: Joe's");
    expect(parseFrontmatter(t)!.data.title).toBe("Fragments: Joe's");
    expect(frontmatterIssues(t)).toEqual([]);
  });

  it("writes the date the way the posts do", () => {
    const dateLine = (sample: string) => made([post(sample)]).split("\n").find((l) => /date/i.test(l));
    expect(dateLine("title: A\npubDate: 2026-01-01")).toBe("pubDate: 2026-11-22");
    expect(dateLine("title: A\ndate: 2024-02-29T00:00:00Z")).toBe("date: 2026-11-22T00:00:00Z");
    const zoned = /^date: (\S+) (\S+) -0500$/.exec(dateLine("title: A\ndate: 2024-02-29 10:30:00 -0500")!)!;
    expect(new Date(`${zoned[1]}T${zoned[2]}-05:00`).getTime()).toBe(now.getTime());
    expect(dateLine("title: A\ndate: 2024-02-29T10:30")).toBe("date: 2026-11-22T14:05");
    // Posts dated only by their file names stay that way.
    expect(made([post("title: A\nlayout: post")])).toBe("---\ntitle: Thrum\nlayout: post\n---\n\n");
    expect(made([post("title: A\npublished: true"), post("title: B\npublished: true")])).toContain("published: true");
  });

  it("keeps nested fields, blank", () => {
    expect(made([post("title: A\ndate: 2026-01-01\ncover:\n  image: a.jpg\n  alt: A cat\n  credits: [me]")])).toBe(
      '---\ntitle: Thrum\ndate: 2026-11-22\ncover:\n  image: \n  alt: \n  credits:\n---\n\n',
    );
  });

  it("writes TOML where the posts do", () => {
    const one = "+++\ntitle = 'Leap'\ndate = 2024-02-29\ntags = ['a']\nweight = 3\n[cover]\nimage = 'a.jpg'\n+++\n\nHello";
    expect(made([one])).toBe("+++\ntitle = 'Thrum'\ndate = 2026-11-22\ntags = []\n\n[cover]\nimage = ''\n+++\n\n");
    expect(made([one], "Joe's")).toContain('title = "Joe\'s"');
    expect(made(['+++\ntitle = "A"\ndate = 2024-02-29T10:30:00Z\n+++\n'])).toMatch(/^\+\+\+\ntitle = "Thrum"\ndate = 2026-11-2\dT\d\d:05:09Z\n/);
    // One YAML post among them does not change the format.
    expect(made([post("title: A"), one, one])).toMatch(/^\+\+\+\n/);
  });

  it("has a title and date when there is nothing to go by", () => {
    for (const samples of [[], ["No frontmatter"], ["---\ntitle: [unclosed\n---\n"]]) expect(made(samples)).toBe("---\ntitle: Thrum\ndate: 2026-11-22\n---\n\n");
  });

  it("goes by the posts in the folder, or in folders of their own", () => {
    const f = (path: string) => ({ path, name: path.split("/").pop()! });
    const names = (paths: string[]) => templatePosts(paths.map(f), "posts").map((p) => p.path);
    expect(names(["posts/a.md", "posts/old/b.md", "posts/README.md"])).toEqual(["posts/a.md"]);
    expect(names(["posts/trip/index.md", "posts/_index.md"])).toEqual(["posts/trip/index.md"]);
    expect(names(Array.from({ length: 50 }, (_, i) => `posts/${i}.md`))).toHaveLength(30);
  });
});

describe("frontmatter validation", () => {
  const lines = (fm: string) => frontmatterIssues(`---\n${fm}---\nbody\n`).map((i) => i.line);

  it("passes valid frontmatter", () => {
    expect(lines("title: Crickets\ndate: 2010-03-14\ntags:\n  - music\nsummary: \"A: quoted colon\"\n")).toEqual([]);
    expect(frontmatterIssues("no frontmatter")).toEqual([]);
  });

  it("marks the line that breaks, in file line numbers", () => {
    // Line 1 is the opening fence, so the frontmatter's second line is line 3.
    expect(lines("title: Crickets\ndate 2010-03-14\nsummary: ok\n")).toEqual([3]);
    expect(lines("title: a\ntitle: b\n")).toEqual([3]);
    expect(lines("title: a\n\tdate: b\n")).toEqual([3]);
    expect(lines("title: x\ntags: [a, b\nsummary: y\n")).toEqual([3]);
  });

  it("places range errors on the suspicious line", () => {
    // The parser reports this on `title:`; the over-indented line is the problem.
    expect(lines("title: Crickets\n tags:\n- a\n")).toEqual([3]);
    // An unclosed quote is reported at the end; the quote opened on line 2.
    expect(lines('title: "unclosed\ndate: 2010\n')).toEqual([2]);
  });

  it("explains an unquoted colon in a value", () => {
    const [issue] = frontmatterIssues("---\nsummary: The Low Anthem: on to something\n---\n");
    expect(issue.line).toBe(2);
    expect(issue.message).toMatch(/quotes/);
  });

  it("validates TOML too", () => {
    const issues = frontmatterIssues("+++\ntitle = 'a'\ndate 2010\n+++\n");
    expect(issues.map((i) => i.line)).toEqual([3]);
    expect(frontmatterIssues("+++\ntitle = 'a'\n+++\n")).toEqual([]);
  });
});
