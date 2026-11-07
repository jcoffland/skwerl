# A Compound's Config: Authored and Derived

**Status: steps 0-3 built (2026-09-17).  Step 4 measured and NOT done -- see
*Why step 4 was declined*, which is the part of this to argue with.**

What a compound's face publishes lives under **`pub`**, a key the hoist owns and
rebuilds wholesale.  What it holds stays where it was.  `pub` is never saved,
never crosses to the audio thread, and is dropped by name in four places.

A compound's config carries two kinds of thing in the same keys: what the user
made, which a save has to keep and undo has to restore, and what the hoist
worked out from the internals, which is rebuilt on demand and never stored.
Nothing in the data says which is which, so every operation over a whole config
reconstructs the distinction for itself.

There are eight such operations.  They have to agree, and nothing makes them.


## The evidence

The failures below are not a list of past incidents.  They are the same failure,
and it recurs because the structure invites it.

**A sibling value survived exactly one save** (2026-09-17).  `writes` lived on
`state[<element>]`, which is the hoist's key.  `expandRefs` pushed the value onto
the rebuilt leaf and then replaced `state`, so the record was gone; the next save
had nothing to write and the setting came back as the entry's default.  Three
places decide what an instance owns and `writes` was named in two of them.

**A face port's depth was dropped at the library boundary.**  `copyOwned` kept a
list of its own that was two keys short, so every add of a linked compound -- a
paste, an undo, a group, a project load -- silently lost the modulation depth off
its face ports, and the modulation came back reading `raw`.  The fix was `OWNED`:
one list, everyone calls it.  The comment on it in `portConfig.js` is the
clearest statement of this whole problem in the codebase.

**A port the DSP proxied while the hoist republished the leaf over it.**  Three
places asked "does this face port own what it holds?" through three different
spec lookups.  The fix was `CompoundMap.faceInput`: one rule, three callers.

**A Vue proxy in the graph broke the drag copy** (2026-09-17).  `hoistFace`
publishes by direct assignment in three cases out of four, and Vue's reactive
`set` unwraps a proxy one level, so the invariant "nothing in the graph holds a
proxy" holds *by accident of where the assignment is*.  The fourth case builds a
fresh object around values read off reactive state, and those survive.
`structuredClone` then throws on a component that has never been anything but
ordinary to look at.

It took three passes, and the first two failed the same way: the leak is
**invisible in the source** -- `a.b = x` is safe and `{x}` is not -- so reading
the code found `inputs`/`data` and missed `{...held}`, where spreading a
reactive object copies every key *through* it and a `media` array a class
declares on its state element came across proxied.  What finally settled it was
an oracle rather than an argument: `test/guard.js` runs the real hoist over a
real reactive config and fails with the user's exact message
(`[object Array] could not be cloned`) and the path, and both unwraps are proven
load-bearing by removing them one at a time.

Each was fixed correctly.  Each fix was local, because the structure offers
nowhere else to put it.


## What the eight are

| | decides |
|---|---|
| `CompoundMap.faceStrip` | what a local compound saves |
| `Libraries.refConfig` | what a linked one stores |
| `Libraries.expandRefs` + `pushDown` / `pushWrites` / `pushData` | what an expansion puts back, and where |
| `Libraries.copyOwned` / `keepOnFace` / `portConfig.OWNED` | which keys of a port are the instance's |
| `CompoundMap.hoistFace`'s `own` branch | which keys of a port the leaf may overwrite |
| `CompoundMap.faceOnly` | what may cross to the UI |
| `CompoundMap.ownData` | which of a data bag may cross |
| `saved.js` (was `App.serializeJSON`) | which runtime keys a save drops |

One question, eight answers.


## The shape being proposed

Keep authored and derived apart **in the data**, so the question stops being
askable.

```js
{
  // authored -- what the user made; saved, undone, never rebuilt
  type, name, cat, ref, disabled, help,
  layout,                       // front end only (see engine/layout.js)
  ui, resize, controls, grow,   // the face
  inputs:  {<name>: {type, value, mod, modMode, midi, pad}},
  outputs: {<name>: {type}},
  state:   {<element>: {data}}, // the element names, and a linked instance's own
  writes:  {<element>: {<port>: {value}}},
  data:    {graph, history},    // the internals -- a local compound

  // derived -- the hoist owns this key outright and rebuilds it wholesale
  pub: {help, state, ...},
}
```

`pub`, not `face`: a class config already uses `face` for the layout a class
DECLARES (`engine/faces.js`, `strips.buildConfig`), and two meanings of one key
is what this document is against.

