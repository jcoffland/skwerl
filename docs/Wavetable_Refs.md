# Wavetables by reference

A Wavetable holds a REFERENCE to a file and nothing else.  Editing one is a
session on that file, like editing a library component, and saving it updates
every component playing it.

THE PLAN, agreed with Joseph 2026-09-27.


## Why

- Opening the panel took the playing table up into the project as `data.frames`,
  held softly until the first edit committed it (see docs/Wavetable_Editor.md,
  "take up").  A 256-frame table is 1.4MB of undo entry, and undo/redo with the
  panel open lost the edit.
- A table edited in a patch lived in that patch alone; a table shared by several
  oscillators could not be edited once for all of them.
- Nothing told a playing component that its file had changed.  `MediaResolve`
  caches decoded tables by uri and never heard of a write, so overwriting a
  `.skwerl-wt` left every oscillator on the old table until a reload -- the
  standalone editor included.


## The shape

- **A Wavetable holds `data.src`**, or nothing for the built-in table.  The
  project and the undo stack never hold frames or samples.  Loading a file is one
  undoable "load wavetable" step, as now.
- **Old projects** holding a table inline (`frames`, or a base64 `table`) keep
  playing it as it is.  To edit one is to Save As: the inline copy is replaced by
  a reference to the new file.
- **Harmonic Distortion is not this.**  Its transfer curves are small and its own,
  and it keeps editing its frame document in the patch.


## The panel

- **Opens read-only**: the table and its frames on show, nothing taken up.  The
  Wave/Frame pair goes; a **pencil** starts editing.
- **Editing is a session on the file** (the standalone `WaveDocEditor`, reused):
  the document is loaded into the session, edited with the session's own undo --
  not the project's -- and heard live on this component as it changes.
- **Leaving** with changes unsaved asks save / discard / cancel.  Discard puts the
  component back on the file as it is.
- **Save** writes the file: over it where it is the user's own, or Save As into
  the user's library for a shipped file, the built-in table or an inline one --
  and then this component points at the new file (one project step).


## Everyone playing it

A write to a wavetable file drops that uri from the resolver's caches (the
decoded pyramid, and what each holder was last sent), and the resolver runs
again: every component playing the file is sent the new table.  The standalone
editor's saves get this too.


## Versions

The wavetable kind keeps versions (`versions: true`): an overwrite is in nobody's
undo stack, so the file before it is kept and put back from History… as a
project or a library is (see docs/Undo_and_Versions.md).


## Order

1. The resolver refreshes on a write; wavetable versions.
2. `WaveDocEditor` can audition into a component and be told which file to open.
3. The panel: read-only view, the pencil, the session, save / save as / discard.
4. The take-up goes: `take`, the soft hold, `data.frames` on a Wavetable.
5. Help, tests, and docs/Wavetable_Editor.md brought up to date.


## Log

**2026-09-27 -- built, steps 1 to 5.**

 - **The resolver refreshes on a write.**  App listens to the registry, and
   `MediaResolve.forgetUri` drops the uri from `decoded` and `loaded` (both keyed
   by what was wanted, the uri plus `#...` for what is rendered from it); where
   anything had it, the resolve runs again.  The wavetable kind has `versions`.
 - **The pencil** replaces Wave/Frame in `FrameEditor`: `editing` held by the
   host and asked for by `update:editing`, or the editor's own view switch where
   the host holds nothing (Harmonic Distortion, the standalone editor).
 - **`WaveDocEditor` is the session.**  Given `bag` and `audition` instead of an
   `item`, it loads what the component plays (its file, an inline table, or the
   built-in one), keeps its own undo, and `hear`s every change on the component:
   one frame as `frameLevelOp`, anything else as the whole table
   (`MediaResolve.docLevels`).  Save goes over the user's own `.skwerl-wt`
   without asking (`registry.write`); anything else is saved As, and `saved`
   says where.  Letting go of the pencil asks save / discard / cancel; a discard
   forgets what the component was sent (`forgetComp`) and resolves it back.
 - **The panel** has no take-up, hold, or frames of its own: outside a session it
   shows the face's table view (`Wavetable3D`, which reads a file) with Open;
   in one it is the session.  Opening a file or a Save As points the component
   at the file (`pointAt`), clearing an inline table -- one project step.
 - The standalone editor's Save now asks for a name on a file that is not the
   user's own document (a shipped one, a `.wav`), where it used to write a copy
   under the same path in the user's library.

 - **Closing the panel mid-session asks** save / discard / cancel where there
   are unsaved changes.  The session sets `panelState.guard` while it is dirty,
   and everything that would take it off screen waits on that:
   - a claim that draws something else -- compared by `slotKey`, the key the
     slot itself remounts by, so a click on what is already on show asks nothing;
   - the close button (`release`), and another tab of a panel stack;
   - the component going: deleted, grouped, ungrouped or renamed, all through
     `panelState.spare` BEFORE a command is sent (Joseph).  Cancel leaves it be;
   - the project replaced -- New, Open, Import, Revert, a version restored --
     all through `App.askSaveProject`, which asks this first; and an editor
     entered (`enterEditor`, `editClassFace`).
   `releaseID` itself never asks: it runs once one of those has answered.

### Open, as of 2026-09-27

- Not checked in a browser.
- docs/Wavetable_Editor.md still describes the take-up in its "take up" and
  "Undo" sections; this doc supersedes both for the Wavetable.
