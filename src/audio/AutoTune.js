import PSOLA        from '../algo/PSOLA.js'
import STFTPitch    from '../algo/STFTPitch.js'
import PitchTracker from '../algo/PitchTracker.js'
import {freqToNote, NOTE_NAMES} from '../engine/note.js'
import {SCALE_CHOICES, SCALE_LABELS, noteFlags, bypassFlags, degreeList,
  snapOffset, degreeGap} from '../algo/quantize.js'

// Inspector choices: pitch classes by number
const ROOTS = Object.fromEntries(NOTE_NAMES.map((n, i) => [i, n]))

// The pitch trace: one column per tracker hop, so the window is
// POINTS * HOP / rate seconds (~1.4s at 48k).  Like the Scope's, the window
// is swept in place on ONE clock for all voices, and a column nothing has
// written holds NaN -- a gap, not a value.
const POINTS = 256
const HOP    = 256


// Pitch correction: track what the audio is singing, decide where it should
// be, and shift it there.  The decision is Note Quantize's -- a scale held as
// degrees against a root, `amount` blending raw to snapped -- but applied to
// a DETECTED note rather than a wired one, and executed on the audio itself.
// Wiring `target` bypasses the scale entirely: the audio is pulled to that
// frequency, which is how a melody line hard-tunes a vocal.
//
// `retune` is the correction speed, and it is the character knob: 0 snaps
// hard (the T-Pain), slow leaves vibrato and drift alone and corrects only
// the note's centre.  The pitch is detected ONCE, on the mono sum, and both
// channels are shifted by the same ratio -- per-channel detection would let
// the sides of a stereo vocal drift apart.
//
// WHICH degree is picked is a decision of its own, and a sticky one.  A pitch
// parked on the boundary between two degrees is a semitone from both, so an
// instantaneous choice alternates -- an audible warble that is the tuner's and
// not the singer's.  `lock` is the hysteresis that stops it: the pitch has to
// reach that many cents PAST the boundary between the two, and stay there for
// `hold` seconds, before the target moves.  A note that has just started has no
// target to keep, so it snaps to its nearest degree whatever these say.
//
// `center` splits the detected pitch in two: a trailing average, which is the
// note, and what is left, which is the vibrato.  Above 0 the degree is chosen
// from the average, so a vibrato wider than the gap between two degrees no
// longer drags the target back and forth, and `retune` then governs how fast
// the note's CENTRE settles rather than how much wiggle survives -- which is
// what makes `vibrato` a depth control (0 flat, 100% as sung, 200% doubled).
// At `center` 0 there is no split, and both work as they always did.
//
// `flex` is Flex-Tune: full correction near a degree, fading to none at the
// boundary with the next, so a slide or a bend passes through and only what is
// trying to be a note is tuned.  A degree marked BYPASS on the keys is the same
// thing said absolutely -- pitches still snap to it, and are then left alone.
//
// `ref` moves the whole grid (A=432 and friends); `transpose` moves the
// corrected pitch afterwards, chromatically, which is what makes this a
// harmonizer against a dry mix -- and, wired to an LFO, a vibrato of its own.
//
// `mode` picks the shifter: `psola` is right for one voice and takes the
// tracker's period straight into its grain marks; the STFT pair handle what
// PSOLA cannot -- polyphony, pads -- at more latency and smear.  Unvoiced
// audio (consonants, breath) passes through unshifted in every mode.
export default class AutoTune {
  constructor(ctx) {
    const voices = ctx.voices.length

    this.trackers = new Array(voices)
    this.engines  = new Array(voices)
    this.state    = Array.from({length: voices}, () =>
      ({ctr: 0, tgt: NaN, cur: 0, held: 0, on: false, root: NaN, gen: -1}))

    for (let vo = 0; vo < voices; vo++) {
      this.trackers[vo] = new PitchTracker(ctx.rate)

      const psola = new Array(_CHS_)
      const stft  = new Array(_CHS_)
      const pvdr  = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++) {
        psola[ch] = new PSOLA()
        stft[ch]  = new STFTPitch(8192, 16, 'ipl',  'zerophase', ctx.nextSeed())
        pvdr[ch]  = new STFTPitch(8192, 16, 'pvdr', 'zerophase', ctx.nextSeed())
      }
      this.engines[vo] = {psola, stft, pvdr}
    }

