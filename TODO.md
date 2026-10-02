# Engine
- Save to cloud
- MIDI generation via sand boxed JS programs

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
- Allow drawing a pitch envelope instead of just flat pitch adjustment.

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

# BitCrush
- Add a visualization of the transform.

# Wavetable Osc
- Phase knob clicks.

# MIDI In
- MIDI In channel should be in Inspector only like Piano Roll.  Should also have Omni mode.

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

# Piano Roll
- Seems to use too much CPU

# Lanes
- Too much CPU.




# Lanes & Clips Refactor Review
## Lanes
### Face
### Toolbar
### Lane editing
### Mouse and keyboard

## Note clips
### Lane View
### PianoRoll Face
### Toolbar
### Mouse and keyboard

## Sample clips
### Lane View
### Sampler Face
### Toolbar
### Mouse and keyboard


## Curve clips
- Control points on edges are cutoff.
- Control point circles are too big.

### Lane View
### Curve Face
### Toolbar
### Mouse and keyboard
# Map, Curve & Wavetable Frame editors


## Sequence clips
- BeatSeq should also accept MIDI input for recording and set MIDI channel just like Piano Roll and MIDI In.  ** Maybe this should be via "bus" input, updating Piano Roll too **
- Show hover coords in top right in toolbar.

- Allow editing both sequence event's velocity and length at the same time.  Velocity colors the bar along it's height showing a dimmer color above the velocity setting, length is the width.  Remove the velocity/length modes from the toolbar and lane clip view.
- Allow a seq event's length to be greater or shorter than the grid size.  Snap to grid works the same but ALT allows free placement.  Overlapping cuts the overlapped events.
- Add a randomize dialog that opens on the "random" button.  It has the following options:
  - Mode:     Random, on/off, keep   (Default random)
  - Length:   Random, grid   (Default grid)
  "keep" only randomizes already existing events.
  "on/off" randomly sets

### Lane View
### BeatSeq Face
### Toolbar
### Mouse and keyboard
