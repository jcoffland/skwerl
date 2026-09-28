# Beat Seq as one lane

A Beat Seq is one step sequence, and a seq clip on a Lanes lane is the same
thing: one lane of steps.  The Beat Seq drops everything a Lanes already does
-- lanes, labels, strips -- and becomes a plain component like the Piano Roll
or the Sampler, sharing its editor with the seq clip.

THE PLAN, agreed with Joseph 2026-09-26, and built the same day -- see the
Log at the end.


## Why

- The Beat Seq is a strip component of up to 128 lanes with labels, banks of
  whole lane stacks, and lane add/delete.  Lanes does all of that already, and
  better.
- The step editor carries the Beat Seq's lane controls into a seq clip, where
  they make no sense.  Its Add Lane adds a lane to the Lanes component itself,
  outside any undo scope.
- A seq clip borrows the note and sample clips' play region (start and end
  markers).  A sequence has no need of one: its step size and step count ARE
  its loop, and the clip repeats it.
- Seq clips are read-only on their lane; curves are edited in place.
- Auditioning a lane that has no data yet throws in the worker: the audition
  writes into a lane that does not exist.  One lane, always there, is what
  makes that impossible -- a Beat Seq always holds a pattern and a seq clip is
  made with its sequence.


## What a sequence is

One shape, a Beat Seq's pattern and a seq clip's content alike:

```
{steps: 16, div: '1/16', vels: [], lens: []}
```

