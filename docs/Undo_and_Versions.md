# Undo and Versions

One history per document, undone from wherever you are; saved versions behind
one file; nothing of either in the file you save.

THE PLAN.  Agreed with Joseph 2026-09-24.  Four parts, built in order, each
usable on its own.  All four built 2026-09-24 -- see the Log at the end.


## Why

**Seven stacks, three rules.**  What one Ctrl-Z reaches depends on where the
focus is and what is open:

| history                    | lives in                          | on exit                        |
| -------------------------- | --------------------------------- | ------------------------------ |
| project                    | `App._graph` (`CompGraphHistory`) | --                             |
| compound internals         | `cfg.data.history`, per compound  | kept, nothing reaches the grid |
| panel editors (docEditor)  | `config.data.history`, transient  | ONE bundled project `edit`     |
| library entry being edited | `App._libGraph` + entry's history | nothing steps `_libGraph`      |
| class face draft           | `App.classFace.undo`              | save or discard                |
| `.skwerl-wt` editor        | `WaveDocEditor.undos`             | save or discard                |
| media file editor          | `WaveDoc`/`PagedDoc` (`EditStack`) | save or discard               |

The last three edit something that is not the project and are right as they
are.  The first four all edit the project, and disagree:

- A panel editor's changes reach the grid as one step, a compound's never do.
- A gesture that changes the document AND the grid has to pick a stack.  The
  Lanes duplicate grows its box and pushes neighbours, so it went to the
  project's, where Lanes' own Ctrl-Z cannot reach it.
- Inside a compound the menu's Undo shows the project's state while stepping the
  compound's.
- The 600-entry cut drops 100 without looking at block markers, so it can cut a
  block in half.
- Publishing strips the top-level history of an entry, not the nested ones.  A
  drag copy carries every history with it.

**Size.**  bass-grinder.skwerl is 1.54MB, and 1.47MB of it (95%) is the
project's undo history: 534 entries, almost all `edit`s carrying before and
after copies.  Every compound and every panel-edited component carries one
more.

**No way back.**  Save overwrites the record in place (`UserMedia.put`), so the
undo history is the only way back to an earlier version.  That is also why it is
kept so long.


## Part 1 -- saved versions

**One file.**  The library and media browser show one entry.  A version is a
hidden record next to it: `<dir>/.<name>~<stamp>`, same kind.  A dotted
basename is already left out of every listing (`UserMedia.scan`, which is what
hides `.session` and `.part-*`), so nothing new is needed to hide them.

**When.**  Save, before it overwrites, keeps what it is about to overwrite as a
version stamped with that record's `mtime`.  So the list reads as "what was
saved, and when".  Publishing a library (`Libraries.store`) does the same for
the library file.  The autosave (`.session`) is not versioned.

**Thinning**, run after each save:

- everything from the last hour
- one per hour for the last day
- one per day for the last month
- one per month after that

**History menu.**  A **History…** item on a file's row in the tree's context
menu (`LibraryTree.menu`).  It opens a dialog listing the versions by date and
size.  **Open** opens the chosen version in the file's editor as unsaved work
on the file, and writes nothing (`App.fileHistory`, Joseph, 2026-09-27).  A
project replaces the one loaded, and only then is the loaded one asked about.
A wavetable opens in the wavetable editor.  Saving it over the file is an
ordinary save, so the current file becomes a version and nothing is destroyed.
The version is read before anything is asked: a Save of the project open keeps
a version, and the thinning after it could take the one picked.  A whole
library has no editor, so it has no History; each component in it does.

**Carried along.**  A rename, move or delete (`MediaRegistry.move`, `remove`)
takes a file's versions with it, a folder's by being under it.  A workspace
export carries them as a group of their own, "Saved versions".  A replacing
import clears them with the files they belong to (`UserMedia.clear`).

The storage half is `MediaRegistry.versions`, `keep` and `versionURI`, the
thinning is `engine/versions.js`, and `test/versions.js` covers both.

**Cost.**  A version is a whole copy, including any recorded parts zipped into
the project.  Part 2 is what makes that cheap.

