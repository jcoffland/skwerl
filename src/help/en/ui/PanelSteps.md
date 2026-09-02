Undo and Redo for what this panel is editing, which is not the project's own
history: an editor keeps its own stack while it is open, and the whole session
is one step on the project's.

**Ctrl-Z** and **Ctrl-Y** reach these while the editor is focused.

## tool.undo

Takes back the last edit made in here.  The button says what that was.

## tool.redo

Forward again, until the next edit replaces what was undone.
