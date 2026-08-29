The transport's tempo, as a signal in the patch.

Whatever the tempo field in the menu bar says -- or what a BPM Out is
driving, where the patch has one, since a BPM Out writes the tempo the
transport itself runs on and the field then displays that.  Either way
this is the tempo in force, not the one that was typed.

For working something out against the tempo that is not already
clocked by it: a delay time in beats, a rate that has to track the
song.  Components that take a musical time read the same tempo
themselves, without being wired to it.

## output.bpm

Beats per minute, per sample, so a tempo moved inside a block is
followed.  A beat in seconds is 60 divided by this.