**Not covered:** files exported to disk.  They are left out unless asked for.

**Since 2026-11-05** a version is an entry in its file's own record, not a
hidden record of its own, and keeping one copies nothing (see Storage.md, The
user source).  It is still read at the dotted path, so what is above holds.


## Part 2 -- no undo in the saved file

A saved file holds the document and nothing else.  Nothing puts undo into a
config any more (part 3), and what an old file carries is dropped as it is
loaded: `upgrade.js` deletes `project.history` and every `config.data.history`
(`dropHistory`), which is also what takes it out of a library entry.

The **session slot** keeps the history, beside the project and not inside it
(`writeProject` stores `undo: this._hist`, `restoreProject` loads it after the
project).  So a browser reload still has undo, and opening a file starts with
none.

The history is capped **by size** (4MB, `History.BUDGET`), not by count.  An
entry ranges from one knob move to a whole lane list, so a count is no budget.
Whole entries are dropped from the old end.


## Part 3 -- one history per document

One history for the project (and one for a library entry while it is being
edited, dropped on close).  It replaces the project stack, the compound stacks
and the panel-editor session stacks.  The class face, `.skwerl-wt` and media
file editors keep their own, since they edit other documents.

### An entry

```
{desc, time,
 tags:  ['c5:lanes/3', 'c5#layout', 'c9#layout'],   // what it touched
 visit: 17,                                          // the editor visit it was made in
 undo:  [...cmds], redo: [...cmds],                  // root-relative ids
 done:  true}
```

One gesture is one entry.  A block is collected into a single entry rather than
stored as begin/end markers, so no cut can split one.

**Tags are derived from the commands, never written by hand:**

- An `edit` on component `c5` whose patch paths share `lanes/3` is tagged
  `c5:lanes/3`.
- A `set-value` is tagged `c5:<port>`.
- Adding or deleting a component, or a wire, is tagged by the graph that holds
  it.
- Moving or resizing a component is tagged `c5#layout`, so a grid move is not
  part of the component's document.

Two tags **overlap** when one is a path prefix of the other.

The graph mirror (`CompGraphHistory`) still works out each inverse, since it
holds the old state, and hands it to its `sink` -- the document's history --
with the tags and what the command did.

**One mirror, not one per compound.**  Undoing a compound's visit from the grid
above it means applying commands inside the compound from the root, so the
root mirror does: `_graphOf(id)` finds the graph a path is in (a compound's
internals, nested in its config here and flat in the worker), and a wire there
is stored under its local ids.  The sub-editor's own `CompGraphHistory`, the
`toSub`/`stripPath` routing and `CtrlMap.follow` are gone; every echo lands on
the root mirror by its full path.  A library entry being edited has its own
mirror and history (`_libGraph`, `_libHist`); the entry arriving is transient,
so it is no step.  Its history is kept BESIDE the entry and picked up again
when it is next opened -- see "A library entry's history" below.

As built, a `set-value` is tagged `c5:inputs/<port>` and an `edit` on a
compound's element `c5:state/<port>/...` (`History.dataTag`), so a panel
editor's scope is `App.scopeOf(id, port, docPath)`.

### Scopes and undo

Every place that undoes has a **scope**:

- the grid at the root: everything
- the grid inside a compound: `cid/…`
- the Lanes editor: `c5:`
- a clip editor: `c5:lanes/3/clips/2`

**Undo from scope S** takes the latest done entry with a tag inside S.

**Visits.**  Opening a panel editor or entering a compound opens a visit with
the editor's scope.  Closing it closes the visit.  An entry belongs to the
innermost open visit whose scope holds it.  Undo from S takes a whole visit as
one step when that visit's scope is strictly inside S. So:

- the grid undoes a Lanes session in one step;
- the Lanes editor undoes a clip-editor session in one step;
- each editor undoes its own changes one at a time.

Redo is one list in the order entries were undone.  Any new edit clears it, as
it does now.

