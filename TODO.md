# Engine
- Save to cloud

# Audio Components
+ Chorus
+ Step Quantizer
- SoundFont player
- Arp
- EQ component with multiple filters

# Sampler
- Sample banks
- PSOLA
- Grain spatial effects (3D reverb, etc.)
- Root key setting and key tracking.

# Curve
- Shift should temporarily disable snap
- X-axis should show actual time based on current BPM and timebase

# Beat Seq
- Change SHIFT sweep mode to a mode toggle.
- Shift + mouse to select region.  Select copy, cut, paste, drag.
- Horizontal zoom & pan.

# Audio editor
- In loop play mode, allow audition other audio via gallery.

# Library
- Delete key to delete item(s) but deselect grid items on lib selection.

# Bugs
- In alpine-dreams Clap's filter view does not react but Hat's does.
- Waveeditor playback head looping in wrong place after reverse+stretch.

# WaveEditor
- Show the "Decoding" message floating over the center of the wave view.

1. Both StereoScope and Analyzer show nothing before the play button is pressed.  They should show empty views.
2. Both panel flashing problems are still there.  The code needs to decide which to show the Inspector or Panel view before switching.  Sizing the panel view may be a two step process but it should not display to the user until it's sized right.  Remove any ugly hacks you added.  None of them have worked.  Also, don't add new ugly hacks.  This needs to be solved cleanly.