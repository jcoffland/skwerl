# Port Metadata

A control knows what its output is wired to, and shows that port's range, units
and label.  Wire an XY pad to a frequency knob and it reads in Hz.  An
automation lane says what it modulates.

Steps 1-3 of the build order are built; step 4 is under way.  The last section
is the one that is not, and it is the biggest.

> A compound's face port was a COMPONENT for most of this document -- a
> `PortProxy` in front of the leaf -- and it is not any more.  Every rule about
> what a face port is WORTH still holds; the machinery described from **A face
> port is its own port** onward does not.  See **The face port loses its node**
> at the end for what replaced it.


## Contract

Per output port, a list -- one entry per destination:

```js
[{min, max, unit, label}, ...]
```

A **list**, because an output may drive several ports and merging them is
presentation, so it belongs to the element.

**min/max are the reach**, not the port's travel: a control feeding a modulated
port moves it `depth` from `base`.  That is `modSpan` composed with
`portScale`'s `toPercent`/`fromPercent` -- the same numbers a knob's ring draws,
which must already answer exactly what `BufferEngine._span` does.  The mode is
decoded here so a listener never branches on `modMode`.

This is what makes the rule keepable: **no UI element looks up a port by name.**
XY Pad's `bipolar` and `gate` were the last two doing it.  `gate` is a binding
now and `bipolar` is gone outright, port and DSP clamp with it.


## Resolution is not traversal

A face port is an alias, not a layer.  `A.out -> compound.in` where
`compound.in` aliases `leaf.freq` is **one** connection, and its destination is
`leaf.freq`.  Collapsing the alias is bookkeeping inside the resolver;
the consumer gets one destination and it is the real one, visible or not.

`CompoundMap.resolveInputs` already does this, and already runs on the main
thread -- `hoistConfig` builds a map from a config alone, `CompGraphHistory`
calls it on every edit.  So no second resolver to drift.

The NAME is the exception and comes off the wire rather than the leaf: connect a
Beat Seq to an instrument and it is the instrument, not the oscillator three
levels inside it that the gate reaches.  The connection already says which,
because it was made in the frame the asker is looking at.


## Store the graph, not the metadata

The main thread keeps a **complete structural tree**: components, port specs,
`ui` arrays, connections.  No `data` blobs -- none of this needs them.  Metadata
is then a pure function over it, one shape for every destination.

It has to be built at `App.command`, which is where `expandRefs` already makes
the whole tree and throws it away.  Neither end has it otherwise: the worker
has the graph but not the display data (`format` is a `$fmts` key it never
reads, and `SPEC_KEYS` overrides live on face elements), and the UI graph holds
a linked compound as its face alone.

`harvestMedia`'s `deep` map is the same gap solved once already, and folds into
this.


## Subscribing

`ui/stateSub.js` (19 views) and `ui/liveInputs.js` (13) are already the pattern:
a computed names what to hear, a watcher re-subscribes when it moves,
`unmounted` cleans up.  Both key by **index**, each doing its own name-to-index
lookup -- which is why 13 UI files touch `_index`, and why a moved index is a
bug class rather than an incident.

One door keyed by identity, resolving the transport itself:

```
value -> index -> engine.subscribe        state -> index -> addMsgListener
dests -> the resolver
```

Transports stay separate: the ring carries a float32 or a byte block because a
per-block value cannot allocate, and that is a constraint, not a choice.

`BaseCtrl` is the only subscriber using neither mixin -- no re-subscribe when
the index moves, no unmount cleanup.  That is the dead voice bars.

Control mappings are not a kind: they arrive from the device, not the graph, and
the UI is not their subscriber.

Laziness is a `computed` over a reactive store.  An unmounted element has no
computed, so nothing resolves for a control nobody is looking at.


## Build order

1. The unified mixin, `BaseCtrl` its first adopter -- fixes the voice bars as a
   consequence rather than a patch, and proves the door on the two kinds that
   exist.
