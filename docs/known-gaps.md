# Known gaps

What is not done, not verified, or done in a simpler way than it could be.
Most important first.

## Not verified

1. **Apple platform testing.** Xcode built and signed the release IPA, and
   deployment over Wi-Fi was verified on a physical iPad. App behavior on
   iPad, the macOS desktop build, and installation on iPhone still need testing.
2. **The `gitidor://` scheme on WKWebView.** Works in WebKitGTK (inline
   images, draft and live preview, link-back were all exercised in the running
   app there); the host-based addresses (`local.<id>`, `live.<id>`) and loads
   from a sandboxed frame have not been seen in WKWebView.
3. **HTTPS through libgit2 on Apple platforms.** Tested on Linux (OpenSSL);
   Apple targets use Secure Transport through libgit2-sys, as in idlewild.
4. **The AI calls.** Request shapes follow the providers' current
   documentation (Anthropic Messages with `output_config.format` and
   `fallbacks: "default"`; OpenAI Responses with `text.format`), and the
   parsing of their answers is unit-tested, but no request was sent from here
   — there was no key to send one with.
5. **The overlay title bar.** `titleBarStyle: "Overlay"` leaves room for the
   traffic lights by padding when the platform is macOS; the exact spacing has
   not been seen on a Mac.

6. **The site browser** (the globe in the Files column). It is the live
   preview's frame and proxy, opened at the site's base path, and was run in
   Chromium against the mock with stand-in pages that report their path as
   the proxy's script does; not in the Tauri app, so not through the proxy
   in WebKitGTK or WKWebView.
7. **Clicking text in the live preview** and the live note's page text. The
   script is the same one that runs in the draft preview, exercised in
   Chromium; in a live page it has run only against a stand-in page there,
   not through the proxy in WebKitGTK or WKWebView.

## Not done

- **Change tooltips on touch.** The word-level changes appear when a pointer
  rests on a file's dot; a finger cannot hover, so on an iPad without a
  trackpad they are only in the Commit sheet.
- **⌘-hover previews need a keyboard and a pointer.** On an iPad that is a
  keyboard with a trackpad or mouse; on an iPhone there is no preview.
- **Search is for the characters typed**, together and in order. There is no
  way to ask for two words apart, and accents have to match.
- **Rolled-back commits** stay in the repository's reflog, but nothing in the
  app reads it; a rollback cannot be undone from here.
- **Upload thumbnails are the files themselves**, loaded lazily through
  `gitidor://local`; nothing is scaled down. A folder of large photographs
  shows its first 300 and decodes them at full size as they scroll into view.
- **Uploads cross IPC as base64**, one file at a time, so a large video is
  held in memory twice on its way to disk. Files over 100 MB are refused
  (GitHub's limit).
- **Video and sound in the viewer through `gitidor://`.** The range
  responses are unit-tested and the viewer played sound in Chromium (from a
  data URL in the mock); playing a video from the clone has not been seen in
  WebKitGTK or WKWebView. Formats are WebKit's: WebM and Ogg may not play on
  every Apple version, and then the viewer says so.
- **Dropping files from Finder** onto an upload folder (or into the editor) is
  verified only in Chromium. Tauri's own drag-and-drop handler is on by
  default and may take file drops before the page sees them; the + button
  does not depend on it.

- **Keychain.** Secrets are in a 0600 file in the app's data directory, as in
  idlewild-editor. Keychain (macOS) and the iOS keychain are the better home.
- **OAuth sign-in.** GitHub sign-in is a pasted fine-grained token. The device
  flow would be friendlier on an iPhone but needs a registered OAuth app.
- **Merge conflicts.** A pull whose merge conflicts is refused with the files
  named; there is no conflict editor. Resolve on GitHub or elsewhere.
- **Shallow or partial clones.** Clones are full (libgit2 cannot push from a
  shallow clone). A repository with a very large history takes a while to add.
- **Git LFS.** Not supported; LFS-tracked images arrive as pointer files.
- **iPad status bar.** idlewild and hush hide it with a small Swift plugin
  (`tauri-plugin-ipad-chrome`); not ported.
- **Renames are a deletion and a new file.** Git status here does not pair
  them, so a renamed or moved post counts as two changes, and Discard changes
  on it deletes the new file. The version in the last commit comes back by
  discarding the old path's deletion in the Commit sheet.
- **Renaming to the same name in other capitals** is refused as already
  existing where the disk ignores case, as macOS does by default.
- **Move offers only folders that exist**, and Rename and Move are only in
  posts' menus, not uploads'. Links to a renamed post are not rewritten.
- **Shortcut customisation.** hush lets every shortcut be rebound; here they
  are fixed to hush's defaults, listed in Settings → Shortcuts.
- **Focus and typewriter modes** from hush/iA Writer are not ported.
- **Live preview fidelity.** The proxy serves pages with their own scripts,
  but with an opaque origin: anything that needs cookies or `localStorage`
  will not work in the preview. Static blogs are unaffected.
- **The console is not kept.** It starts empty at each launch; Copy is the way
  to keep a session's log.
- **Windows and Android.** Not targets; the live preview's addressing would
  need a different scheme form there.