    this.mono  = new Float32Array(_BLOCK_)
    this.shift = new Float32Array(_BLOCK_)
    this.notes = null
    this.byp   = new Array(12).fill(false)
    this.gen   = 0        // bumped when the degree set changes under a target

    // Trace payload (f32): [current voice, points, cursor] then, per voice,
    // [live, ...detected notes, ...corrected notes].  The rings are views
    // into it, so update() only stamps the header and the flags.
    const stride = 1 + 2 * POINTS
    this.out    = new Float32Array(3 + voices * stride)
    this.outBuf = new Uint8Array(this.out.buffer)
    this.rings  = new Array(voices)
    for (let vo = 0; vo < voices; vo++) {
      const base = 3 + vo * stride + 1
      this.rings[vo] = {
        det: this.out.subarray(base, base + POINTS),
        cor: this.out.subarray(base + POINTS, base + 2 * POINTS),
      }
    }
    this.cursor = 0

    this.reset()
  }


  static get config() {
    return {
      name:   'Auto Tune',
      cat:    'fx',
      width:  3,
      height: 4,

      help: `
        Pitch correction: track what the audio is singing, decide where it
        should be, and shift it there.

        The decision is Note Quantize's -- a scale held as degrees against a
        root -- but taken on a *detected* note rather than a wired one, and
        carried out on the audio itself.  One voice at a time is what this is
        for; see \`mode\` for what to reach for on a chord.

        Set \`min\` and \`max\` around the part first: everything else is
        downstream of the detector being right.
      `,
      expand: true,        // the trace opens in the bottom panel (PanelFace)

      inputs: {
        audio: {
          type: 'audio', bypass: 'audio',
          help: `
            The audio to tune.

            Detection runs once, on the mono sum, and both channels are shifted
            by the same ratio: the two sides of a stereo vocal are one
            performance, not two, and detecting them apart would let them drift.
          `,
        },

        // Wired, this replaces the scale: tune to what it says
        target: {
          type: 'signal',
          help: `
            A frequency to tune to, which replaces the scale entirely: the audio
            is pulled to whatever this says, and \`scale\`, \`root\`, \`lock\`
            and \`flex\` take no part in it.  This is how a melody line
            hard-tunes a vocal -- wire a Piano Roll's \`freq\` to it.

            Ignored while it reads **0**, so a note source with nothing playing
            hands the part back to the scale rather than pulling it to silence.
          `,
        },

        scale: {
          type: 'enum', choices: SCALE_CHOICES, default: 'Chromatic',
          help: `
            Which degrees a note may land on, measured from \`root\` rather than
            held as pitch classes -- so moving the root transposes the whole
            set, which is what a key change is.

            \`Chromatic\` corrects to the nearest semitone and lets any note
            through.  A tighter scale is what stops a flat note landing on a
            degree that is not in the key -- and what makes the correction
            audible, since a note between two degrees now has further to go.

            Editing the keyboard is what makes the set \`Custom\`: the named
            scales answer from their own degrees and would go on ignoring the
            keys.
          `,
        },
        root: {
          type: 'scalar', min: 0, max: 11, step: 1, default: 0,
          help: `
            The key the scale is measured from.  A port rather than a setting,
            so a key change can be wired or automated instead of re-picked.

            Every degree moves with it, and a target that is no longer in the
            scale is dropped at once -- the note re-snaps on the next block
            rather than being held somewhere the key does not go.
          `,
        },
        amount: {
          type: 'signal', min: 0, max: 1, default: 1,
          help: `
            How far a note moves towards the scale.

            At **100%** it lands on the degree.  At **0** nothing is corrected
            and the component is a passthrough.  Between them the note is pulled
            part of the way, which is the honest way to tighten a performance
            that is nearly right -- it keeps the direction of the singer's own
            error instead of erasing it.
          `,
          format: 'percent',
        },
        retune: {
          type: 'scalar', min: 0, max: 1, default: 0.02, scale: 'log',
          format: 'duration',
          help: `
            How fast the correction moves.  The character knob.

            At **0** it snaps hard: every note is exactly on its degree the
            moment it is detected, which is the sound everyone knows it for.
            Slow leaves vibrato and drift alone and corrects only where the
            note is centred -- **50-150ms** is where a correction stops
            announcing itself.

            With \`center\` above 0 this settles the note's *centre* only, and
            \`vibrato\` owns the wiggle instead.
          `,
        },
        mix: {
          type: 'signal', min: 0, max: 1, default: 1,
          format: 'percent',
          help: `
            Corrected against dry.  Below **100%** the untouched audio is mixed
            back in, which softens a correction without slowing it down.

            It is also what makes \`transpose\` a harmony rather than a
            transposition: the shifted line sits under the original instead of
            replacing it.
          `,
        },
        lock: {
          type: 'scalar', min: 0, max: 100, step: 1, default: 20,
          format: 'cents',
          help: `
            How far past the boundary between two degrees the pitch has to go
            before the target moves there.

            A pitch parked on a boundary is the same distance from the degree
            either side of it, so with no lock at all the target alternates and
            the tuner warbles on its own -- a warble that is the tuner's and not
            the singer's.  **20c** is clear of anything the detector jitters by,
            and well inside a legato step, which moves a full scale step and
            takes the new degree at once.

            A note that has just started has no target to keep: it snaps to
            whatever is nearest whatever this says.

            A vibrato wider than the gap between two degrees defeats any lock
            worth setting.  That one is \`center\`'s to fix.
          `,
        },
        hold: {
          type: 'scalar', min: 0, max: 0.5, default: 0.02, scale: 'log',
          format: 'duration',
          help: `
            How long a nearer degree has to keep winning before the target
            moves.

            The second half of what \`lock\` does, and the half that catches a
            single bad frame out of the detector rather than a slow drift.  It
            delays every real note change by the same amount, so reach for
            \`lock\` first and keep this short.
          `,
        },
        flex: {
          type: 'scalar', min: 0, max: 1, default: 0, format: 'percent',
          help: `
            How much of the gap between two degrees is left uncorrected.

            Correction is full near a degree and fades to nothing at the
            boundary with the next, so a slide, a scoop or a bend passes through
            and only what is trying to *be* a note gets tuned.  It is the knob
            that keeps a corrected vocal sounding sung.

            The value is the fraction of the gap that fades, not a number of
            cents, so a chromatic scale and a pentatonic behave the same way.
            At **0** everything is corrected however far off it is.
          `,
        },
        center: {
          type: 'scalar', min: 0, max: 0.5, default: 0, scale: 'log',
          format: 'duration',
          help: `
            How long the pitch is averaged to find the note's centre.  What is
            left over is the vibrato.

            Above 0, two things change.  The target degree is chosen from the
            average, so a vibrato wider than the gap between two degrees no
            longer drags the target back and forth -- which no amount of
            \`lock\` can fix.  And \`retune\` then governs how fast the *centre*
            settles rather than how much wiggle survives, which is what makes
            \`vibrato\` a depth control.

            **200-300ms** separates a 5Hz vibrato cleanly.  At **0** there is no
            split -- the centre is the pitch itself -- and \`retune\` does both
            jobs.
          `,
        },
        vibrato: {
          type: 'signal', min: 0, max: 2, default: 1, format: 'percent',
          help: `
            Depth of the vibrato \`center\` separated out.  **100%** passes it
            as sung, **0** holds the note flat, **200%** doubles it.

            Needs \`center\` above 0: with nothing separated there is no vibrato
            to scale and this does nothing.

            **0** cannot reach dead flat.  The shift applied to a sample is
            built from a pitch read about 12ms earlier, so a fast vibrato leaves
            a little of itself behind whatever this says.
          `,
        },
        transpose: {
          type: 'signal', min: -24, max: 24, default: 0, format: 'semitones',
          help: `
            Semitones the corrected pitch is moved by, chromatically -- a fixed
            interval, so it does not fold back into the scale.

            Against a dry mix (\`mix\` below **100%**) that is a harmonizer
            rather than a transposition.  Wired to an LFO it is a vibrato of its
            own, which is why it is a signal and not a setting.

            Unvoiced audio passes through unshifted, here as everywhere: this
            corrects pitch, it does not shift what has none.
          `,
        },
        ref: {
          type: 'scalar', min: 415, max: 466, default: 440, format: 'freq',
          help: `
            The A the whole grid is measured from.

            **440Hz** is concert pitch.  Moving it moves every degree with it,
            which is what tunes a part to material that was not recorded at
            concert pitch -- an old record, an instrument that will not go up.
          `,
        },
        track: {
          type: 'scalar', min: 0.05, max: 0.95, default: 0.35,
          format: 'percent',
          help: `
            How periodic the audio has to be to count as pitched.

            Below it nothing is corrected and the audio passes through
            untouched, which is what keeps consonants and breath out of the
            tuner.  Raise it for a breathy or noisy source whose notes are
            dropping out; lower it if unpitched material is being shifted.

            It is a pair of thresholds, not one: strict to become pitched,
            lenient to stay.  A single one flaps on busy material, and every
            flap swaps the shifted and unshifted streams.
          `,
        },
        // Hz on the wire, notes on the face: a range is set by ear against the
        // part being tuned, and B1..D5 says more about a vocal than 60..587.
        // 60Hz floor: PSOLA's grain ring cannot hold a longer period.
        min: {
          type:    'scalar',
          scale:   'log',
          min:     60,
          max:     2000,
          default: 60,
          format:  'pitch',
          help:    `
            Lowest pitch searched for.

            Tightening this and \`max\` around the part is the cheapest way to
            rule out octave errors: a detector given the whole range can read a
            strong second harmonic as the note, and one wrong octave is a
            semitone-perfect correction to the wrong note.  Nothing downstream
            can undo it, which is why this is the first knob to set.

            Shown as notes rather than Hz because a range is set by ear against
            the part: \`B1..D5\` says more about a vocal than \`60..587\`.  The
            floor is 60Hz -- PSOLA's grain ring holds no longer period.
          `,
        },
        max: {
          type:    'scalar',
          scale:   'log',
          min:     100,
          max:     4000,
          default: 1200,
          format:  'pitch',
          help:    `
            Highest pitch searched for.  See \`min\`: the pair bound the search,
            and a range no wider than the part is what keeps the octave
            straight.
          `,
        },
        mode: {
          type: 'enum', choices: ['psola', 'stft', 'pvdr'], default: 'psola',
          help: `
            Which shifter does the work.

            - \`psola\` -- one voice.  Formants stay put, no shift is exact.
            - \`stft\` -- polyphony and pads, at more latency and some smear.
            - \`pvdr\` -- a phase vocoder: smoother held, more smeared on a hit.

            \`psola\` is the right answer for anything sung: it takes the
            detector's own period straight into its grain marks.  The other two
            are for what a single period cannot describe.

            Unvoiced audio passes through unshifted in every mode.
          `,
        },
      },

      outputs: {
        audio: {
          type: 'audio',
          help: 'The corrected audio, with `mix` already applied.',
        },
        freq: {                     // where the note was put
          type: 'signal',
          help: `
            Where the note was put, in Hz -- after the scale, \`transpose\` and
            \`ref\`.  **0** while nothing is voiced, which is the no-note
            convention every note port uses, so it drives an oscillator
            directly.
          `,
        },
        detect: {                   // where it was found
          type: 'signal',
          help: `
            Where the note was *found*, in Hz, before any correction.  **0**
            while nothing is voiced.

            Against \`freq\` it is the correction itself, which is what to meter
            or record when the question is how far off the part was.
          `,
        },
        conf: {
          type: 'signal',
          help: `
            How sure the detector is of that pitch, **0** to **100%**.

            Useful as a gate: something keyed off it follows the sung notes and
            ignores the breath between them.
          `,
        },
      },

      // The `Custom` set, exactly as on Note Quantize
      data: {notes: null},

      // The help is HERE and not on the element that draws it: a spec hoists
      // onto a compound face live, an element's own help is an override (see
      // Compound.faceElement)
      state: {
        trace: {
          points: POINTS,
          help: `
            Where the note was found and where it was put, one column per
            detector frame and about 1.4 seconds across.  Now is the right edge.

            The faint line is the detected pitch and the bright one the
            corrected pitch, so the distance between them IS the correction --
            which is the fastest way to see whether the tuner is doing what you
            think.  A break in both is audio nothing was detected in.  One trace
            per sounding voice, in that voice's color, the newest on top.

            The lit lanes behind them are the scale's degrees: the corrected
            line should sit on one.
          `,
        },
      },

      // The trace stretches between the top and the bottom stack, so a resize
      // -- or the panel -- gives it the slack; everything else keeps its size
      // on the bottom edge.  The controls are anchored left, all of them, so
      // that stack stays one block at any width instead of the row spreading
      // to both edges of a wide panel.
      //
      // The keys are square, at one size wherever they are shown -- a keyboard
      // given a whole row to stretch across is not.  The size is a trade the
      // face makes against the trace: two key rows, so a taller key costs the
      // trace twice what it gains.
      //
      // Three knob rows on the grid, in the order a part is set up: what the
      // correction sounds like at the bottom, where it aims above that, then
      // the grid it aims at.  In the panel the same stack is two rows
      // (`panel`, see PanelFace), which is what the width is for -- and every
      // cell the controls give back is trace, which is why the trace is here.
      // On the grid it is a thumbnail.  Two rows and not one: a row of all
      // thirteen would run past the right edge of a narrow panel.
      ui: [
        // Both shade the scale's degrees, so both need the two ports that
        // decide them -- which is not what either DRIVES, and on a compound
        // face is out of reach unless it is asked for (see elPortValue)
        {state: 'trace', ui: 'pitchtrace', l: 0, r: 0, t: 0, b: 2.92,
          panel: {l: 0, r: 0, t: 0, b: 1.20}, label: 'Pitch trace',
          reads: ['scale', 'root']},
        {ui: 'notemask', bypass: true, l: 0, b: 2.18, w: 3, h: 0.68,
          fontSize: '7pt', panel: {l: 6.06, b: 0.03, w: 2.19, h: 0.68},
          label: 'Degrees', reads: ['scale', 'root'],
          help: `
            Which degrees a note may land on, laid out like a keyboard.  Held
            against \`root\` rather than as pitch classes, so the lit keys
            rotate as the root moves.

            A key has three states and a click cycles them:

            - **lit** -- in the scale, a note may land here
            - **dark** -- out of it, a pitch here is pulled to a neighbor
            - **amber** -- bypassed: still a target, but left uncorrected

            Bypassed is what keeps a blue note in a tuned line: the pitch snaps
            *to* that degree and is then let alone, rather than being dragged
            off it or pulled somewhere else.

            Editing a key is what makes the set \`Custom\` -- a named scale
            answers from its own degrees and would go on ignoring these -- and
            one undo covers both halves of that.
          `},
        {input: 'scale',  ui: 'select', l: 0.02, b: 1.81, w: 1.25, h: 0.3,
          labels: SCALE_LABELS, panel: {l: 1.90, b: 0.73, w: 1.25, h: 0.3}},
        {input: 'root',   ui: 'select', l: 1.4,  b: 1.81, w: 0.5, h: 0.3,
          choices: NOTE_NAMES.map((_, i) => i), labels: ROOTS,
          panel: {l: 3.20, b: 0.73, w: 0.5, h: 0.3}},
        {input: 'mode',   ui: 'select', l: 2.06, b: 1.81, w: 0.9, h: 0.3,
          panel: {l: 3.73, b: 0.73, w: 0.9, h: 0.3}},

        {input: 'transpose', ui: 'knob', l: 0.03, b: 1.19, w: 0.58, h: 0.55,
          label: 'Trans', panel: {l: 0.03, b: 0.61, w: 0.58, h: 0.55}},
        {input: 'ref',    ui: 'knob', l: 0.62, b: 1.19, w: 0.58, h: 0.55,
          panel: {l: 0.62, b: 0.61, w: 0.58, h: 0.55}},
        {input: 'track',  ui: 'knob', l: 1.21, b: 1.19, w: 0.58, h: 0.55,
          panel: {l: 1.21, b: 0.61, w: 0.58, h: 0.55}},

        {input: 'lock',   ui: 'knob', l: 0.03, b: 0.61, w: 0.58, h: 0.55,
          panel: {l: 3.02, b: 0.03, w: 0.58, h: 0.55}},
        {input: 'hold',   ui: 'knob', l: 0.62, b: 0.61, w: 0.58, h: 0.55,
          panel: {l: 3.61, b: 0.03, w: 0.58, h: 0.55}},
        {input: 'flex',   ui: 'knob', l: 1.21, b: 0.61, w: 0.58, h: 0.55,
          panel: {l: 4.20, b: 0.03, w: 0.58, h: 0.55}},
        {input: 'center', ui: 'knob', l: 1.80, b: 0.61, w: 0.58, h: 0.55,
          panel: {l: 4.79, b: 0.03, w: 0.58, h: 0.55}},
        {input: 'vibrato', ui: 'knob', l: 2.39, b: 0.61, w: 0.58, h: 0.55,
          label: 'Vib', panel: {l: 5.38, b: 0.03, w: 0.58, h: 0.55}},

        {input: 'min',    ui: 'knob', l: 0.03, b: 0.03, w: 0.58, h: 0.55},
        {input: 'max',    ui: 'knob', l: 0.62, b: 0.03, w: 0.58, h: 0.55},
        {input: 'amount', ui: 'knob', l: 1.21, b: 0.03, w: 0.58, h: 0.55},
        {input: 'retune', ui: 'knob', l: 1.80, b: 0.03, w: 0.58, h: 0.55},
        {input: 'mix',    ui: 'knob', l: 2.39, b: 0.03, w: 0.58, h: 0.55},
      ],
    }
  }


  reset() {
    this.scale = null              // forces the degree list on the next block
    this.degs  = []

    for (const t of this.trackers) t.reset()
    for (const e of this.engines) {
      for (const p of e.psola) p.reset()
      for (const s of e.stft)  s.reset()
      for (const s of e.pvdr)  s.reset()
    }
    for (const st of this.state) {
      st.tgt = NaN
      st.on  = false
    }
    for (const r of this.rings) {
      r.det.fill(NaN)
      r.cor.fill(NaN)
    }
  }


  update(config, ctx) {
    const out    = this.out
    const stride = 1 + 2 * POINTS

    out[0] = ctx.lastVoice
    out[1] = POINTS
    out[2] = this.cursor

    for (let vo = 0; vo < this.rings.length; vo++)
      out[3 + vo * stride] =
        vo < ctx.voices.length && ctx.voices[vo].active ? 1 : 0

    ctx.update(config.state.trace._index, this.outBuf)
  }


  onEdit(config) {
    this.notes = config.data?.notes
    this.scale = null
  }


  process(inputs, outputs, ctx) {
    // The scale is a port, so it moves with a wire and not just with an edit
    if (inputs.scale != this.scale) {
      this.scale = inputs.scale
      this.degs  = degreeList(noteFlags(this.scale, this.notes))
      this.byp   = bypassFlags(this.scale, this.notes)
      this.gen++
    }

    const mode     = inputs.mode || 'psola'
    const wired    = !!inputs.target.connected
    const mono     = this.mono
    const shift    = this.shift
    const degs     = this.degs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const tracker = this.trackers[vo]
      const engines = this.engines[vo]
      const st      = this.state[vo]
      const audio   = inputs.audio[vo]
      const amount  = inputs.amount[vo]
      const target  = inputs.target[vo]
      const mix     = inputs.mix[vo]
      const vib     = inputs.vibrato[vo]
      const trans   = inputs.transpose[vo]
      const root    = inputs.root[vo]
      const flex    = inputs.flex[vo]
      const lo      = inputs.min[vo]

      // A fresh note has no history: the tracker's, the shifters' and the
      // correction's all belong to the note before it
      if (ctx.voices[vo].isNew) {
        tracker.reset()
        for (const p of engines.psola) p.reset()
        for (const s of engines.stft)  s.reset()
        for (const s of engines.pvdr)  s.reset()
        st.on = false
        this.rings[vo].det.fill(NaN)
        this.rings[vo].cor.fill(NaN)
      }

      tracker.setRange(lo, Math.max(inputs.max[vo], lo * 1.1))

      // What counts as pitched.  Strict to enter and lenient to stay is the
      // tracker's own design (a Schmitt trigger); the knob moves the pair.
      tracker.voiced = inputs.track[vo]
      tracker.stay   = Math.min(0.95, tracker.voiced + 0.25)

      // Detect once, on the mono sum
      for (let s = 0; s < _BLOCK_; s++) {
        let sum = 0
        for (let ch = 0; ch < _CHS_; ch++) sum += audio[ch][s]
        mono[s] = sum / _CHS_
      }
      tracker.push(mono)

      const found = tracker.freq

      // The detected note, and it again in the grid the reference sets: A=432
      // moves every degree, so the snap is decided there and nowhere else
      const det = found ? freqToNote(found) : 0
      const n   = det + 12 * Math.log2(440 / inputs.ref[vo])

      // exp(-1/0) is 0, so no retune lands on the target with no branch, and
      // no centre makes the centre the pitch itself
      const coef  = Math.exp(-1 / (inputs.retune[vo] * ctx.rate))
      const ccoef = Math.exp(-1 / (inputs.center[vo] * ctx.rate))

      let off = 0, gain = 0

      if (!found) st.on = false
      else {
        // A note that has just started keeps nothing from the one before it
        if (!st.on) {
          st.ctr  = n
          st.tgt  = NaN
          st.held = 0
        }

        // A target that was in the scale may not be in this one
        if (root != st.root || this.gen != st.gen) {
          st.root = root
          st.gen  = this.gen
          st.tgt  = NaN
        }

        // The degree nearest the note's centre wants the target, and takes it
        // once the pitch is `lock` cents past the boundary between the two and
        // has stayed there for `hold`.  Both measure a boundary flap, which is
        // the only thing that flips a target twice -- a real note change is
        // half a scale step past it and clears them on its first block.
        const cand = st.ctr + snapOffset(st.ctr, root, degs)
        const past = (Math.abs(st.ctr - st.tgt) - Math.abs(st.ctr - cand)) / 2

        if (isNaN(st.tgt)) st.tgt = cand
        else if (cand != st.tgt && inputs.lock[vo] / 100 < past) {
          st.held += _BLOCK_
          if (inputs.hold[vo] * ctx.rate <= st.held) {
            st.tgt  = cand
            st.held = 0
          }
        } else st.held = 0

        off = st.tgt - st.ctr

        // How far into the gap between two degrees the note has drifted, as a
        // fraction of it.  The far wall is what fixes the width, so a target
        // `lock` is still holding past the boundary reads as beyond it -- and
        // the outer `flex` of the gap is where correction fades away.
        const half = (Math.abs(off) +
          degreeGap(st.ctr, root, degs, off < 0)) / 2
        const deg  = ((Math.round(st.tgt - root) % 12) + 12) % 12

        gain = this.byp[deg] ? 0 : flex <= 0 ? 1
          : Math.max(0, Math.min(1, (1 - Math.abs(off) / half) / flex))
      }

      for (let s = 0; s < _BLOCK_; s++) {
        if (!found) {shift[s] = 0; continue}

        // Where this sample should sit: the wired target, or the scale
        const t = wired && 0 < target[s]
          ? freqToNote(target[s]) - det : amount[s] * gain * off

        if (st.on) st.cur = t + (st.cur - t) * coef
        else {
          st.cur = t
          st.on  = true
        }

        // The centre trails the pitch, so what the pitch does AROUND it is the
        // vibrato, and scaling that is all `vibrato` does.  At `center` 0 the
        // centre IS the pitch and the term is zero: nothing to separate.
        st.ctr   = n + (st.ctr - n) * ccoef
        shift[s] = st.cur + (vib[s] - 1) * (n - st.ctr) + trans[s]
      }

      for (let ch = 0; ch < _CHS_; ch++) {
        const out = outputs.audio[vo][ch]

        if (mode == 'psola')
          engines.psola[ch].process(audio[ch], out, shift, tracker.period)
        else
          engines[mode][ch].process(audio[ch], out, shift[_BLOCK_ - 1])

        for (let s = 0; s < _BLOCK_; s++)
          out[s] = out[s] * mix[s] + audio[ch][s] * (1 - mix[s])
      }

      // What the shift ended the block at is where the note was put
      const last = shift[_BLOCK_ - 1]
      outputs.freq[vo].fill(found ? found * Math.pow(2, last / 12) : 0)
      outputs.detect[vo].fill(found)
      outputs.conf[vo].fill(tracker.conf)

      // The trace: where the note was found and where it was put, in note
      // numbers, on the shared column clock
      const col = (ctx.frame / HOP | 0) % POINTS
      this.rings[vo].det[col] = found ? n : NaN
      this.rings[vo].cor[col] = found ? n + last : NaN
      this.cursor = col
    }
  }
}
