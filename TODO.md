# Engine
- Save to cloud

# Audio Components
+ Chorus
+ Step Quantizer
- SoundFont player
- Arp
- Vocoder
- Spectral filter - filter with wave tables across the freq spectrum

# Sampler
- Sample banks

# Curve
- X-axis should show actual time based on current BPM and timebase

# Beat Seq
- Change SHIFT sweep mode to a mode toggle.
- Shift + mouse to select region.  Select copy, cut, paste, drag.
- Horizontal zoom & pan.

# Library
- Delete key to delete item(s) but deselect grid items on lib selection.
- Show file time on saved files in the lib.
- Allow dragging file(s) to a different directory.

# Bugs
- In alpine-dreams Clap's filter view does not react but Hat's does.
- Waveeditor playback head looping in wrong place after reverse+stretch.

# WaveEditor
- In loop play mode, allow audition other audio via gallery.
- Show the "Decoding" message floating over the center of the wave view.
- Add undo/redo buttons
- Fade curve handle shows wrong mouse icon.

# Filter SVF
- "type" drop down is not wide enough in panel view.  Should be about 120px.

# Delay
- Add keep pitch feature.

# Filter
- Should Filter just be a mode of SVF or should it get it's own viz?

# UI
- Help text should be selectable/copyable.
- Block the browser's context menu.  Only show app's context menus.
- Use different color schemes for Oscillators, Envelopes & Distortion/Shaper.


# Wavetable / Distortion / Curve

- Are Shaper & Map redundant given Harmonic Distortion?

# Piano Roll

# Voice Sum
- A deactivated Voice Sum only allows one voice through.


# General

- The Open & Save icon buttons should be the first on the toolbar for all the panel views.  Undo/redo come next. (But leave Piano Roll alone)

- Undo/redo handling, key focus and vis updates on changes need to be handled consistently across all of the components and the app.  Where are there discrepancies?  Where is the adhoc code that should be generalized?

- I want to expand the help system.  Currently, only Inspector and Palette show help.  I want to remove those help panels and instead add a global help panel on the right hand side that can be resize and even closed.  This new panel has the same height as the library panel but on the right hand side.  When the panel is open help comes up automatically for the UI elements and components which have help.  I also want to extend the help system to other parts of the UI.  This way things like the Piano Rolls toolbar or the App's main toolbar or even the status bar can have help.  This means extending the help URI scheme to include these other things.  In the HTML, elements should include a data attribute carrying the help ref.  These attributes should be added to components and UI elems too.  The help system looks of the ref and displays the help.