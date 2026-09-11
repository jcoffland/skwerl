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
- Allow dragging file(s) to a different directory.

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

# Media browser
- Saving or opening anywhere should open the media browser in the correct location.  Saving should allow creating directories.
- The media browser should have icons at the top like the library side panel does that filter what file types are displayed.  When opening a file the correct file types should be pre selected.
- Remember where the user was and what folders were open.

# XYPad
- Can't modulate button of XYPad.  Cannot find connection.  When hovering a connection over a UI element it should reveal it's modulation connection points.
- The face editor calls the first mapping "SOURCE", the second one "Y AXIS" and the third "AXIS 3". Is it assuming any extras in "more" are all called "axis"?  Also, there's no way to add additional targets for the others.
- Can't set x/y defaults for xypad on face.

# Piano Roll
- Snap step should allow 1/2 and whole note.  Dot should be larger.
- Dragging the select box should (un)select notes in real-time.
- It should be possible to adjust the select area from it's edges.  Show the correct mouse pointers.
- Set loop region should be one operation on the undo stack.

# Wavetable Osc
- Phase knob clicks.

# Sampler
- BUG: Repitching by key on the Sampler is not working.  Maybe the formant input broke it.
- Noise at end of Sampler clip in sampler-test in all modes but repitch


- Add "Copy" to context menu.


- I want to explore an idea.  It's a PITA to wire freq, gate and velocity for a note source.  But really all three could be encoded on one line.  The idea is that the freq going from 0 to it's freq value is the gate and can be held for the note duration.  Currently, when two of the same note follow each other immediately, a single sample zero is inserted in the gate signal to mark the new note.  Instead of this, a negative value could be inserted to represent the note velocity.  If velocity is zero then the note is simply not emitted.  This would require rewiring a lot of existing projects and compounds but it would really make things simpler for the user.  Do you see any problems with this idea?



- If the page is loaded with the bottom panel fully expanded, then lowering the bottom panel shows a blank grid because the snap fails when the grid is hidden.  This is confusing.  We need to snap the grid to what the view would be if the panel were back in it's not fully expanded position.