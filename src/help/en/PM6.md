Six PM operators on the DX7's 32 algorithms, playing DX7 presets.  A preset --
its algorithm, an envelope per operator, keyboard and velocity scaling, the LFO
and the pitch envelope -- lives in a file, a `.skwerl-pm6` or a DX7 `.syx`, not
on knobs.  The presets it plays are its banks, one each.

Open a preset with the folder on the face or in the panel; a DX7 `.syx` fills a
bank per preset.  The panel's pencil edits the preset on show.

## input.note

Pitch, gate and velocity.  Velocity reaches each operator through its own
sensitivity, and the key sets its keyboard scaling.

## input.bank

Picks a bank for each note, **0** to **1** across them.  Unwired, the bank on
show plays.  A note keeps its preset until it ends.

## input.bright

Moves every modulator's level by this many DX7 steps, about 0.75dB each: up
opens the preset, down darkens it.  Carriers are left alone.

## output.audio

Mono, on both channels.  One carrier at full level is about -12dB, and carriers
add, so a preset with several is louder.

## state.preset

- The bank on show: its name, its number, and the preset it plays with its
  algorithm.
- **‹ ›** step through the banks.
- The **folder** opens a preset into the bank on show; dropping one from the
  library does too.
- **Click** to open the panel.
