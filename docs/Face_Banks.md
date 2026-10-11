# Face Banks

Every component that plays a file gets the same face: a top row of
`[<] [>] #/n` on the left and the folder on the right, the visualization, and
a bottom row naming what is loaded.  Sampler, Distortion and ConvolutionReverb
gain banks; Wavetable, PM-6, Piano Roll and Beat Seq already have them.

## Picks (2026-10-11)

- One shared frame component, not shared CSS.
- Sampler banks like Wavetable's: `data.banks` of sample documents, a `bank`
  input picking per voice, `start`/`end` fractions of whichever bank's loop;
  old single-sample Samplers upgraded into bank 1.
- Distortion banks hold INLINE frame documents (Distortion stays inline, see
  docs/Wavetable_Refs.md), each with a name, plus a `bank` input.
- Also: ConvolutionReverb (frame and banks), Piano Roll and Beat Seq (frame).
- A face draws and names the bank PLAYING (as Wavetable3D does); `#/n` is
  the bank on show, which `[<] [>]` change, with `▶k` when a wired `bank`
  input plays another (as NoteEditor does).
- A long (paged) sample streams through a feed per component AND bank, so
  every Sampler bank may be one.
- ConvolutionReverb picks its bank per component, from the input's first
  voice: one impulse, swapped by the seamless `setIR` it has.
- A Piano Roll / Beat Seq pattern loaded from a file stores its `name`; a
  drawn one shows "—".
- Harmonic Distortion picks its bank per component, as the reverb does.
- Piano Roll and Beat Seq faces are two grid rows (default and minimum), and
  one-row instances are grown on load (fixGrownFaces).

## What is there now

- Four faces draw their own header, four ways: Pm6Face (a top row, nav at the
  bottom right), Wavetable3D (`.wt-label` + floating folder), SampleFace
  (`.wf-name` 9px + folder at 45% opacity), XferView/FrameDoc (folder +
  `.wt-label`).  NoteFace/SeqFace draw neither.
- Three copies of the bank controls: panels/Wavetable.vue, ui/pm6Bank.js (PM-6
  face + panel), NoteEditor.vue (Piano Roll, Beat Seq by `extends`).
- The engine side is already generic: MediaResolve keys and decodes any bag
  with `banks` (`wanted`, `decodeBanks` -> `_banks`), and `bankAt` in
  algo/util.js picks a voice's bank.
- Names: Wavetable and PM-6 banks carry `name`.  A Distortion document drops
  any name (`docOf` returns only frames), so its label is always "default".
  Piano Roll / Beat Seq patterns carry no name.

## The plan

1. **FaceFrame + a bank helper.**  `ui/FaceFrame.vue`: the three rows, the
   visualization in its slot, colors once.  Props: count, on show, playing,
   name, whether there is a folder; emits `bank` and `open`.  `ui/banks.js`:
   pm6Bank.js generalized -- the list and index keys a parameter (`banks` /
   `bank`, or `patterns` / `pattern`), `setBank`, `addBank(copy)`,
   `delBank`.  Applied to PM-6 and Wavetable (face and panel), whose copies
   go.
