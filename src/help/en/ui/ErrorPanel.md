Media the project asks for that this machine does not have -- a sample or a
table that has been moved, renamed, or that came with a project from somewhere
else.

A component whose file is missing falls back to its default and goes on
playing, so nothing breaks and nothing stops.  That is also why this is here:
the patch is quietly not the one that was saved.

**Locate** opens the library to pick a replacement, and points every component
that wanted that file at what you choose.  A row leaves as soon as its file
resolves, and the tab goes with the last of them.
