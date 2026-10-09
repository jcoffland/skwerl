A wavetable oscillator: a stack of single-cycle frames read at the pitch of a
phase ramp, with `index` sweeping the stack and up to 63 detuned copies summed
per channel.

The signal half of an oscillator, so there is no `freq`: wire a Phase Gen into
`phase`, or a Sync Phase for an LFO.  The shipped Wavetable Osc and LFO are
those pairs made up.

Load a table first: click the display to open the panel and browse there.

## input.phase

The ramp, 0 to 1 per cycle, one per channel, from a Phase Gen or a Sync Phase.
Its rate is the pitch, and picks the band-limited copy read -- see `smooth`.
Wire-only; unwired it reads 0.

A ramp running *backwards*, from a negative frequency or through-zero FM, is
read as a restart on every sample.

## input.pm

Added to the phase before the read, in cycles: **0.25** is a quarter turn.  One
value for both channels.

Modulation fast enough to push the phase backwards reads as a restart, which
puts every lane back onto the master phase -- coherent instead of detuned, and
several dB louder.

## input.gate

Resyncs the unison stack: a rising edge puts every lane back onto the master
phase, so a note starts the same way every time.

Wire it to the phase producer's `reset`, not to the note gate -- a Phase Gen
pulses `reset` for a tempo sync as well as a note.

## input.index

Where in the frame stack to read: **0** the first frame, **100%** the last, the
two nearest blended between.

A held `index` is much cheaper -- the frame pair is morphed up front and, on
more than one lane, read by the SIMD kernel.  A curve or an envelope gives that
up.

## input.unison

Detuned copies of the read, per channel.  The knob counts pairs and the stack
is **2n + 1**: **0** is one lane, the top of the knob **63**.

Cost is lanes x channels x samples: the first number to look at when the CPU
meter climbs.

Moving it glides onto the new stack over **100ms** rather than snapping: a lane
set is not a continuous thing, and stepping it clicks.

## input.detune

How far apart the stack is spread, in cents: lanes run from minus to plus this,
so it is the half width, not the total.  Under `octave` and `fifth` it is the
spread within the ladder.

Decorrelating the lanes takes time, so at a low `phspread` a short, wide-stacked
note is a loud one.

## input.drift

How far each lane wanders around its own detune, in cents.  Every lane drifts
at its own slow rate, so the stack never settles into one shape -- which is
what a real ensemble does and an exactly-detuned one never does.

Sub-audio, and not a modulation source: the rates are fixed, and what this
gives is a stack that will not hold still.

## input.spread

How the detunes are laid out.  Like `width`, in pairs outward from the first
lane, so the first lane is the root and a lane detuned up is panned with its
pair -- pitch and image go the same way.

- `even` -- evenly over the range, one pair per step
- `center` -- squared, so pairs cluster near the middle
- `random` -- a fixed scatter, the same every time, panned independently
- `octave` -- octaves alternating up and down
- `fifth` -- root, fifth, octave, octave and a fifth

Every mode reaches the full `detune` either side; what differs is where the
lanes between the extremes sit, so a small stack tells them apart less than a
large one does.

The last two are interval stacks, an organ rather than a supersaw.  `fifth`
climbs instead of pairing.  Both cycle every **4** octaves -- `fifth` from the
ninth lane, `octave` from the tenth -- so past that a new lane doubles a lower
one.

## input.width

How far the stack is panned apart.  Lanes go outward in pairs from a centred
first lane, equal power: at **0** every lane is dead centre, at **100%** the
outermost pair is hard left and right.

At `unison` **0** it does nothing.

## input.phspread

Where in the cycle each lane starts, as a fraction of a fixed set of offsets.
Spread all the way by default; **0** starts every lane together.

It is a level control that does not look like one: n coherent copies summed at
the stack's **1 / sqrt(n)** come out `sqrt(n)` hot -- a 63-lane stack at **0**
peaks **17dB** over one lane at the onset and **-4dB** spread, and nothing after
the oscillator can undo it.  It settles either way as the detune pulls the lanes
apart, so **0** is a transient, not a trim.

The offsets are a fixed set, so full spread is still the same sound every time.

Three of the first four offsets land within **0.5%** of a cycle, so on a 5-lane
stack **100%** is *louder* than **50%**.

## input.bank

Which bank's table each voice plays, **0** to **1** split evenly between them:
with four, **0** up to **0.25** is the first and **0.75** up to **1** the last.
Per voice, read once a block, so velocity or a note's own modulation can choose
a table.  Wire-only; unwired, the bank on show plays.

A voice switched mid-note crossfades over **10ms**; one starting a note cuts
straight over.

## input.bipolar

Off, the output is mapped to **0**..**1** instead of **-1**..**1**: halved and
lifted, the same wave either way, which is the form a modulation target wants.

## input.smooth

Picks the band-limited copy of the table from the phase increment, one per
unison lane: the faster the ramp climbs, the fewer harmonics it carries.

Off, the longest copy is read at every pitch -- **512** harmonics for a
**2048**-sample frame, so at 48kHz anything above **47Hz** aliases.

## output.signal

The audio, one channel per channel of the phase bus, with `bipolar` applied.

Level is not fixed and nothing trims it -- see `phspread`.

## state.wave

The table as a waterfall, receding up and to the right, with the frame each
sounding voice is reading drawn over it in its color.  It shows the shape,
never the detail.

- **Click** it to open the panel, or in the panel to open the browser -- as does the folder in the corner.
- **Click** an entry in the browser to select and audition it; only Load commits.
- **Drop** a wavetable on it from the library to load with no browser at all.

On the grid it shows the bank playing -- the newest note's, where `bank` is
wired -- and otherwise the bank on show, which is what the panel always shows.
Loading loads into the bank drawn; the banks themselves are in the panel.

Only the table's identity is stored, so the project never carries the samples.
Frame size comes from the WAV's `clm ` chunk, or the first of 2048, 4096, 1024,
512, 256, 128 and 64 that divides evenly.
