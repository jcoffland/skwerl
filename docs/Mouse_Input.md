# Mouse Input

What every mouse gesture means, everywhere in the app.  One meaning per
gesture: a user learns a chord once and it is the same chord in the graph, in
the piano roll, on a knob and in the library.

This is a REFERENCE, not a description of what is currently there.  Where the
code disagrees with this page, the code is wrong — see *Known exceptions* at the
end for the ones not yet moved over.

New code checks against this page.  Anything it does not cover is a gap worth
filling here first, not a decision to make locally.


## Surfaces

Three kinds, because a gesture's meaning depends on what is under it and there
is no fourth case:

- **Content editors** — the piano roll, curve, beat seq, bar grids, wave
  editor.  They hold *material* you draw: notes, points, steps, bars, samples.
- **Layout surfaces** — the graph canvas and the face editor.  They hold
  *objects* you arrange.  Nothing is drawn here, so nothing is created by
  dragging.
- **Lists** — the media gallery, the library tree, menus.  Rows, not geometry.


## The buttons

### Left

| Where | Gesture | Meaning |
|---|---|---|
| Content editor, empty | drag | **Create** — a note, a step, a value |
| Content editor, empty | double-click | **Create**, where the plain drag selects instead |
| Content editor, object | drag | Move it |
| Content editor, object edge | drag | Resize it |
| Content editor, a value in the selection | drag | Set **every** selected value |
| Layout surface, empty | drag | **Marquee select** |
| Layout surface, object | drag | Move it |
| List row | click | Select it, replacing the selection |
| Anything | click, no travel | Select what is under it |

Creation is the default in a content editor because that is the gesture you
make hundreds of times; selection is the default on a layout surface because
there is nothing there to create.  A content editor therefore needs a modifier
to marquee, and a layout surface needs none.

**Where the editor has tools, the first row is the TOOL's** (see *Tools*
below): the piano roll's Pointer selects with the gesture its Draw creates
with.  Everything else in the table holds whichever tool is up.

Two surfaces select with the plain drag and create with a **double-click**: the
roll's Pointer, and the curve.  The curve has no tools to put creation under,
and it is worked on by aiming at points a few pixels across -- so creation on
the plain drag meant every near miss drew a point instead of selecting one
(Joseph, 2026-09-19).  Double-click never creates on top of an object: on one it
is that object's own gesture.

What a press does to the **selection** is decided on the way UP, not the way
down, wherever a press can also begin a drag.  A press on something already
selected changes nothing until the button is released without travel — or a
Ctrl-drag copies everything except the object under the pointer, and a plain
drag of a group collapses it to one member before it has moved.

A surface with material but no way to add any — a waveform — selects.

The last row is the left-hand half of what right already does to a selection:
a gesture on one member of a group is a gesture on the group.  It only applies
where values can be selected at all — a beat seq's steps — and it never MOVES
anything, because a value has no existence apart from where it is.  Dragging a
value that is not selected writes that one value and leaves the selection
alone.

### Right

**Right removes.**  It acts on whatever is under the pointer and never moves
the selection.

| Where | Meaning |
|---|---|
| An object in a content editor | Delete it, and the rest of the selection if it was in one |
| A value in a content editor | Reset it to its default (erase, sweepable as a drag) |
| Empty space in a content editor | Nothing |
| A component, a control, a list row | **Context menu** — and select it first |
| Empty graph canvas | **Context menu** — paste here, zoom to fit |

The two content-editor meanings are one idea at two granularities: get rid of
what is here.  A bar has no existence apart from its value, so erasing it to
the default IS deleting it.

On a structural object the menu replaces deletion, because there are a dozen
things you might do to a component and only one of them is remove.  Selecting
first is not optional: a menu acting on something the inspector is not showing
is how you delete the wrong thing.

A **time range** -- what the **Select** tool marks out -- is not deleted by
the right button either: a span can be looped, emptied, closed up, opened out
or repeated.  Those are buttons on the editor's bar, acting on the span, else
on the time the selection covers; they were a menu inside the range, and
nothing on screen said there was one (Joseph, 2026-10-06).  The right button
inside one deletes what is under it, as anywhere.

