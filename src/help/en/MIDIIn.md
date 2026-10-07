Live MIDI notes, into the patch as gate/freq/vel.

It owns the voices those notes land in, so this is where a patch's
polyphony is decided: everything its notes reach runs twice `voices`
times over, and everything they do not reach stays one voice wide.

Which device is heard is MIDI Settings, not here, and nothing arrives
while the transport is stopped.

Two of these share nothing, so a split keyboard is two of them.

**MIDI channel**, in the inspector, is the channel to listen on:
**Omni** for any, or **Ch1**-**Ch16**.  A held note is keyed by the
channel it came in on, so changing this cannot strand it.

## input.voices

Notes this keyboard can hold at once.  **1** to **16**, default
**8**.  Hold more and the oldest is released to make room.

The pool carries twice this many slots, so a released note rings out
while its replacement starts.  The memory the inspector reports
downstream is twice this.

No port and no face element: it is set on the **Voices** row of the
inspector.

## output.note

Every key held, on one wire: gate, pitch and velocity.

The first sample of a new note is forced to **0** on the gate, so an
envelope sees a rising edge even where the voice was taken from a
sounding note.  The pitch is A4 = **440Hz** and fixed for the life of
the note -- nothing here sends pitch bend or glide -- and velocity is
the device's byte scaled at the edge, so it is the same **0** to **1**
a Piano Roll puts on its own.  A keyboard sends no aftertouch, so
pressure rests at **0**.
