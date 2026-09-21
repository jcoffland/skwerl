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
- Binaural audio effect with 3D visuals and functions for 3D path.
- Waterfall like visual of stereo spread over time.
- Stereo width visual across frequencies.
- AutoGrid like tool
- Glitch random repeats

# Presets
- Rhodes piano sounds

# Sampler
- Sample banks

# Delay
- Add keep pitch feature.

# Curve
- X-axis should show actual time based on current BPM and timebase

# Library
- Delete key to delete item(s) but don't delete from grid.
- Show file time on saved files in the lib.
+ Allow dragging file(s) to a different directory.
- When saving a new comp to the "default" lib, its position jumps to the top right.
- When saving a lib comp its undo history is lost.  The history should stay with the comp in the library but *not* be copied when imported.


# Bugs
- In alpine-dreams Clap's filter view does not react but Hat's does.
- I imported the lib component "Plucky Saw" then entered it's edit mode.  There I imported the lib comp "Wavetable Osc" and entered it's edit mode.  Suddenly everything went silent.  MIDI input now longer played any sound.  No errors in the console.  An app reload restored audio.
- Directly after editing a face with profiling on, turning off profiling stops the profile update but the boxes remain.  Toggling profiling again removes the boxes.

# WaveEditor
- In loop play mode, allow audition other audio via gallery.
- Show the "Decoding" message floating over the center of the wave view.
- Fade curve handle shows wrong mouse icon.
- Waveeditor playback head looping in wrong place after reverse+stretch.
- Chop audio based on grid or transient detection.
- Needs a play/pause + stop to reset the playhead.

# UI
- Rename workspace files .skwerl.space. Other .skwerl-<name> files should be .skwerl.<name> as well.
- There should be a progress bar when loading a project.
- Main menu needs "Revert", "Import/Export Project".
- Setting values in ctrl's configure panel allows going beyond the port limits.
- Pause and Stop click.  They should fade out over a short period but the fade should not make it into the recording.
- Add a "Save" icon to the tool bar that's only active when the current project is modified.  Replaces the modified dot next to the filename.

# Media browser
- The media browser should have icons at the top like the library side panel does that filter what file types are displayed.  When opening a file the correct file types should be pre selected.
- Show mod times and sizes and allow ordering.
- Allow renaming

# XYPad
- Can't modulate button of XYPad.  Cannot find connection.  When hovering a connection over a UI element it should reveal it's modulation connection points.
- The face editor calls the first mapping "SOURCE", the second one "Y AXIS" and the third "AXIS 3". Is it assuming any extras in "more" are all called "axis"?  Also, there's no way to add additional targets for the others.
- Can't set x/y defaults for xypad on face.

# Wavetable Osc
- Phase knob clicks.


- If the page is loaded with the bottom panel fully expanded, then lowering the bottom panel shows a blank grid because the snap fails when the grid is hidden.  This is confusing.  We need to track that the grid has not yet been snapped and snap it when the panel edge moves.  The snap should happen when the user either lets go of the panel edge or after they double click or hit the down arrow.  But not while dragging.

- MIDI In channel should be in Inspector only like Piano Roll.  Should also have Omni mode.
- BeatSeq should also accept MIDI input for recording and set MIDI channel just like Piano Roll and MIDI In.


- Convolution reverb needs a default.

# Distortion
- Initially says "default".  After loading a WT it says nothing.
- "os" resets on every reload.
- The activation range only shows in single frame mode.


# Piano Roll
- Pops up a non-app-standard dialog when importing MIDI
- Seems to use too much CPU


# Components
- "Shared across voices", why do we need it?  Move it to Inspector or drop it.
- Add "Active" checkbox to Inspector
- Icon in top-left does nothing.  Some comps have it other don't


# Face editor
- Allow coloring labels, icons, ctrls, frames in the face editor.  Color chooser offers a base color pallet but also color selection from a color space or explicit RGBA hex.
- Dragging a strip component UI element fails with no error message.


# Curve
- The doubling function should be available for the regular curve editor.


# Lanes
- Dragging a lane needs to preview the move and Esc cancels it.
- Dragging any of the 4 types from the lib to Lanes should work.  To make this practical the click drag from the lib must not immediately switch to the panel view of the item being clicked.
- Don't record an undo when a clip move or resize is a net no-op.

- Adding new lanes, needs to push other comps out of the way in the grid or fail.
- Only add one lane at a time with the "+" button and start out a new Lanes with only one lane not two.

- When editing notes, there's no way to go back like there is with curve.

- When loading a new clip the preview *still* does not show the clip content until the clip is dropped.

- Clip context menu needs a "Fit to length" option which resizes the clip to match the content's play loop length and resets the clip's phase so that it starts at the beginning of the play loop.

- In the Lanes face view, super impose the labels in white text over the top left of the lane preview and let the preview take up the full width of the face.

- Need a way to resize a sample just like we resize a curve.  It should be possible to change the samples length without stretching the audio.