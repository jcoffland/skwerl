# Engine tests

The audio engine runs outside a browser here, so a change can be compared
against the code it replaced instead of judged by ear.

```sh
npm test                   # build the mirror, then every test/*.js

test/build.sh              # mirror src/ -> test/.work
test/build.sh HEAD         # mirror a git ref -> test/.work-HEAD

node test/tools/ab.js HEAD # sample-exact A/B between the two trees
node test/run.js           # check against the recorded baseline
node test/run.js --save    # re-record the baseline
node test/curve.js         # port curves vs the previous portScale
node test/output.js        # project headroom and the soft clip's shape
node test/voices.js        # voice domains: who runs per-voice, who runs once
node test/tools/bench.js HEAD    # wall-clock, both trees
node test/tools/ports.js [Comp]  # list real port names
node test/song.js          # Curve's time bases: the song's, and absolute Sec
node test/choke.js         # `mute`: what a choke silences, and what it releases
node test/render.js        # the graph a render is handed: library refs expanded
node test/picks.js         # plain/Ctrl/Shift click selection in the library
node test/folders.js       # library folders, and what `recent` means for a take
node test/verb.js          # Freeverb
node test/fdn.js           # the FDN's decay, damping, early reflections
node test/comb.js          # the Schroeder allpass and damped comb
node test/string.js        # the string, the pickup, the guitar library entry
node test/bowed.js         # the bowed string, the body, the cello library entry
node test/harmonics.js     # the additive osc, Map, the phase-swept scope, Sub Bass
node test/echo.js          # Echo's note-division times, against Delay's seconds
node test/sync.js          # Sync Phase: the grid it locks to, and a modulated rate
node test/face.js          # what a compound publishes on its face, both sides
node test/facelayout.js    # face anchors, and the align/distribute tools
node test/tools.js         # a view's tools on the panel toolbar; a bar's thumb
node test/itemedit.js      # the editor gestures, on notes and on a curve's points
node test/axis.js          # one axis of an editor's view: zoom, pan, fit, clamp
node test/math.js          # Math's auto ports: every operand pairing, stereo
node test/blockdelay.js    # a declared cut in a feedback loop, and the implicit ones
node test/fm4.js           # FM-4: the matrix, pitch invariance, sample-accurate feedback
node test/syx.js           # DX7 sysex: both dumps, the layout by hand, round trips
node test/pm6.js           # PM-6: the algorithms against the DX7 chart, levels, a new preset
node test/pm6file.js       # PM-6 banks on file: both formats, resolved, dropped, previewed
node test/seq.js           # Beat Seq: one lane, patterns, files, the seq clip loop
node test/upgrade.js       # what an older project becomes on the way in
node test/select.js        # the two switches: round robin, phase, port shapes
node test/sampler.js      # the sample window: exact against the old flat reader
node test/window.js       # pinning, streaming and recording, against a slow disk
node test/declick.js      # De-Click: what it repairs, and what it must not touch
node test/declickref.js   # ...and its maths against slow reference implementations
node test/convolve.js     # partitioned convolution against the direct sum
node test/wtedit.js       # a frame edited while it plays: the spliced pyramid
node test/wtbanks.js      # a Wavetable's banks: which plays, a switch's fade
node test/curvedoc.js     # a curve has ONE stored shape: the edit, and the undo
node test/history.js      # one undo history: scopes, visits, conflicts, compounds,
                          # gestures held; Patch's lean and diff; slim deletes
node test/unison.js       # the unison stack: pitch against pan, a moving count
```

`npm run test:ab` builds both trees and A/Bs.

## What is a test, and what is not

`npm test` is `test/suite.sh`, which builds the mirror and then runs **every**
`.js` directly in `test/` in parallel.  A new test is in the suite because it
exists.  There is no list to keep up to date -- there used to be, in
package.json, and eleven tests had fallen off it.

```sh
npm test                   # the lot, ~14s
test/suite.sh curve seq    # just those, by name
```

Everything that is not a test lives one directory down, where that glob cannot
see it: `test/lib/` for what the tests import, `test/tools/` for what is run by
hand.  A helper left in `test/` would be run as a test and, exiting 0, would
report as a passing one.

Do not run `node --test test/` (the directory form).  Node's own walker
recurses, does not skip dot-directories, and would run all of `test/.work` --
the entire mirrored engine -- as several hundred green "tests".  The shell glob
is what keeps the suite to one level.

