Adds the voices of its input together into one, so what follows runs once
instead of once per note.

This is where per-note work stops and the shared tail begins: a delay or a
reverb after it runs once, and the same component before it holds a copy of
its state for every voice slot -- a Delay is 4 MiB of delay line per slot.

Set `mode` first.  It decides how wide everything downstream is.

## input.audio

The audio to collapse.  Every sounding voice is added in.

A one-voice source wired here is added ONCE, not once per voice -- otherwise a
mono part would climb by the number of notes held elsewhere in the project.

## input.gain

Trim on the sum, **0** to **2**.  One level on the whole sum, not per voice.

The number of notes held is never divided out: dividing by it would pump as
the chord changes.

## input.mode

- `all` -- every voice into one.  What follows is mono.
- `stack` -- each stack group into its first voice, one level narrower.

Both scale the sum down for the copies they fold.

## output.audio

The sum, with `gain` and the fold compensation already in it.

Disabling this does not give the polyphony back: what follows is still as
narrow as `mode` says, so all but the first voice of each group is dropped.
