# PM-6

Six PM operators on the DX7's algorithms, playing DX7 presets: a bank of them
held as a document, with a `.syx` opening directly.  Close to the original, not
bit exact.

THE PLAN, agreed with Joseph 2026-10-11.


## Why

- A library of DX7 instruments, from the original patch banks (228 bulk dumps,
  5,275 unique presets).
- FM-4 cannot play them.  Every algorithm uses six operators, and every preset
  needs what FM-4 has no place for: an envelope per operator, velocity and
  keyboard scaling, fixed frequencies, the LFO and the pitch EG.  An envelope
  cannot be patched in from outside either: FM-4 reads a level once a block and
  slews it over 8ms, which smears exactly the attacks a DX7 preset is made of.

What the banks use, of the 5,275:

| Feature | Presets |
|---|---|
| Operator EGs | 100% |
| Detune | 80% |
| Velocity sensitivity | 77% |
| Keyboard rate scaling | 74% |
| Keyboard level scaling | 71% |
| Feedback 7 | 49% |
| LFO pitch / amp depth | 44% / 42% |
| A fixed-frequency operator | 35% |
| Oscillator key sync off | 29% |
| Amp mod sensitivity | 27% |
| Pitch EG | 26% |

All 32 algorithms are used, 5 most (673) and 21 least (12).


## His picks

- **The preset is a document**, not ports.  ~145 parameters a preset make a face
  nobody can read, and a library entry a wall of port values.
- **Routing is the algorithm**, 1 to 32, not a matrix.  Operators run in the
  DX7's order within the sample, so only feedback closes on the previous one.
- **The msfa tables** (Apache-2.0, the engine Dexed plays) for the EG, the
  scaling curves and the level/rate conversions.  They are most of a preset's
  sound.
- **A bank is JSON in the DX7's own ranges** (levels and rates 0-99, and so on),
  with named fields.  `.syx` opens directly through an importer.
- **Tests build their presets in code.**  No test reads the zip.
- **Ports: `note`, `preset`, `bright`.**  No `level` (a Gain does that); no
  pitch bend port (bend arrives in the note's `freq`); no mod wheel or
  aftertouch for now.
- **One LFO for the component**, as on the DX7.
- **A bank file is edited as a session on the file**, as a Wavetable is.
- **The library ships in the repo, one file per PRESET**, in a folder for its
  type (GM-style, guessed from the name, Other where it says nothing), named
  `<BANK> <PRESET>` -- `Brass/ROM1A BRASS 1.skwerl-pm6`.  A preset in several
  banks is kept once: the factory banks (ROM*) first, then by file name.
  `.skwerl-pm6` JSON despite the size (8.7MB against 0.9MB of `.syx`).
- **A library tile is the preset's algorithm, drawn** (and its number).
- **Credit:** the JFD001 bank's presets are John Dusenberry's, released to the
  public domain with a request spelled out in its preset names: credit him if
  they are used on commercial recordings.


## The preset

What one preset holds, field for field the DX7's (the sysex packs operators
6 down to 1; the document lists them 1 to 6):

```js
{
  name: 'E.PIANO 1',
  algorithm: 5,             // 1..32
  feedback: 6,              // 0..7
  keySync: true,            // oscillators restart on a key
  transpose: 0,             // semitones, -24..24
  pitchEG: {rates: [r1, r2, r3, r4], levels: [l1, l2, l3, l4]},   // 0..99
  lfo: {wave: 'triangle', speed, delay, pmd, amd, sync, pms},
  ops: [{
    eg: {rates: [...], levels: [...]},
    level: 99,              // 0..99
    fixed: false,
    coarse: 1, fine: 0,     // ratio, or the fixed Hz decade and step
    detune: 0,              // -7..7
    velSens: 0,             // 0..7
    ampSens: 0,             // 0..3
    rateScale: 0,           // 0..7
    scale: {break: 39, left: {depth, curve}, right: {depth, curve}},
  }, ...],
}
```

LFO waves: `triangle`, `saw down`, `saw up`, `square`, `sine`, `s&h`.  Curves:
`-lin`, `-exp`, `+exp`, `+lin`.

A bank is `{presets: [...]}`, up to 32 of them.


## The component

- **Data:** `src`, a bank file, or `presets` inline; and `preset`, the one on
  show.
- **Ports:** `note`; `preset`, in [0, 1], picks a preset per note the way a
  `bank` input picks a bank (`util.bankOf`); and `bright`, an offset on every
  modulator's level, in DX7 level units.
- **Per voice of the engine:** six operators, their EGs, the pitch EG, the
  phases (left running when `keySync` is off).
