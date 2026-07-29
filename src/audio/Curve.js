import {sampleCurve} from '../algo/CurveShape.js'

// Beats per cycle for each musical time base ('Hz' = absolute frequency)
const BEATS = {
  '1/32': 0.125, '1/16': 0.25, '1/8': 0.5, '1/4': 1, '1/2': 2,
  '1/1': 4, '2/1': 8, '4/1': 16,
}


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

      inputs: {
        audio:   {type: 'audio', bypass: 'audio'},
        gate: {type: 'signal'},
        phase:   {type: 'signal'},
        timebase: {
          type:    'enum',
          choices: ['1/32', '1/16', '1/8', '1/4', '1/2', '1/1', '2/1', '4/1',
            'Hz'],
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
        {ui: 'curve', media: ['curve'], l: 0, t: 0, w: 3, h: 1.25},
        {ui: 'select',  input: 'timebase', l: 0, t: 1.25, w: 1, h: 0.75},
        {ui: 'knob',    input: 'rate',     l: 1, t: 1.25, w: 1, h: 0.75},
        {ui: 'button',  input: 'bipolar', label: '+/-',
          l: 2, t: 1.25, w: 0.5, h: 0.75},
        {ui: 'button',  input: 'loop', label: 'loop',
          l: 2.5, t: 1.25, w: 0.5, h: 0.75},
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


  process(inputs, outputs, ctx) {
    const nv        = ctx.voices.length
    const pts       = this.points
    const mode      = inputs.timebase
    const hz        = mode == 'Hz'
    const beats     = BEATS[mode] ?? 1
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