2. The graph mirror, the resolver, `dests`.
3. `bipolar` out of `ui/XYPad.vue`, `src/faces/XYPad.json`, `faceElement`.
4. Other consumers: automation lanes, mod matrix, scope labels.

Each ships alone.  A strip names itself after what it is wired to by one rule
over all three shapes -- an Automation lane, a Beat Seq lane and a Console
strip are each a row with a name field and ports of its own, so `stripLabel`
serves them all and no editor works it out again.


## A face port is its own port  --  BUILT

Outside a compound, a face knob should be a plain knob whose value may change by
some mechanism the outside cannot see.  The internal modulation is neither
visible nor editable from out there, and an external modulation must not break
or replace it.

Today the face port **is** the leaf port: `hoistFace` publishes the leaf's
config object by reference, and `resolveInputs` maps the face port onto the
leaf's.  Two consequences, both real:

 - the leaf's `mod`/`modMode` sit on the face, so its internal modulation shows
   there and can be edited there;
 - an external wire resolves to the leaf port, and one source per port means it
   displaces the internal wire.

A **proxy** instead.  The face port owns its own `value`, `mod`, `modMode` and
`_index`, and takes the leaf's spec as its declaration but not its state.  The
external wire lands on the proxy; the proxy's modulated result becomes the
target port's **base**; the target's own wire stays its **modulator**.  So:

```
external x faceMod -> face value -> leaf base -> internal x leafMod -> heard
```

It is `audio/PortProxy.js`, a leaf inside the compound at `<path>/#<port>`,
created by `AudioGraph._proxyFace` **only** where the compound drives that leaf
port itself -- with nothing inside driving it there is no modulation to keep
apart and an alias costs nothing.  `CompoundMap.proxyPort` re-points the port
map at it, so an external wire lands on the proxy and the hoist publishes the
proxy's port rather than the leaf's.  `faceStrip` keeps what such a port owns,
since there is no leaf to derive it from.

The base is a POSITION, 0..1 of the port's travel, because that is the space
modulation is applied in everywhere else.  Four things that had to be right:

 - a base is a **dependency** -- `visitDeps` walked only `sources`, so a
   proxy reaching no sink was pruned and its buffer sat at zero;
 - it must be a **signal** -- a scalar is one number a block, and the proxy's
   own port has to be one too or `process` is handed a number;
 - `_copy` maps through the **curve**, not the port's scaler: a raw port's
   scaler ignores its base by definition, which left a based port at zero;
 - a moving knob moves the **base in offset mode and the depth in scale mode**
   (`_span` says so).  Taking it for the base in both left a scale-mode port
   sitting at the knob instead of falling back to rest -- a bowed string that
   never stops.

Every existing patch is unchanged (`test/run.js`), because a proxy with nothing
stored takes the leaf's value as its position -- which is where every project
made before this held a face knob.

Left open: whether a *state* element -- a curve, a wavetable -- needs the same
treatment, and enum ports, which are passed through as they were since they
have no travel to mirror.


## What the face exposes IS the port -- BUILT

A face element may narrow the port it drives (`SPEC_KEYS`, `narrowSpec`).  That
narrowing is what the knob on the face travels, and **a modulation depth is a
fraction of a travel** -- so the same one has to be used on screen and in the
sound.  It was not: the narrowing lived in `components/uiElement.js` and was
applied by `BaseCtrl` alone, so a 20% depth on a face knob showing 100..2000 Hz
of a 0.1..20000 leaf swept a fifth of the LEAF and pinned the port at the top.
The value looked right throughout, because a value is in units.

