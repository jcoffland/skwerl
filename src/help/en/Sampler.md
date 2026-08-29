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

Read only where something is wired; unwired the sample plays at `speed`
alone.

Wired, it is a pitch against `root`, and the ratio of the two
multiplies the read rate: the play head in `repitch`, the grains alone
in the grain modes.

## input.gate

A rising edge starts a run and `play` says what follows; a wired
`position` overrides both.

Unwired it runs while the voice is active, so a sample plays on its
note, and the falling edge is the voice going idle, not the key
lifting.

## input.play

What follows the rising edge.

- `trigger` -- runs to the end whatever the gate does after
- `one-shot` -- runs to the end, or stops on the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward then backward until the falling edge

The run is measured from the gate edge and not from the song, so a loop
follows the note rather than the bar.  Under a negative `speed` the
first three run from `end` back towards `start`; `bounce` starts
forward either way.

## input.mode

Which reader runs.

- `repitch` -- one interpolated read at the play head
- `granular` -- eight reads through the region, faded over `grsize`
- `stretch` -- the same eight, each lasting `grsize` over `speed`

None of the three separates pitch from rate -- `speed` moves the pitch
in all of them, `stretch` included -- and the grain modes are not level
matched: `granular` at `density` **1** measures **9dB** hotter.

## input.window

The fade a grain opens and closes with: `hann` a raised cosine, `tri`
straight sided.  Read by the grain modes only.

## input.speed

The read rate, and the pitch with it: **1** is the sample as recorded,
**2** an octave up and half as long, **-1** backwards from `end`.

At **0** the head stops.  In `repitch` the output is then the one
sample it is parked on -- a constant, not silence; `granular` leaves
the grain envelope running, and `stretch` freezes both.

## input.position

Wiring anything here takes the play head over: `gate`, `play` and the
run they describe take no part, and the head is where this says whether
a note is held or not.  **0** to **1** spans the region, not the
buffer.

## input.root

The note the sample already plays at, so `freq` has something to be an
interval from; **60** is C4.

Read only where `freq` is wired, and set wrong it transposes every note
by the same error -- a tuning problem that looks like a bad sample.

## input.grsize

How long a grain lasts, in seconds.  The eight sit an eighth of this
apart, ahead of the play head.

A `stretch` grain lasts this divided by `speed`, a `granular` one lasts
this whatever `speed` is: the whole difference between the two modes.

## input.density

How many of the eight grains run: this times **8**, rounded down, never
fewer than one.

Level follows it as the square root of the grain count -- the
normalization is there, it just does not reach unity.

## input.start

The near edge of what is played, as a fraction of the whole buffer.

For a paged sample it and `end` are the only trim there is, and they
decide whether one glitches: a region inside the resident window -- 32MB,
**87 seconds** of stereo at 48k, twice that in mono -- is pinned whole
and cannot miss a read; a longer one is streamed and can.

## input.end

The far edge.  See `start`.

Below `start` it is taken as `start`, and a region of no length is
silence rather than a region played backwards.  Backwards is `speed`'s.

## input.jitter

Moves a grain's start by up to this much of the region either way,
redrawn each time that grain restarts.

It is a fraction of `start`..`end` and not of the grain, so at **1** a
grain lands anywhere in the region.

## input.pitchjit

Added to a grain's read rate when it restarts, up to this much either
way -- a rate, not an interval: at `speed` **1** the range is **0** to
**2**.

In `granular` it jitters around `speed`, so under **1** it reaches past
zero and those grains play backwards; in `stretch` it jitters around
`freq`'s ratio instead and `speed` never drives it negative.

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

## input.reset

Clears what was recorded.  What was loaded comes back rather than
leaving silence.

## output.audio

The sample, at whatever `speed`, `mode` and `density` leave it at; the
grain modes are not level matched with `repitch`.

## state.waveform

The buffer, with the region between the green and the red edge the part
that plays.

- **Drag** across the plot to set the region, both edges in one undo step; either edge drags alone.
- **Drop** a sample or a recording on it to load it.
- **The folder icon** opens the library gallery, which auditions each sample as you move; closing it restores what was there.

Given a panel, or made large enough on the grid (**560** by **150**
pixels), it becomes the wave editor: transport, destructive tools, load
and save, and an info button reporting peak, RMS and root key.  Its
edits leave the library item untouched, and one undo takes them off.

## state.position

Where each voice is reading, as a fraction of the whole buffer, in that
voice's own colour.  Voices on the same position collapse into one
line, so a chord that started together draws one.

A finished run keeps its head where it stopped.
