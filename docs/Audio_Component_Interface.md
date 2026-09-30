# Audio Component Interface

Defines a JavaScript Audio Component and it's interface with the Audio Engine.

## Global Context

The `ctx` object contains the following:

 - `voices`: the component's own voice records, one per slot in its audio and
   signal buffers.  `voices.length` is what to size per-voice state from -- it
   is decided per component, so it is not the same for two in one patch.
   Iterate it and skip a voice that is not `active`.  Set `live` on one your
   component knows is still sounding -- an envelope in its release -- and it
   will not be taken while you say so.
 - `nVoices`: how many of those slots can hold a sounding note.  A component
   carries twice its polyphony in slots so a released voice can ring while a new
   one starts.
 - `stack`: the voice stack factor in force, 1 when there is none
 - `lastVoice`: the most recently started voice, in this component's indices
 - `channels`: size of the channel array in audio buffers
 - `rate`: audio sample rate
 - `frame`: Current audio frame
 - `time`: Audio time at start of frame
 - `tempo`: f32 array providing the tempo for each sample
 - `phase`: f32 array (0.0 to 1.0)
 - `songLength`: where the song ends, in beats -- or in seconds when
   `songTimed`, which is how the project set it.  0 is a song with no end.
 - `songTime`: seconds the transport has run, at block start.  `time` is the
   audio clock, whose zero is not the song's and which a loop does not rewind.
 - `barBeats`: beats in a bar, from the project's time signature.  What a length
   in bars is worth to a component keeping one of its own -- an Automation lane
   -- since the transport counts beats and nothing else.
 - `nextSeed()`: A fresh u32 PRNG seed.  Call it per generator in the
   constructor -- two instances of a component must not share a stream.
 - `update(index, buffer)`: Callback from the component `update()` function.
 - `warn(msg)`: Something the patch should know about that is not an error.
 - `take(id, msg)`: For a component holding audio the main thread has to find
   somewhere to put -- a Sampler recording something too long to keep.  `this.cid`
   is the component's own id, set after construction.  See docs/Long_Clips.md.

## Class Methods

 - `static config()`: Return a JSON config object.
   - Data types:
     - `audio`: `[voices][channels][128]`
     - `signal`: `[voices][128]`
     - `scalar`: `[voices]` one value per block
     - `enum`: One string per block
   - `port: false` on an input: value-only, set on the face and never wired, so
     it gets no port of its own.
   - How wide a component runs is decided from its inputs, and a handful of
     config flags change that -- `polySource`, `perVoice`, `voiceStack`,
     `collapse`, `voiceless`, `hold`, `mix`.  See Engine_Architecture.md,
     "polyphony is a width, not a domain".

 - `constructor(ctx)`: Initialize state.  All allocations should be done here.
   There is no `reset()` hook: a reset IS the constructor, since a transport
   stop rebuilds the graph and every component with it.  A class that wants to
   clear its own state part way through -- on a `reset` port, or an edit -- is
   free to have a method for it and call it, but nothing in the engine will.
 - `update(ctx)`: Called ~30Hz. Populate `state` buffers for UI visualization.
 - `process(inputs, outputs, ctx)`: The high-priority DSP loop.

 ## Example

```js
export default class ADSREnvelope {
  constructor(ctx) {
    this.state  = new Array(ctx.voices.length)
    this.visual = new Float32Array(1024)
    this.vbuf   = new Uint8Array(this.visual.buffer)
    ...
  }


  static get config() {
    return {
      inputs: {
        audio:   {type: 'audio'},
        gate:    {type: 'signal'},
        type:  {
          type: 'enum',
          choices: ['adsr', 'ad', 'ar', 'pluck'],
        },
        attack:  {
          type:     'scalar',
          ui:       'knob',
          scale:    'log',
          label:    'Attack',
          min:      0.0,
          max:      8.0,
          default:  0.2,
          format:   'duration',
        },
        ...
      },

      outputs: {
        audio: {type: 'audio'},
        env:   {type: 'signal'},
      },

      state: {visual: {ui: 'adsr'}}
    }
  }


  update(config, ctx) {
    if (this.changed) {
      this.changed = false

      // Update visual
      ...

      // Send visual bytes using engine supplied state index
      ctx.update(config.state.visual._index, this.vbytes)
    }
  }


  process(inputs, outputs, ctx) {
    const type = inputs.type

    if (type != this.lastType) this.changed = true

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const state  = this.state[vo]
      const attack = Math.max(0.001, inputs.attack[vo])
      ...
      for (let s = 0; s < 128; s++) {
        const gate = inputs.gate[vo][s]
        ...
        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch][s] = inputs.audio[vo][ch][s] * state.level

        outputs.env[vo][s] = state.level
      }
    }
  }
}
```

## Playing a Pattern

Everything that plays a bounded thing over time -- Beat Seq, Piano Roll, Curve,
the Sampler -- shares one transport, so they all answer a gate the same way.
Two inputs, and `src/algo/PlayHead.js` for the rest:

```js
gate: {type: 'signal'},    // rising edge plays from the top
play: playInput('loop'),   // trigger | one-shot | loop | bounce
```

A rising edge starts it; `play` says what follows:

 - `trigger`: runs to the end, whatever the gate does after the edge
 - `one-shot`: runs to the end, or stops on the falling edge
 - `loop`: wraps until the falling edge
 - `bounce`: forward then backward until the falling edge

An unwired gate is normalled, and what to differs by mode.  The looping modes
free-run against the song, so Beat Seq, Piano Roll and Curve all lock to its
beat 0.  The finite ones need starting: a component with a voice of its own
(Curve, Sampler) falls back to that voice's gate, so an envelope needs nothing
patched, and one without (Beat Seq, Piano Roll) sits idle -- there is nothing
there to start it.  Curve's absolute time bases are the exception either way --
`Hz`, a frequency, and `Sec`, the same clock read as a duration -- since that
clock is the audio context's, whose zero is not the song's.

