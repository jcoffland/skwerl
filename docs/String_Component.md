# The String and the Pickup

A plucked or struck string, and the magnetic pickup that makes one electric.
Two class components and one library compound wiring them into a guitar.

## Why it splits this way

The plan is a DFS over dependencies with a visited set
(`BufferEngine.compile`), so a feedback wire in a patch gets a whole block of
delay -- 2.9ms, a minimum loop frequency of 344Hz and nothing sample-accurate.
**A string's loop therefore has to live inside one class node.**  Everything
feedforward does not, and should not:

| where | what |
|---|---|
| `StringModel` (3x2) | the delay loops, the losses, the dispersion, tension, the bridge |
| a patch cable | the excitation, and an amplifier's output fed back in |
| `Pickup` (2x2) | position comb, coil aperture, the differentiator, resonance, the field |
| a library compound (4x2) | noise -> envelope -> filter -> String -> Pickup |

That split is also the answer to "what about a bass, an acoustic, a clav".  The
*instrument* is a compound; the *string* is a component.  A different excitation
and a different loop setting is a different instrument, and for a body -- which
an electric guitar does not have -- commuted synthesis folds the body's impulse
response into the excitation the media library already holds, instead of putting
a resonator on the output.

## The string

One polarization is `algo/StringLoop.js`: an allpass-interpolated fractional
delay closed through a loss one-pole and four first-order allpasses.

 - **`decay`** is the fundamental's T60 in seconds, and the round-trip gain
   comes from it directly: `exp(-ln1000 / (T60 * f0))`.  Measured within 2% over
   0.5-5s.
 - **`bright`** is the loss one-pole, set as a CORNER in Hz the way every other
   damping control in the project is, with its maximum mapped to exactly a
   bypass.  Its DC gain is 1, so it takes the top off the tail without touching
   what `decay` promises -- the same design as the FDN's damping, and for the
   same reason: nothing normalizes anything, so the bands stay independent.
   Note that a dark string is a SHORT string: once the corner approaches the
   fundamental, the filter's own loss there is most of the round trip, so at
   220Hz with the corner at 200Hz the note is gone in 80ms whatever `decay`
   says.  That is physics, not a bug, but it is why `decay` is specified with
   the filter bypassed.
 - **`stiff`** is the dispersion, which is what makes a steel string's partials
   run sharp of the harmonic series.  See the traps: the coefficient is derived
   from the loop length, not set directly.
 - **`pos`** injects the excitation at a POINT (`FracDelay.inject`), so the wave
   heading for the near end comes back inverted a round trip of that much later.
   That comb nulls every 1/pos'th partial -- pluck at the middle and the even
   ones are gone, which is what a real string does.
 - **`tension`** shortens the loop with the envelope, so a hard pluck starts
   sharp and settles -- up to about a semitone at the top of the range.
 - **`mute`** is the T60 that replaces `decay` once the gate falls, because
   lifting a finger damps a string.  A voice that has never been gated has no
   release to damp and rings for its decay time, so an excitation patched in
   with no gate still works.

`live` is set while the loop still holds anything.  Without it the voice is
taken while the string is sounding -- it rings for seconds past the gate, and
the output measurement is a heuristic where the loop's own envelope is exact.

**A reused voice's lines still hold the last note.**  A rising gate at a new
pitch is a new string and starts clean; the SAME pitch again is a second pluck
of one that is still ringing, which is a sound in its own right, so it does not
reset.

### Two polarizations, and the bridge

A real string rings in two planes at slightly different frequencies, and that is
where its beating and its two-stage decay come from.  So there are two loops per
voice, `b` detuned by `detune` cents and ringing 2.2x longer, and they meet at a
junction:

    out   = couple * (fa + fb)
    a_in  = exc + fa - out
    b_in  =       fb - out

