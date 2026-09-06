# Engine tests

The audio engine runs outside a browser here, so a change can be compared
against the code it replaced instead of judged by ear.

```sh
test/build.sh              # mirror src/ -> test/.work
test/build.sh HEAD         # mirror a git ref -> test/.work-HEAD

node test/ab.js HEAD       # sample-exact A/B between the two trees
node test/run.js           # check against the recorded baseline
node test/run.js --save    # re-record the baseline
node test/curve.js         # port curves vs the previous portScale
node test/output.js        # project headroom and the soft clip's shape
node test/voices.js        # voice domains: who runs per-voice, who runs once
node test/bench.js HEAD    # wall-clock, both trees
node test/ports.js [Comp]  # list real port names
node test/song.js          # Curve's time bases: the song's, and absolute Sec
node test/choke.js         # `mute`: what a choke silences, and what it releases
node test/drums.js         # the drum library: level, band, choke, face, demo
node test/render.js        # the graph a render is handed: library refs expanded
node test/picks.js         # plain/Ctrl/Shift click selection in the library
node test/folders.js       # library folders, and what `recent` means for a take
node test/verb.js          # Freeverb, the FDN and the Schroeder primitives
node test/string.js        # the string, the pickup, the guitar library entry
node test/bowed.js         # the bowed string, the body, the cello library entry
node test/harmonics.js     # the additive osc, Map, the phase-swept scope, Sub Bass
node test/echo.js          # Echo's note-division times, against Delay's seconds
node test/sync.js          # Sync Phase: the grid it locks to, and a modulated rate
node test/face.js          # what a compound publishes on its face, both sides
node test/facelayout.js    # face anchors, and the align/distribute tools
node test/tools.js         # a view's tools on the panel toolbar; the curve zoom
node test/math.js          # Math's auto ports: every operand pairing, stereo
node test/seq.js           # Beat Seq lanes: the DSP, the strips, the old shape
node test/upgrade.js       # what an older project becomes on the way in
node test/select.js        # the two switches: round robin, phase, port shapes
node test/sampler.js      # the sample window: exact against the old flat reader
node test/window.js       # pinning, streaming and recording, against a slow disk
node test/declick.js      # De-Click: what it repairs, and what it must not touch
node test/declickref.js   # ...and its maths against slow reference implementations
node test/convolve.js     # partitioned convolution against the direct sum
node test/wtedit.js       # a frame edited while it plays: the spliced pyramid
node test/curvedoc.js     # a curve has ONE stored shape: the edit, and the undo
node test/unison.js       # the unison stack: pitch against pan, a moving count
```

`npm test` runs the four checks; `npm run test:ab` builds both trees and A/Bs.

`ab.js` is the one that matters: it drives graph edits mid-run -- add and remove
connections, add and delete components, toggle `disabled`, edit a compound face,
and grow a graph past the arena's chunk boundary -- because a plan is only
correct if every shape change drops it.  Anything cached wrongly shows up as a
sample diff.

`.work` trees are generated; never edit them by hand, and they are gitignored.

## A/B without a commit

`build.sh` takes a git ref, so an uncommitted baseline needs one made by hand:

```sh
test/build.sh && cp -r test/.work test/.work-base   # before the change
test/build.sh && node test/ab.js base               # after it
```

## What the harness does not cover

`harness.js` stops at the summed bus.  The project output stage (headroom, soft
clip) runs in `AudioProcessor`, deliberately outside this, so an A/B measures
the graph rather than the master trim -- putting a fixed gain on both sides
would only cost resolution.  `output.js` covers that stage directly.

## Writing a graph

`graphs.js` holds them.  Two traps, both hit while writing these:

 - **An input with no `default` cannot carry a value.**  `getConfig` gives such
   ports `value = undefined` -- they are wire-only by design.  `PhaseGen.freq` is
   one, so `{type: 'PhaseGen', inputs: {freq: {value: 220}}}` silently gets 0 and
   the graph produces DC rather than audio.  Wire a `FreqKnob`/`LowFreqKnob`.
 - **A symmetric graph proves nothing.**  The first face-edit test swapped which
   of two identical shapers was modulated; the sum was unchanged, so the test
   passed no matter what.  Check a new graph actually responds to the thing it
   is meant to be testing.

An oracle that cannot fail is worse than none.  Both of these were caught by
perturbing the engine on purpose and confirming the suite noticed.

A third, from `window.js`: **a latency the audio thread outruns is not a
latency.**  Blocks here run as fast as the machine will do them -- three seconds
of audio in about ten milliseconds -- so a store told to wait 20ms per read was
never waited for and the test proved nothing.  Latency there is counted in
audio blocks instead, which is exact and the same on every machine.

`driver.js` also runs no transport: `ctx.frame` stays at 0 unless a test moves
it, and `PlayHead`'s clock IS the frame counter -- so anything with a play head
restarts on every block until the test advances it (see `sampler.js`).