- `steps` and `div` (the step size, one of the Beat Seq's divisions) are the
  loop: `steps × div` beats, repeating.  `div` moves from the component into
  the sequence.
- `vels` 0-1, 0 a rest; `lens` 0-1 of a step, default 1 -- as now.  Values past
  `steps` are kept, as now.


## The Beat Seq component

- **Data**: `{patterns: [seq…], pattern: 0}` -- banks kept, named as the Piano
  Roll's are.  No `lanes`, `labels`, `div` or `banks`.
- **Ports**: inputs `phase`, `gate`, `play` as now; ONE output, `note`.
- **Not a strip component**: no `grow`, `stripLists`, `LANE_UI`, per-lane
  outputs or state.  All strip code for it goes.
- **Face**: the step view, the port dots, and the `play` select -- on the face,
  where the Piano Roll has its own.
- **Playback**: one PlayHead over the pattern on show, stepping at its `div`.
- **Media**: a `.skwerl-seq` file's sequences load as its banks, and Save writes
  its banks.  Dropping one on the grid builds a Beat Seq with those banks.


## The seq clip

- **Content**: `clip.seq` is a sequence, `div` included.
- **Its size is its loop**: the clip's `len` on the lane is how long it plays,
  and its steps repeat through it every `steps × div`.  No play region: `off`
  and `span` go for seq clips, and the editor's loop fields with them.
- **Inline editing on the lane**, as a curve is: click and drag step values
  on the clip, right-drag to erase.  WHAT is edited is the clip's own: an icon
  on its header cycles through the modes -- Velocity, Length.  The same icon
  can later give a note clip its velocity, pressure and the rest.  Double
  clicking the header opens the full editor, as a curve's does.


## The editor (BeatSeqEditor)

One lane, whichever it edits -- a Beat Seq's pattern, or a clip's `seq`:

- **Kept**: open/save, undo/redo, step size, mode (Velocity/Length), steps and
  ×2, clear, random, sweep, zoom, the selection and copy/paste within the lane.
- **Banks**: only for a Beat Seq (a clip is one sequence).
- **Gone**: every lane feature -- lane rows, labels, add/delete lane, lane
  height, the lane stack's ruler -- the loop fields, and the `play` select
  (on the face now).
- Auditions write into the sequence it edits, which always exists (see Why).


## Upgrading what exists

A Beat Seq saved with **one lane** stays a Beat Seq, in the new shape: its
banks' first sequences become its patterns, the component's `div` goes into
each, the bank on show is the pattern on show, and its `note0` wires move to
`note`.  Its label is dropped (a one-lane Beat Seq has no lane to name).

A Beat Seq saved with **more than one lane** becomes a **Lanes** component, in
place (same id and position; the Lanes class decides its size):

- Each of its lanes becomes a lane of the Lanes, named by its label, holding
  ONE seq clip that spans the song and repeats the lane's steps -- which is
  how it played (it looped forever).  `div` goes into each sequence.
- The bank on show is what is converted; other banks are dropped.
- Its `note#` wires move to the Lanes lane's `note#`.  Wires into `gate`,
  `phase` and `play` are dropped: Lanes has no such inputs yet.
- Inside compounds too.  (A compound face element showing a Beat Seq lane --
  none are known -- is left for the upgrade to report.)

Seq clips saved before `div` existed get the division nearest their old step
length (`bars × barBeats / steps`), and lose `off`/`span`.


## Order

1. The sequence shape and the seq clip (content, loop = steps × div, no play
   region, DSP), with the upgrade of existing seq clips.
2. The Beat Seq component, one lane, banks, play on the face, not a strip;
   media load/save/drop.
3. The editor, one lane.
4. Upgrading saved Beat Seqs: one lane to the new Beat Seq, more to Lanes.
5. Inline editing of seq clips on the lane, with the mode icon on the clip
   header.
6. Help, tests, and the old tests of the lane stack (test/seq.js) rewritten.


## Log

**2026-09-26 -- built, all six steps.**  The sequence shape and its helpers are
`engine/seqData.js` (`BLANK_SEQ`, `stepBeats`, `loopBeats`, `nearestDiv`,
`seqsOf`).  The Beat Seq is one lane: `{patterns, pattern}`, one `note` output,
the `play` select on its face, no strip code.  A seq clip is `{kind: 'seq', at,
len, seq}`, repeating `steps × div` through `len` from its start, and is edited
on the lane with a mode badge on its header.  `upgrade.js` brings seq clips a
`div`, a one-lane Beat Seq the new shape, and a multi-lane one a Lanes.

Tests: `test/seq.js` rewritten for the one lane (clock, step size, play modes,
gate and phase, patterns, face, files, the clip's loop, a running graph);
`test/upgrade.js` has the three upgrades; `test/lanescomp.js` has the seq
region and chop under the new loop; `test/faces.js`, `help.js`, `dests.js` and
`grow.js` use Lanes where they used the Beat Seq as a strip component; and
`test/drums.js` upgrades drum-demo as the app does, so its twelve lanes play as
a Lanes.

Checked in a headless browser the same day: the Beat Seq's editor and banks,
a seq clip edited on the lane and in the editor, playback with no worklet
errors (the "Cannot set properties of undefined (setting 'vels')" Joseph hit
editing a seq clip's velocity is gone), drum-demo upgraded to a 12-lane Lanes
firing the same onsets, obsidian-3's eight one-lane Beat Seqs kept, and
`.skwerl-seq` save/open/drop.  Fixed after the checks: a seq clip saved empty
(`SeqPaint.saveData` wrapped twice), converted lanes stopping at bar 32 in a
song with no end (`upgrade.js` `OPEN_BARS`, passed `song.open`), the Curve
panel showing seq clips as editable with nothing to write them (`LaneView`
`editSteps`, on only in the Lanes editor), undo leaving filled arrays where
there had been none (`BeatSeqEditor.startOps`), a right-click on an empty
lane's body opening nothing, and a load step named "load curve" whatever was
opened (`mediaHolder`, now the item's kind).  `seqPick.js` is deleted.

Decisions the agents took, for Joseph to overrule: each converted lane holds
one voice (`voices: 1`, as the Beat Seq was voiceless); a left trim restarts
the steps (a sequence has no phase to slide, so the Time tool does nothing on
it); `clip.mode` (the badge) is stored on the clip, not undoable.


### Open, as of 2026-09-26

- Cutting or splitting a seq clip restarts the right-hand piece at step 0
  unless the cut falls on a loop boundary -- asked, not answered.
- A horizontal step zoom in the editor: the old zoom only set lane height and
  went with the lanes -- asked, not answered.
- Dropping a `.skwerl-seq` onto a Lanes lane on the FACE does nothing
  (`Curve.vue` `mediaData` reads only curves).  The panel takes it, and every
  other clip kind, since 2026-09-27 (see docs/Lanes.md).
- Double-clicking a step on the lane records two steps: the first press's
  write, then the reset.
- `BeatSeqEditor` builds a commit from what is committed, so a second commit
  sent before the first one's echo (two quick pastes) is built on stale state.
- Lanes has no `gate`/`phase`/`play` inputs yet, so a converted Beat Seq's
  wires into them are dropped; it also ignores the groove a Beat Seq followed.
- `tools/MakeDrumDemo.js` and the song makers still write the old shape (it is
  upgraded on load).