2. **Sampler banks.**  `data: {banks: [{src, name}], bank}` and a `bank`
   input; per voice the bank's source, window and loop; an upgrade moving the
   old bag into bank 1 (test/upgrade.js's "Sampler left alone" check flips).
   SampleFace addresses the bank through `elPath`'s `'@bank'` segment, so its
   edit paths follow.  The hard parts, from the survey:
   - a paged (long) sample's feed is keyed by component id in SampleServer,
     so a second paged bank would replace the first;
   - recording takes and auditions write top-level `data` keys;
   - residency (`pin`) and the plot envelope are component-wide.
3. **ConvolutionReverb banks.**  Same bag as the Sampler (it shares the face
   and the decode).  The impulse is rebuilt per change with a seamless swap
   already (`Convolver.setIR`).
4. **Distortion banks.**  `data: {banks: [{name, frames, eq}], bank}` and a
   `bank` input; the per-bank tables and the FADE crossfade on a bank switch;
   FrameEditor's hard-coded `['data', 'frames']` paths go through the bank;
   a file load writes the name; an upgrade into bank 1.
5. **Piano Roll / Beat Seq faces.**  The frame around NoteFace/SeqFace; a
   pattern loaded from a file keeps its name; NoteEditor's bank methods move
   onto ui/banks.js.

Each phase ends with the suite, the build, and a browser check.

## Open

- A Sampler's position markers are fractions of each voice's own bank,
  drawn on whichever bank the face shows.
- Loading a sample into a bank that is not the bank on show resets nothing;
  into the bank on show it resets every voice, as a load always did.
- XferPlot's own picture (before the transport has run) draws an identity
  curve as an X -- one sweep packed, two read.  Older than banks; not fixed.
- No library ships a Sampler, Distortion or ConvolutionReverb, so the
  upgrade of a linked instance's old bag onto banks (Libraries.pushData) is
  tested only for the Wavetable.

## Log

**2026-10-11 -- phase 1.**  `ui/FaceFrame.vue` (rows only on a face, `bare`
in a panel; colors `--face-tool*` and a new theme `faceName`), `ui/banks.js`
(pm6Bank.js's switch/add/duplicate/delete, generalized: the host gives `bag`,
`at` and `newBank()`), `ui/BankTools.vue` (the panel toolbar's row, `help`
written out in full by the host so the drift test finds each panel's own
section).  PM-6 face and panel, Wavetable face and panel on them; PM-6 now
reports the newest note's bank (`update`, -1 unwired) so its face draws the
bank playing.  pm6Bank's drawn bank is `drawnBank`, not `bank`: `bank` is the
one on show, which delete and duplicate act on.  Browser: both faces framed
alike, + on the Wavetable panel showed 2/2 on its face, ‹ on the face went
back to 1/2 in the panel.

**2026-10-11 -- phases 2 and 3.**  Sampler and ConvolutionReverb hold
`{banks: [{src, name, ...}], bank}` and take a `bank` input; one upgrade for
all three bank holders, `fixBanks` (was fixWavetableBanks), by a table of
each class's old bag keys.  Sampler: the one-sample fields (`win`, `desc`,
`samples`, `src`, `bag`, `doc`, `bars`, `pinned`) are a SLOT per bank, read
through getters on the slot in hand (`use`), so the code that read one sample
reads a voice's bank inside the voice loop and the bank on show outside it.
A voice takes its bank as a run starts and as a loop comes round; recording,
the plot and `dump` are the bank on show's; pinning is per slot, over the
voices on it.  An audition (`_window` on the bag) is heard on the bank on
show; a take (`_take`) records into it, and SampleFace keeps it there
(`keeping`).  A long sample's feed is `id#bank` (decodeBanks); closing a
component closes them all (SampleServer); an offline render fills banks' too
(RenderWorker.pagedFeeds).  ConvolutionReverb: one impulse, picked by the
input's first voice, a rebuild on a switch.  Both report the bank playing
(state `bank`).  SampleFace: the frame on a face, BankTools on the editor's
bar through a new `banks` slot.  Tests: sampler.js (bank on show, a held note
keeps its bank, the next takes the new), convolve.js (on show, picked,
audition), upgrade.js (a sample and an impulse become bank 1, a Curve's
`frames` untouched).  Browser: a sample loaded into bank 1 named on the face,
duplicate gave 2/2 with the same name, add gave an empty 3/3 on panel and
face, the help resolved.

**2026-10-11 -- phase 4.**  Harmonic Distortion holds `{banks: [{name,
frames, frame, eq, basis}], bank}` -- a bank is the whole old document, so the
frame being edited and the editor's settings go with it -- and takes a `bank`
input, per component by his pick: one document plays, swapped with the 8ms
crossfade an edit gets (`swap`, was the body of onEdit).  fixBanks covers it;
a bank gets `src: null` only for classes whose bag has a `src`.
FrameEditor: `root` is the bag, `bag` the document in it -- the bank on show
where there are banks -- and every edit path goes through `docAt`, every
element path through `elAt`; previews build the root around the document
(`withDoc`, `docIn`).  Curve, Wavetable and WaveDocEditor hold no banks and
are unchanged.  mediaHolder takes `mediaUi` (default `ui`), which XferView
points at its bank, so Open, audition and Save act on the bank drawn.
XferView: the frame on a face, the bank playing (state `bank`); XferPlot's
document path comes from it (`ui.frames`).  FrameDoc names the document it
draws -- the bank, not the bag -- and nothing on a face.  A file opened
names its bank.  Tests: xfer.js (on show, picked with a fade), face.js and
xfer.js updated to the new shape and the second state message, upgrade.js.
Browser: panel `Banks: 1/1`, + gave 2/2 on panel and face, a document opened
from the face landed in bank 2 named "Fuzz", ‹ on the face went back to 1/2.

Found on the way, NOT fixed: XferPlot's own picture -- drawn before the
transport has ever run -- packs one sweep of points where the drawing reads an
up sweep and a down sweep, so an identity curve draws as an X.  Older than
banks.

**2026-10-11 -- phase 5.**  ui/banks.js takes `bankKeys` (a Piano Roll's are
`patterns` / `pattern`) and sends every edit through `banksEdit`, which
NoteEditor overrides with its own `edit` and a cleared pick; noteDraw mixes
it in.  NoteEditor's setBank/addBank/dupBank/delBank and its copy of the row
are gone for BankTools (`bankHelp`, which SeqEditor gives its own section).
noteDraw draws `drawn` -- the bank on show in the editor, the bank playing on
a face -- and a drop lands there.  NoteFace: the frame, a folder opening the
library (midi / seq), the pattern's name; SeqFace is a .js now, drawing with
NoteFace's template, which a .vue with no template of its own did NOT
inherit (it mounted as a comment and elBox's ResizeObserver threw -- the same
reason SeqEditor is a .js).  A pattern opened from a file is named for it,
"name n" for the tracks of a multi-track MIDI file.  Faces two rows tall by
his pick; fixGrownFaces no longer lays a `layout` down on a config that had
none.  Browser: both faces framed with the pattern between the rows, the
folder opened Sequences, + in the Piano Roll panel gave 2/2 on the face, the
help resolved.

## Done

All five phases.  Open items above.
