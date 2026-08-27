import LUT      from './LUT.js'
import {smooth} from './util.js'
import {hold}   from './meter.js'


// One fader's input, shared with the Console it grew into.  A fader rests at
// silence rather than at unity: that is what its fill is drawn from and where
// `scale` modulation departs from (see portCurve.rest).  -60 dB is the floor
// the gain LUT zeroes at, so resting there really is off.
export const GAIN =
  {type: 'signal', min: -60, max: 20, default: 0, rest: -60, format: 'db'}


export default n => {
  const INPUTS = n

  class MixPan {
    // `meter` gives every input a post-fader RMS level, filled as the mix is
    // made: the sum is the only place an input's own contribution exists, and
    // only one sample at a time.  Each level is laid out as the Meter
    // component's state is, so the same view draws them with nothing added --
    // see Console, which appends the master's.
    constructor(ctx, meter) {
      // How many inputs to mix.  All of them, unless the component says
      // otherwise: a Console's strips are created as they are counted, so past
      // the last one there is no port to read (see engine/strips.js).
      this.strips = INPUTS
      this.dbLUT  = new LUT(x => x <= -60 ? 0 : Math.pow(10, x / 20), -60, 20)
      this.pan    = new Float32Array(ctx.voices.length * INPUTS)
      this.gain   = new Float32Array(ctx.voices.length * INPUTS)
      this.levels = null
      this.sums   = null   // one input's squares, while it is being mixed
      this.blk    = null   // every input's level for this block, before release

      if (meter) {
        this.levels =
          Array.from({length: INPUTS}, () => new Float32Array(_CHS_))
        this.sums = new Float32Array(_CHS_)
        this.blk  = new Float32Array(INPUTS * _CHS_)
      }
    }


    static get config() {
      const config = {
        cat:     'mix',
        mix:     true,      // a mono input is added once (VoicePool.voiceMap)
        width:   2,
        height:  INPUTS,
        inputs:  {},
        outputs: {audio: {type: 'audio'}},
        ui:      [],
      }

      const ins = config.inputs
      const ui  = config.ui
      for (let i = 0; i < INPUTS; i++) {
        ins[`audio${i}`]  = {type: 'audio', bypass: 'audio'}
        ins[`gain${i}`]   = {...GAIN}
        ins[`pan${i}`]    =
          {type: 'signal', min: -1, max: 1, default: 0, format: 'percent'}
        ins[`enable${i}`] = {type: 'scalar', default: 1}
        if (1 < INPUTS) ins[`solo${i}`] = {type: 'scalar', default: 0}

        ui.push(...[{
          ui:     'port',
          input:  `audio${i}`,
          t: i * 16 * 5 + 5

        }, {
          ui:     'knob',
          input:  `gain${i}`,
          marker: 0,
          l: 0, t: i, h: 0.75

        }, {
          ui:     'knob',
          input:  `pan${i}`,
          l: 1, t: i, h: 0.75

        }, {
          ui:    'button',
          input: `enable${i}`,
          icon:  'Volume',
          l: 0.95, t: i + 0.15, h: 0.25, w: 0.25,
        }])

        if (1 < INPUTS)
          ui.push({
            ui:    'button',
            input: `solo${i}`,
            label: 'S',
            l: 0.9, t: i + 0.55, h: 0.25, w: 0.25,
          })
      }

      config.inputs.audio0.bypass = 'audio'

      return config
    }


    process(inputs, outputs, ctx) {
      const sums  = this.sums   // null unless metering
      const blk   = this.blk
      const scale = sums ? 1 / Math.sqrt(ctx.voices.length) : 0

      if (blk) blk.fill(0)

      const n = this.strips

      let isSolo = false
      for (let i = 0; i < n; i++)
        if (1 < INPUTS && inputs[`solo${i}`][0]) isSolo = true

      for (let vo = 0; vo < ctx.voices.length; vo++) {
        if (!ctx.voices[vo].active) continue

        const output = outputs.audio[vo]

        for (let ch = 0; ch < _CHS_; ch++)
          output[ch].fill(0)

        for (let i = 0; i < n; i++) {
          if (!inputs[`audio${i}`].connected) continue

          const enable = inputs[`enable${i}`][vo]
          const solo   = 1 < INPUTS ? inputs[`solo${i}`][vo] : false
          const off    = !solo && (!enable || isSolo)

          const input  = inputs[`audio${i}`][vo]
          const gainIn = inputs[`gain${i}`][vo]
          const panIn  = inputs[`pan${i}`][vo]

          if (sums) sums.fill(0)

          for (let s = 0; s < _BLOCK_; s++) {
            const gainTgt = off ? 0 : this.dbLUT.get(gainIn[s])
            const panTgt  = panIn[s]

            const vi    = INPUTS * vo + i
            const gain  = this.gain[vi] = smooth(this.gain[vi], gainTgt)
            const pan   = this.pan[vi]  = smooth(this.pan[vi],  panTgt)
            const drop  = 1 - Math.abs(pan)
            const curve = drop * drop

            for (let ch = 0; ch < _CHS_; ch++) {
              const balance = Math.min(1.0, ((ch & 1) == pan < 0)? curve : 1)
              const v = input[ch][s] * gain * balance
              output[ch][s] += v
              if (sums) sums[ch] += v * v
            }
          }

          // This voice's share of the input's level, summed across the voices
          // exactly as a master meter over the mix is (see Console)
          if (blk)
            for (let ch = 0; ch < _CHS_; ch++)
              blk[i * _CHS_ + ch] += Math.sqrt(sums[ch] / _BLOCK_) * scale
        }
      }

      // Released rather than replaced, so a transient is still there when the
      // UI next looks -- an unconnected input just fades out
      if (blk)
        for (let i = 0; i < n; i++) {
          const level = this.levels[i]
          for (let ch = 0; ch < _CHS_; ch++)
            level[ch] = hold(level[ch], blk[i * _CHS_ + ch])
        }
    }
  }

  return MixPan
}