**Conflicts.**  The entry picked may have later done entries that overlap its
tags.  For example: a clip edited, then the lane list written from the grid,
then Ctrl-Z in the clip editor.  Undoing it out of order would leave the later
entry's inverse wrong.  So a dialog offers "Also undo the N later changes to
X?" [Cancel] [Undo all].  Entries on other components commute and never
conflict.

**What goes away:**

- `docPush`, `docCommit`, `docStamp`, the session stacks, and the transient
  wrapping in `docEditor.js`.  A panel edit becomes an ordinary command.
- The compound stacks and their `mark`.  A compound's Discard becomes "undo
  this visit".
- The `_subGraph` / `_graph` split in `App.undo`.

The menu's Undo/Redo show the scope that has the focus.  Wipe history clears
the one history.

**The Lanes duplicate** lands as one entry tagged `c5:lanes`, `c5#layout` and
the neighbours' `#layout`.  Lanes' Ctrl-Z takes it, and undoes the neighbours'
moves with it -- the thing asked for.


## Part 4 -- the history browser

A panel listing the history of the document open:

- **Rows** give the time, the description, and what the entry is tied to:
  - the component by name (`Lanes 2`)
  - where a kind can name it, the part (`Kick › clip 3`)
- **Visits** are group rows: editor, component, number of changes.  They
  collapse, and nest the way the visits did (a clip editor visit inside a Lanes
  one).
- **Undone entries** stay in their place, greyed, until a new edit clears them.
- **Clicking a row goes back to just after it:** everything newer is undone,
  newest first, as one action.  Clicking a greyed row redoes up to it.  Going
  back is always in order from the top, so it never conflicts.
- **"This editor only"** narrows the list to the scope with the focus.

It is a **History** tab in the bottom panel.

As built (`components/HistoryPanel.vue`): newest at the top; a part is named
from the tag's path (`lanes 3 › clips 2`, `position`, `wires`), not by the
kind; a visit group has a back arrow to before its first entry, and a **Start**
row goes back to before the oldest kept entry (`History.back`).  No "now"
marker: an editor's undo takes entries out of order, so there is no one place
it would go.  "This editor only" filters by the open panel view's component,
not by the keyboard.  With it on, a click steps in what is shown: back to a
row undoes only that editor's entries after it, and one elsewhere that touched
the same thing is asked about, as the editor's own Ctrl-Z asks
(`History.goTo(n, scope, ask)`, `back`).  It used to go back through the whole
timeline, undoing entries the filter hid (Joseph, 2026-09-24).


## Log

**2026-09-24 -- all four parts built.**  Checked by review agents and in a
headless browser; the suite passes but for the known sampler granular checks.
`test/versions.js` and `test/history.js` are new; `docscope`, `curvedoc`,
`layout`, `proxy`, `upgrade` and `guard` were rewritten for the one history.

What the checks turned up, and what was done:

- Restore took `version.meta` off a Vue proxy, and the failed IndexedDB write
  still committed the data half of it.  `restore` reads the record from the
  store; `UserMedia.put` aborts its transaction on a throw; `keep` never
  rewrites a stamp it already has.
- History… asked "save changes?" after listing the versions, and the save's
  thinning could remove the one picked.  It asks first now.
- A write over a project or a library keeps a version wherever it comes from
  (`MediaRegistry.write`, for kinds with `versions`): an import over a project,
  a Save Library, not only Save.
- A `set` put the patch's own value object into the config, so a later edit in
  place rewrote what an earlier entry would put back (the old stack had this
  too).  `onEdit` applies a copy.
- A second Ctrl-Z before the first undo's echo landed took the same entry
  again.  One step is in flight at a time (`History.play`).
- A panel editor's last edit, flushed as it closed, landed after its visit had
  closed.  A visit ends by an `end-visit` marker sent through the worker, so it
  lands behind the editor's own edits (`App.leaveVisit`).
- The Lanes panel swaps its lane editor for a clip's, so the two were sibling
  visits.  Every panel view is a visit now (`panelHost`), an editor opening the
  same scope shares it (`History.enter` counts), and a clip editor's nests in
  it: the grid takes a whole Lanes session as one step.
