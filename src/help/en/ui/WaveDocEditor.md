Editing a wavetable file: its frames, one at a time.  Opened from a Wavetable's
panel with the pencil, every change is heard on that oscillator as it is made;
opened from the library, it is the file alone.  Nothing of it is in the
project's undo -- the file is what is being edited, and this has an undo of its
own.

## tool.save

Saves the table to the library.  The browser opens at the file's own folder
with its name filled in: keep both to save over it, or change either for a new
file.  Every oscillator playing the file hears the change; one saved to a new
file from a Wavetable's panel plays that file from then on.  Saving as `.wav` is
an export copy and leaves the changes unsaved.

## tool.close

Done editing.  Asks whether to save first where there are changes; Discard puts
the oscillator back on the file as it was.
