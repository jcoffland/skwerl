// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Who owns the keyboard, as the pointer helpers next door answer who owns the
// pointer (see ui/pointer.js).
//
// There were three copies of this test and they had drifted: App read the
// EVENT's target, Grid read `document.activeElement`, and a third checked
// INPUT|TEXTAREA|SELECT where the others checked two of the three.  Which
// element to ask is the caller's business -- a keydown handler has the target,
// a clipboard handler does not -- but what counts as typing is not.

// A field the keystroke belongs to.  Typing is typing wherever it happens, so
// the app's shortcuts, an editor's Ctrl-Z and the grid's Delete all stand aside
// for it -- and a text field keeps its own native undo.
export const typing = el =>
  /^(INPUT|TEXTAREA)$/.test(el?.tagName) || !!el?.isContentEditable


// ...and the wider question: a control that answers the keyboard ITSELF.  A
// button, a select and a text field all do something with a key press, so
// nothing may take the focus off one just because the press landed inside a
// panel that wants it (see ui/editorKeys.js, takeFocus).
export const ownsKeys = el =>
  /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el?.tagName) || !!el?.isContentEditable


// Nobody holds the keyboard: a fresh load, or a press that landed on something
// unfocusable.  A scoped shortcut still fires then, falling to whatever it is
// the default scope for -- the alternative is Ctrl-A doing nothing at all until
// something has been clicked on.
export const unclaimed = () =>
  !document.activeElement || document.activeElement == document.body