`PlayHead` is closed-form off an origin rather than integrated, which is what
lets an ungated loop lock to the song: pass `ctx.beat` as `now` and 0 as the
origin, and every pattern puts its start on the transport's own beat 0,
whatever its length and whenever it was added.  Units are the caller's -- steps
for Beat Seq, beats for Piano Roll, cycles for Curve, frames for the Sampler.
Changing the rate or the span re-anchors the origin so the head carries on from
where it is, which also makes a modulated rate behave exactly like integrating.
So does changing the play mode, which changes how elapsed distance folds into a
position.  Swapping the clock itself -- Curve's time base moving between beats
and seconds -- is the one the head cannot see coming, since an origin in the old
clock's units means nothing in the new one's: call `rebase()` with the new
clock's `now` and it works the origin out again from the position.  A component
setting is never a reason to start a pattern over; only a gate edge is.

A wired clock (a `phase` input) has no absolute position, only a delta, so a
component following one accumulates its own beat count and forfeits song-lock.

Closed-form is also what lets the transport MOVE.  A seek from the timeline, or
a wrap at the end of the loop region, sets `ctx.beat` and nothing else: every
song-locked pattern lands where it should on the next sample, with nothing to
tell it and no seek handling of its own.  What integrates carries on as it was
-- a delay's tail, an envelope in its release, a free oscillator's phase -- which
is what a seek means everywhere else too.  A component that wants to realign on
the transport reads `ctx.beat` (see Sync Phase); one that doesn't, doesn't.

## Showing Every Voice

A display that reads a modulated input has to say which note it is showing, or
it silently shows the first one.  Every view that draws one does it the same
way: one shape per sounding voice, the newest bright on top and the rest faint
behind it, each in the hue `src/ui/voiceColor.js` gives that voice -- the Scope,
the filter response, the shaper curves, the ADSR, a modulated knob's ring.
Voices fan out either side of the element's own phosphor rather than around the
wheel, so the family holds whichever voice is sounding (see *Drawing a Face
Element*).

There are two routes to the numbers, and which one a component takes depends on
who can compute the picture.

**The UI can.**  Then nothing is needed from the component: the engine already
publishes what the DSP used, per voice, for any input a view subscribes to
(`[current voice, ...values]`, NaN where a voice is silent -- see
`BufferEngine._pub`).  A view mixes in `src/ui/voiceDraw.js`, lists the ports it
draws, and gets the voices, the dedup, the pen and the redraw:

```js
mixins:     [voiceDraw],
liveInputs: ['freq', 'res', 'gain'],

computed: {curves() {return this.voiceDraws('freq', vo => this.params(vo))}},
```

`voiceDraws` hands back one entry per sounding voice with the current one LAST,
so drawing them in order lands the newest on top, and voices whose parameters
agree collapse into one entry -- a unison stack is one curve, not sixteen.

**Only the component can.**  A curve that comes out of the DSP's own maths --
a waveshaper's cycle, a shaper's transfer curve -- is rendered where that maths
lives, into a `VoicePlot` (`src/engine/VoicePlot.js`), which sends one state
message holding a curve per voice.  It re-renders a voice only when that voice's
parameters move, and sends only when something did:

```js
this.plot = new VoicePlot(ctx.voices.length, POINTS, 2)   // 2 parameters

update(config, ctx) {
  this.plot.update(config, ctx, 'wave',
    vo => {pars[0] = ins.pw[vo]; pars[1] = ins.smooth[vo]; return pars},
    (curve, vo) => {for (...) curve[i] = ...})
}
```

`SignalPlot` draws that payload; a bare buffer of samples still draws as one
curve, so a component with nothing per-voice to say changes nothing.

**A LINKED compound's face has no internals.**  It is a black box, so a view on
one has no inner component whose port it could subscribe to -- only what the
face itself publishes (see *The Face*, below).  The first route is therefore
closed to any view that has to work on a library face, however simple its
numbers are.

That is also the route for a number the DSP derives rather than reads -- a play
position, a phase.  Either way it is one value per voice, so `VoiceValues`
(`src/engine/VoiceValues.js`) sends it in the same
`[current voice, ...values]` shape the engine uses for a port, and only when
something moved:

```js
this.shown = new VoiceValues(ctx.voices.length)

update(config, ctx) {
  this.shown.update(config, ctx, 'curve', vo => this.heads[vo].pos)
}
```

`src/ui/voiceValues.js` reads either payload -- `marksOf()` turns one into
`{value, vo, live}` per sounding voice, deduped, newest last.  That is what the
Wavetable's frame, the Sampler's play position and the Curve's progress lines
all draw from.

## Ports That Take Their Type

A port declared `auto` becomes whatever it is wired to.  An input takes its
source's type; an output names the input it follows:

```js
inputs:  {signal: {type: 'auto', bypass: 'signal'}},
outputs: {signal: {type: 'auto', from: 'signal'}},
```

That is the whole of Voice Stack's wiring, where it used to be a signal pair
AND an audio pair to carry either.  Unwired, a port falls back to `auto:
'<type>'` on the declaration, or to `signal`.

An output may follow more than one input, and is then the WIDEST of them --
audio over signal over scalar.  Math's does (`from: ['x', 'y']`), which is what
lets one be a VCA: an audio pair against a mono envelope stays a pair, each
channel run against the same envelope.  A component wanting that reads the
narrower side once per channel rather than per sample -- `chan()` in Math.js.

A trailing `*` names every input with that prefix, which is how an output
follows a set that GROWS: an Input Select declares `from: 'in*'` and its output
is the widest of `in0`, `in1`, ... however many of them there are.  The inputs
still resolve one by one, so a switch may hold a mix of shapes and has to read
each as it finds it (`sample()` in InputSelect.js).

Resolution runs on every shape change, before the domain analysis and the
plan (`AudioGraph.resolveTypes`), and settles a chain by repetition.  What it
decides lands in `_type`, and everything that switches on a port's type reads
it through `portType(cfg)` -- allocation, the transfers, the debug checks.

**Nothing is reallocated when the type moves.**  An auto port is allocated at
the widest shape -- audio -- and the same outer array is re-pointed at the part
of it the resolved type needs (`AutoBuffer`): `buf[vo]` is a channel pair, a
`Float32Array`, or a number.  Only one is live at a time, so the shapes need
not agree with each other, and the array's identity never changes -- a consumer
that cached it and a plan that aliased it both stay valid.  The cost is the
audio shape whatever it resolves to: 512 B per voice more than a signal port.

