A USB game controller as signals: one output per stick axis, trigger and
button, named the way the standard mapping names them.

A button is **0** or **1** and drives a gate.  A trigger is anything between.
An axis is **-1** to **1** with its centre at **0**, so it wants a Map or a
Math before anything that expects a level.

Nothing appears until you press something on the pad — the browser hides a
controller behind a gesture on the device itself.  Nothing here is stored
either: where a stick was standing is not part of the project and not on the
undo stack.

To turn a KNOB with the pad rather than run a wire, map it instead — **Learn
control** on the knob's own menu, or the Controls panel.  That way the knob keeps
its own range and curve, and a spring-return stick can integrate into it rather
than snapping it back to the middle.

## input.pad

Which controller to read, **1** to **4**, in the order the browser hands them
over.  Two pads of one model are told apart here and nowhere else: they share
an id, so a mapping made on either drives both.

## output.lx

Left stick, sideways.  **-1** left, **1** right.

A deadzone around the centre comes first, per axis rather than on the pair: the
two axes drive two unrelated things here, so a small deflection on one while
the other is held hard over is nothing rather than a little of something.

## output.ly

Left stick, up and down.  **-1** is UP — the sign the API gives it, and the one
every pad agrees on.

## output.rx

Right stick, sideways.  **-1** left, **1** right.

## output.ry

Right stick, up and down.  **-1** is up.

## output.lt

Left trigger, **0** to **1**.  Analog on a pad that has the travel and a plain
switch on one that does not.

## output.rt

Right trigger, **0** to **1**.