The junction's matrix is `[[1-couple, -couple], [-couple, 1-couple]]`, whose
eigenvalues are `1` and `1 - 2*couple`.  So the IN-PHASE part -- the only part
that actually moves a bridge -- loses, and the anti-phase part keeps everything:
two decay rates from one control, which is the double decay, and beating once
`detune` puts the two modes at two frequencies.  Stability is a consequence
rather than a hope, since the junction can never make energy and every loop gain
is under 1.

`symp` is the same junction one level up: every voice's return is summed, and
each string gets its own back less a share of that sum, so **the strings reach
each other**.  It is the only thing in the engine that needs every voice inside
one sample loop, which is why `process` runs sample-outer and voice-inner rather
than the other way round.

Voices are notes, so this is note-to-note sympathy -- the open strings you are
NOT playing would need a bank of resonators of its own, which is not built.

The sum is normalized by the number of active strings.  A real bridge moves more
the more it carries, so the coupling ought to grow with the count; letting it
would turn a chord to mush and could push the junction past passive on the
eighth voice, and neither is worth having.

## Scales and units

Anything whose audible effect is geometric is a log control, and everything
carries its unit: `decay` and `mute` in seconds, `freq`, `bright`, `tone` and
`bite` in Hz, `detune` in cents (`src/formatters/CentsFormat.js`), and every
normalized control as a percentage.

`pos` and the pickup's `pos` are log because what is heard is WHICH partial the
comb nulls -- `1/pos` -- so all of the change is at the bottom of the range.
`res` is log because a Q is geometric.  `detune` stays LINEAR: cents are already
logarithmic in pitch.  `stiff`, `tension`, `couple` and `symp` cannot be log --
their minimum is 0, and it has to be reachable.

`stiff` also goes in under a square root before it reaches the dispersion, so
the knob is roughly linear in the cents of stretch it buys (see the traps).

## The pickup

All feedforward, so it is its own node and works on anything -- four things,
none of them the string and none of them the amplifier:

 - **`pos`**: where the coil sits along the string is a comb, and the partial
   whose node is over it is not there at all.
 - **`coil`**: a coil averages a span of string rather than reading a point.
 - the **differentiator**: a coil senses flux CHANGING, so its output is
   +6dB/oct.  Routinely missed, and half of why a pickup sounds like one.
 - **`tone`/`res`**: the coil's inductance against the cable capacitance and the
   tone pot, a resonance at 2-5kHz.  The other half.

Plus **`drive`**: the field falls off with distance, so the string's own motion
modulates its own sensitivity -- `1/(1 - drive*x)^2`, asymmetric and level
dependent.  That is where a hard-picked note's even harmonics come from, and
almost none of it is the amplifier's doing.  The differentiator's zero at DC
also removes what the squared term added, so the order is: comb, aperture,
field, differentiate, resonate.

**There is no output level, and nothing is normalized.**  A gain multiply is
what `Gain Pan` and `Math` are for, and `res` boosts at the resonance the same
way `FilterSVF`'s does.  Dividing that peak back out was tried and reverted: it
costs 1/Q of the level at every frequency, which took the guitar 10dB down.

The differentiator's slope is deliberately left in too.  The response really
does rise 6dB/oct to the resonance, so a low E's fundamental really is far below
the 3kHz region -- flattening that would remove exactly what makes a pickup
sound like a pickup instead of a microphone.

**`drive` is a ratio, so its effect is linear in how hot the input is.**  The law
is a function of displacement over gap, and a signal here is not in millimetres,
so the knob is the scale between the two -- which means no one scale serves every
level.  On a 500Hz sine, second harmonic across the knob (0.25 / 0.5 / 0.75 / 1):

| in | | | | |
|---|---|---|---|---|
| 0.02 | 0.9% | 3.7% | 8.2% | 14.6% |
| 0.10 | 4.6% | 18.3% | 41.6% | 64.6% |
| 0.50 | 22.9% | 51.3% | *13.0%* | *1.7%* |

The italic cells are past `a*x = 1`, where the inverse square is into its own
divergence: the level jumps and the wave flat-tops toward a square, which throws
the even harmonics away again.  Bounding that was tried both ways -- a higher
`DEN_MIN`, and a saturator on the output -- and both only flatten it sooner.

