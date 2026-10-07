What is selected on the grid: the facts on the left, its face at a size worth
reaching for on the right.

Its ports are not listed here -- every one of them is on the face beside them.
What is listed is the settings a component has no face element for.

## part.type

Which component this is.  The type is fixed; the name below it is not.

## part.name

What this instance is called.  Wires, MIDI mappings and modulation follow a
rename, so it is safe at any time.  A name already in use is refused.

## part.active

Off, the component does no processing.  An effect passes its input straight
through; anything else holds its outputs at their own values.  The same switch
as **Active** on its menu.

## part.voices

How many voices this component runs: one per held note, times any stacking above
it.  Everything downstream of a Sum runs once instead.

On a note source -- a MIDI In, a Piano Roll -- it is a slider rather than a
reading, and it is where the patch's polyphony is decided: the notes this source
can hold at once, and so how wide everything they reach runs.  Nothing else
creates a voice, so a component no note source reaches is one voice however this
is set.

## part.one-voice

Pins a component that differs in every voice -- a Noise, a Random LFO, a Voice
Spread, or a compound holding one -- to a single voice.  Off, it takes the width
of what it feeds, so a random source on a per-voice filter wobbles differently
for every note.  On, the whole chord shares one wobble.

## part.memory

What this component holds -- its ports and its buffers.  A sample two Samplers
share is counted once.

## part.cpu

Share of one audio block this component takes, and how often it spikes.  Share
of a block is what predicts a dropout; the microseconds beside it are what to
compare against a reading taken at another buffer size.

Only measured while **Profile CPU load** is on.


## part.break

An input the engine reads a block late without having been asked to, naming the
wire it falls on.

A feedback loop has to be cut somewhere, or the components in it cannot be put
in an order at all.  Where nothing in the loop says where, the cut lands
wherever the plan's walk first came back on itself -- so it is real, it is one
block (2.7ms at 48kHz, most of a cycle at a few hundred Hz), and an edit
somewhere else in the patch can move it to a different wire.

Put a **Block Delay** in the loop to decide for yourself.  The cut then goes
where it is drawn, it stays there, and this row goes away.

## part.selection

What the whole selection costs together.  Not the sum of the rows above: what
they share is counted once.

## tool.edit-face

Lays out this component's face -- what goes on it, where, and what each element
reaches.  For a class it writes a face file; for a compound it is part of the
project.