So the rules are one implementation, `narrowSpec` in `engine/portConfig.js`, and
both sides narrow with it.  `CompoundMap.portMap` collects each face port's
overrides beside the `help` it already collects; `_proxyFace` mirrors the leaf
and narrows that.  Three consequences worth writing down:

 - **A restriction alone makes a face port its own.**  A proxy is created for
   `driven || moves the travel` -- and only `TRAVEL_KEYS` (min, max, scale)
   count as moving it.  A face that says `format`, `default` or `step` changes
   nothing the DSP does, and a based port is one its consumers can no longer
   take as constant, so it is not free: the Delay Lama was taking 9 proxies for
   4 real restrictions.
 - **A proxy carries two curves.**  Its own port is what the value arrives in;
   `data.base` is the leaf's, which is what a position means at the far end.
   Equal until something narrows, and one place resolves the difference.
 - **A restriction never touches the value.**  `AudioComponent` brings a stored
   value inside the range its port declares; a narrowed face port is excused
   (`config.specPort`), because that range is an affordance and the contract is
   the leaf's.  Clamping gave the Delay Lama -- whose vibrato knob starts at one
   cycle a minute and whose stored value is zero -- a vibrato its author had
   turned off.

And the UI is told none of it.  A wire lands on the port it NAMES, whose spec
the hoist publishes: the leaf's own object where the face port is an alias, the
proxy's where it is not.  `portDests` stopped resolving inward, which is both
simpler and the fix for a second bug -- an automation lane wired to a face knob
was reporting the modulation the compound has wired INSIDE itself.

A control mapping made on a face port has the same shape.  Both walks that
collect mappings skipped a compound's own inputs, which was right while a face
port was the leaf's and left a face mapping bound to nothing once it was not.
They walk faces like anything else now and dedupe by `_index` (`mappedPorts`) --
that being what the UI addresses a port by, so two configs carrying one are one
port.  No rule about proxies, on either side.

`test/proxy.js` is the matrix: restricted and not, driven and not, flat and
nested, scale and unit changes, a value outside the travel on show, what an
automation lane reads, and a MIDI CC over a restricted face knob.


## A new connection onto a knob is offset -- BUILT

A port that says nothing about its mode reads `raw`: the wire IS the value,
across the port's whole travel.  That is not what connecting a signal to a knob
should mean -- the knob's position stops counting and nothing on screen says so,
which is how an automation lane parked at zero took a filter's cutoff to the
bottom of its range and the level fell out of the patch.

The fallback could not simply be flipped.  Raw is what every pass-THROUGH wire
relies on -- MIDI pitch into an oscillator, a gate into an envelope, velocity
into a level -- and making offset the fallback silenced sixteen of the
eighty-eight test files and four golden graphs, one of them (`poly`) to actual
silence.

So it is written by the GESTURE that makes the connection
(`ConnectGridAction.armMode`): a new wire onto a port that has a knob and says
nothing yet gets `modMode: 'offset'`, at no depth, in the same undo step as the
wire.  It does nothing until a depth is set on the ring, which is predictable;
stored patches keep what they meant; and `raw` stays a mode a port can be put
in rather than one it falls into.

`knobPort` is what tells the two apart -- a value and a travel, so a `gate`, an
audio input and a plain signal port are left alone -- and `modModeOf` is now one
function in `portConfig` rather than a copy in the engine and another in the UI.


## A wire stored from before the port existed -- BUILT

Every saved project is in this position: a wire onto a face knob was made when
that port WAS the leaf's, so its DEPTH is on the leaf.  Put a port in front and
the wire has no depth -- and a port that says nothing reads raw, where the wire
passes THROUGH in its own units, clamped.  An LFO at +/-1 into a 20..20000 Hz
cutoff is 20 Hz.  obsidian-5 came back with two filters at the bottom of their
range.

The depth is the only evidence of what the wire meant, so it decides
(`_adoptFacePort`):

 - a depth on the leaf, nothing driving it inside -- it can only have been for
   this wire, so it comes across and the mode becomes offset;
 - no depth anywhere -- raw was meant and raw is kept.  An LFO wired into
   another's rate is a pass-through, and the first version of this fix offset it
   by nothing and silenced it, which moved a cutoff 1442 -> 233 Hz;
 - a depth on a leaf the compound DRIVES -- that is the compound's own
   modulation, and taking it would move the inside onto the face.  The wire
   keeps raw; what a NEW one means is the gesture's to decide (`armMode`).