A test says whether it passed by its exit code, and reports through
`lib/check.js`:

```js
import {check, done} from './lib/check.js'
check('the pair hold it between them', a === b, `${a} / ${b}`)
done('faces')
```

`check` returns its verdict, so a check that would make the next ones
meaningless can gate them.  `same(label, got, want)` compares whole values,
`cond` is `check` with the condition first, and `fail()`/`failures()` are for a
test that counts something itself -- `room.js` and `help.js` do.

`done` sets `process.exitCode`; it does **not** call `process.exit()`.  A test
file is a module with top-level await, so its last statements run as a microtask
continuation, and when that lands on the back of the ESM loader's own fs close
callback, `process.exit()` runs inside a libuv callback -- node then joins a
threadpool thread that cannot finish and the process hangs forever with all of
its output already printed.

## Two traps in running it

**A test can finish and still not exit.**  `sampler.js` used to hang about one
run in twenty -- *after* printing every check and setting its exit code --
blocked in `node::WorkerThreadsTaskRunner::BlockingDrain()`.  A concurrent
**sweeper** task gets posted to V8's platform as the process winds down and is
then never dequeued, so the drain node does on the way out waits on a count
that never reaches zero.  It waits forever: seven of them had been sitting on
this machine for up to six days, because the old `&&` chain simply stopped
there.

`suite.sh` runs node with `--no-concurrent-sweeping`, which the test runner
passes down to every test process.  Measured over 96 runs each: **5/96** hung on
stock node, **7/96** with `--no-concurrent-marking` (the wrong half), **0/96**
with this -- and 0/96 again through `suite.sh` itself.  It costs nothing
measurable.  `NODE_OPTIONS` will not carry the flag; node rejects it there.

It is a workaround for a platform bug, not a tuning knob, so leave it be.  The
symptom to recognise if it ever comes back: all of a test's output present, exit
code set, process alive at 0% CPU.  `eu-stack -p <pid>` names it in one line.

Belt and braces, `suite.sh` also passes `--test-timeout` (120s; `fdn.js` is
the longest real test at ~9s), because node has no default one and a hung test
is otherwise a hung suite with nothing naming it.  Raise it for a single run
with `SKWERL_TEST_TIMEOUT=300000 npm test`.

**Two suites at once share `test/.work`.**  That is safe now only because
`build.sh` builds to one side and renames into place under `flock`.  It used to
`rm -rf` and re-copy in place over a quarter of a second, and any test that
started -- or reached its next dynamic import -- inside that window died with
`ERR_MODULE_NOT_FOUND` in well under a second.  A run of a dozen scattered
sub-second failures that all pass individually is this, not your change.

## Parallelism

The 82 files run concurrently, which is where the speed comes from.  The wall
clock is simply the slowest file, so only the long poles are worth touching --
anything already finishing inside their shadow is free.

`lib/pool.js` is for a file whose own work is many independent renders, which
file-level parallelism cannot help with because it is all one process.  Two
files use it: `string.js` (six 396-render frequency scans in one block, 15.5s ->
3.3s) and `fdn.js` (three 31-second frozen-network holds).

**A worker is not free: it re-imports the engine and re-parses the libraries,
about 2.5s of CPU each.**  Widening a pool is only worth it for the suite's long
pole.  Measure the suite, not the file: for anything that is *not* the long
pole, the extra CPU is pure loss, since it steals cores from the files that are.

Splitting a slow file in two is the cheaper move where the halves are already
independent -- `verb.js` was 15s until Freeverb, the FDN and the Schroeder
primitives became `verb.js`, `fdn.js` and `comb.js`, which cost nothing but a
duplicated three-line preamble.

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
test/build.sh && node test/tools/ab.js base         # after it
```

## What the harness does not cover

`lib/harness.js` stops at the summed bus.  The project output stage (headroom,
soft clip) runs in `AudioProcessor`, deliberately outside this, so an A/B
measures the graph rather than the master trim -- putting a fixed gain on both
sides would only cost resolution.  `output.js` covers that stage directly.

## Writing a graph

`lib/graphs.js` holds them.  Two traps, both hit while writing these:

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

`lib/driver.js` also runs no transport: `ctx.frame` stays at 0 unless a test
moves it, and `PlayHead`'s clock IS the frame counter -- so anything with a
play head restarts on every block until the test advances it (see
`sampler.js`).
