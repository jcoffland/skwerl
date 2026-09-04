A note on the patch: Markdown text, rendered on the face.

It has no ports, never runs and costs the engine nothing.  It is
for saying, on the patch, what a corner of it is doing.

Click it to open it in the panel below, where the pencil in the
corner swaps the note for its source.  What you type lands when you
leave the field, as one undo step.  The box drags and resizes like
any other component, **1x1** to **32x32** cells.

## state.note

The note, rendered.  What the renderer understands: `**bold**`,
`*italic*`, `__bold__`, `_italic_`, `~~struck~~`, backtick code,
`#` through `######`, `-` `*` `+` and `1.` lists nested two spaces
at a time, `>` quotes, `---` or `***` rules, fenced code and pipe
tables.

Links are `[label](url)`, clickable on the face.  Only `http://`,
`https://`, `mailto:` and `#` open; anything else is left as
written.  There are no images -- `![alt](url)` renders as a link.

**A list item is one source line.**  A wrapped continuation closes
the list and becomes a paragraph under it.

**There is no backslash escape.**  A backslash before an asterisk
stays on screen and the emphasis happens anyway.  Backticks are the
only way to show a PAIR of asterisks; a lone one, and an underscore
not following a space, are left alone.

**Bold matches inside a word**, so `a__b__c` bolds the middle.  An
underscore italic does not, which leaves a snake_case name alone.

Everything is escaped; no raw HTML passes through, so someone
else's note is safe to open.
