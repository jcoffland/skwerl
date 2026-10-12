A Phase Gen and a Wavetable already wired together: a stack of
single-cycle frames read at whatever pitch `freq` is given, with `index`
sweeping the stack and up to 63 detuned copies summed per channel.

The big oscillator, and the expensive one -- cost is lanes x channels x
samples, so `unison` is the first number to look at when the CPU meter
climbs.  Reach for Oscillator instead where one of four analytic waves
will do.

Wire `freq`, then load a table: click the display to browse, or drop one
onto it from the library.  Until then the built-in default is four
frames -- sine, triangle, square, saw -- so `index` at **0**, **33%**,
**67%** and **100%** are those four and everything between is a blend.

`freq`, `gate`, `fm`, `sync`, `retrig`, `stereo` and `lin/exp FM` are the phase
half.  Everything else is the table.

## input.gate

With `retrig` on, a rising edge restarts the phase, and the reset pulse
reaches the Wavetable's own gate with it, so a note puts every unison
lane back onto the master phase.  Off, the default, both free-run across
notes; a tempo `sync` still restarts them.

The ramp alone could not say: 0.9 to 0.0 reads exactly like an ordinary
0.1 step.