A component reading an auto port sees a plain buffer of the resolved shape and
indexes it exactly as it always has.  Where it has to handle more than one, the
shape is on the buffer -- a number, a `Float32Array`, or an array of two.

`enum` is the one type that stays out.  It is one value for the component
rather than one per voice, and nothing produces one, so nothing could resolve
to it.  An enum INPUT already takes any numeric source and maps it onto its
choices, which is the direction that matters.

## Relays

A component declared `passthrough` is not a DSP node at all.  The graph
resolves straight through it, so its consumers hold the real producer's buffer:
no step is compiled, no buffer is allocated, and each consumer's transfer is
chosen from the producer's type exactly as if the wire were direct.  `Node` is
the whole of it -- one input, one output, and a fan-out you can re-point in one
move instead of ten.

Which is also why a relay's ports need no type: they are never consulted.
Audio, signal, scalar or enum, whatever the producer sends is what arrives.

Two things follow for anything else built this way.  A relay's own input is
where its source is read from (`AudioGraph._relaySource`), not the connection
list -- on a compound face the wire names the compound, and the relay is the
leaf inside.  And wiring one re-points everything downstream of it, so
connections arriving in any order still settle (`_rewired`).

## Inspector Controls

The inspector shows one component's face enlarged, so its ports and knobs are
reached there rather than listed twice.  What it DOES list is the settings a
component declares in `controls`: those live in `config.data`, have no port and
no face element, and this is the only place they can be reached.

`src/components/CompControls.vue` lays them out -- one labelled row each -- and
can lay out a component's port controls the same way (a slider where the face
has a knob, a select or a button keeping its kind), which is what
`settingsOnly` turns off.

A compound is not a special case: its face publishes what its internals hold, so
`src/components/uiElement.js` resolves an element the same way there as anywhere
-- for the inspector exactly as for the grid.

Settings kept in `config.data` have no port, so a component declares those:

```js
controls: [
  {path: ['patterns', '@pattern', 'len'], label: 'Beats', ui: 'number',
    min: 1, max: 4096},
  {path: ['mod'],       label: 'Division',      ui: 'select', choices: [...]},
  {path: ['scaleLock'], label: 'Snap to Scale', ui: 'toggle'},
]
```

`path` addresses `config.data`, where a `'@key'` segment is an index read from
`data[key]` -- so `['patterns', '@pattern', 'len']` follows the active
pattern.  `ui` is `number`, `text`, `select` or `toggle`; a `select` may carry
`labels` mapping each choice to its display text.  Edits go through the
undoable `edit` command, like any other change to `data`.  A Button's caption
is one of these: what it says on it is the instance's, not the class's.

## Where a View's Data Lives

A face element addresses `data` the same way `controls` does: `data` is the key
its settings live under -- or a PATH of keys, `'@key'` and all -- and `index`
which entry of what that names.  A Beat Seq's steps live in whichever pattern
is on show, so its element says `data: ['patterns', '@pattern']`, and a Lanes
lane's clips are `data: ['lanes', s, 'clips'], index: 0`
(`src/components/uiElement.js`, `elPath`).  A segment that is itself a path is
the same thing reached further in: the key is whatever that path holds, so a
lane's group is `['groups', ['lanes', s, 'group']]`.

That is where the view READS, and so where it has to write.  There are two roots
and a view must say which it means:

 - **the element's own subtree**, `elDataPath(comp, ui)` -- what the element
   itself holds: a pattern's steps, a curve's points, a clip and its edits.
   `elListPath` is the same without the entry index, for the whole-array write a
   list needs (an entry that does not exist yet has nothing to invert).
 - **the component's own keys**, `['data', ...]` -- which pattern is on show,
   the list of lane names, an editor preference.  These belong to the component
   and are shared by every element of it.

Both are paths into the `config.data` of the component the `edit` command
ADDRESSES, because that is where a patch is applied from.  On a compound face
that component is the leaf behind the element -- the element's name resolves to
it (`AudioGraph.onEdit`) -- which is why what an element holds is written under
`data` and never under `state[name].data`, whichever side of a face the edit
came from.

A view that names its own key instead is a view that cannot be used twice on one
component: both copies would draw and edit the same entry.

## Help

What a component and each of its elements ARE is written in Markdown, one file
per component, outside the code:

```
src/help/en/AutoTune.md                       a class, by its type
src/help/en/lib/strings/Electric Guitar.md    a library entry, by its name
```

The file opens with what the component is, then a section per element, named
exactly as the UI addresses it:

```md
Pitch correction: track what the audio is singing, and shift it there.

## input.audio
The audio to tune.

## state.trace
Where the note was found and where it was put.
```

A class declares none of this.  A port's range and format are in its spec
because they are what the port IS; the prose about it is documentation, and it
lives with the rest of the documentation -- which is also what makes another
language a directory rather than a rewrite.

The help panel down the right of the window shows it: every element declares
where its help lives and the panel reads whatever the pointer finds (see
**The help panel** below).

**Where a text lives** is said as a ref, `<who>:<section>.<name>` --
`AutoTune:input.audio`, or `AutoTune:` for the component itself
(`src/engine/helpRef.js`).  A port created by a strip keys off `base`, the name
its family shares, so one section documents every lane of an Automation and
every channel of a Console.

**What an element asks for** is not one ref but a list of CANDIDATES, nearest
first, of which the first with anything to say wins (`elHelp`, resolved by
`src/help/index.js`).  Three sources, in order:

 1. `help` on the element itself -- an override, written as text.  A compound
    authored by a user has nowhere else to put one, and one authored anywhere
    can say something truer about a knob than its innards do.
 2. what the hoist worked out for a compound's face (`pub.help`).
 3. this component's own file -- a class by its type, a library instance by its
    entry.

A list rather than an answer because the two halves are known in different
places: what a face element inherits is resolved where the compounds are (the
worker), and which of these files exists is known only where they are (the UI).

**A compound's face inherits.**  `CompoundMap.helpChain` walks from the face
element down towards the leaf one level at a time -- unlike the rest of that
file, which jumps straight to the leaf -- and:

 - an override on any level ends the walk there.  The nearest thing said about
   the element is the answer: a compound that renamed a knob is not describing
   what its innards call it.
 - every level with docs of its own is somewhere to look, outermost first.  So a
   library entry's own file is asked before the class inside it, and the class
   is still there behind it for what the entry does not mention.

