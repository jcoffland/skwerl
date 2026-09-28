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

# Bugs
- In alpine-dreams Clap's filter view does not react but Hat's does.
- I imported the lib component "Plucky Saw" then entered it's edit mode.  There I imported the lib comp "Wavetable Osc" and entered it's edit mode.  Suddenly everything went silent.  MIDI input now longer played any sound.  No errors in the console.  An app reload restored audio.
- Directly after editing a face with profiling on, turning off profiling stops the profile update but the boxes remain.  Toggling profiling again removes the boxes.

# WaveEditor
- In loop play mode, allow audition other audio via media browser.
- Show the "Decoding" message floating over the center of the wave view.
- Waveeditor playback head looping in wrong place after reverse+stretch.

# UI
- There should be a progress bar when loading a project.
- Setting values in ctrl's configure panel allows going beyond the port limits.  It should clamp.
- Pause and Stop click.  They should fade out over a short period but the fade should not make it into the recording.
- Add "Create Compound (CTRL-G)" to context menu with one or more comps selected in grid.

# XYPad
- Can't modulate button of XYPad.  Cannot find connection.  When hovering a connection over a UI element it should reveal it's modulation connection points.
- The face editor calls the first mapping "SOURCE", the second one "Y AXIS" and the third "AXIS 3". Is it assuming any extras in "more" are all called "axis"?  Also, there's no way to add additional targets for the others.
- Can't set x/y defaults for xypad on face.
- Modulation of X/Y via the a compound face, does not seem to work.  May not work directly either.  Dot position does not update.

# Wavetable Osc
- Phase knob clicks.

# Grid
- If the page is loaded with the bottom panel fully expanded, then lowering the bottom panel shows a blank grid because the snap fails when the grid is hidden.  This is confusing.  We need to track that the grid has not yet been snapped and snap it when the panel edge moves.  The snap should happen when the user either lets go of the panel edge or after they double click or hit the down arrow.  But not while dragging.

# MIDI In
- MIDI In channel should be in Inspector only like Piano Roll.  Should also have Omni mode.

# BeatSeq
- BeatSeq should also accept MIDI input for recording and set MIDI channel just like Piano Roll and MIDI In.  ** Maybe this should be via "bus" input, updating Piano Roll too **
- Show hover coords in top right in toolbar.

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
- Show the name of the audio file superimposed on the face's wave view in the top left.
- Pitch envelope instead of just flat pitch adjustment.

# Lanes
- Too much CPU.

- Remove the grip icon on a lane.  Replace it with a [+] [-] toggle icon which collapses the lane down to a thin row.  Click drag anywhere else on the lane header allows dragging it.
- Allow grouping lanes.  This requires being able to select multiple lanes with CTRL click or SHIFT drag.  The group has a name and setting it's color sets the color for all the lanes in the group.  The header for the lanes in the group are offset slightly to the right and vertical line down the left indicates their inclusion.  The [+] [-] collapse button on the group collapses the whole group.  A group can also be deactivated, deleted or moved as a whole.  The group has it's own context menu but individual lanes retain their own context menus.

## Sequence clip editor
- Allow editing both sequence event's velocity and length at the same time.  Velocity colors the bar along it's height showing a dimmer color above the velocity setting, length is the width.  Remove the velocity/length modes from the toolbar and lane clip view.
- Allow a seq event's length to be greater or shorter than the grid size.  Snap to grid works the same but ALT allows free placement.  Overlapping cuts the overlapped events.
- Add a randomize dialog that opens on the "random" button.  It has the following options:
  - Mode:     Random, on/off, keep   (Default random)
  - Length:   Random, grid   (Default grid)
  "keep" only randomizes already existing events.
  "on/off" randomly sets