Verified against obsidian-5: all 45 modulated ports match, bar the two now
behind a port of their own, which differ in the seventh significant digit
(1442.1046 -> 1442.1049).  Over 64 s of render, peak and RMS are identical to
six decimals, the worst sample differs by 2.4e-7 and the difference sits 154.6
dB below the signal.


## New ports are handed over -- BUILT

An index is handed out where the ports are, so a port the UI has never been told
about is one its controls cannot drive: a knob dropped on a face, or a strip
added to an Automation, was dead until the next stop and play -- its live drag
went nowhere and only the `set-value` on release landed, by name.

The worker hands them over now (`_handIndices` -> `ctx.ports` -> the `ports`
message -> `App.onPorts`), as DATA and not as a command: nothing about the graph
changed that the UI does not already know, so there is nothing to undo and
nothing to echo onward -- it is the same port, finally addressable.  Strips take
the same route, which is where this hole was first dug.


## One rule: a face control IS a port -- BUILT

**Every face element that is a CONTROL, over a port that carries a value, is a
port of its own -- for the whole life of the patch.**  A `port` dot stays the
leaf's own port.

A port, not a COMPONENT.  What a face control needs is its own config object --
its value, its depth, its mapping -- and its own address, which is a mailbox of
its own (`_mapFace`): `in:<compound>.<port>`, registered against the compound
and answered by whatever backs the port (`_backing`, `_faceMsg`).  Both are
there from the moment the compound is added and neither ever moves.

What it needs a DSP component for is only being modulated.  With nothing wired
to it a knob is a NUMBER: it is written onto the leaf (`_seedFace`), which costs
nothing per block and is what a face port was when it was an alias -- so a value
set on a face crosses to the leaf again, and opening a compound shows what the
outside set.  A wire onto the face port is what puts a `PortProxy` in front of
the leaf (`onAddConnection` -> `_syncFacePort`), and taking the wire away takes
it back off.  Measured on drum-demo: 264 proxies and 2269 ms when every control
had one, **zero proxies and 1611 ms** now -- against 1833 ms before any of this.
That is what the mailbox buys: the thing in front of the leaf can come and go,
because the address does not.

It was once only the ports that needed one -- driven from inside, or narrowed by
the face -- and that made a face port's IDENTITY something that could change
under a running patch: a wire added inside a compound moved which port the UI
was addressing, and the UI had to be told its new message index by an echo the
worker synthesized.  Two live edits were not followed at all until the project
was reloaded.  One rule with no exceptions costs a component per face knob and
buys back all of it: `_proxyFace` is a plain sync over the face's elements, and
`_adoptFacePort` gives the proxy the compound's OWN port object, so the state a
knob holds lives on the config the UI reads, writes and saves.  Deleted with it:
the transient echo and its queue, `ownPort`/`drivenInputs` as a rule both
threads ran, `CompGraphHistory._reface`, and the two-behaviour hoist.

Four things that only showed up under the uniform rule, each measured:

 - **A dot is not a knob.**  Proxying `Sub Bass`'s `vel` dot broke velocity into
   a gain: that leaf uses `modMode: 'scale'`, so the wire has to arrive as a
   SOURCE -- as a base it became a knob position and the scale-mode modulation
   had nothing to apply.  The element's type is the author saying which it is.
 - **`Libraries.pushDown` is load-bearing** for every face port that is NOT a
   port of its own.  A linked compound's leaves are rebuilt from the entry, so
   nothing else carries what the instance set -- deleting it dropped the Snare's
   waveshape enum.  It stays, conditional on the same predicate, so an
   instance's depth stays on the face while enums and dots still push down.
 - **A proxy must pass `constant` through.**  Without it every face knob became
   a MOVING control, and a component that smooths a moving cutoff ramps it from
   below: on a percussive hit that is level, and a cowbell came out 9.6 dB down.
 - **Routing and standing-for are two questions.**  `resolveInputs` reaches the
   proxy -- where a signal into the face port goes -- and `leafRefs`/
   `leafInputs` name the leaf behind it, which is what its documentation is
   about, whose siblings a view reads, and whose base the proxy drives.
   `proxyPort` keeps the refs it replaced so the second question has an answer.