So `DRIVE_MAX` is 16 and the knob is squared: that puts the whole range inside
the good region for a signal around a tenth of full scale, which is what
`StringModel` delivers.  Quieter than that and the knob is subtle; hotter and
only its bottom half is useful.  **If it is still too subtle, put gain BEFORE
the pickup** -- that is the same thing as hitting the string harder, and it is
the only thing that makes a real pickup distort.  Heavy distortion is an
amplifier, which is a `Shaper` downstream and not this component's job.

## The library entry

`media/libraries/strings.skwerl-lib` wires it into an "Electric Guitar": noise ->
pluck envelope -> filter (`bite`) -> a gain -> String -> Pickup.  Ten knobs on a
4x2 face and the rest as edge ports, because a LINKED compound is a black box --
what is not on the face is not reachable from the inspector either.

That gain is what `vel` drives, and it is inside the compound ON THE
EXCITATION.  Velocity is how hard the string is picked; putting it on the output
instead would fade a ring that is still sounding every time a note ends.

`tools/MakeGuitarTest.js` generates `guitar-test.skwerl` from it -- four
instances of the one component as a clean part, a palm-muted rhythm, a lead with
slides, and a bass.  Two things it had to learn, both in
docs/Making_A_Psytrance_Song.md's spirit:

 - **The harness stops at the summed bus, and `headroom` is a straight trim
   after it.**  Aiming the graph at -3 dBFS put the project's actual output at
   -12.  Target the output and add the headroom back.
 - **Trim iteratively when a compressor is downstream of the faders.**  Pushing
   them 11 dB up pushes more into compression, so the bus rose by 6 and one pass
   landed 5 dB short.

The crest factor is the thing to know about this instrument: a pick through a
differentiator runs 26-32 dB peak-to-RMS, against 18 for a drum-driven track.
The cabinet's corner sits on the coil resonance to cancel it, and the
compressor needs sub-millisecond attack plus lookahead -- at a 4 ms attack it
did nothing at all to a 0.5 ms transient.

## Cost

Per voice, at 48k: 32 KiB and ~0.5% of a core for the string, the same again for
the pickup.  Twice `FilterSVF`, a seventh of `Freeverb`.

## Ranges are measured, not chosen

Three of these controls were mis-ranged because the range was picked to be
"extreme" rather than gridded, and an extreme range spends its travel outside
where the effect lives.  What the grid says:

| control | where the effect is | what it was |
|---|---|---|
| `couple` | peaks at **0.04** (16 dB of beating), nearly gone by 0.14 | 0-0.5, so 90% of the knob removed the effect |
| `detune` | on/off: 0 cannot beat at any coupling, 2 already does, saturates by 16 | 0-200 |
| `tension` | needs `TENS_MAX` 0.3 for 150 cents; 0.08 gave 11 across the whole knob | 0.08 |
| `mute` | under 30ms a release is indistinguishable from instant | 0.002-4, a wasted decade |

`couple` past 0.14 damps the in-phase mode so hard that only one mode is left,
and one mode cannot beat -- so the top of that range was not more shimmer but a
shorter, duller note.

Two that are NOT broken and read that way anyway:

 - **`decay`** spans 0.38-25s at the default `bright`, and 0.28-1.58s at
   `bright` 400 -- a dark string is a short one whatever `decay` says.  Through
   the pickup it is also fighting a 26-32 dB crest factor, so changes to a tail
   30 dB under the attack are hard to hear.
 - **`symp`** works only in the case it is for.  A string held and never picked
   comes up to 9.5 dB under a plucked one at 0.1 and 1.2 dB at 1 -- but in a
   patch where every voice IS picked, the halo is masked by the direct sound and
   all that is left audible is what the passive junction costs.  The open
   strings that make a real guitar shimmer need resonators that exist without
   notes, and those are now a component of their own: `OpenStrings`, with a
   `guitar` set among its tunings.  See `Bowed_Component.md`.

