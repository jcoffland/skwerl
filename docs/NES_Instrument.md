# NES Instrument

One component that plays NES instrument presets: press a key and the preset
sounds on the 2A03 channels it uses, with its step sequences and its effects,
the way a game's sound driver plays them.  Not samples: the chip's quirks ARE
the sound, and a sample has them baked in at one pitch and one envelope.  The
presets live in the library, load into banks and are edited in the panel.

This is the one NES document: what the chip does, the design as built, the
history (the first design's channel components, then this one), and what is
open.


## What makes it sound like an NES

 - **Pulse x2.**  Four duty cycles (12.5, 25, 50, 75%), a 4-bit volume, an
   11-bit period -- so high notes are audibly out of tune -- and a hardware
   pitch sweep.
 - **Triangle.**  A 32-step, 4-bit staircase.  No volume: on or off, and off
   FREEZES the staircase where it is rather than dropping to zero.
 - **Noise.**  A 15-bit LFSR clocked at one of 16 rates.  Mode 1 taps bit 6
   instead of bit 1 and loops every 93 steps: the metallic, pitched noise.
 - **DMC.**  1-bit delta samples into a 7-bit counter, at one of 16 rates.
 - **The mixer.**  Nonlinear: pulses through `95.88 / (8128 / p + 100)`,
   triangle/noise/DMC through `159.79 / (1 / (t/8227 + n/12241 + d/22638) +
   100)`.  Then the console's output stage: high-pass at 90Hz and 440Hz,
   low-pass at 14kHz, all first order.
 - **The instrument.**  The chip has almost no envelopes.  What a game's sound
   driver does is rewrite volume, duty and period once a frame (60.0988Hz),
   from per-instrument step sequences.  That is the character, and it is what
   a FamiTracker instrument holds.


## Why one component

We are not building a tracker.  What is wanted is an instrument: a chiptune
sound you load and play from a keyboard.  The first design (history below)
had a component a channel and an NES Instrument wired into them; wiring an
instrument's outputs into channels by hand is a tracker's view of the chip,
and a sound that is a triangle and a noise at once (a kick) needed a compound
to say so.


## The DSP

 - **Bit-exact.**  NTSC clock, `236.25MHz / 11 / 12` = 1.789773MHz.  Pitch is
   quantized to the period the chip can hold, exactly as a driver computes it:
   `round(CPU / (16 f) - 1)` for a pulse, `/ 32` for the triangle, clamped to
   11 bits.  Each channel is stepped on its own timer in CPU cycles, not in
   samples (`algo/nesChannels.js`; tables in `algo/apu.js`).
 - **Band-limited steps** (`algo/Blip.js`, blip_buf's method).  Every channel's
   output is a level that steps on the 1.79MHz grid; a step at a fractional
   sample time is a windowed-sinc impulse into a delta buffer, the output the
   running sum.  Exact and alias-free for all four, the triangle's stairs
   included.  32 taps, Kaiser 9, cutoff 0.42 of the rate, 64 phases; 15
   samples late.
 - **The chip's mixer** (`NesMix`): a voice's layers summed through the two
   nonlinear DAC groups, so two pulses compress together and the DMC ducks
   the triangle and noise; then the output stage (`filter`: `nes` = 90 + 440Hz
   high-pass and 14kHz low-pass, `flat` = a DC blocker only).  One pulse at
   full volume swings 1 peak to peak.
 - **The player** (`algo/nesFx.js`, `LayerState`): FamiTracker's per-frame
   channel handler -- effects, then sequences, down to registers -- taken
   from Dn-FamiTracker's source, not memory.
 - **Not modelled.**  The length counters and the triangle's linear counter:
   a note's length is the note source's.  The sweep's mute on an
   overflowing target applies only while a sweep is set (see Open).


## The preset

`.skwerl-nes`, version 2: one preset, or a file of banks.

```js
{
  nes: 2,
  name: 'Kick',
  volume: 'subtract', floor: 0, fade: 1,    // only where not FamiTracker's
  layers: [{
    target: 'triangle',                     // in the chip's order
    vol:     {steps, loop, release},
    arp:     {steps, loop, release, mode},  // absolute | fixed | relative
    pitch:   {steps, loop, release, mode},  // relative | absolute
    hipitch: {steps, loop, release},
    duty:    {steps, loop, release},
    fx: [{type: 'slide-down', x: 0x20}],    // in order, each type once
  }, {
    target: 'noise', off: true, ...         // switched off: kept, silent
  }],
}
// or {nes: 2, presets: [preset, ...]}
```

 - **A layer a channel**, kept in the chip's order -- pulse 1, pulse 2,
   triangle, noise, DMC (`CHANNELS`, `layerAt`: the nth pulse is pulse n) --
   each with its own sequences and effects, and `off` to switch it off.
 - **A DMC layer is one sample** that any note plays: `{target: 'dmc', bytes
   (base64), rate, loop, delta (-1 leaves the level), fx}`.  Only the timing
   effects apply.  An older layer's key map reads as its lowest key's sample.
 - **Volume, floor, fade** (below).  Omitted is FamiTracker's own.
 - A version 1 file (one instrument, no target) reads as one pulse layer; a
   `group` an older file has is dropped (the library folder says it).
 - An unnamed preset takes its file's name, numbered where there are several.


## Volume and release

How velocity meets a layer's volume, for the games whose drivers do not do
it as FamiTracker does:

 - **`scale`** (FamiTracker's, the default): the step times the velocity.
 - **`cap`** (Capcom): the envelope's first step held under the velocity, and
   its own steps down from there.
 - **`subtract`** (Konami): what the velocity is short of 15 taken off.
 - **`floor`**, 1 or 0: how low a sounding envelope goes.
 - **`fade`**: on key-up the volume does not jump to its release point; the
   envelope runs on and a step comes off every `fade` frames, and the note
   ends once the fade has taken the envelope to nothing.  The other
   sequences release as ever.

None of it goes into a `.fti`.

**Sequence rules** (FamiTracker's): steps restart on every note, then step
every 1/60.0988s.  Held, a sequence plays to its release point and loops
back to a loop before it, or waits on it; at its end it loops where the loop
is at or after the release, else ends holding its last step.  On key-up the
pointer jumps TO the release point, which plays again; a loop after it loops
the tail.  A volume with no release point cuts the note at key-up.  A running
arpeggio sets the period afresh every frame, so pitch does not build up
under it; a fixed one goes back to the note the frame after it ends.  The
default duty is 0 (12.5%).  Velocity is the volume column, at least 1 while
a note sounds.  FamiTracker's note n is MIDI n + 12; the noise rate is
`(n & 15) ^ 15`.


## Effects

FamiTracker's 2A03 effects, as its player applies them each frame, in its
ranges; each layer takes each type once, all at once.

| Effect | FT | x | y | Targets |
|---|---|---|---|---|
| arpeggio | 0xy | +x semitones | +y semitones | pulse, triangle, noise |
| slide up / down | 1xx / 2xx | period a frame | | pulse, triangle |
| portamento | 3xx | speed | | pulse, triangle |
| vibrato | 4xy | speed | depth | pulse, triangle |
| tremolo | 7xy | speed | depth | pulse, noise |
| volume slide | Axy | up | down | pulse, noise |
| fine pitch | Pxx | offset | | pulse, triangle |
| duty | Vxx | duty / noise mode | | pulse, noise |
| note cut | Sxx | frames | | all |
| note delay | Gxx | frames (x silent) | | all |
| sweep up / down | Hxy / Ixy | period | shift | pulse |

Vibrato and tremolo restart with each note.  Portamento glides from the last
note played on the component.  **Face knobs**, over every layer: `vibrato`
and `tremolo` depth (added; started at speed 6 where the preset has none),
`glide` (portamento speed), `bend` (+/- a semitone).


## FamiTracker

`.fti` 2.0-2.5 and `.ftm` 0.4.2+ read, `.fti` 2.4 written
(`algo/famitracker.js`, layouts from Dn-FamiTracker's source).  A `.ftm`'s
instrument goes on the channel its patterns play it on most (PARAMS, HEADER
and PATTERNS read for it); one never played, or a `.fti`, by its name, else
pulse.  A DPCM instrument imports as a preset a sample; a DMC layer exports
as its sample on every key.  Other chips' instruments are counted and
skipped.  The gallery's **Extract instruments** writes each 2A03 instrument
of a module as a `.fti`.


## The UI

 - **Face:** the banks frame, every active layer's sequences drawn with the
   step playing lit (`nesView.paintPreset`), the four knobs, the filter.
 - **Panel:** Open / Save / Undo / Redo (its own steps, and Ctrl-Z while it
   has the keyboard), the banks (a bin deletes them all, after asking; the
   last one resets), the name, Volume / Fade / Floor, Sweep.  A tab a
   channel, joined to the layer under it, green when on and dark when off,
   with its switch; an edit into a channel never used puts it in, on.  A
   row a sequence: name, `n`, mode, and the bars; the L and R tabs on top
   (bright where set and dragged, dim at the start or end where not;
   right-click clears).  The effects, added from **Add effect**.  The DMC
   tab: its sample (SampleView), Rate, Loop, Start.  The knobs along the
   bottom.
 - **Open:** one preset replaces the bank on show; several -- picked or
   dropped together, a file of banks, a `.ftm` -- go after the last bank.
   **Save** by Type: the preset on show, every bank, or a `.fti`.
 - **Preview:** the Media panel draws a file's preset, steps through a
   file of several, and plays a rendered C4 (`engine/nesAudition.js`).


## The library

`media/nes/`, a preset a file, a folder for where it came from: `Skwerl/`
(10), `Free NES Music Pack/` (43; its DPCM instrument left out -- the samples
are other games' rips), and `Games/<Game>/`.  Each game's instruments are
read from its own sound driver's tables by a tool outside the repo, and
every music note and effect channel checked frame for frame through
`LayerState`:

| Game | Presets | Tool |
|---|---|---|
| Castlevania | 104 | ~/projects/Castlevania-NES/tool |
| Castlevania II | 153 | ~/projects/Castlevania2-NES/tool |
| Double Dragon | 50 | ~/projects/DoubleDragon-NES/tool |
| Duck Hunt, Super Mario Bros | 16, 30 | ~/projects/SMB-DuckHunt-NES/tool |
| Mega Man | 100 | ~/projects/MegaMan-NES/tool |
| Metroid | 42 | ~/projects/Metroid-NES/tool |
| Punch-Out!! | 66 | ~/projects/PunchOut-NES/tool |
| Tetris | 40 | ~/projects/Tetris-NES/tool |
| Tetris 2 | 105 | ~/projects/Tetris2-NES/tool |

`test/neslib.js` holds the counts: every file as written, named for what it
holds, sounding, and its preview note ending.


## Log: the first design (2026-10-30/31)

A component a channel -- NES Pulse, Triangle, Noise, DMC -- and an NES
Instrument wired into them, its outputs `note`, `vol`, `pitch`, `duty`; a
library of three compounds.  All of it retired by the rework below; its DSP
lives on in `algo/`.

**2026-10-30, phase 1.**  `algo/apu.js`, `algo/Blip.js`, `NESPulse`,
`NESTriangle`, `NESNoise`, faces and help; `test/nes.js` (19 checks).

 - Blip: 32 taps, Kaiser β 9, cutoff 0.42 of the rate, 64 phases
   interpolated.  A 3.5kHz 25% pulse at 48kHz: worst alias under 18kHz
   -86dB.  Latency 15 samples.
 - The LFSR test runs at a quarter of the CPU clock, so one clock is one
   sample and the loops are exact: 93 and 32767, correlation 1.0000.
 - Cost a voice: pulse 0.2% of a core, triangle 0.1%, noise 0.2% at slow
   rates up to 1.7% at the fastest (447k steps a second, 32 taps each).
 - Browser: placed, wired through a Note Join, plays into a Meter; faces
   render.  Not listened to.

**2026-10-30, phase 2.**  `NESInstrument` + `algo/nesInst.js` (the model,
the sequence runner, the file), `pitch` on Pulse and Triangle, `vol` on
Triangle, the `nes` media kind (`.skwerl-nes`, one instrument a file), the
`nes` face element (ui/NesFace.vue), the panel (panels/NESInstrument.vue,
ui/NesSeqRow.vue), help; `test/nesinst.js` (24 checks).  His picks:

 - Triangle gets `vol`: 0 halts, anything else runs (FamiTracker's reading).
 - Pitch and hi-pitch in PERIOD units, accumulated; the instrument outputs
   `pitch`, the oscillators add it to the period.  Positive = longer = lower.
 - Steps restart on each note, then every 1/60.0988s.
 - Inline banks (`data.banks`, `bank` input, FaceFrame), as Distortion.
 - `wire: 'raw'` on a port: a wire into its knob REPLACES it instead of
   arriving as offset-at-no-depth (ConnectGridAction.armMode).  On Pulse
   `vol`/`duty` and Noise `vol`/`mode`.

Sequence rules (FamiTracker's, tidied): held, a release point loops back to a
loop before it or waits on itself; released, the pointer jumps past it and a
loop after it loops the tail.  A volume sequence with no release point cuts
the note on the key up.  With one, the note' gate stays up until a frame
after the volume sequence ends, and the voice is kept `live` meanwhile --
except a tail that loops, which would never end.  An ended accumulating
sequence holds its sum and stops adding (a bug the end-to-end pitch test
caught).

Browser: instrument -> pulse -> meter plays; the face draws and lights the
step playing; panel opens, length/loop/release inputs and a real drag land
as single undo entries; Save writes `NES.skwerl-nes`, Open auditions and
loads it as one `load nes` entry.  Not listened to.

**2026-10-30, phase 3.**  `NESDMC`, `algo/dpcm.js` (encoder, levels,
`dmcKit`), the DMC rate table and DAC in apu.js, the `dmc` media kind
(`.dmc`, the bytes alone), the `nesdmc` face element (ui/NesDmcFace.vue), the
panel (panels/NESDMC.vue, ui/dmcSamples.js), help; `test/nesdmc.js` (13
checks).  His picks:

 - A KEY MAP, FamiTracker's DPCM assignment: `data.keys[note] = {sample,
   rate, loop, delta}` (delta -1 = leave the level).  An unmapped key stops
   what was playing.
 - Samples inline, base64 in `data.samples` (one on show, `data.sample`),
   and a `dmc` kind to open into and save from.
 - Audio opened is encoded at the bar's rate (default 15): windowed-sinc
   resample, peak to +/-62 around 64, greedy 1-bit tracking, padded with
   0x55 to 16 L + 1 bytes, cut at 4081.  The WAV is not kept.

A sample plays to its end whatever the key does; a looping one stops on the
key up.  Velocity does nothing.  Deleting a sample moves the keys after it
down and drops those on it, in the same undo step.

Three test expectations were wrong, not the DSP: a level moves 2 a bit, so a
440Hz tone can never reach full swing (slew limit -- the test uses 100Hz);
the padding wiggles 64/66 where encoded silence wiggles 62/64; and a stopped
sample's held level is DC the blocker takes ~200ms to settle.

Browser: a shipped kick loop opened into the panel encodes (4081 bytes),
draws on face and panel, plays through a key into a Meter with the playhead
moving; Save writes a `.dmc` that opens back byte for byte.  Not listened
to.

**2026-10-30, phase 4.**  `media/libraries/nes.skwerl-lib`: three linked
compounds, help in `src/help/en/lib/nes/`; `test/neslib.js` (10 checks, each
entry expanded as a project links it).

 - **NES Lead** -- NES Instrument into NES Pulse, four banks: Square, Pulse
   (25%), Thin (12.5%), each with a delayed vibrato (+/-2 on the period from
   frame 12) and a fade from the release point; Arp Lead steps a major chord.
 - **NES Bass** -- into NES Triangle: Triangle Bass (held, cut on the key up)
   and Pluck Bass (an octave up for a frame, 8 frames long).
 - **NES Drums** -- GM keys: triangle kick on 36 (fixed arp 60 down to 28),
   noise snare 38, closed hat 42, open hat 46; a Note Range, an instrument
   and a channel each, into one Mixer.  Face: the four instruments 2 x 2.

The file was written by a one-off generator and is now the source: edit the
entries in the app, which writes a shipped library back in DEV.

The two panels now subscribe to the element they were opened from and pass
its port on every edit, which is what makes them work on a compound's face
(they had `'play'` hard-coded and the row sent no port).  The pitch row's
default view is +/-8, so a vibrato of a step or two can be seen.

Browser: all three place from the library, render, and play; the instrument
panel opens on the linked Lead and its edits land on the instance.  Not
listened to -- the presets are starting points.

**2026-10-31, phase 5a: FamiTracker.**  `algo/famitracker.js` (read `.fti` 2.0
-2.5 and `.ftm` 0.4.2+, write `.fti` 2.4, into and out of ours),
`engine/nesFile.js`; `test/famitracker.js` (17 checks) on
`test/fixtures/nes_07-simple.ftm` (Phillip Miller's Free NES Music Pack, free
for any use).  Layouts read from Dn-FamiTracker's own source, not memory; all
ten modules of the pack parse, every DPCM sample 16 L + 1 bytes.  His picks:

 - `.fti` and `.ftm` live under the `nes` kind (now binary, not `text`).
 - An `.ftm` opened on an NES Instrument REPLACES every bank with its 2A03
   instruments, one undo step; a `.fti` goes into the bank on show.  Save
   writes `.skwerl-nes` or, by Type, `.fti`.
 - A `.fti`/`.ftm` opened on an NES DMC brings the samples and the key map
   (a module's instruments merged, the first to claim a key keeps it).
 - The gallery's **Extract instruments** writes each 2A03 instrument of a
   module as a `.fti` with the DPCM it plays, into a folder named for it.

FamiTracker counts notes from its C-0, 12 under MIDI's: a fixed arpeggio and
a DPCM key are shifted on the way in and out.  Instruments of other chips
are counted and skipped (VRC6 and S5B can be stepped over; anything else
ends the read of that block).

**Corrections from reading FamiTracker's player** (CSeqInstHandler,
Channels2A03), which phases 1-2 had from memory:

 - The noise rate is `(n & 15) ^ 15` for FamiTracker's note n -- so MIDI
   minus 12.  The drum kit's noise notes moved up 12 to keep their rates.
 - A key up sends the pointer back TO the release point, which plays again.
 - A loop on the release point loops the tail.
 - An arpeggio that steps sets the period each frame: pitch does not build up
   under it.  A fixed one goes back to the note the frame after it ends.
 - Pitch has a mode: `relative` adds, `absolute` (0.5's) sets.
 - The sign was right: a pitch step is added to the period.

All NES components and the three compounds are in one `NES` palette
category; the palette sorts categories without regard to case.

Browser: an `.ftm` (shipped copy, removed after) opens into 16 banks on an
NES Instrument and 5 samples on C3-E3 of an NES DMC, which plays; Extract
writes 16 `.fti`, and one loads back with its arpeggio.  Not listened to.

**2026-10-31, phase 5b: Double Dragon.**  His picks: run the ROM's own driver
(no third-party rip), a scratch tool that is NOT in the repo, instruments
inferred and written as `.fti` to ~/projects/DoubleDragon-NES (Technos's data,
so not shipped; he imports them).

 - A 6502 core checked against nestest (all 5003 official-opcode steps, exact)
   and just enough NES: MMC1, 2K + 8K RAM, a PPU that answers vblank and
   alternates sprite 0 (the status-bar split polls it), APU writes logged.
 - The driver is bank 5 with a jump table: $8000 start sound A (0 silences),
   $8003 update; the game wraps them at $FBE1 / $FBF8 with the bank switch.
   Called NSF-style.  Ids $01-$1F are effects, $20-$2B the 12 tracks; past
   $2B is garbage.  It writes its register store into RAM ($07B9).
 - Constant volume written every frame: an envelope is read straight off the
   log.  A note starts on a period write that does not just continue the
   volume; its sequences are volume to its last sound, duty, and the period
   path as a semitone arpeggio plus the period left over (exact).
 - An instrument is a longest envelope the shorter notes are prefixes of: 38
   pulse, 1 triangle, 31 noise (each drum's rate fixed) from 8898 notes; 40
   effect channels, each its own instrument with a fixed pitch path.  No
   vibrato or slides in the music; no DPCM at all.
 - Verified: every effect replayed through NES Instrument gives the driver's
   volume and timer period (or noise rate) frame for frame, 40 of 40.  Two
   generator bugs found that way: trimming a fixed arpeggio (it goes back to
   the note when it ends, so it must run full length) and a noise note
   written in FamiTracker's numbering then shifted again.


## Log: the rework

**2026-10-31, phases 1-2.**  `algo/nesChannels.js` (the four channels and
`NesMix`, the chip's two nonlinear DAC groups), `algo/nesFx.js` (`LayerState`,
FamiTracker's per-frame channel handler: effects, then sequences, down to
registers), presets v2 in `algo/nesInst.js` (`presetOf`, `FX`, `MAX_OF`), the
new `NESInstrument`; the panel (layer tabs, `NesFxList`, `NesDmcLayer`), the
face (every layer's rows, the four knobs), media (presets, a `.dmc` dropped
builds a DMC-layer preset, `.fti` save carries a DMC layer's key map).
Retired: NESPulse / Triangle / Noise / DMC, their faces, help and the DMC
panel and face, `nes.skwerl-lib` and its help and test, `ChipOut` and the
per-channel DAC tables.

 - Effects from Dn-FamiTracker's CChannelHandler (UpdateEffects,
   UpdateVibratoTremolo, the vibrato table with its 3.1415, Pxx's `0x80 - P`,
   Hxy/Ixy as 0x88 / 0x80 | xy).  Vibrato and tremolo phases restart with
   each note (FamiTracker's run on across notes; an instrument wants each
   note alike).  Portamento glides from the last note on the component.
 - FamiTracker's default duty with no sequence and no Vxx is 0 (12.5%), so
   `REST.duty` is 0 now.  A blank layer still starts with a duty of [2].
 - Velocity is the volume column, with a floor of 1 step while a note
   sounds (FamiTracker's own floor is not there).
 - A bug the sweep test caught: `LayerState.tick` cleared the "started" flag
   before the component read it, so a note never restarted its channel's
   sequencer or sweep divider.  The component clears it now.
 - A new effect starts at a value that does something (`FX[].start`).
 - Tests: `nesinst.js` (the player's registers against FamiTracker's
   numbers, 40 checks), `nes.js` (the channels through the component, the
   mixer), `nesdmc.js` (a DMC layer).

Browser: placed and plays; face draws every layer and the knobs; the panel
adds a layer, adds effects and sets their values, switches a layer to the
DMC, each one undo step.  Not listened to.

**2026-10-31, phases 3-4.**

 - **Targets from the patterns**: `readFTM` reads PARAMS, HEADER (effect
   columns, which a pattern before block version 6 needs) and PATTERNS
   (Dn-FamiTracker's ReadBlock_Patterns), counting each instrument's notes
   on each 2A03 channel (`notes`).  `targetOf`: the channel played most
   (two pulses summed), else the name (`\btri`, noise / hat / snare /
   cymbal / crash), else DMC where it has DPCM and no sequences or says
   so, else pulse.  `presetOfFT` makes one layer on it, grouped by
   `GROUP_OF`; a DMC one carries only the samples its keys play.
 - **Import bug**: an FT instrument with no duty sequence came in with the
   blank instrument's `[2]` (50%) where FamiTracker plays 0 (12.5%).  An
   absent sequence imports empty now.
 - **Gxx was a frame short**: FamiTracker runs `PlayNote` (counter = x) then
   `ProcessChannel` (`UpdateDelay`) on the row's own frame, so x frames are
   silent; ours gave x - 1 and the test expected that.  Sxx was right.
 - **Library**, `media/nes/<Group>/<Source> <Name>.skwerl-nes`, shipped
   (`shipped.json`), 154 presets:
   - Skwerl (10): the old leads and basses; Kick (triangle drop + low noise
     burst), Snare (noise + triangle body), Closed / Open Hat.
   - FNMP (43): the ten modules' instruments, the same one but for its
     channel kept once on the channel played most, a name used twice
     suffixed with its module.  **Its DPCM instrument is left out**: its
     samples are KickMaster / Skate or Die 2 / Abadox rips.
   - Double Dragon (101): 70 music (Pulse -> Lead, Triangle -> Bass, Noise
     -> Drums), 31 effects as one preset each with a layer a channel (seven
     have two) and Gxx where a channel starts late.  The extractor writes
     relative pitch over a full-length arpeggio now: FamiTracker's absolute
     pitch is from the note played and overrode the fixed arpeggio (the old
     instrument added them, which is how its 40/40 passed).  Effects and
     noise drums end with a 0, a one-shot, not held at their last step.
     Effects 40/40 channels and music 70/70 notes reproduce through
     `LayerState`; a duty mutation fails 37/38, so it can.
   - Groups by name where one says more: Bonk / Flap / Button -> SFX, hats
     and toms -> Percussion.
 - Tests: `famitracker.js` (notes, targets, groups, the DMC layer, no-duty);
   `neslib.js` (each file canonical, under its group and name, sounding).
 - `ConnectGridAction`'s `wire: 'raw'` flag removed.

Browser: the media tree lists 154 NES instruments; a two-layer DD effect
opens from the library into the panel and onto the face.  Not listened to.

**2026-10-31, several at once.**  Picking or dropping more than one preset,
or opening a `.ftm`, adds them after the last bank, the first on show, one
undo step (`nesBank.loadAll`); an instrument holding only a blank bank has
it replaced.  One preset still replaces the bank on show.  A `.ftm` used to
replace every bank.  A canvas drop of several still makes a component each.

**2026-10-31, files of banks.**  A `.skwerl-nes` holds one preset (as
before) or `{nes: 2, presets: [...]}` (`presetsOf`, `nesFile` of a list); an
unnamed preset takes the file's name, numbered where there are several.
Open counts presets, not files: one replaces the bank on show, more append.
Save's Type, his pick: **Skwerl NES Instrument** (the bank on show), **Skwerl
NES Banks** (every bank, `NesBanks`), **FamiTracker Instrument**.  Two Types
share `.skwerl-nes`, so picking a file to overwrite keeps a Type that
already writes its extension (`MediaGallery.useSlot`).  Library files stay
one preset each.  Browser: three banks saved, the file holds them, opened
they append; undo one step a load.

**2026-10-31, fixed channels.**  His calls: a tab for each of the chip's
channels -- Pulse 1, Pulse 2, Triangle, Noise, DMC -- always there, with a
switch; and the media browser previews a NES file by drawing it and playing
a rendered note.

 - A preset's layers are kept in the chip's order (`CHANNELS`, `layerAt`:
   the nth pulse is pulse n), and a layer can be `off: true` -- kept,
   silent, skipped by the instrument's plan (`li` keeps message indexes on
   the preset's).  No add / remove / retarget any more; `MAX_LAYERS` 5.
 - The panel provides its own `editHost`: an edit reaching into a channel
   with no layer sets the layer list with it put in first (idempotent, so
   a drag's previews do not pile up), one undo step.  Pulse 2 with no pulse
   1 brings one in, off.  The first layer that is on is shown when a preset
   comes up.  Rows 56px -> 36px; the panel grows to its content and the
   bottom panel scrolls it.
 - No `group` in a file: the library folder says it.  The 154 files
   rewritten (DD's generator writes them byte for byte).
 - Preview: `mediaPreview` `nes` = every preset; `MediaPreview` draws the
   one on show with the face's painter (`nesView.paintPreset`, shared), steps
   with ‹ n/N ›, and its play button renders C4 through the instrument
   class in the main thread (`engine/nesAudition.renderNote`) and plays it
   (`mediaAudio.playSamples`).  Gallery tiles draw the first preset.

Browser: tabs, switch, edit-to-create and its undo, one scrollbar; the
Media panel's preview of a 4-preset file steps and plays.  Not listened to.

**2026-10-31, the app's own widgets.**  His review: the panel's inputs were
home-made and its tabs floated.  Now `Select`, `Input` (`uint`, `note`,
optional = blank for none) and `NumberField` (drag or type) in the rows,
the effects and the key map; `DropMenu` adds an effect; each effect and key
row is a `.panel-bar` row, so its button is the bar's; the DMC sample is
drawn by `SampleView` over a `ChannelSource` of the DAC levels; the knobs
moved to a centred row along the bottom, as other panels have them; tabs
join the layer under them; rows 48px.  An effect value drags heard and
lands as one undo step from where it started.

**2026-10-31, the library by source.**  His call: a preset a file, in a
folder for where it came from -- `media/nes/Skwerl/`, `Free NES Music
Pack/`, `Games/<Game>/` -- not by instrument type.  Games extracted from
their own sound drivers, each by a tool outside the repo that checks every
instrument frame for frame through `LayerState`:

| Game | Presets | Tool |
|---|---|---|
| Double Dragon | 101 | ~/projects/DoubleDragon-NES/tool |
| Duck Hunt, Super Mario Bros | 18, 43 | ~/projects/SMB-DuckHunt-NES/tool |
| Castlevania | 116 | ~/projects/Castlevania-NES/tool |
| Castlevania II | 333 | ~/projects/Castlevania2-NES/tool |
| Mega Man | 178 | ~/projects/MegaMan-NES/tool |
| Metroid | 49 | ~/projects/Metroid-NES/tool |
| Punch-Out!! | 89 | ~/projects/PunchOut-NES/tool |

The newer tools model the chip's own envelope, length and linear counters
and turn what is heard into the volume sequence (most of these games lean
on them; Double Dragon did not).

Banks, on every panel that has them (his call): **✕** on the last bank
resets it, and a bin deletes them all after asking (`banks.clearBanks`,
`alsoClear` for what names a bank -- the DMC key map).

**2026-10-31, instruments from the drivers' own tables.**  His call, after
"why do so many pulses sound nearly identical": inferred instruments split
one composer instrument by note length, track volume and vibrato phase.
Each game's agent now reads the driver's instrument data and re-checks
every music note against the preset it was played with.  Music instruments
(pulse / triangle / noise): SMB 5/3/3 (was 21/1/2), Duck Hunt 2/1/3 + its
two DPCM samples, Metroid 13/2/2 (21/1/2), Punch-Out!! 6/1/10 (35/1/10),
Double Dragon 15/1/3 (38/1/31), Mega Man 52/15/5 (91/34/19), Castlevania
68/29/2, Castlevania II 102/1/2 (273/8/6).

The drivers do not all meet velocity as FamiTracker does.  None, or a
scale (SMB, Duck Hunt, Metroid, Punch-Out!!, Double Dragon within a step);
a CAP, min(envelope, track volume) (Capcom: Mega Man); a SUBTRACTION,
envelope minus attenuation, at least 1, with a release that takes a step
off every n frames while the envelope runs on (Konami: both Castlevanias).
His picks: a preset `volume` mode (`scale` / `cap` / `subtract`, omitted =
scale) and a preset `fade` (frames a step after key-up, the envelope
running on, the note over at silence; 0 = FamiTracker's release point).
Neither goes into a `.fti`.

Then, from what the re-emits found: `cap` is Capcom's real rule -- the
envelope's first step held under the velocity and its own steps down from
there (min(envelope, velocity) was my mistake) -- a preset `floor` (0 or
1, default 1: Castlevania's driver reaches 0, Castlevania II's holds 1
while the envelope sounds), and a fade releases only the VOLUME; duty, arp
and pitch still jump to their release points.  Exact music notes now:

| Game | Exact | Left, and why |
|---|---|---|
| Castlevania | pulse 4611/4611, triangle 2659/2662 | frame-counter phase |
| Castlevania II | pulse 4243/5448 (91% of frames, at most 1 step) | 1103 flag-4 notes play a flat 2 ignoring attenuation; 102 release countdowns carried from the last note |
| Mega Man | 12505/12742 | ties restart vibrato (129), double-speed frames (16), slide drums retrigger by key (92) |

Castlevania II's release-to-a-fixed-value instruments run the held part to
step 254 with the release point at 255, since FamiTracker plays a release
point while the key is held: a key held over ~4s drops to the release
value.  A release step not played while held would remove the device.

**2026-10-31, a DMC layer is one sample.**  His call: no key map; a DMC
layer is `{bytes, rate, loop, delta}` and any note plays it.  An older
layer's key map reads as its lowest key's sample.  A FamiTracker DPCM
instrument imports as a preset a sample; a DMC layer exports as its sample
on every key.  The four game drum kits split into presets `DMC 01`... and
Castlevania's `Hurt`.  `ui/dmcSamples.js` and `banks.alsoClear` are gone;
the DMC tab is one Rate (play rate, and what audio opened is encoded at),
Loop and Start.

Also: a fade ended a note only at silence, so Castlevania II's pulses, at
floor 1, held 1 for ever in the preview (59 presets).  A fade now ends the
note once it has taken the envelope to nothing, whatever the floor (costs
the 106 notes where the game holds 1 until the next note); `neslib.js`
checks every preview note ends.

**2026-10-31, the panel's own undo; loop and release tabs.**  The panel
had no undo of its own: Ctrl-Z reached the app, which undoes a panel's
whole visit, a load and all.  It now mixes in `docEditor` and `editorKeys`
(the visit is panelHost's, same scope, ref-counted) and has `PanelSteps`
on its bar.  L and R: blank or 0 clears a point (0 was clamped to step 1);
a point set has a tab on top of its line in the row -- drag to move it
(heard, one step on release), right-click to clear -- which takes the
pointer only where it is, so the bars draw everywhere else.

**2026-10-31, the points by mouse only.**  His call: no L / R fields; both
tabs always there while a sequence has steps -- bright on the point when
set, dim at the start (L) or end (R) when not; drag or click a dim one to
set it where it lands, right-click a set one to clear it.  `n` moved onto
the label's line with the mode; the add-effect menu is the app's `Select`
("Add effect") instead of `DropMenu`.  The toolbar's label + control pairs
wrap together.


**2026-11-01, Save and Export.**  The save dialog has had no Type dropdown
since 2026-09-27 (Save writes a kind's first form; Export and Transcode the
others), so the "Skwerl NES Banks" and `.fti` save Types above were never
reachable: removed, with `NesBanks` / `NesFti`.  A NES library file now
Exports and Transcodes as `.skwerl-nes` (every preset it holds -- a `.ftm`
or `.fti` made ours) or FamiTracker `.fti`, a preset a file
(`mediaSave.nesAs`).  Saving several banks waits on the unified banks
interface.

## Open

 - Sweep fidelity, found by the extractors, all in `nesChannels.Pulse`:
   pulse 1's sweep negates in ones' complement (one more off) and ours does
   not; ours may sweep a half frame early; a rewrite of the same period does
   not reset the swept period (Metroid's Hurt keeps sweeping up and goes
   silent; its SFX 07 writes the low byte only; 17 of Castlevania II's
   channels restart a sweep that way); the chip mutes a pulse whose sweep
   TARGET passes $7FF even with the sweep off (any period >= $400 at shift
   0), where ours mutes only with a sweep set; and the sweep is clocked at
   120Hz where the 5-step frame counter ($4017 = $C0, both Castlevanias)
   clocks it at 96Hz.
 - A release step that is not played while the key is held would remove
   Castlevania II's device of running the held part to step 254.  Its 1103
   flag-4 notes play a flat 2 that ignores attenuation; 102 carry a release
   countdown from the last note; its SFX $28 is cut at 255 frames of 568.
 - Music plays at the equal-tempered period of its key; a driver's own
   tuning table is not carried (Double Dragon's is ~25 cents flat).
 - A module's VRC6 / N163 / FDS / VRC7 / S5B instruments are not read.
 - No gallery preview for a `.dmc`.
 - Generators: Skwerl and the Free NES Music Pack were a one-off (the files
   are the source); each game's is its tool.
 - Noise at its top rates is most of the cost.  A step finer than a sample
   could be summed into one kernel per sample if it ever matters.
 - The noise rate wraps every 16 notes (FamiTracker's mapping).  Fine under
   an instrument; odd from a keyboard.
