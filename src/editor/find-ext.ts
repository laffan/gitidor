// Marks what the Files column's search is looking for in the open post.
// CodeMirror's own search (⌘F) marks matches only while its panel is open.

import { Facet, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, MatchDecorator, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { matcher } from "../lib/search";

/** The characters to mark, in any capitals; empty for none. */
export const foundText = Facet.define<string, string>({ combine: (v) => v[0] ?? "" });

const mark = Decoration.mark({ class: "cm-found" });

export function foundMarks(): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet = Decoration.none;
      private marks: MatchDecorator | null = null;
      constructor(view: EditorView) {
        this.look(view);
      }
      update(u: ViewUpdate) {
        if (u.startState.facet(foundText) !== u.state.facet(foundText)) this.look(u.view);
        else if (this.marks) this.decorations = this.marks.updateDeco(u, this.decorations);
      }
      private look(view: EditorView) {
        const find = matcher(view.state.facet(foundText));
        this.marks = find && new MatchDecorator({ regexp: new RegExp(find.source, "giu"), decoration: mark });
        this.decorations = this.marks?.createDeco(view) ?? Decoration.none;
      }
    },
    { decorations: (p) => p.decorations },
  );
}