None of that is stored.  A face element carries a copy of no ref and no text
(unless it IS an override), `pub.help` is rebuilt by every hoist and dropped by
every save, and a library whose docs improve reaches every instance of it.

Adding a component means adding its file -- and nothing enforces that, since an
element with no help simply says so.  What IS enforced is drift: `test/help.js`
fails on a section that names an element the component does not have, so a port
renamed cannot leave its documentation pointing at nothing.

Only the UI ever loads any of this, and only what is asked for: a file is
fetched the first time something wants it.  The worker knows where a help text
lives and never what it says.


### The help panel

The panel is fed from the DOM, because what the pointer is over is a question
only the DOM can answer.  An element declares where its help lives and the
nearest ANCESTOR that declares one answers for everything inside it -- so a
toolbar explains its own buttons, a component explains the gaps between its
knobs, and neither needs a word said per item.  One `mouseover` listener and a
`closest()` are the whole lookup (`src/help/panel.js`).

It collapses rather than closing: the divider beside it is the same widget as
the one over the bottom panel, with the same arrows and the same three stops --
collapsed, wherever the grip was last left, the whole pane -- driving the help
panel's store instead (`PanelDivider`'s `store` prop).  **F1** puts it away and
brings it back at the width it was left.  There is no close button in it, since
a panel that can only be shut from inside itself is one you cannot get back to.

The `?` in it turns the pointer OFF, and then the box beside it searches: every
section of every file, by name and by content, ranked so a name matches first
(`loadAll`, `searchHelp`).  A result IS a ref, so picking one is the same thing
as hovering whatever answers to it -- which is how to read about a control on a
component that is not in the patch, or one the pointer would have to travel
through half the UI to reach.  Searching is the one thing that reads every file,
so it is the one thing that asks for them all.

A declaration is `v-help`, and the ref is DERIVED rather than typed out: the
file is the declaring component's own name (`helpArea` where one area spans
several of them) and the section is the name the thing already has.

```pug
.menu-bar(v-help)                            ui/MenuBar.md, its opening text
  button(v-help="'tool.undo'")               ...its `## tool.undo`
  .thing(v-help="null")                      nothing here; the bar answers
  .el(v-help="chain")                        candidates worked out elsewhere
```

So a UI ref is `ui/<area>:<kind>.<name>`, and a section name is any
`<kind>.<name>` -- `tool.` for a button on a bar, `item.` for a menu entry,
`tab.` for a tab, `part.` for a region that is not a control.  Nothing checks
the kinds against a list: what kinds exist is decided by whoever writes the
refs.

Three things fall out of deriving them:

 - **A name is written once.**  A menu entry sends `save-project`, App switches
   on it, and `## tool.save-project` documents it.  Render on the menu and
   Render on the bar are one section, because they are one action.
 - **A tool descriptor carries a `key`, not a ref** (`ui/panelTools.js`).  The
   file half is the publishing VIEW's, so a curve editor's tool is documented
   with the curve editor wherever the bar it lands on happens to be.
 - **Drift is checked.**  `test/lib/uiRefs.js` reads the refs back out of the
   source; `test/help.js` fails on a UI section nothing declares, and
   `scripts/HelpCheck.js` lists the refs with nothing written.  A ref built from
   a variable is known by its kind alone, which is what the check allows for.

An element whose candidates are COMPUTED -- a face element, whose chain the
compound hoist worked out and whose nearest candidate may be text rather than a
ref -- hands them over by node instead of by attribute.  `v-help` takes the
chain, writes `data-help` for the walk to find, and keeps the chain in a
WeakMap, so nothing has to be taken back out of it.

## Where a Face Comes From

A class declares two different things and they are built on different threads.

What a component **is** -- its ports, its state, its `data`, and how many strips
it has -- is SCHEMA.  `buildConfig` (`src/engine/strips.js`) makes it, and both
sides run it: the audio thread on the component it is about to allocate buffers
for, and the main thread on the one a palette entry or an added lane would be.

What it **looks like** is LAYOUT, and it lives under one key:

```js
face: {name, cat, width, height, resize, controls, grow, ui}
```

`buildFace` (`src/engine/faces.js`) applies it, on the main thread alone.  The
audio thread draws nothing, so nothing it sends back gets a say in how a
component looks -- which is what lets a face be designed in a file rather than
declared in code.  Where the face comes from:

 1. `src/faces/<Class>.json`, where one was designed
 2. the class's own `face`, under whatever the file says

The two MERGE, key by key.  A file holds what the editor writes -- the elements,
the size, the resize range -- and the class goes on owning what the editor
cannot change, so a file saying nothing about `controls` is not giving them up.
With no elements from either, `autoFace` makes some from the ports and state.

Then any element that repeats per STRIP is expanded where it stands, and
`facePorts` gives a dot to every port the face did not place -- so a port added
to a class arrives wireable without anyone reopening the editor.

Almost every class keeps its face in a **file**; only the six whose layout is a
function of the strip index keep one in source (see *Strips Created On Demand*).

`grow` splits along the same line.  `{count, max, explicit}` is schema -- it
decides which ports exist -- and `{x, y, base, port, side, noun}` is on the face.
`buildFace` puts the two back together on the instance, so everything that draws
sees one whole `grow`.

**Layout does not cross to the audio thread.**  `schemaOnly` takes `ui`, `face`,
`resize`, `cat` and `controls` off every class component on the way out
(`AudioEngine.sendCommand`).  Exactly those keys and no more: the worker echoes
what it was sent and the UI adopts the echo, so anything dropped has to be laid
on again as it lands.  A COMPOUND keeps its face -- that one is the project's,
stored rather than declared, and there is no class to rebuild it from.  Where a
component sits and how big it was dragged are the instance's and travel.

`configFor(type, data)` is the two together, and every main-thread caller that
wants a drawable component goes through it.  A face is laid out again whenever
a config arrives or its port set moves (`CompGraphHistory.onAddComponent` and
`onEdit`), so a designed face reaches every instance of it and a layout saved
by an older build is replaced rather than restored.