- **Once for the component:** the LFO, as on the DX7, restarted by a key when
  its `sync` is on.
- **Feedback** averages the operator's last two samples, as msfa does; one
  sample alone goes to noise at 7, which half the banks use.
- **Velocity** comes off the note's `vel`, the key number off its `freq`.


## The media kind

`pm6`: exts `.skwerl-pm6` and `.syx`, read by extension as the wavetable kind
reads `.wav`.  The importer takes a 32-preset bulk dump and a single-preset
dump.  A bank is named after its file.


## Order

1. **The preset model and the `.syx` reader**, with a test on presets packed in
   code (pack, read back, compare field for field).
2. **The engine**, `audio/PM6.js`, on an inline preset.  Tests in the Node
   harness: one carrier and one modulator against the Bessel sideband levels,
   the EG's timing and levels against msfa's formulas, feedback, fixed
   frequency, the scaling curves.
3. **The media kind, the resolver, the `preset` port.**
4. **The face and the panel:** the presets of the bank, the algorithm drawn, an
   operator a row, the EGs drawn.  The pencil starts a session on the file
   (own undo, heard live, Save refreshes every player), as
   docs/Wavetable_Refs.md.
5. **The library:** a script reads the unzipped banks and writes one
   `.skwerl-pm6` per source bank into `media/pm6/`, duplicates dropped.
6. **Help.**


## Open

- **"Could not read the designed faces: Bad control character…"** on a page
  reload after adding a bank: seen by him, not reproduced here (his server's
  `/faces` parses; the endpoint re-encodes every file).  Waiting on the text
  around the bad character from his tab:
  `fetch('/faces').then(r => r.text()).then(t => { try { JSON.parse(t) } catch (e) { const i = +/position (\d+)/.exec(e.message)[1]; console.log(JSON.stringify(t.slice(i - 200, i + 50))) } })`
- **The face shows the bank on show**, not the one a wired `bank` input is
  playing: the `preset` state carries nothing yet.
- **A PM-6 saved before banks** (`{src, preset}`) plays INIT VOICE: no
  upgrade, his call.  Bank edits on one create the list first.
- **An edit to a held note's levels** is heard from its EG's next segment.
- **A carrier whose release level is above 0 keeps its voice live for good**,
  as on the DX7.
- **Algorithms 4 and 6** feed back on one operator, as msfa does.
- **Mod wheel and aftertouch**: not implemented (his pick, for now).
- **Not PM-6's:** `media/shipped.json` keys sequences as `seq` where the
  directory is `seqs`, so no sequence ships.
- Nothing is committed.


## Log

**2026-10-11 -- step 1.**

 - `algo/SyxFile.js`: `parse` (any number of bulk and single-preset dumps back
   to back), `write` (bulk, padded with INIT VOICE), `writePreset`,
   `initPreset`.
   One table holds every parameter's place in both layouts.  Values past their
   range are clamped and unused bits masked; checksums are not checked.
 - `test/syx.js`: the layout against bytes written by hand, then round trips of
   random presets through both dumps.
 - Against the zip (by hand, not a test): all 228 files read, 7,296 presets,
   **5,245 unique documents**.  The 30 fewer than unique byte patterns differ
   only in junk bits or out-of-range values.  E.PIANO 1 reads as the factory
   preset.

**2026-10-11 -- step 2.**

 - `algo/dx7.js`: msfa's arithmetic in msfa's units -- the algorithm table,
   `Env` (with the ACCURATE_ENVELOPE holds), `PitchEnv`, `Lfo`, the level,
   velocity, rate and keyboard scaling, `opPitch`.  One deliberate change: msfa
   scales an EG hold count by 44100/rate, which shortens it at 48kHz; here it is
   rate/44100.
 - `audio/PM6.js`: per voice, operators rendered OP6 down over a run of samples
   as msfa's FmCore does; EG/LFO/pitch EG tick every 64 samples with the gain
   ramped between; a note starts on its own sample.  `bright` adds DX7 steps to
   every modulator's level.  `onEdit` moves sounding notes onto an edited preset
   (pitch, algorithm, feedback, depths); their EGs carry on.
 - **Settled from Open:** the EG ticks every 64 samples as msfa does, with the
   tick restarted at a note's sample.  Carriers sum unnormalized, as on the DX7;
   one full carrier is a gain of 2 out of the EG and PM-6 puts it at 1/8
   (-12dB).
 - **As msfa, not as the DX7:** algorithms 4 and 6 feed back on the operator
   that takes it in, from its own output, not through the two or three in the
   DX7's loop.  Feedback 7 at full level turns to noise, as on a DX7.
 - `test/pm6.js`: the carriers of all 32 algorithms against the DX7 chart, and
   every modulator reaching one; sidebands against Bessel (0.00dB); EG level,
   output level, velocity and level scaling in dB from the tables by hand;
   bright; attack, release, live; a note on its own sample; coarse, fine,
   fixed, transpose, detune, pitch EG; feedback; the preset input.  It found one
   real fault: a voice that had never sounded skipped the rest of its block, so
   a first note starting mid-block was lost.
 - 16 voices, all six operators up: 95us a block, 3.6% of real time.