Two consequences to know:

**A face knob and the inner knob are two ports.**  A value set on the face does
not appear on the leaf's config -- the leaf hears it as a base -- so opening a
compound shows the value its author set.  Accepted deliberately (2026-09-08).

**A face element's caption is what its port is CALLED.**  `label` joined
`SPEC_KEYS`, which it could not be while only some face ports were their own.
That is what lets a strip name itself after the control it drives: `destsOf`
reports `ctrl` (is the destination a knob?) and `stripLabel` gives the box alone
for a gate and the qualified name for a control -- "Sweet Pluckin Cutoff", not
"Sweet Pluckin".  `TextCtrl.hint` prefers that name over the element's own
`placeholder`, which is now the fallback for a strip wired to nothing (a lane
number); the other way round, an Automation's FACE went on showing "1" while
its panel named the knob.


## A face port changes while the patch runs -- BUILT

Which ports need one of their own is not fixed: a wire added inside a compound
makes one, a range narrowed on its face makes one, and taking either away
gives the leaf back.  Deciding it once at add time meant neither took effect
until the project was reloaded -- and until then an external automation went on
displacing the modulation just wired inside, which is the bug the proxy exists
to stop.

`_proxyFace` is a SYNC now: it adds what is missing, refreshes the travel of
what is there, re-points what an element moved, and takes away what is no
longer wanted.  `_syncFace` wraps it with the port map, the hoist and the
rewire, and runs from three places -- `_addCompound`, the face-edit path, and a
connection change whose destination is inside a compound (`_faceOf`).

Four things this needed:

 - **`_rewire` may only take back what THIS face port put there.**  The leaf it
   used to resolve to is often driven from inside now -- that is what re-pointed
   the port in the first place -- and disconnecting it took that new wire with
   it.
 - **A dropped proxy hands what it held to the leaf**: the position the knob was
   left at, and any depth or mapping the outside had put on the face, which is
   the wire about to land on the leaf directly.  Without it the knob jumps back
   to wherever the compound's author left the leaf.
 - **A proxy created live must not inherit the leaf's OWNED keys.**  What the
   face is publishing then IS the leaf's port object -- the last hoist put it
   there while the port was an alias -- so a depth or a mapping on it belongs to
   the leaf and to whatever has just been wired into it.  Identity says which
   case it is; only the value comes across.
 - **The old targets are only recorded in the port map.**  `proxyPort` replaces
   the entry it points at, so it keeps the refs it replaced (`pm.leaf`) -- the
   only record of which leaves a base has to be taken off when an element moves.

### And the UI has to end up holding the new port

A control reads its range from the port config the UI holds and addresses the
worker by that port's `_index`.  When a face port stops being the leaf's and
becomes one of its own, the UI has to end up holding the new one -- and it
cannot work an index out for itself.

Half of it the UI does alone: `CompoundMap.ownPort` is the same rule over its
own copy (driven from inside, or narrowed), so `hoistFace` refreshes the spec
INTO the port the face already publishes instead of overwriting it with the
leaf's.  Without that, any face edit put a proxied face knob back on the leaf's
port -- index and all -- and the knob then wrote to a port whose base overrode
it: it moved and nothing happened.  `CompGraphHistory` re-hoists on a
connection change for the same reason, which is also what restores the alias
identity when a proxy goes.

