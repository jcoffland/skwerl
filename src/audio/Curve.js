import {sampleCurve} from '../algo/CurveShape.js'
import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'


// Editable repeating function / envelope.  The shape lives in config.data.points
// (persisted, edited via the `edit` command); timing derives from the beat clock
// (a connected `phase` input, else ctx.groove) scaled by the `mode` time base and
// the `time` rate-multiplier knob, or from an absolute frequency in 'Hz' mode.
// Each voice keeps its
// own phase; `gate` (rising edge) restarts it.  In one-shot mode it holds the
// voice live until the cycle completes; in loop mode it free-runs like an LFO.
export default class Curve {
  constructor(ctx) {
    const nv = ctx.voices.length
    this.phase     = new Float32Array(nv)
    this.phasePrev = new Float32Array(nv)   // last clock phase, per voice
    this.lastGate  = new Float32Array(nv)
    this.running   = new Array(nv).fill(false)
    this.wasActive = new Array(nv).fill(false)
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
        loop:    {type: 'scalar', min: 0, max: 1, default: 1},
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
          l: 0, t: 0, r: 0.75, b: 0.5},
        {ui: 'knob',    input: 'rate',
          r: -0.05, t: 0, w: 0.75, h: 1},
        {ui: 'select',  input: 'timebase',
          l: 0, b: 0, w: 1, h: 0.5},
        {ui: 'button',  input: 'bipolar', label: '+/-',
          l: 1, b: 0, w: 0.5, h: 0.5},
        {ui: 'button',  input: 'loop', label: 'loop',
          l: 1.5, b: 0, w: 0.5, h: 0.5},
      ],
    }
  }


  reset() {
    this.phase.fill(0)
    this.phasePrev.fill(0)
    this.lastGate.fill(0)
    this.running.fill(false)
    this.wasActive.fill(false)
  }


  // Rebuild the working shape whenever config.data changes
  onEdit(config) {
    const pts = config.data.points
    if (Array.isArray(pts) && pts.length)
      this.points = pts.slice().sort((a, b) => a.t - b.t)
  }


  // Progress line: the phase of the lowest active voice, -1 when idle
  update(config, ctx) {
    let pos = -1

    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active) {pos = this.phase[vo]; break}

    ctx.update(config.state.playhead._index, pos)
  }


  process(inputs, outputs, ctx) {
    const nv        = ctx.voices.length
    const pts       = this.points
    const mode      = inputs.timebase
    const hz        = mode == 'Hz'
    const beats     = beatsFor(mode) ?? 1
    const clockConn = inputs.phase.connected
    const bipolar   = 0.5 < inputs.bipolar[0]
    const loop      = 0.5 < inputs.loop[0]

    for (let vo = 0; vo < nv; vo++) {
      if (!ctx.voices[vo].active) {this.wasActive[vo] = false; continue}

      // Auto-start on voice activation (no gate required)
      if (!this.wasActive[vo]) {
        this.wasActive[vo] = true
        this.phase[vo]     = 0
        this.running[vo]   = true
        this.phasePrev[vo] = clockConn ? inputs.phase[vo][0] : ctx.groove[0]
      }

      const audioIn  = inputs.audio[vo]
      const audioOut = outputs.audio[vo]
      const envOut   = outputs.env[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        // Gate: rising edge restarts the phase
        const gate = inputs.gate[vo][s]
        if (0 < gate && this.lastGate[vo] <= 0) {
          this.phase[vo]     = 0
          this.running[vo]   = true
          this.phasePrev[vo] = clockConn ? inputs.phase[vo][s] : ctx.groove[s]
        }
        this.lastGate[vo] = gate

        const scale = Math.max(0.01, inputs.rate[vo][s])

        if (loop || this.running[vo]) {
          // time knob is a rate multiplier: 1 = the base rate, CW faster
          if (hz) this.phase[vo] += scale / ctx.rate           // scale = Hz
          else {
            const clock = clockConn ? inputs.phase[vo][s] : ctx.groove[s]
            let d = clock - this.phasePrev[vo]
            if (d < -0.5) d += 1
            else if (0.5 < d) d -= 1
            this.phasePrev[vo] = clock
            this.phase[vo] += d * scale / beats
          }

          if (loop) this.phase[vo] -= Math.floor(this.phase[vo])
          else if (1 <= this.phase[vo]) {
            this.phase[vo]   = 1
            this.running[vo] = false
          }
        }

        let v = sampleCurve(pts, this.phase[vo])
        if (bipolar) v = v * 2 - 1

        for (let ch = 0; ch < _CHS_; ch++)
          audioOut[ch][s] = audioIn[ch][s] * v
        envOut[s] = v
      }

      // One-shot holds the voice live until the cycle completes
      if (!loop && this.running[vo]) ctx.voices[vo].live = true
    }
  }
}
