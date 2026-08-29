A plucked or struck string: a delay line closed through its own losses.
Nothing here oscillates on its own -- with nothing on `exc` there is no
sound, and what makes it an instrument is what stands either side: a pluck
envelope into `exc`, a `Pickup` or a `Body` after.  `Bowed` is the sibling
for anything sustained.

Set `bright` first -- it is the loss in the loop, so it decides the note's
length whatever `decay` says.

## input.exc

What drives the string, and the only thing that makes it sound.

It arrives at a POINT -- `pos` of the way along -- so it carries the
pick-position comb with it.  Only the left channel is read.

## input.gate

Does not start or stop the sound -- `exc` does.  Two jobs only.

On the falling edge `mute` replaces `decay`; with no gate there is no falling
edge, so an excitation on its own still works.

On a rising edge at a NEW pitch the lines are cleared, not on the same pitch
again -- that is a second pluck of a ringing string.

## input.freq

The round trip, read per sample, so a bend or a vibrato moves the string
itself.

It plays what it says: the tuning holds at any `stiff` and any `bright`.

## input.decay

The fundamental's T60, in seconds.

It is specified with the loss filter bypassed, and that is the trap: a dark
string is a SHORT string, so what this reaches depends on `bright`.
Measured, **0.02-70s** across the knob at the default `bright` and
**0.02-1.7s** at `bright` **400Hz**.

## input.bright

The corner of the loss one-pole, in Hz; **20kHz** is exactly a bypass.

A dark string is a short one, and no `decay` can put the loss back: at 220Hz
with the corner at 200Hz the note is gone in **80ms**, and the bottom of the
range is a click rather than a dark note.

## input.stiff

Dispersion: the partials come out stretched sharp the way a steel string's
are, by the same amount at any pitch.  Measured, the 4th partial moves from
harmonic at **0** to **+158c** at **1**.

## input.pos

Where along the string the excitation goes in, as a fraction of the round
trip.  It is a comb, nulling every 1/`pos`'th partial: at **0.5** every even
partial is gone.

**0.5** is the maximum and a real limit: the loop is folded, so 0.6 would be
0.4.

## input.tension

A hard pluck starts sharp and settles as it decays: up to about two semitones
at the top of the range, and less on a quiet one, because it follows the
string's own envelope.

A single impulse moves it not at all.

## input.detune

Cents between the two polarizations.  An on/off rather than a depth: **0**
cannot beat, **2** already does, and it saturates by **16**.

It does nothing at all while `couple` is **0**, where the second
polarization is never heard.

## input.couple

The bridge junction between the two polarizations: two decay rates from one
control -- the fast fall onto a long tail a real plucked string has -- and
beating once `detune` splits them.

It PEAKS at **0.04** and is nearly gone by **0.14**: past there one mode is
left and one mode cannot beat, so the top of the range is a duller, shorter
note rather than more shimmer.

## input.symp

A bridge shared by every voice, so the strings reach each other.

Voices are notes, so this only reaches a string that is sounding -- a string
held and not picked.  Strings never played need `Open Strings`.

On a lone string it is a loss and nothing else, which is why the default is
**0**.

## input.mute

The T60 that replaces `decay` once the gate falls.  Under **30ms** a release
is indistinguishable from instant, which is where the range starts.

## output.audio

The wave arriving at the bridge, the same in both channels; stereo is a
`Pickup`'s business, or a pan's.

Nothing is normalized -- a noise burst into `exc` can come back well past
full scale, so put a trim after this.