A **strip component is never designed here.**  Its layout is a function of the
strip index and the count, which a data file has no way to hold, so `Edit Face`
is not offered on one (`App.canEditFace`) and those faces stay in the class.

## Strips Created On Demand

A component may hold a stack of the same thing -- an Automation's lanes, a
console's strips, a Lanes' lanes -- and grow it.  Two halves:

 - **`grow`** (`src/engine/grow.js`) decides how much of the face SHOWS and how
   big the footprint is.  The count lives in `config.data`, so it persists and
   moves through the `edit` command like any other setting.
 - **`strips`** (`src/engine/strips.js`) decides how much of it EXISTS.

A strip is built when it is COUNTED, so a component costs what it uses rather
than what it could hold -- a Console with three channels carries three strips'
ports and elements, not 32.

**A `#` in a name is the strip index.**  One declaration is one port per strip,
and the face says it the same way: an element mentioning the index is one
element per strip, and everything else is drawn once.

```js
grow: {count: 'lanes', max: 64},

outputs: {'out#': {type: 'signal'}},   // out0, out1, ... up to the count

ui: [{ui: 'port', output: 'out#', units: 'cells', r: -0.13,
  t: (i, n) => i * LANE + 0.1}],

static get stripLists() {  // the config.data arrays with one entry per strip
  return [{at: ['labels'], blank: () => ''},
    {at: ['clips'], blank: () => []}]
}
```

A `'*'` segment in `at` stands for every entry of the array before it, for a
per-strip list held once per bank.

An element is one per strip when it says so: a `#` in a name it BINDS
(`input`/`output`/`state`), or a value computed from the index.  Nothing else is
looked at, so a colour of `#4ade80` and a label saying anything are safe.

A geometry value may be a number or a function of `(i, n)` -- the strip index
and the COUNT.  `n` is what tells an element drawn past the last strip that it
is the spare, and the only strip there is that it has a whole row rather than
its share of one:

```js
t: (i, n) => i < n ? i * LANE + 0.19 : i * (n < 2 ? 1 : LANE) - 0.15
```

A name a family also produces may be declared LITERALLY, and that is an override
of that one strip rather than a port of its own -- an Input Select's `in0`
carries the bypass and the rest of `in#` does not.

The two halves belong to different threads.  The PORTS are schema, and both
sides build them from the same `#`; the FACE is layout, and only the main thread
ever expands it (see *Where a Face Comes From*).  `base` is not written by hand:
it is the family name with the `#` taken out, so one help section documents
every strip.

How MANY there are is the other question, and it is not stored: a strip exists
while something REFERS to it, and the count is one past the highest strip
anything names (`settleStrips`).  Three kinds of reference, any one of which
holds a strip:

 - a **wire** on one of its ports, either end -- and any of its ports, not only
   the one wiring reaches for: a Console channel whose fader is driven is a
   channel in use
 - a **compound's face** naming one.  A hoisted lane has no internal wire at
   all, so without this every compound holding a strip component would collapse
   the moment its editor was opened
 - **data** it holds: a `stripLists` entry that differs from `blank()`
 - a **value the user set** on one of its ports -- a fader moved, a modulation
   depth, a MIDI mapping.  A channel someone has set up is a channel in use,
   wire or no wire.

So the count follows its references instead of watermarking them.  Unwiring the
top output of a switch takes it away again; a curve dropped on a lane keeps that
lane, because the curve is itself a reference.  Nothing is corrected after the
fact, because nothing drifts -- the same walk answers on load, after an edit and
after an undo.

The walk is the UI's, and it runs where the room is (`Grid.settle`): the count,
the ports, the face and the footprint move together, inside whatever block the
edit that caused it opened, so one undo puts a wire and its strips back at once.
A shrink can never fail, since it asks for less room than it has; a grow can,
and then that component alone is left as it was.  On load it runs once and
whatever does not fit is left where it is.

**One settle per EDIT, never one per command.**  The changes are collected as
they are issued and answered as the outermost block closes.  Two things break
otherwise, and both lose the wire being worked on:

 - a reroute deletes before it adds, so a settle in between drops the port the
   second half is about to name -- and `ComponentGraph.addConnection` rejects a
   wire naming a port that does not exist, in silence.
 - a live drag cuts its wire TRANSIENTLY, so the change can be heard before it
   is accepted.  Resizing on that leaves nothing to put back when the drag is
   cancelled, and nothing on the undo stack either, since a transient edit is
   not recorded.  So the settle waits while a transient window is open; the
   disconnect still reaches the audio thread, so the audition is unaffected and
   only the layout waits for the edit to be accepted.

A grow pushes whatever is in its way, transitively (`makeRoom`).  A shrink
moves NOTHING: what a grow pushed out stays out, because the layout is the
user's and a component sliding back under the pointer is not a correction.
Undo still restores it -- the push it inverts is a recorded move.

Components that grow by reference hold one strip MORE than they count -- the
spare, whose port is the reach for the next (`stripsFor`).  `explicit` takes all
of this out: a Lanes holds exactly what it counts, `stripsNeeded` answers 0 for
one, and lanes are added by asking (`Grid.insStrip`, `Grid.delStrip`).

Deleting one from the MIDDLE is a different thing from letting go of the top,
and it is the only thing that renumbers.  The component's context menu offers
`Delete <noun> N` for the strip the pointer is over (`growHit`, `grow.noun`),
and the Lanes editor offers the same for the selected lane.
`Grid.delStrip` is the one path: it takes that strip's wires with it and moves
the wires above it down.  A class that names its strips by KEY and moves its
own data (`stripKeys` and `stripData`, as Lanes does) may be handed a LIST of
rows instead, deleted wherever they are as one edit -- two deletes in a row
would each be worked out from a config the first had not reached yet.

Both sides build the same port set from the count.  The worker builds one from
the `data` a project arrives with (`buildConfig`); the UI builds the patch that
changes it (`stripEdit`), and the worker applies that same patch, allocating the
buffers the new ports need and dropping the ones that went
(`AudioComponent._syncPorts`).  So an add or a delete is one ordinary `edit`,
undoable like any other.

A strip's PORTS are named per strip; its ELEMENTS need not be.  The same view
repeated down a stack shares one name and tells the strips apart by its `data`
path -- one name for the whole stack, one message index, one place to document
it.  A per-strip name is for a per-strip signal (see The Face).

