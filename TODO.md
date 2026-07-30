# Engine
- Voice stacking
- WASM
- Save to cloud

# UI
- Dynamic components (e.g. ports can change, disable knobs, change size)
- Slider
- CTRL-C to copy, CTRL-V to paste
- Easier editing of component layouts
- Allow mapping different UI elements on compound face (e.g. slider->knob)

# Audio Components
- 8 to 1 Signal selector
- 1 to 8 Signal switch
- 2 to 1 fader
+ Chorus
+ Quantizer
- SoundFont player

- Mixer
  - Drop MixPan4
  - Add solo button and passthrough signal to GainPan
  - Create compound mixers from GainPan

- PianoRoll
  - Scale selection prevents adding or moving notes off scale.
  - Scale selection darkens off scale rows and notes.

# Sampler
- Sample banks
- PSOLA
- Grain spatial effects (3D reverb, etc.)

# Library
- Ask before overwriting

# Bugs
- PianoRoll
  - All of the marker tooltips say "playhead"
  - After moving the markers they are not drawn in the correct position when the audio engine is off.
