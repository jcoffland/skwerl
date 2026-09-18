# Writing Help

Where the files live and how a text is found is in
[Audio_Component_Interface.md](Audio_Component_Interface.md) under **Help**.
This is what to put in them.

`node scripts/HelpCheck.js <Type>` prints exactly the sections that component can
answer to.  That list is the assignment, and the names in it are exact.  A
strip's ports appear once under the name its family shares, so one
`## input.gain` documents every channel of a Console.

The same tool lists the parts of the UI that are not components -- a toolbar, a
menu, the status bar -- under `ui/<Area>`.  Those files hold the same three
sizes as a component's, and one more rule: **write the container, not the
button**.  The panel walks up from whatever the pointer is over, so one page
about a toolbar answers for every button on it, and a button earns a section of
its own only when it has something the page cannot say.


## Length is the hard part

Someone hovering a control wants an answer, not an education.  They can already
see its name, its unit, its range and its current value.

  - **A port section is one or two sentences.**  A trap buys one more.  Forty
    words is the ceiling, not the target.
  - **A component's own text is three to five lines.**
  - **An editor section is a list of gestures**, one line each, no prose.

Write the answer first.  If a second paragraph is needed, it earns its place by
stopping someone making a mistake -- not by finishing the thought.


## Cut anything the reader cannot act on

This is where the words go.  In order of how much they cost:

  - **Implementation.**  "a face value that re-analyzes the graph", "read once
    from the first voice", "written into the first voice of each group".  How
    it is done is not what it does.
  - **Derivations.**  Say the compensation happens; do not derive it.  "divides
    by the square root of every stack level between here and mono, multiplied"
    is arithmetic nobody will do while reaching for a knob.
  - **Worked examples that repeat the list above them.**  If two bullets say
    what the two settings do, an example of the two settings is filler.
  - **Caveats on caveats.**  One qualifier is a warning; three are a hedge.
  - **Restating the label.**  `## input.retune` does not open "sets the
    retune".
  - **Selling.**  No "powerful", no "simply", no "allows you to".


## The three sizes

A plain port -- most of them:

```md
## input.gain

Trim on the sum, **0** to **2**.  One level on the whole sum, not per voice.
```

A port with a trap.  The trap is the second sentence, and there is no third:

```md
## input.min

Lowest pitch searched for.

Tightening this and `max` around the part rules out octave errors: a detector
given the whole range can read a strong harmonic as the note, and nothing
downstream can undo it.
```

An editor.  A list, because that is what a reader scans:

```md
## state.lane

- **Click** a step to place it, drag across to paint.
- **sweep** on the toolbar makes a drag draw across the steps it crosses.
- **Right-click** clears a step.
- **Double-click** the label to rename the lane.
```

A component's own text: what it is, what it is for, and -- only where one
control decides whether the rest do anything -- what to set first.

```md
Adds the voices of its input together into one, so what follows runs once
instead of once per note.

This is where per-note work stops and the shared tail begins: a reverb after
it runs once, the same reverb before it holds a copy of its state per voice.

Set `mode` first.  It decides how wide everything downstream is.
```


## Accuracy

**If the source does not tell you, leave it out.**  A missing section is
honest, and `npm run help-check` goes on reporting it until someone who knows
writes it.  A confident wrong sentence reads exactly like a right one.

  - Read the class, the `algo/` modules it uses, and any `docs/*.md` that names
    it -- but a doc can be stale, and several were.  The code decides.
  - Every number comes from the code or from a measurement.  Do not invent
    "50-150ms".  An adversarial pass over the first draft of this help found
    one claim in twenty-five was false, and the ones carried over from a doc
    rather than measured were the worst of them.
  - Say what this code does, not what a component of this kind usually does.
  - The claims most likely to be wrong are about an INTERACTION between two
    controls.  Check those hardest or leave them out.
  - A section naming an element that does not exist fails `npm test`
    (test/help.js).  A wrong claim about a real element does not.


## Conventions

  - Name another element in backticks, as the UI names it: `retune`, `min`.
  - Bold a value the reader might dial in: **0**, **100%**, **440Hz**.
  - Present tense, active.
  - Enumerated settings as a list, one line each.
  - Wrap the source around 72 columns.  The box re-wraps it anyway.


## The Markdown

`src/algo/markdown.js`, hand rolled, rendered with `soft` wrap.  Four traps:

  - **A list item is one source line.**  A wrapped continuation closes the list
    and becomes a paragraph.
  - **A run of plain lines is one paragraph**, re-wrapped to the box.  A break
    inside one is a blank line's job.
  - **Two trailing spaces do nothing** in a paragraph -- the line is trimmed
    first.  In a list item they emit a stray `<br>`.
  - **`##` starts a section only when the rest of the line is a `kind.name`**
    (`## input.audio`, `## tool.undo`).  Anything else is a heading in the
    prose, which a help text has no use for -- bold instead.