`test/string.js` asserts an end-to-end span for `decay`, `stiff`, `tension` and
`mute` -- a range that does nothing is a bug that ships silently otherwise.

### And a range stops where the effect stops, not where the instrument does

Measured to where the effect lives is only half of it. Three of these were also
stopped at where a *guitar* lives, which walls off sounds worth having:

| port | was | now | what was over the old end |
|---|---|---|---|
| `couple` | 0 - 0.1 | 0 - **0.2** | still moving: the beating falls 3.2 to 1.5 dB and the decay opens from -11.5 to -10.2 dB/s between 0.1 and 0.2. Flat from 0.2 to 0.8, which is where it really ends |
| `symp` | 0 - 0.2 | 0 - **1** | never stops climbing. A held, unplucked neighbour comes up to 9.5 dB under the plucked string at 0.1, 6.7 at 0.2, 2.5 at 0.7, 1.2 at 1 -- and the junction is passive at 1 by construction, where the in-phase mode loses the whole common sum |
| `Pickup.res` | 0.4 - 12 | 0.4 - **40** | the peak keeps sharpening: 29 dB over its own skirt at Q 4, 38.6 at 12, 45 at 25, 51 at 50 |

`pos` keeps its 0.5 maximum, and that one really is a limit: the plucked
string's loop is folded, so the pick-position comb is symmetric about the
midpoint and 0.6 is 0.4. (The bowed string's is *not* -- only its bridge side
carries the losses, so its halves differ. See `Bowed_Component.md`.)

**Widening `couple` changed the `strings` regression graph**, because that graph
asked for 0.18 against a maximum of 0.1 and had been silently getting 0.1 for as
long as it existed. A stored value past its port's maximum is clamped on load
and nothing says so. Worth a sweep over every library, project and test graph
after any range move.


## Traps

**The dispersion coefficient cannot be a constant.**  A first-order allpass only
bends the band where its own delay is comparable to a period, so a fixed
coefficient stretches nothing at all on a low string and swamps a high one.
What has to hold across the range is the cascade's share of the LOOP, so the
coefficient is derived from it per note -- and the share goes in under a square
root, because the stretch grows as its square and without that nine tenths of
the knob does nothing.

**At dispersion zero the cascade is still four samples of delay.**  Any filter in
the loop has phase delay, and a string is tuned by its round trip, so
`StringLoop.loopDelay` computes the loss one-pole's and the cascade's phase delay
at the fundamental and the delay line is shortened by exactly that.  Without it a
string plays flat, worse the higher it goes.  With it: within a few cents from
82Hz to 1kHz at any stiffness.

**Adding a coupling term to the other loop's INPUT is not a junction.**  It
lands past the loss filter and a sample late, which makes the pair's 2x2
non-passive: at a coupling of 0.05 that grew 59x over 20 seconds.  A rotation
(`[[cos, sin], [-sin, cos]]`) fixes the stability, but a rotation preserves the
norm exactly, so both modes then decay at the same rate and the pair does not
beat at all.  The lossy junction above is the one that is both stable and
interesting.

**`decay` is a claim about a frequency.**  A plucked string's response is a pulse
train, so a block-RMS envelope either holds a pulse or does not and an RT60
measured that way is noise.  `measure.partialT60` fits the slope of one
partial's magnitude instead.  Measure it with `bright` at 1, which is the
condition the control is defined under.

**A rectangular DFT window that is not a whole number of periods leaks.**  The
pickup's distortion test read 0.3% of second harmonic at drive 0, all of it
leakage from the fundamental 85 bins away.  At a whole number of periods it is
1e-16.

**A measurement window has to be inside the note.**  Two tests measured pitch a
quarter of a second in, which is fine for a bright string and is nothing at all
for a dark one -- the dark case read 97 cents flat because it was scanning
silence.  And a scan span narrower than the effect reports the edge of its own
window: the 4th partial's stretch reached +158 cents through a +-3% scan that
could only see +50.
