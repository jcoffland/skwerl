import {sampleCurve} from '../algo/CurveShape.js'
import VoiceValues   from '../engine/VoiceValues.js'
import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'
import PlayHead, {playInput, runsOnce} from '../algo/PlayHead.js'


// Editable repeating function / envelope.  The shape lives in config.data.points
// (persisted, edited via the `edit` command); timing derives from the beat clock
// (a connected `phase` input, else ctx.groove) scaled by the `mode` time base and
// the `time` rate-multiplier knob, or from an absolute frequency in 'Hz' mode.
// Each voice keeps its own play head (see PlayHead), started by `gate` and run
// out by `play`; an unwired gate falls back to the voice's own, so a Curve used
// as a per-voice envelope needs nothing patched.  The finite modes hold the
// voice live until the cycle completes.
export default class Curve {
  constructor(ctx) {
    const nv = ctx.voices.length
    this.heads     = Array.from({length: nv}, () => new PlayHead)
    this.clock     = new Float64Array(nv)   // beats, from a wired phase input
    this.phasePrev = new Float32Array(nv)   // last clock phase, per voice
    this.wasActive = new Array(nv).fill(false)
    this.shown     = new VoiceValues(nv)    // the progress lines
    this.points    = [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]
  }


  static get config() {
    return {
      name:   'Curve',
      cat:    'envelope',
      width:  3,
      height: 2,
      resize: {minX: 3, minY: 1, maxX: 20, maxY: 6},

      inputs: {
        audio:   {type: 'audio', bypass: 'audio'},
        gate: {type: 'signal'},
        phase:   {type: 'signal'},
        timebase: {
          type:    'enum',
          choices: [...DIVISIONS, 'Hz'],   // 'Hz' = absolute frequency
          default: '1/4',
        },
        rate: {
          type:    'signal',
          scale:   'ratio',
          label:   'Rate',
          min:     0.01,
          max:     100,
          default: 1,
          format:  'float',
        },
        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        play:    playInput('loop'),
      },

      outputs: {
        audio: {type: 'audio'},
        env:   {type: 'signal'},
      },

      state: {playhead: {}},

      // Persistent state, edited via the `edit` command.  points = the shape
      // (see CurveShape.js); logTime/snap/gridDiv are UI-only editor prefs that
      // ride along so they survive close + reload.
      data: {
        points:  [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}],
        logTime: false,
        snap:    true,
        gridDiv: 16,
      },

      ui: [
        {ui: 'curve',   media: ['curve'],  state: 'playhead',
          l: 0, t: 0, r: 0.75, b: 0},
        {ui: 'knob',    input: 'rate',
          r: -0.05, t: 0, w: 0.75, h: 1},
        {ui: 'select',  input: 'timebase',
          r: 0, t: 1.0, w: 0.75, h: 0.5},
        {ui: 'select',  input: 'play',
          r: 0, t: 1.5, w: 0.75, h: 0.5},
        {ui: 'button',  input: 'bipolar', label: '+/-',
          r: 0, t: 2.0, w: 0.75, h: 0.5},
      ],
    }
  }


  reset() {
    for (const head of this.heads) head.reset()
    this.clock.fill(0)
    this.phasePrev.fill(0)
    this.wasActive.fill(false)
  }


  // Rebuild the working shape whenever config.data changes
  onEdit(config) {
    const pts = config.data.points
    if (Array.isArray(pts) && pts.length)
      this.points = pts.slice().sort((a, b) => a.t - b.t)
  }


  // Progress line: where each voice's head has got to.  Every voice runs its
  // own (started by its own gate, at its own rate), so a poly curve draws a
  // line per note rather than the lowest voice's (see VoiceValues).
  update(config, ctx) {
    this.shown.update(config, ctx, 'playhead', vo => this.heads[vo].pos)
  }


  process(inputs, outputs, ctx) {
    const nv        = ctx.voices.length
    const pts       = this.points
    const timebase  = inputs.timebase
    const hz        = timebase == 'Hz'
    const beats     = beatsFor(timebase) ?? 1
    const clockConn = inputs.phase.connected
    const gateConn  = inputs.gate.connected
    const bipolar   = 0.5 < inputs.bipolar[0]
    const play      = inputs.play
    const once      = runsOnce(play)

    // An unwired gate is normalled per mode, as Beat Seq does it.  A loop has
    // the song to run against, so it free-runs from beat 0 -- which is what
    // keeps a long automation lane on the arrangement's own grid, whenever the
    // component happened to be built.  A finite mode has nothing of its own to
    // start it, so it falls back to the voice's gate and an envelope still
    // needs nothing patched.  Hz mode is out: its clock is the audio context's,
    // whose zero is not the song's, so there is nothing there to lock to.
    const free = !gateConn && !hz && (play == 'loop' || play == 'bounce')

    for (let vo = 0; vo < nv; vo++) {
      const head = this.heads[vo]

      // The voice's own gate stands in for an unwired one, so a voice going
      // idle is the falling edge
      if (!ctx.voices[vo].active) {
        this.wasActive[vo] = false
        if (!gateConn && !free) head.gate(0, play)
        continue
      }

      if (!this.wasActive[vo]) {
        this.wasActive[vo] = true
        this.phasePrev[vo] = clockConn ? inputs.phase[vo][0] : ctx.groove[0]
      }

      const audioIn  = inputs.audio[vo]
      const audioOut = outputs.audio[vo]
      const envOut   = outputs.env[vo]
      // A wired phase input is an arbitrary clock with no absolute position, so
      // its beats are accumulated here; ctx.beat is the song's own count
      let clock = this.clock[vo]
      let beat  = ctx.beat

      for (let s = 0; s < _BLOCK_; s++) {
        beat += ctx.bps[s]

        // Where the head is measured from: seconds in Hz mode, else beats --
        // the wired clock's if there is one, else the song's
        let now
        if (hz) now = ctx.time + s * ctx.invRate
        else if (clockConn) {
          const ph = inputs.phase[vo][s]
          let d = ph - this.phasePrev[vo]
          if (d < -0.5) d += 1
          else if (0.5 < d) d -= 1
          this.phasePrev[vo] = ph
          now = clock += d
        } else now = beat + ctx.grooveOut[s]

        // Rate is a multiplier: 1 = the base rate, CW faster.  In Hz mode that
        // is the frequency itself, otherwise cycles per beat.
        const scale = Math.max(0.01, inputs.rate[vo][s])
        const rate  = hz ? scale : scale / beats

        if (gateConn) head.gate(inputs.gate[vo][s], play, now, rate)
        else if (free) head.run(0, rate, now)
        else head.gate(1, play, now, rate)

        head.at(now, rate, 1, play)

        let v = sampleCurve(pts, head.pos)
        if (bipolar) v = v * 2 - 1

        for (let ch = 0; ch < _CHS_; ch++)
          audioOut[ch][s] = audioIn[ch][s] * v
        envOut[s] = v
      }

      this.clock[vo] = clock

      // The finite modes hold the voice live until the cycle completes
      if (once && head.playing) ctx.voices[vo].live = true
    }
  }
}
