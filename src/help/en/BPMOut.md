The transport's tempo, driven from the patch.

While one of these exists it IS the tempo: it writes what the menu
bar's field writes, and writes it every block, so what it holds wins.  Typing a
tempo moves an unwired BPM Out's knob to match; one whose `bpm` is
wired is left where it is, and the field goes on displaying what the
transport is really running at.

Everything the transport clocks follows -- a BPM In, a note division,
a song-locked sequencer.  Two of these both write every block and the
one that runs last is the tempo, so use one.

## input.bpm

Beats per minute, **1** to **1000000**, exactly the range the
transport clamps to.  Default **120**.

Read per sample, so a tempo moved inside a block is followed rather
than rounded to the block.  Voice 0 only: there is one transport.
