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
- Multi-stage allpass filter like serum 2's diffusor: cutoff, res, drive, stages, pan + visual
- Crossover 2 or 3 splits high, mid & low freqs.
- PZ SVF (pole-zero state variable filtering)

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

# XYPad
- Can't modulate button of XYPad.  Cannot find connection.  When hovering a connection over a UI element it should reveal it's modulation connection points.
- The face editor calls the first mapping "SOURCE", the second one "Y AXIS" and the third "AXIS 3". Is it assuming any extras in "more" are all called "axis"?  Also, there's no way to add additional targets for the others.
- Can't set x/y defaults for xypad on face.
- Modulation of X/Y via the a compound face, does not seem to work.  May not work directly either.  Dot position does not update.

# BitCrush
- Add a visualization of the transform.

# Wavetable Osc
- Phase knob clicks.

# Reverb
- Convolution reverb needs a default.

# Distortion
- Initially says "default".  After loading a WT it says nothing.
- "os" resets on every reload.
- The activation range only shows in single frame mode.

# Face editor
- Allow coloring labels, icons, ctrls, frames in the face editor.  Color chooser offers a base color pallet but also color selection from a color space or explicit RGBA hex.

# Seq Editor
- BeatSeq should also accept MIDI input for recording and set MIDI channel just like Piano Roll and MIDI In.
- Add a randomize dialog that opens on the "random" button.  It has the following options:
  - Mode:     Random, on/off, keep   (Default random)
  - Length:   Random, grid   (Default grid)
  "keep" only randomizes already existing events.
  "on/off" randomly sets

# Lanes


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
### Lane View
### Curve editor
### Toolbar
### Mouse and keyboard
# Map, Curve & Wavetable Frame editors

## Sequence clips
### Lane View
### BeatSeq Face
### Toolbar
### Mouse and keyboard


I've been thinking about a new feature that needs more fleshing out.  The idea is that a Skwerl project already defines a kind of interface by adding IO components like MIDI In and Audio Out.  This is similar to a VST plugin.  It would be nice to be able to use existing projects inside other projects, for example, as instruments, FX processors or note processors based on their implicit interface.  The complication comes when you consider modulation parameters, visuals or a UI.  Of course, all of this can be defined by creating a component with a face but that can be tedious and to develop the component you need to connect it up to something.  So I'm thinking about several things related to this.  One, a project could also optionally define a face for itself.  Skwerl could also automatically generate a face or a component based on a project.  There could be different layout automatic methods.  It would also be useful improve the panel view for compounds or even make the panel view editable.  Then it would be convenient to have a special type of component that provided a consistent interface for say an instrument, i.e. a comp with MIDI in and Audio out, that allowed dropping in one or more implementations that could be switched live by change the bank selection.  Similarly a FX processor could be swapped this way.  It would be pretty boring though if this component just showed a blank face.  It would be very helpful to be able to browse the media library and audition different instruments/projects with such a component.  However, I don't want to overly complicate things so this needs more thought and an elegant solution.  Not a lazy solution but a clean and well thought out one.