Every one of the eight operations becomes either "keep everything but `pub`" or
"rebuild `pub`".  It is dropped by name in exactly four places -- `faceStrip`,
`schemaOnly`'s `CLASS_LAYOUT`, `saved.js` (was `Libraries.clean`), and
`refConfig`, which builds from scratch -- and read through one accessor, `CompoundMap.pubState`, which
answers for a class component with the same read.

What it bought:

 - `expandRefs` copies the authored keys across through `faceOwn`.  It cannot
   drop one, because it no longer names them one at a time.
 - `_help` became `pub.help`, read in one place (`elHelp`).
 - The published face element became `pub.state[<name>]`, so the hoist no longer
   writes into a key a save reads -- which is what the `writes` loss was.
 - The proxy bug's one source is closed at the site: the two values the hoist
   carries INSIDE a fresh object go through `rawOf` (`engine/guardProxy.js`),
   and a DEV walk after every hoist names the path of anything else that gets
   in.  `test/guard.js` covers the walk.

**What it does not do:** a face port is genuinely both.  `inputs[<name>]`
carries an authored `type` and, for a control, the instance's value, depth, mode
and control mappings, while its range and units are the leaf's.  That is the
case the codebase already got right -- `OWNED` plus `faceInput`, one rule each,
already asked by everyone who needs them -- and it stays exactly as it is.


## What must not break

Each of these is behaviour that was expensive to get right.  A step that cannot
demonstrate it still holds does not ship.

### Multi-level modulation

A port takes **one source per level**, where the level is the compound path a
wire was drawn inside (`engine/level.js`).  A wire onto a compound's face and a
wire the compound drew inside itself both reach the same inner port and neither
displaces the other.  Each level keeps its own value, depth and mode, and
`BufferEngine._fold` composes them outermost inward, each level's result placed
as a position on the travel of the level beneath it.  A face on a face narrows
again, with no depth limit.

**The constraint this puts on any change here: a face control's port config is
identified by OBJECT IDENTITY.**  `AudioGraph._faceEdges` puts
`config.inputs[port]` on the edge as its `spec`, and `AudioComponent.layered`
tests `s.spec === spec`.  Three nested compounds each with a knob over one inner
port is four distinct objects.  Nothing may replace, copy or re-wrap those
objects between the hoist and the DSP -- which is exactly why `inputs` stays
authored and stays where it is.

Verified by `test/proxy.js` (the five shapes the ownership answer turns on) and
`test/faceport.js`.  Any step that touches `inputs` re-runs both, plus a render
diff against a project with nested modulated faces -- `obsidian-5` is the one
with 45 modulated ports and a documented baseline.

### External control mappings

A MIDI CC or a gamepad axis bound to a face knob lives in `SOURCES` (`midi`,
`pad`), which is part of `OWNED`, so a mapping travels with whatever owns the
port.  Two rules it depends on:

 - both walks that collect mappings treat a compound's own inputs like any
   other component's, and dedupe by `_index` (`mappedPorts`) -- two configs
   carrying one `_index` are one port.
 - `_mapFace` gives every face control a mailbox on the COMPOUND
   (`in:<compound>.<port>`), which exists from the moment the compound is added
   and never moves.  That is what lets what is in front of the leaf come and go.

`stripMappings` takes them off on the way into a library: a mapping is the
player's, not the component's.

Verified by `test/midi.js`, `test/gamepad.js`, and the CC-over-a-restricted-face-
knob case in `test/proxy.js`.

### Strips

A strip component's ports, face elements and footprint are a function of the
strip count, so its face is **laid out again** rather than carried in a patch --
which is what keeps a stale layout off the undo stack (`strips.js`,
`CompGraphHistory.onEdit`).  Two consequences here:

 - `buildFace` runs on every add and every strip edit and writes into the config.
   If derived face state moves under `face`, `buildFace` moves with it, and the
   `grow` geometry it merges has to land on the same side of the line.
 - a compound's face may name a strip's port (`base`), and a hoisted lane has no
   internal wire at all -- so resolution has to keep working through a face that
   names ports which did not exist when the compound was authored.

Verified by `test/grow.js`, `test/lanes.js`, `test/console.js`, `test/seq.js`.

### The echo, and what crosses

The UI reads its own graph back out of the worker's: a command is applied there
and echoed, and the echo is what the UI adopts.  Layout does not cross
(`schemaOnly`, `App._boxes`/`keepLayout`); a linked compound comes back as its
face alone (`faceOnly`); a leaf's `_` caches never cross (`ownData`).  A `face`
key would cross for a linked compound -- that is what the UI has instead of
internals -- and must not for a local one.

