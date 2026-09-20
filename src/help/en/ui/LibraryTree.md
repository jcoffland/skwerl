Everything the app has to load: samples, curves, patterns, wavetables, presets,
projects, recordings, and the components a library ships.

- **Click** a row to select it, and see it in the Media tab.
- **Double-click** to hear an item, open a project, or edit a component.
- **Drag** an item onto a component that takes its kind to load it there.
- **Drag** a project onto one of your own folders to move it there instead.
- **Right-click** for what can be done with it -- export, rename, move, delete.
- **Ctrl** or **Shift** click to select several at once.

Drop files anywhere in the tree to import them.

**Only projects can be moved or renamed**, folders of them included.  Everything
else is held by address: a project stores the uri of the sample it plays and the
wavetable it scans, so moving one of those would leave the project finding
nothing there.

Renaming keeps the file's type -- it is the name that changes, not the format --
and anything that would be written over is asked about first.  Renaming a folder
asks once, for the folder, however many files are in it.

## tool.import

Picks files to import from disk.  Dropping them on the tree does the same.

## tool.new-lib

Starts an empty library of your own to save into.

## tool.open-lib

Opens a library file from disk, so what it holds is available to reference.

## tool.reload

Rescans for media that changed outside the app.

## part.search

Filters by name.  `kind:curve` filters by kind instead -- the same thing the
icon strip below does.

## part.kinds

Shows one kind only.  Press the lit one again for all of them.
