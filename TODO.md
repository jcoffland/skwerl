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

# WaveEditor
- In loop play mode, allow audition other audio via gallery.
- Show the "Decoding" message floating over the center of the wave view.
- Fade curve handle shows wrong mouse icon.
- Waveeditor playback head looping in wrong place after reverse+stretch.

# Delay
- Add keep pitch feature.

# UI
- Block the browser's context menu.  Only show app's context menus.
- Add more space between paragraphs in the help.
- Saving or opening anywhere should open the media browser in the correct location.  Saving should allow creating directories.
- The media browser should have icons at the top like the library side panel does that filter what file types are displayed.  When opening a file the correct file types should be pre selected.




Automation's UI has improved a lot but there's still one major problem.  Each lane is it's own UI in it's own canvas.  This causes several issues.  1. shift select creates a box which get's cut off at the lane boundaries, to this user this looks very strange. 2. I believe much of the performance problems with panning and zooming stem from the cost of N rescales and canvas updates.  We need a single canvas impl with unified selection, mouse and keyboard handling.  But we also need to keep it DRY and share code with the other curve editors.  Perhaps the others are just the same curve editor with one lane.  In the future we may want to expand the multi-lane editor to allow other lane types like sample or note lanes to build a full DAW like UI.  Propose a plan.


- Bug: I imported the lib component "Plucky Saw" then entered it's edit mode.  There I imported the lib comp "Wavtable Osc" and entered it's edit mode.  Suddenly everything went silent.  MIDI input now longer played any sound.  No errors in the console.  An app reload restored audio.


- There should be a grid behind the face all the face views: inspector, editor, maybe others.

- Rename workspace files .skwerl.space. Other .skwerl-<name> files should be .skwerl.<name> as well.

- Add panel view for Comment.

- Selecting "Edit Component" on one lib comp then selecting "Edit Component" again on an internal comp fails.  There's an error message in the status bar but it's not at all obvious what happened.  It would be better to switch to editing the other component, then check if the current one has been modified and ask the user to save/discard/cancel if it has.

- The top toolbar stop button could become active again if the playhead is moved away from zero.

- Directly after editing a face with profiling on, turning off profiling stops the profile update but the boxes remain.  Toggling profiling again removes the boxes.