One voice sung, a chord heard.  The pitch is tracked and a copy of the audio
is laid over it at every offset the chord holds -- all of them the singer's
own timbre, because PSOLA copies grains rather than resampling them.  A vocal
harmonizer, and **not** a vocoder: nothing here imposes the voice onto a synth.

An ordinary effect in every structural respect.  It is as wide as whatever
feeds its audio, processes each of those voices on its own and outputs each on
its own, so a mono vocal in is a mono harmony out and no Voice Sum is wanted
after it.  The harmony notes are the component's own business and never the
engine's.

Intervals are relative to what is being sung, so this harmonizes in
**parallel**: sing a third higher and the whole chord moves with you.  That is
what a harmonizer pedal does.  For harmony that stays on named chord tones
while the melody moves against it, reach for Auto Tune with a wired `target`.

## input.audio

The vocal, in mono or as a pair.  Detection runs on the mono sum -- both
channels shifted on the same period, since per-channel detection would let the
sides of a stereo vocal drift apart -- and **once** for the whole chord, since
every note of it is built off the same answer.  YIN is an FFT a hop, so that
is where the saving is.

A polyphonic source gets one harmonized copy per note, which is what any other
effect would do with one.  It is worth knowing that this is rarely what is
wanted: the detector describes a single pitch, so a chord arriving as audio on
ONE voice is material it cannot speak for.  One voice in is the case this is
built for.

## state.chord

The chord, as a level per semitone from the note being sung.  A bar's
POSITION is its pitch and its HEIGHT is how loud that note is in the stack, so
a bar is either in the chord or it is not.

**0** is the unison -- the singer, put back through the same grains as the
harmony rather than sitting outside it.  A fresh Harmonizer holds that one bar
and nothing else, so it passes the voice through until something is drawn.

The range is an octave below to two above, and the octaves and the unison are
marked.  Nothing is capped below that: every note drawn sounds.

What a note costs is its own grain pipeline, per audio voice -- **0.045ms** a
block, so a chord of four is **6%** of one and every bar in the editor drawn
at once is **63%**.  That is the whole of the budget question, and it is
linear, so the note count in the toolbar is what to read the cost off.

The panel's toolbar has the chords worth starting from, and Clear.  A preset
replaces what is there rather than adding to it, and undoes in one step like
any other edit.

## input.formant

The spectral envelope, in semitones, moved independently of the pitch.

What makes a voice sound large or small is where its formants sit, so this is
the size of the singer rather than the note being sung -- down for a bigger
chest, up for a smaller one.  A little of it is what keeps a stack of copies
from sounding like one person multiplied.

## input.follow

How much the formants ride the interval, on top of whatever `formant` says.
This is the character control, and the difference between two well-known
sounds:

 - **0** -- the formants stay where the singer put them.  Every harmony voice is the same size of person at a different pitch, which reads as a choir, and is what plain TD-PSOLA gives for free.
 - **1** -- the formants travel with the interval, as a tape machine's would.  The low harmony comes out throaty and the high one thin, nobody sounds quite human, and the stack reads as a machine rather than as singers.

The hardware harmonizers sit near **1**, which is most of why records made
with them sound the way they do.  Start there for that sound and back off
toward **0** for a stack meant to pass as real.

## input.level

The harmony's level, against the dry vocal patched around it.

## input.min

The bottom of the pitch search, as a note.  **60Hz** is the floor: PSOLA's
grain ring cannot hold a longer period.

Tightening this and `max` around the part is the cheapest way to rule out
octave errors -- and an octave error here is not a subtle one, since every
harmony voice is built off the same wrong answer.

## input.max

The top of the pitch search.  Above it a submultiple is found instead, so
setting it near the singer's top note rather than well above it is what stops
a harmony stack jumping an octave on a loud high phrase.

## input.track

How sure the detector has to be before it calls the audio pitched, as a
fraction: low finds a note in more places, high finds one in fewer.

Below it the audio is unvoiced and passes through unshifted, so this is
really the consonant control -- a breathy or sibilant vocal wants it lower
than a clean one, or its consonants arrive on the harmony voices untouched
while the vowels move.

## output.audio

The whole chord, summed, **33ms** behind the input at 48kHz and the same at
every setting.  A dry path mixed against it has to be delayed to match.

Notes are summed raw, so a chord of N is louder than a unison; `level` is
where that is taken back.

Unpitched audio is not shifted: consonants and breath run through the same
grains at ratio 1 and come out a sample-for-sample delayed copy, so the
boundary between shifted and unshifted is an overlap-add and not a splice.

## output.detect

Where the singer was found, in Hz, and **0** while nothing is voiced.  What
every note of the chord was built from.

## output.conf

How sure the detector is, **0** to **1**.  Worth metering while setting `min`
and `max`: what dips here is what will wander.