Verified by `test/face.js` sections 10-12, `test/project.js`, `test/cache.js`.

### The hoist's aliasing

Two things depend on the published entry being the leaf's own object and not a
copy: a value set inside the compound shows on the face with nothing to
republish, and an edit addressed to a face element lands in the leaf's data bag
(`CompGraphHistory._editTarget` patches through `state[name].data`).  Neither
`set-value` nor an edit addressed to a leaf re-runs the hoist, so a copy would go
stale immediately.  Moving the published entry under `face` does not change this
-- `face.state[name]` must still alias the leaf -- but it is the reason "make it
all copies" is not an option.


## Build order

Each step ships on its own, with its own tests, and is a strict improvement even
if the next one never happens.

**0. One rule for what a face owns.**  `CompoundMap.faceOwn`, and `faceStrip`,
`refConfig` and `expandRefs` all call it.  `writes` moves off `state[<element>]`
onto the compound's own key, with an `upgrade.js` migration.  **Done,
2026-09-17** -- this is what fixed the sibling-value loss.

**1. A tripwire.**  **Done, 2026-09-17** -- `engine/guardProxy.js`, called from
`hoistConfig`.  DEV-only: it walks the config and names the path of anything
that is a Vue proxy, the way `guardLayout` names a stale box read.  `rawOf` is
in the same file -- the cure beside the detection, since the one place that
cannot avoid the shape is the hoist's own composite.  `test/guard.js` covers
both, including what it must NOT cry wolf over: an alias, a cycle, a sample
buffer, a cache, the undo stack.

**2. `_help` becomes `pub.help`.**  **Done, 2026-09-17.**

**3. `state` becomes `pub.state`.**  **Done, 2026-09-17.**  The composite that
started this.  `elData`, `elLeaf`, `faceLeaf`, `_editTarget` and the media
harvest all read through `pubState`; six direct readers in the UI were routed
through it and the other 54 files were already behind the accessors.

**4. Alias ports and outputs.**  **Measured, not done -- see below.**

**5. Delete what the split makes redundant.**  Done to the extent 0-3 allow:
`ownData` is one function instead of two, and `faceStrip`, `refConfig` and
`expandRefs` all go through `faceOwn`.  The rest of it was `hoistFace`'s merge
branch, which needs 4.


## Why step 4 was declined

The proposal was to move an ALIAS port's derived spec -- a dot, which owns
nothing -- into `pub.inputs`, and outputs wholesale.

**The defect is real.**  An alias port is published by replacing the object
(`config.inputs[name] = at`), so the face's authored declaration is destroyed:

```
declared type before:  audio
after the hoist:       signal      (the config IS the leaf's port object now)
what a save writes:    {"type":"signal","value":800}
```

That is the same shape as the `writes` loss -- authored data on a key the hoist
owns.

**It cannot currently bite.**  A face port's type is only ever set from the
endpoint being dragged in (`faceElement`), and re-pointing one sets it again
(`FaceEditor.withPortType`), so the declaration and the leaf always agree.  The
divergence needs a face port authored by hand against a different type.

**And the same looseness is load-bearing elsewhere.**  `faceOwn` reads `OWNED`
off `config.inputs[name]`, which for an alias is the leaf's object -- so a value
on a dot is stored by `refConfig` and pushed back by `pushDown` on load.  That
is how a linked instance keeps a value set on a dot.  Tightening `faceOwn` to
genuinely-owned ports alone would break it.

**The cost is 80 read sites**, including wire validation
(`ComponentGraph.addConnection`), port drawing, `facePorts`/`autoFace`, and
`CtrlMap.mappedPorts` -- none of which the Node suite exercises the way a
browser does.

So: a latent defect that cannot currently occur, against a broad change to the
one part of this the codebase already got right, with regression risk
concentrated in behaviour that is expensive to re-earn.  Wrong trade.  If a face
port ever needs to declare a type the leaf does not have, this is the step that
enables it, and this section is the reason it was left undone.


## Docs this changes

`docs/Audio_Component_Interface.md` -- *The Face*, *Sibling Ports*, *Libraries*,
and the config sketch under *Compound Components*.  `docs/Port_Metadata.md` --
nothing in its rules changes, but "what the hoist publishes" is named throughout
and every reference moves.  Code comments in `CompoundMap.js`, `Libraries.js`,
`components/uiElement.js` and `engine/faces.js` all describe the current split
and have to describe the new one.

Update them **in the step that changes them**, not afterwards.  Four of the
failures at the top of this document were found by reading a comment that was
still true of an older design.