- Wipe history reset the visit ids that open editors held.  `clear` keeps the
  open visits and never reuses an id.
- The menu bar's Undo always meant the grid.  It means the editor last pressed
  in until the grid is pressed (`App.keyScope`, `editorKeys.claimKeys`); a key
  that reaches App is the grid's.
- A compound's face resized from inside it was outside its scope: a compound's
  box is also tagged as its own data (`c3:layout`).
- Switching straight from one library entry to another left the old entry's
  delete as the new one's first step.  The entry's history is cleared when its
  delete echoes back (`onLibCommand`).
- The Wavetable panel takes its table up to be edited, and the first edit
  commits that in the same step.  Undoing past it from an embedded or
  built-in table left the panel empty; an emptied `frames` re-takes it now.
  (Rebuilt the same day on a provisional group -- see below.)
- The session's steps are upgraded as they are read back (`upgradeSteps`).


**2026-09-24 (later) -- an action records only what reverses it.**  Joseph's
original rule for the history.  In bass-grinder.skwerl 1.28MB of the 1.66MB of
history was `set data/lanes`, both ways: views remembered the whole lane list
as the start of a gesture, and the history kept it whole, twice.  Audited by
three agents (components, ui, engine) and fixed:

- **The caller supplies its start; the history keeps only what differs.**  The
  knob's model (`ui/portGesture.js`): a view remembers the state its gesture
  started at, and the commit carries the final value and that start.  A whole
  snapshot of what it touched is fine as the start -- `Patch.lean(patch,
  inverse)` is what `CompGraphHistory.onEdit` records: where the inverse sets
  a whole list or bag back, the end is worked out from the patch's ops under
  it, and both sides become only the differences.  A lane list sent to move a
  point is kept as that point.  Nothing is read from the config at record
  time.
- **Absolute commits after an audition.**  A gesture auditions its change
  live -- to the worker, and in the frame editor to the UI's copy as well --
  so a commit that follows one sets the auditioned value whole: it lands
  wherever the audition left things.  Minimal ops (a clip's `at`, an `ins`)
  are for edits nothing auditioned.
- **Provisional groups** (`History.hold`/`release`, `App.holdIn`/
  `releaseHold`, released by an `end-hold` marker behind the gesture's
  echoes) for a gesture made of REAL changes that must be one step or none:
  a wire pulled off a port, the Wavetable panel's table take (`soft`: nothing
  the user did, so an undo that comes first cancels it), PianoRoll's wheel
  velocity.  Committed as one entry, or cancelled -- played back quietly,
  leaving nothing on either list.  An undo settles an overlapping group before
  it picks its step.
- **A deleted component is stored as what re-adding it needs**
  (`CompGraphHistory` `kept`): a class component's type, data, layout and the
  values its inputs own that differ from the default -- the worker rebuilds
  the rest and the echo brings it back -- and a compound as a save stores it.
  An EQ was 15KB and is under 200B.
- **Library relinks are not steps** (`App.relinkSlot`): undoing one restored
  nothing, since the re-add expands against the library as it is.
- **The autosave writes at most once a minute**, on hiding the tab, and on
  the app unmounting, since it carries the whole history.

**What went wrong on the way, so it is not done again.**  The first pass made
the mirror work out every inverse from its own state at the commit
(`Patch.apply(root, patch, true)`), and callers passed only a patch.  That
breaks exactly where a gesture auditions: by the commit neither side holds the
start any more.  It was then patched view by view -- restore ops sent ahead of
each commit, previews written into the UI's copy, a "net" inverse worked out
from the copy -- each fix exposing the next, until Joseph asked what the core
issue was.  All of it was taken out again the same day.  The start is the
caller's to supply; recording only makes it small.


A real rename command was proposed and not built: with slim deletes a rename
(del + add) stores the component's data once, and a `ren-comp` would need the
worker to re-key a component everywhere it is known.


### A library entry's history -- 2026-09-27

