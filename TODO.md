# Engine
- Save to cloud

# Audio Components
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

# Sampler
- Sample banks

# Delay
- Add keep pitch feature.

# Library
- Delete key to delete item(s) but don't delete from grid.
- Show file time on saved files in the lib.
- When saving a new comp to the "default" lib, its position jumps to the top right.
- When saving a lib comp its undo history is lost.  The history should stay with the comp in the library but *not* be copied when imported.
- The project "Save" option in the context menu should be "Export" since that is what we call saving to disk.

- Move the preview panel for all file types to the bottom of the libraries own left panel.  Show only the preview for samples and wavetables instead of the editor.  Double click opens the sample or wavetable editor in the panel and can be used to edit these outside of a project.  Same double-click edit for a library component.

# Bugs
- In alpine-dreams Clap's filter view does not react but Hat's does.
- I imported the lib component "Plucky Saw" then entered it's edit mode.  There I imported the lib comp "Wavetable Osc" and entered it's edit mode.  Suddenly everything went silent.  MIDI input now longer played any sound.  No errors in the console.  An app reload restored audio.
- Directly after editing a face with profiling on, turning off profiling stops the profile update but the boxes remain.  Toggling profiling again removes the boxes.

# WaveEditor
- In loop play mode, allow audition other audio via gallery.
- Show the "Decoding" message floating over the center of the wave view.
- Waveeditor playback head looping in wrong place after reverse+stretch.

# UI
- Rename workspace files .skwerl.space. Other .skwerl-<name> files should be .skwerl.<name> as well.
- There should be a progress bar when loading a project.
- Main menu needs "Revert", "Import/Export Project".
- Setting values in ctrl's configure panel allows going beyond the port limits.
- Pause and Stop click.  They should fade out over a short period but the fade should not make it into the recording.
- Add a "Save" icon to the tool bar that's only active when the current project is modified.  Replaces the modified dot next to the filename.
- Add "Import" & "Export" options to the main menu which load and save projects to/from disk.

# Media browser
- The media browser should have icons at the top like the library side panel does that filter what file types are displayed.  When opening a file the correct file types should be pre selected.
- Show mod times and sizes and allow ordering.
- Allow renaming
- Project preview clips because the labels take up most of the space.  Remove the Component and Connections counts and labels.  Also, there's no need to show the file name twice.
- When in open mode, import should just automatically open the imported file.

# XYPad
- Can't modulate button of XYPad.  Cannot find connection.  When hovering a connection over a UI element it should reveal it's modulation connection points.
- The face editor calls the first mapping "SOURCE", the second one "Y AXIS" and the third "AXIS 3". Is it assuming any extras in "more" are all called "axis"?  Also, there's no way to add additional targets for the others.
- Can't set x/y defaults for xypad on face.

# Wavetable Osc
- Phase knob clicks.

# Grid
- If the page is loaded with the bottom panel fully expanded, then lowering the bottom panel shows a blank grid because the snap fails when the grid is hidden.  This is confusing.  We need to track that the grid has not yet been snapped and snap it when the panel edge moves.  The snap should happen when the user either lets go of the panel edge or after they double click or hit the down arrow.  But not while dragging.

# MIDI In
- MIDI In channel should be in Inspector only like Piano Roll.  Should also have Omni mode.

# BeatSeq
- BeatSeq should also accept MIDI input for recording and set MIDI channel just like Piano Roll and MIDI In.

# Reverb
- Convolution reverb needs a default.

# Distortion
- Initially says "default".  After loading a WT it says nothing.
- "os" resets on every reload.
- The activation range only shows in single frame mode.

# Components
- "Shared across voices", why do we need it?  Move it to Inspector or drop it.
- Add "Active" checkbox to Inspector
- Icon in top-left does nothing.  Some comps have it other don't


# Face editor
- Allow coloring labels, icons, ctrls, frames in the face editor.  Color chooser offers a base color pallet but also color selection from a color space or explicit RGBA hex.
- Dragging a strip component UI element fails with no error message.


# Curve
- The doubling function should be available for the regular curve editor.
- Show the beats ticks in the bottom gutter as bar.beat.# format rather than floating point values.
- X-axis should show actual time based on current BPM and timebase
- Env goes from -1 to 1.  Should be 0 to 1 by default.  Needs unipolar button.
- If a voice ends in loop mode, it leaves the curve env stuck somewhere in the middle.


# Piano Roll
- Seems to use too much CPU


# Sampler
- The "Stretch" tool should be called "Time".
- The "Time" tool when, shifting the phase, shifts in the wrong direction.


# Lanes
- Dragging any of the 4 types from the lib to Lanes should work.  To make this practical the click drag from the lib must not immediately switch to the panel view of the item being clicked.

- Too much CPU.

- Remove the grip icon on a lane.  Replace it with a [+] [-] toggle icon which collapses the lane down to a thin row.  Click drag anywhere else on the lane header allows dragging it.
- Allow grouping lanes.  This requires being able to select multiple lanes with CTRL click or SHIFT drag.  The group has a name and setting it's color sets the color for all the lanes in the group.  The header for the lanes in the group are offset slightly to the right and vertical line down the left indicates their inclusion.  The [+] [-] collapse button on the group collapses the whole group.  A group can also be deactivated, deleted or moved as a whole.  The group has it's own context menu but individual lanes retain their own context menus.

- Don't allow sweep draw of sequence in Lanes view.

## Sequence clip editor
- In a sequence clip, velocity and length must use different color bars.  Must also match in seq editor.
- Put the Velocity/Length dropdown on the far right of the toolbar.


# Bugs reported by agent
- Beat Seq copy-drag. Lanes the drag passed over keep their auditioned values on the audio thread, after the commit and after Esc. The components agent confirmed the committed code does the same.
- Esc in ChordGrid and VoiceSpread. The cancel sends a Vue proxy to the audio thread, which can't copy it, so the audition stays. That code is back to its committed version.
- Esc in the frame editor doesn't revert, as before today.
- The Wavetable panel's table load, which I rebuilt today as a provisional group.
  -Undo, then redo, with the panel open loses the frame edit. Closing the panel afterwards leaves the component with no table.
  - The entry is 1.4MB, because redo has to carry the whole loaded table.
  - Undo leaves an empty eq key behind.