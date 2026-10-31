Everything the app has to load: samples, curves, patterns, wavetables, presets,
projects, recordings, and the components a library ships.

- **Click** a row to select it, and see it in the preview under the tree.
- **Double-click** a sample or a wavetable to edit it in the bottom panel, a
  project to open it, or a component to edit it.
- **Drag** an item onto a component that takes its kind to load it there.
- **Drag** a project onto one of your own folders to move it there instead.
- **Right-click** for what can be done with it -- export, rename, move, delete.
- **Delete** removes what is selected, after asking.  Only your own: what ships
  with the app cannot be deleted.
- **Ctrl** or **Shift** click to select several at once.
- **Ctrl-A** selects every item in the folder the cursor is in.

Drop files anywhere in the tree to import them.  Right-click **Libraries** to
start a new library of your own.

The preview plays a sample from its play button, and shows a library component
as its face -- double-click the face to edit it.  An NES instrument plays a note
of the preset on show; **‹ ›** step through a file of several.  Drag the bar
above the preview to share the column differently.

**Only projects can be moved or renamed**, folders of them included.  Everything
else is held by address: a project stores the uri of the sample it plays and the
wavetable it scans, so moving one of those would leave the project finding
nothing there.

Renaming keeps the file's type -- it is the name that changes, not the format --
and anything that would be written over is asked about first.  Renaming a folder
asks once, for the folder, however many files are in it.

## tool.browse

Opens the media browser on everything the app holds, with Import and Export for
getting files on and off the disk.  Loading from it opens a project, loads a
library file, opens a sample or a wavetable for editing, and shows anything
else here in the tree.

## part.search

Filters by name.  `kind:curve` filters by kind instead -- the same thing the
icon strip below does.  The × at its end clears it.

## part.kinds

Shows one kind only.  Press the lit one again for all of them.
