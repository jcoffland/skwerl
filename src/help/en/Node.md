A relay: one input, one output, nothing in between.

It exists so a fan-out can be re-pointed in one move.  Put a Node
between a gate and the ten things it drives, and changing the
source is one connection to drag instead of ten.

It costs nothing at all.  The graph resolves straight through it,
so every consumer holds the real producer's own buffer and nothing
is copied or converted.  Which is also why its ports are typeless:
audio, signal and scalar all pass, and the types here are never
consulted.

## input.in

What the relay stands in for.

Unwired, everything downstream reads its own port value rather than
silence -- exactly what it would read with nothing wired to it at
all.  A chain of relays that comes back round to itself produces
nothing instead of looping.

## output.out

The producer's own output, by reference.  Chained through another
relay it resolves the same way, however many deep.