A strip is named by its POSITION, which is what makes a delete from the middle
work: the data and the port values come DOWN a place and the top strip's ports
go.  Every surviving port keeps its name, and so its message index, and so
whatever the UI subscribed on it.  The connections move to match -- that part is
the grid's (`stripWire`, `Grid.delStrip`), inside the same undo block.

The `data` lists move only when something ABOVE the change has to move.  A strip
appended, or trimmed off the end, leaves them alone -- which is what makes
unwiring the top lane of an Automation and wiring it again non-destructive: its
curve was never taken out of the list, only the count came down past it.

## Compound Components

A compound is a component with no class: its implementation is an internal graph
of other components.  It has no DSP node of its own -- the worker flattens its
internals into path-keyed leaves (`compound-0/osc`), so the audio loop still
runs a flat graph.  Compounds nest.

```js
{
  type:    'compound',
  name:    'Oscillator',   // display name, follows the component id
  cat:     'utility',      // palette category
  width:   3,              // face size, in grid cells
  height:  2,
  resize:  {minX: 1, minY: 1, maxX: 16, maxY: 16},
  inputs:  {freq: {type: 'signal'}},    // external ports, as for a class
  outputs: {signal: {type: 'audio'}},
  ui:      [...],          // the external face
  data: {
    graph:   {components: {...}, connections: [...]},   // the internals
    history: {undo: [], redo: []},        // their own undo stack
  },
}
```

Editing internals is ordinary graph editing one level down, with its own undo
stack; the worker never rebuilds the compound, it patches the leaves.

### The Face

`ui` is a component's face: a flat list of elements.  Every element that IS
something on the component binds an `input`, an `output` or a `state` element
**by name**, and that name is the whole of what the UI addresses it by --
`(component id, name)`, for a value, an edit, a message subscription or a media
drop alike.  The engine keys the message index off it (`state:<id>.<name>`,
`AudioComponent._mapStateParams`), so the name is not a label beside the
addressing: it IS the addressing, and an unnamed element has no index at all.

