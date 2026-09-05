# Engine
- Save to cloud

# Audio Components
+ Chorus
+ Step Quantizer
- SoundFont player
- Arp
- Vocoder
- Spectral filter - filter with wave tables across the freq spectrum
- Bode freq shifter
- Delay Lama - See: https://github.com/JonET/monksynth

# Sampler
- Sample banks

# Curve
- X-axis should show actual time based on current BPM and timebase

# Library
- Delete key to delete item(s) but don't delete from grid.
- Show file time on saved files in the lib.
- Allow dragging file(s) to a different directory.

# Bugs
- In alpine-dreams Clap's filter view does not react but Hat's does.
- I imported the lib component "Plucky Saw" then entered it's edit mode.  There I imported the lib comp "Wavtable Osc" and entered it's edit mode.  Suddenly everything went silent.  MIDI input now longer played any sound.  No errors in the console.  An app reload restored audio.
- Directly after editing a face with profiling on, turning off profiling stops the profile update but the boxes remain.  Toggling profiling again removes the boxes.


# WaveEditor
- In loop play mode, allow audition other audio via gallery.
- Show the "Decoding" message floating over the center of the wave view.
- Fade curve handle shows wrong mouse icon.
- Waveeditor playback head looping in wrong place after reverse+stretch.

# Delay
- Add keep pitch feature.

# UI
- Saving or opening anywhere should open the media browser in the correct location.  Saving should allow creating directories.

- The media browser should have icons at the top like the library side panel does that filter what file types are displayed.  When opening a file the correct file types should be pre selected.

- Rename workspace files .skwerl.space. Other .skwerl-<name> files should be .skwerl.<name> as well.

- Selecting "Edit Component" on one lib comp then selecting "Edit Component" again on an internal comp fails.  There's an error message in the status bar but it's not at all obvious what happened.  It would be better to switch to editing the other component, then check if the current one has been modified and ask the user to save/discard/cancel if it has.


# Automation
- Replace "Reset lane" and "Delete lane" with reset and delete icons in the toolbar.
- Replace "Snap" with the snap icon used in the main app toolbar.


- There's no way to set a default for a enum in the face editor.
