# Engine
- Save to cloud

# UI
- Dynamic components (e.g. ports can change, disable knobs, change size)
- Slider
- Easier editing of component layouts

# Audio Components
- 8 to 1 Signal selector
- 1 to 8 Signal switch
- 2 to 1 fader
+ Chorus
+ Step Quantizer
- SoundFont player
- ChordMaker: Incoming notes are automatically turned into chords
- Arp

# Sampler
- Sample banks
- PSOLA
- Grain spatial effects (3D reverb, etc.)

# Curve
- Shift should temporarily disable snap
- X-axis should show actual time based on current BPM and timebase

# Library
- Face editor should be in new panel under the graph and right of the left-hand panel.

# Comment
- Support markdown tables

# Automation
- Tooltip over the preview should show the lane label
- Label text editor in the dialog does not work
- Points on different lanes can be very close. There should be a gap.

# Bugs
- Breadcrumb line changes height when entering a component.
- Curve preview did not update in browser after being overwritten
- Changing the size of the left panel messes up the graph mouse position.
- Its not possible to remove a modulation from a slider.  Slider captures mouse event.  It should have a connector at the top of left not in the middle.
- Mouse wheel zooms the whole browser min many different places.  It needs to be captured and blocked everywhere.  Mouse wheel zoom must only apply where it's needed in the app.
- When dragging a point in the curve editor after releasing the mouse it briefly flashes back to the original position before going back to the dragged position.