### Middle

**Middle drag pans**, on every surface that scrolls or zooms.  No exceptions,
no modifier, and it works over objects as well as over empty space — which is
the whole point, since at any useful zoom there is no empty space to grab.

Middle click does nothing else.  It never pastes and never closes a tab.

### Any button

A press that begins a drag tests the button.  A right press must not start a
resize, a wire or a pan, and a right press on a menu row must not commit it.


## Tools

An editor with more verbs than the left button has meanings puts them in a
**tool**, never on a modifier: one visible mode on its own toolbar, a digit to
pick it, and the gesture stays the same plain drag either way.  The piano roll
has five — Pointer, Select, Draw, Erase, Cut — and `1`–`5` pick them wherever it
has the keyboard.

A tool changes **the left button on the material**, and nothing else.  Middle
still pans, right still removes, Shift-drag still marquees, Ctrl still copies,
Alt still bypasses the snap, and the ruler, the key column and the value lanes
do exactly what they did before.  A tool that also changed what the wheel meant
would be a mode in the bad sense.

This is how creation and marquee can both be the plain drag: the Pointer tool
selects with the gesture the Draw tool creates with.  Where an editor has no
tools, the table above stands as written.

A destructive tool never survives the editor closing.  The roll opens on
Pointer every time — an Erase still armed from last week is a trap.


## The modifiers

### Shift — extend or constrain

| Gesture | Meaning |
|---|---|
| Shift + click, list or object | **Extend the selection** — a range where the surface has an order, else simply add |
| Shift + drag, an output port | Take **every wire** off it and move their source end |
| Shift + drag, content editor empty | **Marquee select**, added to what is selected |
| Shift + drag, moving something | **Lock to one axis** — whichever it has travelled further along |
| Shift + wheel | Scroll the **cross axis** |
| Shift + Alt + wheel | The value under the pointer, **finely** |

Shift never draws, never pans and never bypasses a snap.  Sweeping a run of
bars is a TOOL, not a modifier: it is a toggle on the editor's toolbar, so the
gesture is the same plain drag either way and the mode is visible.

Shift adds and Ctrl takes away, which is why a canvas with no order still uses
both: a graph cannot offer a "range", but it can offer "this one as well".

On an output port Shift is the same idea again — the gesture reaches every wire
on the port instead of starting one.  That is the only way to move a source
end; forwards, a wire is grabbed by its destination.

### Ctrl — copy, and one item

| Gesture | Meaning |
|---|---|
| Ctrl + click | **Toggle** one item in or out of the selection |
| Ctrl + drag | **Copy** what is dragged |
| Ctrl + wheel | **Zoom** about the pointer |

Click toggles and drag copies; they never collide, because a copy needs travel
and a toggle needs none.

Ctrl belongs to the surface, not to the widget on it.  A control under the
pointer lets Ctrl through so a component can always be copy-dragged by any part
of itself.

### Alt — bypass the constraint

| Gesture | Meaning |
|---|---|
| Alt + any drag | **Ignore the snap** for this gesture |
| Alt + wheel | Adjust **the value under the pointer** |

One idea: Alt means "not the tidy version".  It is per-gesture and never a
mode, so there is nothing to leave switched on.

Over a PLOT, not over a control: a knob takes no wheel at all, so the wheel is
always the surface's wherever the pointer happens to be resting (see *Known
exceptions*).

### Ctrl + Shift

| Gesture | Meaning |
|---|---|
| Ctrl + Shift + wheel | Zoom the **cross axis** — row height, lane height |


## The wheel

One table, every surface:

| Gesture | Meaning |
|---|---|
| Wheel | Scroll the **primary axis** |
| Shift + wheel | Scroll the **cross axis** |
| Ctrl + wheel | **Zoom** about the pointer |
| Ctrl + Shift + wheel | Zoom the **cross axis** |
| Alt + wheel | The **value** under the pointer |
| Alt + Shift + wheel | ...finely |

