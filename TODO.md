# Engine
- Voice stacking
- Kill function resets all components
- WASM

# UI
+ Recording dialog
+ Show current play/record time
- Compound components
- Dynamic components (e.g. ports can change, disable knobs, change size)
- Component and project library
- Save to cloud
- Slider
- CTRL-C to copy, CTRL-V to paste

# Audio Components
+ Comment box
- Signal selector
- Signal switch
- Value knob

+ Chorus
+ Quantizer
+ Automation lane

# Sampler
* Load/save samples
* Trigger samples by note
- PSOLA
- Grain spatial effects (3D reverb, etc.)


# Bugs

- MIDI connection dialog
  - Menu only shows component type names.  All comps of same type have same name.
  - Submenu can go off the bottom of the screen.
  - MIDI mappings currently don't work when editing a sub graph.

- Graph editing
  - Often when I drop a new component it doesn't stay.  Some times it will even disappear twice before the drop works.  This seems to only happen after a recent reload.  Is there a race condition in the component drop?  I'm definitely dropping the comp in a valid location.

- Filter
  - Display should show current value not just the knob set value.