Joseph: the history stays with the entry in the library, but is never copied
with it.  Two records per entry, in the user's own storage and never in the
`.skwerl-lib` (`Libraries.putEntry`):

- `library:<lib>/.<name>.undo` -- when it was last saved, a hash of what was
  saved, and the undo history of the edit that saved it.  Save still closes the
  editor; opening the entry again loads that history (`App.onAdded`), but only
  while the hash still matches -- a restore, a publish from the grid or a hand
  edit of the file leaves a history that no longer applies, and it is dropped.
  "Unsaved" is the set of done steps differing from the set at open
  (`App.libDirty`), since a reopened entry has done steps of its own.
- `library:<lib>/.<name>~<stamp>` -- its saved versions, one per publish, what
  it replaces stamped with when THAT was saved.  The same path form as a file's
  versions, so `registry.versions`, `thin` and the Versions dialog work on it
  unchanged; `MediaRegistry.addVersion` is `keep` without a stored front file.
  **History…** on a component row opens one in the entry's editor as unsaved
  work, with no history of its own (`App.entryHistory`), for any library that
  can be written -- a shipped one in DEV included.

Beside and not inside, so an Import, a drag copy or a Save to Library from the
grid carries none of it.  Deleting an entry or removing its library drops both.

The scratch root was `__lib`, and a saved move came back as a move of nothing:
`mov-comps` is keyed BY id, and every serializer here drops `_`-keys as caches.
With no ids left, `rootHistory` sent its echo to the project.  The root is `~lib`
now, and a saved history is loaded only if every step in it addresses the entry
(`App.ownsLib`).

Known: publishing strips inner MIDI mappings, so a step that changed one does
not replay exactly.  And an edit to an inner port the FACE exposes does not
survive a save at all -- the face's own value is pushed inward when the entry is
expanded again -- so its step reopens as done over a value it no longer holds.
That second one is older than this: the edit was lost on save before, too.


### Open, as of 2026-09-26

- **The Wavetable panel needs a design of its own** (Joseph, 2026-09-26, not
  started).  Today it takes the table up as a soft provisional group, and undo
  or redo with the panel open loses the frame edit; the entry is 1.4MB since
  redo must carry the whole table.  His direction: a modified wavetable is
  always saved to a FILE and the project and undo hold only its reference; the
  Wave/Frame buttons become a pencil -- view the wave, edit in edit mode, and
  saving writes a file, the way editing a library entry works; and every other
  user of that file updates after the edit, as library instances do.  Plan it
  before building.
- A compound's face panel and the leaf's own panel write the same bag under
  two tags (`c3:state/shape/...` and `c3/curve1:data/...`), so an undo from one
  does not see a later change from the other as a conflict.
- Tags name array indices, so an `ins`/`del` at a lower index is not seen as
  touching a later sibling's scope.  Lanes replaces whole clip lists, so there
  is no live case today.
- A Beat Seq opened on a Lanes clip writes the Lanes component's own lists
  (step size, lane names, add/delete lane), outside the clip's scope, so the
  clip editor's Ctrl-Z does not reach them; the Lanes editor's does.
- After a reload, `settleStrips`/`snap` on `end-load` record new entries,
  which clears the restored redo.
- Every history change re-runs a handful of O(n) scans per mounted editor
  (`pick`), plus the menu and the browser.  Not measured with a long history.
- Versions for files exported to disk: left out.
- A wire-pull group is scoped to the whole grid for the drag, so a MIDI knob
  turned mid-drag joins that step (or is reverted with an Esc).
- Removing a face element that shares its name with a twin deletes the
  declaration the twin still uses (`Compound.faceRemove`).
- Esc in the frame editor does not revert: its views re-preview what the copy
  holds, and the copy holds the audition.  So it was before this change too.
- An undo that commits PianoRoll's wheel group leaves its id set until the
  timer fires; ticks in between are steps of their own.
- The autosave may catch a provisional group's state (a taken-up table) with
  no history for it.
- A removed strip port's whole spec is still what its undo carries (~150B a
  port); trimming it needs ports rebuilt from the class after an edit.