The primary axis is the one the surface **under the pointer** is mostly about:
the lane stack in an automation editor, time in a waveform, and — in a piano
roll — time over the notes but pitch over the key column beside them (Joseph,
2026-09-11).  A roll is two surfaces side by side, and the keys are a pitch
axis with nothing else in them; a wheel there that scrolled time would be
answering a question nobody asked.  Ctrl zooms whichever axis that leaves, so
the wheel never changes what it is about when a modifier goes down.

**Plain wheel never zooms.**  A wheel that zooms in one editor and scrolls in
the next is the single most confusing thing a mouse can do, and scrolling is
what a wheel means everywhere outside this app.

Ctrl+wheel is also the browser's page zoom, which is killed once, app-wide, in
the capture phase (see `App.onWheel`).  Nothing else needs to think about it.


## Double-click

Three meanings, on three kinds of thing, which never overlap:

| On | Meaning |
|---|---|
| A **value** | Reset it to its default |
| An **object** | Open it |
| A **timeline** | Play from here |

"Open" is whatever opening means for that thing: a compound opens its subgraph,
a library component opens for editing, a project opens.

A double-click acts on **what is selected**, never on the one thing it landed
on: a double-click that quietly replaced a multi-selection with one tile is how
you load one sample having asked for eight.  Where the tile was not already
selected the first click selects it, so the simple case still reads simply.

Double-click is taken from the DOM `dblclick` event where the surface allows
it.  Surfaces that hold the pointer synthesize it from two presses inside
400ms, because a captured pointer suppresses the native event.


## Drag and drop

- The **effect** says what will happen: `copy` when the drop creates something
  and leaves the source alone, `move` when the source goes away.  A palette
  entry dropped on the graph is a `copy`.
- No modifier changes copy into move.  Ctrl is already the copy-drag modifier
  for *pointer* drags, and having it mean the opposite for HTML5 drags is worse
  than having no modifier at all.


## Escape

Escape backs out, innermost first: an in-progress drag, then the selection,
then the view.  It also closes any popup, menu or picker.

Nothing closes on a **backdrop click** (Joseph, 2026-09-02): a modal is asking
a question, and a stray press beside it must not answer.

**Every drag that changes anything is cancellable.**  A drag that has told the
worker something must put back what was committed on the way out; a drag that
has only moved a preview needs nothing.  A surface that takes a drag focuses
itself on press, or its keydown never arrives.


## Dismissing a popup

A press outside a menu, popup or picker closes it, **and that press is
consumed**.  Getting rid of something is a whole gesture; it does not also pick
whatever was behind it.  Escape closes them all.

One implementation, in `ui/dismiss.js`.  There were five, and they disagreed
about both halves of that rule.


## Applying it

`src/ui/pointer.js` is the vocabulary in code: `mouseAct()` turns an event into
one of these meanings, so a handler asks what the gesture MEANS rather than
testing buttons and modifier flags itself.  A surface that reads `e.shiftKey`
directly is deciding policy locally, which is how this page stopped being true
the first time.


## Known exceptions

Not yet moved over.  Each is a deliberate hold, not an oversight:

- **Shift-drag on a knob or fader sets modulation depth** (`BaseCtrl`), which is
  neither "extend" nor "constrain".  Kept deliberately (Joseph, 2026-09-02):
  nothing else wants Shift on a control, so it conflicts with nothing, and the
  gesture is worth more than the tidiness of losing it.  Shift-double-click
  clears the depth for the same reason.

- **The wheel does nothing over a control**, deliberately (Joseph,
  2026-09-02).  The wheel belongs to the surface: a control that swallowed it
  would stop the graph scrolling wherever the pointer happened to be, and a
  value nudged by a wheel on the way past is an edit nobody asked for.  A
  control is dragged, or set from its menu.

Everything else asks `ui/pointer.js`.  The only two places left that read a
modifier flag directly are `BaseCtrl`'s modulation drag and double-click, which
is the exception above -- so the code that breaks the rule is exactly the code
the rule excuses.
