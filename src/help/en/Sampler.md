Plays a sample: one interpolated read per voice under a play head each
voice owns, or a cloud of grains over the same buffer.  It is also
where a recording is made.

Get a sample in first: the folder icon opens the library, a dropped
sample or recording loads it, REC records one.  Then `mode`, which
decides whether the four knobs on the right do anything.

Five minutes or less is held whole; a longer sample is paged to disk
instead and cannot be edited.

## input.audio

The audio a take is recorded from, read only while `rec` is on and only
from the lowest sounding voice.

None of it reaches the output -- though a disabled Sampler passes it
through, as every bypassing input does.

## input.freq

Read only where something is wired; unwired the sample plays at the
pitch it was recorded at.

Wired, it is a pitch against `root`, and the ratio of the two
multiplies the read rate: the play head in `repitch`, the grains alone
in the grain modes -- which is why only there does it transpose without
also changing how long the sample takes.

## input.note

The note to play, on one wire: gate, pitch, velocity and pressure
together.

A single lane will do as well -- a bare gate from a `Button`, a pitch
from a `Freq Knob` -- and then the other three rest at **0**, since one
port takes one source.  `Note Join` is how several are put together.

A note with no pitch -- a bare gate, a sequence's hit -- plays the sample
at the pitch it was recorded at.

## input.play

What follows the rising edge.

- `trigger` -- runs to the end whatever the gate does after
- `one-shot` -- runs to the end, or stops on the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward then backward until the falling edge

The run is measured from the gate edge and not from the song, so a loop
follows the note rather than the bar.  With no `note` wired, `loop` and
`bounce` run locked to the song instead, and `trigger` and `one-shot` wait for
one.  Under a negative `speed` the
first three run from `end` back towards `start`; `bounce` starts
forward either way.

## input.mode

Which reader runs.

- `repitch` -- one read at the play head, `speed` the pitch with it
- `granular` -- a cloud of grains `grsize` long over the head
- `stretch` -- grains locked to the period `root` declares
- `spectral` -- analysed into bins and resynthesised

All but `repitch` separate pitch from rate: `speed` moves the play head
and nothing else, `freq` plays it, and `speed` **0** is a freeze.

`stretch` locks the grain to one period, so the seam falls where the
waveform repeats -- it reads the sample out as a wavetable, and it is
only as good as `root`.  `spectral` holds a sustained tone together
where grains smear it, and smears a drum hit where grains keep it: the
two are worth having for opposite material.  It is the dearest of the
four and the only one with latency.

## input.window

The fade a grain opens and closes with: `hann` a raised cosine, `tri`
straight sided.  Read by the grain modes only -- `repitch` and
`spectral` have no grains.

## input.speed

How fast the play head runs: **1** is the sample as recorded, **2**
twice as fast, **-1** backwards from `end`.  In `repitch` it is the
pitch with it; the grain modes hold the pitch and change only the rate.

At **0** the head stops.  `repitch` is then the one sample it is parked
on -- a constant, not silence -- and the grain modes go on sounding
where they stand, which is the freeze.

## input.position

Wiring anything here takes the play head over: `gate`, `play` and the
run they describe take no part, and the head is where this says whether
a note is held or not.  **0** to **1** spans the region, not the
buffer.

## input.root

The note the sample already plays at, so `freq` has something to be an
interval from; **60** is C4.

Set wrong it transposes every note by the same error -- a tuning
problem that looks like a bad sample.  `stretch` reads it whether or
not `freq` is wired, and wrong there it also buzzes: the grain is one
period of what this claims, so a wrong claim puts the seam somewhere
the waveform does not repeat.

## input.grsize

How long a grain lasts, **1ms** to **1s**.  Long is a smear, short is
a texture, and below about **20ms** the grain rate is itself a pitch --
which is why the knob is geometric, so that bottom decade gets a third
of the travel instead of a hundredth.

Read by `granular` only.  `stretch` takes its grain length from the
pitch being played instead, which is what separates the two modes, and
`spectral` has no grains at all.

## input.density

How many grains overlap, **1** to **8** -- never fewer than two in
`stretch`, which needs a pair to cross fade.