The index itself is echoed: one `edit` per changed port, between
`begin-transient` and `end-transient` so it never lands on the undo stack.
QUEUED and flushed on the way out of `onCommand`, because the UI can only reach
the same conclusion once it has the wire or the face edit that changed the
answer -- arriving first, its own hoist put the leaf's port back.  And the
proxy's own `add-comp` is suppressed (`_expanding`): echoed, it arrived as a
component of the compound's subgraph and was drawn there.

**A proxied port round-trips its value through a position**, so it loses
precision in proportion to the port's RANGE rather than its value: the Delay
Lama's vibrato depth, 0.0167 on a +/-1 port, comes back 1.7e-8 low.  Inherent
to a base being a position.  Every other control value in that entry is
bit-identical.

**A face element's own `label` is not what `destsOf` reports.**  A face port's
label is the leaf's, which the hoist publishes and `AudioGraph.SPEC` mirrors;
`label` is not in `SPEC_KEYS`, so a knob captioned "Range" on a face still
reports the leaf's name.  Adding it would be inconsistent -- it would reach a
proxied port and not an aliased one.


## One rule for what a face port owns -- BUILT

Whether a face port owns what it holds is asked in three places: the hoist
publishing the face (`CompoundMap.hoistFace`), the worker deciding what to put
a port in front of (`AudioGraph._proxyFace`), and a library instance deciding
whether its stored state stays on the face or is written down onto the leaf
(`Libraries.expandRefs`).  It was `pm.ctrl[name] && knobPort(spec)` written out
three times over three different spec lookups -- one level down, fully
resolved, and fully resolved falling back to the class.

They agreed, and nothing made them.  Two of them keeping an old answer is the
nastiest shape this code has: a port the DSP proxies while the hoist
republishes the leaf over it, silent everywhere.

`CompoundMap.faceInput` is that one rule, and it keeps apart the two senses
that were being conflated:

  - `spec` is the port ONE LEVEL down, which is what the face publishes and
    what a knob on it travels over, so a nested face's own narrowing composes;
  - `own` is off the LEAF (`leafSpec`), because a stored nested face carries a
    type and what the instance set and nothing else -- only the leaf can say
    whether there is a knob back there -- falling back to the class, because a
    port nobody has set is not stored at all and a library entry is full of
    those.

`test/proxy.js` asks all three from the outside, over the five shapes the
answer turns on: a knob over a knob port, a dot over the same one, a knob over
an enum, a knob over a port the entry never stored, and a knob through a
nested face.


## The face port loses its node -- BUILT

Everything above about a `PortProxy` is the mechanism and no longer holds; what
it was there to GUARANTEE is unchanged and `test/proxy.js` is still the matrix
that says so.  The node is gone: `audio/PortProxy.js`, `AudioGraph._proxyFace`,
`_adoptFacePort`, `_dropProxy`, `_syncFacePort`, `CompoundMap.proxyPort` /
`unproxyPort` / `pm.leaf`, and `config.specPort` with them.

It existed for one reason: a port holds ONE source, and a compound boundary has
two wires wanting it -- the one the patch drew into the face, and the one the
compound drew inside itself.  Converting the outer one into a base freed the
source slot for the inner one.  Everything else about it was paid for that.

**A port takes one source PER LEVEL instead** (`engine/level.js`).  The level is
the compound path a wire was drawn inside -- `''` at the top, `'v'` for a wire
between two of `v`'s own components -- so both wires are ordinary tagged edges
on one port and neither can take the other's slot.  `AudioComponent.connect`
keeps them outermost first, and the only query is level-scoped (`sourceAt`),
so nothing can ask a port for all of what drives it.

`AudioGraph._faceEdges` is the flattening.  Walking inward from the wire's
destination, a CONTROL on a face stops the walk -- the edge takes that knob's
level and carries the knob's own config as its `spec` -- while a dot passes the
wire through and the walk carries on, ending at the leaf's own level in the slot
an inner wire would take.  One wire onto a face may become several edges, one
per leaf the port names, exactly as before.