**2026-10-11 -- step 3.**

 - `pm6` kind (`engine/mediaKinds.js`): `.skwerl-pm6` and `.syx`, versions,
   not `text`.  `engine/pm6File.js`: `readPresets(uri)` reads either format,
   `pm6File(presets)` writes the JSON (`{pm6: 1, presets}`).
 - `MediaResolve.decode` sends `{_presets}` for a pm6 uri; cached like a
   wavetable; `_presets` in `CLEAR`.  Drop on the grid builds a PM6 holding
   `{src, name, preset: 0}`; place `pm6`; a fact-sheet preview (count and the
   first eight names); `server/media.js` dir `pm6`, `media/shipped.json`.
 - `test/pm6file.js`: both formats read and resolved onto a component, import
   by extension, the drop, the preview.
 - Found on the way, not touched: `media/shipped.json` keys sequences as `seq`
   where the directory is `seqs`, so no sequence ships.

**2026-10-11 -- step 4.**

 - Face element `pm6` (`ui/Pm6Face.vue`, in `uiKinds` with `MEDIA.pm6`): the
   bank, the preset on show by number and name, its algorithm drawn
   (`ui/Pm6Algo.vue`, layout in `ui/pm6Algo.js` off the engine's own bus
   flags), ‹ › and a folder; a click opens the panel.  `faces/PM6.json`;
   state `bank` names the element (not `preset`, the input's name).
 - `ui/panels/PM6.vue`: Open (audition while browsing), preset ‹ n/N ›, the
   preset read-only (`ui/Pm6Preset.vue`: head, a row per operator with its EG
   drawn by `ui/Pm6Env.vue`, LFO, pitch EG), the bright knob, the pencil.
 - `components/Pm6Editor.vue`: the session, as WaveDocEditor's -- the bank
   copied in, every field drags/steps/types (`ui/Pm6Num.vue`), an audition
   while dragging and one undo entry on release carrying its start, the whole
   bank heard as `_presets`, Save through the gallery in either form
   (`mediaSave` `PM6Bank` / `PM6Syx`, `mediaFormats` PM6): `.skwerl-pm6`
   repoints the component and clears dirty, `.syx` is a copy.
 - `ui/pm6Bank.js`: a view's presets off its bag, read again when the file is
   written.
 - Checked in headless Chromium: the face renders and loads a `.syx` through
   its own `load`; the panel opens on a click; a real mouse drag on OP1 level
   went 98 -> 88 with 11 auditions sent as `_presets` and one undo entry
   (start 98), undo put it back; both saves; a Piano Roll note through PM-6 to
   a Meter read 0.08-0.13 in the worklet; Open lists the banks with previews.
   One layout fault found and fixed: `.el-box > *` centres a face element's
   root, so the face's column moved to an inner element.
 - Open: the face shows the preset ON SHOW, not the one a wired `preset` input
   is playing (the `bank` state carries nothing yet).

**2026-10-11 -- step 5.**

 - `scripts/MakePm6Library.js <folder of .syx> [media/pm6]`: one
   `.skwerl-pm6` per source file, a preset kept in the first bank by file name
   that has it, INIT VOICE dropped, empty banks not written.  From the zip:
   228 files -> 219 banks, 5,245 presets, 8.7MB (the `.syx` were 0.9MB: the
   JSON names every field of every preset).
 - The factory ROM banks lose presets to earlier files that hold copies:
   ROM1A starts at STRINGS 1, its brass being in a bank sorted before it.
 - Checked in the browser: SKWERL > PM Presets lists 219, a shipped bank reads.

**2026-10-11 -- step 6.**

 - Help: `src/help/en/PM6.md` (the component, its four ports, the face
   element), `ui/PM6Panel.md`, `ui/Pm6Editor.md`.  `help-check` lists nothing
   missing for them; `test/help.js` passes.
 - `test/pm6.js` also checks the face's diagram against the DX7 chart: the
   carriers it lights, and no two operators drawn in one place.
 - Suite 116/116, build clean, checkers clean for the new files; a reload in
   headless Chromium renders the face, panel and editor with no overlay.

**2026-10-11 -- his calls on step 5.**  Keep the JSON (8.7MB).  Factory banks
first: `MakePm6Library.js` takes ROM*.SYX before the rest, so ROM1A is whole
again (32, from BRASS 1) and the copies leave the user banks; ROM4B keeps 25,
seven of its presets being in earlier ROM banks.  Still 219 banks, 5,245
presets.

**2026-10-11 -- one file per preset (his redirect).**  Banks were the wrong
grouping for a library.  `MakePm6Library.js` now writes one `.skwerl-pm6` per
preset into `media/pm6/<Type>/`, named `<BANK> <PRESET>`, a second preset of one
name in one bank getting ` (2)`.  Types from keyword patterns on the name,
first match wins (cowbell before bell, e-piano before piano, bassoon before
bass, harpsichord before harp): 17 folders, Other 1,658 of 5,245 -- names
like "AQUANAUT" say nothing an instrument would.  The preview is the preset's
algorithm drawn on the tile (`pm6Algo.drawAlgo`, the face's own layout) with
its number; a file of several presets shows its first and the count.  The
fact sheet with eight names and the kind's name as its title is gone.  Preview
VERSION 6 -> 8, so every stored preview rebuilds once.

**2026-10-11 -- names, and a fix to auditioning.**

 - **FM -> PM** throughout this work, since none of it is frequency
   modulation: FM6 is PM6 (face "PM-6"), the kind `pm6` with `.skwerl-pm6`,
   `media/pm6`, every file, help page and test.  FM-4 untouched.  No upgrade:
   a project saved with an FM6 shows it missing.
 - **A DX7 "voice" is a PRESET** wherever this work said it, since a voice is
   something else in Skwerl: the `preset` input and data field, `presets` in a
   bank and its files, "PM Presets" in the library, the panel and the help.
   Skwerl's own voices stay voices; the DX7's own name INIT VOICE is kept.
 - **Auditioning brought back old sound with no key down.**  A voice whose
   note was over still held its EGs, and a modulator holding a level waits out
   a long hold in its release; the next preset pointed the voice at an
   algorithm making that operator a carrier, which sounded, and kept the
   voice live for good.  Found by dumping the worklet's voices.  Now a
   document change moves only HELD notes onto it: a released one still
   sounding fades out over 10ms on its old document, a silent one is dropped,
   and either is quiet until its next note.  `test/pm6.js` covers both and
   fails on each earlier version.  (A cost in the editor: a release tail ends
   at the next edit.)

**2026-10-11 -- held notes, and banks.**

 - **A held note keeps the preset it started with** (his call): any switch --
   ‹ ›, Open, an audition, the `bank` input -- plays from the next note.  The
   one exception is the editor: its pushes carry a one-shot `_edit` mark, so a
   held key hears an edit (his pick).  `test/pm6.js` tells the two apart by
   pitch, and fails on the old behaviour.
 - **Banks, as a Wavetable's** (his picks): `data.banks: [{src, name,
   preset}]` + `data.bank`, the `bank` input in place of `preset`, a bank
   playing ONE preset of its file.  The worker takes
   `_banks[i]._presets[bank.preset]` (MediaResolve's generic bank decode,
   unchanged); a bank with no file plays INIT VOICE; top-level `_presets` is
   an audition or the editor's push, played on the bank on show until the next
   resolve clears it.  `pm6File.banksOf(uri)` turns a file into banks, one per
   preset: Open, the face's folder and a drop on the grid put a one-preset
   file into the bank on show and turn a `.syx` into 32 banks.  Panel: Banks
   ‹ n/N › + ⧉ ✕ as a Wavetable's; face: ‹ › through the banks, n/N.  The
   face's state element is `preset` now, `bank` being the input.  The editor
   edits the preset the bank on show plays and saves its whole file; its own
   preset stepping is gone.
 - Checked in the browser: a `.syx` opened from the face made 32 banks (1/32
   BRASS 1, › to BRASS 2); a single preset loaded into the bank on show and
   undid; + gave 33/33 INIT VOICE, ✕ back to 32/32 on TAKE OFF.

**2026-10-11 -- the Other folder classified (his ask).**  Keywords left 1,658
presets in Other.  No open database maps DX7 names to instruments (the
categorized libraries are commercial), so they were classified by judgment:
four agents in parallel, each preset read by its name (abbreviations,
other languages, songs and players it imitates), the theme of its source bank
and a summary of its sound -- carrier envelopes, fixed-frequency operators,
feedback, LFO, transpose.  The answers live in `scripts/pm6Types.json`, keyed
`<bank> <index in it> <name>` so a rebuild is reproducible; the generator
consults it only for what the keywords leave in Other.  A random sample read
right (WASP STING Effects, ROT SPEAKR Organ, PEDALSTEEL Guitar, METALOPHON
Mallets).  Then, his picks: what is still Other is not shipped (INIT VOICE
copies, a tuning tone), nor is any preset whose loudest carrier cannot get
within 60dB of full -- blanks, corrupt data, and JFD001's credits spelled out
in names (see the credit above).  5,201 presets ship, 44 dropped, no Other
folder: Keys 589, Synth Pad 569, Strings 491, Effects 436, Brass 400,
Percussion 369, Bass 326, Organ 303, Piano 285, Synth Lead 281, Woodwind 256,
Plucked 185, Vocal 181, Bells 198, Guitar 172, Mallets 160.

**2026-10-11 -- the face, and the panel redesigned (his picks).**

 - Face: the file name and #/n together on top, the algorithm centred alone.
 - Panel: six operator STRIPS (`ui/Pm6Op.vue`) -- carrier or modulator, what
   it plays (ratio or Hz), its level as a bar in dB, its EG drawn as it plays
   (`ui/Pm6Eg.vue`).  An EG's corners DRAG: up/down level, left/right rate,
   one axis per gesture so one undo entry.  On the left the algorithm,
   feedback, transpose, key sync and the panel's `bright` (a slot); beneath
   the strips a row of the selected operator's rarer settings and a row of the
   LFO and the pitch EG.  Values in units from the engine's own arithmetic
   (`ui/pm6Units.js`): EG segment times by RUNNING `Env`/`PitchEnv` at middle
   C, LFO Hz and its delay by running `Lfo`, dB from the level tables, cents,
   note names; the DX7 number on hover.  `Pm6Env.vue` (the old drawing) gone.
   The preset view went from 325px tall to 212.
 - Checked in the browser on E.PIANO 1: a level drag on OP2's second corner
   (75 -> 99) and a rate drag (50 -> 17) each made one undo entry.

**2026-10-11 -- checked against msfa itself.**  Asked whether BANK0009 Fox Horn
plays right.  msfa (Dexed's sources, Apache-2.0) was built natively as a
reference renderer, with stubs for tuning, MTS-ESP and the logger, and PM-6
compared against it render for render.  Fox Horn matches at keys 36-84,
velocities 40-127 and through its 3.3s LFO delay: envelope within 0.2-1.2dB,
spectra 0.98-1.00.  Its sound is the patch: a pitch EG held at +3.6 octaves on
the ratio carriers, fixed 398/501Hz carriers, keyboard scaling at full depth
in opposite directions, a square-wave trill after 3.3s.  (Possibly a DX7II
patch, whose pitch EG range lives outside a DX7 dump -- unknowable.)  A sweep
of 400 random library presets: median envelope gap 0.06dB, spectrum 0.999.
The only systematic difference is the EG hold scaling (see step 2's log):
with msfa's, the two outliers (DXOC28 ONDERWATER 11.5dB, MIKE1 MARIMBA JL
6.2dB) match exactly.  Kept as measured, his call.  Noise patches correlate
low by nature (chaotic feedback in float against fixed point).  A trap in the
harness: msfa's Lfo has no constructor, so its phase starts as garbage --
zero it before comparing a patch whose LFO is not synced.  The renderer was
not kept.

**2026-10-11 -- and against Dexed.**  patches.fm plays Fox Horn very
differently: it runs dx7-synth-js, which reads but never uses the pitch EG,
keyboard level and rate scaling, LFO sync or transpose.  Dexed 1.0.1 (VST3,
hosted headless by pedalboard) loaded BANK0009.SYX itself: its unpacked Fox
Horn is byte for byte our parse, and it plays like PM-6, not patches.fm --
the same peak frequencies at keys 36-84, envelopes within 0.02dB median at
60-84 and 0.9dB at 36-48, partials within 50dB of the peak correlating
0.8-1.0.  Traps in hosting it: pedalboard drops sysex, so the cartridge goes
in through the saved state (JUCE base64, its own alphabet); Dexed ignores a
program change for 2s of wall clock after a state load; its default engine is
Mark I, not msfa's Modern.  BANK0009's presets 0 and 15 carry stray high bits,
which our parse masks and a MIDI sysex cannot carry.
Why it is not a horn above the bass: algorithm 29's horn is OP3-6, two
modulated pairs FIXED at 398/501Hz, keyboard scaled out above E1 (-23dB at
C4, -71dB at C6); above that it is OP1/OP2, two unmodulated sines held 3.6
octaves up by the pitch EG, which decay away.  A fixed-pitch horn call with
whistles above it.  Left in Brass, his call.