More is smoother and blurrier, fewer is grainier.  Level does not
follow it: the overlap is normalized out, so the knob changes the
texture and not the volume.

## input.start

The near edge of what is played, as a fraction of the sample's loop -- the
play region set in the sample editor, one time round at the song's tempo --
or of the whole buffer where it has none.  A loop longer than its audio is
silence past the end.  Drawn green on the face, and `end` red.

For a paged sample it and `end` are the only trim there is, and they
decide whether one glitches: a region inside the resident window -- 32MB,
**87 seconds** of stereo at 48k, twice that in mono -- is pinned whole
and cannot miss a read; a longer one is streamed and can.

## input.end

The far edge.  See `start`.

Below `start` it is taken as `start`, and a region of no length is
silence rather than a region played backwards.  Backwards is `speed`'s.

## input.jitter

Moves a grain's start by up to this much either way, redrawn each time
that grain restarts.  It is a time, so what it sprays over does not
change when `start` or `end` is dragged; past the region it wraps.

A little of it -- **2ms** -- is what keeps a `granular` stretch from
cancelling: away from `speed` **1** the grains sit a fixed distance
apart in the sample, and on a tonal one that distance is a phase.  It
costs level, grains that do not line up summing to less than grains
that do.

## input.pitchjit

Detunes each grain when it restarts, up to this many semitones either
way.

It is an interval and not a rate, so it is symmetric about the pitch
the grain would have played and never reverses one.

## input.formant

Moves the sample's tone colour without moving its pitch, in semitones:
up makes it smaller and thinner, down bigger and darker.

`spectral` moves it inside the transform and holds to the full range.
The other three set pitch by how fast they read, so the colour is only
separable by resynthesising: past about **7** either way the note
starts losing its fundamental, and at **12** it is an octave up.

Off it costs nothing.  Away from **0** it stays engaged until the note
ends, since switching mid-note would splice the audio.

## input.spread

Pans a grain across the stereo field when it restarts, up to this much
either way.  At **0** every grain is centred and the output is what it
would be without it; at **1** a grain can land hard left or hard right.

The near channel keeps its level and the far one falls away as the
square of the distance, so spreading a cloud does not quieten it.  On a
mono sample this is what makes the cloud wide; on a stereo one it is a
balance, so a hard-panned grain drops the other channel's audio.

Only the granular modes have grains -- `repitch` ignores it.

## input.rec

Records the audio input into the buffer.  It latches -- press once to
start, again to stop, and stopping is what keeps the take.  It needs a
sounding voice; with no note held there is nothing to read.

What is kept becomes an ordinary sample of its own in the project,
appended to what was loaded and bounded by the disk -- unless `dub`
says to record over it instead.

Playback goes on running, but not on what was loaded: the take gets a
window of its own, so the old audio is silent until the take is kept
and reloaded.

## input.dub

REC's other half: with this on when REC goes down, the take starts at
the TOP of what is loaded instead of after it, and what is already
there is added to what comes in.  It does nothing on its own -- REC is
what records.

Held down past the end of the loaded audio it just records, there being
nothing left to add to.  Turn it off mid-take and the rest of the pass
replaces rather than adds.

A sample too long to hold -- over **five minutes** -- is not on the
audio thread to add to, and REC over one starts a take of its own and
says so.

## output.audio

The sample, at whatever `speed` and `mode` leave it at.  All three
modes are level matched: a sample peaking at **1** comes out peaking at
**1**, whatever `density` is set to.

## state.waveform

The buffer, with the region between the green and the red edge the part
that plays.

- **Drag** across the plot to set the region, both edges in one undo step; either edge drags alone.
- **Drop** a sample or a recording on it to load it.
- **The folder icon** opens the library gallery, which auditions each sample as you move; closing it restores what was there.

Given a panel it becomes the wave editor: transport, destructive tools,
load and save, and an info button reporting peak, RMS and root key.  Its
edits leave the library item untouched, and one undo takes them off.
A component on the grid stays the plot however large it is made.

## state.position

Where each voice is reading, as a fraction of the whole buffer, in that
voice's own colour.  Voices on the same position collapse into one
line, so a chord that started together draws one.

A finished run keeps its head where it stopped.
