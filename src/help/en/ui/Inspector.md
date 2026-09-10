What is selected on the grid: the facts on the left, its face at a size worth
reaching for on the right.

Its ports are not listed here -- every one of them is on the face beside them.
What is listed is the settings a component has no face element for.

## part.type

Which component this is.  The type is fixed; the name below it is not.

## part.name

What this instance is called.  Wires, MIDI mappings and modulation follow a
rename, so it is safe at any time.  A name already in use is refused.

## part.voices

How many voices this component runs: one per held note, times any stacking above
it.  Everything downstream of a Sum runs once instead.

On a note source -- a MIDI In, a Piano Roll -- it is a slider rather than a
reading, and it is where the patch's polyphony is decided: the notes this source
can hold at once, and so how wide everything they reach runs.  Nothing else
creates a voice, so a component no note source reaches is one voice however this
is set.

## part.memory

What this component holds -- its ports and its buffers.  A sample two Samplers
share is counted once.

## part.cpu

Share of one audio block this component takes, and how often it spikes.  Share
of a block is what predicts a dropout; the microseconds beside it are what to
compare against a reading taken at another buffer size.

Only measured while **Profile CPU load** is on.

## part.selection

What the whole selection costs together.  Not the sum of the rows above: what
they share is counted once.

## tool.edit-face

Lays out this component's face -- what goes on it, where, and what each element
reaches.  For a class it writes a face file; for a compound it is part of the
project.
