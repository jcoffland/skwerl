import Delay, {delayPorts, delayUI, MAX_DELAY} from './Delay.js'
import {beatsFor}                              from '../engine/MusicalTime.js'


// A Delay whose times are note divisions of the transport tempo instead of
// seconds.  The DSP is Delay's, unchanged; only the times differ -- the beats a
// division is worth become seconds at the tempo of each sample, so a tempo
// change moves the read head as a delay-time knob would, MultiDelay slew
// limiting it (see `smooth`).

export default class Echo extends Delay {
  constructor(ctx) {
    super(ctx)

    for (let ch = 0; ch < _CHS_; ch++)
      this.dly[ch] = new Float32Array(_BLOCK_)
  }


  static get config() {
    return {
      cat:     'delay',
      width:   3,
      height:  2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        divL:  {type: 'enum', choices: ['<divisions>'], default: '1/4'},
        divR:  {type: 'enum', choices: ['<divisions>'], default: '1/4'},
        ...delayPorts(),
      },

      outputs: {
        audio: {type: 'audio'}
      },

      ui: [
        {ui: 'label', text: 'Left', align: 'center',
          l: 0, t: 0.3, w: 1, h: 0.25},
        {input: 'divL', ui: 'select', l: 0, t: 0.7, w: 1, h: 0.25},

        {ui: 'label', text: 'Right', align: 'center',
          l: 1.05, t: 0.3, w: 1, h: 0.25},
        {input: 'divR', ui: 'select', l: 1.05, t: 0.7, w: 1, h: 0.25},

        ...delayUI(),
      ]
    }
  }


  // The times are the same for every voice, so they are made once per block.
  // An unknown division holds the head at zero rather than passing a NaN into
  // the delay line.
  process(inputs, outputs, ctx) {
    for (let ch = 0; ch < _CHS_; ch++) {
      const secs = 60 * (beatsFor(ch & 1 ? inputs.divR : inputs.divL) || 0)
      const out  = this.dly[ch]

      for (let s = 0; s < _BLOCK_; s++)
        out[s] = Math.min(secs / ctx.bpm[s], MAX_DELAY)
    }

    super.process(inputs, outputs, ctx)
  }


  times() {return this.dly}
}