`BufferEngine._fold` is the composition, where the port is read: each level's
value placed as a POSITION on the travel of the level beneath it, which is
where that level's own modulation departs from.  Recursive with no limit, so a
face on a face narrows again.  A STILL layer is folded once for the block --
a knob whose modulator is not moving is one position, which is most of them --
and the scratch a moving one needs lives on the component
(`AudioComponent.baseBuf`) rather than in the arena, which never gives memory
back and is rebuilt from on every edit.

Four things that fell out:

 - **The second pass over bases goes.**  `VoiceDomains.adjacency` walked the
   connection list and then every component's `bases`, because a base was a
   source no connection mentioned.  Every contribution is an ordinary tagged
   edge now, so the first pass is the whole of it.
 - **`connectBase` stays** for a genuine knob base -- `bases`, `visitDeps`'
   second loop and `_copy`'s base path with it.  Nothing in the engine produces
   one; what goes is the face port's use of them.
 - **A face knob's live value is published by the leaf it drives.**  There is no
   port of its own in the graph to hold the subscription, so `_backing` hands
   the FACE's config to the leaf's `onInputMsg` where a wire is layered over it,
   and `_fold` fills its `_pub` buffer -- same smoothing as a wired signal port.
 - **`AudioComponent` clamps a stored value again, always.**  The exception was
   for the proxy's own port, which carried a face's narrowed range; a face port
   is never built as a component, so the only range a built port has is the
   class's and the contract is unconditional.

The open fault this fixes: `compound-0/#index` in `psi-grinder` ran at 1 voice
while the envelope driving it and the oscillator reading it both ran at 32.
`VoiceDomains.feeds` reads an unsized source as mono and drops it for being
under two voices, and the walk reaches a compound through whichever of its
inputs settles first -- so a face port whose modulation arrived late was sized
before that modulation existed.  With nothing between the source and the leaf
there is nothing left to size wrongly.


## Open

**Two face ports on one leaf input.**  Delay Lama has both: a dot for wiring a
gate in (`padGate`) and the pad's press (`gate2`), each pointing at `pad.gate`.
The control owns the value and seeds it onto the leaf, so a value authored on
the DOT is overwritten at load -- under the old alias model the two were one
object and either one set it.  Nothing warns, and `test/fof.js` was driving the
dot, which is how this was found.

**A face element's caption is now part of its port's spec** (`label` in
`SPEC_KEYS`).  That is what names an automation lane after the knob it drives,
and it means a face port's label is no longer the leaf's.  The help chain names
the leaf either way (`leafRefs`), so documentation is unaffected -- but anything
else that assumed a port's label came from its class will now see what the face
author wrote.

**`armMode` has a sharp edge.**  `MixPan.gain0` and `FreqKnob.freq` are knobs
that are also common pass-through targets, so a freshly wired envelope into a
gain sits silent until a depth is set.  Narrowing the arm -- to face controls
only, or to elements that are knobs rather than any valued port -- is one line
if it grates.

**test/proxy.js mirrors the app's echo routing rather than using it.**
`App.toSub`/`stripPath` are methods on a Vue component, so the round-trip test
re-implements the two rules it depends on.  If those rules change, the test goes
on passing.

**A bipolar source reaches both ways; the ring shows one.** `KnobCtrl` draws
`base -> base + depth`, so `destsOf` answers the same -- one answer, which is
the point.  But a -1..1 signal drives the destination to `base - depth` as well,
which neither shows.  Pre-existing, and a convention to change in both places
at once or not at all.

**A buried port's live value.**  Range, unit and label are static and always
right.  The *base* of the reach is a value, and for a port that is buried AND
exposed on some face, a turn of that face knob is not in the harvest until the
next `add-comp`.  Closing it means inverting the face map to find which face
port aliases a leaf; not done, because a port with no face element cannot be
changed at all and one with a face element is read live already.

**Whether the harvest replaces `harvestMedia`'s `deep`.**  Two walks over the
same expanded tree at the same point in `App.command` is one too many.
