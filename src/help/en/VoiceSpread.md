A different value in every voice: what makes a Voice Stack sound like
more than one copy of the same note.  Patch it into detune, pan, a
filter cutoff.

It spreads across the stack it sits in: with no Voice Stack there is one
bar and every voice reads it.  It has no inputs, so it takes the width
of what it FEEDS -- patching one into a plain LFO turns that LFO
per-voice.  **Shared across voices**, from its menu, pins it back to one
voice and one value.

## output.signal

One value per voice, held for the whole block.  The mode decides the
series, the stack how many, and voice v takes the one at `v % stack`.

## state.spread

One bar per voice, zero at the line across.  Given room -- a panel, or
big on the grid -- it is the editor.

- **Drag** a bar to set it, staying on the column it started on.
- **sweep** on the toolbar makes a drag draw across the columns it crosses, ramping any it skips.
- **Right-click** erases to **0**; **double-click** puts one column back on its own.
- **Escape** abandons the drag.
- **Refresh** redraws `Random` and `Random Wide` from a new seed.
- **Folder** and **disk** save the mode and the bars to the library.

Dragging switches the mode to `Free`; a named mode ignores the bars.

The modes, as the series they draw, **0** to **1** (`Even` default):

- `Even` -- 0, 1/3, 2/3, 1 across the whole range
- `Octaves` -- 1, 1/2, 1/4, 1/8
- `Harmonic` -- 1, 1/2, 1/3, 1/4
- `Primes` -- 1, 1/2, 1/3, 1/5, 1/7
- `Golden` -- 1, 1/2, 1/3, 1/5, 1/8
- `Random` -- one draw per voice from the seed
- `Random Wide` -- the same, pulled out to the ends

`+/-` maps that series onto **-1** to **1** instead.  With no stack, a
descending mode still reads **+1** and `Random` whatever the seed drew;
only `Even` and `Random Wide` are silent there, and `Free` until its bar
is moved.

Another Voice Spread loading it takes the mode back and recomputes to
whatever voice count it lands in; a Beat Seq lane reads the bars.