Two things follow.  A view of the component as a whole -- a Note Quantize's
keys, a Chord Maker's grid, a filter's response curve -- is named all the same,
with an empty entry in `state`: it holds nothing of its own (what it draws is
the component's `data` and the ports around it), but it must be reachable, and
a component may hold two of them.  Decorations are the exception: `panel`,
`label` and `icon` bind nothing and hold nothing, so they have no name, no index
and nothing to say about the component.

An element's name is not per-instance.  Where a strip repeats the same element
down a stack, all of them share one name -- a Lanes' `curve` and `label`, an
Automation's `label` and `curve` -- and which one an element shows is its `data`
path's business, not its name's.  A per-strip name is for a per-strip SIGNAL:
each Console channel's meter is its own live push from the worker, so each needs
an address of its own (`level0`, `level1`, ...).

What a control *is* belongs to the port, not to the widget over it: its range,
`scale`, `default`, `choices` and `format` are declared in the port's spec, so
every view of that value reads the same way -- the face, the inspector row, the
value dialog.  An element may narrow any of them for itself (`SPEC_KEYS` in
`src/components/uiElement.js`); what it owns outright is presentation of its own,
like `label` and `icon`.  A compound's face element therefore inherits the format
and the range of the port it drives, and never stores a copy of them.

A compound's element carries a `ref: {id, port}` as well, naming the internal
endpoint it stands for -- the one source of truth mapping outside to inside.
That is the worker's business, not the UI's:

 - `CompoundMap.hoistFace` publishes the resolved leaf's config under the
   element's name: the spec and value for a port, and for a `state` element the
   leaf's kind, the `data` its view draws, and the leaf's own `inputs`.  It
   runs for every compound, so a local one and a linked one publish the same
   thing.
 - `CompoundMap.resolveElement` turns the name back into the leaf when a value
   or an edit arrives.
 - `src/components/uiElement.js` therefore says nothing about compounds: it
   reads `inputs`/`outputs`/`state` by name, and no view resolves a `ref`.

What a compound publishes is derived, so it is not stored: a save keeps the
declaration (a port's type, an element's name) and the internals it came from
(`faceStrip`), and the hoist puts it back on load.  A linked compound is the
other way round -- with no internals to derive it from, its face *is* the store
for what the instance owns (`refConfig`).

Elements are named where they are created (`faceElement`), and
`normalizeCompound` names any that a project or library predates that rule:

 - **Port** (`ui: 'port'`): an external port.  `input`/`output` is its external
   name, `ref` the inner endpoint it forwards to.
 - **Control over an inner input**: named in `inputs`, so it is wireable like a
   control on a class component, and a second view of the same value -- both
   drive the inner input.
 - **Visualization**: named in `state`, where the leaf's `data` is published.  A
   view reads it with `elData`, which is the component's own `data` on a class
   component and the published one on a compound face.

Element geometry, in the component's UI box:

 - `units`: `'px'`, or grid cells when absent.  A `port` element is given px
   geometry by default (ports stack down the edge at a fixed pitch), so one that
   has to line up with grid-unit content -- an Automation lane's, which sits
   beside its own lane -- says `units: 'cells'`.
 - `l`, `r`, `t`, `b`: offset from that edge.  The pair on an axis are
   alternatives; setting both stretches the element between them.  Negative
   values hang outside the box -- edge ports sit at `-10`.
 - `w`, `h`: size, one grid cell by default.  Ignored on an axis anchored at
   both edges -- and ignored outright on a `port`, which is a fixed square
   wherever it is placed (`PORT_PX`).  A cell is not square, so a port sized in
   cells came out an oval on any component that is not as wide as it is tall;
   an element says where a port goes and nothing else.  Anchoring a port on
   BOTH edges of an axis centres it in that span rather than stretching it, so
   `t: 0, b: 0` is half way down the component whatever the component is.

A grid cell inside the UI box is slightly smaller than the grid size: the box is
the component's footprint less its chrome (`uiCell` in `src/engine/Compound.js`).
The face editor works in px -- it converts whatever grid units a face still has
on the first geometry edit -- and a compound is resized there, where its face is,
not from the parent grid.

Which edges an element is attached to is the editor's four arrow-to-line
buttons, over the selection: attaching one never moves anything now, it decides
where the element goes when the face is RESIZED.  An axis always has an edge, so
pressing its last one does nothing and the button stays lit to say so.  Every
other tool -- drag, resize, nudge, align, distribute, pack -- re-expresses the
box in whatever anchors the element already has (`anchorGeom` in
`src/components/faceLayout.js`), so nothing detaches an element as a side effect
of moving it.

#### Sibling Ports

A view usually needs more of its component than the one thing it is bound to: a
keyboard lights the degrees `scale` and `root` decide, a scope's window is
`time` and `offset`, a wave plot's region is a pair of inputs.  None of those is
what the element *drives*, and on a compound's face they have no name at all --
only the element itself was published.

So the hoist publishes the leaf's whole input map under the element, and a view
reads through `elLeaf` (the `elemLeaf` mixin's `leaf` computed) rather than off
`comp` directly:

```js
mixins: [elemLeaf],
computed: {scale() {return this.leaf.inputs?.scale?.value}},
```

On a class component `leaf` IS the component, so that is the same read it always
was.  On a compound's face it is the leaf, and the view draws the same thing
wherever the element is put.

A **write** is addressed `(component, face element, sibling port)` and never by
the leaf's path -- `setSib('scale', 'Custom')`, which emits
`set-value {id, port: <element>, sib: 'scale'}`.  A path would be stranded the
moment a face element were re-pointed or a library restructured; the element is
re-resolved from its `ref` every time.  On a linked compound the project stores
no leaves at all, so the write is also recorded as `writes[<element>]`, and
`expandRefs` pushes it back down on load.

`writes` is a key of the compound's own, deliberately not part of `state`.  A
face element's `state` entry is what the hoist publishes and is rebuilt from the
leaf on every face edit -- and replaced outright by an expansion -- so a record
kept there survived exactly one save.  What the face OWNS and what is derived
from its internals is one rule, `CompoundMap.faceOwn`, and the three that take a
face apart and put it back together all ask it: `faceStrip` (what a local
compound saves), `refConfig` (what a reference stores) and `expandRefs` (what an
expansion restores).

#### Panels

A component may also have a **panel view**: the whole component in the bottom
panel, at a size a grid cell cannot give it.  It is one `.vue` file per class in
`src/ui/panels/`, named after the class -- nothing declares one anywhere else,
because the file *is* the declaration.

A panel is not a face.  A face is a fixed-aspect canvas because it has to be
editable and composable into a compound; a panel has neither requirement and one
the face lacks -- it resizes.  So a panel is written in plain HTML and CSS, and
composes the elements the class already declares:

 - `<PanelView name="trace">` -- one of its views, by the name it answers to
   (`:el="ui"` for the one that was clicked, `kind="notemask"` for a view the
   face has no element for at all).
 - `<PanelCtrl port="rate">` -- one of its controls, as the *face* draws it: the
   same widget, label, range and format.  A port with no element of its own
   still gets a knob.
 - `<PanelCtrls>` -- every control it declares, or `:only="[...]"` for a group.

`panelHost` gives a panel its three props (`id`, `comp`, `ui`) and provides them
to those helpers, so a panel says only which element it wants and where it goes.

**Which panel opens** is `panelFor(comp, ui)`, and nothing works it out a second
time:

 1. the class's own file, if there is one.  It wins even when an element is what
    was clicked: the panel is the whole component, and the element is on it.
 2. otherwise the clicked view over a bar of the component's controls
    (`PanelStack.vue`) -- the shape most classes want, so most need no file.

Only five have one, and each because 2 would be wrong for it: **Curve** wants a
curated bar rather than every control (and a Map, which has none of those
controls, correctly falls through to 2); **Automation**, because clicking one
lane opens the whole stack; **AutoTune**, whose bar wraps under a trace that
takes the rest; **Console**, which is not a view at all; and **StereoScope**,
which has two views to arrange.

A **compound** is not a special case: it can never have a file, having no class
to name one after, so it always takes 2 -- the view its element brings, over the
controls its own face publishes.  That is how a compound holding a curve editor
opens the curve editor with its knobs beside it.

A view has a panel form iff it says `panel: true` in its own options (with
`panelIcon` for the tab); a knob does not, which is what keeps an ordinary
component from opening a panel of its knobs.  A widget says `ctrl: true` the
same way, which is what `<PanelCtrls>` gathers -- so adding either kind is one
line in the thing itself, and never a list somewhere else to remember.

**Opening it** happens with the SELECTION, in `Grid.openPanel`, called from
`onComponentPointerDown` -- so one render settles both, and a component with no
panel gets the inspector from the same call.  Deciding it on RELEASE instead, to
tell a click from a drag, split the decision in two: the selection sent the tab
to the inspector on the way down and the click sent it to the panel on the way
up, so the inspector showed for the length of every click.  A drag opens the
panel too, which is right once the panel is about what is selected.

`BottomPanel.applyTab` then has only one thing to say: a panel about what *is*
selected stays, and anything else gives way to the ordinary rule.

A view that takes the press for itself -- a wave plot with a region to drag --
never lets it reach the grid, so it emits `open` and `UIView` makes that call.

Two things the panel does that are easy to undo by accident:

 - **The element is keyed by its subject** (`id.element:_index`).  Every one of
   these views subscribes to its leaf in `mounted()`, and two components that
   resolve to the same panel would otherwise be patched in place -- the view
   keeps the old subscription and goes on drawing the component you left, under
   the new one's name.  `UIView` keys for the same reason.
 - **It used to be mounted hidden and revealed a tick later**, because a view
   that answered `roomy` from a MEASUREMENT could not know on its first render
   whether it was the editor or the picture, so the swap was visible.  `roomy`
   is a context now (see below) and the hiding is gone with it.

#### Drawing a Face Element

The same element is drawn in three places -- a cell of the grid, the Inspector's
face (a real `GridComponent`, scaled) and the panel -- and what the box does for
it is shared, in `.el-box` (see `src/base.styl`).  Anything that draws a face
element sets that class.  Half of these views carry no stylesheet at all and
lean on it entirely: a scope is a bare `div` and a `canvas`, and the canvas
fills its box only because `.el-box` says so.  A spectrum adds one line of its
own -- `flex-direction: column`, so its two canvases stack -- and that line does
nothing without the `display: flex` that `.el-box` gives it.

`.el-box` centres its child, which is what a **control** wants -- a knob in the
middle of its cell.  A **view that lays out its own children** wants the
opposite and says `el-stack` on its root, which makes it a column and stretches
them.  This is not cosmetic: a child left at its content size hands a canvas a
box derived from the canvas, and an editor that measures itself with a
ResizeObserver then grows without bound, a pixel a frame.

Beyond that, four things are worth knowing before adding a view:

 - **A resize needs no observer.**  `Canvas` (`src/ui/Canvas.js`) re-measures
   `clientWidth`/`clientHeight` and resizes the bitmap on *every* draw, so a box
   that changed is corrected by the next one -- and these views draw from a
   message that arrives repeatedly.  `elBox` exists for the views whose data
   arrives once and whose box then changes with no draw to follow; it redraws
   them, because their scenes are cached at the size they were drawn.
 - **The editor or the picture is decided by WHERE, not by how big.**  `elBox`
   answers `roomy` as "is there a `panelHost`?" -- provided by every panel and by
   nothing else -- so a grid cell is always the picture and a panel is always the
   editor (Joseph, 2026-09-02).  It was a 560 x 150 threshold, which meant a
   component silently became editable when it was dragged large, and a widget's
   mode could not be predicted without knowing the number.  A compound works
   because its panel is the generic one, which is a panel like any other.
 - **Zero is hidden, not tiny.**  A `v-show`n panel reports 0x0; taking that
   as a size tears the element down and rebuilds it on the way back, losing its
   canvas, its scroll position and its live subscription.
 - **Guard the canvas ref before drawing.**  A message arriving while a view is
   on its way out throws out of `AudioEngine.readMsgQueue` and takes every other
   listener's update for that tick with it.
 - **Draw the empty state.**  A canvas nothing has painted is transparent, which
   reads as broken rather than as idle, so a view draws its frame before the
   transport has ever run.
 - **The phosphor is the ELEMENT's, not the view's.**  `hue` on a face entry --
   `cyan` (the default), `green` or `gold` -- says which family the element is
   drawn in, and the view resolves it with `elHue(this.ui)` (see
   `src/ui/voiceColor.js`).  It has to be the entry because the views are
   shared: the same `curve` element is an Automation lane's cyan and a Map's
   gold, and the same `sigplot` is an oscillator's wave and a Shaper's transfer
   curve.  Pass it on to `voicePen`/`voiceColor` for the voices, `soloColor` for
   a plot with one curve to draw, and `accent` for a mark drawn ON the curve --
   a curvature handle, an operating point -- which has to be the one thing there
   that is not the family.

State that is worth more than the view holding it has to outlive it, because the
panel holds one view at a time: an analyzer's waterfall is history, so it is
borrowed from a pool kept per component and returned on unmount (see
`src/ui/fallCache.js`).  A pool rather than one shared buffer, since two views
of the same analyzer both draw.

### Libraries

A library file (`*.skwerl-lib`) is a named collection of compounds:
`{library, version, components: {name: config}}`.  A project *references* its
entries instead of copying them, so a library edit reaches every project using
one.  A reference stores only what the instance owns:

```js
{
  type:   'compound',
  ref:    {lib: 'default', name: 'Oscillator'},
  layout: {x: 12, y: 4},          // where it sits (see engine/layout.js)
  name:   'Osc2',
  inputs: {freq: {value: 440}},   // its own face port values, depths, mappings
  writes: {scope: {time: {value: 0.5}}},   // sibling values, by element
  state:  {wave: {data: {...}}},  // an element's own data
}
```

What goes in it is `CompoundMap.faceOwn` and nothing else -- the same rule that
decides what a local compound's save keeps, so the two cannot drift.  `inner` is
its predecessor: projects written before element data lived on the face carry a
map by leaf path, and `applyInner` still reads one.

The face, its size and the internals all come from the entry.  A linked instance
is a black box: the UI holds its face alone -- what the worker publishes on it
is all there is (see *The Face*) -- so there is no drilling in and no Ungroup.
Import it to detach a private, editable copy; Save to Library publishes one
back, its current control values becoming the entry's defaults.

The shipped libraries live under `media/libraries/`.  They are read-only: the
files are re-fetched on load, so nothing may be published into one -- neither
Save to Library nor the tree's Edit offers a built-in slot (`Libraries.writable`).
To change a shipped component, drop it in a project, Import it and save it into a
library of your own; a same-named user library shadows the shipped one.

Nothing is linked to a slot until the entry is on disk.  Linking replaces the
component with a reference and takes its internals out of the project, so a
publish that did not persist would leave nothing to resolve.

A reference whose library is not loaded stays exactly as it is -- `expandRefs`
marks it `_missing` and the component draws as *Missing lib / name* rather than
an empty box.  Load the library and it comes back.
## Retiring a Component

A project outlives the code that wrote it, so deleting a class is not enough:
every project holding one still names it, and a type nothing answers to goes
missing from the graph on load.  What a class became is said in `RETIRED`
(`engine/upgrade.js`), which names the library entry that replaces it and the
ports that moved:

```js
UniversalOscillator: {
  ref:     {lib: 'default', name: 'Oscillator'},
  inputs:  {trigger: 'gate'},   // ports that were renamed
  outputs: {audio: 'signal'},
  values:  {smooth: 0},         // what the replacement must be told to keep
  choices: {mode: {esaw: 'saw'}},   // how an enum's values translate
}
```

The instance keeps what it owned -- where it sat, what it was called, every
value set on it -- and the wires that named a moved port follow it.  A port
renamed while the class was still here belongs in the same entry: a wire naming
a port nothing answers to is dropped in silence (`ComponentGraph.addConnection`)
and there is nothing on screen to say so.

Everything that upgrades a loaded file is reached from `upgrade.js`, and the
rules there hold for anything added to it: an upgrade recognizes its own old
shape rather than a version number, it runs on the way in and never on the way
out, and it is idempotent -- over a current file, or twice over the same one,
it changes nothing.  Test it in `test/upgrade.js`.
